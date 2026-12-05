import { execFile } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import type { Browser, Page } from 'puppeteer-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Written } from '../cli/doop/api.ts'
import { type Manifest } from '../cli/doop/handoffPackage.ts'
import { hashOf } from '../cli/doop/project.ts'
import { launchBrowser } from '../server/screenshot.ts'
import { HANDOFF_WIDTHS } from '../shared/developerHandoff.ts'
import { Client, startServer, type Server } from './harness.ts'

const run = promisify(execFile)
const fixture = resolve('tests/fixtures/developer-handoff')
const fontBytes = readFileSync('ios/Doop/Fonts/Inter.ttf')
const licenseFile = resolve('src/assets/fonts/inter-LICENSE.txt')
const css = `
:root { --ink:#202a42 }
* { box-sizing:border-box }
body { margin:0;padding:24px;color:var(--ink);background:#eef0f5;font:15px/1.5 "PingFang SC","Microsoft YaHei",sans-serif }
main { background:#fff;max-width:640px;margin:auto;padding:24px;border-radius:12px }
header { border-radius:8px;padding:16px;color:white;background:linear-gradient(115deg,var(--color-handoff),#4c68a0) }
h1 { margin:0;font-size:28px }
.list { display:flex;gap:var(--spacing-handoff);margin-top:16px }
button.task-row { flex:1;display:flex;gap:8px;align-items:center;text-align:left;font:inherit;border-radius:8px;border:1px solid #b9c2d2;padding:12px;background:white;color:var(--ink) }
button[aria-pressed=true] { background:#e8edf7 }
svg { width:20px;height:20px;flex:none;stroke:var(--color-handoff);fill:none;stroke-width:2 }
small { display:block;color:#43506a }
.latin-face { font:600 15px "Inter",sans-serif }
@media(max-width:520px) { .list { flex-direction:column } }
`
const component = `<button type="button" class="task-row" aria-pressed="false" data-doop-prop="aria-pressed:done"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12h6l3-7 3 14 3-7h3"/></svg><span><b data-doop-prop="label">字号核对</b><small data-doop-prop="status">待交接</small></span></button>`

interface Artboard {
  id: string
  pageId: string
  updatedAt: number
  html: string
  approval?: { status: string }
}

async function jsonResponse<T>(response: Response): Promise<T> {
  const body = await response.text()
  expect(response.ok, `${response.status}: ${body.slice(0, 400)}`).toBe(true)
  return JSON.parse(body) as T
}

function manifest(path: string): Manifest {
  return JSON.parse(readFileSync(join(path, 'handoff.json'), 'utf8')) as Manifest
}

function treeHashes(dir: string): Record<string, string> {
  return Object.fromEntries(
    readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => {
        const path = join(entry.parentPath, entry.name)
        return [path.slice(dir.length + 1), hashOf(readFileSync(path))]
      }),
  )
}

async function offlinePage(browser: Browser) {
  const session = await browser.createBrowserContext()
  const page = await session.newPage()
  await page.setViewport({ width: 1180, height: 780, deviceScaleFactor: 1 })
  await page.setOfflineMode(true)
  const requests: string[] = []
  const errors: string[] = []
  page.on('request', (request) => {
    if (/^https?:/i.test(request.url())) requests.push(request.url())
  })
  page.on('pageerror', (error) => errors.push(String(error)))
  return { page, session, requests, errors }
}

async function openFile(page: Page, path: string) {
  await page.goto(pathToFileURL(path).href, { waitUntil: 'load' })
}

async function checkPreview(browser: Browser, bundle: string, dest: string, threshold: number, label: string) {
  const { page, session, requests, errors } = await offlinePage(browser)
  const measurements: Record<string, unknown>[] = []
  try {
    await openFile(page, join(bundle, 'index.html'))
    await page.waitForFunction(() => document.querySelector('iframe')?.contentDocument?.querySelector('.list'))
    for (const width of HANDOFF_WIDTHS) {
      await page.click(`[data-width="${width}"]`)
      await page.waitForFunction((w) => document.querySelector('iframe')?.contentWindow?.innerWidth === w, {}, width)
      const result = await page.$eval('iframe', async (viewer) => {
        const doc = viewer.contentDocument!
        await doc.fonts.ready
        return {
          width: viewer.contentWindow!.innerWidth,
          direction: viewer.contentWindow!.getComputedStyle(doc.querySelector('.list')!).flexDirection,
          root: doc.querySelector('main')!.getBoundingClientRect().width,
          fits: doc.documentElement.scrollWidth === viewer.contentWindow!.innerWidth,
          heading: doc.querySelector('h1')!.textContent,
          labels: [...doc.querySelectorAll('button.task-row b')].map((el) => el.textContent),
          states: [...doc.querySelectorAll('button.task-row')].map((el) => el.getAttribute('aria-pressed')),
          svg: doc.querySelectorAll('svg').length,
          assetWidth: doc.querySelector<HTMLImageElement>('#local-media')?.naturalWidth,
          loadedFont: [...doc.fonts].some((face) => face.family === 'Inter' && face.status === 'loaded'),
          authoredScript: Reflect.get(viewer.contentWindow!, 'handoffAuthoredScriptRan') ?? false,
        }
      })
      expect(result).toMatchObject({
        width,
        direction: width <= threshold ? 'column' : 'row',
        root: Math.min(width - 48, 640),
        fits: true,
        heading: '交接清单',
        labels: [label, '图标归档'],
        states: ['false', 'true'],
        svg: 2,
        assetWidth: 32,
        loadedFont: true,
        authoredScript: false,
      })
      measurements.push(result)
      if (width === 375 || width === 520 || width === 800)
        await page.screenshot({ path: join(dest, `preview-${width}.png`) })

      const view = await (await page.$('iframe'))!.contentFrame()
      await view!.click('#advance')
      await page.waitForFunction(
        () => document.querySelector('iframe')?.contentDocument?.querySelector('h1')?.textContent === '已完成状态',
      )
      const complete = await page.$eval('iframe', (viewer) => ({
        width: viewer.contentWindow!.innerWidth,
        heading: viewer.contentDocument!.querySelector('h1')!.textContent,
        pressed: viewer.contentDocument!.querySelector('[aria-pressed]')?.getAttribute('aria-pressed'),
      }))
      expect(complete).toEqual({ width, heading: '已完成状态', pressed: 'true' })
      measurements.push(complete)
      await view!.focus('#return')
      await page.keyboard.press('Escape')
      await page.waitForFunction(
        () => document.querySelector('iframe')?.contentDocument?.querySelector('h1')?.textContent === '交接清单',
      )
    }
    expect(requests).toEqual([])
    expect(errors).toEqual([])
    return { measurements, requests, errors }
  } finally {
    await session.close()
  }
}

async function checkDeveloper(browser: Browser, dir: string, label: string, threshold: number, shot?: string) {
  const { page, session, requests, errors } = await offlinePage(browser)
  const rows: Record<string, unknown>[] = []
  try {
    for (const width of HANDOFF_WIDTHS) {
      await page.setViewport({ width, height: 600, deviceScaleFactor: 1 })
      await openFile(page, join(dir, 'index.html'))
      await page.waitForSelector('.list button')
      const initial = await page.evaluate(() => ({
        width: innerWidth,
        label: document.querySelector('button b')?.textContent,
        dir: getComputedStyle(document.querySelector('.list')!).flexDirection,
        states: [...document.querySelectorAll('button')].map((el) => el.getAttribute('aria-pressed')),
        color: getComputedStyle(document.querySelector('header')!).backgroundImage,
      }))
      expect(initial).toMatchObject({
        width,
        label,
        dir: width <= threshold ? 'column' : 'row',
        states: ['false', 'true'],
      })
      const first = 'button:first-child'
      const second = 'button:last-child'
      await page.click(first)
      expect(
        await page.$eval(first, (el) => [el.getAttribute('aria-pressed'), el.querySelector('small')?.textContent]),
      ).toEqual(['true', '已完成'])
      await page.keyboard.press('Enter')
      expect(await page.$eval(first, (el) => el.getAttribute('aria-pressed'))).toBe('false')
      await page.focus(second)
      await page.keyboard.press('Space')
      expect(
        await page.$eval(second, (el) => [el.getAttribute('aria-pressed'), el.querySelector('small')?.textContent]),
      ).toEqual(['false', '待交接'])
      if (shot && width === 520) await page.screenshot({ path: shot })
      rows.push({ ...initial, click: 'true', enter: 'false', space: 'false' })
    }
    expect(requests).toEqual([])
    expect(errors).toEqual([])
    return rows
  } finally {
    await session.close()
  }
}

describe('developer handoff over the agent API and offline CLI', () => {
  let server: Server
  let browser: Browser
  let owner: Client
  let root: string
  let out: string
  let cli: string
  let key: string
  let canvas: string
  let main: Artboard
  let complete: Artboard
  let fontUrl: string
  let assetUrl: string
  let mainSource: string

  const pkg = (name: string) => join(out, name)
  const command = (args: string[], online = false) =>
    run(process.execPath, [cli, ...args], {
      cwd: root,
      env: {
        ...process.env,
        DOOP_CONFIG_DIR: join(root, 'cli-config'),
        DOOP_SERVER: online ? server.base : '',
        DOOP_API_KEY: online ? key : '',
        DOOP_AGENT_NAME: 'Handoff fixture',
      },
    })
  const tool = async <T>(name: string, args: Record<string, unknown>) => {
    const { stdout } = await command(['call', name, JSON.stringify({ canvas_id: canvas, ...args }), '--json'], true)
    return (JSON.parse(stdout) as { data: { result: T } }).data.result
  }

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'doop-handoff-acceptance-'))
    out = process.env.DOOP_HANDOFF_EVIDENCE_DIR ? resolve(process.env.DOOP_HANDOFF_EVIDENCE_DIR) : join(root, 'output')
    mkdirSync(out, { recursive: true })
    cli = join(root, 'doop.mjs')
    await Promise.all([
      startServer({ HOST: '127.0.0.1', SMTP_HOST: '', REQUIRE_EMAIL_VERIFICATION: 'false', BUCKET: '' }).then(
        (started) => {
          server = started
        },
      ),
      launchBrowser(45_000).then((started) => {
        browser = started
      }),
      run(process.execPath, [
        '--input-type=module',
        '-e',
        'import { bundleCli } from "./scripts/doop-cli-bundle.mjs"; await bundleCli(process.argv[1]);',
        cli,
      ]),
    ])
    owner = await new Client(server).signUp('handoff-fixture@local.test', '交付验收')
    key = (await jsonResponse<{ secret: string }>(await owner.post('/api/agent-keys', { name: 'Handoff test' }))).secret
    canvas = (await jsonResponse<{ id: string }>(await owner.post('/api/canvases', { name: '交接清单 · Doop' }))).id
    const stranger = await new Client(server).signUp('handoff-outsider@local.test', 'Outsider')
    const outsiderKey = (
      await jsonResponse<{ secret: string }>(await stranger.post('/api/agent-keys', { name: 'Outsider' }))
    ).secret
    const endpoint = `${server.base}/api/v1/canvases/${canvas}/handoff`
    expect((await fetch(endpoint)).status).toBe(401)
    expect((await fetch(endpoint, { headers: { Authorization: `Bearer ${outsiderKey}` } })).status).toBe(404)

    fontUrl = (
      await jsonResponse<{ url: string }>(
        await owner.req('/api/fonts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream', 'X-File-Name': 'Inter.ttf' },
          body: new Uint8Array(fontBytes),
        }),
      )
    ).url
    const tile = join(root, 'tile.png')
    const { default: sharp } = await import('sharp')
    await sharp({ create: { width: 32, height: 20, channels: 4, background: '#234ed7' } })
      .png()
      .toFile(tile)
    const image = await tool<{ upload_url: string }>('upload_asset', { local_file: true })
    const upload = await fetch(image.upload_url, { method: 'PUT', body: new Uint8Array(readFileSync(tile)) })
    assetUrl = (await jsonResponse<{ url: string }>(upload)).url
    writeFileSync(join(root, 'licenses.json'), JSON.stringify({ [new URL(fontUrl).pathname]: licenseFile }))

    await tool('create_tokens', {
      tokens: [
        { name: '--color-handoff', type: 'color', value: '#234ed7', themes: { dark: '#546de5' } },
        { name: '--spacing-step', type: 'spacing', value: '12px' },
        { name: '--spacing-handoff', type: 'spacing', value: 'var(--spacing-step)' },
      ],
    })
    await tool('create_components', {
      components: [
        {
          name: 'TaskRow',
          html: component,
          auto_props: false,
          props: [
            { name: 'label', type: 'text' },
            { name: 'done', type: 'enum', options: ['false', 'true'], default: 'false' },
            { name: 'status', type: 'text' },
          ],
          code: { path: 'developer/TaskRow.js', name: 'addTaskRow', snippet: 'label, done' },
        },
      ],
    })
    const states = await tool<{ page: { id: string } }>('create_canvas_page', { name: '交互状态' })
    complete = await jsonResponse<Artboard>(
      await owner.post(`/api/canvases/${canvas}/frames`, {
        name: '已完成状态',
        pageId: states.page.id,
        width: 800,
        height: 360,
        html: `<!doctype html><html lang="zh-CN"><style>body{padding:24px;font-family:sans-serif}header{color:var(--color-handoff)}</style><main><header><h1>已完成状态</h1></header><button id="return" type="button" aria-pressed="true" data-doop-interactions='[{"on":"click","action":"back"},{"on":"key:Escape","action":"back"}]'>返回清单</button></main></html>`,
      }),
    )
    const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="https://example.invalid/handoff.css"><style>${css}</style><main id="handoff" data-doop-id="main01"><header><h1>交接清单</h1><span class="latin-face">Doop</span> <img id="local-media" src="${assetUrl}" alt="蓝色色样" width="24" height="15"></header><div class="list"><doop-use component="TaskRow" data-doop-id="taskaa" label="字号核对" done="false" status="待交接"></doop-use><doop-use component="TaskRow" data-doop-id="taskbb" label="图标归档" done="true" status="已完成"></doop-use></div><p><button id="advance" type="button" data-doop-on="click" data-doop-action="navigate:${complete.id}">查看已完成状态</button></p><img src="/a/handoffLost.png" alt="缺项示例" width="16" height="16"><script>globalThis.handoffAuthoredScriptRan = true</script></main></html>`
    main = await jsonResponse<Artboard>(
      await owner.post(`/api/canvases/${canvas}/frames`, {
        name: '开发清单',
        width: 800,
        height: 420,
        html,
      }),
    )
    await tool('set_prototype_start', { pageId: main.pageId, frame_id: main.id })
    await jsonResponse(
      await owner.post(`/api/canvases/${canvas}/frames`, { name: '不交付的草稿', html: '<p>Draft</p>' }),
    )
    for (const frame of [main, complete])
      await jsonResponse(
        await owner.put(`/api/frames/${frame.id}/approval`, {
          status: 'ready_for_dev',
          expectedUpdatedAt: frame.updatedAt,
        }),
      )
    const raw = await fetch(`${server.base}/api/v1/frames/${main.id}/html`, {
      headers: { Authorization: `Bearer ${key}` },
    })
    expect(raw.status).toBe(200)
    mainSource = await raw.text()
  }, 75_000)

  afterAll(async () => {
    await Promise.all([browser?.close(), server?.stop()])
    if (root) rmSync(root, { recursive: true, force: true })
  })

  it('exports a deterministic first package and opens both states at all four widths offline', async () => {
    const flags = ['--canvas', canvas, '--font-licenses', join(root, 'licenses.json')]
    await command(['handoff', 'export', ...flags, '-o', pkg('v1')], true)
    const repeated = join(root, 'repeated-v1')
    await command(['handoff', 'export', ...flags, '-o', repeated], true)
    await command(['handoff', 'verify', pkg('v1')])
    expect(treeHashes(pkg('v1'))).toEqual(treeHashes(repeated))
    const v1 = manifest(pkg('v1'))
    expect(v1.frames.map((frame) => frame.id).sort()).toEqual([main.id, complete.id].sort())
    expect(new Set(v1.frames.map((frame) => frame.pageId)).size).toBe(2)
    expect(v1.objects.find((item) => item.kind === 'component')?.values.code).toEqual({
      name: 'addTaskRow',
      path: 'developer/TaskRow.js',
      snippet: 'label, done',
    })
    expect(v1.objects.find((item) => item.id === '--color-handoff')?.values.resolved).toEqual({
      default: '#234ed7',
      dark: '#546de5',
    })
    expect(v1.objects.find((item) => item.id === '--spacing-handoff')?.values.resolved).toEqual({
      default: '12px',
      dark: '12px',
    })
    expect(
      v1.objects.find((item) => item.kind === 'instance' && item.id === `${main.id}/taskaa`)?.values,
    ).toMatchObject({
      props: { label: '字号核对', done: 'false', status: '待交接' },
      propSources: { label: 'template-binding', done: 'component-prop-default', status: 'template-binding' },
    })
    expect(v1.assets).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'font', status: 'bundled', source: fontUrl, sha256: hashOf(fontBytes) }),
        expect.objectContaining({ kind: 'image', status: 'bundled', source: assetUrl }),
        expect.objectContaining({ kind: 'image', status: 'missing', reason: 'asset-http-404' }),
        expect.objectContaining({
          kind: 'stylesheet',
          status: 'linked',
          source: 'https://example.invalid/handoff.css',
        }),
      ]),
    )
    await command(['handoff', 'export', '--canvas', canvas, '-o', join(root, 'omit-font')], true)
    expect(manifest(join(root, 'omit-font')).assets).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ source: fontUrl, status: 'missing', reason: 'font-license-not-provided' }),
      ]),
    )
    const evidence = pkg('evidence-v1')
    mkdirSync(evidence)
    const result = await checkPreview(browser, pkg('v1'), evidence, 520, '字号核对')
    writeFileSync(join(evidence, 'offline.json'), JSON.stringify(result, null, 2))
    await command(['link', canvas], true)
    const preview = join(pkg('v1'), v1.frames.find((frame) => frame.id === main.id)!.preview)
    await expect(command(['push', preview], true)).rejects.toThrow(/comes from a Doop developer handoff/)
  }, 45_000)

  it('diffs the same design, preserves conflicts and handwritten behavior, and rolls back', async () => {
    const v1 = manifest(pkg('v1'))
    const developer = pkg('developer')
    cpSync(fixture, developer, { recursive: true })
    const generated = join(developer, 'generated')
    const evidence = pkg('evidence-v2')
    mkdirSync(evidence)
    const args = ['-o', generated]
    const handFiles = ['index.html', 'TaskRow.js']
    const handHashes = () =>
      Object.fromEntries(handFiles.map((file) => [file, hashOf(readFileSync(join(developer, file)))]))
    const originalHand = handHashes()
    await command(['handoff', 'apply', pkg('v1'), ...args])
    const originalGenerated = treeHashes(generated)
    const initial = await checkDeveloper(browser, developer, '字号核对', 520, join(evidence, 'developer-v1-520.png'))

    // Keep the source instance and frame IDs through a normal canvas update, then re-approve.
    const instance = '<doop-use component="TaskRow" id="taskaa">'
    expect(mainSource).toContain(instance)
    await tool('set_tokens', { tokens: [{ name: '--color-handoff', value: '#6a35ad' }] })
    const edited = await jsonResponse<Written>(
      await fetch(`${server.base}/api/v1/frames/${main.id}/html`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${key}`,
          'Content-Type': 'text/html',
          'If-Match': `"${v1.frames.find((frame) => frame.id === main.id)!.version}"`,
        },
        body: mainSource
          .replace(instance, instance.replace('>', ' label="字号复核">'))
          .replace('max-width:520px', 'max-width:500px'),
      }),
    )
    expect(edited.frame.approvalStatus).toBe('needs_review')
    await jsonResponse(
      await owner.put(`/api/frames/${main.id}/approval`, {
        status: 'ready_for_dev',
        expectedUpdatedAt: Number(edited.frame.version),
      }),
    )
    const flags = ['--canvas', canvas, '--font-licenses', join(root, 'licenses.json'), '--base', pkg('v1')]
    await command(['handoff', 'export', ...flags, '-o', pkg('v2')], true)
    const v2 = manifest(pkg('v2'))
    const repeated = join(root, 'repeated-v2')
    await command(['handoff', 'export', ...flags, '-o', repeated], true)
    expect(treeHashes(pkg('v2'))).toEqual(treeHashes(repeated))
    const { stdout } = await command(['handoff', 'diff', pkg('v1'), pkg('v2')])
    const difference = JSON.parse(stdout) as {
      from: string
      to: string
      changes: { kind: string; id: string }[]
      affectedFrames: { id: string }[]
    }
    expect(difference.from).toBe(v1.revision)
    expect(difference.to).toBe(v2.revision)
    expect(difference.changes.map((change) => change.kind).sort()).toEqual(['breakpoint', 'instance', 'token'])
    expect(difference.changes.find((change) => change.kind === 'instance')?.id).toBe(`${main.id}/taskaa`)
    expect(difference.affectedFrames.map(({ id }) => id).sort()).toEqual([main.id, complete.id].sort())
    expect(JSON.parse(readFileSync(join(pkg('v2'), 'changes.json'), 'utf8'))).toEqual(difference)

    const changedCss = v1.frames
      .find((frame) => frame.id === main.id)!
      .generatedCss.split('/')
      .at(-1)!
    const localCss = join(generated, changedCss)
    const v1Css = readFileSync(localCss)
    writeFileSync(localCss, Buffer.concat([v1Css, Buffer.from('\n/* developer change */\n')]))
    const local = treeHashes(generated)
    let conflict = ''
    try {
      await command(['handoff', 'apply', pkg('v2'), '--base', pkg('v1'), ...args, '--json'])
    } catch (error) {
      const failure = error as { code: number; stdout: string }
      expect(failure.code).toBe(3)
      const result = JSON.parse(failure.stdout) as { data: { conflicts: string[]; evidence: string } }
      expect(result.data.conflicts).toEqual([changedCss])
      conflict = result.data.evidence
    }
    expect(conflict).not.toBe('')
    expect(treeHashes(generated)).toEqual(local)
    expect(readFileSync(join(conflict, 'local', changedCss), 'utf8')).toContain('developer change')
    expect(readFileSync(join(conflict, 'incoming', changedCss), 'utf8')).toContain('max-width:500px')
    cpSync(conflict, join(evidence, 'conflict'), { recursive: true })
    // The fixture resolves the conflict by restoring its reviewed baseline copy before apply.
    writeFileSync(localCss, v1Css)
    await command(['handoff', 'apply', pkg('v2'), '--base', pkg('v1'), ...args])
    expect(handHashes()).toEqual(originalHand)
    const updated = await checkDeveloper(browser, developer, '字号复核', 500, join(evidence, 'developer-v2-520.png'))
    expect(updated[0]!.color).not.toBe(initial[0]!.color)
    const preview = await checkPreview(browser, pkg('v2'), evidence, 500, '字号复核')

    // Verify rejection before any generated write if package bytes were changed.
    const invalid = join(root, 'corrupt')
    cpSync(pkg('v1'), invalid, { recursive: true })
    writeFileSync(join(invalid, 'generated', changedCss), 'corrupt')
    const prior = treeHashes(generated)
    await expect(command(['handoff', 'rollback', invalid, '--base', pkg('v2'), ...args])).rejects.toThrow(
      /failed verification/,
    )
    expect(treeHashes(generated)).toEqual(prior)
    await command(['handoff', 'rollback', pkg('v1'), '--base', pkg('v2'), ...args])
    expect(treeHashes(generated)).toEqual(originalGenerated)
    expect(handHashes()).toEqual(originalHand)
    const restored = await checkDeveloper(
      browser,
      developer,
      '字号核对',
      520,
      join(evidence, 'developer-rollback-520.png'),
    )
    expect(restored).toEqual(initial)
    expect(hashOf(readFileSync(join(evidence, 'developer-rollback-520.png')))).toBe(
      hashOf(readFileSync(join(evidence, 'developer-v1-520.png'))),
    )
    const byAsset = (release: Manifest) => release.assets.filter((asset) => asset.sha256).map((asset) => asset.sha256)
    expect(byAsset(v1)).toEqual(byAsset(v2))

    await server.settleWrites()
    const versionsPath = `/api/frames/${main.id}/versions`
    const versions = await jsonResponse<{ id: string }[]>(await owner.get(versionsPath))
    const original = versions[0]!
    const version = await jsonResponse<{ html: string }>(await owner.get(`${versionsPath}/${original.id}`))
    expect(version.html).toContain('字号核对')
    expect(version.html).toContain('#6a35ad')
    const design = await jsonResponse<{ frame: Artboard; replaced: { html: string } }>(
      await owner.post(`${versionsPath}/${original.id}/restore`),
    )
    expect(design.frame.approval?.status).toBe('needs_review')
    expect(design.frame.html).toContain('max-width:520px')
    expect(design.replaced.html).toContain('字号复核')
    await server.settleWrites()
    const afterRestore = await jsonResponse<{ id: string }[]>(await owner.get(versionsPath))
    expect(afterRestore.map(({ id }) => id)).toEqual([expect.any(String), ...versions.map(({ id }) => id)])
    await tool('set_tokens', { tokens: [{ name: '--color-handoff', value: '#234ed7' }] })
    await jsonResponse(
      await owner.put(`/api/frames/${main.id}/approval`, {
        status: 'ready_for_dev',
        expectedUpdatedAt: design.frame.updatedAt,
      }),
    )
    const reapproved = join(root, 'restored-design')
    await command(
      ['handoff', 'export', '--canvas', canvas, '--font-licenses', join(root, 'licenses.json'), '-o', reapproved],
      true,
    )
    const restoredRevision = manifest(reapproved)
    expect(restoredRevision.revision).not.toBe(v1.revision)
    const restoredDiff = await command(['handoff', 'diff', pkg('v1'), reapproved])
    expect(JSON.parse(restoredDiff.stdout)).toMatchObject({ changes: [] })
    writeFileSync(
      join(evidence, 'verification.json'),
      JSON.stringify(
        {
          v1: v1.revision,
          v2: v2.revision,
          originalHand,
          finalHand: handHashes(),
          restoredGenerated: treeHashes(generated),
          assetSha256: byAsset(v2),
          initial,
          updated,
          restored,
          preview,
          designHistory: { restored: original.id, saved: afterRestore[0]!.id, revision: restoredRevision.revision },
        },
        null,
        2,
      ),
    )
  }, 60_000)
})
