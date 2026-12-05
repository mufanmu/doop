import type { CSSProperties } from 'react'
import type { ArtboardOverflow } from '../../shared/artboardOverflow'

/** Clip the host paint and its pointer targets to the area the iframe cannot
 * draw. The original surface remains the event target for editor gestures. */
export function ArtboardOverflowLayers({ paint, interactive }: { paint: ArtboardOverflow; interactive: boolean }) {
  const { width, height, layers } = paint
  const left = Math.min(0, ...layers.map(({ box }) => box.x))
  const top = Math.min(0, ...layers.map(({ box }) => box.y))
  const right = Math.max(width, ...layers.map(({ box }) => box.x + box.width))
  const bottom = Math.max(height, ...layers.map(({ box }) => box.y + box.height))
  const x1 = -left
  const y1 = -top
  const x2 = width - left
  const y2 = height - top
  const inner = `${x1}px ${y1}px, ${x2}px ${y1}px, ${x2}px ${y2}px, ${x1}px ${y2}px, ${x1}px ${y1}px`
  return (
    <div
      aria-hidden="true"
      data-artboard-overflow=""
      className="pointer-events-none absolute"
      style={{
        left,
        top,
        width: right - left,
        height: bottom - top,
        clipPath: `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${inner})`,
      }}
    >
      {layers.map(({ selector, box, opacity, fill, pointer, image }) => {
        const style: CSSProperties = {
          left: box.x - left,
          top: box.y - top,
          width: box.width,
          height: box.height,
          opacity,
          backgroundColor: fill,
          pointerEvents: interactive && pointer ? 'auto' : 'none',
        }
        if (image) {
          return (
            <img
              key={selector}
              src={image.src}
              alt=""
              draggable={false}
              className="absolute block max-w-none"
              style={{ ...style, objectFit: image.fit as CSSProperties['objectFit'], objectPosition: image.position }}
            />
          )
        }
        return <div key={selector} className="absolute" style={style} />
      })}
    </div>
  )
}
