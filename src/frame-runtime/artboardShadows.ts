import { cssList, splitCssWords } from '../lib/objectProperties'
import { SHADOW_MARGIN, type ArtboardPaint, type ArtboardShadow } from '../../shared/artboardShadows'
import { DOOP_ATTR } from '../../shared/doopAttrs'
import { frameHeight, frameWidth } from './bleed'
import { artboardOverflow } from './artboardOverflow'
import { postToEditor, runtimePort, sendToEditor } from './channel'
import { designRect, ownRotation, renderScale, sizable } from './geometry'
import { textShadowPaint } from './textShadowPaint'
import { requestAnimationFrame } from './timers'
import type { Rect } from './types'

function collectShadows(): ArtboardShadow[] {
  const body = document.body
  if (!body || body.hasAttribute(DOOP_ATTR.canvasElement)) return []
  const width = frameWidth()
  const height = frameHeight()
  const out: ArtboardShadow[] = []

  function visit(el: HTMLElement, clip: Rect, parentOpacity: number, parentPaintsText: boolean) {
    const style = getComputedStyle(el)
    const opacity = parentOpacity * Number(style.opacity)
    if (style.display === 'none' || !opacity || style.contentVisibility === 'hidden') return
    const rect = designRect(el)
    if (style.visibility === 'visible' && style.boxShadow !== 'none') {
      // The frame inspector treats the document's root paint as the artboard
      // surface. An absolutely positioned composition can have a zero-height body.
      const root = el === body || el === document.documentElement
      const paintBox = root ? { x: 0, y: 0, width, height } : rect
      const rotation = root ? 0 : (ownRotation(el) ?? 0)
      const scale = root ? { x: 1, y: 1 } : renderScale(el, rect)
      const shadows = cssList(style.boxShadow).filter((shadow) => !splitCssWords(shadow).includes('inset'))
      const nearEdge = shadows.some((shadow) => {
        const [x = 0, y = 0, blur = 0, spread = 0] = splitCssWords(shadow)
          .filter((word) => /^-?[\d.]+px$/.test(word))
          .map(parseFloat)
        const pad = (Math.abs(x) + Math.abs(y) + blur * 2 + Math.abs(spread)) * Math.max(scale.x, scale.y)
        return (
          paintBox.x - pad < 0 ||
          paintBox.y - pad < 0 ||
          paintBox.x + paintBox.width + pad > width ||
          paintBox.y + paintBox.height + pad > height
        )
      })
      if (nearEdge && (root || (sizable(el) && el.offsetWidth > 0 && el.offsetHeight > 0))) {
        out.push({
          kind: 'box',
          box: root
            ? paintBox
            : {
                x: rect.x + (rect.width - el.offsetWidth) / 2,
                y: rect.y + (rect.height - el.offsetHeight) / 2,
                width: el.offsetWidth,
                height: el.offsetHeight,
              },
          clip,
          opacity,
          radius: style.borderRadius,
          shadow: shadows.join(', '),
          scaleX: scale.x,
          scaleY: scale.y,
          rotation,
        })
      }
    }

    // A layer's own shadow can spill past the layer even when its children clip.
    const containPaint = /\b(?:paint|strict|content)\b/.test(style.contain)
    const clipX = containPaint || style.overflowX !== 'visible'
    const clipY = containPaint || style.overflowY !== 'visible'
    const x = clipX ? Math.max(clip.x, rect.x) : clip.x
    const y = clipY ? Math.max(clip.y, rect.y) : clip.y
    const right = clipX ? Math.min(clip.x + clip.width, rect.x + rect.width) : clip.x + clip.width
    const bottom = clipY ? Math.min(clip.y + clip.height, rect.y + rect.height) : clip.y + clip.height
    if (right <= x || bottom <= y || (x >= 0 && y >= 0 && right <= width && bottom <= height)) return
    const childrenClip = { x, y, width: right - x, height: bottom - y }
    // Use the untransformed range only where the canvas can paint the same glyphs.
    const paintsText =
      parentPaintsText &&
      style.transform === 'none' &&
      style.rotate === 'none' &&
      style.scale === 'none' &&
      style.clipPath === 'none' &&
      style.maskImage === 'none' &&
      style.filter === 'none'
    if (
      paintsText &&
      style.visibility === 'visible' &&
      style.textShadow !== 'none' &&
      style.writingMode === 'horizontal-tb' &&
      style.textTransform === 'none'
    ) {
      out.push(...textShadowPaint(el, style, childrenClip, opacity))
    }
    for (const child of el.children) if (child instanceof HTMLElement) visit(child, childrenClip, opacity, paintsText)
  }

  visit(
    document.documentElement,
    {
      x: -SHADOW_MARGIN,
      y: -SHADOW_MARGIN,
      width: width + 2 * SHADOW_MARGIN,
      height: height + 2 * SHADOW_MARGIN,
    },
    1,
    true,
  )
  return out
}

let observer: MutationObserver | null = null
let pending = false
let last = ''
let lastOverflow = ''

function clipsCorners(el: HTMLElement) {
  const { overflowX, overflowY } = getComputedStyle(el)
  return /^(hidden|clip)$/.test(overflowX) && /^(hidden|clip)$/.test(overflowY)
}

function schedule() {
  if (pending) return
  pending = true
  requestAnimationFrame(() => {
    pending = false
    if (!document.body) return
    if (runtimePort) {
      const overflow = artboardOverflow()
      const next = JSON.stringify(overflow)
      if (next !== lastOverflow) {
        lastOverflow = next
        sendToEditor({ event: 'artboard-overflow', paint: overflow })
      }
    }
    const paint: ArtboardPaint = {
      shadows: collectShadows(),
      clipsCorners: { html: clipsCorners(document.documentElement), body: clipsCorners(document.body) },
    }
    const next = JSON.stringify(paint)
    if (next === last) return
    last = next
    postToEditor({ type: 'doop:artboard-shadows', ...paint })
  })
}

export function observeArtboardShadows() {
  if (observer) return
  observer = new MutationObserver(schedule)
  observer.observe(document.documentElement, { attributes: true, childList: true, subtree: true, characterData: true })
  window.addEventListener('resize', schedule)
  window.addEventListener('scroll', schedule, true)
  document.addEventListener('load', schedule, true)
  document.fonts.addEventListener('loadingdone', schedule)
  schedule()
}
