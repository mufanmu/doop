import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { inflateSync } from 'node:zlib'
import { convert, inGamut, parseColor } from '@orshot/colorshot'
import puppeteer from 'puppeteer-core'

const [, , origin, paletteReport, output, chromePath] = process.argv
if (!origin || !paletteReport || !output || !chromePath || !/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin))
  throw new Error('Usage: node scripts/bench/shader-color-gamut.mjs ORIGIN PALETTE_JSON OUTPUT CHROME_PATH')
await mkdir(output, { recursive: true })
const run = await mkdtemp(path.resolve(output, 'gamut-'))
const source = JSON.parse(await readFile(paletteReport, 'utf8'))
const css = 'color(display-p3 0 1 0 / 0.65)'
const wide = parseColor(css).color
assert(!inGamut(wide, 'srgb'))
const title = 'Display P3 shader sample'
const shader = 'canvas[data-doop-shader-effect="mesh-gradient"]'
const nativeShader = '#native-p3-sample'
const gamut = 'data-v-shader-color-space'
const picker = '[data-shader-inspector="mesh-gradient"] button[aria-label="Pick Colors 1"]'
const popover = '[data-slot="popover-content"]'

async function api(route, method = 'GET', body) {
  const response = await fetch(origin + route, {
    method,
    ...(body && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  })
  if (!response.ok) throw new Error(`${method} ${route}: ${response.status} ${await response.text()}`)
  return response.json()
}

const browser = await puppeteer.launch({
  executablePath: chromePath,
  headless: true,
  args: ['--enable-webgl', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
})
const record = { run, chromium: await browser.version(), sample: css, unclippedSrgb: convert(wide, 'srgb').coords }
const approx = (actual, expected, tolerance = 0.012) => {
  assert.equal(actual.length, expected.length)
  assert(
    actual.every((value, i) => Math.abs(value - expected[i]) <= tolerance),
    `${actual} differs from ${expected}`,
  )
}

async function inspect(frame, offline, selector = shader) {
  return frame.$eval(
    selector,
    (el, offline) => {
      const settings = JSON.parse(el.getAttribute('data-doop-shader-settings'))
      const uniform = (attr) => JSON.parse(el.getAttribute(attr) || 'null')?.u_colors || null
      const img = offline && el.querySelector('img[data-v-shader-presentation]')
      const source = img || el
      const readings = {}
      for (const colorSpace of ['display-p3', 'srgb']) {
        const out = document.createElement('canvas')
        out.width = out.height = 1
        const ctx = out.getContext('2d', { colorSpace, willReadFrequently: true })
        ctx.drawImage(
          source,
          (img ? img.naturalWidth : el.width) / 2,
          (img ? img.naturalHeight : el.height) / 2,
          1,
          1,
          0,
          0,
          1,
          1,
        )
        const data = ctx.getImageData(0, 0, 1, 1, { colorSpace, pixelFormat: 'rgba-float16' })
        readings[colorSpace] = { space: data.colorSpace, format: data.pixelFormat, data: Array.from(data.data) }
      }
      const gl = !offline && el.getContext('webgl2')
      return {
        settings: settings.values.colors,
        fallbackUniforms: uniform('data-doop-shader-uniforms'),
        p3Uniforms: uniform('data-doop-shader-p3-uniforms'),
        gamut: el.getAttribute('data-v-shader-color-space'),
        rendererSpace: gl?.drawingBufferColorSpace,
        hasBufferAPI: 'drawingBufferColorSpace' in WebGL2RenderingContext.prototype,
        displayGamut: matchMedia('(color-gamut: p3)').matches,
        readings,
        ...(offline ? { image: img?.src } : { image: el.toDataURL() }),
      }
    },
    offline,
  )
}

async function savePng(result, filename, page) {
  const url = result.image
  delete result.image
  const base64 = url.startsWith('data:')
    ? url.split(',')[1]
    : await page.evaluate(async (url) => {
        const blob = globalThis.doopGamutBlobs.get(url)
        if (!blob) throw new Error('Offline renderer did not publish a PNG')
        return Array.from(new Uint8Array(await blob.arrayBuffer()))
      }, url)
  const data = typeof base64 === 'string' ? Buffer.from(base64, 'base64') : Buffer.from(base64)
  const chunks = []
  let profile
  for (let i = 8; i < data.length;) {
    const length = data.readUInt32BE(i)
    const name = data.toString('ascii', i + 4, i + 8)
    chunks.push(name)
    if (name === 'iCCP') {
      const payload = data.subarray(i + 8, i + 8 + length)
      profile = inflateSync(payload.subarray(payload.indexOf(0) + 2))
    }
    i += length + 12
  }
  result.png = {
    chunks,
    profile: profile?.toString('ascii').replaceAll('\0', '').includes('Display P3') ? 'Display P3' : null,
  }
  await writeFile(path.join(run, filename), data)
}

async function openEditor(page, url) {
  await page.goto(url)
  const iframe = await page.waitForSelector(`iframe[title="${title}"]`)
  const frame = await iframe.contentFrame()
  await frame.waitForSelector(`${shader}[data-v-shader-status="ready"]`)
  await (await frame.$(shader)).click()
  await page.waitForSelector(picker)
  return frame
}

async function editorPage() {
  const page = await browser.newPage()
  await page.setViewport({ width: 1500, height: 810 })
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }])
  await page.evaluateOnNewDocument(() => {
    if (window.top !== window) return
    localStorage.setItem('doop-theme', 'dark')
    localStorage.setItem('doop-locale', 'en')
  })
  return page
}

function hideWideGamutApis() {
  for (const prototype of [WebGLRenderingContext.prototype, WebGL2RenderingContext.prototype]) {
    delete prototype.drawingBufferColorSpace
    delete prototype.unpackColorSpace
  }
}

async function readsSettled(frame, count, space, sample) {
  await frame.waitForFunction(
    (shader, count, space, sample) => {
      const el = document.querySelector(shader)
      const colors = JSON.parse(el.getAttribute('data-doop-shader-settings')).values.colors
      return (
        colors.length === count &&
        colors.at(-1) === sample &&
        el.getAttribute('data-v-shader-status') === 'ready' &&
        el.getAttribute('data-v-shader-color-space') === space
      )
    },
    { timeout: 15000 },
    shader,
    count,
    space,
    sample,
  )
}

async function enter(page, selector, value) {
  const field = await page.waitForSelector(selector, { timeout: 5000 })
  await field.focus()
  await field.evaluate(
    (input) =>
      new Promise((resolve) =>
        requestAnimationFrame(() => {
          input.select()
          resolve()
        }),
      ),
  )
  await page.keyboard.type(value)
  await page.keyboard.press('Enter')
}

async function closePicker(page) {
  await page.keyboard.press('Escape')
  await page.waitForSelector(popover, { hidden: true })
  await page.waitForFunction((selector) => document.activeElement?.matches(selector), {}, picker)
}

try {
  const page = await editorPage()
  await page.goto(origin)
  const { frames } = await api(`/api/canvases/${source.canvas}`)
  const fixture = frames.find(({ id }) => id === source.frame)
  assert(fixture)
  const html = await page.evaluate(
    (html, css, shader, nativeId) => {
      const doc = new DOMParser().parseFromString(html, 'text/html')
      doc.querySelector('#solid').style.background = css
      const native = doc.querySelector(shader).cloneNode(true)
      native.id = nativeId
      native.width = native.height = 48
      native.style.cssText = 'position:absolute;left:8px;bottom:8px;width:48px;height:48px'
      native.removeAttribute('data-doop-id')
      native.removeAttribute('data-doop-shader-effect')
      const settings = JSON.parse(native.getAttribute('data-doop-shader-settings'))
      const uniforms = JSON.parse(native.getAttribute('data-doop-shader-uniforms'))
      settings.values.colors = [css]
      native.setAttribute('data-doop-shader-settings', JSON.stringify(settings))
      native.setAttribute(
        'data-doop-shader-uniforms',
        JSON.stringify({ ...uniforms, u_colors: [[0, 1, 0, 0.65]], u_colorsCount: 1 }),
      )
      native.setAttribute('data-doop-shader-p3-uniforms', '{"u_colors":[[0,1,0,0.65]]}')
      doc.body.append(native)
      return '<!doctype html>\n' + doc.documentElement.outerHTML
    },
    fixture.html,
    css,
    shader,
    nativeShader.slice(1),
  )
  const canvas = await api('/api/canvases', 'POST', { name: 'Isolated Display P3 shader replay' })
  const board = await api(`/api/canvases/${canvas.id}/frames`, 'POST', {
    name: title,
    width: fixture.width,
    height: fixture.height,
    html,
  })
  record.canvas = canvas.id
  record.frame = board.id
  const url = `${origin}/c/${canvas.id}`
  let frame = await openEditor(page, url)
  const before = await inspect(frame, false)
  assert.equal(before.gamut, 'srgb')
  assert.equal(before.p3Uniforms, null)
  assert.equal(before.hasBufferAPI, true)
  await savePng(before, 'editor-srgb-buffer.png', page)
  record.before = before
  await page.locator(picker).click()
  const tabs = '[data-slot="popover-content"] [data-slot="segmented-item"]'
  await page.waitForSelector(tabs)
  await page.waitForSelector(`${popover} button[aria-label="Pick a color from the screen"]`)
  assert.equal(await page.$('[data-shader-palette-picker]'), null)
  await (await page.$$(tabs))[1].click()
  for (const [label, value] of [
    ['P3 Red', '0'],
    ['P3 Green', '1'],
    ['P3 Blue', '0'],
    ['Opacity', '65'],
  ])
    await enter(page, `${popover} input[aria-label="${label}"]`, value)
  await readsSettled(frame, before.settings.length, 'srgb', css)
  await page.screenshot({ path: path.join(run, 'editor-p3-input.png') })
  await closePicker(page)
  frame = await openEditor(page, url)
  await readsSettled(frame, before.settings.length, 'srgb', css)
  await page.locator(picker).click()
  await page.waitForSelector(`${popover} input[aria-label="P3 Red"]`)
  await (await page.$$(tabs))[0].click()
  await page.waitForSelector(`${popover} input[aria-label="Hex color"]`)
  await closePicker(page)
  await readsSettled(frame, before.settings.length, 'srgb', css)
  const inline = '[data-shader-inspector="mesh-gradient"] input[aria-label="Colors 1 · Display P3"]'
  const changed = 'color(display-p3 0.08 1 0 / 0.65)'
  await enter(page, inline, changed)
  await readsSettled(frame, before.settings.length, 'srgb', changed)
  record.inputAndReopen = true
  record.inlineP3Input = true
  record.switchingViewPreservedP3 = true

  await page.locator('[data-shader-palette-trigger]').click()
  await page.waitForSelector('[data-shader-palette-picker]')
  const point = await (await frame.$('#solid')).clickablePoint()
  await page.mouse.click(point.x, point.y)
  await readsSettled(frame, 1, 'srgb', css)
  const supported = await inspect(frame, false)
  assert.deepEqual(supported.p3Uniforms, [[0, 1, 0, 0.65]])
  assert.deepEqual(supported.fallbackUniforms, [[0, 1, 0, 0.65]])
  assert.equal(supported.rendererSpace, 'srgb')
  approx(supported.readings.srgb.data, [0, 1, 0, 0.65])
  await savePng(supported, 'editor-mesh-buffer.png', page)
  assert.equal(supported.png.profile, null)
  await frame.waitForSelector(`${nativeShader}[${gamut}="display-p3"][data-v-shader-status="ready"]`)
  const native = await inspect(frame, false, nativeShader)
  assert.equal(native.rendererSpace, 'display-p3')
  approx(native.readings['display-p3'].data, [0, 1, 0, 0.65])
  await savePng(native, 'editor-native-p3-buffer.png', page)
  assert.equal(native.png.profile, 'Display P3')
  record.editorNative = native
  await page.screenshot({ path: path.join(run, 'editor-p3-sample.png') })
  record.editor = supported
  const fallback = await editorPage()
  await fallback.evaluateOnNewDocument(hideWideGamutApis)
  const fallbackFrame = await openEditor(fallback, url)
  await readsSettled(fallbackFrame, 1, 'srgb', css)
  const fallbackResult = await inspect(fallbackFrame, false)
  assert.equal(fallbackResult.hasBufferAPI, false)
  approx(fallbackResult.readings.srgb.data, [0, 1, 0, 0.65])
  await savePng(fallbackResult, 'editor-srgb-fallback-buffer.png', fallback)
  await fallback.close()
  record.editorCapabilityMasked = fallbackResult
  const { frames: saved } = await api(`/api/canvases/${canvas.id}`)
  await api(`/api/frames/${board.id}/approval`, 'PUT', {
    status: 'ready_for_dev',
    expectedUpdatedAt: saved.find(({ id }) => id === board.id).updatedAt,
  })

  const backup = await fetch(`${origin}/api/project-backups/${canvas.id}/download`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ includeFonts: false }),
  })
  assert.equal(backup.ok, true)
  const archive = path.join(run, 'sample.doop-backup')
  await writeFile(archive, Buffer.from(await backup.arrayBuffer()))
  const key = await api('/api/agent-keys', 'POST', { name: 'Isolated P3 export' })
  const release = path.join(run, 'package')
  const cli = fileURLToPath(new URL('../../public/cli/doop.mjs', import.meta.url))
  try {
    const run = (...args) =>
      execFileSync(process.execPath, [cli, 'handoff', ...args], {
        encoding: 'utf8',
        env: { ...process.env, DOOP_CONFIG_DIR: path.join(output, 'cli-config'), DOOP_API_KEY: key.secret },
      })
    const exported = run(
      'export',
      '--server',
      origin,
      '--canvas',
      canvas.id,
      '--project-backup',
      archive,
      '-o',
      release,
      '--json',
    )
    await writeFile(path.join(output, 'last-export.json'), exported)
    run('verify', release)
  } finally {
    await api(`/api/agent-keys/${key.id}`, 'DELETE')
  }
  const manifest = JSON.parse(await readFile(path.join(release, 'handoff.json'), 'utf8'))
  const shaders = manifest.objects.filter(({ kind }) => kind === 'shader')
  const meshObject = shaders.find(({ values }) => values.effect === 'mesh-gradient')
  const nativeObject = shaders.find(({ values }) => !values.effect)
  for (const shader of [meshObject, nativeObject])
    assert.deepEqual(shader.values.p3Uniforms.u_colors, [[0, 1, 0, 0.65]])
  record.manifestShaders = { mesh: meshObject.id, native: nativeObject.id }
  await page.close()

  for (const mode of ['display-p3', 'srgb']) {
    const offline = await browser.newPage()
    const network = []
    offline.on('request', (request) => {
      if (/^https?:/.test(request.url())) network.push(request.url())
    })
    await offline.setOfflineMode(true)
    await offline.setViewport({ width: 1500, height: 810 })
    await offline.evaluateOnNewDocument(() => {
      globalThis.doopGamutBlobs = new Map()
      const create = URL.createObjectURL
      URL.createObjectURL = (blob) => {
        const url = create(blob)
        if (blob.type === 'image/png') globalThis.doopGamutBlobs.set(url, blob)
        return url
      }
    })
    if (mode === 'srgb') await offline.evaluateOnNewDocument(hideWideGamutApis)
    await offline.goto(pathToFileURL(path.join(release, 'index.html')).href)
    const child = await (await offline.waitForSelector('iframe')).contentFrame()
    await child.waitForSelector(`${shader}[${gamut}="srgb"] img[data-v-shader-presentation]`, { timeout: 15000 })
    const result = await inspect(child, true)
    assert.deepEqual(result.settings, [css])
    assert.deepEqual(result.p3Uniforms, [[0, 1, 0, 0.65]])
    assert.equal(result.hasBufferAPI, mode === 'display-p3')
    assert.deepEqual(network, [])
    approx(result.readings.srgb.data, [0, 1, 0, 0.65])
    approx(result.readings['display-p3'].data, supported.readings['display-p3'].data)
    await savePng(result, `offline-mesh-${mode}-browser-buffer.png`, offline)
    assert.equal(result.png.profile, null)
    await child.waitForSelector(`${nativeShader}[${gamut}="${mode}"] img[data-v-shader-presentation]`)
    const native = await inspect(child, true, nativeShader)
    approx(native.readings[mode].data, [0, 1, 0, 0.65])
    await savePng(native, `offline-native-${mode}-buffer.png`, offline)
    assert.equal(native.png.profile, mode === 'display-p3' ? 'Display P3' : null)
    await offline.screenshot({ path: path.join(run, `offline-${mode}.png`) })
    record[`offline-${mode}`] = { mesh: result, native, network, capabilityMasked: mode === 'srgb' }
    await offline.close()
  }
  await writeFile(path.join(run, 'gamut.json'), JSON.stringify(record, null, 2) + '\n')
  console.log(record)
} finally {
  await browser.close()
}
