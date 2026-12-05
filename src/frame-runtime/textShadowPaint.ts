import type { ArtboardTextShadow } from '../../shared/artboardShadows'
import { cssList, splitCssWords } from '../lib/objectProperties'
import { bleed, frameHeight, frameWidth } from './bleed'
import type { Rect } from './types'

/** Rasterize the shadow in the font's own document while its viewport stays put.
 * Each visual text run must fit in one line so the DOM's baseline can be reused. */
export function textShadowPaint(el: HTMLElement, style: CSSStyleDeclaration, clip: Rect, opacity: number) {
  const shadows = cssList(style.textShadow)
    .map((entry) => {
      const words = splitCssWords(entry)
      const [x = 0, y = 0, blur = 0] = words.filter((word) => /^-?[\d.]+px$/.test(word)).map(parseFloat)
      return { x, y, blur, color: words.find((word) => CSS.supports('color', word)) ?? style.color }
    })
    .reverse()
  if (!shadows.length) return []
  const bounds = {
    left: Math.min(...shadows.map(({ x, blur }) => x - 2 * blur - 2)),
    top: Math.min(...shadows.map(({ y, blur }) => y - 2 * blur - 2)),
    right: Math.max(...shadows.map(({ x, blur }) => x + 2 * blur + 2)),
    bottom: Math.max(...shadows.map(({ y, blur }) => y + 2 * blur + 2)),
  }
  const density = Math.min(devicePixelRatio, 2)
  const range = document.createRange()
  const out: ArtboardTextShadow[] = []
  for (const child of el.childNodes) {
    if (!(child instanceof Text)) continue
    const text = style.whiteSpace === 'normal' ? child.data.replace(/\s+/g, ' ').trim() : child.data
    if (!text || /[\r\n\t]/.test(text)) continue
    range.selectNodeContents(child)
    const rects = range.getClientRects()
    if (rects.length !== 1 || !rects[0]!.width) continue
    const rect = rects[0]!
    const x = Math.floor(Math.max(clip.x, rect.left - bleed + bounds.left))
    const y = Math.floor(Math.max(clip.y, rect.top - bleed + bounds.top))
    const right = Math.ceil(Math.min(clip.x + clip.width, rect.right - bleed + bounds.right))
    const bottom = Math.ceil(Math.min(clip.y + clip.height, rect.bottom - bleed + bounds.bottom))
    if (right <= x || bottom <= y || (x >= 0 && y >= 0 && right <= frameWidth() && bottom <= frameHeight())) continue
    const width = right - x
    const height = bottom - y
    if (width * height * density ** 2 > 2_000_000) continue

    const canvas = document.createElement('canvas')
    canvas.width = Math.ceil(width * density)
    canvas.height = Math.ceil(height * density)
    const context = canvas.getContext('2d')
    if (!context) continue
    context.scale(canvas.width / width, canvas.height / height)
    context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
    context.direction = style.direction === 'rtl' ? 'rtl' : 'ltr'
    context.textAlign = 'left'
    context.letterSpacing = style.letterSpacing === 'normal' ? '0px' : style.letterSpacing
    context.wordSpacing = style.wordSpacing === 'normal' ? '0px' : style.wordSpacing
    const left = rect.left - bleed - x
    const top = rect.top - bleed - y + context.measureText(text).fontBoundingBoxAscent
    // Put the source glyph left of the bitmap and move just its shadow back.
    const shift = Math.max(0, left + rect.width + parseFloat(style.fontSize)) + 2
    for (const shadow of shadows) {
      context.shadowColor = shadow.color
      context.shadowOffsetX = ((shift + shadow.x) * canvas.width) / width
      context.shadowOffsetY = (shadow.y * canvas.height) / height
      context.shadowBlur = shadow.blur * density
      context.fillText(text, left - shift, top)
    }
    out.push({ kind: 'text', box: { x, y, width, height }, clip, opacity, image: canvas.toDataURL() })
  }
  return out
}
