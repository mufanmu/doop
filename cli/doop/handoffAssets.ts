import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import type { CustomFont } from '../../shared/fonts.ts'
import { CliError } from './errors.ts'
import { hashOf } from './project.ts'

export type ResourceKind = 'image' | 'font' | 'stylesheet' | 'media' | 'link'
type Bytes = Map<string, string | Buffer>

interface Reference {
  kind: ResourceKind
  source: string
  frames: Set<string>
  replacement?: string
  detail: Record<string, unknown>
}

const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/svg+xml', 'image/avif'])
const FONT_TYPES = new Set(['font/woff', 'font/woff2', 'font/ttf', 'font/otf', 'application/font-woff'])
const ASSET_PATH = /^\/a\/[a-z0-9_-]{1,128}\.(?:png|jpe?g|gif|webp|svg|avif|woff2?|ttf|otf)$/i
const MAX_ASSET_BYTES = 50 * 1024 * 1024

function licensesFrom(file?: string): Map<string, Buffer> {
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

  constructor(files: Bytes, server: string, assetOrigin: string, faces: readonly CustomFont[], licenseFile?: string) {
    this.files = files
    this.server = server
    this.assetOrigin = assetOrigin
    this.faces = faces
    this.licenses = licensesFrom(licenseFile)
  }

  discover(frame: string, source: string, kind: ResourceKind): string {
    if (!source || source.startsWith('#')) return source
    const key = `${kind}:${source}`
    let ref = this.refs.get(key)
    if (!ref) {
      ref = { kind, source, frames: new Set(), detail: {} }
      this.refs.set(key, ref)
    }
    ref.frames.add(frame)
    return source
  }

  resolve(source: string, kind: ResourceKind): string {
    return source.startsWith('#') ? source : (this.refs.get(`${kind}:${source}`)?.replacement ?? '')
  }

  inventory() {
    return [...this.refs.values()].map(({ kind, source, frames, detail }) => ({
      kind,
      source: source.startsWith('data:') ? `data:sha256:${hashOf(source)}` : source,
      frames: [...frames].sort(),
      ...detail,
    }))
  }

  async materialize(): Promise<void> {
    const refs = [...this.refs.values()]
    for (let i = 0; i < refs.length; i += 6) await Promise.all(refs.slice(i, i + 6).map((ref) => this.load(ref)))
  }

  private async load(ref: Reference): Promise<void> {
    const missing = (reason: string, status = 'missing') => {
      ref.detail = { ...ref.detail, status, reason }
    }
    if (ref.kind !== 'image' && ref.kind !== 'font') {
      missing(ref.kind === 'link' ? 'navigation-disabled' : 'external-content-disabled', 'linked')
      return
    }
    if (ref.source.startsWith('data:')) {
      const mime = /^data:([^;,]+)/i.exec(ref.source)?.[1]?.toLowerCase() ?? ''
      if (ref.kind === 'image' && IMAGE_TYPES.has(mime)) {
        ref.replacement = ref.source.replace(/[<>"\s]/g, (character) => encodeURIComponent(character))
        ref.detail = { status: 'embedded', mime, provenance: 'authored-data-url' }
      } else missing('embedded-source-unavailable-for-redistribution')
      return
    }
    let url: URL
    try {
      url = new URL(ref.source, this.assetOrigin)
    } catch {
      missing('invalid-reference')
      return
    }
    if (
      (url.origin !== this.assetOrigin && url.origin !== this.server) ||
      !ASSET_PATH.test(url.pathname) ||
      url.username ||
      url.password
    ) {
      missing('outside-doop-asset-store', 'linked')
      return
    }
    const font = ref.kind === 'font'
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
      const response = await fetch(new URL(url.pathname, this.server), {
        credentials: 'omit',
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      })
      const mime = response.headers.get('content-type')?.split(';')[0]?.toLowerCase() ?? ''
      if (!response.ok || !(font ? FONT_TYPES : IMAGE_TYPES).has(mime)) {
        await response.body?.cancel()
        missing(response.ok ? 'unexpected-content-type' : `asset-http-${response.status}`)
        return
      }
      const bytes = await readAsset(response)
      if (!bytes) {
        missing('asset-size-limit')
        return
      }
      const sha256 = hashOf(bytes)
      const ext = url.pathname.split('.').at(-1)!.toLowerCase()
      // Keep uploaded SVG bytes inspectable without starting them as an active SVG document.
      const file = `${font ? 'fonts' : 'assets'}/${sha256}.${ext}${mime === 'image/svg+xml' ? '.txt' : ''}`
      this.files.set(file, bytes)
      const licensePath = license ? `fonts/${hashOf(license)}.license.txt` : undefined
      if (licensePath && license) this.files.set(licensePath, license)
      ref.detail = { ...ref.detail, status: 'bundled', file, sha256, mime, license: licensePath ?? 'unrecorded' }
      ref.replacement = `data:${mime};base64,${bytes.toString('base64')}${url.hash}`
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
