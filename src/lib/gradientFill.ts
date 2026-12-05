import { getStops, parseColor, parseGradient, splitTopLevel } from '@orshot/colorshot'

export function editableGradient(value: string) {
  if (splitTopLevel(value, ',').length !== 1) return null
  const gradient = parseGradient(value)
  return gradient && (gradient.type === 'linear' || gradient.type === 'radial') ? gradient.type : null
}

export function gradientLayers(computed: string, inline?: string) {
  const layers = !computed || computed === 'none' ? [] : splitTopLevel(computed, ',')
  const authored = inline ? splitTopLevel(inline, ',') : []
  /* A custom property can expand into multiple layers. Use the computed list
     when the authored layers no longer map one to one. */
  const values = authored.length === layers.length ? authored : layers
  const editable = layers.flatMap((computedValue, index) => {
    const type = editableGradient(computedValue)
    if (!type) return []
    const original = values[index] ?? computedValue
    const parsed = parseGradient(original)
    const value = parsed && getStops(parsed).every((stop) => parseColor(stop.color)) ? original : computedValue
    return [{ index, type, value }]
  })
  return { values, editable }
}

export function withGradientLayer(layers: string[], index: number, gradient: string): string {
  const values = [...layers]
  values[index] = gradient
  return values.join(', ')
}
