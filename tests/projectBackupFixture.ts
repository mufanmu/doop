import sharp from 'sharp'
import type { ComponentDef } from '../shared/components.ts'
import type { CustomFont } from '../shared/fonts.ts'
import type { Canvas, ElementComment, Frame, FrameVersionInfo, MemoryReference } from '../shared/types.ts'
import type { Client } from './harness.ts'

type ProjectClient = Pick<Client, 'req' | 'get' | 'post' | 'put' | 'patch'>

export async function json<T>(request: Promise<Response>): Promise<T> {
  const response = await request
  const body = await response.text()
  if (!response.ok) throw new Error(`${response.status} ${response.url}\n${body}`)
  return JSON.parse(body) as T
}

export async function seedBackupProject(client: ProjectClient, fontFile: Uint8Array, fontName: string) {
  const canvas = await json<Canvas>(client.post('/api/canvases', { name: '交接清单 · 项目备份样例' }))
  const path = `/api/canvases/${canvas.id}`
  const first = canvas.pages![0]!.id
  const second = 'handoff-finished'
  await json(
    client.put(`${path}/pages`, {
      pages: [
        { ...canvas.pages![0]!, name: '待交接' },
        { id: second, name: '已交接' },
      ],
      expectedPages: canvas.pages,
    }),
  )
  await json(client.put(`${path}/token-themes`, { themes: ['night'] }))
  await json(
    client.post(`${path}/tokens`, {
      tokens: [
        { name: '--handoff-surface', type: 'color', value: '#fff3db', themes: { night: '#172940' } },
        { name: '--handoff-ink', type: 'color', value: '#12243a', themes: { night: '#eef5ff' } },
        { name: '--handoff-primary', type: 'color', value: '#17624f', themes: { night: '#a6e7c7' } },
        { name: '--handoff-accent', type: 'color', value: 'var(--handoff-primary)' },
        { name: '--handoff-gap', type: 'spacing', value: '12px' },
      ],
    }),
  )
  const font = await json<CustomFont>(
    client.req('/api/fonts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', 'X-File-Name': fontName },
      body: new Uint8Array(fontFile),
    }),
  )
  async function picture(background: string) {
    /* Original bitmap deliberately smaller than the artboard. It stays editable as an image. */
    const bytes = await sharp({ create: { width: 208, height: 118, channels: 3, background } })
      .composite([
        {
          input: Buffer.from(
            '<svg width="208" height="118"><circle cx="145" cy="42" r="27" fill="#FFF3DB"/><path d="M0 118L62 45l38 37 42-21 66 57Z" fill="#172940"/></svg>',
          ),
        },
      ])
      .png()
      .toBuffer()
    const asset = await json<{ url: string }>(
      client.req(`${path}/assets`, {
        method: 'POST',
        headers: { 'Content-Type': 'image/png' },
        body: new Uint8Array(bytes),
      }),
    )
    return { url: asset.url, bytes, key: new URL(asset.url).pathname.split('/').at(-1)! }
  }
  const current = await picture('#71C7A7')
  const historical = await picture('#E9A878')
  await json(
    client.post(`${path}/components`, {
      name: 'Task Row',
      html: '<div class="handoff-row" style="display:flex;gap:10px;align-items:center;border:1px solid currentColor;border-radius:10px;padding:10px 12px;color:var(--handoff-accent)"><span aria-hidden="true">◆</span><b data-doop-prop="label">核对文字</b></div>',
    }),
  )
  const [component] = await json<ComponentDef[]>(client.get(`${path}/components`))
  await json(client.patch(`${path}/components/${component!.id}`, { find: '核对文字', replace: '核对字号' }))

  const document = (title: string, asset: string, theme = '') => `<!doctype html>
<html lang="zh-CN"${theme ? ` data-doop-theme="${theme}"` : ''}><head><style>
*{box-sizing:border-box}body{margin:0;padding:28px 30px;background:var(--handoff-surface);color:var(--handoff-ink);font:16px/1.4 system-ui,sans-serif}
h1{margin:0 0 4px;font-size:32px;line-height:1.2}p{margin:0 0 20px}.items{display:flex;gap:var(--handoff-gap);align-items:stretch}.items>div{flex:1}
.asset{display:block;width:208px;height:118px;object-fit:cover;margin-top:18px;border-radius:12px}.serial{font-family:"${font.family}",monospace;letter-spacing:.12em;font-size:18px;line-height:1.5}
</style></head><body><main><h1 data-doop-id="hdh01a">${title}</h1><p>在交接前确认文字、素材和状态。</p><div class="items"><doop-use component="Task Row" label="核对字号"></doop-use><doop-use component="Task Row" label="归档图片"></doop-use></div><img class="asset" src="${asset}" width="208" height="118" alt="原创山景色块"><p class="serial">DOOP 012345</p></main></body></html>`

  const work = await json<Frame>(
    client.post(`${path}/frames`, {
      pageId: first,
      name: '待交接 · 工作版',
      width: 620,
      height: 360,
      html: document('交接清单 · 草稿', historical.url),
    }),
  )
  await json(
    client.post(`/api/frames/${work.id}/append`, {
      html_chunk: document('交接清单', current.url),
      start: true,
      done: true,
    }),
  )
  const done = await json<Frame>(
    client.post(`${path}/frames`, {
      pageId: second,
      name: '已交接 · 夜间模式',
      width: 620,
      height: 360,
      html: document('交接已完成', current.url, 'night'),
    }),
  )
  await json(client.put(`${path}/pages/${first}/flow-start`, { frameId: work.id }))
  const comment = await json<ElementComment>(
    client.post(`/api/frames/${work.id}/comments`, {
      elementId: 'hdh01a',
      selector: 'body > main > h1',
      text: '请保留这个标题的字号和换行。',
    }),
  )
  const reply = await json<ElementComment>(client.post(`/api/comments/${comment.id}/replies`, { text: '复核通过。' }))
  const reference = await json<MemoryReference>(client.post(`${path}/references`, { frameId: done.id }))
  await json(client.put(`${path}/guidelines/handoff`, { markdown: '# 交接\n核对标题和素材。' }))
  await json(client.put(`${path}/guidelines/handoff`, { markdown: '# 交接\n保留夜间模式、确认原始图片。' }))
  const versions = await json<FrameVersionInfo[]>(client.get(`/api/frames/${work.id}/versions`))
  if (!versions.length) throw new Error('The sample must contain a saved artboard version.')
  return {
    canvas: await json<Canvas>(client.get(path)),
    work,
    done,
    component: component!,
    current,
    historical,
    font,
    comment,
    reply,
    reference,
    versions,
  }
}
