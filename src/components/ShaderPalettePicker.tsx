import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { frameDesignPoint } from '../../shared/frameRotation'
import { clientToWorld, frameAtPoint } from '../lib/commentMove'
import { requestFrame } from '../lib/frameBridge'
import { useStore } from '../lib/store'
import { Button } from './ui/button'

export interface PaletteSample {
  colors: string[]
  self: boolean
}

export function ShaderPalettePicker({
  frameId,
  selector,
  limit,
  instructions,
  onSample,
  onCancel,
}: {
  frameId: string
  selector: string
  limit: number
  instructions: string
  onSample: (sample: PaletteSample) => void
  onCancel: () => void
}) {
  const overlay = useRef<HTMLButtonElement>(null)
  const pending = useRef(false)
  const canceled = useRef(false)
  const stage = document.querySelector('.stage')

  useEffect(() => {
    canceled.current = false
    function cancel() {
      canceled.current = true
      onCancel()
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopImmediatePropagation()
      cancel()
    }
    function outside(event: PointerEvent) {
      if (
        event.target instanceof Element &&
        !overlay.current?.contains(event.target) &&
        !event.target.closest('[data-shader-palette-trigger]')
      )
        cancel()
    }
    window.addEventListener('keydown', escape, true)
    window.addEventListener('pointerdown', outside, true)
    return () => {
      canceled.current = true
      window.removeEventListener('keydown', escape, true)
      window.removeEventListener('pointerdown', outside, true)
    }
  }, [onCancel])

  async function sample(clientX: number, clientY: number) {
    if (pending.current || canceled.current) return
    pending.current = true
    const state = useStore.getState()
    const point = clientToWorld(clientX, clientY)
    const frame = state.canvas && frameAtPoint(state.canvas, state.activePageId, point)
    try {
      const result =
        frame &&
        (await requestFrame(frame.id, 'doop:object-palette', {
          ...frameDesignPoint(point, frame),
          limit,
          selected: frame.id === frameId ? selector : undefined,
        }))
      if (!canceled.current) onSample(result ?? { colors: [], self: false })
    } catch {
      if (!canceled.current) onSample({ colors: [], self: false })
    }
  }

  if (!stage) return null
  return createPortal(
    <Button
      ref={overlay}
      type="button"
      variant="bare"
      size="inline"
      data-shader-palette-picker
      aria-label={instructions}
      tabIndex={-1}
      className="absolute inset-0 z-50 h-auto w-auto cursor-crosshair! touch-none"
      onPointerDown={(event) => {
        event.preventDefault()
        event.stopPropagation()
      }}
      onClick={(event) => {
        event.stopPropagation()
        if (event.detail && event.button === 0) void sample(event.clientX, event.clientY)
      }}
      onContextMenu={(event) => {
        event.preventDefault()
        event.stopPropagation()
        canceled.current = true
        onCancel()
      }}
    >
      <span
        role="status"
        className="pointer-events-none absolute bottom-5 left-1/2 -translate-x-1/2 rounded-pill bg-surface px-3 py-1.5 text-label whitespace-nowrap text-ink-soft shadow-pop"
      >
        {instructions}
      </span>
    </Button>,
    stage,
  )
}
