import { memo } from 'react'
import { useStore } from '../lib/store'

const RESIZE_INK = 'var(--canvas-measure-ink, var(--accent-ink))'
const HALF_STROKE = 'calc(-0.5px / var(--zoom, 1))'
const POINT_SIZE = 'calc(3px / var(--zoom, 1))'

/* Alignment guide lines, drawn in world coordinates inside the world layer.
   Thickness counter-scales via --zoom (like .remote-cursor) so lines stay
   hairline at any zoom. Only re-renders while a drag is actually snapped.
   They paint above the dragged copy ElementMove portals into the world
   (z-40), or the line a layer snaps to would hide under the layer itself. */
export const SnapGuides = memo(function SnapGuides() {
  const guides = useStore((s) => s.snapGuides)
  return (
    <>
      {guides.map((g, i) => {
        const vertical = g.axis === 'v'
        const rect = vertical
          ? { left: g.at, top: g.from, height: g.to - g.from }
          : { top: g.at, left: g.from, width: g.to - g.from }
        return (
          <div
            key={i}
            data-snap-guide
            className={`pointer-events-none absolute z-[45] bg-brand ${
              vertical ? 'w-[calc(1px/var(--zoom,1))]' : 'h-[calc(1px/var(--zoom,1))]'
            }`}
            style={
              g.points
                ? {
                    ...rect,
                    backgroundColor: RESIZE_INK,
                    transform: vertical ? `translateX(${HALF_STROKE})` : `translateY(${HALF_STROKE})`,
                  }
                : rect
            }
          >
            {g.points?.map((at) => (
              <span
                key={at}
                data-snap-point
                className="absolute -translate-x-1/2 -translate-y-1/2 rounded-full"
                style={{
                  ...(vertical ? { top: at - g.from, left: '50%' } : { left: at - g.from, top: '50%' }),
                  width: POINT_SIZE,
                  height: POINT_SIZE,
                  backgroundColor: RESIZE_INK,
                }}
              />
            ))}
          </div>
        )
      })}
    </>
  )
})
