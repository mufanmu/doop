import { useEffect, useMemo, useRef } from 'react'
import { DOOP_ATTR } from '../../shared/doopAttrs'
import type { Frame } from '../../shared/types'
import { api } from './api'
import { isCanvasElement } from './drawing'
import { measureFrameContent, onFrameChange } from './frameBridge'
import { MIN_FRAME_SIZE } from './frameResize'
import { useFrameSaves } from './frameSaves'
import { trackSave } from './history'
import { useStore } from './store'

export const FIT_AXES = ['width', 'height'] as const
export type FitAxis = (typeof FIT_AXES)[number]
const attrs = { width: DOOP_ATTR.fitWidth, height: DOOP_ATTR.fitHeight }

export function artboardFitAxes(html: string): FitAxis[] {
  if (!FIT_AXES.some((axis) => html.includes(attrs[axis])) || isCanvasElement(html)) return []
  const doc = new DOMParser().parseFromString(html, 'text/html')
  return FIT_AXES.filter((axis) => doc.body.hasAttribute(attrs[axis]))
}

export function withArtboardFit(html: string, axes: readonly FitAxis[], fit: boolean): string {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  let changed = false
  for (const axis of axes) {
    if (doc.body.hasAttribute(attrs[axis]) === fit) continue
    doc.body.toggleAttribute(attrs[axis], fit)
    changed = true
  }
  return changed ? '<!doctype html>\n' + doc.documentElement.outerHTML : html
}

export function fixedOnResize(html: string, before: Pick<Frame, FitAxis>, patch: Partial<Pick<Frame, FitAxis>>) {
  const axes = artboardFitAxes(html).filter((axis) => patch[axis] !== undefined && patch[axis] !== before[axis])
  return axes.length ? withArtboardFit(html, axes, false) : html
}

/** Fit sizes belong to the HTML change which caused them. Persist the derived
 * viewport for offline and thumbnails without adding an undo entry of its own. */
export function useArtboardFit(frame: Frame, ready: boolean, blocked: boolean) {
  const { id, html, updatedAt, width, height } = frame
  const axes = useMemo(() => artboardFitAxes(html), [html])
  const pending = useFrameSaves((s) => !!s.pending[id])
  const measured = useRef<{ html: string; width: number; height: number } | null>(null)
  useEffect(() => {
    if (!ready || blocked || pending || !axes.length) return
    let cancelled = false
    let timer: number | undefined
    let request = 0
    const refresh = (contentChanged = false) => {
      // The viewport we just saved is a result, not another edit to fit.
      // Repeatedly refitting responsive authored CSS could oscillate or grow.
      const previous = measured.current
      if (!contentChanged && previous?.html === html && previous.width === width && previous.height === height) return
      const ticket = ++request
      window.clearTimeout(timer)
      timer = window.setTimeout(async () => {
        const sizes = await Promise.all(axes.map((axis) => measureFrameContent(id, axis)))
        if (cancelled || ticket !== request || useFrameSaves.getState().pending[id]) return
        const state = useStore.getState()
        const live = state.canvas?.frames.find((f) => f.id === id)
        if (!live || live.locked || live.html !== html || live.width !== width || live.height !== height) return
        const patch: Partial<Pick<Frame, FitAxis>> = {}
        axes.forEach((axis, index) => {
          const size = sizes[index]
          if (size !== null && size !== undefined && Math.max(MIN_FRAME_SIZE, size) !== live[axis])
            patch[axis] = Math.max(MIN_FRAME_SIZE, size)
        })
        measured.current = { html, width: patch.width ?? width, height: patch.height ?? height }
        if (!Object.keys(patch).length) return
        const save = api.updateFrame(id, patch, live.updatedAt).then((saved) => {
          const store = useStore.getState()
          const current = store.canvas?.frames.find((f) => f.id === id)
          if (current?.html === html && current.updatedAt <= saved.updatedAt) store.upsertFrame(saved)
        })
        trackSave(save)
        void save.catch((error) => {
          if (error.status !== 409) console.error(error)
        })
      }, 40)
    }
    refresh()
    const off = onFrameChange(id, () => refresh(true))
    return () => {
      cancelled = true
      window.clearTimeout(timer)
      off()
    }
  }, [axes, blocked, height, html, id, pending, ready, updatedAt, width])
}
