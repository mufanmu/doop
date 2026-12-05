/** Paint that lies outside the viewport of a frame with clipping disabled. */
export interface OverflowLayer {
  selector: string
  box: { x: number; y: number; width: number; height: number }
  opacity: number
  fill: string
  pointer: boolean
  image?: { src: string; fit: string; position: string }
}

export interface ArtboardOverflow {
  width: number
  height: number
  layers: OverflowLayer[]
}

/** Placed raster assets are served by the editor. A frame can also display
 * arbitrary URLs, which must never be fetched in the editor's document. */
export function isOverflowImage(src: string, origin: string): boolean {
  try {
    const url = new URL(src)
    return (
      url.origin === origin &&
      !url.search &&
      !url.hash &&
      /^\/a\/[\w-]{10}\.(?:png|jpe?g|gif|webp|avif)$/i.test(url.pathname)
    )
  } catch {
    return false
  }
}
