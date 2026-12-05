import { useEffect, useRef, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react'
import { pointerAngle, rotatedBy } from '../../shared/frameRotation'
import type { Frame } from '../../shared/types'
import { movesHeight, movesWidth, type ResizeHandle } from '../lib/elementResize'
import { derotateDelta, selectionBox, type Bounds } from '../lib/elementRotate'
import { flexSizeAxis } from '../lib/flexLayout'
import {
  editPickedLayers,
  frameShows,
  requestFrame,
  type InspectedLayer,
  type PickedLayerEdit,
} from '../lib/frameBridge'
import { gesture } from '../lib/gesture'
import { visibleGuides } from '../lib/guides'
import { replayWithKeys, swallowAltKeyupOnce } from '../lib/keys'
import {
  canTransformSelection,
  resizeSelectedLayers,
  rotateSelectedLayers,
  snapLayerSelectionResize,
  type LayerSelectionGroup,
} from '../lib/selectionTransforms'
import { guideDelta, type SnapGuide } from '../lib/snap'
import { useStore } from '../lib/store'
import { ElementTransformGrips } from './ElementResizeHandles'
import { SelectionSizeBadge } from './SelectionSizeBadge'

type PrepareEdits = (
  position: PointerEvent,
  activated: PointerEvent,
  snapRects: Bounds[],
) => { edits: PickedLayerEdit[][]; guides?: SnapGuide[] }
const ROTATION_TRAVEL_PX = 10
const HALF_STROKE = 'calc(-0.5px / var(--zoom, 1))'
const SELECTION_STROKE = {
  inset: '0 calc(-1px / var(--zoom, 1)) calc(-1px / var(--zoom, 1)) 0',
  transform: `translate(${HALF_STROKE}, ${HALF_STROKE})`,
  boxShadow: 'inset 0 0 0 calc(1px / var(--zoom, 1)) var(--selection-badge)',
}

export function LayerSelectionOverlay({
  frame,
  groups,
  editable,
  onGeometry,
  onResizing,
}: {
  frame: Frame
  groups: LayerSelectionGroup[]
  editable: boolean
  onGeometry: (layers: InspectedLayer[]) => void
  onResizing: (active: boolean) => void
}) {
  const cancel = useRef<(() => void) | null>(null)
  const settling = useRef(false)
  useEffect(() => () => cancel.current?.(), [frame.html])
  const layers = groups.flatMap((group) => group.layers)
  const canRotate = editable && canTransformSelection(layers)
  const canResize = canRotate && layers.every(({ info }) => !info.geometry.rotation)

  function start(
    e: ReactPointerEvent,
    prepare: PrepareEdits,
    { minTravel = 2, snapAnchor, resize = false }: { minTravel?: number; snapAnchor?: string; resize?: boolean } = {},
  ) {
    if (e.button !== 0 || !e.isPrimary) return
    e.stopPropagation()
    e.preventDefault()
    if (cancel.current || settling.current) return
    const pointer = e.pointerId
    const origin = { x: e.clientX, y: e.clientY }
    const selections = layers.map(({ selector }) => ({ selector }))
    let activated: PointerEvent | null = null
    let stopped = false
    let latest: PointerEvent | null = null
    let pending: PointerEvent | null = null
    let work: Promise<void> | null = null
    let snapRects: Bounds[] = []
    let applied: PointerEvent | null = null

    async function readGeometry() {
      const result = await requestFrame(frame.id, 'doop:design-selection', {
        targets: selections,
        phase: 'read',
        snapAnchor,
      })
      snapRects = result?.snapRects ?? []
      return result?.layers
    }
    onResizing(true)
    const ready = (async () => {
      if (!(await frameShows(frame.id, frame.html))) return false
      await editPickedLayers(frame.id, selections, 'begin')
      if (snapAnchor) await readGeometry()
      return true
    })()

    async function preview(event: PointerEvent, show: boolean) {
      if (!(await ready) || !activated) return
      // Releasing at the last point commits its preview. Reapplying it after
      // Flex reflows could choose a different sibling edge with no pointer move.
      if (
        snapAnchor &&
        applied?.clientX === event.clientX &&
        applied.clientY === event.clientY &&
        applied.shiftKey === event.shiftKey &&
        applied.altKey === event.altKey
      )
        return
      const { edits, guides } = prepare(event, activated, snapRects)
      for (const changes of edits) await editPickedLayers(frame.id, changes, 'preview')
      applied = event
      if (show && (!stopped || snapAnchor)) {
        const read = await readGeometry()
        if (read?.length === selections.length && !stopped) {
          onGeometry(read)
          if (guides) useStore.getState().setSnapGuides(guides)
        }
      }
    }
    function pump() {
      if (work || stopped || !pending) return
      const event = pending
      pending = null
      work = preview(event, true)
        .catch(console.error)
        .finally(() => {
          work = null
          pump()
        })
    }
    function finish(commit = false) {
      if (stopped) return
      stopped = true
      settling.current = true
      cancel.current = null
      if (resize) useStore.getState().setSnapGuides([])
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', release)
      window.removeEventListener('pointercancel', abort)
      window.removeEventListener('keydown', key, true)
      window.removeEventListener('keyup', key, true)
      window.removeEventListener('blur', abort)
      if (resize && latest?.altKey) swallowAltKeyupOnce()
      void (async () => {
        if (!(await ready)) return
        await work
        try {
          if (commit && latest) await preview(latest, false)
        } catch (error) {
          console.error(error)
          commit = false
        }
        const saved = await editPickedLayers(frame.id, selections, commit ? 'commit' : 'cancel')
        if (saved?.length === selections.length) onGeometry(saved)
      })()
        .catch(console.error)
        .finally(() => {
          settling.current = false
          onResizing(false)
        })
    }
    function track(event: PointerEvent) {
      latest = event
      const distance = Math.hypot(event.clientX - origin.x, event.clientY - origin.y)
      if (!activated && distance >= minTravel) activated = event
      return distance
    }
    function move(event: PointerEvent) {
      if (event.pointerId !== pointer) return
      if (gesture.pinching) return finish()
      track(event)
      if (!activated) return
      pending = event
      pump()
    }
    function release(event: PointerEvent) {
      if (event.pointerId !== pointer) return
      const distance = track(event)
      finish(!!activated && distance > 0.05)
    }
    function abort(event?: Event) {
      if (event?.type === 'pointercancel' && (event as PointerEvent).pointerId !== pointer) return
      finish()
    }
    function key(event: KeyboardEvent) {
      if (event.key === 'Escape' && event.type === 'keydown') {
        event.preventDefault()
        event.stopImmediatePropagation()
        finish()
        return
      }
      if (!resize || (event.key !== 'Alt' && event.key !== 'Shift')) return
      if (event.key === 'Alt') event.preventDefault()
      if (activated && latest && !event.repeat) move(replayWithKeys(latest, event))
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', release)
    window.addEventListener('pointercancel', abort)
    window.addEventListener('keydown', key, true)
    if (resize) window.addEventListener('keyup', key, true)
    window.addEventListener('blur', abort)
    cancel.current = abort
  }

  function resize(group: LayerSelectionGroup, e: ReactPointerEvent, handle: ResizeHandle) {
    const origin = { x: e.clientX, y: e.clientY }
    const { bounds } = group
    const turn = frame.rotation ?? 0
    const flow = group.layers.every(({ info }) => info.position === 'static' && flexSizeAxis(info))
    const snapAnchor = !turn ? group.layers[0]?.selector : undefined
    let ratioUsed = false
    start(
      e,
      (position, _, snapRects) => {
        const zoom = useStore.getState().viewport.zoom
        let delta = derotateDelta(
          { dx: (position.clientX - origin.x) / zoom, dy: (position.clientY - origin.y) / zoom },
          turn,
        )
        const fromCenter = position.altKey
        let shown: SnapGuide[] = []
        if (!turn) {
          const guides = visibleGuides()
          if ((flow || fromCenter) && !position.shiftKey) {
            const world = (rect: Bounds) => ({ ...rect, x: frame.x + rect.x, y: frame.y + rect.y })
            const snapped = snapLayerSelectionResize(
              world(bounds),
              handle,
              delta,
              snapRects.map(world),
              zoom,
              guides,
              fromCenter,
            )
            delta = snapped.delta
            shown = snapped.guides
          } else {
            if (movesWidth(handle)) {
              const x = bounds.x + (handle.includes('w') ? 0 : bounds.width)
              delta.dx += guideDelta(frame.x + x + delta.dx, guides, 'v', zoom)
            }
            if (movesHeight(handle)) {
              const y = bounds.y + (handle.includes('n') ? 0 : bounds.height)
              delta.dy += guideDelta(frame.y + y + delta.dy, guides, 'h', zoom)
            }
          }
        }
        ratioUsed ||= position.shiftKey
        return {
          edits: [resizeSelectedLayers(groups, bounds, handle, delta, position.shiftKey, ratioUsed, fromCenter)],
          guides: shown,
        }
      },
      { snapAnchor, resize: true },
    )
  }

  function rotate(group: LayerSelectionGroup, e: ReactPointerEvent) {
    const rect = e.currentTarget.parentElement?.getBoundingClientRect()
    if (!rect) return
    const center = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
    const shared = groups.length === 1 && layers.every(({ info }) => info.position === 'absolute') ? group.bounds : null
    let turned = false
    start(
      e,
      (position, activated) => {
        const startAngle = pointerAngle(center, { x: activated.clientX, y: activated.clientY })
        const degrees = rotatedBy(0, startAngle, pointerAngle(center, { x: position.clientX, y: position.clientY }), {
          snap: position.shiftKey,
        })
        turned ||= degrees !== 0
        return { edits: turned ? rotateSelectedLayers(layers, shared, degrees) : [] }
      },
      { minTravel: ROTATION_TRAVEL_PX },
    )
  }

  return groups.map((group) => {
    const { x, y, width, height } = group.bounds
    return (
      <div
        key={group.parent}
        data-selection-group=""
        data-picked-element=""
        data-selection-count={group.layers.length}
        className="pointer-events-none absolute z-[4]"
        style={{ left: x, top: y, width, height, '--element-grip-ink': 'var(--selection-badge)' } as CSSProperties}
      >
        <div aria-hidden="true" className="absolute" style={SELECTION_STROKE} />
        {group.layers.length > 1 &&
          group.layers.map(({ selector, info }) => (
            <div
              key={selector}
              className="absolute"
              style={selectionBox(
                { ...info.rect, x: info.rect.x - x, y: info.rect.y - y },
                info.geometry.rotation ?? 0,
                info.box,
              )}
            >
              <div aria-hidden="true" className="absolute" style={SELECTION_STROKE} />
            </div>
          ))}
        <ElementTransformGrips
          screenTurn={frame.rotation ?? 0}
          onResize={canResize ? (event, handle) => resize(group, event, handle) : undefined}
          onRotate={canRotate ? (event) => rotate(group, event) : undefined}
        />
        <SelectionSizeBadge
          size={group.bounds}
          x="50%"
          y="100%"
          precise={group.layers.some(({ info }) => !!info.geometry.rotation)}
        />
      </div>
    )
  })
}
