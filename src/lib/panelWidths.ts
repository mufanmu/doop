export const LAYERS_MIN = 220
const LAYERS_MAX = 480
const LAYERS_SHARE = 0.35

/** The Layers column leaves room for fixed chrome and, when docked, the stage. */
export function fitLayersWidth(saved: number, viewport: number, reserved: number): { width: number; max: number } {
  const max = Math.max(LAYERS_MIN, Math.min(LAYERS_MAX, Math.floor(viewport * LAYERS_SHARE), viewport - reserved))
  return { width: Math.max(LAYERS_MIN, Math.min(max, saved)), max }
}
