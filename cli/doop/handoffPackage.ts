import { lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { HANDOFF_FORMAT, HANDOFF_SCHEMA, type HandoffFrame } from '../../shared/developerHandoff.ts'
import { CliError } from './errors.ts'
import { isLfsPointer } from './handoffAssets.ts'
import type { HandoffObject, PreviewFrame } from './handoffPreview.ts'
import { hashOf } from './project.ts'

export type HandoffFiles = Map<string, string | Buffer>

interface FileEntry {
  path: string
  sha256: string
  size: number
  role: 'payload' | 'presentation'
}

export interface Release {
  format: typeof HANDOFF_FORMAT
  schemaVersion: typeof HANDOFF_SCHEMA
  source: { server: string; canvasId: string; name: string; doopVersion: string }
  frames: (Omit<HandoffFrame, 'source' | 'rendered' | 'instances'> & {
    source: string
    preview: string
    generatedCss: string
    layout: string
    lang?: string
  })[]
  objects: HandoffObject[]
  losses: (PreviewFrame['losses'][number] & { frameId?: string })[]
  assets: Record<string, unknown>[]
  editable?: { file: string; sha256: string; linked: string[] }
  files: FileEntry[]
}

export interface Manifest extends Release {
  revision: string
  comparedWith?: string
}

export interface VerifiedPackage {
  manifest: Manifest
  files: Map<string, Buffer>
}

export function compareText(left: string, right: string): number {
  return left < right ? -1 : left === right ? 0 : 1
}

export function json(value: unknown): string {
  return (
    JSON.stringify(
      value,
      (_key: string, child: unknown) => {
        if (child && typeof child === 'object' && !Array.isArray(child))
          return Object.fromEntries(Object.entries(child).sort(([a], [b]) => compareText(a, b)))
        return child
      },
      2,
    ) + '\n'
  )
}

export function fileEntries(files: HandoffFiles, role: FileEntry['role']): FileEntry[] {
  return [...files]
    .sort(([a], [b]) => compareText(a, b))
    .map(([path, contents]) => ({
      path,
      role,
      sha256: hashOf(contents),
      size: typeof contents === 'string' ? Buffer.byteLength(contents) : contents.length,
    }))
}

export function revisionOf(value: Release | Manifest): string {
  const { revision: _revision, comparedWith: _comparedWith, ...release } = value as Manifest
  return hashOf(json({ ...release, files: release.files.filter((entry) => entry.role === 'payload') }))
}

const SAFE_PATH = /^(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)*$/
const HASH = /^[0-9a-f]{64}$/

function readPackageFile(root: string, path: string): Buffer {
  if (path !== '.gitattributes' && !SAFE_PATH.test(path)) throw new CliError(`unsafe handoff path: ${path}`)
  let file = root
  const parts = path.split('/')
  for (const [index, part] of parts.entries()) {
    file = join(file, part)
    const stat = lstatSync(file, { throwIfNoEntry: false })
    if (index === parts.length - 1 ? !stat?.isFile() : !stat?.isDirectory())
      throw new CliError(`missing or unsupported handoff file: ${path}`)
  }
  return readFileSync(file)
}

export function verifyPackage(root: string): VerifiedPackage {
  if (!lstatSync(root, { throwIfNoEntry: false })?.isDirectory()) throw new CliError(`no handoff directory: ${root}`)
  const manifest = JSON.parse(readPackageFile(root, 'handoff.json').toString('utf8')) as Manifest | null
  if (manifest?.format !== HANDOFF_FORMAT || manifest.schemaVersion !== HANDOFF_SCHEMA)
    throw new CliError('expected a Doop developer handoff directory with a supported handoff.json')
  if (
    !Array.isArray(manifest.files) ||
    !Array.isArray(manifest.frames) ||
    !Array.isArray(manifest.objects) ||
    !Array.isArray(manifest.assets) ||
    typeof manifest.source?.server !== 'string' ||
    typeof manifest.source.canvasId !== 'string' ||
    !HASH.test(manifest.revision)
  )
    throw new CliError('invalid handoff manifest')
  const files = new Map<string, Buffer>()
  const paths = new Set(['handoff.json'])
  for (const entry of manifest.files) {
    if (
      typeof entry?.path !== 'string' ||
      paths.has(entry.path.toLowerCase()) ||
      !['payload', 'presentation'].includes(entry.role) ||
      (entry.path.startsWith('generated/') &&
        (!/^generated\/[a-z0-9-]+\.(?:css|js)$/.test(entry.path) || entry.role !== 'payload'))
    )
      throw new CliError('invalid or duplicate file in handoff manifest')
    paths.add(entry.path.toLowerCase())
    const bytes = readPackageFile(root, entry.path)
    if (isLfsPointer(bytes)) throw new CliError(`handoff file contains a Git LFS pointer: ${entry.path}`)
    if (bytes.length !== entry.size || hashOf(bytes) !== entry.sha256)
      throw new CliError(`handoff file failed verification: ${entry.path}`)
    files.set(entry.path, bytes)
  }
  const digests = new Map(manifest.files.map((entry) => [entry.path, entry.sha256]))
  for (const resource of [...manifest.assets, ...(manifest.editable ? [manifest.editable] : [])]) {
    if (!resource || typeof resource !== 'object') throw new CliError('invalid handoff resource')
    if (
      resource.sha256 !== undefined &&
      (typeof resource.file !== 'string' || digests.get(resource.file) !== resource.sha256)
    )
      throw new CliError(`handoff resource has no matching file: ${String(resource.file)}`)
  }
  if (revisionOf(manifest) !== manifest.revision) throw new CliError('handoff revision does not match the manifest')
  return { manifest, files }
}

export function writePackage(root: string, files: HandoffFiles, manifest: Manifest): void {
  if (lstatSync(root, { throwIfNoEntry: false })) throw new CliError(`destination already exists: ${root}`)
  const parent = dirname(root)
  mkdirSync(parent, { recursive: true })
  const stage = mkdtempSync(join(parent, `.${basename(root)}-handoff-`))
  try {
    for (const [path, contents] of files) {
      const dest = join(stage, path)
      mkdirSync(dirname(dest), { recursive: true })
      writeFileSync(dest, contents, { flag: 'wx' })
    }
    writeFileSync(join(stage, 'handoff.json'), json(manifest), { flag: 'wx' })
    verifyPackage(stage)
    if (lstatSync(root, { throwIfNoEntry: false })) throw new CliError(`destination already exists: ${root}`)
    renameSync(stage, root)
  } finally {
    rmSync(stage, { recursive: true, force: true })
  }
}

export function sameCanvas(base: Manifest, next: Release): void {
  if (base.source.canvasId !== next.source.canvasId || base.source.server !== next.source.server)
    throw new CliError('handoff packages must come from the same canvas and server')
}

interface ObjectChange {
  kind: string
  id: string
  status: 'added' | 'removed' | 'changed'
  frames: string[]
  fields: Record<string, { before?: unknown; after?: unknown }>
}

export function compareReleases(base: Manifest, next: Manifest) {
  sameCanvas(base, next)
  const byId = (objects: HandoffObject[]) => new Map(objects.map((object) => [`${object.kind}:${object.id}`, object]))
  const older = byId(base.objects)
  const newer = byId(next.objects)
  const changes: ObjectChange[] = []
  for (const key of new Set([...older.keys(), ...newer.keys()])) {
    const before = older.get(key)
    const after = newer.get(key)
    const item = after ?? before!
    const fields: ObjectChange['fields'] = {}
    for (const field of [
      ...new Set([...Object.keys(before?.values ?? {}), ...Object.keys(after?.values ?? {})]),
    ].sort()) {
      const was = before?.values[field]
      const now = after?.values[field]
      if (json(was) !== json(now))
        Object.defineProperty(fields, field, { value: { before: was, after: now }, enumerable: true })
    }
    if (before && after && Object.keys(fields).length === 0) continue
    changes.push({
      kind: item.kind,
      id: item.id,
      status: !before ? 'added' : !after ? 'removed' : 'changed',
      frames: [...new Set([...(before?.frames ?? []), ...(after?.frames ?? [])])].sort(),
      fields,
    })
  }

  const hashes = (manifest: Manifest) =>
    new Map(manifest.files.filter((file) => file.role === 'payload').map((file) => [file.path, file.sha256]))
  const beforeFiles = hashes(base)
  const afterFiles = hashes(next)
  const files = [...new Set([...beforeFiles.keys(), ...afterFiles.keys()])].sort().flatMap((path) => {
    const before = beforeFiles.get(path)
    const after = afterFiles.get(path)
    return before === after ? [] : [{ path, before, after }]
  })
  const paths = new Set(files.map(({ path }) => path))
  const affected = new Set(changes.flatMap((change) => change.frames))
  for (const frame of [...base.frames, ...next.frames])
    if ([frame.source, frame.preview, frame.generatedCss, frame.layout].some((path) => paths.has(path)))
      affected.add(frame.id)
  const frameIds = [...affected].sort()
  const affectedFrames = frameIds.map((id) => ({
    id,
    pageIds: [
      ...new Set([...base.frames, ...next.frames].filter((frame) => frame.id === id).map((frame) => frame.pageId)),
    ],
    before: base.frames.find((frame) => frame.id === id)?.version,
    after: next.frames.find((frame) => frame.id === id)?.version,
  }))
  return { from: base.revision, to: next.revision, changes, affectedFrames, files }
}
