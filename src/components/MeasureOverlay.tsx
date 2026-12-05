import { useEffect, useState, type CSSProperties } from 'react'
import { frameDesignPoint, rotatedBounds } from '../../shared/frameRotation'
import type { Frame } from '../../shared/types'
import { clientToWorld, frameAtPoint } from '@/lib/commentMove'
import { measureElement } from '@/lib/frameBridge'
import {
  formatDistance,
  lineLength,
  measureBetween,
  type MeasureLine,
  type Measurement,
  type MeasureRect,
} from '@/lib/measure'
import { measurePointer, useMeasureKey, type MeasurePointer } from '@/lib/measureKey'
import { isPersonalLocal } from '@/lib/personalLocal'
import { boundsOf } from '@/lib/rulers'
import { pickedSelectors, useStore } from '@/lib/store'
import { CANVAS_LABEL_CLASS, CANVAS_LABEL_GAP } from './SelectionSizeBadge'

/* how far past its frame's edge a picked element's grips can be pointed at, in screen px */
const GRIP_REACH = 12

const HAIRLINE = 'calc(1px / var(--zoom, 1))'
const DASH = 'calc(2px / var(--zoom, 1))'
const DASH_PERIOD = 'calc(4px / var(--zoom, 1))'
const HALF_STROKE_OFFSET = 'calc(-0.5px / var(--zoom, 1))'
const FLOW_PARENT_INK = '#4c94fc'
const MEASURE_INK = 'var(--canvas-measure-ink, var(--accent-ink))'

interface Shown {
  /** the frame whose design px the measurement is in; the world's when null */
  within: Pick<Frame, 'x' | 'y' | 'width' | 'height' | 'rotation'> | null
  measurement: Measurement
  flowParentTarget?: MeasureRect
}

function frameBounds(frame: Frame): MeasureRect {
  return rotatedBounds(frame, frame.rotation ?? 0)
}

/* the picked elements are measured, as one box, to what the pointer is over
   in their frame, or to the box around them when that is one of them or
   nothing. Away from their frame the frames are measured instead. */
async function measureElementAt(world: { x: number; y: number }): Promise<Shown | null> {
  const s = useStore.getState()
  const picked = s.selectedElement
  const frame = picked && s.canvas?.frames.find((f) => f.id === picked.frameId)
  if (!picked || !frame) return null
  const at = frameDesignPoint(world, frame)
  const reach = GRIP_REACH / s.viewport.zoom
  if (at.x < -reach || at.y < -reach || at.x > frame.width + reach || at.y > frame.height + reach)
    return measureFramesAt(world)
  const reply = await measureElement(frame.id, picked.selector, at, pickedSelectors(s))
  const selection = reply && boundsOf(reply.rects)
  if (!reply || !selection) return null
  return {
    within: frame,
    measurement: measureBetween(selection, reply.over ?? reply.parent),
    flowParentTarget: isPersonalLocal() ? reply.flowParentTarget : undefined,
  }
}

/* selected frames are measured, as one box, to another frame under the pointer */
function measureFramesAt(world: { x: number; y: number }): Shown | null {
  const s = useStore.getState()
  if (!s.canvas) return null
  const over = frameAtPoint(s.canvas, s.activePageId, world)
  if (!over || s.selectedIds.includes(over.id)) return null
  const selection = boundsOf(s.canvas.frames.filter((f) => s.selectedIds.includes(f.id) && !f.hidden).map(frameBounds))
  return selection && { within: null, measurement: measureBetween(selection, frameBounds(over)) }
}

function measureAt(pointer: MeasurePointer | null): Promise<Shown | null> | Shown | null {
  if (!pointer || pointer.pressed || !pointer.onCanvas) return null
  const world = clientToWorld(pointer.x, pointer.y)
  return useStore.getState().selectedElement ? measureElementAt(world) : measureFramesAt(world)
}

type LineKind = 'distance' | 'extension' | 'position' | 'flow-parent' | 'measure-parent'

function Line({ line, kind = 'distance', reverse = false }: { line: MeasureLine; kind?: LineKind; reverse?: boolean }) {
  const length = lineLength(line)
  const horizontal = line.axis === 'x'
  const bounds = horizontal
    ? { left: line.from, top: line.at, width: length }
    : { left: line.at, top: line.from, height: length }
  const stroke = kind === 'extension' ? 'dashed' : 'solid'
  const ink = kind === 'position' ? '#3c82f6' : kind === 'flow-parent' ? FLOW_PARENT_INK : null
  const centered = ink || kind === 'measure-parent' || (kind === 'distance' && isPersonalLocal())
  const dashDirection = horizontal ? (reverse ? 'left' : 'right') : reverse ? 'top' : 'bottom'
  const style: CSSProperties = centered
    ? {
        ...bounds,
        ...(horizontal ? { height: HAIRLINE } : { width: HAIRLINE }),
        transform: horizontal ? `translateY(${HALF_STROKE_OFFSET})` : `translateX(${HALF_STROKE_OFFSET})`,
        background: ink
          ? `repeating-linear-gradient(to ${dashDirection}, ${ink} 0 ${DASH}, transparent ${DASH} ${DASH_PERIOD})`
          : MEASURE_INK,
      }
    : {
        ...bounds,
        ...(horizontal
          ? { borderTopWidth: HAIRLINE, borderTopStyle: stroke }
          : { borderLeftWidth: HAIRLINE, borderLeftStyle: stroke }),
        borderColor: MEASURE_INK,
      }
  return (
    <div
      data-measure-line={kind === 'distance' ? line.axis : undefined}
      data-measure-guide={kind === 'extension' ? '' : undefined}
      data-position-guide={kind === 'position' ? line.axis : undefined}
      className="absolute"
      style={style}
    />
  )
}

function FlowParentEdges({ rect, measuring = false }: { rect: MeasureRect; measuring?: boolean }) {
  const { x, y, width, height } = rect
  /* Start each dash at its first corner in clockwise order. */
  const lines: Array<MeasureLine & { reverse?: boolean }> = [
    { axis: 'x', at: y, from: x, to: x + width },
    { axis: 'y', at: x + width, from: y, to: y + height },
    { axis: 'x', at: y + height, from: x, to: x + width, reverse: true },
    { axis: 'y', at: x, from: y, to: y + height, reverse: true },
  ]
  return lines.map((line) => (
    <Line
      key={`${line.axis}:${line.at}`}
      line={line}
      kind={measuring ? 'measure-parent' : 'flow-parent'}
      reverse={line.reverse}
    />
  ))
}

function Label({ line, turned }: { line: MeasureLine; turned: number }) {
  const middle = (line.from + line.to) / 2
  const personal = isPersonalLocal()
  const horizontal = line.axis === 'x'
  const across = personal ? `calc(${line.at}px + ${CANVAS_LABEL_GAP}px / var(--zoom, 1))` : line.at
  const anchor = personal ? (horizontal ? '-50%, 0' : '0, -50%') : '-50%, -50%'
  return (
    <span
      data-measure-distance={line.axis}
      className={`absolute whitespace-nowrap text-white ${personal ? CANVAS_LABEL_CLASS : 'rounded-tag px-1.5 py-0.5 text-label font-medium tabular-nums'}`}
      style={{
        left: horizontal ? middle : across,
        top: horizontal ? across : middle,
        backgroundColor: MEASURE_INK,
        /* screen px at every zoom, like the size badge, and upright in a turned frame */
        transformOrigin: personal ? (horizontal ? 'top center' : 'center left') : undefined,
        transform: `translate(${anchor}) rotate(${-turned}deg) scale(calc(1 / var(--zoom, 1)))`,
      }}
    >
      {formatDistance(lineLength(line))}
    </span>
  )
}

function Measuring() {
  const [shown, setShown] = useState<Shown | null>(null)
  useEffect(() => {
    let request = 0
    let queued = 0
    async function read() {
      queued = 0
      request += 1
      const mine = request
      const next = await measureAt(measurePointer())
      /* a later reading is already on its way */
      if (mine !== request) return
      /* the same reading again keeps what is drawn */
      setShown((was) => (JSON.stringify(was) === JSON.stringify(next) ? was : next))
    }
    /* at most one reading a frame, however fast the pointer or the store moves */
    const queue = () => {
      queued ||= requestAnimationFrame(() => void read())
    }
    queue()
    const pointerEvents = ['pointermove', 'pointerdown', 'pointerup'] as const
    for (const type of pointerEvents) window.addEventListener(type, queue, { passive: true, capture: true })
    document.documentElement.addEventListener('pointerleave', queue)
    /* the selection, a frame's box or its document, or the camera changed
       under a still pointer; presence and the rest of the store do not count */
    const unsubscribe = useStore.subscribe((s, was) => {
      if (
        s.canvas !== was.canvas ||
        s.viewport !== was.viewport ||
        s.selectedIds !== was.selectedIds ||
        s.selectedElement !== was.selectedElement ||
        s.selectedElements !== was.selectedElements
      )
        queue()
    })
    return () => {
      request += 1
      cancelAnimationFrame(queued)
      for (const type of pointerEvents) window.removeEventListener(type, queue, { capture: true })
      document.documentElement.removeEventListener('pointerleave', queue)
      unsubscribe()
    }
  }, [])

  if (!shown) return null
  const { within, measurement, flowParentTarget } = shown
  return (
    <div
      data-measure=""
      className="pointer-events-none absolute z-10"
      style={
        within
          ? {
              left: within.x,
              top: within.y,
              width: within.width,
              height: within.height,
              transform: within.rotation ? `rotate(${within.rotation}deg)` : undefined,
            }
          : { left: 0, top: 0 }
      }
    >
      {flowParentTarget && (
        <div data-measured-flow-parent="" aria-hidden="true">
          <FlowParentEdges rect={flowParentTarget} measuring />
        </div>
      )}
      {measurement.guides.map((line, i) => (
        <Line key={`guide-${i}`} line={line} kind="extension" />
      ))}
      {measurement.lines.map((line, i) => (
        <Line key={`line-${i}`} line={line} />
      ))}
      {measurement.lines.map((line, i) => (
        <Label key={`label-${i}`} line={line} turned={within?.rotation ?? 0} />
      ))}
    </div>
  )
}

/** The common Flex container under a selection, behind its grips and distances. */
export function FlowParentOutline({ rect }: { rect: MeasureRect }) {
  return (
    <div data-flow-parent-outline="" aria-hidden="true" className="pointer-events-none absolute inset-0 z-[2]">
      <FlowParentEdges rect={rect} />
    </div>
  )
}

/** An absolute pick's parent offsets, hidden while the distance tool owns Alt. */
export function ParentPositionGuides({ lines }: { lines: MeasureLine[] }) {
  const measuring = useMeasureKey()
  if (measuring) return null
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-[2]">
      {lines.map((line, i) => (
        <Line key={i} line={line} kind="position" />
      ))}
    </div>
  )
}

/** While ⌥ is held with something selected, the distances from the selection
 *  to what the pointer is over, as Figma draws them: red lines, each labelled
 *  with its length. Lives in the Stage's world. */
export function MeasureOverlay() {
  const held = useMeasureKey()
  const armed = useStore((s) => held && s.tool === 'select' && !s.panMode && s.selectedIds.length > 0)
  return armed ? <Measuring /> : null
}
