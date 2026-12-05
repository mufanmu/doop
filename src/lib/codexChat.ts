import { create } from 'zustand'
import type { CardTarget } from '../../shared/types'
import type { ChatTurn } from './agentChat'
import { t } from './i18n'

type ToolCall = {
  type: 'tool'
  callId: string
  tool: 'read_doop_frame' | 'write_doop_frame'
  arguments: { frameId?: unknown; html?: unknown } | null
}

type CodexEvent = ToolCall | { type: 'delta'; itemId: string; text: string }
type ToolAnswer = { success: boolean; text: string }
type Channel = { onmessage: (event: CodexEvent) => void }
type Bridge = {
  Channel: new () => Channel
  invoke: <T>(command: string, args: Record<string, unknown>) => Promise<T>
}

const shell = globalThis as {
  __DOOP_CODEX_CHAT__?: boolean
  __TAURI__?: { core: Bridge }
}

export function supportsCodexChat(): boolean {
  return shell.__DOOP_CODEX_CHAT__ === true && typeof shell.__TAURI__?.core.Channel === 'function'
}

interface Conversation {
  id: string
  turns: ChatTurn[]
}

interface Running {
  key: string
  id: string
  stopping: boolean
  controller: AbortController
}

export const useCodexChat = create<{
  selected: boolean
  select: (selected: boolean) => void
  conversations: Record<string, Conversation | undefined>
  running: Running | null
}>((set) => ({
  selected: false,
  select: (selected) => set({ selected }),
  conversations: {},
  running: null,
}))

export function codexChatKey(userId: string | undefined, canvasId: string): string {
  return userId ? JSON.stringify([userId, canvasId]) : ''
}

function updateTurn({ key, id }: Running, patch: Partial<ChatTurn>) {
  useCodexChat.setState(({ conversations }) => {
    const conversation = conversations[key]
    if (!conversation) return {}
    return {
      conversations: {
        ...conversations,
        [key]: {
          ...conversation,
          turns: conversation.turns.map((turn) => (turn.id === id ? { ...turn, ...patch } : turn)),
        },
      },
    }
  })
}

function fail(text: string): ToolAnswer {
  return { success: false, text }
}

async function httpFailure(response: Response): Promise<ToolAnswer> {
  const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null
  return fail(body?.error?.message ?? `Doop answered HTTP ${response.status}.`)
}

/** Bind the native tool calls to this prompt's selection, and hold the exact
 *  ETag that went with each document the model read in this turn. */
function frameTools(
  { canvasId, userId, targets }: { canvasId: string; userId: string; targets: CardTarget[] },
  signal: AbortSignal,
  onConflict: () => void,
) {
  const allowed = new Set(targets.map((target) => target.frameId))
  const versions = new Map<string, string>()
  const conflicts = new Set<string>()
  const conflictMessage = t('panels.chatCodexConflict')
  return async ({ tool, arguments: args }: ToolCall): Promise<ToolAnswer> => {
    const frameId = args?.frameId
    if (typeof frameId !== 'string' || !allowed.has(frameId))
      return fail('This frame was not selected for the current prompt.')
    signal.throwIfAborted()
    const path = `/api/v1/frames/${encodeURIComponent(frameId)}/html`
    const headers = { 'Doop-Codex-Canvas': canvasId, 'Doop-Codex-User': userId }
    const request: RequestInit = {
      headers,
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]),
    }
    if (tool === 'read_doop_frame') {
      const response = await fetch(path, request)
      if (!response.ok) return httpFailure(response)
      const etag = response.headers.get('ETag')
      if (!etag || !/^"\d+"$/.test(etag)) return fail('Doop did not return a frame version.')
      const text = await response.text()
      versions.set(frameId, etag)
      return { success: true, text }
    }
    if (conflicts.has(frameId)) return fail(conflictMessage)
    const version = versions.get(frameId)
    const html = args?.html
    if (!version || typeof html !== 'string') return fail('Read the frame before writing its complete HTML.')
    versions.delete(frameId)
    const response = await fetch(path, {
      ...request,
      method: 'PUT',
      headers: { ...headers, 'If-Match': version, 'Content-Type': 'text/html; charset=utf-8' },
      body: html,
    })
    if (response.status === 409) {
      conflicts.add(frameId)
      onConflict()
      return fail(conflictMessage)
    }
    if (!response.ok) return httpFailure(response)
    return { success: true, text: await response.text() }
  }
}

function errorMessage(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)) || t('panels.activityTaskUnfinished')
}

async function runTurn(
  bridge: Bridge,
  run: Running,
  job: { conversationId: string; canvasId: string; userId: string; text: string; targets: CardTarget[] },
) {
  const { controller, id } = run
  const events = new bridge.Channel()
  let reply = ''
  let lastItem: string | undefined
  let problem: string | undefined
  let toolWork = Promise.resolve()
  const frameTool = frameTools(job, controller.signal, () => {
    problem = t('panels.chatCodexConflict')
    updateTurn(run, { failureReason: problem })
  })
  const interrupt = () => bridge.invoke<void>('codex_chat_stop', { id })
  const leave = () => {
    controller.abort()
    void interrupt().catch(() => {})
  }
  events.onmessage = (event) => {
    if (controller.signal.aborted) return
    if (event.type === 'delta') {
      const separator = reply && event.itemId !== lastItem ? '\n\n' : ''
      reply = (reply + separator + event.text).slice(0, 100_000)
      lastItem = event.itemId
      updateTurn(run, { reply })
      return
    }
    // A model can request several tools together. Serialize them so two writes can't share a read.
    toolWork = toolWork
      .then(async () => {
        const answer = await frameTool(event).catch((error: unknown) => fail(errorMessage(error)))
        if (!controller.signal.aborted)
          await bridge.invoke('codex_chat_tool_reply', { id, reply: { callId: event.callId, ...answer } })
      })
      .catch((error: unknown) => {
        problem ??= errorMessage(error)
        leave()
      })
  }
  window.addEventListener('pagehide', leave, { once: true })
  try {
    const result = await bridge.invoke<{ status: 'done' | 'cancelled'; reply?: string }>('codex_chat_run', {
      job: { ...job, id },
      events,
    })
    updateTurn(run, {
      state: problem ? 'failed' : result.status,
      failureReason: problem,
      ...(result.reply ? { reply: result.reply } : {}),
    })
  } catch (error) {
    updateTurn(run, { state: 'failed', failureReason: problem ?? errorMessage(error) })
  } finally {
    window.removeEventListener('pagehide', leave)
    controller.abort()
    useCodexChat.setState({ running: null })
  }
}

export function sendCodexPrompt(job: {
  canvasId: string
  userId: string
  text: string
  targets: CardTarget[]
}): boolean {
  const bridge = shell.__TAURI__?.core
  const { conversations, running } = useCodexChat.getState()
  if (!bridge || !supportsCodexChat() || running) return false
  const key = codexChatKey(job.userId, job.canvasId)
  const conversation = conversations[key] ?? { id: crypto.randomUUID(), turns: [] }
  const run = { key, id: crypto.randomUUID(), stopping: false, controller: new AbortController() }
  const turn: ChatTurn = {
    id: run.id,
    at: Date.now(),
    from: '',
    mine: true,
    text: job.text,
    agentName: 'Codex',
    state: 'working',
    streaming: true,
  }
  useCodexChat.setState({
    running: run,
    conversations: { ...conversations, [key]: { ...conversation, turns: [...conversation.turns, turn] } },
  })
  void runTurn(bridge, run, { ...job, conversationId: conversation.id })
  return true
}

export function stopCodexTurn(key: string) {
  const { running } = useCodexChat.getState()
  const bridge = shell.__TAURI__?.core
  if (!bridge || !running || running.key !== key || running.stopping) return
  useCodexChat.setState({ running: { ...running, stopping: true } })
  running.controller.abort()
  void bridge.invoke('codex_chat_stop', { id: running.id }).catch((error: unknown) => {
    updateTurn(running, { failureReason: errorMessage(error) })
  })
}
