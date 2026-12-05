import { env } from './env.ts'
import { dataDir } from './dataDir.ts'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { S3Client } from '@aws-sdk/client-s3'

/**
 * Byte storage for uploaded assets. With bucket credentials configured the
 * bytes live in S3-compatible object storage — the env names match what a
 * Railway Bucket injects via variable references (BUCKET, ACCESS_KEY_ID,
 * SECRET_ACCESS_KEY, ENDPOINT, REGION); R2 or S3 work with the same names.
 * Without them (local development) bytes land under ./data/assets, next to
 * PGlite. Either way the assets table is the source of truth for what exists.
 */

const BUCKET = env.DOOP_LOCAL_PERSONAL ? undefined : env.BUCKET
const DISK_DIR = path.join(dataDir, 'assets')

export const storageMode: 'bucket' | 'disk' = BUCKET ? 'bucket' : 'disk'

/* keys are `<nanoid>.<ext>`, optionally under the `thumb/` prefix (derived
   frame previews — a folder of their own so they can be purged or lifecycle-
   ruled without touching user uploads) or the `bg/` prefix (the curated
   background library, server/backgrounds.ts). Anything else is a bug, and in
   disk mode the check doubles as the path-traversal guard: known literal
   prefixes, no dots or slashes in the name. */
function assertKey(key: string) {
  if (!/^(thumb\/|bg\/|iconify\/|pexels\/)?[A-Za-z0-9_-]+\.[a-z0-9]+$/.test(key))
    throw new Error(`malformed storage key: ${key}`)
}

let s3: S3Client | undefined
async function client(): Promise<S3Client> {
  if (!s3) {
    /* loaded on demand so dev without a bucket never pays for the SDK */
    const { S3Client } = await import('@aws-sdk/client-s3')
    s3 = new S3Client({
      region: env.REGION,
      endpoint: env.ENDPOINT,
      credentials:
        env.ACCESS_KEY_ID && env.SECRET_ACCESS_KEY
          ? { accessKeyId: env.ACCESS_KEY_ID, secretAccessKey: env.SECRET_ACCESS_KEY }
          : undefined,
    })
  }
  return s3
}

export async function putObject(key: string, body: Buffer, mime: string): Promise<void> {
  assertKey(key)
  if (BUCKET) {
    const { PutObjectCommand } = await import('@aws-sdk/client-s3')
    await (await client()).send(new PutObjectCommand({ Bucket: BUCKET, Key: key, Body: body, ContentType: mime }))
    return
  }
  await fs.mkdir(path.dirname(path.join(DISK_DIR, key)), { recursive: true })
  await fs.writeFile(path.join(DISK_DIR, key), body)
}

export async function deleteObject(key: string): Promise<void> {
  assertKey(key)
  if (BUCKET) {
    const { DeleteObjectCommand } = await import('@aws-sdk/client-s3')
    await (await client()).send(new DeleteObjectCommand({ Bucket: BUCKET, Key: key }))
    return
  }
  await fs.rm(path.join(DISK_DIR, key), { force: true })
}

export async function getObject(key: string, signal?: AbortSignal): Promise<Buffer | null> {
  assertKey(key)
  if (BUCKET) {
    try {
      const { GetObjectCommand } = await import('@aws-sdk/client-s3')
      const out = await (
        await client()
      ).send(new GetObjectCommand({ Bucket: BUCKET, Key: key }), { abortSignal: signal })
      return Buffer.from(await out.Body!.transformToByteArray())
    } catch (e) {
      if ((e as { name?: string }).name === 'NoSuchKey') return null
      throw e
    }
  }
  try {
    return await fs.readFile(path.join(DISK_DIR, key), { signal })
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw e
  }
}

export class BackupObjectConflict extends Error {}

/** Stage original bytes before taking the database transaction. Inside it, link each complete
 * file into place without overwriting anything. A crash before the database commits can only
 * leave unreferenced bytes. Retrying can reuse those exact bytes. */
export async function withBackupObjects<T>(
  objects: ReadonlyMap<string, Buffer>,
  restore: (install: () => Promise<void>) => Promise<T>,
): Promise<T> {
  if (storageMode !== 'disk') throw new Error('project restore needs local asset storage')
  if (!objects.size) return restore(async () => {})
  await fs.mkdir(DISK_DIR, { recursive: true })
  const staging = await fs.mkdtemp(path.join(DISK_DIR, '.restore-'))
  const installed: string[] = []
  const staged: { key: string; temp: string; bytes: Buffer }[] = []
  try {
    for (const [key, bytes] of objects) {
      assertKey(key)
      const temp = path.join(staging, String(staged.length))
      await fs.writeFile(temp, bytes, { flag: 'wx', mode: 0o600, flush: true })
      staged.push({ key, temp, bytes })
    }
    return await restore(async () => {
      for (const { key, temp, bytes } of staged) {
        const destination = path.join(DISK_DIR, key)
        await fs.mkdir(path.dirname(destination), { recursive: true })
        try {
          await fs.link(temp, destination)
          installed.push(destination)
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
          const stat = await fs.lstat(destination)
          if (!stat.isFile() || stat.size !== bytes.length || !(await fs.readFile(destination)).equals(bytes))
            throw new BackupObjectConflict(`A different file already uses ${key}. Restore into a fresh Doop folder.`)
        }
      }
    })
  } catch (error) {
    for (const file of installed)
      await fs.rm(file, { force: true }).catch((err: unknown) => console.error('[storage] backup rollback', err))
    throw error
  } finally {
    await fs
      .rm(staging, { recursive: true, force: true })
      .catch((err: unknown) => console.error('[storage] backup staging', err))
  }
}
