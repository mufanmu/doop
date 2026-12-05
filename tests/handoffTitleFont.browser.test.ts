import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import sharp from 'sharp'
import type { CDPSession, Frame as BrowserFrame, Page } from 'puppeteer-core'
import { expect, it } from 'vitest'
import { hashOf } from '../cli/doop/project.ts'
import { findBrowserPath } from '../server/screenshot.ts'
import type { CustomFont } from '../shared/fonts.ts'
import { PROJECT_BACKUP_MEDIA_TYPE } from '../shared/projectBackup.ts'
import { readProjectBackupArchive } from '../shared/projectBackupArchive.ts'
import type { Canvas, Frame } from '../shared/types.ts'
import { openBrowser, serveBuilt } from './browser.ts'
import { Client, freePort, startServer } from './harness.ts'
import { gitReleases, hashes, manifestOf, receiveZip, run } from './handoffDeliveryRig.ts'
import { json } from './projectBackupFixture.ts'

const fontFile = resolve('tests/fixtures/fonts/doop-tide-title.woff2')
const licenseFile = resolve('tests/fixtures/fonts/doop-tide-title-OFL.txt')
const provenanceFile = resolve('tests/fixtures/fonts/doop-tide-title-source.json')
const title = '潮汐记录'
const family = 'Doop Tide Title'
const postScriptName = 'DoopTideTitle-Semibold'
const email = 'tide-title-font@example.test'
const local = { HOST: '127.0.0.1', SMTP_HOST: '', REQUIRE_EMAIL_VERIFICATION: 'false', BUCKET: '' }

function restore(client: Client, bytes: Buffer) {
  return json<{ id: string }>(
    client.req('/api/project-backups/restore', {
      method: 'POST',
      headers: { 'Content-Type': PROJECT_BACKUP_MEDIA_TYPE },
      body: new Uint8Array(bytes),
    }),
  )
}

/** Inspect the actual DOM title's glyph runs as well as a normalized raster of the same text. */
async function titleProof(frame: BrowserFrame, out: string) {
  const heading = await frame.waitForSelector('h1')
  const result = await frame.$eval(
    'h1',
    async (node, name) => {
      const text = node.textContent!.trim()
      const style = getComputedStyle(node)
      const properties = `${style.fontStyle} ${style.fontWeight} ${style.fontSize}`
      const matched = await document.fonts.load(`${properties} "${name}"`, text)
      await document.fonts.ready
      const css = [...document.styleSheets]
        .flatMap((sheet) => [...sheet.cssRules])
        .find(
          (rule) =>
            rule instanceof CSSFontFaceRule && rule.style.getPropertyValue('font-family').replace(/["']/g, '') === name,
        ) as CSSFontFaceRule | undefined
      const sample = document.createElement('canvas')
      sample.width = 320
      sample.height = 96
      const ink = sample.getContext('2d')!
      function draw(stack: string) {
        ink.clearRect(0, 0, 320, 96)
        ink.fillStyle = style.color
        ink.font = `${properties} ${stack}`
        ink.letterSpacing = style.letterSpacing
        ink.fillText(text, 16, 60)
        return { png: sample.toDataURL().split(',')[1]!, advance: ink.measureText(text).width }
      }
      return {
        text,
        family: style.fontFamily,
        size: style.fontSize,
        weight: style.fontWeight,
        letterSpacing: style.letterSpacing,
        lineHeight: style.lineHeight,
        color: style.color,
        fontSource: css?.style.getPropertyValue('src'),
        matchedFaces: matched.map((face) => ({ family: face.family, status: face.status, weight: face.weight })),
        loaded: draw(style.fontFamily),
        fallback: draw('system-ui, sans-serif'),
      }
    },
    family,
  )

  // Chromium exposes the owning session on its frame. The public Frame type omits it.
  const cdp = (frame as BrowserFrame & { readonly client: CDPSession }).client
  await cdp.send('DOM.enable')
  await cdp.send('CSS.enable')
  await cdp.send('DOM.getDocument')
  const { nodeId } = await cdp.send('DOM.requestNode', { objectId: heading!.remoteObject().objectId! })
  const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId })
  expect(fonts).toEqual([expect.objectContaining({ postScriptName, isCustomFont: true, glyphCount: 4 })])
  expect(result).toMatchObject({
    text: title,
    size: '38px',
    weight: '650',
    matchedFaces: [{ status: 'loaded', weight: '650' }],
  })
  const { fontSource, loaded, fallback, ...style } = result
  const raster = Buffer.from(loaded.png, 'base64')
  const fallbackRaster = Buffer.from(fallback.png, 'base64')
  writeFileSync(out, raster)
  const rasterSha256 = hashOf(await sharp(raster).raw().toBuffer())
  const fallbackSha256 = hashOf(await sharp(fallbackRaster).raw().toBuffer())
  expect(rasterSha256).not.toBe(fallbackSha256)
  return {
    fontSource,
    metrics: {
      ...style,
      fonts,
      rasterSha256,
      fallbackSha256,
      advance: loaded.advance,
      fallbackAdvance: fallback.advance,
    },
  }
}

async function quietPage(page: Page, localOrigin?: string) {
  const external: string[] = []
  const errors: string[] = []
  await page.setViewport({ width: 1450, height: 950, deviceScaleFactor: 1 })
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }])
  await page.setRequestInterception(true)
  page.on('request', (request) => {
    if (/^https?:/i.test(request.url()) && !request.url().startsWith(`${localOrigin}/`)) {
      external.push(request.url())
      return request.abort()
    }
    return request.continue()
  })
  page.on('pageerror', (error) => errors.push(String(error)))
  return { external, errors }
}

it.skipIf(!findBrowserPath())(
  'delivers the actual four Chinese title glyphs with their licensed font and editable source',
  async () => {
    const root = mkdtempSync(join(tmpdir(), 'doop-title-font-'))
    const output = process.env.DOOP_TITLE_FONT_OUT ? resolve(process.env.DOOP_TITLE_FONT_OUT) : join(root, 'output')
    const sourceFile = process.env.DOOP_TITLE_FONT_SOURCE
    const sourceBackup = sourceFile ? readFileSync(resolve(sourceFile)) : undefined
    const bytes = readFileSync(fontFile)
    const license = readFileSync(licenseFile)
    mkdirSync(output, { recursive: true })
    const port = await freePort()
    const target = `http://localhost:${port}`
    const web = await serveBuilt({
      '/api': { target },
      '^/a/': { target },
      '^/i/': { target },
      '/ws': { target: `ws://localhost:${port}`, ws: true },
    })
    const browser = await openBrowser()
    const source = await startServer({ ...local, PORT: String(port), BETTER_AUTH_URL: web.origin })
    let sourceStopped = false
    try {
      const cli = join(root, 'doop.mjs')
      await run(process.execPath, [
        '--input-type=module',
        '-e',
        'import { bundleCli } from "./scripts/doop-cli-bundle.mjs"; await bundleCli(process.argv[1]);',
        cli,
      ])
      const owner = await new Client(source).signUp(email, '潮汐标题字体')
      const { id } = sourceBackup
        ? await restore(owner, sourceBackup)
        : await json<Canvas>(owner.post('/api/canvases', { name: '潮汐记录 · 字体' }))
      const path = `/api/canvases/${id}`
      const font = await json<CustomFont>(
        owner.req('/api/fonts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream', 'X-File-Name': basename(fontFile) },
          body: new Uint8Array(bytes),
        }),
      )
      expect(font).toMatchObject({ family, weight: '650', format: 'woff2', size: bytes.length })
      const assetPath = new URL(font.url).pathname
      const original = sourceBackup
        ? (await json<Canvas>(owner.get(path))).frames.find((frame) => frame.name === title)
        : undefined
      if (sourceBackup) expect(original?.html).toContain('TideArchive')
      const updated = original
        ? original.html
            .replace(/@font-face\s*\{[^{}]*font-family:\s*TideArchive\b[^{}]*\}\s*/i, '')
            .replace('TideArchive', `"${family}"`)
        : `<html lang="zh-CN"><style>body{margin:0;padding:40px;background:#101e27;color:#eff8f3}h1{font:650 38px/1.18 "${family}",system-ui,sans-serif}</style><h1>${title}</h1></html>`
      const frame = await json<Frame>(
        original
          ? owner.patch(`/api/frames/${original.id}`, { html: updated })
          : owner.post(`${path}/frames`, { name: title, width: 800, height: 360, html: updated }),
      )
      expect(frame.html).toContain(`data-doop-fonts`)
      expect(frame.html).not.toContain('TideArchive')
      await json(
        owner.put(`/api/frames/${frame.id}/approval`, { status: 'ready_for_dev', expectedUpdatedAt: frame.updatedAt }),
      )

      const currentBackup = join(root, 'font.doop-backup')
      await expect
        .poll(
          async () => {
            await source.settleWrites()
            const response = await owner.post(`/api/project-backups/${id}/download`, { includeFonts: true })
            const body = Buffer.from(await response.arrayBuffer())
            if (!response.ok) return body.toString('utf8')
            writeFileSync(currentBackup, body)
            return 'ready'
          },
          { timeout: 6000, interval: 150 },
        )
        .toBe('ready')
      const licenseMap = join(root, 'licenses.json')
      writeFileSync(licenseMap, JSON.stringify({ [assetPath]: licenseFile }))
      const key = (await json<{ secret: string }>(owner.post('/api/agent-keys', { name: 'Title font fixture' }))).secret
      const doop = (args: string[], online = false) =>
        run(process.execPath, [cli, ...args], {
          cwd: root,
          env: {
            ...process.env,
            DOOP_CONFIG_DIR: join(root, 'cli-config'),
            DOOP_SERVER: online ? source.base : '',
            DOOP_API_KEY: online ? key : '',
          },
        })
      const bundle = join(output, 'package')
      await expect(
        doop(
          ['handoff', 'export', '--canvas', id, '--project-backup', currentBackup, '-o', join(root, 'unlicensed')],
          true,
        ),
      ).rejects.toThrow(/contains a font without a redistribution license/)
      await doop(
        [
          'handoff',
          'export',
          '--canvas',
          id,
          '--project-backup',
          currentBackup,
          '--font-licenses',
          licenseMap,
          '-o',
          bundle,
        ],
        true,
      )
      const manifest = manifestOf(bundle)
      const fontAsset = manifest.assets.find((item) => item.canonicalSource === assetPath)!
      const fontSha256 = hashOf(bytes)
      const licenseSha256 = hashOf(license)
      const provenance = JSON.parse(readFileSync(provenanceFile, 'utf8')) as {
        subset: { sha256: string; licenseSha256: string }
      }
      expect(provenance.subset).toMatchObject({ sha256: fontSha256, licenseSha256 })
      expect(fontAsset).toMatchObject({
        kind: 'font',
        status: 'bundled',
        sha256: fontSha256,
        license: `fonts/${licenseSha256}.license.txt`,
      })
      expect(readFileSync(join(bundle, String(fontAsset.file)))).toEqual(bytes)
      expect(readFileSync(join(bundle, String(fontAsset.license)))).toEqual(license)
      const backupBytes = readFileSync(join(bundle, manifest.editable!.file))
      const backup = readProjectBackupArchive(backupBytes, hashOf)
      const assetEntry = `assets/${basename(assetPath)}`
      expect(backup.contents.get(assetEntry)).toEqual(bytes)
      expect(backup.manifest.fonts.uploaded).toContainEqual(
        expect.objectContaining({ path: assetEntry, family, postScriptName }),
      )

      const editorPage = await browser.newPage()
      const editorNetwork = await quietPage(editorPage, web.origin)
      await editorPage
        .browserContext()
        .setCookie(
          ...[...owner.cookies].map(([name, value]) => ({ name, value, domain: new URL(web.origin).hostname })),
        )
      const [response] = await Promise.all([
        editorPage.waitForResponse(
          (res) => res.ok() && res.url() === font.url && res.request().resourceType() === 'font',
        ),
        editorPage.goto(`${web.origin}/c/${id}`, { waitUntil: 'domcontentloaded' }),
      ])
      const editorFrame = (await (
        await editorPage.waitForSelector(`iframe[data-doop-frame][title="${title}"]`)
      )?.contentFrame())!
      const editor = await titleProof(editorFrame, join(output, 'editor-title.png'))
      expect(editor.fontSource).toContain(font.url)
      expect(await response.buffer()).toEqual(bytes)
      expect(editorNetwork.errors).toEqual([])
      await editorPage.screenshot({ path: join(output, 'editor.png') })
      await editorPage.close()

      await source.stop()
      sourceStopped = true
      const git = await gitReleases(root, output, [bundle], 'doop-title-font')
      const [release] = git.releases
      await git.checkout(release!.tag)
      const clone = await doop(['handoff', 'verify', git.clean])
      expect(hashes(git.clean)).toEqual(hashes(bundle))
      const received = await receiveZip(join(root, 'receiver'), release!.zip)
      const verified = await doop(['handoff', 'verify', received])
      expect(hashes(received)).toEqual(hashes(bundle))
      const offlinePage = await browser.newPage()
      await offlinePage.setOfflineMode(true)
      const offlineNetwork = await quietPage(offlinePage)
      await offlinePage.goto(pathToFileURL(join(received, 'index.html')).href, { waitUntil: 'load' })
      const viewer = (await (await offlinePage.waitForSelector('iframe'))?.contentFrame())!
      const offline = await titleProof(viewer, join(output, 'received-title.png'))
      const inlined = /data:font\/woff2;base64,([\w+/=]+)/.exec(offline.fontSource ?? '')?.[1]
      expect(Buffer.from(inlined ?? '', 'base64')).toEqual(bytes)
      expect(offline.metrics).toEqual(editor.metrics)
      expect(offlineNetwork).toEqual({ external: [], errors: [] })
      await offlinePage.screenshot({ path: join(output, 'received.png'), fullPage: true })
      await offlinePage.close()

      const targetServer = await startServer(local)
      try {
        const recipient = await new Client(targetServer).signUp(
          'tide-title-recipient@example.test',
          'Title font receiver',
        )
        expect(await restore(recipient, backupBytes)).toMatchObject({ id })
        const [localFont] = await json<CustomFont[]>(recipient.get(`${path}/fonts`))
        expect(localFont).toMatchObject({ family, weight: '650', format: 'woff2' })
        expect(localFont!.url).toBe(`${targetServer.base}${assetPath}`)
        expect(Buffer.from(await (await recipient.get(assetPath)).arrayBuffer())).toEqual(bytes)
        const restored = (await json<Canvas>(recipient.get(path))).frames.find((candidate) => candidate.id === frame.id)
        expect(restored?.html).toContain(localFont!.url)
        expect(restored?.html).not.toContain(font.url)
      } finally {
        await targetServer.stop()
      }

      writeFileSync(join(output, 'doop.mjs'), readFileSync(cli))
      writeFileSync(join(output, 'font-source.json'), readFileSync(provenanceFile))
      writeFileSync(
        join(output, 'font-verification.json'),
        JSON.stringify(
          {
            originalProjectSha256: sourceBackup ? hashOf(sourceBackup) : undefined,
            glyphs: Array.from(title, (code) => `U+${code.codePointAt(0)!.toString(16).toUpperCase()}`),
            font: {
              assetPath,
              file: fontAsset.file,
              sha256: fontSha256,
              license: fontAsset.license,
              licenseSha256,
              family,
              postScriptName,
            },
            document: { width: frame.width, height: frame.height, deviceScaleFactor: 1 },
            editor: editor.metrics,
            offline: offline.metrics,
            fontBytesMatch: true,
            restored: true,
            offlineNetwork,
            git: { tag: release!.tag, commit: release!.commit, verification: clone.stdout.trim() },
            checkedZip: verified.stdout.trim(),
          },
          null,
          2,
        ) + '\n',
      )
    } finally {
      await Promise.all([browser.close(), web.close(), sourceStopped ? undefined : source.stop()])
      rmSync(root, { recursive: true, force: true })
    }
  },
  120_000,
)
