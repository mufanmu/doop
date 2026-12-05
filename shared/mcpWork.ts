export type McpWorkOutcome = 'saved' | 'finished' | 'failed' | 'stopped' | 'disconnected'

export interface McpWorkingTarget {
  id: string
  frameId: string
  actorName: string
  actorColor: string
  tool: string
}

const activityPattern = /^\[mcp:(saved|finished|failed|stopped|disconnected):([a-z_]+)\]$/

export function mcpActivityMessage(outcome: McpWorkOutcome, tool: string) {
  return `[mcp:${outcome}:${tool}]`
}

export function readMcpActivity(message: string) {
  const match = activityPattern.exec(message)
  return match ? { outcome: match[1] as McpWorkOutcome, tool: match[2]! } : undefined
}
