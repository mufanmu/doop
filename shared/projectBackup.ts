import { z } from 'zod'

export const PROJECT_BACKUP_EXTENSION = '.doop-backup'
export const PROJECT_BACKUP_MEDIA_TYPE = 'application/octet-stream'
export const PROJECT_BACKUP_LIMIT = 128 * 1024 * 1024
export const PROJECT_BACKUP_MANIFEST_LIMIT = 2 * 1024 * 1024

export const PROJECT_BACKUP_MAGIC = new TextEncoder().encode('DOOP-PROJECT-BACKUP\n')
/* The signature is followed by a big-endian manifest length and a SHA-256 of its UTF-8 bytes. */
export const PROJECT_BACKUP_PREFIX_BYTES = PROJECT_BACKUP_MAGIC.length + 4 + 32
export const PROJECT_BACKUP_SCHEMA = 1

const sha256 = z.string().regex(/^[0-9a-f]{64}$/)
export const projectBackupManifest = z.strictObject({
  format: z.literal('doop-project-backup'),
  schemaVersion: z.literal(PROJECT_BACKUP_SCHEMA),
  readerMinVersion: z.literal(PROJECT_BACKUP_SCHEMA),
  doopVersion: z.string(),
  createdAt: z.number().int().nonnegative(),
  project: z.strictObject({
    id: z.string(),
    name: z.string(),
    pages: z.number().int().nonnegative(),
    frames: z.number().int().nonnegative(),
    components: z.number().int().nonnegative(),
  }),
  files: z
    .array(
      z.strictObject({
        path: z.string().regex(/^(project\.json|(?:assets|backgrounds)\/[A-Za-z0-9_-]+\.[a-z0-9]+)$/),
        bytes: z.number().int().positive().max(PROJECT_BACKUP_LIMIT),
        sha256,
      }),
    )
    .min(1),
  fonts: z.strictObject({
    system: z.literal('use-installed-fonts-and-css-fallbacks'),
    uploaded: z.array(
      z.strictObject({
        path: z.string(),
        family: z.string().nullable(),
        weight: z.string().nullable(),
        style: z.string().nullable(),
        fileName: z.string().nullable(),
        postScriptName: z.string().nullable(),
        license: z.string().nullable(),
        licenseUrl: z.string().nullable(),
        axes: z.array(z.strictObject({ tag: z.string(), min: z.number(), default: z.number(), max: z.number() })),
        policy: z.literal('private-copy-authorized-by-user'),
      }),
    ),
  }),
  linked: z.array(z.string()),
})

export type ProjectBackupManifest = z.infer<typeof projectBackupManifest>

export function projectBackupFileName(name: string): string {
  const base = Array.from(name)
    .slice(0, 56)
    .join('')
    .replace(/[\\/:*?"<>|\p{Cc}]/gu, '-')
    .trim()
    .replace(/[. ]+$/, '')
  return `${base || 'Doop project'}${PROJECT_BACKUP_EXTENSION}`
}

export function projectBackupManifestSize(prefix: Uint8Array): number {
  if (prefix.length < PROJECT_BACKUP_PREFIX_BYTES || !PROJECT_BACKUP_MAGIC.every((byte, i) => prefix[i] === byte))
    return 0
  const size = new DataView(prefix.buffer, prefix.byteOffset).getUint32(PROJECT_BACKUP_MAGIC.length)
  return size <= PROJECT_BACKUP_MANIFEST_LIMIT ? size : 0
}
