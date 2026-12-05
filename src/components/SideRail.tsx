import type { CSSProperties } from 'react'
import { navigate } from '../App'
import { cn } from '@/lib/utils'
import { Tooltip } from './ui/tooltip'
import { Toolbar, ToolbarButton, ToolbarControl } from './ui/toolbar'
import { offersFeedback, openFeedback } from '../lib/feedback'
import { currentMe } from '../lib/me'
import { BookOpenIcon, CommentIcon, GearIcon, HelpIcon, MegaphoneIcon, SlidersIcon } from './ui/icons'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './ui/dropdown-menu'
import { openSupportChat } from '../lib/posthog'
import { AccountMenu } from './DashShell'
import { useT } from '../lib/i18n'
import { isPersonalLocal } from '../lib/personalLocal'

const island = 'pointer-events-auto absolute z-[38]'
/* docked, both islands share one full-height column instead */
const dockedIsland = 'rounded-none bg-transparent shadow-none'

/** Inspector controls at the top, Settings, Help and the account at the foot. */
export function SideRail({
  style,
  inspectorOpen,
  inspectorAvailable,
  inspectTarget = 'frame',
  onToggleInspector,
  docked = false,
  guest = false,
}: {
  /** carries `right`, so the islands follow the panels as they open */
  style: CSSProperties
  docked?: boolean
  /** a signed-out visitor: no panels to open, no settings, no name to change */
  guest?: boolean
  inspectorOpen: boolean
  /** the properties slot has something to show: a frame, or the page itself */
  inspectorAvailable: boolean
  /** what the slot would open: the picked element, the selected frame, or the page's settings */
  inspectTarget?: 'element' | 'frame' | 'page'
  onToggleInspector: () => void
}) {
  const t = useT()
  const showInspector = inspectorAvailable && !inspectorOpen

  const islandStyle = docked ? undefined : style
  const islands = (
    <>
      {showInspector && (
        <Toolbar
          aria-label={t('canvas.canvasPanels')}
          orientation="vertical"
          className={docked ? dockedIsland : cn(island, 'top-2.5')}
          style={islandStyle}
        >
          <ToolbarControl
            label={
              inspectTarget === 'element'
                ? t('canvas.inspectElement')
                : inspectTarget === 'frame'
                  ? t('canvas.inspectFrame')
                  : t('canvas.pageSettings')
            }
            onClick={onToggleInspector}
          >
            <SlidersIcon />
          </ToolbarControl>
        </Toolbar>
      )}
      <Toolbar
        aria-label={t('shell.account')}
        orientation="vertical"
        className={cn(docked ? cn(dockedIsland, 'mt-auto') : cn(island, 'bottom-3.5'), 'gap-1.5')}
        style={islandStyle}
      >
        {!guest && (
          <ToolbarControl label={t('shell.settings')} onClick={() => navigate('/settings')}>
            <GearIcon />
          </ToolbarControl>
        )}
        <DropdownMenu>
          <Tooltip label={t('canvas.help')} side="left">
            <DropdownMenuTrigger asChild>
              <ToolbarButton
                aria-label={t('canvas.help')}
                className="data-[state=open]:bg-paper-deep data-[state=open]:text-ink"
              >
                <HelpIcon />
              </ToolbarButton>
            </DropdownMenuTrigger>
          </Tooltip>
          <DropdownMenuContent side="left" align="end" width="sm">
            {isPersonalLocal() ? (
              <DropdownMenuItem onSelect={() => navigate('/docs')}>
                <BookOpenIcon /> {t('canvas.docs')}
              </DropdownMenuItem>
            ) : (
              <>
                <DropdownMenuItem asChild>
                  <a href="/docs" target="_blank" rel="noopener noreferrer">
                    <BookOpenIcon /> {t('canvas.docs')}
                  </a>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => openSupportChat()}>
                  <CommentIcon /> {t('canvas.contactSupport')}
                </DropdownMenuItem>
              </>
            )}
            {/* read when the menu opens, by which time /api/me has answered */}
            {!guest && offersFeedback(currentMe()) && (
              <DropdownMenuItem onSelect={openFeedback}>
                <MegaphoneIcon /> {t('shell.sendFeedback')}
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
        {/* the same account menu the dashboard rail opens, rather than
            jumping straight into renaming */}
        {!guest && <AccountMenu face side="left" align="end" />}
      </Toolbar>
    </>
  )
  if (!docked) return islands
  return (
    <div
      className="pointer-events-auto absolute inset-y-0 z-[38] flex w-10 flex-col items-center border-l border-line-soft bg-surface pb-3"
      style={style}
    >
      {islands}
    </div>
  )
}
