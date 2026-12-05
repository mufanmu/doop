export const SHADOW_MARGIN = 512

type Rect = { x: number; y: number; width: number; height: number }

export interface ArtboardShadow {
  box: Rect
  clip: Rect
  opacity: number
  radius: string
  shadow: string
  scaleX: number
  scaleY: number
  rotation: number
}
