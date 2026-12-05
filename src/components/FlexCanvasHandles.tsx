import { useCallback, useEffect, useRef, useState } from 'react'
import type { Frame } from '../../shared/types'
import { useCanvasStyleDrag } from '../hooks/use-canvas-style-drag'
import { derotateDelta } from '../lib/elementRotate'
import {
  inspectFlexSpacing,
  onFrameChange,
  styleElement,
  type FlexSpacing,
  type FlexSpacingProperty,
} from '../lib/frameBridge'
import { useT, type PlainMessageKey } from '../lib/i18n'
import { useStore } from '../lib/store'
import { cn } from '../lib/utils'
import { Pressable } from './ui/pressable'

const LABELS: Record<FlexSpacingProperty, PlainMessageKey> = {
  'row-gap': 'inspector.gap',
  'column-gap': 'inspector.gap',
  'padding-top': 'inspector.paddingTop',
  'padding-right': 'inspector.paddingRight',
  'padding-bottom': 'inspector.paddingBottom',
  'padding-left': 'inspector.paddingLeft',
}

export function FlexCanvasHandles({ frame, selector }: { frame: Frame; selector: string }) {
  const t = useT()
  const { id, html, width, height } = frame
  const [layout, setLayout] = useState<FlexSpacing | null>(null)
  const ticket = useRef(0)
  const drag = useCanvasStyleDrag()
  const refresh = useCallback(() => {
    const reading = ++ticket.current
    void inspectFlexSpacing(id, selector).then((info) => {
      if (reading === ticket.current) setLayout(info)
    })
  }, [id, selector])

  useEffect(() => {
    const off = onFrameChange(id, refresh)
    refresh()
    return () => {
      ticket.current += 1
      off()
    }
  }, [id, html, width, height, refresh])

  if (!layout) return null
  return layout.handles.map((handle) => {
    const name = t(LABELS[handle.property])
    const label = `${name} ${Math.round(handle.value * 100) / 100} px`
    const across = handle.axis === 'x'
    return (
      <Pressable
        key={handle.property}
        data-flex-handle={handle.property}
        data-flex-value={handle.value}
        layout="inline"
        aria-label={label}
        className={cn(
          'group/flex-handle pointer-events-auto absolute z-[5] grid size-5 touch-none place-items-center',
          across ? 'cursor-ew-resize' : 'cursor-ns-resize',
        )}
        style={{
          left: handle.x,
          top: handle.y,
          transform: 'translate(-50%, -50%) scale(calc(1 / var(--zoom, 1)))',
        }}
        onPointerDown={(press) => {
          const origin = { x: press.clientX, y: press.clientY }
          drag(press, {
            frameId: id,
            selector,
            patch(_info, event) {
              const zoom = useStore.getState().viewport.zoom
              const travel = derotateDelta(
                { dx: event.clientX - origin.x, dy: event.clientY - origin.y },
                frame.rotation ?? 0,
              )
              const delta = (across ? travel.dx : travel.dy) / zoom
              const scale = layout.scale[handle.axis]
              let spacing = handle.value + (delta / scale) * handle.sign
              if (handle.gapStart !== undefined) {
                // Reflect the stationary edge across the midpoint the pointer is pulling.
                const midpoint = handle.y + delta
                const gapEnd = midpoint + (midpoint - handle.gapStart)
                spacing = (gapEnd - handle.gapStart) / scale
              }
              const value = Math.max(0, Math.round(spacing))
              return Math.abs(value - handle.value) < 0.5 ? null : { [handle.property]: `${value}px` }
            },
            onPreview: refresh,
          })
        }}
        onKeyDown={(event) => {
          const [minus, plus] = across ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown']
          if (event.key !== minus && event.key !== plus) return
          if (event.metaKey || event.ctrlKey || event.altKey) return
          event.preventDefault()
          event.stopPropagation()
          const delta = (event.key === plus ? 1 : -1) * handle.sign * (event.shiftKey ? 10 : 1)
          const value = Math.max(0, Math.round(handle.value + delta))
          if (value !== handle.value) void styleElement(id, selector, { [handle.property]: `${value}px` }).then(refresh)
        }}
      >
        <span
          className={cn(
            'rounded-tag bg-brand shadow-[0_0_0_1px_white] group-hover/flex-handle:scale-125',
            across ? 'h-3 w-0.5' : 'h-0.5 w-3',
          )}
        />
        <span className="pointer-events-none absolute bottom-full left-1/2 hidden -translate-x-1/2 whitespace-nowrap rounded-tag bg-brand px-1.5 py-0.5 text-caption text-white group-focus-visible/flex-handle:block group-hover/flex-handle:block group-active/flex-handle:block">
          {label}
        </span>
      </Pressable>
    )
  })
}
