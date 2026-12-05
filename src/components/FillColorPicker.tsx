import { useMemo, useRef, useState } from 'react'
import {
  convert,
  formatColor,
  parseColor,
  toHexDigits,
  type Color,
  type ColorFormat,
  type ColorSpace,
} from '@orshot/colorshot'
import { defaultLabels, Picker, usePicker, usePickerStore, type Labels } from '@orshot/colorshot/react'
import '@orshot/colorshot/styles.css'
import { PERSONAL_MOBILE_QUERY, useIsMobile } from '../hooks/use-mobile'
import { parseDisplayP3 } from '../lib/cssValues'
import { translateIn, useLocale, useT } from '../lib/i18n'
import { useTheme } from '../lib/theme'
import { Button } from './ui/button'
import { XIcon } from './ui/icons'
import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from './ui/popover'
import { NumberField, SelectField, TextField } from './ui/property-field'
import { Segmented, SegmentedItem } from './ui/segmented'
import './FillColorPicker.css'

type Gamut = 'srgb' | 'display-p3'
type Channel = {
  symbol: string
  label: keyof Labels
  digits: number
  unit?: string
  scale?: number
  min?: number
  max?: number
}
type ChannelModel = { name: string; space: ColorSpace; channels: readonly [Channel, Channel, Channel] }

const lightness = { symbol: 'L', label: 'lightness', digits: 1, unit: '%', max: 100 } as const
const hue = { symbol: 'H', label: 'hue', digits: 1, unit: '°', max: 360 } as const
const rgbChannels = [
  { symbol: 'R', label: 'red' },
  { symbol: 'G', label: 'green' },
  { symbol: 'B', label: 'blue' },
] as const

const OKLCH: ChannelModel = {
  name: 'OKLCH',
  space: 'oklch',
  channels: [{ ...lightness, scale: 100 }, { symbol: 'C', label: 'chroma', digits: 3 }, hue],
}
const HSL: ChannelModel = {
  name: 'HSL',
  space: 'hsl',
  channels: [hue, { symbol: 'S', label: 'saturation', digits: 1, unit: '%', max: 100 }, lightness],
}
const OKLAB: ChannelModel = {
  name: 'OKLab',
  space: 'oklab',
  channels: [
    { ...lightness, scale: 100 },
    { symbol: 'A', label: 'greenRed', digits: 3, min: -Infinity },
    { symbol: 'B', label: 'blueYellow', digits: 3, min: -Infinity },
  ],
}
function rgbModel(space: Gamut): ChannelModel {
  const p3 = space === 'display-p3'
  const max = p3 ? 1 : 255
  const channel = (index: 0 | 1 | 2): Channel => ({ ...rgbChannels[index], digits: p3 ? 3 : 0, scale: max, max })
  return { name: p3 ? 'P3' : 'RGB', space, channels: [channel(0), channel(1), channel(2)] }
}

const MODELS = { srgb: [OKLCH, HSL, rgbModel('srgb')], 'display-p3': [OKLCH, OKLAB, rgbModel('display-p3')] }
const FORMATS = {
  srgb: [
    { value: 'hex', label: 'HEX' },
    { value: 'rgb', label: 'RGB' },
    { value: 'hsl', label: 'HSL' },
    { value: 'oklch', label: 'OKLCH' },
  ],
  'display-p3': [
    { value: 'display-p3', label: 'P3' },
    { value: 'oklch', label: 'OKLCH' },
    { value: 'oklab', label: 'OKLab' },
  ],
} satisfies Record<Gamut, { value: ColorFormat; label: string }[]>
const WHITE: Color = { space: 'srgb', coords: [1, 1, 1], alpha: 1 }

// Conversions and gamut mapping stay in Colorshot. Fields round only the displayed channel.
function rounded(channel: number, digits: number) {
  return Number.isFinite(channel) ? Number(channel.toFixed(digits)) : 0
}

function Channels({ model, labels }: { model: ChannelModel; labels: Labels }) {
  const store = usePickerStore()
  const color = convert(
    usePicker((state) => state.color),
    model.space,
  )

  return (
    <fieldset className="m-0 min-w-0 border-0 p-0">
      <legend className="mb-1 text-label/4 font-medium text-ink-soft">{model.name}</legend>
      <div className="grid grid-cols-3 gap-1.5">
        {model.channels.map(({ symbol, label, digits, unit, scale = 1, min, max }, index) => (
          <NumberField
            key={label}
            label={`${model.name} ${labels[label]}`}
            value={rounded(color.coords[index]! * scale, digits)}
            prefix={symbol}
            unit={unit ?? ''}
            step={10 ** -digits}
            min={min}
            max={max}
            scrub={false}
            selectOnFocus
            onCommit={(next) => {
              const current = convert(store.getState().color, model.space)
              const coords: Color['coords'] = [...current.coords]
              coords[index] = next / scale
              store.setColor({ ...current, coords })
              store.commit()
            }}
          />
        ))}
      </div>
    </fieldset>
  )
}

function OpacityField({ label }: { label: string }) {
  const store = usePickerStore()
  const alpha = usePicker((state) => state.color.alpha)
  return (
    <NumberField
      label={label}
      unit="%"
      value={rounded(alpha * 100, 3)}
      step={0.1}
      max={100}
      scrub={false}
      selectOnFocus
      onCommit={(next) => {
        store.setHsva({ a: next / 100 })
        store.commit()
      }}
    />
  )
}

function formattedValue(color: Color, format: ColorFormat) {
  const opacity = `${rounded(color.alpha * 100, 3)}%`
  if (format === 'hex') return `${toHexDigits(color)} / ${opacity}`
  if (format === 'display-p3') {
    const channels = convert(color, format).coords.map((channel) => channel.toFixed(3))
    return `${channels.join(' ')} / ${opacity}`
  }
  return formatColor(color, format)
}

function parseField(text: string, format: ColorFormat) {
  const value = text.trim()
  const hex = /^#?([\da-f]{3,8})(?:\s*\/\s*(.+))?$/i.exec(value)
  if (hex) {
    const color = parseColor(`#${hex[1]}`)?.color
    if (!color) return null
    if (!hex[2]) return { color, hasAlpha: hex[1]!.length === 4 || hex[1]!.length === 8 }
    const channels = convert(color, 'srgb').coords.map((channel) => channel * 255)
    const parsed = parseColor(`rgb(${channels.join(' ')} / ${hex[2]})`)
    return parsed && { color: parsed.color, hasAlpha: true }
  }
  const css = format === 'display-p3' && /^[+\d.\s-]+(?:\/.*)?$/.test(value) ? `color(display-p3 ${value})` : value
  const parsed = parseColor(css)
  if (!parsed || !parsed.color.coords.every(Number.isFinite)) return null
  const hasAlpha = css.includes('/') || /^(?:rgba?|hsla?)\([^,]+,[^,]+,[^,]+,/i.test(css)
  return { color: parsed.color, hasAlpha: hasAlpha || parsed.color.alpha < 1 }
}

function SerializedColor({ space, labels }: { space: Gamut; labels: Labels }) {
  const store = usePickerStore()
  const color = usePicker((state) => state.color)
  const [format, setFormat] = useState<ColorFormat>(space === 'srgb' ? 'hex' : space)
  const options = FORMATS[space]
  const formatName = options.find((option) => option.value === format)?.label

  return (
    <div data-fill-color-value className="order-last flex min-w-0 gap-1.5">
      <SelectField
        label={labels.format}
        value={format}
        options={options}
        className="w-16 flex-none"
        onChange={setFormat}
      />
      <TextField
        key={format}
        label={format === 'hex' ? labels.hexColor : `${formatName} ${labels.format}`}
        value={formattedValue(color, format)}
        onCommit={(text) => {
          const parsed = parseField(text, format)
          if (!parsed) return false
          const current = store.getState().color
          // Changing only the opacity suffix of the compact P3 value keeps its hidden precision.
          const alphaOnly =
            format === 'display-p3' &&
            parsed.color.space === format &&
            convert(current, format).coords.every(
              (channel, index) => rounded(channel, 3) === parsed.color.coords[index],
            )
          const next = alphaOnly ? { ...current, alpha: parsed.color.alpha } : parsed.color
          store.setColor(next, { keepAlpha: !parsed.hasAlpha })
          store.commit()
        }}
      />
    </div>
  )
}

export function FillColorPicker({
  label,
  value,
  alpha,
  readPaint,
  onCommit,
}: {
  label: string
  value: string
  alpha: number
  readPaint: () => Promise<{ value: string; alpha: number } | null>
  onCommit: (color: string, alpha: number) => void
}) {
  const t = useT()
  const { locale } = useLocale()
  const { resolved } = useTheme()
  const compact = useIsMobile(PERSONAL_MOBILE_QUERY)
  const [space, setSpace] = useState<Gamut>('srgb')
  const [open, setOpen] = useState(false)
  const [opening, setOpening] = useState(false)
  const [initialPaint, setInitialPaint] = useState<{
    value: string
    alpha: number
    previousValue: string
    previousAlpha: number
  } | null>(null)
  const request = useRef(0)
  const button = useRef<HTMLButtonElement>(null)
  const seed = initialPaint?.previousValue === value && initialPaint.previousAlpha === alpha ? initialPaint : null
  if (initialPaint && !seed) setInitialPaint(null)
  const p3 = space === 'display-p3'
  const pickerLabel = t('inspector.pickLabel', { label: label.toLowerCase() })
  const source = seed?.value ?? value
  const stored = parseColor(source)?.color ?? WHITE
  const paint = { ...stored, alpha: seed?.alpha ?? alpha }
  const output = p3 ? 'display-p3' : 'rgb'
  const nativeFormat = p3 ? 'display-p3' : 'hex'
  const pickerValue = formatColor(paint, output)
  const labels = useMemo(
    () =>
      Object.fromEntries(
        (Object.keys(defaultLabels) as (keyof Labels)[]).map((key) => [key, translateIn(locale, `gradient.${key}`)]),
      ) as Labels,
    [locale],
  )

  function cancelOpen() {
    request.current += 1
    setOpening(false)
  }

  async function changeOpen(next: boolean) {
    if (!next) {
      cancelOpen()
      setOpen(false)
      return
    }
    // A just-undone document may still be on its way to the frame. Seed from
    // its actual paint before mounting the editable controls.
    const ticket = ++request.current
    setOpening(true)
    try {
      const paint = await readPaint()
      if (request.current !== ticket || !button.current) return
      setOpening(false)
      if (!paint) return
      setInitialPaint({ ...paint, previousValue: value, previousAlpha: alpha })
      setSpace(parseDisplayP3(paint.value) ? 'display-p3' : 'srgb')
      setOpen(true)
    } catch (error) {
      if (request.current === ticket) setOpening(false)
      console.error(error)
    }
  }

  return (
    <Popover open={open} onOpenChange={(next) => void changeOpen(next)}>
      <PopoverTrigger asChild>
        <Button
          ref={button}
          type="button"
          variant="bare"
          size="inline"
          className="relative size-4 rounded-tag shadow-ring before:absolute before:-inset-1"
          aria-label={pickerLabel}
          aria-busy={opening || undefined}
          title={pickerLabel}
          style={{ backgroundColor: value || 'transparent' }}
          onBlur={() => {
            if (!open) cancelOpen()
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && !open) cancelOpen()
          }}
        />
      </PopoverTrigger>
      <PopoverContent
        align={compact ? 'end' : 'start'}
        side={compact ? 'top' : 'left'}
        sideOffset={compact ? 8 : 16}
        alignOffset={compact ? 0 : -4}
        aria-label={pickerLabel}
        className="grid w-[min(530px,calc(100vw-24px))] gap-2 p-3"
        onOpenAutoFocus={(event) => {
          const input =
            event.currentTarget instanceof HTMLElement &&
            event.currentTarget.querySelector<HTMLInputElement>('[data-fill-color-value] input')
          if (!input) return
          event.preventDefault()
          input.focus()
          input.select()
        }}
        onEscapeKeyDown={(e) => e.stopPropagation()}
      >
        <div className="flex h-8 items-center justify-between gap-2">
          <Segmented
            aria-label={t('inspector.colorSpace')}
            className="whitespace-nowrap"
            value={space}
            onValueChange={(next) => setSpace(next === 'display-p3' ? next : 'srgb')}
          >
            <SegmentedItem value="srgb">sRGB</SegmentedItem>
            <SegmentedItem value="display-p3" disabled={!CSS.supports('color', 'color(display-p3 1 0 0)')}>
              Display P3
            </SegmentedItem>
          </Segmented>
          <PopoverClose asChild>
            <Button variant="bare" size="icon-sm" aria-label={t('common.close')}>
              <XIcon size="rail" />
            </Button>
          </PopoverClose>
        </div>
        <Picker.Root
          data-fill-color-editor
          key={space}
          value={pickerValue}
          outputFormat={output}
          modes={['solid']}
          space={p3 ? 'oklch' : 'hsv'}
          storageKey={null}
          shortcuts={false}
          labels={labels}
          theme={resolved}
          onChangeComplete={(next) => {
            if (next === pickerValue) return
            const parsed = parseColor(next)?.color
            if (!parsed) return
            const opaque = formatColor({ ...parsed, alpha: 1 }, nativeFormat)
            const original = formatColor({ ...stored, alpha: 1 }, nativeFormat)
            // Opacity-only edits keep the document's color space even while previewing another gamut.
            onCommit(opaque === original && source ? source : opaque, parsed.alpha)
          }}
        >
          <div className="grid gap-3 sm:min-h-[228px] sm:grid-cols-2">
            <div className="grid min-w-0 content-between gap-2">
              <Picker.Area />
              <Picker.Hue />
              <div className="grid grid-cols-[minmax(0,1fr)_68px] items-center gap-2">
                <Picker.Alpha />
                <div data-part="slot">
                  <OpacityField label={labels.alpha} />
                </div>
              </div>
            </div>
            <div className="flex min-w-0 flex-col justify-between gap-2">
              <Picker.CurrentSwatch compare style={{ width: '100%', height: 32 }} />
              <div data-part="slot">
                <SerializedColor space={space} labels={labels} />
                {MODELS[space].map((model) => (
                  <Channels key={model.name} model={model} labels={labels} />
                ))}
              </div>
            </div>
          </div>
        </Picker.Root>
      </PopoverContent>
    </Popover>
  )
}
