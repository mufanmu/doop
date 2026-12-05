import { AsyncLocalStorage } from 'node:async_hooks'
import type { Actor, Frame, ServerMessage } from '../shared/types.ts'
import type { McpWorkingTarget, McpWorkOutcome } from '../shared/mcpWork.ts'
import { mcpActivityMessage } from '../shared/mcpWork.ts'
import { finishPersonalStream, recordAgentActivity } from './actions.ts'
import { afterCommit, detached } from './journal.ts'

const BETWEEN_WRITES_MS = 15_000
const MAX_WRITE_MS = 120_000

type Target = {
  canvasId: string
  actor: Actor
  tool: string
  frameId: string
  calls: Set<McpWorkCall>
  timeout: ReturnType<typeof setTimeout>
}

type McpWorkCall = {
  session: McpWorkSession
  tool: string
  targets: Set<Target>
  stopped: boolean
}

const calling = new AsyncLocalStorage<McpWorkCall>()
const sessions = new Set<McpWorkSession>()
let send: (canvasId: string, message: ServerMessage) => void = () => {}

export function wireMcpWork(broadcast: typeof send) {
  send = broadcast
}

export function activeMcpWork(canvasId: string): McpWorkingTarget[] {
  return [...sessions].flatMap((session) => session.targetsFor(canvasId))
}

function note(target: Pick<Target, 'canvasId' | 'tool' | 'actor' | 'frameId'>, outcome: McpWorkOutcome) {
  /* Jobs are transient; their observed outcomes reuse the persisted activity feed. */
  detached(() =>
    recordAgentActivity(target.canvasId, target.actor, mcpActivityMessage(outcome, target.tool), target.frameId),
  )
}

export class McpWorkSession {
  readonly id: string
  readonly label: string
  private readonly targets = new Map<string, Target>()
  private readonly calls = new Map<unknown, McpWorkCall>()
  private closed = false

  constructor(id: string, label: string) {
    this.id = id
    this.label = label
    sessions.add(this)
  }

  async run<T>(requestId: unknown, tool: string, work: () => Promise<T>): Promise<T> {
    const call = { session: this, tool, targets: new Set<Target>(), stopped: false }
    this.calls.set(requestId, call)
    try {
      return await calling.run(call, work)
    } finally {
      this.calls.delete(requestId)
    }
  }

  start(canvasId: string, frameId: string, actor: Actor, call: McpWorkCall): Target | undefined {
    if (this.closed || call.stopped) return
    let target = this.targets.get(frameId)
    if (!target) {
      target = {
        canvasId,
        frameId,
        actor,
        tool: call.tool,
        calls: new Set(),
        timeout: this.timer(frameId, MAX_WRITE_MS),
      }
      this.targets.set(frameId, target)
    }
    target.actor = actor
    target.tool = call.tool
    target.calls.add(call)
    call.targets.add(target)
    this.extend(target, MAX_WRITE_MS)
    send(canvasId, { type: 'mcp:working', target: this.wire(target) })
    return target
  }

  saved(target: Target, call: McpWorkCall) {
    if (this.targets.get(target.frameId) !== target || call.stopped) return
    target.calls.delete(call)
    note({ ...target, tool: call.tool }, 'saved')
    this.extend(target, target.calls.size ? MAX_WRITE_MS : BETWEEN_WRITES_MS)
  }

  failed(target: Target, call: McpWorkCall) {
    if (this.targets.get(target.frameId) !== target || call.stopped) return
    target.calls.delete(call)
    note({ ...target, tool: call.tool }, 'failed')
    if (!target.calls.size) this.finishTarget(target)
  }

  cancel(requestId: unknown) {
    const call = this.calls.get(requestId)
    if (!call || call.stopped) return
    call.stopped = true
    for (const target of call.targets) {
      if (this.targets.get(target.frameId) !== target || !target.calls.delete(call)) continue
      note({ ...target, tool: call.tool }, 'stopped')
      if (!target.calls.size) this.finishTarget(target)
    }
  }

  finish(canvasId: string, frameIds?: string[]) {
    for (const target of this.targets.values()) {
      if (target.canvasId === canvasId && (!frameIds || frameIds.includes(target.frameId))) {
        this.finishTarget(target, 'finished')
      }
    }
  }

  interrupt(outcome: 'stopped' | 'disconnected') {
    for (const call of this.calls.values()) call.stopped = true
    for (const target of this.targets.values()) this.finishTarget(target, outcome)
  }

  close(outcome: 'stopped' | 'disconnected') {
    if (this.closed) return
    this.closed = true
    this.interrupt(outcome)
    sessions.delete(this)
  }

  targetsFor(canvasId: string) {
    return [...this.targets.values()]
      .filter((target) => target.canvasId === canvasId)
      .map((target) => this.wire(target))
  }

  private wire(target: Target): McpWorkingTarget {
    return {
      id: `${this.id}/${target.frameId}`,
      frameId: target.frameId,
      actorName: target.actor.name,
      actorColor: target.actor.color,
      tool: target.tool,
    }
  }

  private finishTarget(target: Target, outcome?: McpWorkOutcome) {
    clearTimeout(target.timeout)
    this.targets.delete(target.frameId)
    send(target.canvasId, { type: 'mcp:finished', id: this.wire(target).id })
    detached(() => finishPersonalStream(target.frameId, target.actor))
    if (outcome) note(target, outcome)
  }

  private timer(frameId: string, ms: number) {
    return setTimeout(() => {
      const target = this.targets.get(frameId)
      if (target) this.finishTarget(target, target.calls.size ? 'stopped' : undefined)
    }, ms).unref()
  }

  private extend(target: Target, ms: number) {
    clearTimeout(target.timeout)
    target.timeout = this.timer(target.frameId, ms)
  }
}

/** Called across the real canvas write boundary, after the MCP tool has
 * checked access. A create acquires a target only when its new ID commits. */
export function observeMcpFrameWrite(canvasId: string, frameId: string | undefined, actor: Actor) {
  const call = calling.getStore()
  if (!call || call.stopped || actor.kind !== 'agent') return
  const { session } = call
  const target = frameId ? session.start(canvasId, frameId, actor, call) : undefined
  return {
    success(created?: Frame) {
      afterCommit(() => {
        const active = target ?? (created && session.start(canvasId, created.id, actor, call))
        if (active) session.saved(active, call)
      })
    },
    failure() {
      if (target) session.failed(target, call)
    },
  }
}
