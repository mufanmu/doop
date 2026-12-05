import { useContext, useEffect, useMemo, useRef } from 'react'
import { ColorPicker, defaultLabels, type Labels, type PickerMode } from '@orshot/colorshot/react'
import '@orshot/colorshot/styles.css'
import { useLocale, translateIn, useT } from '../lib/i18n'
import { useTheme } from '../lib/theme'
import { canvasGradient, editableGradient, gradientLayers, withGradientLayer } from '../lib/gradientFill'
import { setCanvasGradientTarget, useCanvasGradientTarget } from '../lib/canvasGradientTarget'
import type { StylePatch } from '../lib/frameBridge'
import { Button } from './ui/button'
import { BlendIcon, PlusIcon } from './ui/icons'
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover'
import { PropertyScrubContext } from './ui/property-field'

const MODES: readonly PickerMode[] = ['linear', 'radial']
const START_GRADIENT = 'linear-gradient(135deg, #6558d9 0%, #42c3b4 100%)'

export function GradientFill({
  frameId,
  selector,
  computed,
  inline,
  apply,
  index: only,
}: {
  frameId: string
  selector: string
  computed: string
  inline?: string
  apply: (styles: StylePatch) => void
  /** Filter the UI without changing the image-list index carried by the picker. */
  index?: number
}) {
  const t = useT()
  const target = useCanvasGradientTarget((state) => state.target)
  const { values, editable } = gradientLayers(computed, inline)
  const rows = editable.length ? editable : [{ index: values.length, value: START_GRADIENT, type: 'linear' as const }]
  return rows
    .filter(({ index }) => only === undefined || index === only)
    .map(({ index, value, type }) => {
      const adding = !editable.length
      const label = t(type === 'linear' ? 'inspector.gradientLinear' : 'inspector.gradientRadial')
      const applyValue = (next: string) => apply({ 'background-image': withGradientLayer(values, index, next) })
      const active = target?.frameId === frameId && target.selector === selector && target.index === index
      const canvasEditable = !adding && !!canvasGradient(computed, inline, index, 1, 1)
      return (
        <div key={index} className={only === undefined ? 'mt-1.5 flex items-center gap-1' : 'flex items-center gap-1'}>
          <Popover
            onOpenChange={(open) => {
              if (!open) return
              if (active) setCanvasGradientTarget(null)
              if (adding) applyValue(value)
            }}
          >
            <PopoverTrigger asChild>
              <Button
                variant="bare"
                className="h-7 min-w-0 flex-1 justify-start gap-2 rounded-row bg-sub px-2 text-label font-normal text-ink hover:bg-paper-deep max-md:h-10"
              >
                {adding ? (
                  <PlusIcon className="size-3.5 text-ink-soft" />
                ) : (
                  <span
                    aria-hidden
                    className="size-3.5 flex-none rounded-tag shadow-ring"
                    style={{ backgroundImage: value }}
                  />
                )}
                {adding ? t('inspector.gradientAdd') : label}
                {editable.length > 1 && <span className="ml-auto text-ink-faint">{index + 1}</span>}
              </Button>
            </PopoverTrigger>
            <PopoverContent side="left" align="start" aria-label={t('inspector.gradientEditor')} className="w-fit">
              <GradientPicker value={value} apply={applyValue} />
            </PopoverContent>
          </Popover>
          {canvasEditable && (
            <Button
              variant="bare"
              size="icon-sm"
              className="size-7 flex-none rounded-row bg-sub text-ink-soft aria-pressed:bg-paper-deep aria-pressed:text-brand max-md:hidden"
              title={t('inspector.gradientCanvas')}
              aria-label={t('inspector.gradientCanvas')}
              aria-pressed={!!active}
              onClick={() => setCanvasGradientTarget(active ? null : { frameId, selector, index })}
            >
              <BlendIcon size="rail" />
            </Button>
          )}
        </div>
      )
    })
}

function GradientPicker({ value, apply }: { value: string; apply: (css: string) => void }) {
  const { locale } = useLocale()
  const { resolved } = useTheme()
  const scrub = useContext(PropertyScrubContext)
  const committed = useRef(value)
  const pending = useRef<NonNullable<typeof scrub>['onEnd'] | null>(null)
  const labels = useMemo(
    () =>
      Object.fromEntries(
        (Object.keys(defaultLabels) as (keyof Labels)[]).map((key) => [key, translateIn(locale, `gradient.${key}`)]),
      ) as Labels,
    [locale],
  )

  /* Changing targets or leaving a partially typed value ends the live preview. */
  useEffect(() => () => pending.current?.(true), [])

  function preview(next: string) {
    if (!editableGradient(next) || !CSS.supports('background-image', next)) return
    if (next === committed.current) {
      pending.current?.(true)
      pending.current = null
      return
    }
    if (scrub && !pending.current) {
      scrub.onStart()
      pending.current = scrub.onEnd
    }
    apply(next)
  }

  return (
    <ColorPicker
      defaultValue={value}
      modes={MODES}
      size="sm"
      storageKey={null}
      theme={resolved}
      labels={labels}
      shortcuts={false}
      eyeDropper={false}
      variant="inset"
      onChange={preview}
      onChangeComplete={(next) => {
        if (!pending.current) return
        pending.current(false)
        pending.current = null
        committed.current = next
      }}
    />
  )
}
