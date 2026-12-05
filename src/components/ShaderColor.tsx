import { useEffect, useMemo, useRef, useState } from 'react'
import { formatColor } from '@orshot/colorshot'
import { ColorPicker, defaultLabels, type Labels } from '@orshot/colorshot/react'
import '@orshot/colorshot/styles.css'
import { canPickColor, sampleScreenColor } from '../lib/actions/edits'
import { translateIn, useLocale, useT } from '../lib/i18n'
import { parseShaderDisplayP3, shaderColorInSpace } from '../lib/shaders/color'
import { translateShader } from '../lib/shaders/labels'
import { useTheme } from '../lib/theme'
import { Button } from './ui/button'
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover'
import { ColorField, NumberField } from './ui/property-field'
import { Segmented, SegmentedItem } from './ui/segmented'

const hex = (value: number) =>
  Math.round(value * 255)
    .toString(16)
    .padStart(2, '0')

export function ShaderColor({
  label,
  color,
  onChange,
  onPreview,
  onCancel,
}: {
  label: string
  color: string
  onChange: (color: string) => void
  onPreview: (color: string) => void
  onCancel: () => void
}) {
  const t = useT()
  const { locale } = useLocale()
  const { resolved } = useTheme()
  const [r, g, b, opacity] = shaderColorInSpace(color, 'srgb')
  const rgb = `#${hex(r)}${hex(g)}${hex(b)}`
  const rgba = rgb + hex(opacity)
  const wide = parseShaderDisplayP3(color)
  const [space, setSpace] = useState(wide ? 'display-p3' : 'srgb')
  const swatchColor = wide && CSS.supports('color', color) ? color : rgba
  const [p3r, p3g, p3b] = space === 'display-p3' ? shaderColorInSpace(color, 'display-p3') : [0, 0, 0]
  const p3Value = formatColor({ space: 'display-p3', coords: [p3r, p3g, p3b], alpha: opacity }, 'display-p3')
  const withAlpha = (alpha: number) => (wide ? formatColor({ ...wide, alpha }, 'display-p3') : rgb + hex(alpha))
  const pickerLabel = t('inspector.pickLabel', { label })
  const previewing = useRef(false)
  const cancel = useRef(onCancel)
  useEffect(() => {
    cancel.current = onCancel
  }, [onCancel])
  useEffect(
    () => () => {
      if (previewing.current) cancel.current()
    },
    [],
  )
  const labels = useMemo(
    () =>
      Object.fromEntries(
        (Object.keys(defaultLabels) as (keyof Labels)[]).map((key) => [key, translateIn(locale, `gradient.${key}`)]),
      ) as Labels,
    [locale],
  )

  return (
    <div className="grid min-w-0 flex-1 grid-cols-[1fr_56px] gap-1">
      <ColorField
        label={wide ? `${label} · Display P3` : label}
        value={wide ? wide.coords.map((channel) => Number(channel.toFixed(5))).join(' ') : rgb}
        parseText={(text) => {
          const css =
            wide && !text.startsWith('color(') && text.includes(' ')
              ? `color(display-p3 ${text}${text.includes('/') ? '' : ` / ${opacity}`})`
              : text
          const parsed = parseShaderDisplayP3(css)
          return parsed ? formatColor(parsed, 'display-p3') : null
        }}
        onCommit={(next) => {
          const value = next ? (next.startsWith('#') ? next + hex(opacity) : next) : withAlpha(0)
          if (value !== color) onChange(value)
        }}
        swatch={
          <Popover
            onOpenChange={(open) => {
              if (open) setSpace(wide ? 'display-p3' : 'srgb')
              if (!open && previewing.current) onCancel()
              previewing.current = false
            }}
          >
            <PopoverTrigger asChild>
              <Button
                variant="bare"
                size="inline"
                className="size-4 rounded-tag border-line shadow-ring"
                aria-label={pickerLabel}
                style={{ backgroundColor: swatchColor }}
              />
            </PopoverTrigger>
            <PopoverContent
              side="left"
              align="start"
              aria-label={pickerLabel}
              className="w-fit"
              onEscapeKeyDown={(event) => event.stopPropagation()}
            >
              <Segmented
                value={space}
                aria-label={translateShader(locale, 'Color space')}
                className="mb-2"
                onValueChange={(next) => {
                  if (previewing.current) onCancel()
                  previewing.current = false
                  setSpace(next)
                }}
              >
                <SegmentedItem value="srgb" className="flex-1">
                  sRGB
                </SegmentedItem>
                <SegmentedItem value="display-p3" className="flex-1">
                  Display P3
                </SegmentedItem>
              </Segmented>
              <ColorPicker
                key={space}
                defaultValue={space === 'display-p3' ? p3Value : rgba}
                outputFormat={space === 'display-p3' ? 'display-p3' : 'hex'}
                modes={['solid']}
                space={space === 'display-p3' ? 'oklch' : 'hsv'}
                formats={space === 'display-p3' ? ['p3', 'oklch', 'oklab'] : ['hex', 'rgb', 'hsl', 'oklch']}
                defaultFormat={space === 'display-p3' ? 'p3' : 'hex'}
                labels={labels}
                theme={resolved}
                size="sm"
                storageKey={null}
                shortcuts={false}
                compare
                eyeDropper={canPickColor() ? sampleScreenColor : false}
                variant="inset"
                onChange={(next) => {
                  previewing.current = true
                  onPreview(next)
                }}
                onChangeComplete={(next) => {
                  previewing.current = false
                  onChange(next)
                }}
              />
            </PopoverContent>
          </Popover>
        }
      />
      <NumberField
        label={`${label} · ${translateShader(locale, 'Color opacity')}`}
        value={Math.round(opacity * 1000) / 10}
        min={0}
        max={100}
        unit="%"
        onCommit={(next) => onChange(withAlpha(next / 100))}
      />
    </div>
  )
}
