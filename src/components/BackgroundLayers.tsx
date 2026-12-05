import { useMemo, useState } from 'react'
import { formatColor, parseColor } from '@orshot/colorshot'
import { ColorPicker, defaultLabels, type Labels } from '@orshot/colorshot/react'
import '@orshot/colorshot/styles.css'
import { translateIn, useLocale, useT } from '../lib/i18n'
import type { StylePatch } from '../lib/frameBridge'
import { gradientLayers, withGradientLayer } from '../lib/gradientFill'
import { colorAlpha, colorWithAlpha, parseDisplayP3, rgbToHex } from '../lib/cssValues'
import { authoredList, backgroundLayerPatch, cssList, moveListItem } from '../lib/objectProperties'
import { useTheme } from '../lib/theme'
import { GradientFill } from './GradientFill'
import { PropertyAction, StackButtons } from './ObjectAppearance'
import { Button } from './ui/button'
import { PlusIcon } from './ui/icons'
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover'
import { ColorField, NumberField, PropertyRow, TextField } from './ui/property-field'
import { Segmented, SegmentedItem } from './ui/segmented'

export type BackgroundPaint = {
  backgroundImage: string
  inline: Record<string, string>
  properties: Record<string, string>
}

const LINEAR = 'linear-gradient(135deg, #6558d9, #42c3b4)'
const RADIAL = 'radial-gradient(circle, #6558d9, #42c3b4)'
const flatPaint = (color: string) => `linear-gradient(0deg, ${color}, ${color})`

function solidLayer(layer: string) {
  const args = /^linear-gradient\((.*)\)$/.exec(layer)?.[1]
  if (!args) return null
  const [angle, first, last, extra] = cssList(args)
  return !extra && angle === '0deg' && first === last && first && CSS.supports('color', first) ? first : null
}

export function FillColorPicker({
  label,
  value,
  onCommit,
}: {
  label: string
  value: string
  onCommit: (color: string) => void
}) {
  const t = useT()
  const { locale } = useLocale()
  const { resolved } = useTheme()
  const pickerLabel = t('inspector.pickLabel', { label: label.toLowerCase() })
  const [space, setSpace] = useState('srgb')
  const p3 = space === 'display-p3'
  const format = p3 ? 'display-p3' : 'hex'
  const color = parseColor(value)?.color
  const pickerValue = color ? formatColor({ ...color, alpha: 1 }, format) : '#ffffff'
  const labels = useMemo(
    () =>
      Object.fromEntries(
        (Object.keys(defaultLabels) as (keyof Labels)[]).map((key) => [key, translateIn(locale, `gradient.${key}`)]),
      ) as Labels,
    [locale],
  )

  return (
    <Popover onOpenChange={(open) => open && setSpace(parseDisplayP3(value) ? 'display-p3' : 'srgb')}>
      <PopoverTrigger asChild>
        <Button
          variant="bare"
          size="inline"
          className="relative size-4 rounded-tag shadow-ring before:absolute before:-inset-1"
          aria-label={pickerLabel}
          title={pickerLabel}
          style={{ backgroundColor: value || 'transparent' }}
        />
      </PopoverTrigger>
      <PopoverContent
        align="start"
        side="left"
        aria-label={pickerLabel}
        className="w-fit"
        onOpenAutoFocus={(event) => {
          const input = event.currentTarget instanceof HTMLElement && event.currentTarget.querySelector('input')
          if (!input) return
          event.preventDefault()
          input.focus()
          input.select()
        }}
        onEscapeKeyDown={(e) => e.stopPropagation()}
      >
        <Segmented aria-label={t('inspector.colorSpace')} value={space} onValueChange={setSpace} className="mb-2">
          <SegmentedItem value="srgb" className="flex-1">
            sRGB
          </SegmentedItem>
          <SegmentedItem
            value="display-p3"
            className="flex-1"
            disabled={!CSS.supports('color', 'color(display-p3 1 0 0)')}
          >
            Display P3
          </SegmentedItem>
        </Segmented>
        <ColorPicker
          key={space}
          value={pickerValue}
          outputFormat={format}
          modes={['solid']}
          space={p3 ? 'oklch' : 'hsv'}
          alpha={false}
          eyeDropper={false}
          formats={p3 ? ['p3', 'oklch', 'oklab'] : ['hex', 'rgb', 'hsl', 'oklch']}
          defaultFormat={p3 ? 'p3' : 'hex'}
          size="sm"
          storageKey={null}
          shortcuts={false}
          labels={labels}
          theme={resolved}
          variant="inset"
          onChangeComplete={(next) => {
            if (next !== pickerValue) onCommit(next)
          }}
        />
      </PopoverContent>
    </Popover>
  )
}

export function AddBackgroundFill({
  hasColor,
  addBase,
  addLayer,
  showLabel = false,
}: {
  hasColor: boolean
  addBase: () => void
  addLayer: (value: string) => void
  showLabel?: boolean
}) {
  const t = useT()
  const label = t('inspector.addFill')
  const [open, setOpen] = useState(false)
  const [image, setImage] = useState(false)
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) setImage(false)
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="bare"
          size={showLabel ? 'sm' : 'icon-sm'}
          className={showLabel ? 'h-7 gap-1.5 rounded-row text-ink-soft' : 'size-5 rounded-tag text-ink-faint'}
          aria-label={label}
          title={label}
        >
          <PlusIcon size="rail" />
          {showLabel && label}
        </Button>
      </PopoverTrigger>
      <PopoverContent side="left" align="start" className="grid w-48 p-1.5">
        {image ? (
          <TextField
            label={t('inspector.imageUrl')}
            placeholder="https://"
            value=""
            onCommit={(draft) => {
              const src = draft.trim()
              if (!src) return false
              const value = `url(${JSON.stringify(src)})`
              if (!CSS.supports('background-image', value)) return false
              addLayer(value)
              setOpen(false)
              setImage(false)
              return true
            }}
          />
        ) : (
          <>
            <Button
              variant="bare"
              size="sm"
              className="justify-start"
              onClick={() => {
                if (hasColor) addLayer(flatPaint('rgba(0, 0, 0, 0.25)'))
                else addBase()
                setOpen(false)
              }}
            >
              {t('inspector.solidFill')}
            </Button>
            {(
              [
                [LINEAR, 'inspector.gradientLinear'],
                [RADIAL, 'inspector.gradientRadial'],
              ] as const
            ).map(([value, key]) => (
              <Button
                key={key}
                variant="bare"
                size="sm"
                className="justify-start"
                onClick={() => {
                  addLayer(value)
                  setOpen(false)
                }}
              >
                {t(key)}
              </Button>
            ))}
            <Button variant="bare" size="sm" className="justify-start" onClick={() => setImage(true)}>
              {t('inspector.imageFill')}
            </Button>
          </>
        )}
      </PopoverContent>
    </Popover>
  )
}

export function addBackgroundLayer(info: BackgroundPaint, value: string): StylePatch {
  const { values } = gradientLayers(info.backgroundImage, info.inline['background-image'])
  return backgroundLayerPatch(values, info.properties, info.inline, [value, ...values.map((_, i) => i)])
}

export function BackgroundLayers({
  frameId,
  selector,
  info,
  apply,
  hasImageEditor,
}: {
  frameId: string
  selector: string
  info: BackgroundPaint
  apply: (styles: StylePatch) => void
  hasImageEditor: boolean
}) {
  const t = useT()
  const { values, editable } = gradientLayers(info.backgroundImage, info.inline['background-image'])
  const computed = cssList(info.backgroundImage)
  const order = values.map((_, i) => i)
  const write = (next: number[]) => apply(backgroundLayerPatch(values, info.properties, info.inline, next))
  const replace = (i: number, value: string) => apply({ 'background-image': withGradientLayer(values, i, value) })
  return values.map((value, i) => {
    const solid = solidLayer(computed[i] ?? '')
    const isUrl = /^url\(/i.test(computed[i] ?? '')
    const title = t(isUrl ? 'inspector.imageFillLayer' : 'inspector.genericFillLayer', { n: i + 1 })
    return (
      <div key={i} className="mt-1.5 flex items-center gap-1">
        {solid ? (
          <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_62px] gap-1">
            <ColorField
              label={title}
              value={rgbToHex(solid, true)}
              commitPickerOnChange
              onCommit={(color) => {
                if (color) replace(i, flatPaint(colorWithAlpha(color, colorAlpha(solid))))
                else write(order.filter((n) => n !== i))
              }}
            />
            <NumberField
              label={`${title} · ${t('inspector.fillOpacity')}`}
              value={Math.round(colorAlpha(solid) * 1000) / 10}
              unit="%"
              max={100}
              onCommit={(alpha) => replace(i, flatPaint(colorWithAlpha(solid, alpha / 100)))}
            />
          </div>
        ) : editable.some(({ index }) => index === i) ? (
          <div className="min-w-0 flex-1">
            <GradientFill
              frameId={frameId}
              selector={selector}
              computed={info.backgroundImage}
              inline={info.inline['background-image']}
              index={i}
              apply={apply}
            />
          </div>
        ) : isUrl && hasImageEditor ? (
          <span className="min-w-0 flex-1 text-caption text-ink-soft">{title}</span>
        ) : (
          <Popover>
            <PopoverTrigger asChild>
              <Button variant="bare" size="sm" className="min-w-0 flex-1 justify-start truncate bg-sub">
                {title}
              </Button>
            </PopoverTrigger>
            <PopoverContent side="left" align="start" className="space-y-1.5 p-2">
              <TextField
                label={t('inspector.layerCSS')}
                value={value}
                onCommit={(draft) => {
                  const candidate = draft.trim()
                  if (!candidate) {
                    write(order.filter((n) => n !== i))
                    return true
                  }
                  if (!CSS.supports('background-image', candidate) || cssList(candidate).length !== 1) return false
                  replace(i, candidate)
                  return true
                }}
              />
              {(
                [
                  ['background-size', 'inspector.sizing', 'auto'],
                  ['background-position', 'inspector.sectionPosition', '0% 0%'],
                ] as const
              ).map(([property, key, fallback]) => {
                const entries = authoredList(info.inline[property], info.properties[property])
                const list = values.map((_, n) => entries[n % entries.length] ?? fallback)
                return (
                  <PropertyRow key={property} label={t(key)}>
                    <TextField
                      label={t(key)}
                      value={list[i] ?? ''}
                      onCommit={(draft) => {
                        const next = draft.trim() || fallback
                        if (!CSS.supports(property, next) || cssList(next).length !== 1) return false
                        list[i] = next
                        apply({ [property]: list.join(', ') })
                        return true
                      }}
                    />
                  </PropertyRow>
                )
              })}
            </PopoverContent>
          </Popover>
        )}
        <StackButtons
          label={title}
          index={i}
          count={values.length}
          move={(step) => write(moveListItem(order, i, step))}
          remove={() => write(order.filter((n) => n !== i))}
        />
      </div>
    )
  })
}

export function PaintToggle({ active, onClick }: { active: boolean; onClick: () => void }) {
  const t = useT()
  return active ? null : <PropertyAction label={t('inspector.addFill')} Icon={PlusIcon} onClick={onClick} />
}
