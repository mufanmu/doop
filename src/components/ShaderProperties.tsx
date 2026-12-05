import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { colorKey } from '@orshot/colorshot'
import type { Frame } from '../../shared/types'
import { onFrameChange, requestFrame } from '../lib/frameBridge'
import { useLocale } from '../lib/i18n'
import { isLayerLocked } from '../lib/layerEdits'
import { uploadShaderImage } from '../lib/shaders/assets'
import { editShaderValue, findShader, shaderPreset } from '../lib/shaders/document'
import { previewShaderEdit, saveShaderEdit } from '../lib/shaders/edits'
import { translateShader } from '../lib/shaders/labels'
import type { ShaderControl, ShaderNumber, ShaderSettings, ShaderValue } from '../lib/shaders/types'
import { cn } from '../lib/utils'
import { ShaderColor } from './ShaderColor'
import { ShaderPalettePicker, type PaletteSample } from './ShaderPalettePicker'
import { Button } from './ui/button'
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ImageIcon,
  MinusIcon,
  PipetteIcon,
  PlusIcon,
  TrashIcon,
} from './ui/icons'
import { Input } from './ui/input'
import { NumberField, PropertyRow, PropertySection, SelectField } from './ui/property-field'
import { Segmented, SegmentedItem } from './ui/segmented'
import './ShaderProperties.css'

const parameterGroups = [
  { group: 'folds', title: 'Folds', strengths: ['folds'], initial: { folds: 0.4 } },
  { group: 'wrinkles', title: 'Wrinkles', strengths: ['wrinkles'], initial: { wrinkles: 0.4 } },
  { group: 'crumples', title: 'Crumples', strengths: ['crumples'], initial: { crumples: 0.4 } },
  {
    group: 'distortion',
    title: 'Distortion',
    strengths: ['distortion'],
    initial: { distortion: 0.5, distortionShift: 0, distortionFreq: 12 },
  },
  {
    group: 'grain',
    title: 'Grain',
    strengths: ['grainMixer', 'grainOverlay'],
    initial: { grainMixer: 0.1, grainOverlay: 0.1, grainSize: 0.1 },
  },
] as const

export function ShaderProperties({
  frame,
  selector,
  effect,
}: {
  frame: Frame
  selector: string
  effect: NonNullable<ReturnType<typeof findShader>>
}) {
  const { locale } = useLocale()
  const tr = (name: string) => translateShader(locale, name)
  const { entry, settings, id, texture } = effect
  const locked = isLayerLocked(frame, selector)
  const [status, setStatus] = useState<string | null>(null)
  const [uploading, setUploading] = useState(false)
  const [imageError, setImageError] = useState(false)
  const [sampling, setSampling] = useState<string | null>(null)
  const [paletteError, setPaletteError] = useState<string | null>(null)
  const cancelPalette = useCallback(() => setSampling(null), [])
  const fileInput = useRef<HTMLInputElement>(null)
  const imageMode = entry.image
  const mask = imageMode?.endsWith('mask')
  const shapeInImage = entry.controls.find(({ name, group }) => name === 'shape' && group === 'image')
  const imageFit = entry.controls.find(({ name, group }) => name === 'fit' && group === 'image')
  const title = tr(entry.name)
  useEffect(() => {
    let stopped = false
    let waiting: number | undefined
    const refreshStatus = async () => {
      const value = await requestFrame(frame.id, 'doop:shader-preview', { selector })
      if (stopped) return
      setStatus(value?.status ?? null)
      if (value?.status === 'loading') waiting = window.setTimeout(() => void refreshStatus(), 180)
    }
    const unsubscribe = onFrameChange(frame.id, () => {
      window.clearTimeout(waiting)
      void refreshStatus()
    })
    void refreshStatus()
    return () => {
      stopped = true
      window.clearTimeout(waiting)
      unsubscribe()
    }
  }, [frame.id, selector, texture])

  function preview(name: string, value: ShaderValue) {
    if (!locked) previewShaderEdit(frame, selector, editShaderValue(settings, name, value))
  }

  async function commit(name: string, value: ShaderValue) {
    if (locked) return
    let next = editShaderValue(settings, name, value)
    let phase: number | undefined
    if (name === 'speed' && value === 0 && settings.values.speed !== 0) {
      phase = (await requestFrame(frame.id, 'doop:shader-preview', { selector }))?.phase
      if (phase !== undefined) next = editShaderValue(next, 'frame', Math.round(phase * 1000))
    }
    previewShaderEdit(frame, selector, next)
    await saveShaderEdit(frame, selector, (previous) => {
      let persisted = editShaderValue(previous.settings, name, value)
      if (phase !== undefined) persisted = editShaderValue(persisted, 'frame', Math.round(phase * 1000))
      if (name === 'shape' && mask) {
        delete persisted.image
        return { settings: persisted }
      }
      return { settings: persisted, texture: previous.texture }
    })
  }

  async function applyPreset(name: string) {
    if (locked) return
    const next = { ...shaderPreset(entry, name), image: settings.image }
    previewShaderEdit(frame, selector, next)
    await saveShaderEdit(frame, selector, (previous) => ({
      settings: { ...shaderPreset(entry, name), image: previous.settings.image },
      texture: previous.texture,
    }))
  }

  async function replaceImage(file: File) {
    if (!imageMode || locked) return
    setUploading(true)
    setImageError(false)
    try {
      const source = await uploadShaderImage(frame.canvasId, id, imageMode, file)
      await saveShaderEdit(frame, selector, ({ settings }) => ({
        settings: { ...settings, image: source.image },
        texture: source.texture,
      }))
    } catch {
      setImageError(true)
    } finally {
      setUploading(false)
    }
  }

  function editPalette(name: string, edit: (current: string[]) => string[]) {
    const initial = settings.values[name]
    if (locked || !Array.isArray(initial)) return
    const updated = edit(initial)
    if (updated === initial) return
    preview(name, updated)
    void saveShaderEdit(frame, selector, (previous) => {
      const current = previous.settings.values[name]
      return {
        ...previous,
        settings: Array.isArray(current) ? editShaderValue(previous.settings, name, edit(current)) : previous.settings,
      }
    })
  }

  function samplePalette(name: string, max: number, { colors, self }: PaletteSample) {
    cancelPalette()
    if (locked) return
    if (!colors.length) {
      setPaletteError(name)
      return
    }
    editPalette(name, (current) => {
      const keys = current.map(colorKey)
      const next = self
        ? [
            ...current,
            ...colors
              .filter((color) => !keys.includes(colorKey(color)))
              .slice(0, Math.max(0, max - current.length))
              .reverse(),
          ]
        : colors
      return next.length === current.length && next.every((color, i) => colorKey(color) === keys[i]) ? current : next
    })
  }

  function setParameters(values: Record<string, ShaderValue>) {
    if (locked) return
    const apply = (current: ShaderSettings): ShaderSettings => ({
      ...current,
      preset: null,
      values: { ...current.values, ...values },
    })
    previewShaderEdit(frame, selector, apply(settings))
    void saveShaderEdit(frame, selector, (previous) => ({ ...previous, settings: apply(previous.settings) }))
  }

  const fieldLabel = (field: ShaderControl) =>
    tr(
      field.name === 'angle' && id === 'liquid-metal'
        ? 'Flow angle'
        : field.name === 'angle' && id === 'fluted-glass'
          ? 'Flute angle'
          : field.name === 'edges' && id === 'fluted-glass'
            ? 'Soft edges'
            : (field.label ?? field.name),
    )
  const ordered = (group: ShaderControl['group']) =>
    entry.controls
      .filter((field) => field.group === group)
      .sort((a, b) => {
        const priority = ['speed', 'scale', 'rotation', 'offsetX', 'offsetY']
        const rank = (name: string) => (priority.includes(name) ? priority.indexOf(name) : priority.length)
        return rank(a.name) - rank(b.name)
      })
  const advanced = ordered('advanced')

  function control(field: ShaderControl) {
    const { name, kind } = field
    const value = settings.values[name]
    const label = fieldLabel(field)
    if (kind === 'number' && typeof value === 'number')
      return (
        <ShaderNumberField
          key={name}
          field={field}
          label={label}
          value={value}
          onPreview={(next) => preview(name, next)}
          onCancel={() => previewShaderEdit(frame, selector, settings)}
          onCommit={(next) => void commit(name, next)}
        />
      )
    if (kind === 'choice') {
      const values = Object.keys(field.options)
      const active = typeof value === 'string' && values.includes(value) ? value : (values[0] ?? '')
      const fit = name === 'fit' && field.group === 'image'
      return fit || field.segmented ? (
        <ShaderSegments
          key={name}
          label={label}
          value={active}
          options={(fit ? ['contain', 'cover'] : values).map((option) => ({ value: option, label: tr(option) }))}
          onChange={(next) => void commit(name, next)}
        />
      ) : (
        <div key={name} className="space-y-1 text-caption text-ink-soft">
          {!(name === 'shape' && field.group === 'image') && <span>{label}</span>}
          <SelectField
            label={label}
            value={active}
            options={values.map((option) => ({ value: option, label: tr(option) }))}
            onChange={(next) => void commit(name, next)}
          />
        </div>
      )
    }
    if (kind === 'boolean' && typeof value === 'boolean')
      return (
        <ShaderSegments
          key={name}
          label={label}
          value={value ? 'on' : 'off'}
          options={['off', 'on'].map((option) => ({ value: option, label: tr(option) }))}
          onChange={(next) => void commit(name, next === 'on')}
        />
      )
    return null
  }

  const resetPreview = () => previewShaderEdit(frame, selector, settings)

  function renderOptionalGroup({ group, title, strengths, initial }: (typeof parameterGroups)[number]) {
    const fields = ordered(group)
    if (!fields.length) return null
    const enabled = strengths.some((name) => Number(settings.values[name]) > 0)
    const activation =
      id === 'halftone-dots' && group === 'grain' ? { grainMixer: 0.2, grainOverlay: 0.2, grainSize: 0.5 } : initial
    return (
      <PropertySection
        key={group}
        title={tr(title)}
        action={
          <Button
            variant="bare"
            size="icon-sm"
            aria-label={`${tr(enabled ? 'Disable' : 'Enable')} ${tr(title)}`}
            aria-expanded={enabled}
            className="size-6"
            onClick={() =>
              setParameters(
                enabled
                  ? Object.fromEntries(strengths.map((name) => [name, 0]))
                  : Object.fromEntries(
                      Object.entries(activation).filter(([name]) => fields.some((field) => field.name === name)),
                    ),
              )
            }
          >
            {enabled ? <MinusIcon size="rail" /> : <PlusIcon size="rail" />}
          </Button>
        }
      >
        {enabled && <div className="grid gap-1.5">{fields.map(control)}</div>}
      </PropertySection>
    )
  }

  return (
    <fieldset className="min-w-0" disabled={locked} aria-label={title} data-shader-inspector={id}>
      {status && !['ready', 'loading', 'offscreen'].includes(status) && (
        <p role="status" className="px-3 pt-2 text-caption text-accent-ink" title={status}>
          {tr('Shader preview unavailable')}
        </p>
      )}
      <PropertySection title={tr('Presets')}>
        <div className="grid grid-cols-2 gap-1.5">
          {entry.presets.map(({ name }) => (
            <Button
              key={name}
              variant="ghost"
              size="sm"
              className={cn(
                'h-6 min-w-0 truncate px-1.5 py-0',
                settings.preset === name && 'bg-brand/12 text-brand shadow-none hover:bg-brand/12',
              )}
              aria-pressed={settings.preset === name}
              title={tr(name)}
              onClick={() => void applyPreset(name)}
            >
              {tr(name)}
            </Button>
          ))}
        </div>
      </PropertySection>
      {entry.image && (
        <PropertySection title={tr(mask ? 'Shape' : 'Image')}>
          {shapeInImage && !settings.image && control(shapeInImage)}
          <Input
            ref={fileInput}
            aria-label={tr(mask ? 'Choose mask' : 'Choose image')}
            className="hidden"
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif,image/avif,image/svg+xml"
            onChange={(event) => {
              const file = event.currentTarget.files?.[0]
              event.currentTarget.value = ''
              if (file) void replaceImage(file)
            }}
          />
          <div className="mt-2 flex items-center gap-1.5">
            <Button
              variant="ghost"
              size="sm"
              className="h-auto min-h-8 min-w-0 flex-1 justify-start text-left"
              aria-label={tr(
                settings.image ? (mask ? 'Replace mask' : 'Replace image') : mask ? 'Choose mask' : 'Choose image',
              )}
              disabled={uploading}
              onClick={() => fileInput.current?.click()}
            >
              {texture ? (
                <img
                  className="size-7 shrink-0 rounded-tag bg-paper-deep object-contain"
                  src={settings.image?.preview?.startsWith('data:image/png;base64,') ? settings.image.preview : texture}
                  alt=""
                />
              ) : (
                <ImageIcon size="rail" />
              )}
              {settings.image && !uploading ? (
                <span className="flex min-w-0 flex-col">
                  <span className="truncate">{settings.image.name}</span>
                  <span className="text-caption text-ink-soft">
                    {settings.image.width} × {settings.image.height}
                  </span>
                </span>
              ) : (
                tr(uploading ? 'Processing image' : mask ? 'Choose mask' : 'Choose image')
              )}
            </Button>
            {settings.image && (
              <Button
                size="icon-sm"
                variant="bare"
                aria-label={tr(mask ? 'Remove mask' : 'Remove image')}
                disabled={uploading}
                onClick={() => {
                  setImageError(false)
                  void saveShaderEdit(frame, selector, ({ settings }) => ({
                    settings: { ...settings, image: undefined },
                  }))
                }}
              >
                <TrashIcon size="rail" />
              </Button>
            )}
          </div>
          {imageError && (
            <p role="alert" className="mt-1 text-caption text-accent-ink">
              {tr('Could not load this image')}
            </p>
          )}
          {!mask && (
            <div className="mt-2 grid gap-1.5">
              {imageFit && control(imageFit)}
              {ordered('image')
                .filter(({ name }) => name !== 'fit' && name !== 'shape')
                .map(control)}
            </div>
          )}
        </PropertySection>
      )}
      <PropertySection title={tr('Parameters')}>
        <div className="grid gap-1.5">{ordered('parameters').map(control)}</div>
      </PropertySection>
      {id !== 'halftone-cmyk' && parameterGroups.map(renderOptionalGroup)}
      {ordered('margin').length > 0 && (
        <ShaderDisclosure
          initiallyOpen={ordered('margin').some(({ name }) => Number(settings.values[name]) > 0)}
          title={tr('Margins')}
        >
          {ordered('margin').map(control)}
        </ShaderDisclosure>
      )}
      {ordered('transform').length > 0 && (
        <PropertySection title={tr('Transform')}>
          <div className="grid gap-1.5">{ordered('transform').map(control)}</div>
        </PropertySection>
      )}
      {ordered('colors').length > 0 && (
        <PropertySection title={tr('Colors')}>
          {ordered('colors').map((field) => {
            const value = settings.values[field.name]
            const label = fieldLabel(field)
            if (field.kind === 'color' && typeof value === 'string')
              return (
                <PropertyRow key={field.name} label={label}>
                  <ShaderColor
                    label={label}
                    color={value}
                    onPreview={(next) => preview(field.name, next)}
                    onCancel={resetPreview}
                    onChange={(next) => void commit(field.name, next)}
                  />
                </PropertyRow>
              )
            if (field.kind !== 'palette' || !Array.isArray(value)) return null
            const positions = value.map((_, index) => index).reverse()
            return (
              <div key={field.name} className="mb-2">
                <div className="flex items-center justify-between text-caption text-ink-soft">
                  {label}
                  <div className="flex items-center">
                    <Button
                      variant="bare"
                      size="icon-sm"
                      data-shader-palette-trigger
                      aria-label={tr('Sample a palette from the canvas')}
                      aria-pressed={sampling === field.name}
                      disabled={locked}
                      onClick={() => {
                        setPaletteError(null)
                        setSampling(sampling === field.name ? null : field.name)
                      }}
                    >
                      <PipetteIcon size="rail" />
                    </Button>
                    <Button
                      variant="bare"
                      size="icon-sm"
                      aria-label={tr('Add color')}
                      disabled={value.length >= field.max}
                      onClick={() =>
                        editPalette(field.name, (colors) =>
                          colors.length < field.max ? [...colors, colors.at(-1) ?? '#ffffff'] : colors,
                        )
                      }
                    >
                      <PlusIcon size="rail" />
                    </Button>
                  </div>
                </div>
                {positions.map((index, visualIndex) => (
                  <div key={index} className="mt-1 grid grid-cols-[1fr_auto] items-center gap-1">
                    <ShaderColor
                      label={`${label} ${visualIndex + 1}`}
                      color={value[index] ?? '#ffffff'}
                      onPreview={(next) =>
                        preview(
                          field.name,
                          value.map((color, i) => (i === index ? next : color)),
                        )
                      }
                      onCancel={resetPreview}
                      onChange={(next) =>
                        editPalette(field.name, (colors) => colors.map((color, i) => (i === index ? next : color)))
                      }
                    />
                    <div className="flex">
                      {([-1, 1] as const).map((direction) => {
                        const other = positions[visualIndex + direction]
                        return (
                          <Button
                            variant="bare"
                            key={direction}
                            size="icon-sm"
                            className="size-5"
                            aria-label={tr(direction === -1 ? 'Move color up' : 'Move color down')}
                            disabled={other === undefined}
                            onClick={() => {
                              if (other !== undefined)
                                editPalette(field.name, (colors) =>
                                  colors.map(
                                    (color, i) => colors[i === index ? other : i === other ? index : i] ?? color,
                                  ),
                                )
                            }}
                          >
                            {direction === -1 ? <ArrowUpIcon size={11} /> : <ArrowDownIcon size={11} />}
                          </Button>
                        )
                      })}
                      <Button
                        variant="bare"
                        size="icon-sm"
                        className="size-5"
                        aria-label={tr('Remove color')}
                        disabled={value.length <= 1}
                        onClick={() =>
                          editPalette(field.name, (colors) =>
                            colors.length > 1 ? colors.filter((_, i) => i !== index) : colors,
                          )
                        }
                      >
                        <TrashIcon size={12} />
                      </Button>
                    </div>
                  </div>
                ))}
                {sampling === field.name && (
                  <ShaderPalettePicker
                    frameId={frame.id}
                    selector={selector}
                    limit={field.max}
                    instructions={tr('Choose an object to sample its palette')}
                    onSample={(sample) => samplePalette(field.name, field.max, sample)}
                    onCancel={cancelPalette}
                  />
                )}
                {paletteError === field.name && (
                  <p role="status" className="mt-1 text-caption text-accent-ink">
                    {tr('No colors could be read from this object')}
                  </p>
                )}
              </div>
            )
          })}
        </PropertySection>
      )}
      {(['gain', 'flood'] as const).map((group) => {
        const fields = ordered(group)
        return (
          fields.length > 0 && (
            <PropertySection title={tr(group === 'gain' ? 'Gain' : 'Flood')} key={group}>
              <div className="grid gap-1.5">{fields.map(control)}</div>
            </PropertySection>
          )
        )
      })}
      {id === 'halftone-cmyk' && parameterGroups.map(renderOptionalGroup)}
      {(advanced.length > 0 || (mask && imageFit)) && (
        <ShaderDisclosure title={tr('Advanced settings')}>
          {mask && imageFit && control({ ...imageFit, group: 'advanced' })}
          {advanced.map(control)}
        </ShaderDisclosure>
      )}
    </fieldset>
  )
}

function ShaderSegments({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: string
  options: { value: string; label: string }[]
  onChange: (value: string) => void
}) {
  return (
    <div className="space-y-1 text-caption text-ink-soft">
      <span>{label}</span>
      <Segmented value={value} aria-label={label} onValueChange={onChange}>
        {options.map((option) => (
          <SegmentedItem className="min-w-0 flex-1 px-1 sm:flex-1" key={option.value} value={option.value}>
            {option.label}
          </SegmentedItem>
        ))}
      </Segmented>
    </div>
  )
}

function ShaderDisclosure({
  title,
  children,
  initiallyOpen = false,
}: {
  title: string
  children: ReactNode
  initiallyOpen?: boolean
}) {
  const [open, setOpen] = useState(initiallyOpen)
  return (
    <div className="border-b border-line-soft px-3 py-1.5">
      <Button
        variant="bare"
        size="sm"
        className="w-full justify-between px-0 hover:bg-transparent"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {title}
        {open ? <ChevronDownIcon size="rail" /> : <ChevronRightIcon size="rail" />}
      </Button>
      {open && <div className="grid gap-1.5 pt-1.5 pb-2">{children}</div>}
    </div>
  )
}

function ShaderNumberField({
  field,
  label,
  value,
  onPreview,
  onCancel,
  onCommit,
}: {
  field: ShaderNumber
  label: string
  value: number
  onPreview: (value: number) => void
  onCancel: () => void
  onCommit: (value: number) => void
}) {
  const [draft, setDraft] = useState<number | null>(null)
  const dragging = useRef(false)
  const factor = field.unit === '%' ? 100 : 1
  const shown = Number(((draft ?? value) * factor).toFixed(3))
  const range = field.range
  const min = (field.min ?? -Infinity) * factor
  const max = (field.max ?? Infinity) * factor
  const normal = (raw: number) => (field.step === 1 ? Math.round(raw / factor) : raw / factor)
  const finish = (raw: number) => {
    setDraft(null)
    const next = normal(raw)
    if (value !== next) onCommit(next)
    else onCancel()
  }
  return (
    <div className="grid gap-1">
      <span className="text-caption text-ink">{label}</span>
      <div className={cn('grid items-center gap-2', range ? 'grid-cols-[1fr_62px]' : 'grid-cols-1')}>
        {range && (
          <Input
            data-shader-range={field.name}
            type="range"
            variant="bare"
            inputSize="auto"
            aria-label={label}
            aria-valuetext={`${shown}${field.unit ?? ''}`}
            min={range[0] * factor}
            max={range[1] * factor}
            step={(field.step ?? (field.unit === '°' ? 1 : 0.01)) * factor}
            value={shown}
            className="shader-range h-4 cursor-ew-resize"
            style={
              {
                '--shader-progress': `${Math.max(0, Math.min(100, (100 * (shown / factor - range[0])) / (range[1] - range[0])))}%`,
              } as CSSProperties
            }
            onPointerDown={(event) => {
              dragging.current = true
              event.currentTarget.setPointerCapture(event.pointerId)
            }}
            onChange={(event) => {
              const raw = Number(event.currentTarget.value)
              if (dragging.current) {
                setDraft(normal(raw))
                onPreview(normal(raw))
              } else finish(raw)
            }}
            onPointerUp={(event) => {
              if (!dragging.current) return
              dragging.current = false
              finish(Number(event.currentTarget.value))
            }}
            onLostPointerCapture={() => {
              if (!dragging.current) return
              dragging.current = false
              setDraft(null)
              onCancel()
            }}
            onPointerCancel={() => {
              dragging.current = false
              setDraft(null)
              onCancel()
            }}
          />
        )}
        <NumberField label={label} value={shown} min={min} max={max} unit={field.unit ?? ''} onCommit={finish} />
      </div>
    </div>
  )
}
