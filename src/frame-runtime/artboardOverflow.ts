import { isOverflowImage, type ArtboardOverflow, type OverflowLayer } from '../../shared/artboardOverflow'
import { DOOP_ATTR } from '../../shared/doopAttrs'
import { frameHeight, frameWidth } from './bleed'
import { isLocked } from './dom'
import { cssPath, designRect } from './geometry'

function simplePaint(style: CSSStyleDeclaration): boolean {
  return (
    style.transform === 'none' &&
    style.translate === 'none' &&
    style.rotate === 'none' &&
    style.scale === 'none' &&
    style.perspective === 'none' &&
    style.filter === 'none' &&
    style.backdropFilter === 'none' &&
    style.clipPath === 'none' &&
    style.clip === 'auto' &&
    style.maskImage === 'none' &&
    style.mixBlendMode === 'normal'
  )
}

function unclipped(style: CSSStyleDeclaration): boolean {
  return (
    style.overflowX === 'visible' &&
    style.overflowY === 'visible' &&
    style.opacity === '1' &&
    !/\b(?:paint|strict|content)\b/.test(style.contain) &&
    simplePaint(style)
  )
}

function hasGeneratedContent(style: CSSStyleDeclaration): boolean {
  return style.content !== 'none' && style.content !== 'normal'
}

function htmlRectangle(el: Element, style: CSSStyleDeclaration): boolean {
  return (
    el.tagName === 'DIV' &&
    !el.firstElementChild &&
    !el.textContent?.trim() &&
    !el.hasAttribute(DOOP_ATTR.component) &&
    !el.hasAttribute(DOOP_ATTR.instance) &&
    style.backgroundColor !== 'rgba(0, 0, 0, 0)' &&
    /^(?:border|padding|content)-box$/.test(style.backgroundClip) &&
    !style.display.includes('list-item') &&
    !hasGeneratedContent(style) &&
    !hasGeneratedContent(getComputedStyle(el, '::before')) &&
    !hasGeneratedContent(getComputedStyle(el, '::after'))
  )
}

/** The snapshot and the runtime's off-viewport picking use the same boxes
 * and paint order. This plane models native layers and simple HTML boxes. */
function projectedLayers(width: number, height: number) {
  const body = document.body
  if (!body || body.hasAttribute(DOOP_ATTR.canvasElement) || width <= 0 || height <= 0) return []
  if (!unclipped(getComputedStyle(body)) || !unclipped(getComputedStyle(document.documentElement))) return []
  const layers: { element: Element; paint: OverflowLayer; z: number }[] = []
  for (const el of body.children) {
    const box = designRect(el)
    if (
      box.width <= 0 ||
      box.height <= 0 ||
      (box.x >= 0 && box.y >= 0 && box.x + box.width <= width && box.y + box.height <= height)
    )
      continue
    const style = getComputedStyle(el)
    if (style.visibility !== 'visible' || style.display === 'none') continue

    const kind = el.getAttribute(DOOP_ATTR.drawing)
    const nativeRect = kind === 'rectangle' && el.tagName === 'DIV' && !el.hasChildNodes()
    const plainRect = kind === null && htmlRectangle(el, style)
    const img = kind === 'image' && el instanceof HTMLImageElement ? el : null
    // An unsupported sibling in this plane may occlude the modeled layers.
    if (
      (!nativeRect && !plainRect && !img) ||
      style.position !== 'absolute' ||
      !simplePaint(style) ||
      style.borderRadius !== '0px' ||
      style.borderWidth !== '0px' ||
      style.padding !== '0px' ||
      style.backgroundImage !== 'none' ||
      style.outlineStyle !== 'none' ||
      style.boxShadow !== 'none'
    )
      return []
    if (
      img &&
      (!img.complete ||
        !img.naturalWidth ||
        !isOverflowImage(img.currentSrc, new URL(document.referrer || document.baseURI).origin))
    )
      return []

    const selector = cssPath(el)
    if (plainRect && document.querySelectorAll(selector).length !== 1) return []
    layers.push({
      element: el,
      z: Number(style.zIndex) || 0,
      paint: {
        selector,
        box,
        opacity: Number(style.opacity),
        fill: style.backgroundColor,
        pointer: style.pointerEvents !== 'none' && !isLocked(el),
        ...(img ? { image: { src: img.currentSrc, fit: style.objectFit, position: style.objectPosition } } : null),
      },
    })
  }
  return layers.sort((a, b) => a.z - b.z)
}

export function artboardOverflow(): ArtboardOverflow {
  const width = frameWidth()
  const height = frameHeight()
  return { width, height, layers: projectedLayers(width, height).map(({ paint }) => paint) }
}

/** Extends the browser hit stack for the same layers that the editor paints.
 * A transparent pixel in an image still belongs to the image's box. */
export function overflowElementsAt(x: number, y: number): Element[] {
  const width = frameWidth()
  const height = frameHeight()
  if (x >= 0 && y >= 0 && x < width && y < height) return []
  return projectedLayers(width, height)
    .reverse()
    .flatMap(({ element, paint }) => {
      const box = paint.box
      return paint.pointer && x >= box.x && y >= box.y && x < box.x + box.width && y < box.y + box.height
        ? [element]
        : []
    })
}
