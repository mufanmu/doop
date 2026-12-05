import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { DOOP_ATTR } from '../shared/doopAttrs.ts'
import {
  PROJECT_BACKUP_MEDIA_TYPE,
  PROJECT_BACKUP_PREFIX_BYTES,
  projectBackupManifest,
  projectBackupManifestSize,
} from '../shared/projectBackup.ts'
import type { Canvas, Frame, FrameVersionInfo } from '../shared/types.ts'
import { Client, startServer, type Server } from './harness.ts'
import { json, seedBackupProject } from './projectBackupFixture.ts'

const local = { HOST: '127.0.0.1' }
let source: Server
let target: Server
let owner: Client
let receiver: Client
let demo: Awaited<ReturnType<typeof seedBackupProject>>
let backup: Buffer

const restore = (client: Client, bytes: Buffer) =>
  client.req('/api/project-backups/restore', {
    method: 'POST',
    headers: { 'Content-Type': PROJECT_BACKUP_MEDIA_TYPE },
    body: new Uint8Array(bytes),
  })
const downloadPath = () => `/api/project-backups/${demo.canvas.id}/download`

function manifestOf(bytes: Buffer) {
  const start = PROJECT_BACKUP_PREFIX_BYTES
  return projectBackupManifest.parse(
    JSON.parse(bytes.toString('utf8', start, start + projectBackupManifestSize(bytes))),
  )
}

beforeAll(async () => {
  ;[source, target] = await Promise.all([startServer(local), startServer(local)])
  owner = await new Client(source).signUp('source-backup@example.test', 'Backup source')
  receiver = await new Client(target).signUp('receiver-backup@example.test', 'Backup receiver')
  const name = 'nunito-sans-regular.woff2'
  demo = await seedBackupProject(owner, await readFile(`node_modules/storybook/assets/browser/${name}`), name)
  expect(await json(owner.get('/api/project-backups'))).toEqual({ canExport: true, canRestore: true })
  expect((await owner.post(downloadPath())).status).toBe(409)
  const download = await owner.post(downloadPath(), { includeFonts: true })
  if (!download.ok) throw new Error(await download.text())
  backup = Buffer.from(await download.arrayBuffer())
}, 120_000)

afterAll(async () => {
  await Promise.all([source?.stop(), target?.stop()])
})

it('keeps shader texture URLs local on restore and leaves inline image data intact', async () => {
  const canvas = await json<Canvas>(owner.post('/api/canvases', { name: 'Shader backup' }))
  const texture = await json<{ url: string }>(
    owner.req(`/api/canvases/${canvas.id}/assets`, {
      method: 'POST',
      headers: { 'Content-Type': 'image/png' },
      body: new Uint8Array(demo.current.bytes),
    }),
  )
  // The double slash appears inside base64, where it cannot introduce a URL.
  const inline = 'data:image/png;base64,AAAA+//a/AAAAAAAAAA=='
  const textures = JSON.stringify({ u_image: texture.url, u_noiseTexture: inline }).replaceAll('"', '&quot;')
  await json<Frame>(
    owner.post(`/api/canvases/${canvas.id}/frames`, {
      html: `<canvas ${DOOP_ATTR.shaderTextures}="${textures}"></canvas>`,
      name: 'Shader texture test',
    }),
  )
  const response = await owner.post(`/api/project-backups/${canvas.id}/download`, { includeFonts: false })
  expect(response.ok).toBe(true)
  const archive = Buffer.from(await response.arrayBuffer())
  expect(manifestOf(archive).linked).toEqual([])
  expect((await restore(receiver, archive)).ok).toBe(true)
  const reopened = await json<Canvas>(receiver.get(`/api/canvases/${canvas.id}`))
  const assetPath = new URL(texture.url, source.base).pathname
  expect(reopened.frames[0]?.html).toContain(inline)
  expect(reopened.frames[0]?.html).toContain(assetPath)
  expect(reopened.frames[0]?.html).not.toContain(source.base)
  expect((await receiver.get(assetPath)).ok).toBe(true)
})

it('keeps credentials and unrelated projects out and refuses cross-origin or non-owner backups', async () => {
  const other = await json<Canvas>(owner.post('/api/canvases', { name: 'UNRELATED_BACKUP_TEST' }))
  const key = await json<{ secret: string }>(owner.post('/api/agent-keys', { name: 'Backup boundary test' }))
  expect(key.secret.length).toBeGreaterThan(12)
  const download = await owner.post(downloadPath(), { includeFonts: true })
  expect(download.ok, download.statusText).toBe(true)
  backup = Buffer.from(await download.arrayBuffer())
  expect(backup.includes(key.secret)).toBe(false)
  expect(backup.includes('UNRELATED_BACKUP_TEST')).toBe(false)
  expect(backup.includes(other.id)).toBe(false)
  expect(backup.includes('source-backup@example.test')).toBe(false)
  expect(backup.includes('password12345')).toBe(false)
  const stranger = await new Client(source).signUp('stranger-backup@example.test', 'Unrelated user')
  expect((await stranger.post(downloadPath(), { includeFonts: true })).status).toBe(404)
  expect((await new Client(source).post(downloadPath(), { includeFonts: true })).status).toBe(401)
  expect(
    (
      await owner.req(downloadPath(), {
        method: 'POST',
        headers: { Origin: 'https://example.test' },
        body: JSON.stringify({ includeFonts: true }),
      })
    ).status,
  ).toBe(403)

  const crossProject = await json<{ url: string }>(
    owner.req(`/api/canvases/${other.id}/assets`, {
      method: 'POST',
      headers: { 'Content-Type': 'image/png' },
      body: new Uint8Array(demo.current.bytes),
    }),
  )
  const frame = await json<Frame>(
    owner.post(`/api/canvases/${demo.canvas.id}/frames`, {
      html: `<img src="${crossProject.url}">`,
      name: 'Cross-project image',
    }),
  )
  try {
    const forbidden = await owner.post(downloadPath(), { includeFonts: true })
    expect(forbidden.status).toBe(409)
    expect(await forbidden.text()).toContain('belongs outside this project')
  } finally {
    expect((await owner.delete(`/api/frames/${frame.id}`)).ok).toBe(true)
  }
})

it('leaves an existing project editable after a damaged archive and a failure during media installation', async () => {
  const sentinel = await json<Canvas>(receiver.post('/api/canvases', { name: 'Keep this project' }))
  const frame = await json<Frame>(receiver.post(`/api/canvases/${sentinel.id}/frames`, { html: '<h1>Untouched</h1>' }))
  const damaged = Buffer.from(backup)
  damaged[damaged.length - 1] = damaged[damaged.length - 1]! ^ 0xff
  const broken = await restore(receiver, damaged)
  expect(broken.status).toBe(400)
  expect(await broken.text()).toContain('checksum')
  const badManifest = Buffer.from(backup)
  badManifest[PROJECT_BACKUP_PREFIX_BYTES + 3] = badManifest[PROJECT_BACKUP_PREFIX_BYTES + 3]! ^ 0xff
  expect((await restore(receiver, badManifest)).status).toBe(400)

  const dir = path.join(target.dataDir, 'data/assets')
  await mkdir(dir, { recursive: true })
  const media = manifestOf(backup)
    .files.filter((entry) => entry.path.startsWith('assets/'))
    .map((entry) => path.basename(entry.path))
  const blocker = path.join(dir, media.at(-1)!)
  const original = Buffer.from('An unrelated pre-existing file')
  await writeFile(blocker, original, { flag: 'wx' })
  try {
    const failed = await restore(receiver, backup)
    expect(failed.status, await failed.text()).toBe(409)
    expect(await readFile(blocker)).toEqual(original)
    for (const key of media.slice(0, -1))
      await expect(readFile(path.join(dir, key))).rejects.toMatchObject({ code: 'ENOENT' })
    expect((await receiver.get(`/api/canvases/${demo.canvas.id}`)).status).toBe(404)
    expect((await receiver.patch(`/api/frames/${frame.id}`, { html: '<h1>Still editable</h1>' })).status).toBe(200)
    expect((await json<Canvas>(receiver.get(`/api/canvases/${sentinel.id}`))).frames[0]?.html).toContain(
      'Still editable',
    )
  } finally {
    await rm(blocker)
  }
})

it('reports missing originals, linked media and an active stream at the save boundary', async () => {
  const file = path.join(source.dataDir, 'data/assets', demo.historical.key)
  await rename(file, `${file}.test`)
  try {
    const missing = await owner.post(downloadPath(), { includeFonts: true })
    expect(missing.status).toBe(409)
    expect(await missing.text()).toContain(demo.historical.key)
  } finally {
    await rename(`${file}.test`, file)
  }

  const separate = await json<Canvas>(owner.post('/api/canvases', { name: 'Linked media and streaming' }))
  const base = `/api/project-backups/${separate.id}/download`
  const frame = await json<Frame>(
    owner.post(`/api/canvases/${separate.id}/frames`, { html: '<article>Starting point</article>' }),
  )
  const append = `/api/frames/${frame.id}/append`
  await json(owner.post(append, { start: true, html_chunk: '<main><h1>Still editing</h1>' }))
  expect((await owner.post(base)).status).toBe(409)
  await json(
    owner.post(append, { done: true, html_chunk: '<img src="https://assets.example.test/linked.png"></main>' }),
  )
  const downloaded = await owner.post(base)
  expect(downloaded.status, downloaded.statusText).toBe(200)
  const index = manifestOf(Buffer.from(await downloaded.arrayBuffer()))
  expect(index.linked).toEqual(['https://assets.example.test/linked.png'])
  expect(index.files.map((entry) => entry.path)).toEqual(['project.json'])
})

it('restores into an unrelated account, re-exports matching content hashes and remains editable after restart', async () => {
  const manifest = manifestOf(backup)
  expect(manifest.project).toMatchObject({ id: demo.canvas.id, pages: 3, frames: 3, components: 1 })
  expect(manifest.fonts.uploaded).toMatchObject([{ family: demo.font.family }])
  expect(manifest.files.filter((entry) => entry.path.startsWith('assets/'))).toHaveLength(3)
  const restored = await restore(receiver, backup)
  expect(restored.status, await restored.text()).toBe(201)
  expect((await restore(receiver, backup)).status).toBe(409)
  const base = `/api/canvases/${demo.canvas.id}`
  const canvas = await json<Canvas>(receiver.get(base))
  expect(canvas.ownerId).not.toBe(demo.canvas.ownerId)
  expect(canvas.pages).toEqual(demo.canvas.pages)
  expect(canvas.tokenThemes).toEqual(['night'])
  expect(canvas.frames.map((frame) => frame.id).sort()).toEqual(demo.canvas.frames.map((frame) => frame.id).sort())
  expect(canvas.references?.[0]).toMatchObject({ id: demo.reference.id, frameId: demo.done.id })
  expect(canvas.frames.find((frame) => frame.id === demo.work.id)?.html).toContain(
    `${DOOP_ATTR.instance}="${demo.component.id}"`,
  )
  expect(canvas.frames.find((frame) => frame.id === demo.work.id)?.html).toContain(
    `${DOOP_ATTR.id}="${demo.comment.elementId}"`,
  )
  expect(demo.comment.elementId).toBe('hdh01a')
  expect(canvas.frames.find((frame) => frame.id === demo.work.id)?.html).toContain(
    `${target.base}/a/${demo.current.key}`,
  )
  expect(await receiver.joinWs(canvas.id)).toEqual({ kind: 'init' })
  const versions = await json<FrameVersionInfo[]>(receiver.get(`/api/frames/${demo.work.id}/versions`))
  expect(versions).not.toHaveLength(0)
  expect(versions.map((version) => version.id)).toEqual(demo.versions.map((version) => version.id))
  const earlier = await json<Frame>(receiver.get(`/api/frames/${demo.work.id}/versions/${versions[0]!.id}`))
  expect(earlier.html).toContain('交接清单 · 草稿')
  expect(earlier.html).toContain(`${target.base}/a/${demo.historical.key}`)
  const reexport = await receiver.post(downloadPath(), { includeFonts: true })
  expect(reexport.status).toBe(200)
  expect(manifestOf(Buffer.from(await reexport.arrayBuffer())).files).toEqual(manifest.files)

  const directory = target.dataDir
  await target.stop({ keepData: true })
  target = await startServer(local, directory)
  receiver = new Client(target)
  expect(
    (
      await receiver.post('/api/auth/sign-in/email', {
        email: 'receiver-backup@example.test',
        password: 'password12345',
      })
    ).status,
  ).toBe(200)
  expect((await receiver.get(base)).status).toBe(200)
  for (const item of [demo.current, demo.historical]) {
    const object = await receiver.get(`/a/${item.key}`)
    expect(object.status).toBe(200)
    expect(
      createHash('sha256')
        .update(Buffer.from(await object.arrayBuffer()))
        .digest('hex'),
    ).toBe(createHash('sha256').update(item.bytes).digest('hex'))
  }
  const edited = await receiver.patch(`${base}/components/${demo.component.id}`, {
    find: 'border-radius:10px',
    replace: 'border-radius:22px',
  })
  expect(edited.status, await edited.text()).toBe(200)
  expect((await json<Canvas>(receiver.get(base))).frames.find((frame) => frame.id === demo.work.id)?.html).toContain(
    'border-radius:22px',
  )
}, 120_000)
