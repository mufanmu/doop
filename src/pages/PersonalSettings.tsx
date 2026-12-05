import { useState } from 'react'
import { AgentKeys } from '../components/AgentKeys'
import { AppearanceSettings } from '../components/AppearanceSettings'
import { FontLibrary } from '../components/FontLibrary'
import { GeneralSettings } from '../components/GeneralSettings'
import { Button } from '../components/ui/button'
import { DashContent, DashHeader, DashLayout, DashMain, DashSubtitle, DashTitle } from '../components/ui/dash'
import { Tabs, TabsList, TabsTrigger } from '../components/ui/tabs'
import { AgentConnectionGuide } from '../components/AgentConnectionGuide'
import { useT } from '../lib/i18n'
import { navigate } from '../lib/navigate'

const panes = {
  general: 'settings.generalTitle',
  appearance: 'settings.appearanceTitle',
  fonts: 'settings.fontsTitle',
  agent: 'personal.agent',
} as const

type Pane = keyof typeof panes

export function PersonalSettings({ help = false }: { help?: boolean }) {
  const t = useT()
  const params = new URLSearchParams(location.search)
  const from = params.get('from')
  const back = from && /^\/c\/[\w-]+$/.test(from) ? from : '/'
  const [pane, setPane] = useState<Pane>(() => {
    const wanted = params.get('pane')
    if (wanted === 'keys') return 'agent'
    return wanted && Object.hasOwn(panes, wanted) ? (wanted as Pane) : 'general'
  })
  return (
    <DashLayout>
      <DashMain>
        <DashHeader variant="bare">
          <Button variant="ghost" onClick={() => navigate(back)}>
            {t(back === '/' ? 'settings.backToCanvases' : 'settings.backToCanvas')}
          </Button>
        </DashHeader>
        <DashContent className="mx-auto w-full max-w-4xl">
          <DashTitle>{t(help ? 'shell.helpDocs' : 'shell.settings')}</DashTitle>
          <DashSubtitle>{t('personal.localDescription')}</DashSubtitle>
          {help ? (
            <section className="mt-5 space-y-4 text-body text-ink-soft">
              <AgentConnectionGuide />
              <p>{t('personal.helpCanvas')}</p>
              <p>{t('personal.helpRecovery')}</p>
            </section>
          ) : (
            <>
              <Tabs value={pane} onValueChange={(value) => setPane(value as Pane)} className="mb-4 mt-5">
                <TabsList variant="card" className="h-auto flex-wrap">
                  {(Object.entries(panes) as [Pane, (typeof panes)[Pane]][]).map(([id, label]) => (
                    <TabsTrigger key={id} value={id}>
                      {t(label)}
                    </TabsTrigger>
                  ))}
                </TabsList>
              </Tabs>
              {pane === 'general' && <GeneralSettings />}
              {pane === 'appearance' && <AppearanceSettings />}
              {pane === 'fonts' && <FontLibrary />}
              {pane === 'agent' && (
                <>
                  <AgentConnectionGuide showSettings={false} />
                  <AgentKeys />
                  <Button asChild size="sm" className="mt-4">
                    <a href="/cli/doop.mjs" download="doop.mjs">
                      {t('personal.downloadHandoffCli')}
                    </a>
                  </Button>
                </>
              )}
            </>
          )}
        </DashContent>
      </DashMain>
    </DashLayout>
  )
}
