import { navigate } from '../lib/navigate'
import { useT } from '../lib/i18n'
import { Button } from './ui/button'
import { CodeBlock } from './ui/code-block'

export function AgentConnectionGuide({ canvasId, showSettings = true }: { canvasId?: string; showSettings?: boolean }) {
  const t = useT()
  const params = new URLSearchParams({ pane: 'agent' })
  if (canvasId) params.set('from', `/c/${canvasId}`)
  return (
    <div className="space-y-2.5">
      <h2 className="text-body font-medium text-ink">{t('personal.connectTitle')}</h2>
      <p className="text-caption leading-relaxed text-ink-soft">{t('personal.connectDescription')}</p>
      <CodeBlock text={`${location.origin}/mcp`} />
      {canvasId && <CodeBlock text={`${location.origin}/c/${canvasId}`} />}
      {showSettings && (
        <Button size="sm" onClick={() => navigate(`/settings?${params}`)}>
          {t('personal.connectionSettings')}
        </Button>
      )}
    </div>
  )
}
