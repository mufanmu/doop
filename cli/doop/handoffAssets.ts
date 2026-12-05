import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import type { CustomFont } from '../../shared/fonts.ts'
import { CliError } from './errors.ts'
import { rewriteSvg } from './handoffSvg.ts'
import { hashOf } from './project.ts'

export type ResourceKind =
  'image' | 'font' | 'stylesheet' | 'media' | 'link' | 'texture' | 'svg-symbol' | 'svg-dependency'
type Bytes = Map<string, string | Buffer>

interface Reference {
  kind: ResourceKind
  source: string
  frames: Set<string>
  replacement?: string
  symbol?: string
  vectorSource?: string
  resolvedUrl?: URL
  dependencies: Set<Reference>
  losses: Set<string>
  detail: Record<string, unknown>
}

const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/svg+xml', 'image/avif'])
const FONT_TYPES = new Set(['font/woff', 'font/woff2', 'font/ttf', 'font/otf', 'application/font-woff'])
const ASSET_PATH = /^\/a\/[a-z0-9_-]{1,128}\.(?:png|jpe?g|gif|webp|svg|avif|woff2?|ttf|otf)$/i
const BACKGROUND_PATH = /^\/bg\/[a-z0-9_-]{1,128}\.webp$/i
const MAX_ASSET_BYTES = 50 * 1024 * 1024
const MIME_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/svg+xml': 'svg.txt',
  'image/avif': 'avif',
}

function parseUrl(source: string, base: string): URL | undefined {
  try {
    return new URL(source, base)
  } catch {
    return undefined
  }
}

export function isLfsPointer(bytes: Buffer): boolean {
  return /^version https:\/\/git-lfs\.github\.com\/spec\/v1(?:\r?\n|$)/.test(bytes.toString('ascii', 0, 64))
}

function matchesMime(bytes: Buffer, mime: string): boolean {
  const signature = bytes.toString('latin1', 0, 32)
  switch (mime) {
    case 'image/png':
      return signature.startsWith('\x89PNG\r\n\x1a\n')
    case 'image/jpeg':
      return signature.startsWith('\xff\xd8\xff')
    case 'image/gif':
      return /^GIF8[79]a/.test(signature)
    case 'image/webp':
      return signature.startsWith('RIFF') && signature.slice(8, 12) === 'WEBP'
    case 'image/avif':
      return signature.slice(4, 8) === 'ftyp' && /avi[fs]/.test(signature.slice(8))
    case 'image/svg+xml':
      return /^\s*(?:<\?xml[^>]*>\s*|<!--[\s\S]*?-->\s*|<!doctype\s+svg[^>]*>\s*)*<svg[\s>]/i.test(
        bytes.toString('utf8', 0, 4096),
      )
    case 'font/woff':
    case 'application/font-woff':
      return signature.startsWith('wOFF')
    case 'font/woff2':
      return signature.startsWith('wOF2')
    case 'font/otf':
      return signature.startsWith('OTTO')
    case 'font/ttf':
      return signature.startsWith('\x00\x01\x00\x00') || signature.startsWith('true')
    default:
      return false
  }
}

export function licensesFrom(file?: string): Map<string, Buffer> {
  const licenses = new Map<string, Buffer>()
  if (!file) return licenses
  const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'))
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
    throw new CliError('font licenses must map /a/<font-id>.<ext> to a license text file')
  for (const [path, licenseFile] of Object.entries(parsed)) {
    if (!ASSET_PATH.test(path) || typeof licenseFile !== 'string' || !licenseFile)
      throw new CliError(`invalid font license entry: ${path}`)
    const bytes = readFileSync(resolve(dirname(file), licenseFile))
    if (!bytes.length || bytes.length > 256 * 1024 || bytes.includes(0))
      throw new CliError(`provide a nonempty text license for ${path} (up to 256 KiB)`)
    licenses.set(path, bytes)
  }
  return licenses
}

/** Doop /a/ references are immutable. Only fetch those from the explicitly selected server,
 * with no credentials or redirects. Third-party references are recorded and disabled. */
export class HandoffAssets {
  private readonly refs = new Map<string, Reference>()
  private readonly licenses: Map<string, Buffer>
  private readonly files: Bytes
  private readonly server: string
  private readonly assetOrigin: string
  private readonly faces: readonly CustomFont[]

  constructor(
    files: Bytes,
    server: string,
    assetOrigin: string,
    faces: readonly CustomFont[],
    licenses: Map<string, Buffer>,
  ) {
    this.files = files
    this.server = server
    this.assetOrigin = assetOrigin
    this.faces = faces
    this.licenses = licenses
  }

  private reference(source: string, kind: ResourceKind): Reference {
    const key = `${kind}:${source}`
    let ref = this.refs.get(key)
    if (!ref) {
      ref = { kind, source, frames: new Set(), dependencies: new Set(), losses: new Set(), detail: {} }
      this.refs.set(key, ref)
    }
    return ref
  }

  discover(frame: string, source: string, kind: ResourceKind): string {
    if (source && (!source.startsWith('#') || kind === 'texture')) this.reference(source, kind).frames.add(frame)
    return source
  }

  resolve(source: string, kind: ResourceKind): string {
    return source.startsWith('#') && kind !== 'texture'
      ? source
      : (this.refs.get(`${kind}:${source}`)?.replacement ?? '')
  }

  inventory() {
    const locator = (ref: Reference) => {
      if (!/^data:/i.test(ref.source)) return ref.source
      const sha256 = typeof ref.detail.sha256 === 'string' ? ref.detail.sha256 : hashOf(ref.source)
      return `data:sha256:${sha256}`
    }
    return [...this.refs.values()].map((ref) => ({
      kind: ref.kind,
      source: locator(ref),
      frames: [...ref.frames].sort(),
      ...ref.detail,
      ...(ref.dependencies.size && {
        dependencies: [...ref.dependencies].map((dep) => ({
          kind: dep.kind,
          source: locator(dep),
          status: dep.detail.status,
        })),
      }),
      ...(ref.losses.size && { losses: [...ref.losses].sort() }),
    }))
  }

  symbolsFor(frame: string): string[] {
    return [
      ...new Set([...this.refs.values()].flatMap((ref) => (ref.symbol && ref.frames.has(frame) ? [ref.symbol] : []))),
    ]
  }

  async materialize(): Promise<void> {
    let batch = [...this.refs.values()]
    const loaded = new Set<Reference>()
    for (let depth = 0; batch.length && depth < 16; depth++) {
      for (let i = 0; i < batch.length; i += 6) await Promise.all(batch.slice(i, i + 6).map((ref) => this.load(ref)))
      // Discover in document order after the parallel reads so the export is reproducible.
      for (const ref of batch) {
        loaded.add(ref)
        if (ref.vectorSource)
          this.vector(ref, (source, kind) => {
            ref.dependencies.add(this.reference(source, kind))
            return source
          })
      }
      batch = [...this.refs.values()].filter((ref) => !loaded.has(ref))
    }
    for (const ref of batch) ref.detail = { status: 'missing', reason: 'svg-dependency-depth-limit' }

    const spread = (ref: Reference, frame: string, seen: Set<Reference>) => {
      if (seen.has(ref)) return
      seen.add(ref)
      ref.frames.add(frame)
      for (const dep of ref.dependencies) spread(dep, frame, seen)
    }
    for (const ref of this.refs.values()) for (const frame of ref.frames) spread(ref, frame, new Set())

    const built = new Set<Reference>()
    const render = (ref: Reference, stack: Set<Reference>): string => {
      if (!ref.vectorSource || built.has(ref)) return ref.replacement ?? ''
      if (stack.has(ref)) return ''
      stack.add(ref)
      const result = this.vector(ref, (source, kind) => {
        const dependency = this.reference(source, kind)
        const replacement = render(dependency, stack)
        if (!replacement || dependency.detail.status === 'partial') ref.losses.add('svg-dependency-unavailable')
        return replacement
      })
      stack.delete(ref)
      built.add(ref)
      if (result?.target) {
        ref.replacement = result.target
        ref.symbol = result.markup
      } else if (result)
        ref.replacement = this.dataUrl('image/svg+xml', Buffer.from(result.markup), ref.resolvedUrl?.hash)
      if (!result || ref.losses.size)
        ref.detail = { ...ref.detail, status: 'partial', reason: 'svg-references-incomplete' }
      return ref.replacement ?? ''
    }
    for (const ref of this.refs.values()) render(ref, new Set())
  }

  private vector(ref: Reference, onResource: (source: string, kind: ResourceKind) => string) {
    const identity = typeof ref.detail.canonicalSource === 'string' ? ref.detail.canonicalSource : ref.source
    const prefix = `doop-handoff-svg-${hashOf(identity)}`
    const fragment = ref.resolvedUrl?.hash.slice(1) ?? ''
    const svg = rewriteSvg(
      ref.vectorSource!,
      (source, kind) => {
        if (!source) return ''
        const resolved = parseUrl(source, ref.resolvedUrl?.href ?? this.assetOrigin)?.href ?? source
        return onResource(resolved, kind)
      },
      (reason) => ref.losses.add(reason),
      ref.kind === 'svg-symbol' ? { prefix, fragment } : undefined,
    )
    if (!svg && !ref.losses.size) ref.losses.add('invalid-svg-document')
    return svg
  }

  private dataUrl(mime: string, bytes: Buffer, fragment = ''): string {
    return `data:${mime};base64,${bytes.toString('base64')}${fragment}`
  }

  private async load(ref: Reference): Promise<void> {
    const missing = (reason: string, status = 'missing') => {
      ref.detail = { ...ref.detail, status, reason }
    }
    if (!['image', 'font', 'texture', 'svg-symbol'].includes(ref.kind)) {
      const reason =
        ref.kind === 'svg-dependency'
          ? 'nested-external-svg-use-unsupported'
          : ref.kind === 'link'
            ? 'navigation-disabled'
            : 'external-content-disabled'
      missing(reason, 'linked')
      return
    }
    const url = parseUrl(ref.source, this.assetOrigin)
    if (!url) {
      missing('invalid-reference')
      return
    }
    const inline = url.protocol === 'data:'
    const font = ref.kind === 'font'
    if (inline && font) {
      missing('embedded-source-unavailable-for-redistribution')
      return
    }
    if (
      !inline &&
      ((url.origin !== this.assetOrigin && url.origin !== this.server) ||
        (!ASSET_PATH.test(url.pathname) && !BACKGROUND_PATH.test(url.pathname)) ||
        url.username ||
        url.password)
    ) {
      missing('outside-doop-asset-store', 'linked')
      return
    }
    ref.resolvedUrl = url
    const face = font ? this.faces.find((candidate) => new URL(candidate.url).pathname === url.pathname) : undefined
    if (face) {
      const { family, weight, style, format, fileName } = face
      ref.detail.face = { id: face.id, family, weight, style, format, fileName }
    }
    const license = font ? this.licenses.get(url.pathname) : undefined
    if (font && !license) {
      missing('font-license-not-provided')
      return
    }
    try {
      const response = await fetch(inline ? url : new URL(url.pathname, this.server), {
        credentials: 'omit',
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      })
      const mime = response.headers.get('content-type')?.split(';')[0]?.toLowerCase() ?? ''
      const supported =
        (font ? FONT_TYPES : IMAGE_TYPES).has(mime) &&
        (ref.kind !== 'svg-symbol' || mime === 'image/svg+xml') &&
        (ref.kind !== 'texture' || mime !== 'image/svg+xml')
      if (!response.ok) {
        await response.body?.cancel()
        missing(`asset-http-${response.status}`)
        return
      }
      const bytes = await readAsset(response)
      if (!bytes) {
        missing('asset-size-limit')
        return
      }
      if (isLfsPointer(bytes) || !supported || !matchesMime(bytes, mime)) {
        missing(
          isLfsPointer(bytes)
            ? 'git-lfs-pointer'
            : !supported
              ? 'unexpected-content-type'
              : 'asset-bytes-do-not-match-type',
        )
        return
      }
      const sha256 = hashOf(bytes)
      const ext = font ? url.pathname.split('.').at(-1)!.toLowerCase() : MIME_EXT[mime]
      const file = `${font ? 'fonts' : 'assets'}/${sha256}.${ext}`
      this.files.set(file, bytes)
      const licensePath = license ? `fonts/${hashOf(license)}.license.txt` : undefined
      if (licensePath && license) this.files.set(licensePath, license)
      const canonicalSource = inline ? `data:sha256:${sha256}` : url.pathname + url.hash
      ref.detail = {
        ...ref.detail,
        status: inline ? 'embedded' : 'bundled',
        file,
        sha256,
        mime,
        canonicalSource,
        license: licensePath ?? 'unrecorded',
      }
      if (mime === 'image/svg+xml') ref.vectorSource = bytes.toString('utf8')
      else ref.replacement = this.dataUrl(mime, bytes, url.hash)
    } catch {
      missing('asset-fetch-failed')
    }
  }
}

async function readAsset(response: Response): Promise<Buffer | undefined> {
  const reader = response.body?.getReader()
  if (!reader) return undefined
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return size ? Buffer.concat(chunks, size) : undefined
    size += value.byteLength
    if (size > MAX_ASSET_BYTES) {
      await reader.cancel()
      return undefined
    }
    chunks.push(value)
  }
}
