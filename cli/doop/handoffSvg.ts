import { parseFragment, serializeOuter, type DefaultTreeAdapterTypes as Tree } from 'parse5'
import postcss from 'postcss'
import { cssUrls, type RewriteResource } from './handoffCssUrls.ts'

const SVG_NS = 'http://www.w3.org/2000/svg'
const NODES = new Set(
  (
    'svg g defs symbol use path rect circle ellipse line polyline polygon lineargradient radialgradient stop ' +
    'clippath mask pattern marker filter feblend fecolormatrix fecomponenttransfer fecomposite feconvolvematrix ' +
    'fediffuselighting fedisplacementmap fedistantlight fedropshadow feflood fefunca fefuncb fefuncg fefuncr ' +
    'fegaussianblur feimage femerge femergenode femorphology feoffset fepointlight fespecularlighting ' +
    'fespotlight fetile feturbulence image text tspan textpath title desc metadata style'
  ).split(' '),
)

/** Rebuilds the display copy; the original SVG bytes are kept in the package separately. */
export function rewriteSvg(
  svg: string,
  rewrite: RewriteResource,
  lose: (reason: string) => void,
  symbol?: { prefix: string; fragment: string },
) {
  const file = parseFragment(svg)
  const root = file.childNodes.find((node) => 'tagName' in node && node.tagName === 'svg') as Tree.Element | undefined
  if (!root) return undefined
  const ids = new Map<string, string>()
  const tag = (node: Tree.Element) => node.tagName.toLowerCase()
  const supported = (node: Tree.Element) =>
    node.namespaceURI === SVG_NS && NODES.has(tag(node)) && !(symbol && tag(node) === 'style')

  function collect(parent: Tree.Element) {
    const id = parent.attrs.find((attr) => attr.name === 'id')
    if (id) {
      if (ids.has(id.value)) lose('duplicate-svg-id')
      else ids.set(id.value, symbol ? `${symbol.prefix}-${ids.size}` : id.value)
      id.value = ids.get(id.value)!
    }
    parent.childNodes = parent.childNodes.filter((node) => {
      if (!('tagName' in node)) return node.nodeName === '#text'
      if (supported(node)) {
        collect(node)
        return true
      }
      lose(`svg-element-unavailable:${tag(node)}`)
      return false
    })
  }
  collect(root)
  const target = symbol && (symbol.fragment ? ids.get(symbol.fragment) : `${symbol.prefix}-root`)
  if (symbol && !target) {
    lose('svg-symbol-not-found')
    return undefined
  }
  if (symbol && !symbol.fragment) {
    const id = root.attrs.find((attr) => attr.name === 'id')
    if (id) {
      const original = [...ids].find(([, mapped]) => mapped === id.value)
      if (original) ids.set(original[0], target!)
      id.value = target!
    } else root.attrs.push({ name: 'id', value: target! })
  }
  if (!root.attrs.some((attr) => attr.name === 'xmlns')) root.attrs.push({ name: 'xmlns', value: SVG_NS })

  const url: RewriteResource = (value, kind) => {
    const source = value.trim()
    if (!source.startsWith('#')) return rewrite(source, kind)
    const id = ids.get(source.slice(1))
    if (!id) lose('svg-local-reference-not-found')
    return id ? `#${id}` : ''
  }

  function clean(node: Tree.Element) {
    const name = tag(node)
    node.attrs = node.attrs.filter((attr) => {
      const key = attr.name.toLowerCase()
      if (key.startsWith('on') || key === 'base' || key === 'src' || key === 'srcset') {
        lose(`svg-attribute-unavailable:${key}`)
        return false
      }
      if (key === 'href') {
        if (attr.value.trim().startsWith('#')) attr.value = url(attr.value, 'image')
        else if (name === 'image' || name === 'feimage') attr.value = url(attr.value, 'image')
        else {
          url(attr.value, name === 'use' ? 'svg-dependency' : 'link')
          return false
        }
        return !!attr.value
      }
      if (key === 'style' || /url\(/i.test(attr.value)) attr.value = cssUrls(attr.value, url, 'image')
      return true
    })
    if (name === 'style') {
      const raw = node.childNodes.map((child) => ('value' in child ? child.value : '')).join('')
      try {
        const css = postcss.parse(raw, { from: undefined })
        css.walkAtRules('import', (rule) => {
          rewrite(rule.params, 'stylesheet')
          rule.remove()
        })
        css.walkDecls((decl) => {
          const kind =
            decl.parent?.type === 'atrule' && decl.parent.name.toLowerCase() === 'font-face' ? 'font' : 'image'
          decl.value = cssUrls(decl.value, url, kind)
        })
        node.childNodes = [{ nodeName: '#text', value: css.toString(), parentNode: node }]
      } catch {
        node.childNodes = []
        lose('svg-css-parse-failed')
      }
    }
    for (const child of node.childNodes) if ('tagName' in child) clean(child)
  }
  clean(root)
  const markup = serializeOuter(root)
  if (target)
    return {
      markup: `<svg xmlns="${SVG_NS}" width="0" height="0" aria-hidden="true" style="position:absolute"><defs>${markup}</defs></svg>`,
      target: `#${target}`,
    }
  return { markup }
}
