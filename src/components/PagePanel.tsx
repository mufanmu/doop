import { useLayoutEffect, type CSSProperties } from 'react'
import { formatColor, parseColor } from '@orshot/colorshot'
import { Palette, Pipette } from 'lucide-react'
import { canvasPages } from '../../shared/pages'
import { normalizePageBackground, pageBackground } from '../../shared/pageBackground'
import { resolveToken, sortTokens, tokenLabel } from '../../shared/designTokens'
import { canPickColor, sampleScreenColor } from '../lib/actions/edits'
import { PERSONAL_PAGE_DEFAULT } from '../lib/paper'
import { isPersonalLocal } from '../lib/personalLocal'
import { useStore } from '../lib/store'
import { setPageBackground } from '../lib/pageEdits'
import { useTheme } from '../lib/theme'
import { cn } from '../lib/utils'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './ui/dropdown-menu'
import { Panel, PanelClose, PanelHeader, type PanelSurface } from './ui/panel'
import { ColorField } from './ui/property-field'
import { PageIcon } from './ui/icons'
import { Pressable } from './ui/pressable'
import { useT } from '@/lib/i18n'

/** The canvas color behind the page's frames, shown while nothing is selected. */
export function PagePanel({
  surface = 'floating',
  className,
  style,
  persistent = false,
}: {
  surface?: PanelSurface
  className?: string
  style?: CSSProperties
  persistent?: boolean
}) {
  const t = useT()
  const canvas = useStore((s) => s.canvas)
  const activePageId = useStore((s) => s.activePageId)
  const setOpen = useStore((s) => s.setPagePanelOpen)
  const setPreview = useStore((s) => s.setPageBackgroundPreview)
  const { resolved } = useTheme()
  const personal = isPersonalLocal()
  const pages = canvas ? canvasPages(canvas) : []
  const page = pages.find((p) => p.id === activePageId) ?? pages[0]
  const background = pageBackground(page)
  // A new saved color replaces the native input, so discard its preview too.
  useLayoutEffect(() => () => setPreview(null), [canvas?.id, page?.id, background, setPreview])
  if (!canvas || !page) return null
  const tokens = canvas.tokens ?? []
  const colors = personal
    ? sortTokens(tokens.filter((token) => token.type === 'color')).flatMap((token) => {
        const value = resolveToken(tokens, token.name)
        const parsed = value && parseColor(value)
        const color = parsed && normalizePageBackground(formatColor(parsed.color, 'hex'))
        return color ? [{ name: tokenLabel(token.name), color }] : []
      })
    : []

  const paint = async (color: string | null) => {
    try {
      await setPageBackground(canvas, page.id, color)
    } catch {
      if (useStore.getState().canvas?.id === canvas.id)
        useStore.getState().pushNotice(t('inspector.pageBackgroundFailed'))
    }
  }

  return (
    <Panel
      surface={surface}
      className={cn(
        surface === 'floating' && 'top-2.5 bottom-3.5 w-[244px] transition-[right] duration-150',
        surface === 'docked' && 'w-[244px] border-l',
        className,
      )}
      style={style}
    >
      {!persistent && (
        <PanelHeader className="pl-2.5">
          <span className="flex min-w-0 flex-1 items-center gap-1.5 text-label text-ink">
            <PageIcon size="rail" className="flex-none text-ink-faint" />
            <span className="truncate">{page.name}</span>
          </span>
          <PanelClose onClick={() => setOpen(false)} />
        </PanelHeader>
      )}
      <section
        data-property-section
        data-page-background={personal ? '' : undefined}
        className="border-b border-line-soft px-3 py-2"
      >
        <h3 className="mb-1.5 flex h-5 items-center text-label font-normal text-ink-soft">
          {t('inspector.pageBackground')}
        </h3>
        <div className="flex min-w-0 gap-1">
          <div className="flex min-w-0 flex-1" onKeyDown={(e) => e.stopPropagation()}>
            <ColorField
              key={page.id}
              label={t('inspector.pageBackground')}
              value={background}
              fallbackValue={personal ? PERSONAL_PAGE_DEFAULT[resolved] : undefined}
              trailing={personal && <span className="pointer-events-none pr-1 font-sans text-ink-soft">100%</span>}
              commitPickerOnChange
              onPickerPreview={(color) => setPreview(color ? { canvasId: canvas.id, pageId: page.id, color } : null)}
              onCommit={(color) => void paint(color)}
            />
          </div>
          {personal && (
            <div className="flex flex-none">
              <DropdownMenu modal={false}>
                <DropdownMenuTrigger asChild>
                  <Pressable
                    layout="inline"
                    data-page-color-action
                    className="size-6 justify-center rounded-row text-ink-soft hover:bg-paper-deep hover:text-ink"
                    aria-label={t('personal.pageColorFromToken')}
                    title={t('personal.pageColorFromToken')}
                  >
                    <Palette className="size-3.5" aria-hidden />
                  </Pressable>
                </DropdownMenuTrigger>
                <DropdownMenuContent width="md" aria-label={t('personal.pageColorFromToken')}>
                  {colors.length === 0 && (
                    <DropdownMenuItem disabled>{t('personal.pageColorNoTokens')}</DropdownMenuItem>
                  )}
                  {colors.map(({ name, color }) => (
                    <DropdownMenuItem key={name} onSelect={() => void paint(color)}>
                      <span
                        aria-hidden
                        className="size-3.5 flex-none rounded-row border border-line"
                        style={{ backgroundColor: color }}
                      />
                      <span className="min-w-0 flex-1 truncate">{name}</span>
                      <span className="font-mono text-caption text-ink-faint">{color.toUpperCase()}</span>
                    </DropdownMenuItem>
                  ))}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem disabled={background === null} onSelect={() => void paint(null)}>
                    {t('personal.pageColorReset')}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              <Pressable
                layout="inline"
                data-page-color-action
                className="size-6 justify-center rounded-row text-ink-soft hover:bg-paper-deep hover:text-ink disabled:cursor-default disabled:opacity-40"
                aria-label={t('personal.pageColorEyedropper')}
                title={t('personal.pageColorEyedropper')}
                disabled={!canPickColor()}
                onClick={async () => {
                  const color = await sampleScreenColor()
                  if (color) await paint(color)
                }}
              >
                <Pipette className="size-3.5" aria-hidden />
              </Pressable>
            </div>
          )}
        </div>
      </section>
    </Panel>
  )
}
