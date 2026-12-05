import { useEffect, useRef } from 'react'
import type { Frame } from '../../shared/types'
import { pointerAngle, rotatedBy } from '../../shared/frameRotation'
import { useStore } from '../lib/store'
import { gesture } from '../lib/gesture'
import { visibleGuides } from '../lib/guides'
import { guideDelta, type SnapGuide } from '../lib/snap'
import { flexSizeAxis } from '../lib/flexLayout'
import {
  editElementGeometry,
  requestFrame,
  styleElement,
  styleGesture,
  type ElementInfo,
  type PickedLayerEdit,
  type StylePatch,
} from '../lib/frameBridge'
import { isPersonalLocal } from '../lib/personalLocal'
import { replayWithKeys, swallowAltKeyupOnce } from '../lib/keys'
import {
  canTransformSelection,
  layerSelectionGroups,
  resizeSelectedLayers,
  snapLayerSelectionResize,
  type LayerSelectionGroup,
} from '../lib/selectionTransforms'
import {
  RESIZE_CORNERS,
  RESIZE_EDGES,
  handleAnchor,
  handleCursor,
  movesHeight,
  movesWidth,
  resizePatch,
  resizedSize,
  type ResizeHandle,
  type Size,
} from '../lib/elementResize'
import { derotateDelta, selectionBox, type Box } from '../lib/elementRotate'
import { ROTATE_CORNERS, ROTATE_ZONE_INSET_PX, ROTATE_ZONE_PX, rotateCursor, rotateZoneSide } from '../lib/frameRotate'
import { useT, type PlainMessageKey } from '../lib/i18n'
import { SelectionSizeBadge } from './SelectionSizeBadge'

interface ElementRect {
  x: number
  y: number
  width: number
  height: number
}

/** What the furniture is drawn around: the element's rendered bounds, its
 *  own turn and its box before that turn (the bounds when unturned). */
export interface ElementGeometry {
  rect: ElementRect
  rotation: number
  box: Box
}

/* on-screen pixels, divided by the Stage's `--zoom` so a grip stays the
   same size at every zoom, like the outline's hairline */
const GRIP_PX = 6
const EDGE_PX = 6
const GRIP_SIZE = `calc(${GRIP_PX}px / var(--zoom, 1))`
const EDGE_SIZE = `calc(${EDGE_PX}px / var(--zoom, 1))`
const ROTATE_ZONE_SIZE = `calc(${ROTATE_ZONE_PX}px / var(--zoom, 1))`
const ROTATE_ZONE_INSET = `calc(${ROTATE_ZONE_INSET_PX}px / var(--zoom, 1))`
/* a corner grip: a white square on a one-pixel ring of the selection blue,
   the outline's own rgb(60,130,246) (FrameView). Tailwind only emits classes
   it finds spelled out, so these stay literal strings. */
const CORNER_CLASS =
  'pointer-events-auto absolute touch-none bg-white shadow-[0_0_0_calc(1px/var(--zoom,1))_var(--element-grip-ink,rgb(60,130,246))]'
/* a press that travels less than this is a click, not a resize */
const MOVE_THRESHOLD_PX = 2

type ResizeDraft = { edit: PickedLayerEdit; guides?: SnapGuide[] }

/** A grip's accessible name: which way it resizes. Shared with the frame's
 *  grips (FrameResizeHandles). */
export function handleLabelKey(handle: ResizeHandle): PlainMessageKey {
  if (!movesHeight(handle)) return 'stage.resizeWidth'
  if (!movesWidth(handle)) return 'stage.resizeHeight'
  return 'stage.resize'
}

/** The furniture an element's runtime info describes. */
function geometryOf(info: ElementInfo): ElementGeometry {
  return { rect: info.rect, rotation: info.geometry.rotation ?? 0, box: info.box ?? info.rect }
}

/** The selection furniture of an element inside a frame, the way Paper draws
 *  it: a square grip in each corner, grabbable (unmarked) edges, the box's
 *  size on a badge underneath, and just outside each corner a zone that
 *  shows the rotate cursor. A resize drag previews inline `width` /
 *  `height` in the live frame on every move and commits once on release, so
 *  a gesture is one discrete undo step; Shift keeps the aspect ratio. A
 *  rotate drag turns the element about its centre the same way, Shift
 *  snapping to 15°. Esc puts the element back. The furniture turns with the
 *  element, so a turned layer keeps its grips. */
export function ElementResizeHandles({
  frame,
  selector,
  geometry,
  sizable = true,
  onGeometry,
  onResizing,
}: {
  frame: Frame
  selector: string
  /** the element's bounds, turn and box in frame px, where the furniture is drawn */
  geometry: ElementGeometry
  /** whether a width/height applies to the box: the resize grips show only then */
  sizable?: boolean
  /** the geometry after each applied move, so the outline follows the element */
  onGeometry: (geometry: ElementGeometry) => void
  onResizing: (resizing: boolean) => void
}) {
  /* an unmount mid-drag (the frame deselected, the tool switched, the
     element gone) must not leave window listeners behind, nor an unsaved
     size in the live document */
  const stop = useRef<(() => void) | null>(null)
  const settlingResize = useRef(false)
  useEffect(() => () => stop.current?.(), [])
  const furniture = useRef<HTMLDivElement>(null)
  const { rect, rotation, box } = geometry
  /* how the element's axes sit on screen: its own turn plus its frame's */
  const screenTurn = rotation + (frame.rotation ?? 0)

  function start(e: React.PointerEvent, handle: ResizeHandle) {
    if (e.button !== 0) return
    /* the frame under the grip would otherwise start moving */
    e.stopPropagation()
    e.preventDefault()
    if (settlingResize.current) return
    onResizing(true)
    /* the drag's baseline: finger position and element size the deltas are
       measured from. Re-anchored while a pinch owns the finger, so the drag
       resumes from where the finger is (at the zoom it is now) rather than
       jumping by the pinch's displacement, the way a frame drag does */
    let origin = { x: e.clientX, y: e.clientY }
    /* the rendered box's far edges in world px, where a drag starts: flow
       layout grows the box right and down whichever side is pulled */
    let edges = { right: frame.x + rect.x + rect.width, bottom: frame.y + rect.y + rect.height }
    const pointerId = e.pointerId
    /* the computed size is what the inline value has to express: a
       content-box element's width excludes its padding, its rect does not */
    let base: Size | null = null
    /* the size the live document shows after the last applied move */
    let current: Size | null = null
    let currentInfo: ElementInfo | null = null
    let original: StylePatch | null = null
    let flexAxis: 'width' | 'height' | null = null
    /* a scaled element renders larger than its layout box: the pointer's
       travel is divided by that scale so the box follows the pointer */
    let scale = { x: 1, y: 1 }
    let centeredGroup: LayerSelectionGroup | undefined
    let centeredUsed = false
    let snapRects: ElementRect[] = []
    const targets = [{ selector }]
    const centerSupported = isPersonalLocal() && !screenTurn
    async function readSnapTargets() {
      const result = await requestFrame(frame.id, 'doop:design-selection', {
        targets,
        phase: 'read',
        snapAnchor: selector,
      })
      snapRects = result?.snapRects ?? []
    }
    /* the runtime opens a style gesture: every style it gets until the
       gesture ends is a preview, committed as one discrete save on release
       or cancelled back to the element's own CSS */
    const ready = styleGesture(frame.id, selector, 'begin').then(async (info) => {
      if (!info) return false
      base = { width: info.width ?? info.rect.width, height: info.height ?? info.rect.height }
      original = Object.fromEntries(
        ['width', 'height', 'flex-grow', 'flex-shrink', 'flex-basis'].map((key) => [key, info.inline[key] ?? null]),
      )
      flexAxis = flexSizeAxis(info)
      scale = info.scale
      const picked = [{ selector, info }]
      if (centerSupported && canTransformSelection(picked)) {
        centeredGroup = layerSelectionGroups(picked)[0]
        await readSnapTargets()
      }
      return true
    })
    /* where the pointer is now: a flick that outruns the gesture's opening
       is applied the moment the base size lands */
    let last: PointerEvent | null = null
    let latest: PointerEvent | null = null
    let applied: PointerEvent | null = null
    let inFlight: Promise<void> | null = null
    let moved = false
    let done = false
    /* Shift was held at some point: letting go must also put the axis the
       ratio moved back where it was */
    let ratioUsed = false

    async function apply(pos: PointerEvent, show: boolean) {
      if (
        applied?.clientX === pos.clientX &&
        applied.clientY === pos.clientY &&
        applied.altKey === pos.altKey &&
        applied.shiftKey === pos.shiftKey
      )
        return
      const draft = patchFor(pos)
      if (!draft) return
      const { styles, geometry } = draft.edit
      let info = styles && (await styleElement(frame.id, selector, styles))
      if (info && geometry) info = await editElementGeometry(frame.id, selector, geometry)
      applied = pos
      if (!show) return
      if (centeredGroup) await readSnapTargets()
      if (info && !done) {
        current = { width: info.width ?? info.rect.width, height: info.height ?? info.rect.height }
        currentInfo = info
        onGeometry(geometryOf(info))
        if (draft.guides) useStore.getState().setSnapGuides(draft.guides)
      }
    }
    function flush() {
      if (!latest || inFlight) return
      const position = latest
      latest = null
      inFlight = apply(position, true)
        .catch(console.error)
        .finally(() => {
          inFlight = null
          if (!done) flush()
        })
    }
    /** the styles the pointer's current place asks for; null before the
     *  gesture has travelled far enough to count as a drag */
    function patchFor(pos: PointerEvent): ResizeDraft | null {
      if (!base || !moved) return null
      const zoom = useStore.getState().viewport.zoom
      /* the pointer's travel along the element's own axes; a turned element
         has no edge lying along a ruler guide, so it does not snap */
      const travel = derotateDelta(
        { dx: (pos.clientX - origin.x) / zoom, dy: (pos.clientY - origin.y) / zoom },
        screenTurn,
      )
      const keepRatio = pos.shiftKey
      if (keepRatio) ratioUsed = true
      if (centeredGroup && pos.altKey) {
        centeredUsed = true
        const world = (r: ElementRect) => ({ ...r, x: frame.x + r.x, y: frame.y + r.y })
        const snapped = keepRatio
          ? { delta: travel, guides: [] }
          : snapLayerSelectionResize(
              world(centeredGroup.bounds),
              handle,
              travel,
              snapRects.map(world),
              zoom,
              visibleGuides(),
              true,
            )
        const [edit] = resizeSelectedLayers(
          [centeredGroup],
          centeredGroup.bounds,
          handle,
          snapped.delta,
          keepRatio,
          ratioUsed,
          true,
        )
        return { edit: edit!, guides: snapped.guides }
      }
      const world = screenTurn ? travel : snapToGuides(travel, zoom, pos.altKey)
      const delta = { dx: world.dx / scale.x, dy: world.dy / scale.y }
      const patch = resizePatch(handle, resizedSize(handle, base, delta, { keepRatio }), { keepRatio, flexAxis })
      if (ratioUsed && !keepRatio && original) {
        if (!movesWidth(handle)) patch.width = original.width ?? null
        if (!movesHeight(handle)) patch.height = original.height ?? null
        if ((flexAxis === 'width' && !movesWidth(handle)) || (flexAxis === 'height' && !movesHeight(handle))) {
          for (const key of ['flex-grow', 'flex-shrink', 'flex-basis']) patch[key] = original[key] ?? null
        }
      }
      const seed = centeredGroup?.layers[0]?.info
      if (centeredUsed && seed?.position === 'absolute') {
        // Restore the authored offsets when the modifier is lifted, including
        // positioning supplied by a stylesheet or pinned to the far edge.
        for (const name of ['left', 'top', 'translate']) patch[name] = seed.inline[name] ?? null
      }
      return { edit: { selector, styles: patch }, guides: centeredUsed ? [] : undefined }
    }
    /** The pointer's travel (world px) adjusted so a growing edge lands on
     *  a ruler guide it comes close to; ⌥ resizes freely. A pull on a west
     *  or north side grows the box the other way, so its sign flips. */
    function snapToGuides(world: { dx: number; dy: number }, zoom: number, free: boolean) {
      if (free) return world
      const guides = visibleGuides()
      const sx = handle.includes('w') ? -1 : 1
      const sy = handle.includes('n') ? -1 : 1
      return {
        dx: movesWidth(handle) ? world.dx + sx * guideDelta(edges.right + sx * world.dx, guides, 'v', zoom) : world.dx,
        dy: movesHeight(handle)
          ? world.dy + sy * guideDelta(edges.bottom + sy * world.dy, guides, 'h', zoom)
          : world.dy,
      }
    }
    function preview() {
      if (done || !last) return
      if (!base || !moved) return
      latest = last
      flush()
    }
    void ready.then(preview)

    /* Pointer travel counts even while the runtime is still opening the gesture. */
    function trackPointer(ev: PointerEvent) {
      last = ev
      if (Math.abs(ev.clientX - origin.x) + Math.abs(ev.clientY - origin.y) >= MOVE_THRESHOLD_PX) moved = true
    }
    function onMove(ev: PointerEvent) {
      if (ev.pointerId !== pointerId) return
      if (gesture.pinching) {
        origin = { x: ev.clientX, y: ev.clientY }
        if (current && base) {
          edges = {
            right: edges.right + (current.width - base.width) * scale.x,
            bottom: edges.bottom + (current.height - base.height) * scale.y,
          }
          base = current
          if (centeredGroup && currentInfo) {
            centeredGroup = layerSelectionGroups([{ selector, info: currentInfo }])[0]
            centeredUsed = false
          }
        }
        last = null
        applied = null
        return
      }
      trackPointer(ev)
      preview()
    }
    function finish() {
      done = true
      settlingResize.current = true
      stop.current = null
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('keyup', onKey, true)
      if (centerSupported) useStore.getState().setSnapGuides([])
      if (last?.altKey) swallowAltKeyupOnce()
    }
    /* messages reach the runtime in order, so the final size sent just
       before the commit is part of what it files */
    function end(phase: 'commit' | 'cancel') {
      void ready
        .then(async (open) => {
          if (!open) return
          await inFlight
          try {
            if (phase === 'commit' && last) await apply(last, false)
          } catch (error) {
            console.error(error)
            phase = 'cancel'
          }
          const info = await styleGesture(frame.id, selector, phase)
          if (info) onGeometry(geometryOf(info))
        })
        .catch(console.error)
        .finally(() => {
          settlingResize.current = false
          onResizing(false)
        })
    }
    function onUp(ev: PointerEvent) {
      if (ev.pointerId !== pointerId) return
      if (ev.type === 'pointercancel') {
        cancel()
        return
      }
      // Release can carry a position/modifier change newer than the last move.
      if (!gesture.pinching) trackPointer(ev)
      finish()
      end(moved ? 'commit' : 'cancel')
    }
    /* Esc, or the grips leaving mid-drag: the element goes back to the size
       it had, nothing is saved */
    function cancel() {
      finish()
      end('cancel')
    }
    function onKey(ev: KeyboardEvent) {
      if (ev.key === 'Escape' && ev.type === 'keydown') {
        ev.preventDefault()
        ev.stopImmediatePropagation()
        cancel()
        return
      }
      if (!centeredGroup || (ev.key !== 'Alt' && ev.key !== 'Shift')) return
      if (ev.key === 'Alt') ev.preventDefault()
      if (last && moved && !ev.repeat) onMove(replayWithKeys(last, ev))
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('keyup', onKey, true)
    stop.current = cancel
  }

  /** A press on a rotate zone: the element turns about the centre of its
   *  bounds with the pointer, through the same style gesture a resize uses
   *  (one preview per move, one discrete save on release). The runtime's
   *  rotate edit sets the element's whole turn, transform angle included. */
  function startRotate(e: React.PointerEvent) {
    if (e.button !== 0) return
    e.stopPropagation()
    e.preventDefault()
    onResizing(true)
    const pointerId = e.pointerId
    /* the turn is about the element's centre, which its bounds share
       whatever the turn (the runtime's rotate turns about the box's centre) */
    const bounds = furniture.current?.getBoundingClientRect()
    const center = bounds
      ? { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 }
      : { x: e.clientX, y: e.clientY }
    const startAngle = pointerAngle(center, { x: e.clientX, y: e.clientY })
    const startRotation = rotation
    const ready = styleGesture(frame.id, selector, 'begin').then((info) => !!info)
    let last: { x: number; y: number; shift: boolean } | null = null
    let latest: number | null = null
    let inFlight = false
    let moved = false
    let done = false

    function send(value: number) {
      inFlight = true
      editElementGeometry(frame.id, selector, { kind: 'rotate', value })
        .then((info) => {
          inFlight = false
          if (info) onGeometry(geometryOf(info))
          if (!done) flush()
        })
        .catch(console.error)
    }
    function flush() {
      if (latest === null || inFlight) return
      const value = latest
      latest = null
      send(value)
    }
    function turnFor(pos: { x: number; y: number; shift: boolean }): number | null {
      if (!moved) return null
      return rotatedBy(startRotation, startAngle, pointerAngle(center, pos), { snap: pos.shift })
    }
    function preview() {
      if (done || !last) return
      const value = turnFor(last)
      if (value === null) return
      latest = value
      flush()
    }
    void ready.then(preview)
    function trackPointer(ev: PointerEvent) {
      last = { x: ev.clientX, y: ev.clientY, shift: ev.shiftKey }
      if (Math.abs(ev.clientX - e.clientX) + Math.abs(ev.clientY - e.clientY) >= MOVE_THRESHOLD_PX) moved = true
    }
    function onMove(ev: PointerEvent) {
      if (ev.pointerId !== pointerId || gesture.pinching) return
      trackPointer(ev)
      preview()
    }
    function finish() {
      done = true
      stop.current = null
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      window.removeEventListener('keydown', onKey)
      onResizing(false)
    }
    function end(phase: 'commit' | 'cancel') {
      void ready.then((open) => {
        if (!open) return
        if (phase === 'commit') {
          const final = last ? turnFor(last) : null
          if (final !== null) send(final)
        }
        styleGesture(frame.id, selector, phase)
          .then((info) => {
            if (info) onGeometry(geometryOf(info))
          })
          .catch(console.error)
      })
    }
    function onUp(ev: PointerEvent) {
      if (ev.pointerId !== pointerId) return
      if (ev.type === 'pointercancel') {
        cancel()
        return
      }
      trackPointer(ev)
      finish()
      end(moved ? 'commit' : 'cancel')
    }
    function cancel() {
      finish()
      end('cancel')
    }
    function onKey(ev: KeyboardEvent) {
      if (ev.key !== 'Escape') return
      ev.stopPropagation()
      cancel()
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    window.addEventListener('keydown', onKey)
    stop.current = cancel
  }

  const place = selectionBox(rect, rotation, box)
  return (
    <div
      ref={furniture}
      data-resize-handles=""
      data-element-rotation={rotation || undefined}
      className="pointer-events-none absolute z-[4]"
      style={place}
    >
      <ElementTransformGrips screenTurn={screenTurn} onRotate={startRotate} onResize={sizable ? start : undefined} />
      <SelectionSizeBadge size={box} x="50%" y="100%" rotation={rotation} />
    </div>
  )
}

/** Invisible edge and rotation hit zones and visible corner grips. */
export function ElementTransformGrips({
  screenTurn,
  onResize,
  onRotate,
}: {
  screenTurn: number
  onResize?: (e: React.PointerEvent, handle: ResizeHandle) => void
  onRotate?: (e: React.PointerEvent) => void
}) {
  const t = useT()
  return (
    <>
      {onRotate &&
        ROTATE_CORNERS.map((corner) => {
          const side = rotateZoneSide(corner)
          return (
            <div
              key={corner}
              data-rotate-handle={corner}
              aria-label={t('stage.rotate')}
              className="pointer-events-auto absolute touch-none"
              style={{
                left: side.x < 0 ? 0 : '100%',
                top: side.y < 0 ? 0 : '100%',
                width: ROTATE_ZONE_SIZE,
                height: ROTATE_ZONE_SIZE,
                /* the zone's near corner sits a little past the box's corner,
                 clear of the corner grip, and the rest extends away from it */
                transform: `translate(${side.x < 0 ? '-100%' : '0'}, ${side.y < 0 ? '-100%' : '0'}) translate(calc(${side.x} * ${ROTATE_ZONE_INSET}), calc(${side.y} * ${ROTATE_ZONE_INSET}))`,
                cursor: rotateCursor(corner, screenTurn),
              }}
              onPointerDown={onRotate}
            />
          )
        })}
      {onResize &&
        RESIZE_EDGES.map((handle) => {
          const anchor = handleAnchor(handle)
          const horizontal = !movesWidth(handle)
          return (
            <div
              key={handle}
              data-resize-handle={handle}
              aria-label={t(handleLabelKey(handle))}
              className="pointer-events-auto absolute touch-none"
              style={{
                left: `${anchor.x * 100}%`,
                top: `${anchor.y * 100}%`,
                /* an edge zone spans its whole side, a few screen px thick */
                width: horizontal ? '100%' : EDGE_SIZE,
                height: horizontal ? EDGE_SIZE : '100%',
                transform: 'translate(-50%, -50%)',
                cursor: handleCursor(handle),
              }}
              onPointerDown={(e) => onResize(e, handle)}
            />
          )
        })}
      {onResize &&
        RESIZE_CORNERS.map((handle) => {
          const anchor = handleAnchor(handle)
          return (
            <div
              key={handle}
              data-resize-handle={handle}
              aria-label={t(handleLabelKey(handle))}
              className={CORNER_CLASS}
              style={{
                left: `${anchor.x * 100}%`,
                top: `${anchor.y * 100}%`,
                width: GRIP_SIZE,
                height: GRIP_SIZE,
                transform: 'translate(-50%, -50%)',
                cursor: handleCursor(handle),
              }}
              onPointerDown={(e) => onResize(e, handle)}
            />
          )
        })}
    </>
  )
}
