import { useRef, useState } from 'react'
import { useLocale } from '../lib/i18n'
import { shaderCatalog, shaderGroups } from '../lib/shaders/catalogData'
import { addShader } from '../lib/shaders/edits'
import { translateShader } from '../lib/shaders/labels'
import { Button } from './ui/button'
import { SparkIcon, XIcon } from './ui/icons'
import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from './ui/popover'
import { ToolbarButton } from './ui/toolbar'

export function ShaderLibrary() {
  const { locale } = useLocale()
  const [open, setOpen] = useState(false)
  const [adding, setAdding] = useState(false)
  const panel = useRef<HTMLDivElement>(null)
  const title = translateShader(locale, 'Shader library')

  return (
    <Popover open={open} onOpenChange={(next) => (!next || !adding) && setOpen(next)}>
      <PopoverTrigger asChild>
        <ToolbarButton aria-label={title} title={title} aria-pressed={open} aria-disabled={adding} aria-busy={adding}>
          <SparkIcon />
        </ToolbarButton>
      </PopoverTrigger>
      <PopoverContent
        ref={panel}
        side="right"
        align="center"
        sideOffset={12}
        aria-label={title}
        data-shader-library
        className="w-[min(584px,calc(100vw-80px))] overflow-hidden"
        onEscapeKeyDown={(event) => event.stopPropagation()}
        onOpenAutoFocus={(event) => {
          const firstEffect = panel.current?.querySelector<HTMLElement>('[data-shader-tile]')
          if (!firstEffect) return
          event.preventDefault()
          firstEffect.focus({ preventScroll: true })
        }}
      >
        <header className="flex h-11 items-center justify-between border-b border-line-soft px-3.5">
          <h2 className="flex items-center gap-2 text-copy font-medium">
            <SparkIcon size="rail" />
            {title}
          </h2>
          <PopoverClose asChild>
            <Button variant="bare" size="icon-sm" aria-label={translateShader(locale, 'Close library')}>
              <XIcon size="rail" />
            </Button>
          </PopoverClose>
        </header>
        <div className="max-h-[min(575px,calc(var(--radix-popover-content-available-height)-44px))] overflow-y-auto overscroll-contain">
          {shaderGroups.map((group) => (
            <section key={group.name} className="border-b border-line-soft px-3.5 pt-3.5 pb-3 last:border-0">
              <h3 className="mb-2.5 text-label font-medium text-ink-soft">{translateShader(locale, group.name)}</h3>
              <div className="grid grid-cols-4 gap-x-3 gap-y-2.5">
                {group.ids.map((id) => {
                  const name = shaderCatalog[id].name
                  return (
                    <Button
                      key={id}
                      variant="bare"
                      size="inline"
                      className="group min-w-0 flex-col items-stretch gap-1.25 whitespace-normal text-left focus-visible:ring-brand/50"
                      data-shader-tile={id}
                      title={name}
                      onClick={() => {
                        setOpen(false)
                        setAdding(true)
                        void addShader(id).finally(() => setAdding(false))
                      }}
                    >
                      <img
                        src={`/shaders/previews/${id}.webp`}
                        alt=""
                        decoding="async"
                        style={id === 'heatmap' ? { objectViewBox: 'inset(3.5%)' } : undefined}
                        className="aspect-4/3 w-full rounded-tag bg-paper-deep object-cover ring-inset group-hover:ring-2 group-hover:ring-brand/60"
                      />
                      <span className="min-h-4 truncate text-caption font-normal text-ink">
                        {translateShader(locale, name)}
                      </span>
                    </Button>
                  )
                })}
              </div>
            </section>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  )
}
