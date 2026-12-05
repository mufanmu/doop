import { frameWorldPoint, normalizeRotation, rotatedBounds, rotateVector } from '../../shared/frameRotation'
import type { Frame } from '../../shared/types'
import { MIN_FRAME_SIZE, type FrameRect } from './frameResize'
import { boundsOf } from './rulers'

export type ArtboardGeometry = FrameRect & { rotation: number }
export const GEOMETRY_KEYS = ['x', 'y', 'width', 'height', 'rotation'] as const

export function artboardGeometry({ x, y, width, height, rotation }: Frame): ArtboardGeometry {
  return { x, y, width, height, rotation: rotation ?? 0 }
}

export function sameArtboardGeometry(a: ArtboardGeometry, b: ArtboardGeometry): boolean {
  return GEOMETRY_KEYS.every((key) => a[key] === b[key])
}

export function artboardGroupBounds(frames: Frame[]): FrameRect | null {
  return boundsOf(frames.map((frame) => rotatedBounds(frame, frame.rotation ?? 0)))
}

const hundredth = (value: number) => Math.round(value * 100) / 100

/** A group resize maps the artboards' origins and dimensions independently.
 *  The documents inside the artboards retain their own layout and scale. */
export function resizeArtboardInGroup(
  frame: ArtboardGeometry,
  group: FrameRect,
  next: FrameRect,
  precise: boolean,
): ArtboardGeometry {
  const sx = next.width / group.width
  const sy = next.height / group.height
  const left = frameWorldPoint({ x: 0, y: 0 }, frame)
  if (!precise) {
    const x = Math.round(next.x + (left.x - group.x) * sx)
    const y = Math.round(next.y + (left.y - group.y) * sy)
    // Round both edges so adjacent artboards sharing an edge still share it.
    const right = Math.round(next.x + (left.x + frame.width - group.x) * sx)
    const bottom = Math.round(next.y + (left.y + frame.height - group.y) * sy)
    const sameX = sx === 1 && next.x === group.x
    const sameY = sy === 1 && next.y === group.y
    return {
      x: sameX ? frame.x : x,
      y: sameY ? frame.y : y,
      width: sameX ? frame.width : Math.max(MIN_FRAME_SIZE, right - x),
      height: sameY ? frame.height : Math.max(MIN_FRAME_SIZE, bottom - y),
      rotation: frame.rotation,
    }
  }
  const width = sx === 1 ? frame.width : Math.max(MIN_FRAME_SIZE, hundredth(frame.width * sx))
  const height = sy === 1 ? frame.height : Math.max(MIN_FRAME_SIZE, hundredth(frame.height * sy))
  // Doop positions a turned artboard by the unturned box around its centre.
  const turn = rotateVector({ x: width / 2, y: height / 2 }, frame.rotation)
  const x = next.x + (left.x - group.x) * sx + turn.x - width / 2
  const y = next.y + (left.y - group.y) * sy + turn.y - height / 2
  return { x: hundredth(x), y: hundredth(y), width, height, rotation: frame.rotation }
}

export function rotateArtboardInGroup(frame: ArtboardGeometry, group: FrameRect, degrees: number): ArtboardGeometry {
  const x = group.x + group.width / 2
  const y = group.y + group.height / 2
  const center = rotateVector({ x: frame.x + frame.width / 2 - x, y: frame.y + frame.height / 2 - y }, degrees)
  return {
    ...frame,
    x: hundredth(x + center.x - frame.width / 2),
    y: hundredth(y + center.y - frame.height / 2),
    rotation: normalizeRotation(frame.rotation + degrees) ?? 0,
  }
}
