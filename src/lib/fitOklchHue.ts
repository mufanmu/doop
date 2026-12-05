import { convert, type Color } from '@orshot/colorshot'

type Gamut = 'srgb' | 'display-p3'

const clampLightness = (value: number) => Math.min(1, Math.max(0, value))
const RGB_TOLERANCE = 1e-7

/** Rotate OKLCH hue and fit the result within the selected RGB gamut. */
export function fitOklchHue(color: Color, hue: number, gamut: Gamut): Color {
  const {
    coords: [lightness, chroma],
    alpha,
  } = convert(color, 'oklch')
  const at = (l: number, c: number): Color => ({ space: 'oklch', coords: [l, c, hue], alpha })
  const fits = (candidate: Color) =>
    convert(candidate, gamut).coords.every((channel) => channel >= -RGB_TOLERANCE && channel <= 1 + RGB_TOLERANCE)
  const rotated = at(lightness, chroma)
  if (fits(rotated)) return rotated

  // At fixed hue, OKLab distance is Euclidean distance in the L/C plane.
  // Along each lightness slice, move chroma only as far as the gamut boundary.
  function nearestAt(l: number) {
    let c = chroma
    if (!fits(at(l, c))) {
      let inside = 0
      let outside = c
      for (let i = 0; i < 20; i++) {
        const middle = (inside + outside) / 2
        if (fits(at(l, middle))) inside = middle
        else outside = middle
      }
      c = inside
    }
    return { l, c, distanceSquared: (l - lightness) ** 2 + (c - chroma) ** 2 }
  }

  // The neutral at the same lightness bounds the search. Sample the interval
  // before refining so a minimum near a gamut cusp is included.
  const neutralDistance = Math.hypot(chroma, lightness - clampLightness(lightness))
  const min = clampLightness(lightness - neutralDistance)
  const max = clampLightness(lightness + neutralDistance)
  const step = (max - min) / 8
  let best = nearestAt(clampLightness(lightness))
  for (let i = 0; i <= 8; i++) {
    const candidate = nearestAt(min + i * step)
    if (candidate.distanceSquared < best.distanceSquared) best = candidate
  }

  let lo = Math.max(min, best.l - step)
  let hi = Math.min(max, best.l + step)
  for (let i = 0; i < 20; i++) {
    const third = (hi - lo) / 3
    const left = nearestAt(lo + third)
    const right = nearestAt(hi - third)
    if (left.distanceSquared < right.distanceSquared) {
      if (left.distanceSquared < best.distanceSquared) best = left
      hi = right.l
    } else {
      if (right.distanceSquared < best.distanceSquared) best = right
      lo = left.l
    }
  }
  return at(best.l, best.c)
}
