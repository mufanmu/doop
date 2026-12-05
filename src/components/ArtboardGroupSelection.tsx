import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { pointerAngle, rotatedBy } from '../../shared/frameRotation'
import type { Frame } from '../../shared/types'
import {
  artboardGeometry,
  artboardGroupBounds,
  resizeArtboardInGroup,
  rotateArtboardInGroup,
  sameArtboardGeometry,
  type ArtboardGeometry,
} from '../lib/artboardGroup'
import { saveArtboardGroup } from '../lib/artboardGroupSave'
import type { ResizeHandle } from '../lib/elementResize'
import { keepRatioAfterSnap, resizeFrameRect, type FrameRect } from '../lib/frameResize'
import { visibleGuides } from '../lib/guides'
import { replayWithKeys, snapBypassHeld, swallowAltKeyupOnce } from '../lib/keys'
import { currentPageCanvas } from '../lib/pages'
import { snapFrame } from '../lib/snap'
import { canEditOpenCanvas, useStore } from '../lib/store'
import { resolvePointerAction } from '../lib/tools'
import { sendWs } from '../lib/ws'
import { FrameResizeHandles } from './FrameResizeHandles'
import { SelectionSizeBadge } from './SelectionSizeBadge'

type Operation = 'move' | 'rotate' | ResizeHandle
type Point = { x: number; y: number }

export function useArtboardGroup(frames: Frame[], toWorld: (x: number, y: number) => Point) {
  const [active, setActive] = useState<Operation | null>(null)
  const cancel = useRef<(() => void) | null>(null)
  const saving = useRef(false)
  useEffect(() => () => cancel.current?.(), [])
  const bounds = artboardGroupBounds(frames)

  function start(e: ReactPointerEvent<HTMLDivElement>, operation: Operation, onClick?: () => void) {
    const state = useStore.getState()
    if (!bounds || !e.isPrimary || !canEditOpenCanvas(state)) return
    if (
      resolvePointerAction({
        tool: state.tool,
        target: 'frame',
        button: e.button,
        pointerType: e.pointerType,
        spaceHeld: state.panMode,
      }) !== 'frame-drag'
    )
      return
    e.preventDefault()
    e.stopPropagation()
    if (cancel.current || saving.current) return
    const stage = e.currentTarget.closest('.stage')
    if (!stage) return
    const group = bounds
    const pointerId = e.pointerId
    const selection = state.selectedIds
    const canvasId = state.canvas?.id
    const pageId = state.activePageId
    const origins = new Map(frames.map((frame) => [frame.id, artboardGeometry(frame)]))
    const turned = frames.some((frame) => !!frame.rotation)
    const center = { x: group.x + group.width / 2, y: group.y + group.height / 2 }
    const origin = toWorld(e.clientX, e.clientY)
    let previous = origins
    let latest: PointerEvent | null = null
    let live = true
    let moved = false
    let startAngle = 0
    let lastBroadcast = -Infinity
    let sawAlt = e.altKey

    const worldPoint = (ev: PointerEvent) => toWorld(ev.clientX, ev.clientY)
    const announce = (geometry: Map<string, ArtboardGeometry>) => {
      for (const [frameId, rect] of geometry) sendWs({ type: 'frame:drag', frameId, ...rect })
    }

    function show(next: Map<string, ArtboardGeometry>) {
      useStore.setState((s) => {
        if (!s.canvas || s.canvas.id !== canvasId) return s
        const updated = s.canvas.frames.map((frame) => {
          const geometry = next.get(frame.id)
          return geometry ? { ...frame, ...geometry } : frame
        })
        return { canvas: { ...s.canvas, frames: updated } }
      })
    }

    function onMove(ev: PointerEvent) {
      if (!live || ev.pointerId !== pointerId) return
      const current = worldPoint(ev)
      const dx = current.x - origin.x
      const dy = current.y - origin.y
      if (!moved) {
        const distance = Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY)
        if (distance <= (operation === 'rotate' ? 10 : 4)) return
        moved = true
        startAngle = pointerAngle(center, current)
        setActive(operation)
        if (ev.buttons) stage?.setPointerCapture(pointerId)
      }
      latest = ev
      sawAlt ||= ev.altKey
      const s = useStore.getState()
      const zoom = s.viewport.zoom
      const others = currentPageCanvas()?.frames.filter((frame) => !frame.hidden && !origins.has(frame.id)) ?? []
      let next: Map<string, ArtboardGeometry>
      if (operation === 'rotate') {
        const angle = rotatedBy(0, startAngle, pointerAngle(center, current), { snap: ev.shiftKey })
        next = new Map(
          Array.from(origins, ([id, rect]) => [id, angle ? rotateArtboardInGroup(rect, group, angle) : rect]),
        )
      } else if (operation === 'move') {
        const raw = { ...group, x: group.x + Math.round(dx), y: group.y + Math.round(dy) }
        const box = snapBypassHeld(ev) ? { ...raw, guides: [] } : snapFrame('move', raw, others, zoom, visibleGuides())
        s.setSnapGuides(box.guides)
        const offset = { x: box.x - group.x, y: box.y - group.y }
        next = new Map(
          Array.from(origins, ([id, rect]) => [id, { ...rect, x: rect.x + offset.x, y: rect.y + offset.y }]),
        )
      } else {
        const keepRatio = ev.shiftKey || turned
        const fromCenter = ev.altKey
        const raw = resizeFrameRect(operation, group, { dx, dy }, { keepRatio, fromCenter, precise: true })
        let box =
          turned || snapBypassHeld(ev)
            ? { ...raw, guides: [] }
            : snapFrame('resize', raw, others, zoom, visibleGuides(), operation, undefined, {
                fromCenter,
                markResize: true,
              })
        if (keepRatio && !fromCenter) box = keepRatioAfterSnap(operation, group, raw, box)
        s.setSnapGuides(box.guides)
        next = new Map(Array.from(origins, ([id, rect]) => [id, resizeArtboardInGroup(rect, group, box, turned)]))
      }
      previous = next
      show(next)
      if (ev.timeStamp - lastBroadcast >= 50) {
        lastBroadcast = ev.timeStamp
        announce(next)
      }
    }

    function finish(commit = false) {
      if (!live) return
      live = false
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('keyup', onKey, true)
      window.removeEventListener('blur', finishOnBlur)
      unsubscribe()
      if (stage?.hasPointerCapture(pointerId)) stage.releasePointerCapture(pointerId)
      cancel.current = null
      setActive(null)
      useStore.getState().setSnapGuides([])
      if (sawAlt) swallowAltKeyupOnce()
      if (!moved) {
        if (commit) onClick?.()
        return
      }
      if (commit) {
        saving.current = true
        void saveArtboardGroup(frames, previous)
          .catch(console.error)
          .finally(() => {
            saving.current = false
          })
        return
      }
      const current = useStore.getState().canvas
      if (current?.id !== canvasId) return
      const restore = new Map<string, ArtboardGeometry>()
      for (const frame of frames) {
        const latest = current?.frames.find((f) => f.id === frame.id)
        const shown = previous.get(frame.id)
        if (latest?.updatedAt === frame.updatedAt && shown && sameArtboardGeometry(artboardGeometry(latest), shown)) {
          restore.set(frame.id, artboardGeometry(frame))
        }
      }
      show(restore)
      announce(restore)
    }

    function onUp(ev: PointerEvent) {
      if (ev.pointerId === pointerId) finish(true)
    }
    function onCancel(ev: PointerEvent) {
      if (ev.pointerId === pointerId) finish()
    }
    function finishOnBlur() {
      finish()
    }
    function onKey(ev: KeyboardEvent) {
      if (ev.key === 'Escape' && ev.type === 'keydown') {
        ev.preventDefault()
        ev.stopImmediatePropagation()
        finish()
      } else if (latest && !ev.repeat && ['Control', 'Shift', 'Alt'].includes(ev.key)) {
        if (ev.key === 'Alt' && operation !== 'move') ev.preventDefault()
        onMove(replayWithKeys(latest, ev))
      }
    }
    const unsubscribe = useStore.subscribe((s) => {
      if (
        s.canvas?.id !== canvasId ||
        s.activePageId !== pageId ||
        s.selectedIds !== selection ||
        s.tool !== 'select' ||
        s.panMode ||
        frames.some((frame) => {
          const live = s.canvas?.frames.find((f) => f.id === frame.id)
          return (
            !live || live.hidden || live.locked || live.pageId !== frame.pageId || live.updatedAt !== frame.updatedAt
          )
        })
      )
        finish()
    })
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('keyup', onKey, true)
    window.addEventListener('blur', finishOnBlur)
    cancel.current = finishOnBlur
  }

  return { bounds, active, start }
}

export function ArtboardGroupSelection({
  bounds,
  labelLayer,
  precise,
  onStart,
}: {
  bounds: FrameRect
  labelLayer: HTMLDivElement | null
  precise: boolean
  onStart?: (event: ReactPointerEvent<HTMLDivElement>, operation: Operation) => void
}) {
  const { x, y, width, height } = bounds
  return (
    <div
      data-artboard-group-selection=""
      className="pointer-events-none absolute z-[1000001] outline-solid outline-(--selection-badge)"
      style={{
        left: x,
        top: y,
        width,
        height,
        outlineWidth: 'calc(1px / var(--zoom, 1))',
        outlineOffset: 'calc(-0.5px / var(--zoom, 1))',
      }}
    >
      {onStart && <FrameResizeHandles group onStart={onStart} onRotateStart={(event) => onStart(event, 'rotate')} />}
      {labelLayer &&
        createPortal(
          <SelectionSizeBadge
            kind="frame"
            size={bounds}
            x={`calc(var(--vx, 0px) + ${x + width / 2}px * var(--zoom, 1))`}
            y={`calc(var(--vy, 0px) + ${y + height}px * var(--zoom, 1))`}
            precise={precise}
          />,
          labelLayer,
        )}
    </div>
  )
}
