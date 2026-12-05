import {
  colorKey,
  formatColor,
  getStops,
  parseColor,
  parseGradient,
  serializeGradient,
  toHexDigits,
} from '@orshot/colorshot'
import { DOOP_ATTR } from '../../shared/doopAttrs'
import { colorWithAlpha } from '../lib/cssValues'
import { authoredList, cssList, splitCssWords } from '../lib/objectProperties'
import { isLocked, styleTarget } from './dom'
import { postEdited } from './edit'
import { holdStill, releaseStill } from './sheets'
import { flushStyleSave, patchStyle } from './styles'
import type { StylePatch } from './types'

export interface SelectionColor {
  key: string
  hex: string
  opacity: number
  count: number
}

export interface SelectionColorEdit {
  key: string
  hex?: string
  opacity?: number
}

const vectorShape = 'path,rect,circle,ellipse,line,polygon,polyline,text'
const excluded = `head,script,style,template,link,defs,clipPath,mask,marker,pattern,symbol,[${DOOP_ATTR.defs}]`
const borderSides = ['top', 'right', 'bottom', 'left']

interface Paint {
  value: string
  opacity?: number
  gradientStop?: boolean
  set: (value: string, opacity: number) => void
}

function elementPaints(el: Element & ElementCSSInlineStyle, style: CSSStyleDeclaration, patch: StylePatch) {
  const paints: Paint[] = []
  const property = (name: string, opacity?: string) => ({
    value: style.getPropertyValue(name),
    opacity: opacity === undefined ? undefined : +style.getPropertyValue(opacity),
    set: (value: string, alpha: number) => {
      patch[name] = opacity ? value : colorWithAlpha(value, alpha)
      if (opacity) patch[opacity] = String(alpha)
    },
  })

  if (el instanceof SVGElement && el.matches(vectorShape)) {
    paints.push(property('fill', 'fill-opacity'))
    if (parseFloat(style.strokeWidth) > 0) paints.push(property('stroke', 'stroke-opacity'))
  } else if (el instanceof HTMLElement) {
    paints.push(property('background-color'))
    if (Array.from(el.childNodes).some((node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim())) {
      paints.push(property('color'))
      if (parseFloat(style.getPropertyValue('-webkit-text-stroke-width')) > 0)
        paints.push(property('-webkit-text-stroke-color'))
    }
    const borders = new Map<string, string[]>()
    for (const side of borderSides) {
      if (!(parseFloat(style.getPropertyValue(`border-${side}-width`)) > 0)) continue
      const name = `border-${side}-color`
      const value = style.getPropertyValue(name)
      borders.set(value, [...(borders.get(value) ?? []), name])
    }
    for (const [value, names] of borders)
      paints.push({ value, set: (hex, alpha) => names.forEach((name) => (patch[name] = colorWithAlpha(hex, alpha))) })
    if (parseFloat(style.outlineWidth) > 0 && style.outlineStyle !== 'none') paints.push(property('outline-color'))
  }

  for (const name of ['box-shadow', 'text-shadow', 'background-image']) {
    const rendered = style.getPropertyValue(name)
    const authored = authoredList(el.style.getPropertyValue(name), rendered)
    cssList(rendered).forEach((layer, index) => {
      const write = (value: string) => {
        authored[index] = value
        patch[name] = authored.join(', ')
      }
      if (name === 'background-image') {
        const gradient = parseGradient(layer)
        if (!gradient) return
        for (const stop of getStops(gradient))
          paints.push({
            value: stop.color,
            gradientStop: true,
            set: (hex, alpha) => {
              stop.color = colorWithAlpha(hex, alpha)
              write(serializeGradient(gradient))
            },
          })
      } else {
        const words = splitCssWords(layer)
        const colorIndex = words.findIndex((word) => !!parseColor(word))
        if (colorIndex >= 0)
          paints.push({
            value: words[colorIndex]!,
            set: (hex, alpha) => {
              words[colorIndex] = colorWithAlpha(hex, alpha)
              write(words.join(' '))
            },
          })
      }
    })
  }
  return paints
}

/** Read paints for the shader palette without the inspector's editing restrictions. */
export function objectPaintColors(el: Element & ElementCSSInlineStyle, style: CSSStyleDeclaration, opacity: number) {
  const colors: string[] = []
  for (const paint of elementPaints(el, style, {})) {
    const parsed = parseColor(paint.value)
    if (!parsed) continue
    const alpha = parsed.color.alpha * (paint.opacity ?? 1) * opacity
    if (alpha <= 0 && !paint.gradientStop) continue
    const format = parsed.format === 'display-p3' ? 'display-p3' : alpha < 1 ? 'rgb' : 'hex'
    colors.push(formatColor({ ...parsed.color, alpha }, format))
  }
  return colors
}

/** Resolve the current scope on every edit so later document changes never
 * cause a row to write to an element that no longer has that paint. */
export function selectionColors(
  selectors: string[],
  multiple: boolean,
  edit?: SelectionColorEdit,
  batch?: string,
): SelectionColor[] {
  const roots = selectors.map(styleTarget).filter((el) => el && !isLocked(el))
  if (!multiple && !roots.some((el) => el instanceof HTMLElement && el.children.length > 0)) return []
  const groups = new Map<string, SelectionColor>()
  const visited = new Set<Element>()
  const changes = new Map<Element & ElementCSSInlineStyle, StylePatch>()

  function visit(el: Element) {
    if (visited.has(el) || el.matches(excluded) || isLocked(el) || !('style' in el)) return
    visited.add(el)
    const style = getComputedStyle(el)
    if (style.display === 'none' || style.opacity === '0') return
    if (style.visibility === 'visible') {
      const patch: StylePatch = {}
      for (const paint of elementPaints(el as Element & ElementCSSInlineStyle, style, patch)) {
        const parsed = parseColor(paint.value)
        if (!parsed) continue
        const opacity = Math.round(parsed.color.alpha * (paint.opacity ?? 1) * 10000) / 10000
        if (!opacity) continue
        const key = `${colorKey(paint.value).split(',').slice(0, 3).join(',')}:${opacity}`
        const group = groups.get(key)
        if (group) group.count++
        else groups.set(key, { key, hex: `#${toHexDigits(parsed.color).toLowerCase()}`, opacity, count: 1 })
        if (edit?.key === key) {
          const color =
            edit.hex && /^#[0-9a-f]{6}$/i.test(edit.hex)
              ? edit.hex
              : formatColor({ ...parsed.color, alpha: 1 }, parsed.format, parsed.style)
          paint.set(color, Math.min(1, Math.max(0, edit.opacity ?? opacity)))
        }
      }
      if (Object.keys(patch).length) changes.set(el as Element & ElementCSSInlineStyle, patch)
    }
    for (const child of el.children) visit(child)
  }

  if (edit) flushStyleSave()
  for (const root of roots) if (root) visit(root)
  if (changes.size) {
    holdStill()
    try {
      for (const [el, patch] of changes) patchStyle(el, patch)
      postEdited(true, batch)
    } finally {
      releaseStill()
    }
    return selectionColors(selectors, multiple)
  }
  return [...groups.values()].sort((a, b) => b.count - a.count || a.hex.localeCompare(b.hex))
}
