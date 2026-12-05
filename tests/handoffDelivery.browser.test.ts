import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { compareText } from '../cli/doop/handoffPackage.ts'
import { hashOf } from '../cli/doop/project.ts'
import { PROJECT_BACKUP_MEDIA_TYPE } from '../shared/projectBackup.ts'
import type { Canvas, Frame } from '../shared/types.ts'
import { findBrowserPath } from '../server/screenshot.ts'
import { openBrowser, serveBuilt, type BuiltServer, type TestBrowser } from './browser.ts'
import { Client, freePort, startServer, type Server } from './harness.ts'
import { checkOffline, gitReleases, hashes, manifestOf, receiveZip, run, shaderPixel } from './handoffDeliveryRig.ts'
import { json } from './projectBackupFixture.ts'

const local = { HOST: '127.0.0.1', SMTP_HOST: '', REQUIRE_EMAIL_VERIFICATION: 'false', BUCKET: '' }
const fixtures = 'tests/fixtures/developer-handoff'
const main =
  '<article class="reading-card"><h2 data-doop-prop="label">近岸浮标</h2><p class="unit">潮位 / m</p><div class="card-detail" data-doop-slot="detail">常规监测</div><p class="card-note">仪器单读</p></article>'
const cardCss = `.reading-card{padding:13px 14px;border:1px solid #38565b;border-radius:9px;background:#1a3038}.reading-card h2{font-size:17px;margin:0}.reading-card .unit{font-weight:650;color:var(--tide-accent);font-size:14px}.reading-card .card-detail,.reading-card .card-note{font-size:12px;color:#bacfc9}`
const lfsPointer = `version https://git-lfs.github.com/spec/v1\noid sha256:${'0'.repeat(64)}\nsize 1234\n`

async function raster(width: number, height: number, shapes: string) {
  return sharp(
    Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${shapes}</svg>`),
  )
    .png()
    .toBuffer()
}

describe.skipIf(!findBrowserPath())('Doop HTML delivered through actual Git and a receiving directory', () => {
  let root: string
  let output: string
  let cli: string
  let web: BuiltServer
  let browser: TestBrowser
  let server: Server | undefined
  let owner: Client
  let canvas: Canvas
  let key: string
  let screen: Frame
  const originals = new Map<string, Buffer>()
  const releasePath = (version: string) => join(output, version)

  const doop = (args: string[], online = false) =>
    run(process.execPath, [cli, ...args], {
      cwd: root,
      env: {
        ...process.env,
        DOOP_CONFIG_DIR: join(root, 'cli-config'),
        DOOP_SERVER: online ? server!.base : '',
        DOOP_API_KEY: online ? key : '',
        DOOP_AGENT_NAME: 'Doop HTML fixture',
      },
    })

  const tool = async <T>(name: string, args: Record<string, unknown>) => {
    const { stdout } = await doop(['call', name, JSON.stringify({ canvas_id: canvas.id, ...args }), '--json'], true)
    return (JSON.parse(stdout) as { data: { result: T } }).data.result
  }

  async function upload(bytes: Buffer, mime = 'image/png') {
    const { url } = await json<{ url: string }>(
      owner.req(`/api/canvases/${canvas.id}/assets`, {
        method: 'POST',
        headers: { 'Content-Type': mime },
        body: new Uint8Array(bytes),
      }),
    )
    originals.set(new URL(url).pathname, bytes)
    return url
  }

  async function currentFrame(): Promise<Frame> {
    return (await json<Canvas>(owner.get(`/api/canvases/${canvas.id}`))).frames.find((frame) => frame.id === screen.id)!
  }

  async function approve(frame: Frame) {
    await json(
      owner.put(`/api/frames/${frame.id}/approval`, { status: 'ready_for_dev', expectedUpdatedAt: frame.updatedAt }),
    )
  }

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'doop-html-delivery-'))
    output = process.env.DOOP_HTML_SAMPLE_DIR ? resolve(process.env.DOOP_HTML_SAMPLE_DIR) : join(root, 'release')
    mkdirSync(output, { recursive: true })
    cli = join(root, 'doop.mjs')
    const port = await freePort()
    const target = `http://localhost:${port}`
    web = await serveBuilt({
      '/api': { target },
      '^/a/': { target },
      '^/i/': { target },
      '/ws': { target: `ws://localhost:${port}`, ws: true },
    })
    ;[server, browser] = await Promise.all([
      startServer({ ...local, PORT: String(port), BETTER_AUTH_URL: web.origin }),
      openBrowser(),
    ])
    await run(process.execPath, [
      '--input-type=module',
      '-e',
      'import { bundleCli } from "./scripts/doop-cli-bundle.mjs"; await bundleCli(process.argv[1]);',
      cli,
    ])
    owner = await new Client(server).signUp('tide-handoff@example.test', '潮汐观测')
    canvas = await json<Canvas>(owner.post('/api/canvases', { name: '潮汐记录 · Doop HTML' }))
    key = (await json<{ secret: string }>(owner.post('/api/agent-keys', { name: 'Tide HTML fixture' }))).secret
    const png = await Promise.all([
      raster(
        232,
        96,
        '<rect width="232" height="96" fill="#c2ddd2"/><path d="M0 44l46-17 32 15 37-26 54 22 63-8v66H0Z" fill="#42737a"/><path d="M0 64l70-9 23 12 77-10 62 9v30H0Z" fill="#193953"/><path d="M7 70h52m71 5h64M30 84h123" stroke="#8bd4ca" stroke-width="2"/>',
      ),
      raster(
        54,
        28,
        '<rect width="54" height="28" fill="#164b57"/><path d="m-10 22 21-22m-2 29 27-29m-5 29 27-29m-5 29 27-29" stroke="#519888" stroke-width="4"/>',
      ),
      raster(
        12,
        12,
        '<rect width="12" height="12" rx="2" fill="#319aad"/><circle cx="6" cy="6" r="3" fill="#f4d389"/>',
      ),
      raster(
        72,
        30,
        '<rect width="72" height="30" fill="#042a46"/><path d="M0 3C16 22 20 -5 38 8s21 9 34 2v16c-12 12-24 0-31-4S15 31 0 25Z" fill="#205a79"/>',
      ),
      raster(6, 6, '<rect width="6" height="6" fill="#f7bb73"/>'),
    ])
    const imported = await upload(png[0]!)
    const background = await upload(png[1]!)
    const inline = `data:image/png;base64,${png[2]!.toString('base64')}`
    originals.set(`data:sha256:${hashOf(png[2]!)}`, png[2]!)
    const texture = await upload(png[3]!)
    const svgDetail = await upload(png[4]!)
    const sprite = await upload(
      Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><defs><linearGradient id="beam"><stop stop-color="#95edc3"/><stop offset="1" stop-color="#5da3d5"/></linearGradient><circle id="float" cx="12" cy="12" r="10" fill="url(#beam)"/></defs><symbol id="buoy" viewBox="0 0 24 24"><use href="#float"/><image x="9" y="9" width="6" height="6" href="${new URL(svgDetail).pathname}"/></symbol></svg>`,
      ),
      'image/svg+xml',
    )

    await tool('create_tokens', {
      tokens: [
        { name: '--tide-signal', type: 'color', value: '#79d4c5', themes: { night: '#b7eee2' } },
        { name: '--tide-accent', type: 'color', value: 'var(--tide-signal)' },
        { name: '--tide-gap', type: 'spacing', value: '10px' },
      ],
    })
    await tool('create_components', {
      components: [
        {
          name: 'ReadingCard',
          html: main,
          css: cardCss,
          auto_props: false,
          props: [{ name: 'label', type: 'text', default: '近岸浮标' }],
          code: { name: 'ReadingCard', path: 'design/reading-card', snippet: 'label, detail' },
        },
      ],
    })
    const { page } = await tool<{ page: { id: string } }>('create_canvas_page', { name: '观测详情' })
    const detail = await json<Frame>(
      owner.post(`/api/canvases/${canvas.id}/frames`, {
        pageId: page.id,
        name: '观测详情',
        width: 800,
        height: 420,
        html: `<html lang="zh-CN"><style>body{padding:42px;background:#101e27;color:#e8f3ec;font:16px system-ui}h1{color:var(--tide-accent)}button{background:#183b44;color:white;padding:10px;border:1px solid currentColor}</style><main><h1>观测详情</h1><p>东岸浮标 · 岸线观测记录</p><button type="button" data-doop-interactions='[{"on":"click","action":"back"},{"on":"key:Escape","action":"back"}]'>返回潮汐记录</button></main></html>`,
      }),
    )
    const shader = readFileSync(join(fixtures, 'tide-shader.html'), 'utf8').replace(
      /data:image\/png;base64,[^"']+/,
      texture,
    )
    const html = readFileSync(join(fixtures, 'tide-board.html'), 'utf8').replace(
      /{{(\w+)}}/g,
      (_match, name: string) => ({ shader, imported, background, inline, symbol: sprite, detail: detail.id })[name]!,
    )
    screen = await json<Frame>(
      owner.post(`/api/canvases/${canvas.id}/frames`, { name: '潮汐记录', width: 800, height: 668, html }),
    )
    const def = await tool<{ template: string }>('get_component', { component: 'ReadingCard' })
    const part = /<p(?=[^>]*class="card-note")(?=[^>]*data-doop-part="([a-z0-9]+)")[^>]*>/.exec(def.template)?.[1]
    expect(part).toBeTruthy()
    await tool('update_instances', {
      frame_id: screen.id,
      instances: [
        {
          instance_id: 'readaa',
          overrides: { [part!]: { text: '人工复读', style: { color: '#eebc85' } } },
        },
      ],
    })
    await tool('set_prototype_start', { pageId: screen.pageId, frame_id: screen.id })
    await approve(detail)
    await approve(await currentFrame())
  }, 90_000)

  afterAll(async () => {
    await Promise.all([server?.stop(), browser?.close(), web?.close()])
    if (root) rmSync(root, { recursive: true, force: true })
  })

  async function backup(name: string) {
    const file = join(root, `${name}.doop-backup`)
    await expect
      .poll(
        async () => {
          await server!.settleWrites()
          const response = await owner.post(`/api/project-backups/${canvas.id}/download`)
          const bytes = Buffer.from(await response.arrayBuffer())
          if (!response.ok) return bytes.toString('utf8')
          writeFileSync(file, bytes)
          return 'ready'
        },
        { timeout: 4000, interval: 150 },
      )
      .toBe('ready')
    return file
  }

  async function exportTo(path: string, source: string, previous?: string) {
    return doop(
      [
        'handoff',
        'export',
        '--canvas',
        canvas.id,
        '--project-backup',
        source,
        '-o',
        path,
        ...(previous ? ['--base', previous] : []),
      ],
      true,
    )
  }

  async function measureEditor(version: string) {
    const page = await browser.newPage()
    try {
      await page.setViewport({ width: 1450, height: 950, deviceScaleFactor: 1 })
      await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }])
      await page.setRequestInterception(true)
      page.on('request', (request) =>
        /^https?:/i.test(request.url()) && !request.url().startsWith(`${web.origin}/`)
          ? request.abort()
          : request.continue(),
      )
      await page.goto(web.origin, { waitUntil: 'domcontentloaded' })
      const signedIn = await page.evaluate(async () => {
        const response = await fetch('/api/auth/sign-in/email', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'tide-handoff@example.test', password: 'password12345' }),
        })
        return { status: response.status, error: response.ok ? undefined : await response.text() }
      })
      expect(signedIn.status, signedIn.error).toBe(200)
      await page.goto(`${web.origin}/c/${canvas.id}`, { waitUntil: 'domcontentloaded' })
      const iframe = await page
        .waitForSelector('iframe[data-doop-frame][title="潮汐记录"]')
        .catch(async (error: unknown) => {
          writeFileSync(join(root, 'editor-body.txt'), await page.$eval('body', (body) => body.innerText))
          throw new Error(
            `Could not open the editable canvas at ${page.url()}: ${readFileSync(join(root, 'editor-body.txt'), 'utf8').slice(0, 350)}`,
            { cause: error },
          )
        })
      const child = (await iframe?.contentFrame())!
      const pixel = await shaderPixel(child)
      await page.screenshot({ path: join(output, `editor-${version}.png`) })
      return pixel
    } finally {
      await page.close()
    }
  }

  async function measureOffline(dir: string, label: string, animated = false) {
    const page = await browser.newPage()
    try {
      return await checkOffline(page, dir, join(output, `${label}.png`), animated)
    } finally {
      await page.close()
    }
  }

  it('exports both editions from a real editable canvas and verifies actual offline deliveries', async () => {
    const first = releasePath('v1')
    const second = releasePath('v2')
    const editableV1 = await backup('v1')
    await exportTo(first, editableV1)
    await exportTo(join(root, 'repeat-v1'), editableV1)
    expect(hashes(join(root, 'repeat-v1'))).toEqual(hashes(first))
    const editorV1 = await measureEditor('v1')
    const v1Hashes = hashes(first)

    await tool('update_component', { component: 'ReadingCard', find: '潮位 / m', replace: '当前潮位 / m' })
    await tool('set_tokens', { tokens: [{ name: '--tide-signal', value: '#9fe0e0' }] })
    const afterMain = await currentFrame()
    await json(
      owner.patch(`/api/frames/${screen.id}`, {
        html: afterMain.html.replace('data-doop-shader-time="0.25"', 'data-doop-shader-time="2"'),
      }),
    )
    await approve(await currentFrame())
    const failed = join(root, 'failed-stale-release')
    await expect(exportTo(failed, editableV1, first)).rejects.toThrow(/Download a new project backup/)
    expect(existsSync(failed)).toBe(false)
    expect(hashes(first)).toEqual(v1Hashes)

    const editableV2 = await backup('v2')
    await exportTo(second, editableV2, first)
    await exportTo(join(root, 'repeat-v2'), editableV2, first)
    expect(hashes(join(root, 'repeat-v2'))).toEqual(hashes(second))
    const editorV2 = await measureEditor('v2')
    await server!.stop()
    server = undefined

    const older = manifestOf(first)
    const newer = manifestOf(second)
    expect(newer.comparedWith).toBe(older.revision)
    const primary = (release: typeof older, kind: string, test: (id: string) => boolean = () => true) =>
      release.objects.find((object) => object.kind === kind && test(object.id))!
    const newMaster = primary(newer, 'component')
    expect(newMaster.id).toBe(primary(older, 'component').id)
    expect(newMaster.values.code).toMatchObject({ name: 'ReadingCard', path: 'design/reading-card' })
    expect(newMaster.values.rev).toBe(2)
    expect(newMaster.values.slots).toEqual([{ name: 'detail', suggested: [] }])
    const newInstance = primary(newer, 'instance', (id) => id.endsWith('/readaa'))
    expect(newInstance.values.overrides).toMatchObject(
      primary(older, 'instance', (id) => id.endsWith('/readaa')).values.overrides as object,
    )
    expect(newInstance.values).toMatchObject({
      component: newMaster.id,
      props: { label: '东岸浮标' },
      renderRevision: '2',
    })
    expect(JSON.stringify(newInstance.values.overrides)).toContain('现场已复核')
    expect(JSON.stringify(newInstance.values.overrides)).toContain('人工复读')
    expect(primary(newer, 'token', (id) => id === '--tide-accent').values).toMatchObject({
      value: 'var(--tide-signal)',
      resolved: { default: '#9fe0e0' },
    })
    expect(primary(newer, 'shader').values).toMatchObject({
      entry: 'tide-effect',
      modules: ['tide-effect', 'tide-ripple'],
      time: 2,
      speed: 0.8,
      uniforms: { u_tint: [0.17, 0.82, 0.68] },
    })

    for (const [source, bytes] of originals) {
      const asset = newer.assets.find(
        (asset) => typeof asset.canonicalSource === 'string' && asset.canonicalSource.split('#')[0] === source,
      )
      expect(asset).toMatchObject({ sha256: hashOf(bytes), status: expect.stringMatching(/^(bundled|embedded)$/) })
      expect(readFileSync(join(second, String(asset!.file)))).toEqual(bytes)
    }
    const symbol = newer.assets.find((asset) => asset.kind === 'svg-symbol')
    expect(symbol).toMatchObject({ dependencies: [{ kind: 'image', status: 'bundled' }] })
    const shaderResources = newer.assets.filter((asset) => String(asset.kind).startsWith('shader-'))
    expect(shaderResources.map((asset) => String(asset.kind)).sort(compareText)).toEqual([
      'shader-module',
      'shader-runtime',
      'shader-source',
    ])
    for (const entry of shaderResources)
      expect(hashOf(readFileSync(join(second, String(entry.file))))).toBe(entry.sha256)
    expect(newer.assets).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'font',
          status: 'linked',
          source: 'https://example.invalid/TideArchive.woff2',
        }),
        expect.objectContaining({ kind: 'link', status: 'linked', source: 'https://example.invalid/tide-source' }),
      ]),
    )
    expect(newer.losses).toEqual(
      expect.arrayContaining([expect.objectContaining({ reason: 'authored-script-disabled' })]),
    )

    const git = await gitReleases(root, output, [first, second])
    const evidence = []
    for (const [index, { version, tag, commit, zip }] of git.releases.entries()) {
      const expected = hashes(releasePath(version))
      await git.checkout(tag)
      const checked = await doop(['handoff', 'verify', git.clean])
      expect(hashes(git.clean)).toEqual(expected)
      const gitView = await measureOffline(git.clean, `git-${version}`)
      expect(gitView.pixel).toEqual(index === 0 ? editorV1 : editorV2)
      const received = await receiveZip(join(root, 'receive', version), zip)
      const receivedCheck = await doop(['handoff', 'verify', received])
      expect(hashes(received)).toEqual(expected)
      const receivedView = await measureOffline(received, `received-${version}`)
      expect(receivedView).toEqual(gitView)
      const expectedUnit = index === 0 ? '潮位 / m' : '当前潮位 / m'
      expect(gitView.cards).toEqual([
        {
          label: '东岸浮标',
          detail: '现场已复核',
          unit: expectedUnit,
          note: '人工复读',
          noteColor: 'rgb(238, 188, 133)',
        },
        {
          label: '近岸浮标',
          detail: '常规监测',
          unit: expectedUnit,
          note: '仪器单读',
          noteColor: 'rgb(186, 207, 201)',
        },
      ])
      evidence.push({
        version,
        tag,
        commit,
        zipSha256: hashOf(readFileSync(zip)),
        checked: checked.stdout.trim(),
        receivedCheck: receivedCheck.stdout.trim(),
        git: gitView,
        received: receivedView,
      })
    }
    expect(Math.abs(editorV1[1]! - editorV2[1]!)).toBeGreaterThanOrEqual(15)
    const animated = await measureOffline(git.clean, 'animated-v2', true)
    const viewDiff = await browser.newPage()
    try {
      await viewDiff.setOfflineMode(true)
      await viewDiff.goto(pathToFileURL(join(git.clean, 'changes.html')).href)
      const text = await viewDiff.$$eval('summary', (rows) => rows.map((row) => row.textContent ?? ''))
      expect(text.some((line) => line.includes('shader'))).toBe(true)
      expect(text.some((line) => line.includes('component'))).toBe(true)
      await viewDiff.screenshot({ path: join(output, 'git-v2-diff.png') })
    } finally {
      await viewDiff.close()
    }
    const diff = await doop(['handoff', 'diff', first, second])
    expect(JSON.parse(diff.stdout)).toEqual(JSON.parse(readFileSync(join(second, 'changes.json'), 'utf8')))
    await git.checkout(git.releases[0]!.tag)
    await doop(['handoff', 'verify', git.clean])
    expect(hashes(git.clean)).toEqual(v1Hashes)

    const generated = join(root, 'generated')
    await doop(['handoff', 'apply', first, '-o', generated])
    const installedV1 = hashes(generated)
    const bad = join(root, 'bad-v2')
    cpSync(second, bad, { recursive: true })
    const badAsset = newer.assets.find((asset) => asset.kind === 'texture')!
    writeFileSync(join(bad, String(badAsset.file)), lfsPointer)
    await expect(doop(['handoff', 'apply', bad, '--base', first, '-o', generated])).rejects.toThrow(/Git LFS pointer/)
    expect(hashes(generated)).toEqual(installedV1)
    await doop(['handoff', 'apply', second, '--base', first, '-o', generated])
    await doop(['handoff', 'rollback', first, '--base', second, '-o', generated])
    expect(hashes(generated)).toEqual(installedV1)

    const restored = []
    for (const release of [first, second]) {
      const target = await startServer(local)
      try {
        const receiver = await new Client(target).signUp('tide-recipient@example.test', '接收测试')
        const archive = readFileSync(join(release, manifestOf(release).editable!.file))
        await json(
          receiver.req('/api/project-backups/restore', {
            method: 'POST',
            headers: { 'Content-Type': PROJECT_BACKUP_MEDIA_TYPE },
            body: new Uint8Array(archive),
          }),
        )
        const recovered = (await json<Canvas>(receiver.get(`/api/canvases/${canvas.id}`))).frames.find(
          (frame) => frame.id === screen.id,
        )!
        expect(recovered.html).toContain('现场已复核')
        expect(recovered.html).toContain('人工复读')
        expect(recovered.html).toContain('text/x-glsl')
        expect(recovered.html).toContain(`${target.base}/a/`)
        expect(recovered.html).not.toContain(`${web.origin}/a/`)
        const shot = await receiver.get(`/api/frames/${screen.id}/screenshot.png`)
        expect(shot.ok, shot.statusText).toBe(true)
        const picture = Buffer.from(await shot.arrayBuffer())
        writeFileSync(join(output, `restored-${manifestOf(release).revision.slice(0, 8)}.png`), picture)
        const edited = await receiver.patch(`/api/frames/${screen.id}`, {
          html: recovered.html.replace('同步现场记录。', '同步现场记录，已在接收端复核。'),
        })
        expect(edited.ok).toBe(true)
        const afterEdit = (await json<Canvas>(receiver.get(`/api/canvases/${canvas.id}`))).frames.find(
          (frame) => frame.id === screen.id,
        )!
        expect(afterEdit.html).toContain('已在接收端复核')
        restored.push({
          revision: manifestOf(release).revision,
          restored: true,
          edited: true,
          screenshotSha256: hashOf(picture),
        })
      } finally {
        await target.stop()
      }
    }
    writeFileSync(
      join(output, '核验记录.json'),
      JSON.stringify(
        {
          evidence,
          editor: { v1: editorV1, v2: editorV2 },
          animation: { first: animated.pixel, later: animated.animatedPixel },
          restored,
          gitRollback: true,
          cliRollback: true,
          failedStaleExportKeptV1: true,
          lfsFailureKeptV1: true,
          nas: 'local receiving directory and copied ZIP only',
          missing: { assets: newer.assets.filter((asset) => asset.status === 'linked'), losses: newer.losses },
        },
        null,
        2,
      ) + '\n',
    )
  }, 160_000)
})
