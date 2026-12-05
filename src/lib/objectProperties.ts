import { splitTopLevel } from '@orshot/colorshot'
import type { PlainMessageKey } from './i18n'

export const CORNERS = [
  ['border-top-left-radius', 'inspector.radiusTopLeft'],
  ['border-top-right-radius', 'inspector.radiusTopRight'],
  ['border-bottom-left-radius', 'inspector.radiusBottomLeft'],
  ['border-bottom-right-radius', 'inspector.radiusBottomRight'],
] as const satisfies ReadonlyArray<readonly [string, PlainMessageKey]>

export const BACKGROUND_LAYER_DEFAULTS = {
  'background-position': '0% 0%',
  'background-size': 'auto',
  'background-repeat': 'repeat',
  'background-origin': 'padding-box',
  'background-clip': 'border-box',
  'background-attachment': 'scroll',
  'background-blend-mode': 'normal',
}

export const OBJECT_CSS = [
  ...CORNERS.map(([name]) => name),
  ...Object.keys(BACKGROUND_LAYER_DEFAULTS),
  'align-content',
  'box-shadow',
  'border-top-style',
  'border-right-style',
  'border-bottom-style',
  'border-left-style',
  'filter',
  'column-gap',
  'row-gap',
  'letter-spacing',
  'line-height',
  'max-height',
  'max-width',
  'min-height',
  'mix-blend-mode',
  'outline-color',
  'outline-offset',
  'outline-style',
  'outline-width',
  'text-decoration-line',
  'text-overflow',
  'text-shadow',
  'text-transform',
  'text-wrap',
  'text-wrap-mode',
  'word-break',
  '-webkit-text-stroke-color',
  '-webkit-text-stroke-width',
] as const

export function cssList(value: string | undefined): string[] {
  return value && value !== 'none' ? splitTopLevel(value, ',') : []
}

/** Retain authored units and variables when the list maps to the parts Chrome renders. */
export function authoredList(inline: string | undefined, computed: string | undefined): string[] {
  const rendered = cssList(computed)
  const authored = cssList(inline)
  return authored.length === rendered.length ? authored : rendered
}

/** Empty removes the declaration. Undefined leaves an invalid draft unapplied. */
export function cssInput(property: string, input: string, numericUnit = 'px'): string | null | undefined {
  const value = input.trim()
  if (!value) return null
  const candidate = /^[-+]?(?:\d+\.?\d*|\.\d+)$/.test(value) ? `${value}${numericUnit}` : value
  return CSS.supports(property, candidate) ? candidate : undefined
}

/** An image and its position/size/etc. move together. CSS repeats shorter
 *  metadata lists, so resolve that repetition before changing the order. */
export function backgroundLayerPatch(
  images: string[],
  css: Record<string, string>,
  inline: Record<string, string>,
  order: (number | string)[],
) {
  const patch: Record<string, string> = {
    'background-image': order.map((item) => (typeof item === 'number' ? images[item] : item)).join(', ') || 'none',
  }
  if (!order.length) return patch
  for (const [property, fallback] of Object.entries(BACKGROUND_LAYER_DEFAULTS)) {
    const values = authoredList(inline[property], css[property])
    const next = order.map((item) => (typeof item === 'number' ? (values[item % values.length] ?? fallback) : fallback))
    // Keep an unchanged shorthand binding and avoid stamping browser defaults onto untouched HTML.
    if (next.some((value, i) => value !== (values[i % values.length] ?? fallback))) {
      patch[property] = next.join(', ')
    }
  }
  return patch
}

export function moveListItem<T>(items: T[], index: number, step: -1 | 1): T[] {
  const next = [...items]
  const [item] = next.splice(index, 1)
  if (item !== undefined) next.splice(index + step, 0, item)
  return next
}

export function splitCssWords(value: string) {
  return splitTopLevel(value, ' ').filter(Boolean)
}

/** Radius and the root element that owns it in the authored frame. */
export function artboardCorners(html: string) {
  if (
    !/<(?:html|body)\b[^>]*\bstyle\s*=[^>]*\bborder-(?:radius|(?:top|bottom)-(?:left|right)-radius)\s*:/i.test(html)
  ) {
    return undefined
  }
  const document = new DOMParser().parseFromString(html, 'text/html')
  const root = [document.documentElement, document.body].find((element) =>
    CORNERS.some(([property]) => element.style.getPropertyValue(property)),
  )
  if (!root) return undefined
  return {
    root: root === document.body ? 'body' : 'html',
    corners: {
      borderTopLeftRadius: root.style.borderTopLeftRadius,
      borderTopRightRadius: root.style.borderTopRightRadius,
      borderBottomRightRadius: root.style.borderBottomRightRadius,
      borderBottomLeftRadius: root.style.borderBottomLeftRadius,
    },
  } as const
}
