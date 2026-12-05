export const SHADOW_MARGIN = 512

type Rect = { x: number; y: number; width: number; height: number }

interface ShadowBounds {
  box: Rect
  clip: Rect
  opacity: number
}

interface ArtboardBoxShadow extends ShadowBounds {
  kind: 'box'
  radius: string
  shadow: string
  scaleX: number
  scaleY: number
  rotation: number
}

export interface ArtboardTextShadow extends ShadowBounds {
  kind: 'text'
  image: string
}

export type ArtboardShadow = ArtboardBoxShadow | ArtboardTextShadow

export interface ArtboardPaint {
  shadows: ArtboardShadow[]
  clipsCorners: { html: boolean; body: boolean }
}
