import type { FlexSpacing, FlexSpacingHandle } from '../lib/frameBridge'
import { flexAxes } from '../lib/flexLayout'
import { isLocked, styleTarget } from './dom'
import { designRect, ownRotation, renderScale, sizable } from './geometry'
import { dimensionValue } from './inspect'

const px = (value: string) => (value.endsWith('px') ? parseFloat(value) || 0 : 0)

/** One visible gap between adjacent, in-flow children, plus the four physical
 *  padding edges. Keep the actual browser layout as the source of the grips. */
export function flexSpacing(selector: unknown): FlexSpacing | null {
  const element = styleTarget(selector)
  if (!(element instanceof HTMLElement) || isLocked(element)) return null
  const css = getComputedStyle(element)
  if (css.display !== 'flex' && css.display !== 'inline-flex') return null
  if (!sizable(element) || ownRotation(element) !== 0) return null

  const box = designRect(element)
  if (box.width <= 0 || box.height <= 0) return null
  const scale = renderScale(element, box)
  const padding = [css.paddingTop, css.paddingRight, css.paddingBottom, css.paddingLeft].map(px)
  const borders = [css.borderTopWidth, css.borderRightWidth, css.borderBottomWidth, css.borderLeftWidth].map(px)
  const [top = 0, right = 0, bottom = 0, left = 0] = padding.map((value, i) => (borders[i] ?? 0) + value / 2)
  const insetX = (value: number) => Math.min(box.width / 4, Math.max(value * scale.x, 8))
  const insetY = (value: number) => Math.min(box.height / 4, Math.max(value * scale.y, 8))
  const handles: FlexSpacingHandle[] = [
    { property: 'padding-top', x: box.width / 2, y: insetY(top), axis: 'y', sign: 1, value: padding[0]! },
    {
      property: 'padding-right',
      x: box.width - insetX(right),
      y: box.height / 2,
      axis: 'x',
      sign: -1,
      value: padding[1]!,
    },
    {
      property: 'padding-bottom',
      x: box.width / 2,
      y: box.height - insetY(bottom),
      axis: 'y',
      sign: -1,
      value: padding[2]!,
    },
    { property: 'padding-left', x: insetX(left), y: box.height / 2, axis: 'x', sign: 1, value: padding[3]! },
  ]
  for (const handle of handles) {
    handle.x += box.x
    handle.y += box.y
  }
  if (css.justifyContent.startsWith('space-')) return { handles, scale }

  const axes = flexAxes(css)
  const horizontal = axes.main === 'x'
  const cross = horizontal ? 'y' : 'x'
  const mainSize = horizontal ? 'width' : 'height'
  const crossSize = horizontal ? 'height' : 'width'
  const sign = axes.mainForward ? 1 : -1
  const gap = axes.gap === 'column-gap' ? css.columnGap : css.rowGap
  const fitColumn =
    axes.gap === 'row-gap' &&
    !horizontal &&
    axes.mainForward &&
    css.flexWrap === 'nowrap' &&
    gap.endsWith('px') &&
    ['normal', 'start', 'flex-start', 'flow-start'].includes(css.justifyContent) &&
    ['auto', 'fit-content'].includes(dimensionValue(element, 'height', css)) &&
    css.maxHeight === 'none'
  const items = Array.from(element.children).flatMap((child) => {
    const style = getComputedStyle(child)
    if (/^(absolute|fixed)$/.test(style.position) || style.display === 'none' || !child.getClientRects().length)
      return []
    return [{ order: Number(style.order), rect: designRect(child) }]
  })
  items.sort((a, b) => a.order - b.order)
  const last = items.at(-1)?.rect
  const contentEnd = box.y + box.height - (padding[2]! + borders[2]!) * scale.y
  const fittedHeight = last && Math.abs(last.y + last.height - contentEnd) < 0.5
  for (let i = 1; i < items.length; i++) {
    const a = items[i - 1]!.rect
    const b = items[i]!.rect
    const start = sign > 0 ? a : b
    const end = sign > 0 ? b : a
    const spacing = end[axes.main] - start[axes.main] - start[mainSize]
    const crossStart = Math.max(a[cross], b[cross])
    const crossEnd = Math.min(a[cross] + a[crossSize], b[cross] + b[crossSize])
    if (spacing < -0.5 || crossStart >= crossEnd) continue
    const main = end[axes.main] - spacing / 2
    const across = (crossStart + crossEnd) / 2
    const value = gap.endsWith('%') ? Math.max(0, spacing / scale[axes.main]) : px(gap)
    // The first item's trailing edge stays anchored in a fitted column.
    const gapStart =
      fitColumn && fittedHeight && i === 1 && Math.abs(spacing / scale.y - value) < 0.5
        ? start.y + start.height
        : undefined
    handles.push({
      property: axes.gap,
      x: horizontal ? main : across,
      y: horizontal ? across : main,
      axis: axes.main,
      sign,
      value,
      ...(gapStart === undefined ? {} : { gapStart }),
    })
    break
  }
  return { handles, scale }
}
