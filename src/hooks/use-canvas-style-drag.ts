import { useLayoutEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react'
import { styleElement, styleGesture, type ElementInfo, type StylePatch } from '../lib/frameBridge'
import { gesture } from '../lib/gesture'
import { useStore } from '../lib/store'

interface StyleDrag {
  frameId: string
  selector: string
  patch: (info: ElementInfo, event: PointerEvent) => StylePatch | null
  onPreview: (info: ElementInfo) => void
}

/** Preview through the sandbox's normal style gesture, with one save on release. */
export function useCanvasStyleDrag() {
  const active = useRef<(() => void) | null>(null)
  useLayoutEffect(() => () => active.current?.(), [])

  return (press: ReactPointerEvent, { frameId, selector, patch, onPreview }: StyleDrag) => {
    const store = useStore.getState()
    if (press.button !== 0 || !press.isPrimary || active.current || store.panMode || gesture.pinching) return
    press.preventDefault()
    press.stopPropagation()
    press.currentTarget.setPointerCapture(press.pointerId)

    const initialHtml = store.canvas?.frames.find((frame) => frame.id === frameId)?.html
    const origin = { x: press.clientX, y: press.clientY }
    const pointerId = press.pointerId
    const sameDocument = () => {
      const frame = useStore.getState().canvas?.frames.find((item) => item.id === frameId)
      return !!frame && !frame.locked && frame.html === initialHtml
    }
    let edit: Promise<ElementInfo | null> | null = null
    let inFlight: Promise<void> | null = null
    let queued: PointerEvent | null = null
    let last: PointerEvent | null = null
    let previous: StylePatch | null = null
    let ended = false

    async function update(styles: StylePatch) {
      const preview = await styleElement(frameId, selector, styles)
      if (preview) onPreview(preview)
      return !!preview
    }

    function flush() {
      if (!edit || ended || inFlight || !queued) return
      const event = queued
      queued = null
      inFlight = edit
        .then(async (info) => {
          if (!info || ended || !sameDocument()) return
          const styles = patch(info, event)
          if (styles) {
            if (await update(styles)) previous = styles
          } else if (previous) {
            await update(Object.fromEntries(Object.keys(previous).map((name) => [name, info.inline[name] ?? null])))
            previous = null
          }
        })
        .catch(console.error)
        .finally(() => {
          inFlight = null
          flush()
        })
    }

    function track(event: PointerEvent) {
      if (event.pointerId !== pointerId || gesture.pinching) return
      if (!edit && Math.hypot(event.clientX - origin.x, event.clientY - origin.y) < 2) return
      if (!sameDocument()) return cancel()
      edit ??= styleGesture(frameId, selector, 'begin')
      last = event
      queued = event
    }

    function move(event: PointerEvent) {
      track(event)
      flush()
    }

    async function finish(cancelled: boolean) {
      if (ended) return
      ended = true
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', release)
      window.removeEventListener('pointercancel', pointerCancel)
      window.removeEventListener('keydown', key, true)
      window.removeEventListener('blur', cancel)
      try {
        const info = await edit
        await inFlight
        if (!info) return
        const styles = !cancelled && sameDocument() && last ? patch(info, last) : null
        const changed = styles && (await update(styles))
        const result = await styleGesture(frameId, selector, changed && sameDocument() ? 'commit' : 'cancel')
        if (result) onPreview(result)
      } catch (error) {
        console.error(error)
        await styleGesture(frameId, selector, 'cancel')
      } finally {
        active.current = null
      }
    }

    function release(event: PointerEvent) {
      if (event.pointerId !== pointerId) return
      track(event)
      void finish(gesture.pinching)
    }

    function cancel() {
      void finish(true)
    }

    function pointerCancel(event: PointerEvent) {
      if (event.pointerId === pointerId) cancel()
    }

    function key(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopImmediatePropagation()
      cancel()
    }

    active.current = cancel
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', release)
    window.addEventListener('pointercancel', pointerCancel)
    window.addEventListener('keydown', key, true)
    window.addEventListener('blur', cancel)
  }
}
