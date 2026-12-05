import { describe, expect, it } from 'vitest'
import { canvasGradient, editableGradient, gradientLayers, withGradientLayer } from '../src/lib/gradientFill'

describe('gradient fills', () => {
  it('changes one layer and keeps inline URLs, tokens, and other gradient layers in their original order', () => {
    const linear = 'linear-gradient(to right, red, rgb(20, 40, 60))'
    const radial = 'radial-gradient(circle at 20% 30%, red, blue)'
    const authored = `url("./assets/image,name.png"), ${linear}, var(--texture), ${radial}`
    const computed = `url("https://example.test/assets/image,name.png"), ${linear}, none, ${radial}`
    const { editable, values } = gradientLayers(computed, authored)
    expect(editable.map(({ index, type }) => [index, type])).toEqual([
      [1, 'linear'],
      [3, 'radial'],
    ])
    const edited = 'linear-gradient(20deg, white, black)'
    expect(withGradientLayer(values, 1, edited)).toBe(authored.replace(linear, edited))
  })

  it('reads a gradient token that expands into several layers and can add a gradient beneath an image', () => {
    const image = 'url("image.png")'
    const gradient = 'linear-gradient(20deg, white, black)'
    expect(gradientLayers(`${gradient}, ${image}`, 'var(--composite)').values).toEqual([gradient, image])
    expect(withGradientLayer(gradientLayers(image).values, 1, gradient)).toBe(`${image}, ${gradient}`)
    expect(withGradientLayer(gradientLayers('none').values, 0, gradient)).toBe(gradient)
    expect(editableGradient('conic-gradient(red, blue)')).toBeNull()
    expect(editableGradient(`${gradient}, ${gradient}`)).toBeNull()
  })

  it('moves one stop on a non-square corner gradient without detaching a color token or touching adjacent fills', () => {
    const inline = 'linear-gradient(to top right, var(--ink) 0%, red 50%, blue 100%), url("./image.png")'
    const computed = inline
      .replace('var(--ink)', 'rgb(1, 2, 3)')
      .replace('./image.png', 'https://example.test/image.png')
    const gradient = canvasGradient(computed, inline, 0, 250, 100)!
    const start = gradient.line!
    expect(Math.abs((start.x2 - start.x1) / (start.y2 - start.y1))).toBeCloseTo(100 / 250)
    expect(gradient.handles.find((handle) => handle.id === 'stop:0')?.color).toBe('rgb(1, 2, 3)')
    const stop = gradient.handles.find((handle) => handle.id === 'stop:1')!
    expect(gradient.move(stop, 0.25 * start.x1 + 0.75 * start.x2, 0.25 * start.y1 + 0.75 * start.y2, false)).toBe(
      inline.replace('50%', '75%'),
    )
  })

  it('keeps the shape, radius, and other backgrounds when moving a radial center', () => {
    const fill = 'radial-gradient(circle closest-side at 30% 40%, red, blue), linear-gradient(white, white)'
    const gradient = canvasGradient(fill, fill, 0, 200, 100)!
    const [center] = gradient.handles
    expect(center).toMatchObject({ x: 60, y: 40 })
    expect(gradient.move(center!, 92, 42, true)).toBe(fill.replace('30% 40%', '45% 40%'))
  })
})
