import type { CanvasGuide } from '../../shared/types'
import type { ResizeHandle } from './elementResize'
import { MIN_FRAME_SIZE, movingEdges } from './frameResize'

/**
 * Alignment snapping: while a frame moves or resizes, its edges and centers
 * pull onto the matching edges/centers of the other frames on the canvas,
 * and onto the page's ruler guides. Pure math — the Stage draws the returned
 * guides, FrameView applies the snapped rect. Elements and drawings snap to
 * their frame, their sibling elements and the ruler guides through the same
 * tolerance.
 */

/* how close (in screen px) an edge must be before it locks on */
const SNAP_PX = 8

export interface SnapGuide {
  /** 'v': vertical line at x=`at` spanning `from`..`to` in y; 'h': the converse */
  axis: 'v' | 'h'
  at: number
  from: number
  to: number
  /** Source and target edges along a resize guide. */
  points?: number[]
}

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

interface Point {
  x: number
  y: number
}

/** A line something can snap onto, with the span it covers along the other
 *  axis (empty for a ruler guide: it crosses the whole canvas, so the drawn
 *  snap line only needs to cover the dragged rect). */
interface Target {
  at: number
  from: number
  to: number
  tolerance?: number
}

/* start / center / end of a span */
const lines = (pos: number, size: number) => [pos, pos + size / 2, pos + size]
/* the one edge a resize drags, as an offset from the rect's start */
const edgeOffset = (edge: 'start' | 'end' | null, size: number) =>
  edge === 'start' ? [0] : edge === 'end' ? [size] : []

function frameTargets(others: readonly Rect[], key: 'x' | 'y', tolerance: number): Target[] {
  return others.flatMap((o) =>
    lines(o[key], key === 'x' ? o.width : o.height).map((at) =>
      key === 'x' ? { at, from: o.y, to: o.y + o.height, tolerance } : { at, from: o.x, to: o.x + o.width, tolerance },
    ),
  )
}

function guideTargets(guides: readonly CanvasGuide[], axis: 'v' | 'h'): Target[] {
  return guides.filter((g) => g.axis === axis).map((g) => ({ at: g.at, from: Infinity, to: -Infinity }))
}

function closest(ownOffsets: number[], base: number, targets: readonly Target[], tol: number) {
  let hit: { delta: number; target: Target } | null = null
  for (const target of targets) {
    for (const offset of ownOffsets) {
      const delta = target.at - (base + offset)
      if (Math.abs(delta) <= (target.tolerance ?? tol) && (!hit || Math.abs(delta) < Math.abs(hit.delta)))
        hit = { delta, target }
    }
  }
  return hit
}

/** Snap a dragged rect against the other frames and the ruler guides.
 *  Moving considers the frame's start/center/end on both axes; resizing only
 *  the edges the handle drags (the right/bottom ones by default). `zoom`
 *  converts the screen-px tolerance to world units. */
export function snapFrame(
  mode: 'move' | 'resize',
  rect: Rect,
  others: readonly Rect[],
  zoom: number,
  guides: readonly CanvasGuide[] = [],
  handle: ResizeHandle = 'se',
  nearbyPx = SNAP_PX,
  { fromCenter = false, markResize = false }: { fromCenter?: boolean; markResize?: boolean } = {},
): Rect & { guides: SnapGuide[] } {
  const tol = SNAP_PX / zoom
  let { x, y, width, height } = rect
  const xTargets = [...frameTargets(others, 'x', nearbyPx / zoom), ...guideTargets(guides, 'v')]
  const yTargets = [...frameTargets(others, 'y', nearbyPx / zoom), ...guideTargets(guides, 'h')]
  const edges = movingEdges(handle)
  let gx = closest(mode === 'move' ? lines(0, width) : edgeOffset(edges.x, width), x, xTargets, tol)
  let gy = closest(mode === 'move' ? lines(0, height) : edgeOffset(edges.y, height), y, yTargets, tol)
  if (mode === 'move') {
    if (gx) x += gx.delta
    if (gy) y += gy.delta
  } else {
    /* a snap that would shrink past the minimum loses to the clamp; a
       start edge that snaps carries the position with it */
    const deltaX = gx?.delta ?? 0
    const deltaY = gy?.delta ?? 0
    const pull = fromCenter ? 2 : 1
    const w = width + (edges.x === 'start' ? -deltaX : deltaX) * pull
    if (gx && w >= MIN_FRAME_SIZE) {
      if (edges.x === 'start') x += gx.delta
      else if (fromCenter) x -= gx.delta
      width = w
    } else gx = null
    const h = height + (edges.y === 'start' ? -deltaY : deltaY) * pull
    if (gy && h >= MIN_FRAME_SIZE) {
      if (edges.y === 'start') y += gy.delta
      else if (fromCenter) y -= gy.delta
      height = h
    } else gy = null
  }
  const shown: SnapGuide[] = []
  function span(axis: 'x' | 'y', from: number, to: number, target: Target) {
    if (!markResize) return { from: Math.min(from, target.from), to: Math.max(to, target.to) }
    // A corner guide joins the alignment target to the free and snapped
    // positions of the grip. Its extent is independent of Flex reflow.
    const side = edges[axis]
    const rawEnd = rect[axis] + (side === 'end' ? (axis === 'x' ? rect.width : rect.height) : 0)
    const endpoints = side && Number.isFinite(target.from) ? [rawEnd, side === 'end' ? to : from] : [from, to]
    const points = [...new Set([target.from, target.to, ...endpoints])].filter(Number.isFinite)
    return { from: Math.min(...points), to: Math.max(...points), points }
  }
  if (gx)
    shown.push({
      axis: 'v',
      at: gx.target.at,
      ...span('y', y, y + height, gx.target),
    })
  if (gy)
    shown.push({
      axis: 'h',
      at: gy.target.at,
      ...span('x', x, x + width, gy.target),
    })
  return { x, y, width, height, guides: shown }
}

/** How far `value` has to travel to land on the nearest guide of `axis`
 *  within the snap tolerance, or 0 when none is that close. */
export function guideDelta(value: number, guides: readonly CanvasGuide[], axis: 'v' | 'h', zoom: number): number {
  const hit = closest([0], value, guideTargets(guides, axis), SNAP_PX / zoom)
  return hit?.delta ?? 0
}

/** A point pulled onto the nearest vertical and horizontal guides — where a
 *  drawing tool starts, ends or places an anchor. */
export function snapPointToGuides(point: Point, guides: readonly CanvasGuide[], zoom: number): Point {
  return {
    x: point.x + guideDelta(point.x, guides, 'v', zoom),
    y: point.y + guideDelta(point.y, guides, 'h', zoom),
  }
}
