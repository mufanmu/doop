export const LAYERS_MIN = 220
const LAYERS_MAX = 480
const LAYERS_SHARE = 0.35

/** The Layers column leaves room for fixed chrome and, when docked, the stage. */
export function fitLayersWidth(
  saved: number,
  viewport: number,
  reserved: number,
  limits?: { min: number; max: number },
): { width: number; max: number } {
  const min = limits?.min ?? LAYERS_MIN
  const ceiling = limits?.max ?? Math.min(LAYERS_MAX, Math.floor(viewport * LAYERS_SHARE))
  const max = Math.max(min, Math.min(ceiling, viewport - reserved))
  return { width: Math.max(min, Math.min(max, saved)), max }
}
