import type { ArtboardTextShadow } from '../../shared/artboardShadows'
import { cssList, splitCssWords } from '../lib/objectProperties'
import { bleed, frameHeight, frameWidth } from './bleed'
import type { Rect } from './types'

function visualLineRects(range: Range) {
  const lines: DOMRect[] = []
  for (const rect of range.getClientRects()) {
    if (!rect.width) continue
    const last = lines.at(-1)
    if (!last || rect.top > last.top) {
      lines.push(rect)
      continue
    }
    // A wrapping space in pre-wrap can have its own rectangle on the same row.
    if (rect.top !== last.top || (rect.left !== last.right && rect.right !== last.left)) return []
    const left = Math.min(last.left, rect.left)
    lines[lines.length - 1] = new DOMRect(
      left,
      rect.top,
      Math.max(last.right, rect.right) - left,
      Math.max(last.height, rect.height),
    )
  }
  return lines
}

/** Follow the browser's wraps instead of measuring or wrapping the text again. */
function visualLineText(node: Text, range: Range, rects: DOMRect[]) {
  if (rects.length === 1) return [node.data]

  const offsets = Array.from(new Intl.Segmenter().segment(node.data), ({ index }) => index)
  offsets.push(node.length)
  const lines: string[] = []
  let start = 0
  for (const rect of rects.slice(0, -1)) {
    range.setStart(node, offsets[start]!)
    let low = start
    let high = offsets.length - 1
    while (low < high) {
      const end = Math.ceil((low + high) / 2)
      range.setEnd(node, offsets[end]!)
      const wraps = Array.from(range.getClientRects()).some((part) => part.width > 0 && part.top !== rect.top)
      if (wraps) high = end - 1
      else low = end
    }
    lines.push(node.data.slice(offsets[start], offsets[low]))
    start = low
  }
  lines.push(node.data.slice(offsets[start]))
  return lines
}

/** Rasterize the shadow in the font's own document while its viewport stays put. */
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
    range.selectNodeContents(child)
    const rects = visualLineRects(range)
    const boxes = rects.map((rect) => {
      const x = Math.floor(Math.max(clip.x, rect.left - bleed + bounds.left))
      const y = Math.floor(Math.max(clip.y, rect.top - bleed + bounds.top))
      const right = Math.ceil(Math.min(clip.x + clip.width, rect.right - bleed + bounds.right))
      const bottom = Math.ceil(Math.min(clip.y + clip.height, rect.bottom - bleed + bounds.bottom))
      if (right <= x || bottom <= y || (x >= 0 && y >= 0 && right <= frameWidth() && bottom <= frameHeight()))
        return null
      return { x, y, width: right - x, height: bottom - y }
    })
    if (!boxes.some(Boolean)) continue

    for (const [index, content] of visualLineText(child, range, rects).entries()) {
      const box = boxes[index]
      if (!box || box.width * box.height * density ** 2 > 2_000_000) continue
      const text = style.whiteSpace === 'normal' ? content.replace(/\s+/g, ' ').trim() : content.replace(/[\r\n]+$/, '')
      if (!text || /[\r\n\t]/.test(text)) continue

      const rect = rects[index]!
      const canvas = document.createElement('canvas')
      canvas.width = Math.ceil(box.width * density)
      canvas.height = Math.ceil(box.height * density)
      const context = canvas.getContext('2d')
      if (!context) continue
      context.scale(canvas.width / box.width, canvas.height / box.height)
      context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
      context.direction = style.direction === 'rtl' ? 'rtl' : 'ltr'
      context.textAlign = 'left'
      context.letterSpacing = style.letterSpacing === 'normal' ? '0px' : style.letterSpacing
      context.wordSpacing = style.wordSpacing === 'normal' ? '0px' : style.wordSpacing
      const left = rect.left - bleed - box.x
      const top = rect.top - bleed - box.y + context.measureText(text).fontBoundingBoxAscent
      // Put the source glyph left of the bitmap and move just its shadow back.
      const shift = Math.max(0, left + rect.width + parseFloat(style.fontSize)) + 2
      for (const shadow of shadows) {
        context.shadowColor = shadow.color
        context.shadowOffsetX = ((shift + shadow.x) * canvas.width) / box.width
        context.shadowOffsetY = (shadow.y * canvas.height) / box.height
        context.shadowBlur = shadow.blur * density
        context.fillText(text, left - shift, top)
      }
      out.push({ kind: 'text', box, clip, opacity, image: canvas.toDataURL() })
    }
  }
  return out
}
