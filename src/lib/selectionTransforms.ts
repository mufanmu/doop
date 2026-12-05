import { rotateVector, rotatedBounds } from '../../shared/frameRotation'
import type { CanvasGuide } from '../../shared/types'
import {
  MIN_ELEMENT_SIZE,
  movesHeight,
  movesWidth,
  resizePatch,
  resizedSize,
  type ResizeDelta,
  type ResizeHandle,
  type Size,
} from './elementResize'
import type { Bounds } from './elementRotate'
import { flexSizeAxis } from './flexLayout'
import type { InspectedLayer, PickedLayerEdit } from './frameBridge'
import { movingEdges } from './frameResize'
import { boundsOf } from './rulers'
import { snapFrame } from './snap'

const LAYER_RESIZE_SNAP_PX = 4

export interface LayerSelectionGroup {
  parent: string
  layers: InspectedLayer[]
  bounds: Bounds
}

export function layerSelectionGroups(layers: InspectedLayer[]): LayerSelectionGroup[] {
  const byParent = new Map<string, InspectedLayer[]>()
  for (const layer of layers) {
    const parent = layer.info.parent?.selector ?? layer.selector
    const group = byParent.get(parent)
    if (group) group.push(layer)
    else byParent.set(parent, [layer])
  }
  return Array.from(byParent, ([parent, layers]) => ({
    parent,
    layers,
    bounds: boundsOf(layers.map(({ info }) => info.rect))!,
  }))
}

export function canTransformSelection(layers: InspectedLayer[]): boolean {
  return layers.every(({ info }) => {
    const flex = info.position === 'static' && flexSizeAxis(info)
    return (
      info.geometry.enabled &&
      (info.position === 'absolute' || !!flex) &&
      !info.hasChildren &&
      !info.hasText &&
      !info.vectorShape &&
      !info.image &&
      info.width !== null &&
      info.height !== null &&
      info.rect.width > 0 &&
      info.rect.height > 0 &&
      info.scale.x > 0 &&
      info.scale.y > 0
    )
  })
}

function anchorResize(handle: ResizeHandle, before: Bounds, size: Size, fromCenter: boolean): Bounds {
  if (fromCenter) {
    return {
      x: before.x + (before.width - size.width) / 2,
      y: before.y + (before.height - size.height) / 2,
      ...size,
    }
  }
  return {
    x: before.x + (before.width - size.width) * (handle.includes('w') ? 1 : movesWidth(handle) ? 0 : 0.5),
    y: before.y + (before.height - size.height) * (handle.includes('n') ? 1 : movesHeight(handle) ? 0 : 0.5),
    ...size,
  }
}

function proportionalHandle(handle: ResizeHandle, reference: Bounds, delta: ResizeDelta): ResizeHandle {
  if (!movesWidth(handle) || !movesHeight(handle)) return handle
  if (Math.abs(delta.dx / reference.width) >= Math.abs(delta.dy / reference.height))
    return handle.includes('w') ? 'w' : 'e'
  return handle.includes('n') ? 'n' : 's'
}

/** Snap the dragged edges in their original coordinate system. The shapes
 *  may reflow after sizing, but that doesn't pull the handle's anchor along. */
export function snapLayerSelectionResize(
  bounds: Bounds,
  handle: ResizeHandle,
  delta: ResizeDelta,
  targets: readonly Bounds[],
  zoom: number,
  guides: readonly CanvasGuide[],
  fromCenter = false,
) {
  const edges = movingEdges(handle)
  const left = edges.x === 'start' ? delta.dx : fromCenter && edges.x === 'end' ? -delta.dx : 0
  const top = edges.y === 'start' ? delta.dy : fromCenter && edges.y === 'end' ? -delta.dy : 0
  const right = edges.x === 'end' ? delta.dx : fromCenter && edges.x === 'start' ? -delta.dx : 0
  const bottom = edges.y === 'end' ? delta.dy : fromCenter && edges.y === 'start' ? -delta.dy : 0
  const raw = {
    x: bounds.x + left,
    y: bounds.y + top,
    width: bounds.width + right - left,
    height: bounds.height + bottom - top,
  }
  const snapped = snapFrame('resize', raw, targets, zoom, guides, handle, LAYER_RESIZE_SNAP_PX, {
    fromCenter,
    markResize: true,
  })
  const dx = snapped.x - raw.x
  const dy = snapped.y - raw.y
  return {
    delta: {
      dx: delta.dx + (edges.x === 'start' ? dx : dx + snapped.width - raw.width),
      dy: delta.dy + (edges.y === 'start' ? dy : dy + snapped.height - raw.height),
    },
    guides: snapped.guides,
  }
}

/** The box under the grip sets the scale. Each parent keeps its own anchor,
 *  and Flex keeps placing its children. */
export function resizeSelectedLayers(
  groups: LayerSelectionGroup[],
  reference: Bounds,
  handle: ResizeHandle,
  delta: ResizeDelta,
  keepRatio: boolean,
  restoreRatioAxes: boolean,
  fromCenter = false,
): PickedLayerEdit[] {
  const travel = fromCenter ? { dx: delta.dx * 2, dy: delta.dy * 2 } : delta
  const size = resizedSize(keepRatio ? proportionalHandle(handle, reference, travel) : handle, reference, travel, {
    keepRatio,
  })
  const sx = size.width / reference.width
  const sy = size.height / reference.height
  return groups.flatMap(({ bounds, layers }) => {
    const placement = anchorResize(handle, bounds, { width: bounds.width * sx, height: bounds.height * sy }, fromCenter)
    return layers.map(({ selector, info }) => {
      const { rect, scale } = info
      const next = {
        x: placement.x + (rect.x - bounds.x) * sx,
        y: placement.y + (rect.y - bounds.y) * sy,
        width: rect.width * sx,
        height: rect.height * sy,
      }
      // Snap pixel-aligned edges symmetrically without rounding away an
      // authored subpixel position or changing the untouched dimension.
      if (fromCenter && sx !== 1 && Number.isInteger(rect.x) && Number.isInteger(rect.width)) {
        next.width = Math.round(next.x + next.width) - Math.round(next.x)
        next.x = Math.round(next.x)
      }
      if (fromCenter && sy !== 1 && Number.isInteger(rect.y) && Number.isInteger(rect.height)) {
        next.height = Math.round(next.y + next.height) - Math.round(next.y)
        next.y = Math.round(next.y)
      }
      const flexAxis = flexSizeAxis(info)
      const styles = resizePatch(
        handle,
        {
          width: Math.max(MIN_ELEMENT_SIZE, (info.width ?? rect.width) + (next.width - rect.width) / scale.x),
          height: Math.max(MIN_ELEMENT_SIZE, (info.height ?? rect.height) + (next.height - rect.height) / scale.y),
        },
        { keepRatio, flexAxis },
      )
      if (restoreRatioAxes && !keepRatio) {
        if (!movesWidth(handle)) styles.width = info.inline.width ?? null
        if (!movesHeight(handle)) styles.height = info.inline.height ?? null
        if ((flexAxis === 'width' && !movesWidth(handle)) || (flexAxis === 'height' && !movesHeight(handle))) {
          for (const name of ['flex-grow', 'flex-shrink', 'flex-basis']) styles[name] = info.inline[name] ?? null
        }
      }
      return {
        selector,
        styles,
        geometry: info.position === 'absolute' ? { kind: 'move', x: next.x, y: next.y } : undefined,
      }
    })
  })
}

/** An absolute sibling selection turns about its shared centre. Flow and
 *  separate parents keep each object's own centre and layout. */
export function rotateSelectedLayers(
  layers: InspectedLayer[],
  group: Bounds | null,
  degrees: number,
): PickedLayerEdit[][] {
  const turn: PickedLayerEdit[] = layers.map(({ selector, info }) => ({
    selector,
    geometry: { kind: 'rotate', value: (info.geometry.rotation ?? 0) + degrees },
  }))
  if (!group) return [turn]
  const cx = group.x + group.width / 2
  const cy = group.y + group.height / 2
  const place: PickedLayerEdit[] = layers.map(({ selector, info }) => {
    const { rect } = info
    const { width, height } = info.box ?? rect
    const centre = rotateVector({ x: rect.x + rect.width / 2 - cx, y: rect.y + rect.height / 2 - cy }, degrees)
    const bounds = rotatedBounds(
      { x: cx + centre.x - width / 2, y: cy + centre.y - height / 2, width, height },
      (info.geometry.rotation ?? 0) + degrees,
    )
    return { selector, geometry: { kind: 'move', x: bounds.x, y: bounds.y } }
  })
  return [turn, place]
}
