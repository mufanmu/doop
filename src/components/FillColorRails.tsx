import { useCallback, useEffect, useRef } from 'react'
import { convert, formatColor, hsvToRgb, parseColor, rgbToHsv, toGamut, toSrgb, type Color } from '@orshot/colorshot'
import { usePicker, usePickerStore, type Labels } from '@orshot/colorshot/react'
import { Input } from './ui/input'

const hueStops = ['#ff0000', '#ffff00', '#00ff00', '#00ffff', '#0000ff', '#ff00ff']
const redHue = convert(parseColor(hueStops[0]!)!.color, 'oklch').coords[2]
// The lower red end stops just short of a full turn so it keeps its own thumb position during a drag.
const lastHue = -359.999
const turnFromRed = (hue: number) => (hue - redHue + 360) % 360
const huePaint = `linear-gradient(to bottom, ${hueStops
  .map((css) => `${css} ${(turnFromRed(convert(parseColor(css)!.color, 'oklch').coords[2]) / 360) * 100}%`)
  .join(', ')}, ${hueStops[0]} 100%)`
const railKeys = new Set(['ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowLeft', 'Home', 'End'])

/** The browser owns pointer capture and the final change event of a range gesture. */
function ColorRail({
  kind,
  value,
  min,
  max,
  step,
  label,
  valueText,
  paint,
  mapP3OnCommit = false,
  onMove,
}: {
  kind: 'alpha' | 'hue'
  value: number
  min: number
  max: number
  step: number
  label: string
  valueText: string
  paint: string
  mapP3OnCommit?: boolean
  onMove: (value: number) => void
}) {
  const store = usePickerStore()
  const input = useRef<HTMLInputElement>(null)
  const commit = useCallback(() => {
    // Map the final hue, keeping its original chroma as the basis throughout the drag.
    if (mapP3OnCommit) store.setColor(toGamut(store.getState().color, 'display-p3'))
    store.commit()
  }, [store, mapP3OnCommit])
  useEffect(() => {
    const node = input.current
    node?.addEventListener('change', commit)
    return () => node?.removeEventListener('change', commit)
  }, [commit])

  return (
    <Input
      ref={input}
      type="range"
      variant="bare"
      inputSize="auto"
      data-fill-rail={kind}
      aria-label={label}
      aria-orientation="vertical"
      aria-valuetext={valueText}
      min={min}
      max={max}
      step="any"
      value={value}
      style={{ background: paint }}
      onChange={(event) => onMove(event.currentTarget.valueAsNumber)}
      onKeyDown={(event) => {
        if (!railKeys.has(event.key)) return
        const inc = event.shiftKey ? 10 * step : step
        const values: Record<string, number> = {
          ArrowUp: value + inc,
          ArrowRight: value + inc,
          ArrowDown: value - inc,
          ArrowLeft: value - inc,
          Home: min,
          End: max,
        }
        const next = values[event.key]
        if (next === undefined) return
        event.preventDefault()
        event.stopPropagation()
        onMove(Math.min(max, Math.max(min, next)))
      }}
      onKeyUp={(event) => {
        if (railKeys.has(event.key)) commit()
      }}
    />
  )
}

export function FillColorRails({ labels, p3 }: { labels: Labels; p3: boolean }) {
  const store = usePickerStore()
  const color = usePicker((state) => state.color)
  const hsvHue = usePicker((state) => state.hsva.h)
  const perceptualHue = convert(color, 'oklch').coords[2]
  const hue = Number.isFinite(perceptualHue)
    ? perceptualHue
    : convert({ space: 'srgb', coords: hsvToRgb(hsvHue, 1, 1), alpha: 1 }, 'oklch').coords[2]
  const format = p3 ? 'display-p3' : 'rgb'
  const opaque = formatColor({ ...color, alpha: 1 }, format)
  const clear = formatColor({ ...color, alpha: 0 }, format)

  return (
    <>
      <ColorRail
        kind="alpha"
        value={color.alpha}
        min={0}
        max={1}
        step={0.01}
        label={labels.alpha}
        valueText={`${Number((color.alpha * 100).toFixed(3))}%`}
        paint={`linear-gradient(to bottom, ${opaque}, ${clear}), var(--cs-checker)`}
        onMove={(next) => store.setHsva({ a: Math.round(next * 1000) / 1000 })}
      />
      <ColorRail
        kind="hue"
        value={Math.max(lastHue, -turnFromRed(hue))}
        min={lastHue}
        max={0}
        step={1}
        label={labels.hue}
        valueText={labels.degrees.replace('{value}', String(Math.round(hue)))}
        paint={huePaint}
        mapP3OnCommit={p3}
        onMove={(next) => {
          const current = store.getState().color
          const [lightness, chroma, currentHue] = convert(current, 'oklch').coords
          const newHue = (redHue - next) % 360
          const edited: Color = { space: 'oklch', coords: [lightness, chroma, newHue], alpha: current.alpha }
          if (!Number.isFinite(currentHue)) {
            // A neutral keeps its paint while the HSV map remembers the chosen hue.
            const reference = { ...edited, coords: [0.65, 0.2, newHue] } satisfies Color
            const [h] = rgbToHsv(toSrgb(reference))
            store.setHsva({ h })
          }
          store.setColor(edited)
        }}
      />
    </>
  )
}
