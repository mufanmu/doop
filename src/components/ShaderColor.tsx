import { useEffect, useMemo, useRef } from 'react'
import { getShaderColorFromString } from '@paper-design/shaders'
import { ColorPicker, defaultLabels, type Labels } from '@orshot/colorshot/react'
import '@orshot/colorshot/styles.css'
import { canPickColor, sampleScreenColor } from '../lib/actions/edits'
import { translateIn, useLocale, useT } from '../lib/i18n'
import { translateShader } from '../lib/shaders/labels'
import { useTheme } from '../lib/theme'
import { Button } from './ui/button'
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover'
import { ColorField, NumberField } from './ui/property-field'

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
  const [r, g, b, opacity] = getShaderColorFromString(color)
  const rgb = `#${hex(r)}${hex(g)}${hex(b)}`
  const rgba = rgb + hex(opacity)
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
        label={label}
        value={rgb}
        onCommit={(next) => onChange((next ?? rgb) + hex(next ? opacity : 0))}
        swatch={
          <Popover
            onOpenChange={(open) => {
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
                style={{ backgroundColor: rgba }}
              />
            </PopoverTrigger>
            <PopoverContent
              side="left"
              align="start"
              aria-label={pickerLabel}
              className="w-fit"
              onEscapeKeyDown={(event) => event.stopPropagation()}
            >
              <ColorPicker
                defaultValue={rgba}
                outputFormat="hex"
                modes={['solid']}
                formats={['hex', 'rgb', 'hsl', 'oklch']}
                defaultFormat="hex"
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
        onCommit={(next) => onChange(rgb + hex(next / 100))}
      />
    </div>
  )
}
