import { parse, parseFragment, serialize, type DefaultTreeAdapterTypes as Tree } from 'parse5'
import postcss, { type AtRule, type Declaration, type Root } from 'postcss'
import { HANDOFF_MARKER, type HandoffFrame } from '../../shared/developerHandoff.ts'
import { DOOP_ATTR } from '../../shared/doopAttrs.ts'
import { parseInteractions, readInteractionAttrs, type Interaction } from '../../shared/prototype.ts'
import { GLSL_TYPE, readShaderDefinition, type ShaderDefinition } from '../../shared/shaderDefinition.ts'
import { cssUnescape, cssUrls, type RewriteResource as Rewrite } from './handoffCssUrls.ts'

export interface HandoffObject {
  kind: string
  id: string
  frames: string[]
  values: Record<string, unknown>
}

export interface PreviewFrame {
  html: string
  css: string
  lang?: string
  objects: HandoffObject[]
  layout: { source: string; selector?: string; conditions: string[]; property: string; value: string }[]
  interactions: { anchor: string; interactions: Interaction[] }[]
  losses: { reason: string; at: string }[]
  shaders: (ShaderDefinition & { scope?: string; effect?: string })[]
  hasShaderCanvas: boolean
}

type Attr = Tree.Element['attrs'][number]
const SVG_NS = 'http://www.w3.org/2000/svg'
const HTML_NS = 'http://www.w3.org/1999/xhtml'
const SAFE_META = `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; img-src data: blob:; font-src data:; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'">`
const ACTIVE = new Set([
  'script',
  'iframe',
  'frame',
  'frameset',
  'object',
  'embed',
  'base',
  'portal',
  'fencedframe',
  'animate',
  'animatetransform',
  'set',
])
const URL_ATTRS = new Set([
  'src',
  'srcset',
  'imagesrcset',
  'poster',
  'background',
  'href',
  'action',
  'formaction',
  'ping',
  'data',
  'srcdoc',
  'attributionsrc',
  'manifest',
  'lowsrc',
  'dynsrc',
  'longdesc',
  'codebase',
  'archive',
  'profile',
  'itemid',
])
const LAYOUT_PROP =
  /^(?:display|position|inset(?:-.+)?|(?:min-|max-)?(?:width|height|inline-size|block-size)|margin(?:-.+)?|padding(?:-.+)?|gap|(?:column|row)-gap|grid(?:-.+)?|flex(?:-.+)?|order|align-.+|justify-.+|place-.+|container(?:-.+)?|overflow(?:-.+)?|white-space|word-break|overflow-wrap|writing-mode|line-break|font(?:-.+)?|line-height|letter-spacing)$/i

function attr(el: Tree.Element, name: string): string | undefined {
  return el.attrs.find((item) => item.name === name)?.value
}

function element(node: Tree.ChildNode): node is Tree.Element {
  return 'tagName' in node
}

function attrsJson(value?: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(value ?? '{}')
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>
  } catch {
    // The original attribute stays in the source file for inspection.
  }
  return {}
}

function inFontFace(decl: Declaration): boolean {
  return decl.parent?.type === 'atrule' && decl.parent.name.toLowerCase() === 'font-face'
}

function cssConditions(decl: Declaration): string[] {
  const conditions: string[] = []
  for (
    let parent: Declaration['parent'] | Root['parent'] = decl.parent;
    parent && parent.type !== 'document';
    parent = parent.parent
  ) {
    if (parent.type === 'atrule') conditions.unshift(`@${parent.name} ${parent.params}`.trimEnd())
  }
  return conditions
}

/** URL tokens in srcset end at whitespace, except a trailing comma terminates a candidate.
 * A comma within an inline image URL belongs to that URL. */
function srcset(value: string, rewrite: Rewrite): string {
  const kept: string[] = []
  for (const [, url = '', descriptor = ''] of value.matchAll(/\s*,*\s*((?:data:[^\s]+|[^\s,]+))([^,]*),?/gi)) {
    const mapped = rewrite(url.replace(/,+$/, ''), 'image')
    if (mapped) kept.push(mapped + descriptor)
  }
  return kept.join(', ')
}

function remapAttribute(item: Attr, tag: string, rewrite: Rewrite): boolean {
  const name = item.name.toLowerCase()
  if (name.startsWith('on') || (item.prefix === 'xml' && name === 'base')) return false
  if (!URL_ATTRS.has(name)) {
    if (name !== 'style' && /url\(/i.test(item.value)) item.value = cssUrls(item.value, rewrite, 'image')
    return true
  }
  const value = item.value.trim()
  if (name === 'srcset' || name === 'imagesrcset') item.value = srcset(value, rewrite)
  else if (name === 'href' && tag === 'use') item.value = rewrite(value, 'svg-symbol')
  else if (name === 'href' && value.startsWith('#')) return true
  else if (
    name === 'poster' ||
    name === 'background' ||
    (name === 'href' && (tag === 'image' || tag === 'feimage')) ||
    (name === 'src' && (tag === 'img' || tag === 'input'))
  ) {
    item.value = rewrite(value, 'image')
  } else {
    rewrite(value, name === 'href' || name === 'action' || name === 'formaction' ? 'link' : 'media')
    return false
  }
  return !!item.value
}

/** Collect from the expanded design, then run again with offline replacements. Values are
 * the declarations we read, never inferred CSS or business behavior. */
export function inspectPreview(frame: HandoffFrame, rewrite: Rewrite, symbols: readonly string[] = []): PreviewFrame {
  const doc = parse(frame.rendered)
  const result: PreviewFrame = {
    html: '',
    css: '',
    objects: [],
    interactions: [],
    layout: [],
    losses: [],
    shaders: [],
    hasShaderCanvas: false,
  }
  const blocks: string[] = []
  const stableIds = new Set<string>()
  const sources = new Map<string, string | undefined>()
  const usedSources = new Map<string, string>()
  const usedLocalSources = new Map<Tree.Element, Map<string, string>>()
  const vectorIds = new Set<string>()
  const documentedInstances = new Map(frame.instances.map((instance) => [instance.id, instance]))
  let styleIndex = 0
  const add = (kind: string, id: string, values: Record<string, unknown>) => {
    result.objects.push({ kind, id: `${frame.id}/${id}`, frames: [frame.id], values })
  }
  const lose = (reason: string, at: string) => result.losses.push({ reason, at })

  function inertSource(node: Tree.Element): boolean {
    return (
      node.namespaceURI === HTML_NS &&
      node.tagName === 'script' &&
      attr(node, 'type') === GLSL_TYPE &&
      attr(node, 'src') === undefined
    )
  }
  function index(parent: Tree.ParentNode) {
    for (const node of parent.childNodes) {
      if (!element(node)) continue
      const id = attr(node, 'id')
      if (id && inertSource(node)) {
        const text = node.childNodes.map((child) => ('value' in child ? child.value : '')).join('')
        sources.set(id, sources.has(id) ? undefined : text)
      }
      if (id && node.namespaceURI === SVG_NS && !ACTIVE.has(node.tagName.toLowerCase())) vectorIds.add(id)
      if (!ACTIVE.has(node.tagName.toLowerCase())) index(node)
    }
  }
  index(doc)

  function shader(node: Tree.Element, locator: string) {
    const source = attr(node, DOOP_ATTR.shader)
    if (source === undefined) {
      lose('canvas-effect-not-declared', locator)
      return
    }
    result.hasShaderCanvas = true
    const local = new Map<string, string | undefined>()
    for (const child of node.childNodes) {
      if (!element(child) || !inertSource(child)) continue
      const name = attr(child, DOOP_ATTR.shaderSource)
      if (!name) continue
      const text = child.childNodes.map((item) => ('value' in item ? item.value : '')).join('')
      local.set(name, local.has(name) ? undefined : text)
    }
    const { definition, reason } = readShaderDefinition(
      {
        source,
        vertex: attr(node, DOOP_ATTR.shaderVertex),
        uniforms: attr(node, DOOP_ATTR.shaderUniforms),
        p3Uniforms: attr(node, DOOP_ATTR.shaderP3Uniforms),
        textures: attr(node, DOOP_ATTR.shaderTextures),
        time: attr(node, DOOP_ATTR.shaderTime),
        speed: attr(node, DOOP_ATTR.shaderSpeed),
        mipmaps: attr(node, DOOP_ATTR.shaderMipmaps),
      },
      (id) => (local.has(id) ? local.get(id) : sources.get(id)),
    )
    if (!definition) {
      lose(reason, locator)
      return
    }
    const effect = attr(node, DOOP_ATTR.shaderEffect)
    result.shaders.push({ ...definition, ...(local.size ? { scope: locator } : {}), ...(effect ? { effect } : {}) })
    const { entry, modules, uniforms, p3Uniforms, textures, time, speed, vertexEntry, mipmaps } = definition
    const scoped = new Map<string, string>()
    for (const [id, text] of Object.entries(modules)) {
      if (local.has(id)) scoped.set(id, text)
      else usedSources.set(id, text)
    }
    if (scoped.size) usedLocalSources.set(node, scoped)
    add('shader', locator, {
      entry,
      modules: Object.keys(modules),
      ...(vertexEntry ? { vertex: vertexEntry } : {}),
      ...(mipmaps ? { mipmaps } : {}),
      ...(effect ? { effect } : {}),
      uniforms,
      ...(p3Uniforms ? { p3Uniforms } : {}),
      textures,
      time,
      speed,
      renderer: vertexEntry ? 'doop-webgl2' : 'doop-webgl1',
      browserValidation: 'runtime',
    })
    const rewritten = Object.entries(textures).map(([key, ref]): [string, string] => {
      const mapped = rewrite(ref, 'texture')
      if (!mapped) lose('shader-texture-unavailable', `${locator}/${key}`)
      return [key, mapped]
    })
    const textureAttr = node.attrs.find((item) => item.name === DOOP_ATTR.shaderTextures)
    if (textureAttr) textureAttr.value = JSON.stringify(Object.fromEntries(rewritten))
  }

  function stylesheet(raw: string, source: string, media?: string, inlineSelector?: string): string {
    let root: Root
    try {
      root = postcss.parse(raw, { from: undefined })
    } catch {
      lose('css-parse-failed', source)
      return ''
    }
    const occurrences = new Map<string, number>()
    function breakpoint(rule: string, condition: string, selectors: string[]) {
      const signature = JSON.stringify([rule, selectors])
      const occurrence = (occurrences.get(signature) ?? 0) + 1
      occurrences.set(signature, occurrence)
      add('breakpoint', `${source}/${signature}/${occurrence}`, { source, rule, condition, selectors })
    }

    const selectorsIn = (container: Root | AtRule): string[] => {
      const selectors = new Set<string>()
      container.walkRules((rule) => {
        selectors.add(rule.selector)
      })
      return [...selectors].sort()
    }
    if (media) breakpoint('@media', media, selectorsIn(root))
    root.walkAtRules((rule) => {
      const name = rule.name.toLowerCase()
      if (name === 'media' || name === 'container') breakpoint(`@${name}`, rule.params, selectorsIn(rule))
      if (name === 'import') {
        const url = /^\s*(?:url\(\s*)?(?:"([^"]+)"|'([^']+)'|([^\s)]+))/i.exec(rule.params)
        rewrite(cssUnescape(url?.[1] ?? url?.[2] ?? url?.[3] ?? rule.params), 'stylesheet')
        rule.remove()
      }
    })
    root.walkDecls((decl) => {
      const property = decl.prop
      const parent = decl.parent
      if (LAYOUT_PROP.test(property) || property.startsWith('--') || inFontFace(decl)) {
        const selector = parent?.type === 'rule' ? parent.selector : inlineSelector
        result.layout.push({
          source,
          selector,
          conditions: [...(media ? [`@media ${media}`] : []), ...cssConditions(decl)],
          property,
          value: decl.value + (decl.important ? ' !important' : ''),
        })
      }
      decl.value = cssUrls(decl.value, rewrite, inFontFace(decl) ? 'font' : 'image')
    })
    return root.toString()
  }

  function visit(parent: Tree.ParentNode, trail: string, parentId?: string, picture = false): void {
    parent.childNodes = parent.childNodes.filter((node, index) => {
      if (!element(node)) return true
      const tag = node.tagName.toLowerCase()
      const path = `${trail}/${tag}[${index}]`
      const doopId = attr(node, DOOP_ATTR.id)
      const htmlId = attr(node, 'id')
      const id = doopId ? `node:${doopId}` : htmlId ? `html-id:${htmlId}` : undefined
      const locator = id ?? path
      if (ACTIVE.has(tag) || (tag === 'meta' && attr(node, 'http-equiv') !== undefined)) {
        if (inertSource(node)) return false
        if (tag === 'script') lose('authored-script-disabled', locator)
        else if (tag !== 'meta') lose('active-element-disabled', locator)
        const source = attr(node, 'src')
        if (source) rewrite(source, 'media')
        return false
      }
      if (tag === 'link') {
        const href = attr(node, 'href')
        if (href)
          rewrite(
            href,
            (attr(node, 'rel') ?? '').toLowerCase().split(/\s+/).includes('stylesheet') ? 'stylesheet' : 'link',
          )
        return false
      }
      if (tag === 'html') result.lang = attr(node, 'lang')
      if (id) {
        if (stableIds.has(id)) lose('duplicate-element-id', id)
        else {
          stableIds.add(id)
          add('node', id, { reference: doopId ?? htmlId, tag, parentId, layer: attr(node, DOOP_ATTR.name) })
        }
      }
      if (tag === 'canvas' && node.namespaceURI === HTML_NS) shader(node, locator)

      const component = attr(node, DOOP_ATTR.instance)
      if (component) {
        const documented = doopId && documentedInstances.get(doopId)
        const propOverrides = attrsJson(attr(node, DOOP_ATTR.props))
        add('instance', doopId ?? locator, {
          component,
          elementId: doopId,
          renderRevision: attr(node, DOOP_ATTR.rev),
          props: documented ? documented.props : propOverrides,
          propSources: documented ? documented.propSources : undefined,
          propOverrides,
          overrides: documented ? (documented.overrides.parts ?? {}) : attrsJson(attr(node, DOOP_ATTR.overrides)),
          referenceSource: doopId ? 'data-doop-id' : 'snapshot-locator',
        })
      }
      if (attr(node, DOOP_ATTR.lostUse) !== undefined || tag === 'doop-use') lose('unresolved-component', locator)
      const raw = readInteractionAttrs((name) => attr(node, name))
      const interactions = parseInteractions(raw)
      node.attrs = node.attrs.filter((item) => item.name !== 'data-handoff-interaction')
      if (raw.on !== undefined || raw.interactions !== undefined) {
        if (!interactions.length) lose('invalid-prototype-declaration', locator)
        else {
          const anchor = String(result.interactions.length)
          result.interactions.push({ anchor, interactions })
          node.attrs.push({ name: 'data-handoff-interaction', value: anchor })
          add('interaction', locator, {
            elementId: doopId,
            referenceSource: id ? 'authored-id' : 'snapshot-locator',
            interactions,
          })
        }
      }
      // Styles of an expanded instance can expose its prop values. Those stay on the instance
      // in the object diff, while these declarations remain readable in the layout list.
      if (tag === 'style') {
        const componentId = attr(node, DOOP_ATTR.componentCss) ?? attr(node, DOOP_ATTR.detachedCss)
        const source = componentId
          ? `component:${componentId}`
          : attr(node, DOOP_ATTR.tokens) !== undefined
            ? 'canvas-tokens'
            : attr(node, DOOP_ATTR.fonts) !== undefined
              ? 'font-library'
              : `style:${id ?? ++styleIndex}`
        const rawCss = node.childNodes
          .map((part) => (part.nodeName === '#text' && 'value' in part ? part.value : ''))
          .join('')
        const media = attr(node, 'media')
        const css = stylesheet(rawCss, source, media)
        node.childNodes = [{ nodeName: '#text', value: css, parentNode: node }]
        blocks.push(media ? `@media ${media} {\n${css}\n}` : css)
        return true
      }

      node.attrs = node.attrs.filter((item) => {
        if (item.name.startsWith('on')) lose('inline-event-disabled', `${locator}/${item.name}`)
        if (tag === 'source' && !picture && item.name === 'srcset') return false
        if (item.name.startsWith('data-v-shader-')) return false
        const vectorRewrite: Rewrite = (value, kind) => {
          if (value.startsWith('#') && !vectorIds.has(value.slice(1))) {
            lose('svg-local-reference-not-found', `${locator}/${value}`)
            return ''
          }
          return rewrite(value, kind)
        }
        return remapAttribute(item, tag, node.namespaceURI === SVG_NS ? vectorRewrite : rewrite)
      })
      const inline = node.attrs.find((item) => item.name === 'style')
      if (inline) {
        const css = stylesheet(`x{${inline.value}}`, `inline:${locator}`, undefined, locator)
        inline.value = css ? css.slice(2, -1) : ''
      }
      visit(node, path, id ?? parentId, tag === 'picture')
      if ('content' in node) visit((node as Tree.Template).content, path, id ?? parentId)
      return true
    })
  }

  visit(doc, '')
  const html = doc.childNodes.find((node) => element(node) && node.tagName === 'html') as Tree.Element
  const head = html.childNodes.find((node) => element(node) && node.tagName === 'head') as Tree.Element
  const body = html.childNodes.find((node) => element(node) && node.tagName === 'body') as Tree.Element
  function appendSource(parent: Tree.Element, attribute: string, id: string, text: string): void {
    const script = parseFragment(`<script type="${GLSL_TYPE}" ${attribute}="${id}"></script>`)
      .childNodes[0] as Tree.Element
    script.childNodes.push({ nodeName: '#text', value: text, parentNode: script })
    script.parentNode = parent
    parent.childNodes.push(script)
  }
  for (const [id, text] of usedSources) appendSource(head, 'id', id, text)
  for (const [node, programs] of usedLocalSources)
    for (const [id, text] of programs) appendSource(node, DOOP_ATTR.shaderSource, id, text)
  for (const symbol of symbols) body.childNodes.push(...parseFragment(symbol).childNodes)
  head.childNodes.unshift(...parseFragment(SAFE_META).childNodes)
  head.childNodes.unshift({ nodeName: '#comment', data: HANDOFF_MARKER.slice(4, -3), parentNode: head })
  result.html = serialize(doc)
  result.css = blocks.join('\n\n')
  return result
}
