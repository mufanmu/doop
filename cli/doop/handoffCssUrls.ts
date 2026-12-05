import type { ResourceKind } from './handoffAssets.ts'

export type RewriteResource = (url: string, kind: ResourceKind) => string

const CSS_URL = /url\(\s*(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|((?:\\.|[^)\\])*?))\s*\)/gi
const QUOTED = /"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'/g

export function cssUnescape(text: string): string {
  return text.replace(
    /\\(?:([\da-f]{1,6})[ \t\r\n\f]?|(\r\n|[\r\n\f])|(.)|$)/gi,
    (_match, hex?: string, newline?: string, literal?: string) => {
      if (!hex) return newline ? '' : (literal ?? '')
      const code = Number.parseInt(hex, 16)
      return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : '\uFFFD'
    },
  )
}

export function cssUrls(value: string, rewrite: RewriteResource, kind: ResourceKind): string {
  // CSS image-set also permits quoted URLs without url(). It has no font source variant.
  if (kind === 'image')
    value = value.replace(/(?:-webkit-)?image-set\((?:[^()]|\([^()]*\))*\)/gi, (set) =>
      set.replace(QUOTED, (quoted, double?: string, single?: string, index?: number) => {
        if (index !== undefined && /(?:url|type)\(\s*$/i.test(set.slice(0, index))) return quoted
        const mapped = rewrite(cssUnescape(double ?? single ?? ''), kind)
        return JSON.stringify(mapped || 'data:,')
      }),
    )
  return value.replace(CSS_URL, (_match, double?: string, single?: string, bare?: string) => {
    const resolved = rewrite(cssUnescape(double ?? single ?? bare ?? ''), kind)
    return `url(${JSON.stringify(resolved || 'data:,')})`
  })
}
