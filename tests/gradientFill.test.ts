import { describe, expect, it } from 'vitest'
import { editableGradient, gradientLayers, withGradientLayer } from '../src/lib/gradientFill'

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
})
