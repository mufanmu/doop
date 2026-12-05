import { Monitor, Presentation, Smartphone, Tablet } from 'lucide-react'
import { placeFramePreset } from '../lib/drawing'
import { useStore } from '../lib/store'
import { useT } from '../lib/i18n'
import { cn } from '../lib/utils'
import { ChevronRightIcon, FrameIcon } from './ui/icons'
import { Panel, PanelBody, PanelClose, PanelHeader, type PanelSurface } from './ui/panel'
import { Pressable } from './ui/pressable'

const groups = [
  {
    label: 'personal.presetPhone',
    icon: Smartphone,
    presets: [
      ['iPhone 18 Pro', 402, 874],
      ['iPhone 18 Pro Max', 440, 956],
      ['iPhone Air', 420, 912],
      ['iPhone 16', 393, 852],
      ['iPhone SE', 375, 667],
      ['Google Pixel 11', 412, 924],
      ['Google Pixel 11 Pro Fold', 791, 820],
    ],
  },
  {
    label: 'personal.presetTablet',
    icon: Tablet,
    presets: [
      ['iPad mini', 744, 1133],
      ['iPad Air 11″', 820, 1180],
      ['iPad Pro 13″', 1032, 1376],
    ],
  },
  {
    label: 'personal.presetDesktop',
    icon: Monitor,
    presets: [
      ['WXGA', 1280, 800],
      ['WXGA+', 1440, 900],
      ['Full HD', 1920, 1080],
    ],
  },
  {
    label: 'personal.presetPresentation',
    icon: Presentation,
    presets: [
      ['16:9', 1920, 1080],
      ['4:3', 1200, 900],
    ],
  },
] as const

export function FramePresetsPanel({ surface, onClose }: { surface: PanelSurface; onClose?: () => void }) {
  const t = useT()
  return (
    <Panel
      surface={surface}
      data-frame-presets
      className={cn(surface === 'docked' && 'personal-properties right-0 border-l')}
    >
      <PanelHeader>
        <span className="flex items-center gap-2">
          <FrameIcon className="size-3.5 text-ink-faint" />
          {t('personal.framePresets')}
        </span>
        <PanelClose onClick={onClose ?? (() => useStore.getState().setTool('select'))} />
      </PanelHeader>
      <PanelBody className="p-2.5">
        {groups.map(({ label, icon: Icon, presets }) => (
          <details key={label} className="group">
            <summary className="flex min-h-8 cursor-pointer list-none items-center gap-2 rounded-row px-2 text-label text-ink hover:bg-paper-deep focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand [&::-webkit-details-marker]:hidden">
              <ChevronRightIcon className="size-3 text-ink-faint group-open:rotate-90" />
              <Icon className="size-3.5 text-ink-faint" aria-hidden />
              {t(label)}
            </summary>
            <ul className="my-1">
              {presets.map(([name, width, height]) => (
                <li key={name}>
                  <Pressable
                    className="flex min-h-7 w-full items-center justify-between gap-2 rounded-row py-1 pr-2 pl-6 text-left text-label text-ink-soft hover:bg-paper-deep hover:text-ink"
                    onClick={() => {
                      onClose?.()
                      void placeFramePreset(name, width, height)
                    }}
                  >
                    <span>{name}</span>
                    <span className="shrink-0 font-mono text-caption text-ink-faint">
                      {width} × {height}
                    </span>
                  </Pressable>
                </li>
              ))}
            </ul>
          </details>
        ))}
      </PanelBody>
    </Panel>
  )
}
