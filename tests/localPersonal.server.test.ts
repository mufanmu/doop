import { once } from 'node:events'
import { afterEach, expect, it } from 'vitest'
import WebSocket from 'ws'
import { Client as McpClient } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { ActivityItem, ServerMessage } from '../shared/types.ts'
import { Client, startServer, type Server } from './harness.ts'

const local = { DOOP_LOCAL_PERSONAL: 'true' }
let server: Server | undefined

afterEach(async () => {
  await server?.stop()
  server = undefined
})

it('opens and reopens an owner-only workspace without an account', async () => {
  const clean = { ...local, DOOP_DATA_DIR: 'personal-data' }
  server = await startServer(clean)
  let person = new Client(server)
  expect(await (await person.get('/api/canvases')).json()).toEqual([])
  expect((await person.post('/api/auth/sign-in/email', {})).status).toBe(404)
  expect((await person.req('/api/agent-keys', { headers: { Origin: 'https://foreign.invalid' } })).status).toBe(403)

  const { id: canvasId } = await (await person.post('/api/canvases', { name: 'Offline workspace' })).json()
  expect(
    (await person.post(`/api/canvases/${canvasId}/frames`, { name: 'Design', html: '<h1>Saved locally</h1>' })).ok,
  ).toBe(true)
  const { user } = await (await person.get('/api/auth/get-session')).json()
  expect(await person.joinWs(canvasId)).toEqual({ kind: 'init' })
  await server.stop({ keepData: true })
  server = await startServer(clean, server.dataDir)
  person = new Client(server)
  expect((await (await person.get('/api/auth/get-session')).json()).user.id).toBe(user.id)
  expect(await (await person.get(`/api/canvases/${canvasId}`)).text()).toContain('Saved locally')
}, 45_000)

it('keeps separate owners out of a fresh workspace and can recover one confirmed owner', async () => {
  server = await startServer({ REQUIRE_EMAIL_VERIFICATION: 'false' })
  const alice = await new Client(server).signUp('alice@local.test', 'Alice')
  const bob = await new Client(server).signUp('bob@local.test', 'Bob')
  const { user: owner } = await (await alice.get('/api/auth/get-session')).json()
  const { id: aliceId } = await (await alice.post('/api/canvases', { name: 'Alice design' })).json()
  const { id: bobId } = await (await bob.post('/api/canvases', { name: 'Bob design' })).json()
  await server.stop({ keepData: true })
  server = await startServer({ ...local, DOOP_LOCAL_OWNER_ID: owner.id }, server.dataDir)
  const person = new Client(server)
  const list = await (await person.get('/api/canvases')).json()
  expect(list.map((canvas: { id: string }) => canvas.id)).toContain(aliceId)
  expect(list.map((canvas: { id: string }) => canvas.id)).not.toContain(bobId)
  expect((await person.get(`/api/canvases/${bobId}`)).status).toBe(403)
  expect(await person.joinWs(bobId)).toEqual({ kind: 'closed', code: 4403 })
}, 45_000)

it('follows committed MCP writes on the same target and clears only the working client', async () => {
  server = await startServer(local)
  const person = new Client(server)
  const { id: canvasId } = await (await person.post('/api/canvases', { name: 'MCP' })).json()
  const { id: frameId } = await (
    await person.post(`/api/canvases/${canvasId}/frames`, { name: 'Target', html: '<h1>Before</h1><p>Two clients</p>' })
  ).json()
  const events: ServerMessage[] = []
  const socket = new WebSocket(`ws://127.0.0.1:${server.port}/ws`)
  const changed = () => events.filter((event) => event.type === 'mcp:working' || event.type === 'mcp:finished')
  socket.on('message', (raw) => events.push(JSON.parse(String(raw)) as ServerMessage))
  await once(socket, 'open')
  socket.send(JSON.stringify({ type: 'join', canvasId, clientId: 'personal-test', name: 'Observer', kind: 'user' }))
  await expect.poll(() => events.find((event) => event.type === 'init')).toBeDefined()

  async function connect(name: string) {
    const { secret } = await (await person.post('/api/agent-keys', { name })).json()
    const client = new McpClient({ name, version: '1.0.0' })
    const transport = new StreamableHTTPClientTransport(new URL('/mcp', server!.base), {
      requestInit: { headers: { Authorization: `Bearer ${secret}` } },
    })
    await client.connect(transport)
    return client
  }

  const alpha = await connect('Alpha')
  const beta = await connect('Beta')
  const edit = (client: McpClient, agent_name: string, old_str: string, new_str: string) =>
    client.callTool({ name: 'edit_frame_html', arguments: { frame_id: frameId, agent_name, old_str, new_str } })
  try {
    expect(changed()).toEqual([])
    expect((await edit(alpha, 'Alpha', 'Before', 'Alpha edited')).isError).toBeFalsy()
    expect((await edit(beta, 'Beta', 'Two clients', 'Beta edited')).isError).toBeFalsy()
    await expect.poll(() => changed().length).toBe(2)
    const [a, b] = changed()
    if (a?.type !== 'mcp:working' || b?.type !== 'mcp:working') throw new Error('expected two working clients')
    expect(a.target.frameId).toBe(frameId)
    expect(b.target.frameId).toBe(frameId)
    expect(a.target.id).not.toBe(b.target.id)

    await alpha.callTool({ name: 'finish_working_on_frames', arguments: { canvas_id: canvasId, frame_ids: [frameId] } })
    await expect.poll(() => changed().at(-1)).toEqual({ type: 'mcp:finished', id: a.target.id })
    expect((await edit(beta, 'Beta', 'Missing text', 'No edit')).isError).toBe(true)
    await expect.poll(() => changed().at(-1)).toEqual({ type: 'mcp:finished', id: b.target.id })

    expect((await edit(beta, 'Beta', 'Beta edited', 'Retained after disconnect')).isError).toBeFalsy()
    await expect.poll(() => changed().at(-1)?.type).toBe('mcp:working')
    await beta.close()
    await expect.poll(() => changed().at(-1)).toEqual({ type: 'mcp:finished', id: b.target.id })
    const notes = () => events.flatMap((event) => (event.type === 'activity' ? [event.item] : []))
    expect(notes().map((item: ActivityItem) => item.message)).toContain('[mcp:failed:edit_frame_html]')
    expect(notes().map((item: ActivityItem) => item.message)).toContain('[mcp:disconnected:edit_frame_html]')
    expect(await (await person.get(`/api/canvases/${canvasId}`)).text()).toContain('Retained after disconnect')
  } finally {
    await Promise.all([alpha.close(), beta.close()])
    socket.terminate()
  }
}, 45_000)
