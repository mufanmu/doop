import { convert, formatColor, parseColor } from '@orshot/colorshot'
import { describe, expect, it } from 'vitest'
import { fitOklchHue } from '../src/lib/fitOklchHue'

describe('fitOklchHue', () => {
  it('keeps lightness, chroma and alpha when the rotated hue fits', () => {
    const paint = convert(parseColor('rgb(32 62 56 / 90%)')!.color, 'oklch')
    const [lightness, chroma] = paint.coords
    const rotated = fitOklchHue(paint, 81.23288, 'srgb')
    expect(rotated.coords).toEqual([lightness, chroma, 81.23288])
    expect(rotated.alpha).toBe(0.9)
  })

  it('fits the yellow midpoint by changing lightness and chroma together', () => {
    const rotated = fitOklchHue(parseColor('#fde047')!.color, 209.23288, 'srgb')
    expect(formatColor(rotated, 'hex')).toBe('#59e9ff')
  })

  it('also fits out-of-gamut rotations from a held-out sRGB swatch', () => {
    const rotated = fitOklchHue(parseColor('rgb(166 75 199 / 41.5%)')!.color, 81.23288, 'srgb')
    expect(formatColor({ ...rotated, alpha: 1 }, 'hex')).toBe('#a47600')
    expect(rotated.alpha).toBe(0.415)
  })

  it('uses the Display P3 boundary and retains the source alpha', () => {
    const color = parseColor('color(display-p3 0.93 0.21 0.13 / 37.5%)')!.color
    const rotated = convert(fitOklchHue(color, 261.23288, 'display-p3'), 'display-p3')
    const [r, g, b] = rotated.coords
    expect(Math.abs(r - 0.255)).toBeLessThan(0.001)
    expect(Math.abs(g - 0.467)).toBeLessThan(0.001)
    expect(b).toBeCloseTo(1, 5)
    expect(rotated.alpha).toBe(0.375)
  })
})
