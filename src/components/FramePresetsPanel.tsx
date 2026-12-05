import { FileText, Images, Monitor, Presentation, Smartphone, Tablet, Watch } from 'lucide-react'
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
      ['iPhone Duo', 466, 678],
      ['iPhone Duo unfolded', 890, 626, 'personal.presetDuoUnfolded'],
      ['iPhone 17', 402, 874],
      ['iPhone Air', 420, 912],
      ['iPhone 16', 393, 852],
      ['iPhone 16 Plus', 430, 932],
      ['iPhone 16e', 390, 844],
      ['iPhone 13 mini', 375, 812],
      ['iPhone SE', 375, 667],
      ['Google Pixel 11', 412, 924],
      ['Google Pixel 11 Pro', 410, 914],
      ['Google Pixel 11 Pro XL', 448, 997],
      ['Google Pixel 11 Pro Fold', 791, 820],
    ],
  },
  {
    label: 'personal.presetTablet',
    icon: Tablet,
    presets: [
      ['iPad mini 8.3″', 744, 1133],
      ['iPad Air 11″', 820, 1180],
      ['iPad Air 13″', 1024, 1366],
      ['iPad Pro 11″', 834, 1210],
      ['iPad Pro 13″', 1032, 1376],
      ['Google Pixel Tablet', 1280, 800],
      ['Surface Pro 11', 1440, 960],
    ],
  },
  {
    label: 'personal.presetDesktop',
    icon: Monitor,
    presets: [
      ['MacBook Air', 1280, 832],
      ['MacBook Pro 14″', 1512, 982],
      ['MacBook Pro 16″', 1728, 1117],
      ['iMac 24″', 2240, 1260],
      ['Studio Display 27″', 2560, 1440],
      ['Full HD', 1920, 1080],
      ['Wireframe', 1440, 1024, 'personal.presetWireframe'],
      ['WXGA', 1280, 800],
      ['WXGA+', 1440, 900],
    ],
  },
  {
    label: 'personal.presetPresentation',
    icon: Presentation,
    presets: [
      ['Slide 16:9', 1920, 1080, 'personal.presetSlide'],
      ['Slide 4:3', 1024, 768, 'personal.presetSlide'],
    ],
  },
  {
    label: 'personal.presetSmartwatch',
    icon: Watch,
    presets: [
      ['Apple Watch Ultra 3', 211, 257],
      ['Apple Watch 46mm', 208, 248],
      ['Apple Watch 45mm', 198, 242],
      ['Apple Watch 44mm', 184, 224],
      ['Apple Watch 42mm', 187, 223],
      ['Apple Watch 41mm', 176, 215],
      ['Apple Watch 40mm', 162, 197],
    ],
  },
  {
    label: 'personal.presetPaper',
    icon: FileText,
    presets: [
      ['A4', 595, 842],
      ['A5', 420, 595],
      ['A6', 297, 420],
      ['Letter', 612, 792],
      ['Tabloid', 792, 1224],
    ],
  },
  {
    label: 'personal.presetSocial',
    icon: Images,
    presets: [
      ['X post', 1200, 675, 'personal.presetXPost'],
      ['X header', 1500, 500, 'personal.presetXHeader'],
      ['Facebook post', 1200, 630, 'personal.presetFacebookPost'],
      ['Facebook cover', 820, 312, 'personal.presetFacebookCover'],
      ['Instagram post', 1080, 1350, 'personal.presetInstagramPost'],
      ['Instagram square', 1080, 1080, 'personal.presetInstagramSquare'],
      ['Instagram story', 1080, 1920, 'personal.presetInstagramStory'],
      ['Dribbble shot', 1600, 1200, 'personal.presetDribbbleShot'],
      ['LinkedIn cover', 1584, 396, 'personal.presetLinkedInCover'],
      ['YouTube thumbnail', 1280, 720, 'personal.presetYouTubeThumbnail'],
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
            <summary className="flex min-h-7 cursor-pointer list-none items-center gap-2 rounded-row px-2 text-label text-ink hover:bg-paper-deep focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand [&::-webkit-details-marker]:hidden">
              <ChevronRightIcon className="size-3 text-ink-faint group-open:rotate-90" />
              <Icon className="size-3.5 text-ink-faint" aria-hidden />
              {t(label)}
            </summary>
            <ul className="my-1">
              {presets.map(([name, width, height, label]) => {
                const title =
                  label === 'personal.presetSlide'
                    ? t(label, { ratio: name.slice('Slide '.length) })
                    : label
                      ? t(label)
                      : name
                return (
                  <li key={name}>
                    <Pressable
                      className="flex min-h-7 w-full items-center justify-between gap-2 rounded-row py-1 pr-2 pl-6 text-left text-label text-ink-soft hover:bg-paper-deep hover:text-ink"
                      onClick={() => {
                        onClose?.()
                        void placeFramePreset(title, width, height)
                      }}
                    >
                      <span>{title}</span>
                      <span className="shrink-0 font-mono text-caption text-ink-faint">
                        {width} × {height}
                      </span>
                    </Pressable>
                  </li>
                )
              })}
            </ul>
          </details>
        ))}
      </PanelBody>
    </Panel>
  )
}
