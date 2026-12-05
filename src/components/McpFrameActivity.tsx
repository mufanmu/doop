import { useShallow } from 'zustand/react/shallow'
import { useStore } from '../lib/store'
import { useT } from '../lib/i18n'
import { AgentIcon } from './AgentIcon'

export function McpFrameActivity({ frameId }: { frameId: string }) {
  const working = useStore(useShallow((state) => state.mcpWorking.filter((target) => target.frameId === frameId)))
  const t = useT()
  if (!working.length) return null
  return (
    <div data-mcp-working-frame={frameId} className="pointer-events-none absolute inset-0 select-none">
      <div className="absolute inset-0 overflow-hidden">
        <div
          className="absolute inset-x-0 top-0 [height:calc(2px/var(--zoom,1))]"
          style={{ background: working[0]?.actorColor }}
        >
          <div className="absolute inset-y-0 w-2/5 bg-gradient-to-r from-transparent via-white/80 to-transparent motion-safe:animate-[mcp-progress_1.8s_ease-in-out_infinite] motion-reduce:hidden" />
        </div>
      </div>
      <div
        role="status"
        className="absolute left-0 top-0 flex origin-top-left flex-wrap gap-1 overflow-hidden p-2"
        style={{ width: 'calc(100% * var(--zoom, 1))', transform: 'scale(calc(1 / var(--zoom, 1)))' }}
      >
        {working.map((target) => {
          const disambiguate = working.some((other) => other.id !== target.id && other.actorName === target.actorName)
          const name = disambiguate ? `${target.actorName} · ${target.id.split('/')[0]?.slice(0, 4)}` : target.actorName
          return (
            <span
              key={target.id}
              data-mcp-actor={target.actorName}
              className="inline-flex max-w-full items-center gap-1.5 truncate rounded-control px-2 py-1 text-caption font-semibold text-white shadow-ring"
              style={{ background: target.actorColor }}
            >
              <AgentIcon name={target.actorName} color="#fff" size={12} />
              <span className="truncate">{t('personal.working', { name })}</span>
            </span>
          )
        })}
      </div>
    </div>
  )
}
