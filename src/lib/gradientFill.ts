import {
  getStops,
  gradientCenter,
  gradientHandles,
  moveGradientHandle,
  parseColor,
  parseGradient,
  serializeGradient,
  splitTopLevel,
  type GradientHandle,
} from '@orshot/colorshot'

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

/** Canvas handles edit the authored gradient in place, including token references in its stops. */
export function canvasGradient(
  computed: string,
  inline: string | undefined,
  index: number,
  width: number,
  height: number,
) {
  const computedLayers = splitTopLevel(computed, ',')
  if (inline && splitTopLevel(inline, ',').length !== computedLayers.length) return null
  const layers = gradientLayers(computed, inline).values
  const value = layers[index]
  const source = value && parseGradient(value)
  if (!source || source.prefix || source.extra || source.type === 'conic' || !(width > 0 && height > 0)) return null
  if (source.type === 'radial' && !gradientCenter(source)) return null

  /* CSS corner directions depend on the box's aspect ratio. Use that angle
     for the handle geometry and keep the authored direction when only a stop moves. */
  const sides = source.sides?.trim().split(/\s+/)
  const corner = sides?.length === 2
  const angle = corner
    ? (Math.atan2(sides.includes('right') ? height : -height, sides.includes('top') ? width : -width) * 180) / Math.PI
    : 0
  const projected = corner
    ? serializeGradient({ ...source, angle: { deg: angle, unit: 'deg' }, sides: null, preludeRaw: null })
    : value
  const geometry = gradientHandles(projected, width, height)
  if (!geometry) return null
  const plainStops = source.items.every(
    (item) => item.kind === 'stop' && item.positions.length <= 1 && item.positions.every((pos) => pos.unit === '%'),
  )
  const resolved = parseGradient(computedLayers[index] ?? '')
  const colors = resolved ? getStops(resolved).map((stop) => stop.color) : []
  return {
    line: geometry.line,
    handles: geometry.handles.flatMap((handle) => {
      if (handle.kind !== 'stop') return [handle]
      return plainStops ? [{ ...handle, color: colors[Number(handle.id.split(':')[1])] ?? handle.color }] : []
    }),
    move(handle: GradientHandle, x: number, y: number, snap: boolean): string | null {
      const edited = moveGradientHandle(projected, handle.id, x, y, width, height, { snap })
      if (edited === projected) return null
      const parsed = corner && handle.kind === 'stop' ? parseGradient(edited) : null
      const next = parsed ? serializeGradient({ ...source, items: parsed.items }) : edited
      return withGradientLayer(layers, index, next)
    },
  }
}
