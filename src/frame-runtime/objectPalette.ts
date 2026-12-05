import { colorKey, formatColor } from '@orshot/colorshot'
import { DOOP_ATTR } from '../../shared/doopAttrs'
import { styleTarget } from './dom'
import { probeTarget } from './hit'
import { objectPaintColors } from './selectionColors'

function rasterColors(source: HTMLCanvasElement | HTMLImageElement, opacity: number, limit: number) {
  const sample = document.createElement('canvas')
  sample.width = 32
  sample.height = 24
  const context = sample.getContext('2d', { willReadFrequently: true })
  if (!context) return []
  let pixels: Uint8ClampedArray
  try {
    context.drawImage(source, 0, 0, sample.width, sample.height)
    pixels = context.getImageData(0, 0, sample.width, sample.height).data
  } catch {
    // An authored remote image can be visible without allowing pixel reads.
    return []
  }
  const buckets = new Map<number, { count: number; r: number; g: number; b: number; a: number }>()
  for (let offset = 0; offset < pixels.length; offset += 4) {
    const r = pixels[offset]!
    const g = pixels[offset + 1]!
    const b = pixels[offset + 2]!
    const a = pixels[offset + 3]!
    if (!a) continue
    const key = ((r >> 5) << 9) | ((g >> 5) << 6) | ((b >> 5) << 3) | (a >> 5)
    const bucket = buckets.get(key) ?? { count: 0, r: 0, g: 0, b: 0, a: 0 }
    bucket.count++
    bucket.r += r
    bucket.g += g
    bucket.b += b
    bucket.a += a
    buckets.set(key, bucket)
  }
  return [...buckets.values()]
    .sort((a, b) => b.count - a.count)
    .slice(0, limit)
    .map(({ count, r, g, b, a }) => {
      const scale = count * 255
      const alpha = (a / scale) * opacity
      return formatColor({ space: 'srgb', coords: [r / scale, g / scale, b / scale], alpha }, alpha < 1 ? 'rgb' : 'hex')
    })
}

export function objectPalette(x: number, y: number, limit: number, selected?: string) {
  const colors: string[] = []
  const root = probeTarget(x, y, true, selected, false)
  const self = !!root && root === styleTarget(selected)
  if (!root || !Number.isInteger(limit) || limit <= 0 || limit > 40) return { colors, self }

  let inheritedOpacity = 1
  for (let ancestor = root.parentElement; ancestor; ancestor = ancestor.parentElement)
    inheritedOpacity *= Number(getComputedStyle(ancestor).opacity)
  const keys = new Set<string>()
  function visit(el: Element, inherited: number) {
    if (colors.length >= limit || el.matches(`script,style,template,defs,[${DOOP_ATTR.defs}]`)) return
    const style = getComputedStyle(el)
    const opacity = inherited * Number(style.opacity)
    if (!opacity || style.display === 'none') return
    if (style.visibility === 'visible' && 'style' in el) {
      const paints = objectPaintColors(el as Element & ElementCSSInlineStyle, style, opacity)
      if (el instanceof HTMLCanvasElement || el instanceof HTMLImageElement)
        paints.push(...rasterColors(el, opacity, Math.min(limit, 5)))
      for (const color of paints) {
        const key = colorKey(color)
        if (keys.has(key)) continue
        colors.push(color)
        keys.add(key)
        if (colors.length >= limit) return
      }
    }
    for (const child of el.children) visit(child, opacity)
  }
  visit(root, inheritedOpacity)
  return { colors, self }
}
