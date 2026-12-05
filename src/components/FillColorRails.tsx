import { useCallback, useEffect, useRef, useState } from 'react'
import { convert, formatColor, hsvToRgb, parseColor, rgbToHsv, toSrgb, type Color } from '@orshot/colorshot'
import { usePicker, usePickerStore, type Labels } from '@orshot/colorshot/react'
import { fitOklchHue } from '../lib/fitOklchHue'
import { Input } from './ui/input'

const hueStops = ['#ff0000', '#ffff00', '#00ff00', '#00ffff', '#0000ff', '#ff00ff']
const redHue = convert(parseColor(hueStops[0]!)!.color, 'oklch').coords[2]
// The lower red end stops just short of a full turn so it keeps its own thumb position during a drag.
const lastHue = -359.999
const turnFromRed = (hue: number) => (hue - redHue + 360) % 360
const huePaint = `linear-gradient(to bottom, ${hueStops
  .map((css) => `${css} ${(turnFromRed(convert(parseColor(css)!.color, 'oklch').coords[2]) / 360) * 100}%`)
  .join(', ')}, ${hueStops[0]} 100%)`
const railKeys = new Set(['ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowLeft', 'PageUp', 'PageDown', 'Home', 'End'])

function snapRail(value: number, min: number, max: number, step: number) {
  const snapped = min + Math.round((value - min) / step) * step
  return Math.min(max, Math.max(min, Number(snapped.toFixed(12))))
}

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
  onMove,
  onCommit,
}: {
  kind: 'alpha' | 'hue'
  value: number
  min: number
  max: number
  step: number
  label: string
  valueText: string
  paint: string
  onMove: (value: number) => void
  onCommit?: () => void
}) {
  const store = usePickerStore()
  const input = useRef<HTMLInputElement>(null)
  const stepping = useRef(false)
  const commit = useCallback(() => {
    onCommit?.()
    store.commit()
  }, [onCommit, store])
  useEffect(() => {
    const node = input.current
    node?.addEventListener('change', commit)
    return () => node?.removeEventListener('change', commit)
  }, [commit])

  const finishKey = () => {
    if (!stepping.current) return
    stepping.current = false
    commit()
  }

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
      onChange={(event) => onMove(snapRail(event.currentTarget.valueAsNumber, min, max, step))}
      onKeyDown={(event) => {
        if (!railKeys.has(event.key)) return
        const amount = event.shiftKey ? 10 * step : step
        const positions: Record<string, number> = {
          ArrowUp: value + amount,
          ArrowRight: value + amount,
          ArrowDown: value - amount,
          ArrowLeft: value - amount,
          PageUp: value + 10 * step,
          PageDown: value - 10 * step,
          Home: min,
          End: max,
        }
        const position = positions[event.key]
        if (position === undefined) return
        // Step from the authored value before snapping. Decimal alpha stays
        // intact until the user actually edits the slider.
        stepping.current = true
        event.preventDefault()
        event.stopPropagation()
        onMove(snapRail(position, min, max, step))
      }}
      onKeyUp={(event) => {
        if (railKeys.has(event.key)) finishKey()
      }}
      onBlur={finishKey}
    />
  )
}

export function FillColorRails({ labels, p3 }: { labels: Labels; p3: boolean }) {
  const store = usePickerStore()
  const hueSource = useRef<Color | null>(null)
  const [hueRailValue, setHueRailValue] = useState<number | null>(null)
  const finishHue = useCallback(() => {
    hueSource.current = null
    setHueRailValue(null)
  }, [])
  const color = usePicker((state) => state.color)
  const hsvHue = usePicker((state) => state.hsva.h)
  const perceptualHue = convert(color, 'oklch').coords[2]
  const hue = Number.isFinite(perceptualHue)
    ? perceptualHue
    : convert({ space: 'srgb', coords: hsvToRgb(hsvHue, 1, 1), alpha: 1 }, 'oklch').coords[2]
  const gamut = p3 ? 'display-p3' : 'srgb'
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
        onMove={(next) => store.setHsva({ a: next })}
      />
      <ColorRail
        kind="hue"
        value={hueRailValue ?? Math.max(lastHue, -turnFromRed(hue))}
        min={lastHue}
        max={0}
        step={1}
        label={labels.hue}
        valueText={labels.degrees.replace('{value}', String(Math.round(hue)))}
        paint={huePaint}
        onCommit={finishHue}
        onMove={(next) => {
          // Keep the original L/C through the drag so crossing the gamut edge
          // does not lower the chroma used by subsequent pointer positions.
          const source = (hueSource.current ??= store.getState().color)
          setHueRailValue(next)
          const currentHue = convert(source, 'oklch').coords[2]
          const newHue = (redHue - next) % 360
          if (!Number.isFinite(currentHue)) {
            // A neutral keeps its paint while the HSV map remembers the chosen hue.
            const reference = { space: 'oklch', coords: [0.65, 0.2, newHue], alpha: 1 } satisfies Color
            const [h] = rgbToHsv(toSrgb(reference))
            store.setHsva({ h })
          }
          store.setColor(fitOklchHue(source, newHue, gamut))
        }}
      />
    </>
  )
}
