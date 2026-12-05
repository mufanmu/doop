import { createHash } from 'node:crypto'
import { eq } from 'drizzle-orm'
import packageInfo from '../package.json' with { type: 'json' }
import { canvasPages } from '../shared/pages.ts'
import { decodeQuotes, usesFamily } from '../shared/fonts.ts'
import {
  PROJECT_BACKUP_LIMIT,
  PROJECT_BACKUP_MAGIC,
  PROJECT_BACKUP_MANIFEST_LIMIT,
  PROJECT_BACKUP_PREFIX_BYTES,
  PROJECT_BACKUP_SCHEMA,
  projectBackupManifest,
  projectBackupManifestSize,
  type ProjectBackupManifest,
} from '../shared/projectBackup.ts'
import * as actions from './actions.ts'
import { sniffMime } from './assets.ts'
import { rememberLibraryComponents } from './componentLibrary.ts'
import { db } from './db/index.ts'
import * as persist from './db/persist.ts'
import { canvases } from './db/schema.ts'
import { env } from './env.ts'
import { readFontFile, type FontFileInfo } from './fontFile.ts'
import { rememberFonts } from './fonts.ts'
import {
  insertProject,
  insertProjectMedia,
  parseProjectData,
  portableAsset,
  readPersonalFonts,
  readProject,
  readProjectAssets,
  readProjectTransaction,
  type ProjectBackupData,
} from './projectBackupData.ts'
import * as storage from './storage.ts'
import { store } from './store.ts'

export const loopbackHosts = new Set(['127.0.0.1', '::1', '[::1]', 'localhost'])

export class ProjectBackupError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

const missingMedia = (path: string) =>
  new ProjectBackupError(
    409,
    `The original file ${path} is missing or incomplete. Add it back to the canvas before backing up.`,
  )

const busy = () => new ProjectBackupError(409, 'This canvas is still saving. Try again once its edits have settled.')
const collision = () =>
  new ProjectBackupError(
    409,
    'This project or one of its IDs already exists. Restore into a fresh Doop folder to keep both.',
  )

const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

function summary(data: ProjectBackupData): ProjectBackupManifest['project'] {
  const { id, name, pages } = data.canvas
  return {
    id,
    name,
    pages: canvasPages({ id, pages: pages ?? undefined }).length,
    frames: data.frames.length,
    components: data.components.length,
  }
}

type ProjectMarkup = Pick<
  ProjectBackupData,
  | 'frames'
  | 'frameVersions'
  | 'components'
  | 'componentRevisions'
  | 'libraryComponents'
  | 'tokens'
  | 'references'
  | 'guidelines'
  | 'guidelineVersions'
  | 'comments'
>

/** Includes the content of old versions, properties/slots and Memory snapshots, even if the
 *  current artboard does not load their images or fonts. IDs and authored markup outside
 *  managed URLs pass through verbatim. */
function visitMarkup(project: ProjectMarkup, rewrite: (value: string) => string) {
  for (const row of [...project.frames, ...project.frameVersions, ...project.references]) row.html = rewrite(row.html)
  for (const row of [
    ...project.components,
    ...project.components.flatMap((component) => component.legacyHistory),
    ...project.componentRevisions,
    ...project.libraryComponents,
  ]) {
    row.template = rewrite(row.template)
    row.rawCss = rewrite(row.rawCss)
    if ('css' in row) row.css = rewrite(row.css)
    row.head = row.head.map(rewrite)
    for (const prop of row.props) if (prop.default !== undefined) prop.default = rewrite(prop.default)
  }
  for (const token of project.tokens) {
    token.value = rewrite(token.value)
    if (token.themes)
      token.themes = Object.fromEntries(Object.entries(token.themes).map(([key, value]) => [key, rewrite(value)]))
  }
  for (const row of [...project.guidelines, ...project.guidelineVersions]) row.markdown = rewrite(row.markdown)
  for (const row of project.comments) row.snippet = rewrite(row.snippet)
}

const assetPath = /^\/a\/([a-zA-Z0-9_-]+)\.([a-z0-9]+)$/
const backgroundPath = /^\/bg\/([a-zA-Z0-9_-]+\.webp)$/
const previewPath = /^\/i\/([a-zA-Z0-9_-]+)\.[a-z0-9]+$/
const proxyPath = /^\/(?:icons\/iconify|photos\/pexels)\//
const urlWord =
  /(?<![\w/:])(?:https?:\/\/|file:\/\/|\/\/)[^\s"'`<>()\\,]+|(?<![\w/:])\/(?:a|bg|i|icons\/iconify|photos\/pexels)\/[^\s"'`<>()\\,]+/gi

function projectMedia(project: ProjectMarkup, options: { origin?: URL; restoreOrigin?: string } = {}) {
  const assets = new Map<string, Set<string>>()
  const backgrounds = new Set<string>()
  const linked = new Set<string>()
  const previews = new Set<string>()
  const markup: string[] = []
  let inlineFonts = false
  visitMarkup(project, (value) => {
    if (!options.restoreOrigin) markup.push(decodeQuotes(value))
    if (/data:(?:font\/|application\/(?:font-|x-font-|vnd\.ms-fontobject))/i.test(value)) inlineFonts = true
    return value.replace(urlWord, (url: string) => {
      const relative = url.startsWith('/') && !url.startsWith('//')
      const parsed = URL.parse(url.replace(/&amp;/g, '&'), options.origin?.origin ?? 'http://127.0.0.1')
      if (!parsed) return url
      if (parsed.username || parsed.password)
        throw new ProjectBackupError(409, 'A project URL has a username or password. Remove it before backing up.')
      if (parsed.hostname === 'www.w3.org' && /^\/\d{4}\//.test(parsed.pathname)) return url
      const local = relative || (!options.restoreOrigin && loopbackHosts.has(parsed.hostname))
      const asset = assetPath.exec(parsed.pathname)
      const background = backgroundPath.exec(parsed.pathname)
      const preview = previewPath.exec(parsed.pathname)
      const proxy = proxyPath.test(parsed.pathname)
      if (!local || (!asset && !background && !preview && !proxy)) {
        if (parsed.protocol === 'file:') linked.add('file: local file on the source device')
        else if (parsed.protocol === 'http:' || parsed.protocol === 'https:')
          linked.add(`${parsed.origin}${parsed.pathname}`)
        return url
      }
      if (asset) {
        const exts = assets.get(asset[1]!) ?? new Set<string>()
        exts.add(asset[2]!)
        assets.set(asset[1]!, exts)
      }
      if (background) backgrounds.add(background[1]!)
      if (preview) previews.add(preview[1]!)
      if (proxy) linked.add(parsed.pathname)
      /* Keep query serialization and fragment bytes (including HTML entities) as authored. */
      const suffix = url.slice(url.indexOf(parsed.pathname))
      return `${options.restoreOrigin ?? ''}${suffix}`
    })
  })
  return { assets, backgrounds, linked, previews, markup, inlineFonts }
}

function fontMime(mime: string): boolean {
  return mime.startsWith('font/') || /^application\/(?:font-|x-font-|vnd\.ms-fontobject)/.test(mime)
}

function fontEntry(
  path: string,
  info?: FontFileInfo,
  font?: ProjectBackupData['fonts'][number],
): ProjectBackupManifest['fonts']['uploaded'][number] {
  return {
    path,
    family: info?.family ?? null,
    weight: info?.weight ?? null,
    style: info?.style ?? null,
    fileName: font?.fileName ?? null,
    postScriptName: info?.postScriptName ?? null,
    license: info?.license ?? null,
    licenseUrl: info?.licenseUrl ?? null,
    axes: info?.axes ?? [],
    policy: 'private-copy-authorized-by-user',
  }
}

async function capture(canvasId: string, ownerId: string) {
  const canvas = store.getCanvas(canvasId)
  if (!canvas || canvas.ownerId !== ownerId || canvas.workspaceId)
    throw new ProjectBackupError(404, 'Personal canvas not found.')
  const frameIsPending = () =>
    canvas.frames.some((frame) => actions.isFrameStreaming(frame.id) || persist.frameWritePending(frame.id))
  const failedBefore = persist.writeProgress().failed
  await persist.settleWrites((id) => store.getFrame(id))
  const mark = persist.writeProgress()
  if (mark.failed !== failedBefore || frameIsPending()) throw busy()
  return readProjectTransaction(async (tx) => {
    const project = await readProject(tx, canvasId, ownerId)
    if (!project || store.getCanvas(canvasId) !== canvas) throw busy()
    const media = projectMedia(project, { origin: new URL(env.BETTER_AUTH_URL) })
    const fonts = (await readPersonalFonts(tx, ownerId)).filter(
      (font) => media.assets.has(font.assetId) || media.markup.some((value) => usesFamily(value, font.family)),
    )
    const required = new Set([...media.assets.keys(), ...fonts.map((font) => font.assetId)])
    const rows = await readProjectAssets(tx, canvasId, [...required])
    for (const id of required) {
      const row = rows.get(id)
      if (!row) throw missingMedia(`/a/${id}.${[...(media.assets.get(id) ?? [])][0] ?? 'font'}`)
      if (row.canvasId ? row.canvasId !== canvasId : row.ownerId !== ownerId) {
        throw new ProjectBackupError(
          409,
          `Asset ${id} belongs outside this project. Upload a copy to this canvas before backing up.`,
        )
      }
      if ([...(media.assets.get(id) ?? [])].some((ext) => ext !== row.ext)) throw missingMedia(`/a/${id}.${row.ext}`)
    }
    const assets = [...rows.values()].sort((a, b) => a.id.localeCompare(b.id)).map(portableAsset)
    const refs = project.refs.filter((ref) => rows.has(ref.assetId))
    /* Reject an unsettled edit rather than claiming its in-memory half and disk half are one snapshot. */
    const revisions = new Map(project.components.map((component) => [component.id, component.rev]))
    if (
      persist.writeProgress().started !== mark.started ||
      frameIsPending() ||
      canvas.frames.length !== project.frames.length ||
      (canvas.components ?? []).some((component) => revisions.get(component.id) !== component.rev)
    )
      throw busy()
    return { data: { ...project, assets, fonts, refs }, media }
  })
}

function encode(manifest: ProjectBackupManifest, contents: Map<string, Buffer>): Buffer {
  const header = Buffer.from(JSON.stringify(manifest))
  const size =
    PROJECT_BACKUP_PREFIX_BYTES + header.length + manifest.files.reduce((total, file) => total + file.bytes, 0)
  if (header.length > PROJECT_BACKUP_MANIFEST_LIMIT || size > PROJECT_BACKUP_LIMIT) {
    throw new ProjectBackupError(413, 'This project is larger than the 128 MB backup limit.')
  }
  const prefix = Buffer.alloc(PROJECT_BACKUP_PREFIX_BYTES)
  prefix.set(PROJECT_BACKUP_MAGIC)
  prefix.writeUInt32BE(header.length, PROJECT_BACKUP_MAGIC.length)
  prefix.set(Buffer.from(digest(header), 'hex'), PROJECT_BACKUP_MAGIC.length + 4)
  return Buffer.concat([prefix, header, ...contents.values()], size)
}

export async function exportProjectBackup(canvasId: string, ownerId: string, includeFonts: boolean) {
  const { data, media } = await capture(canvasId, ownerId)
  const fontAssets = data.assets.filter((asset) => fontMime(asset.mime))
  if ((fontAssets.length || media.inlineFonts) && !includeFonts) {
    const names = [...new Set(data.fonts.map((font) => font.family))].join(', ')
    throw new ProjectBackupError(
      409,
      `This project uses embedded font files${names ? ` (${names})` : ''}. Confirm that you may copy them to another device.`,
    )
  }
  const linked = new Set(media.linked)
  for (const frameId of media.previews)
    if (!data.frames.some((frame) => frame.id === frameId)) linked.add(`/i/${frameId}`)
  const contents = new Map<string, Buffer>([['project.json', Buffer.from(JSON.stringify(data))]])
  let size = contents.get('project.json')!.length
  async function include(path: string, key: string, expectedSize?: number) {
    if (expectedSize !== undefined && size + expectedSize > PROJECT_BACKUP_LIMIT)
      throw new ProjectBackupError(413, 'This project is larger than the 128 MB backup limit.')
    const bytes = await storage.getObject(key)
    if (!bytes?.length || (expectedSize !== undefined && expectedSize !== bytes.length)) throw missingMedia(path)
    size += bytes.length
    if (size > PROJECT_BACKUP_LIMIT)
      throw new ProjectBackupError(413, 'This project is larger than the 128 MB backup limit.')
    contents.set(path, bytes)
  }
  for (const asset of data.assets)
    await include(`assets/${asset.id}.${asset.ext}`, `${asset.id}.${asset.ext}`, asset.size)
  for (const file of [...media.backgrounds].sort()) await include(`backgrounds/${file}`, `bg/${file}`)
  const fonts = validateBeforeDownload(data, contents)
  const manifest: ProjectBackupManifest = {
    format: 'doop-project-backup',
    schemaVersion: PROJECT_BACKUP_SCHEMA,
    readerMinVersion: PROJECT_BACKUP_SCHEMA,
    doopVersion: packageInfo.version,
    createdAt: Date.now(),
    project: summary(data),
    files: [...contents].map(([path, bytes]) => ({ path, bytes: bytes.length, sha256: digest(bytes) })),
    fonts: {
      system: 'use-installed-fonts-and-css-fallbacks',
      uploaded: fonts,
    },
    linked: [...linked].sort(),
  }
  return { bytes: encode(manifest, contents), manifest }
}

const invalid = (reason: string) => new ProjectBackupError(400, `Could not restore the backup. ${reason}`)

function validateBeforeDownload(data: ProjectBackupData, contents: Map<string, Buffer>) {
  const checked = parseProjectData(data)
  if (!checked) throw new ProjectBackupError(409, 'This project has data this version of Doop cannot restore.')
  const media = new Map(contents)
  media.delete('project.json')
  try {
    return validateProject(checked, media).fonts
  } catch (error) {
    if (error instanceof ProjectBackupError)
      throw new ProjectBackupError(
        409,
        error.message.replace('Could not restore the backup.', 'Could not back up the project.'),
      )
    throw error
  }
}

function decode(file: Buffer) {
  const length = projectBackupManifestSize(file)
  if (!length) throw invalid('Choose a Doop project backup (.doop-backup).')
  const start = PROJECT_BACKUP_PREFIX_BYTES
  const header = file.subarray(start, start + length)
  if (digest(header) !== file.toString('hex', PROJECT_BACKUP_MAGIC.length + 4, start))
    throw invalid('The manifest checksum did not match.')
  const parsed = projectBackupManifest.safeParse(readJson(header))
  if (!parsed.success) throw invalid('The backup format is invalid or needs a newer version of Doop.')
  const manifest = parsed.data
  const contents = new Map<string, Buffer>()
  let at = start + length
  for (const entry of manifest.files) {
    const bytes = file.subarray(at, at + entry.bytes)
    if (contents.has(entry.path) || bytes.length !== entry.bytes || digest(bytes) !== entry.sha256)
      throw invalid(`The checksum or size did not match for ${entry.path}.`)
    at += entry.bytes
    contents.set(entry.path, bytes)
  }
  if (at !== file.length || !contents.has('project.json')) throw invalid('The file list and backup size do not match.')
  const project = parseProjectData(readJson(contents.get('project.json')!))
  if (!project || JSON.stringify(summary(project)) !== JSON.stringify(manifest.project))
    throw invalid('The project data did not match its manifest.')
  contents.delete('project.json')
  return { project, manifest, contents }
}

function readJson(bytes: Buffer): unknown {
  try {
    return JSON.parse(bytes.toString('utf8'))
  } catch {
    throw invalid('The project metadata is damaged.')
  }
}

function validateProject(data: ProjectBackupData, contents: Map<string, Buffer>, restoreOrigin?: string) {
  const { canvas, assets, fonts, refs, ...scoped } = data
  const pages = canvasPages({ id: canvas.id, pages: canvas.pages ?? undefined })
  const pageIds = new Set(pages.map((page) => page.id))
  const frameById = new Map(data.frames.map((frame) => [frame.id, frame]))
  const assetsById = new Map(assets.map((asset) => [asset.id, asset]))
  if (
    pages.length !== pageIds.size ||
    data.frames.length !== frameById.size ||
    assets.length !== assetsById.size ||
    Object.values(scoped).some((rows) => rows.some((row) => row.canvasId !== canvas.id)) ||
    assets.some((asset) => asset.canvasId !== null && asset.canvasId !== canvas.id) ||
    data.frames.some((frame) => frame.pageId !== null && !pageIds.has(frame.pageId)) ||
    data.frameVersions.some((version) => !frameById.has(version.frameId)) ||
    refs.some((ref) => !frameById.has(ref.frameId) || !assetsById.has(ref.assetId))
  )
    throw invalid('Some objects or references do not belong to this project.')

  for (const frame of data.frames) if (!frame.pageId) frame.pageId = pages[0]!.id
  const media = projectMedia(data, { restoreOrigin })
  for (const [id, extensions] of media.assets) {
    const asset = assetsById.get(id)
    if (!asset || extensions.size !== 1 || !extensions.has(asset.ext))
      throw invalid(`The backup is missing asset ${id}.`)
  }
  const files = new Map<string, Buffer>()
  const fontFiles: ProjectBackupManifest['fonts']['uploaded'] = []
  for (const asset of assets) {
    if (!asset.canvasId && !media.assets.has(asset.id) && !fonts.some((font) => font.assetId === asset.id))
      throw invalid(`Asset ${asset.id} is not used by this project.`)
    const key = `${asset.id}.${asset.ext}`
    if (!/^[A-Za-z0-9_-]+\.[a-z0-9]+$/.test(key)) throw invalid('An asset has an invalid file name.')
    const body = contents.get(`assets/${key}`)
    if (!body || body.length !== asset.size) throw invalid(`The backup is missing the original ${key}.`)
    if (fontMime(asset.mime)) {
      let info
      try {
        info = readFontFile(body)
      } catch {
        throw invalid(`The font ${key} could not be read.`)
      }
      if (info.ext !== asset.ext || info.mime !== asset.mime) throw invalid(`The font ${key} has an unexpected format.`)
      const font = fonts.find((entry) => entry.assetId === asset.id)
      if (font && (font.family !== info.family || font.weight !== info.weight || font.style !== info.style))
        throw invalid(`The font library entry for ${font.family} does not match its file.`)
      fontFiles.push(fontEntry(`assets/${key}`, info, font))
    } else if (sniffMime(body) !== asset.mime) throw invalid(`The image ${key} has an unexpected format.`)
    files.set(key, body)
  }
  for (const font of fonts) {
    const asset = assetsById.get(font.assetId)
    if (!asset || !fontMime(asset.mime) || asset.ext !== font.ext || asset.size !== font.size)
      throw invalid(`The font library entry for ${font.family} is missing its file.`)
  }
  if (media.inlineFonts) fontFiles.push(fontEntry('project.json'))
  for (const file of media.backgrounds) {
    const body = contents.get(`backgrounds/${file}`)
    if (!body || sniffMime(body) !== 'image/webp') throw invalid(`The backup is missing background ${file}.`)
    files.set(`bg/${file}`, body)
  }
  if (files.size !== contents.size) throw invalid('The backup contains files outside the project.')
  return { files, fonts: fontFiles }
}

export async function restoreProjectBackup(bytes: Buffer, ownerId: string) {
  if (bytes.length > PROJECT_BACKUP_LIMIT) throw new ProjectBackupError(413, 'This backup is larger than 128 MB.')
  const { project, contents, manifest } = decode(bytes)
  const canvasId = project.canvas.id
  const { files: objects, fonts } = validateProject(project, contents, env.BETTER_AUTH_URL)
  if (JSON.stringify(fonts) !== JSON.stringify(manifest.fonts.uploaded))
    throw invalid('The font copy information does not match the project.')
  if (store.getCanvas(canvasId)) throw collision()
  try {
    const restored = await storage.withBackupObjects(objects, (install) =>
      db.transaction(async (tx) => {
        const [existing] = await tx.select({ id: canvases.id }).from(canvases).where(eq(canvases.id, canvasId))
        if (existing) throw collision()
        if (project.fonts.length) {
          const installed = await readPersonalFonts(tx, ownerId)
          const conflict = project.fonts.find((font) =>
            installed.some(
              (current) =>
                current.family.toLowerCase() === font.family.toLowerCase() &&
                current.weight === font.weight &&
                current.style === font.style,
            ),
          )
          if (conflict)
            throw new ProjectBackupError(
              409,
              `The current font library already has ${conflict.family} (${conflict.weight} ${conflict.style}). Restore into a fresh Doop folder to keep both.`,
            )
        }
        await insertProject(tx, project, ownerId, manifest.createdAt)
        const fonts = await insertProjectMedia(tx, project, ownerId)
        const hydrated = await persist.hydrate(canvasId, tx)
        const libraries = await persist.loadLibraryComponents(canvasId, tx)
        await install()
        return { hydrated, fonts, libraries }
      }),
    )
    rememberFonts(restored.fonts)
    rememberLibraryComponents(restored.libraries)
    store.init(restored.hydrated.canvases)
    actions.hydrateLogs(restored.hydrated, false)
    return { id: canvasId, name: project.canvas.name, linked: manifest.linked.length }
  } catch (error) {
    if (error instanceof storage.BackupObjectConflict) throw new ProjectBackupError(409, error.message)
    const dbError = error instanceof Error ? (error.cause ?? error) : error
    if (dbError && typeof dbError === 'object' && 'code' in dbError && dbError.code === '23505') throw collision()
    throw error
  }
}
