import { sizeLabel, type Size } from '../lib/elementResize'
import { formatDistance } from '../lib/measure'
import { isPersonalLocal } from '../lib/personalLocal'
import { cn } from '../lib/utils'

export const CANVAS_LABEL_CLASS = 'rounded-tag px-1.5 text-canvas-label font-normal'
export const CANVAS_LABEL_GAP = 6

export function SelectionSizeBadge({
  size,
  x,
  y,
  kind = 'element',
  rotation = 0,
  className,
  precise = false,
}: {
  size: Size
  x: number | string
  y: number | string
  kind?: 'element' | 'frame'
  rotation?: number
  className?: string
  precise?: boolean
}) {
  const personal = isPersonalLocal()
  const gap = personal ? CANVAS_LABEL_GAP : 10
  const frame = kind === 'frame'
  return (
    <div
      data-element-size={frame ? undefined : ''}
      data-frame-size={frame ? '' : undefined}
      className={cn(
        'pointer-events-none absolute whitespace-nowrap bg-selection-badge text-white',
        personal ? CANVAS_LABEL_CLASS : 'rounded-tag px-2 py-1 text-label font-medium tabular-nums',
        className,
      )}
      style={{
        left: x,
        top: y,
        transformOrigin: 'top center',
        transform: frame
          ? `translate(-50%, ${gap}px)`
          : `translate(-50%, calc(${gap}px / var(--zoom, 1))) scale(calc(1 / var(--zoom, 1))) rotate(${-rotation}deg)`,
      }}
    >
      {precise ? `${formatDistance(size.width)} × ${formatDistance(size.height)}` : sizeLabel(size)}
    </div>
  )
}
