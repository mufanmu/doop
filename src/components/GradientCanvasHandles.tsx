import { useEffect, useState, type PointerEvent } from 'react'
import type { GradientHandle } from '@orshot/colorshot'
import type { Frame } from '../../shared/types'
import { useCanvasStyleDrag } from '../hooks/use-canvas-style-drag'
import {
  setCanvasGradientTarget,
  useCanvasGradientTarget,
  type CanvasGradientTarget,
} from '../lib/canvasGradientTarget'
import { derotateDelta, selectionBox } from '../lib/elementRotate'
import { inspectElement, onFrameChange, styleElement, type ElementInfo } from '../lib/frameBridge'
import { canvasGradient } from '../lib/gradientFill'
import { useT } from '../lib/i18n'
import { isMenuTarget, isTypingTarget } from '../lib/keys'
import { useStore } from '../lib/store'
import { Pressable } from './ui/pressable'

interface Props {
  frame: Frame
  target: CanvasGradientTarget
}

const KEY_TRAVEL: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowUp: [0, -1],
  ArrowRight: [1, 0],
  ArrowDown: [0, 1],
}

export function GradientCanvasHandles({ frame, target }: Props) {
  const t = useT()
  const { id, html, width, height } = frame
  const { selector, index } = target
  const [info, setInfo] = useState<ElementInfo | null>(null)
  const drag = useCanvasStyleDrag()

  useEffect(() => {
    let ticket = 0
    const refresh = () => {
      const reading = ++ticket
      void inspectElement(id, selector).then((next) => {
        if (reading === ticket) setInfo(next)
      })
    }
    const off = onFrameChange(id, refresh)
    refresh()
    return () => {
      ticket++
      off()
    }
  }, [id, html, width, height, selector])

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (
        event.key !== 'Escape' ||
        event.defaultPrevented ||
        event.isComposing ||
        isMenuTarget(event.target) ||
        isTypingTarget(event.target)
      )
        return
      if (useCanvasGradientTarget.getState().target !== target) return
      event.preventDefault()
      setCanvasGradientTarget(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [target])

  if (!info) return null
  const isRoot = selector === 'html' || selector === 'body'
  const measure = (element: ElementInfo) => {
    const rotation = isRoot ? 0 : (element.geometry.rotation ?? 0)
    const box = isRoot ? { left: 0, top: 0, width, height } : selectionBox(element.rect, rotation, element.box)
    const scale = isRoot ? { x: 1, y: 1 } : element.scale
    return { box, rotation, scale, width: box.width / scale.x, height: box.height / scale.y }
  }
  const dimensions = measure(info)
  const gradientFor = (element: ElementInfo, size: typeof dimensions) =>
    canvasGradient(element.backgroundImage, element.inline['background-image'], index, size.width, size.height)
  const gradient = gradientFor(info, dimensions)
  if (!gradient) return null
  const { line, handles } = gradient

  function start(press: PointerEvent, handle: GradientHandle) {
    const origin = { x: press.clientX, y: press.clientY }
    drag(press, {
      frameId: id,
      selector,
      patch(base, event) {
        const size = measure(base)
        const zoom = useStore.getState().viewport.zoom
        const travel = derotateDelta(
          { dx: (event.clientX - origin.x) / zoom, dy: (event.clientY - origin.y) / zoom },
          (frame.rotation ?? 0) + size.rotation,
        )
        const original = gradientFor(base, size)
        const marker = original?.handles.find((item) => item.id === handle.id)
        if (!original || !marker || marker.kind !== handle.kind || Math.hypot(travel.dx, travel.dy) < 0.01) return null
        const value = original.move(
          marker,
          marker.x + travel.dx / size.scale.x,
          marker.y + travel.dy / size.scale.y,
          event.shiftKey,
        )
        return value && CSS.supports('background-image', value) ? { 'background-image': value } : null
      },
      onPreview: setInfo,
    })
  }

  const labelFor = (handle: GradientHandle) => {
    if (handle.kind === 'start') return t('inspector.gradientStartHandle')
    if (handle.kind === 'end') return t('inspector.gradientEndHandle')
    if (handle.kind === 'center') return t('inspector.gradientCenterHandle')
    return t('inspector.gradientStopHandle', { number: Number(handle.id.split(':')[1]) + 1 })
  }
  const x = (n: number) => (100 * n) / dimensions.width
  const y = (n: number) => (100 * n) / dimensions.height
  const lineX = line ? (line.x2 - line.x1) * dimensions.scale.x : 0
  const lineY = line ? (line.y2 - line.y1) * dimensions.scale.y : 0
  const length = Math.hypot(lineX, lineY) || 1

  return (
    <div data-canvas-gradient="" className="pointer-events-none absolute z-[6]" style={dimensions.box}>
      {line && (
        <svg className="absolute size-full overflow-visible text-brand" aria-hidden>
          <line
            x1={`${x(line.x1)}%`}
            y1={`${y(line.y1)}%`}
            x2={`${x(line.x2)}%`}
            y2={`${y(line.y2)}%`}
            stroke="white"
            strokeWidth="3"
            vectorEffect="non-scaling-stroke"
          />
          <line
            x1={`${x(line.x1)}%`}
            y1={`${y(line.y1)}%`}
            x2={`${x(line.x2)}%`}
            y2={`${y(line.y2)}%`}
            stroke="currentColor"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
      )}
      {handles.map((handle) => {
        // Separate stops at 0% and 100% from the line's angle handles.
        const offset = handle.kind === 'stop' ? 14 : 0
        const label = labelFor(handle)
        return (
          <Pressable
            key={handle.id}
            data-gradient-handle={handle.id}
            aria-label={label}
            title={label}
            layout="inline"
            className="pointer-events-auto absolute grid size-5 cursor-grab touch-none place-items-center active:cursor-grabbing"
            style={{
              left: `calc(${x(handle.x)}% + ${(offset * -lineY) / length}px / var(--zoom, 1))`,
              top: `calc(${y(handle.y)}% + ${(offset * lineX) / length}px / var(--zoom, 1))`,
              transform: 'translate(-50%, -50%) scale(calc(1 / var(--zoom, 1)))',
            }}
            onPointerDown={(event) => start(event, handle)}
            onKeyDown={(event) => {
              const step = KEY_TRAVEL[event.key]
              if (!step || event.metaKey || event.ctrlKey || event.altKey) return
              event.preventDefault()
              event.stopPropagation()
              const distance = event.shiftKey ? 10 : 1
              const value = gradient.move(handle, handle.x + step[0] * distance, handle.y + step[1] * distance, false)
              if (!value || !CSS.supports('background-image', value)) return
              void styleElement(id, selector, { 'background-image': value }).then((next) => next && setInfo(next))
            }}
          >
            <span
              className="size-2.5 rounded-full border-2 border-white bg-brand shadow-[0_0_0_1px_var(--brand)]"
              style={handle.color ? { backgroundColor: handle.color } : undefined}
            />
          </Pressable>
        )
      })}
    </div>
  )
}
