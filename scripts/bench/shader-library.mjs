import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { URLSearchParams } from 'node:url'
import puppeteer from 'puppeteer-core'
import sharp from 'sharp'
import { shaderCatalog, shaderGroups } from '../../src/lib/shaders/catalogData.ts'
import { translateShader } from '../../src/lib/shaders/labels.ts'

const [, , origin, output, chromePath] = process.argv
if (!origin || !output || !chromePath || !/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin)) {
  throw new Error('Usage: node scripts/bench/shader-library.mjs http://127.0.0.1:14872 OUTPUT CHROME_PATH')
}
await mkdir(output, { recursive: true })
const effects = shaderGroups.flatMap(({ ids }) => ids)
const variation = {
  'paper-texture': ['roughness', 0.95],
  'fluted-glass': ['distortion', 0.15],
  water: ['waves', 0.9],
  'image-dithering': ['size', 12],
  'halftone-dots': ['radius', 0.93],
  'halftone-cmyk': ['size', 0.9],
  'lens-distortion': ['lensBulge', 0.9],
  heatmap: ['outerGlow', 0.93],
  'liquid-metal': ['repetition', 5],
  'gem-smoke': ['innerDistortion', 0.99],
  'mesh-gradient': ['distortion', 0.15],
  'static-mesh-gradient': ['positions', 15],
  'static-radial-gradient': ['radius', 0.95],
  dithering: ['size', 8],
  'grain-gradient': ['softness', 0.85],
  'dot-orbit': ['size', 0.88],
  'dot-grid': ['size', 0.85],
  warp: ['distortion', 0.97],
  spiral: ['density', 0.85],
  swirl: ['twist', 0.94],
  waves: ['frequency', 0.89],
  'neuro-noise': ['contrast', 0.97],
  'perlin-noise': ['softness', 0.87],
  'simplex-noise': ['softness', 0.94],
  voronoi: ['gap', 0.24],
  'pulsing-border': ['thickness', 0.73],
  metaballs: ['count', 13],
  'color-panels': ['density', 0.89],
  'smoke-ring': ['thickness', 0.88],
  'god-rays': ['density', 0.93],
}

async function api(route, method = 'GET', body) {
  const response = await fetch(origin + route, {
    method,
    ...(body && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  })
  if (!response.ok) throw new Error(`${method} ${route} returned ${response.status}: ${await response.text()}`)
  return response.json()
}

const canvas = await api('/api/canvases', 'POST', { name: 'Shader 独立验收' })
const url = `${origin}/c/${canvas.id}`
const browser = await puppeteer.launch({
  executablePath: chromePath,
  headless: true,
  args: ['--enable-webgl', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
})
const evidence = {
  canvas: canvas.id,
  viewport: [1703, 1126],
  catalogue: {},
  browserErrors: [],
  effects: {},
  operations: {},
}
const layerSelector = (id) => `canvas[data-doop-shader-effect="${id}"]`

async function drawBytes(frame, id) {
  return frame.$eval(layerSelector(id), (canvas) => {
    const small = globalThis.document.createElement('canvas')
    small.width = 128
    small.height = 96
    const context = small.getContext('2d')
    context.drawImage(canvas, 0, 0, small.width, small.height)
    return [...context.getImageData(0, 0, small.width, small.height).data]
  })
}

const difference = (before, after) =>
  Number((before.reduce((sum, value, index) => sum + Math.abs(value - after[index]), 0) / before.length).toFixed(3))

async function image(frame, id, filename) {
  const raw = await frame.$eval(layerSelector(id), (canvas) => canvas.toDataURL())
  await sharp(Buffer.from(raw.split(',')[1], 'base64'))
    .resize(800, 600)
    .png()
    .toFile(path.join(output, filename))
}

async function artboard(page, id) {
  const title = translateShader('zh-CN', shaderCatalog[id].name)
  const iframe = await page.waitForSelector(`iframe[title=${JSON.stringify(title)}]`, { timeout: 20000 })
  const frame = await iframe.contentFrame()
  await frame
    .waitForSelector(`${layerSelector(id)}[data-v-shader-status="ready"]`, { timeout: 20000 })
    .catch(async () => {
      const status = await frame
        .$eval(layerSelector(id), (element) => element.getAttribute('data-v-shader-status'))
        .catch(() => null)
      throw new Error(`${id}: ${status ?? 'no live shader'}`)
    })
  return frame
}

async function inputAttribute(frame, id) {
  return frame.$eval(layerSelector(id), (element) => JSON.parse(element.getAttribute('data-doop-shader-settings')))
}

async function waitForValue(frame, id, name, value) {
  await frame.waitForFunction(
    (selector, name, value) =>
      JSON.parse(globalThis.document.querySelector(selector)?.getAttribute('data-doop-shader-settings') ?? '{}')
        .values?.[name] === value,
    { timeout: 12000 },
    layerSelector(id),
    name,
    value,
  )
}

async function setValue(page, id, name, value) {
  const field = shaderCatalog[id].controls.find((item) => item.name === name)
  const displayed = value * (field.unit === '%' ? 100 : 1)
  const range = `[data-shader-inspector="${id}"] [data-shader-range="${name}"]`
  const input = await page.$(`${range} + label input`)
  assert(input, `${id} has no editable ${name} field`)
  await input.focus()
  await input.evaluate((field) => field.select())
  await page.keyboard.type(String(displayed))
  await page.keyboard.press('Enter')
}

async function saveEvidence() {
  await writeFile(path.join(output, 'operations.json'), JSON.stringify(evidence, null, 2))
}

try {
  const page = await browser.newPage()
  page.on('pageerror', (error) => evidence.browserErrors.push(error.message))
  await page.setViewport({ width: 1703, height: 1126, deviceScaleFactor: 1 })
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }])
  await page.evaluateOnNewDocument(() => {
    if (globalThis.window.top !== globalThis.window) return
    globalThis.localStorage.setItem('doop-theme', 'dark')
    globalThis.localStorage.setItem('doop-locale', 'zh-CN')
  })
  await page.goto(url, { waitUntil: 'domcontentloaded' })
  const library = '[data-canvas-tool-rail] button[aria-label="着色器"]'
  const libraryButton = await page.waitForSelector(library, { timeout: 45000 })
  await libraryButton.focus()
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => {
    const images = [...globalThis.document.querySelectorAll('[data-shader-tile] img')]
    return images.length === 30 && images.every((image) => image.naturalWidth)
  })
  evidence.catalogue = await page.$$eval('[data-shader-library] section', (sections) =>
    sections.map((section) => ({
      group: section.querySelector('h3').textContent,
      count: section.querySelectorAll('[data-shader-tile]').length,
      previews: [...section.querySelectorAll('img')].map((image) => [
        image.clientWidth,
        image.clientHeight,
        image.naturalWidth,
        image.naturalHeight,
      ]),
    })),
  )
  await page.screenshot({ path: path.join(output, '01-doop-gallery.png') })
  await page.waitForFunction(
    () => globalThis.document.activeElement?.getAttribute('data-shader-tile') === 'paper-texture',
  )
  await page.keyboard.press('Escape')
  await page.waitForFunction((selector) => globalThis.document.activeElement?.matches(selector), {}, library)
  evidence.operations.libraryFocus = { firstTile: true, restoredTrigger: true }

  for (const [index, id] of effects.entries()) {
    try {
      await page.locator(library).click()
      await page.locator(`[data-shader-tile="${id}"]`).click()
      await page.waitForSelector(`[data-shader-inspector="${id}"]`)
      const frame = await artboard(page, id)
      const defaults = await inputAttribute(frame, id)
      const before = await drawBytes(frame, id)
      assert(
        before.some((value) => value > 4),
        `${id} rendered no pixels`,
      )
      const key = ['mesh-gradient', 'fluted-glass', 'liquid-metal'].includes(id)
      const dimensions = await frame.$eval(layerSelector(id), (el) => [el.clientWidth, el.clientHeight])
      assert.deepEqual(dimensions, [800, 600])
      await image(frame, id, `${id}-default.png`)
      if (key) await page.screenshot({ path: path.join(output, `${id}-editor.png`) })
      if (id === 'paper-texture') {
        const folds = '[data-shader-range="folds"]'
        await page.locator('button[aria-label="关闭 褶皱"]').click()
        await waitForValue(frame, id, 'folds', 0)
        await page.waitForSelector(folds, { hidden: true })
        await page.locator('button[aria-label="启用 褶皱"]').click()
        await waitForValue(frame, id, 'folds', 0.4)
        await page.waitForSelector(folds)
        await page.locator('[data-shader-inspector="paper-texture"] button[title="折痕"]').click()
        await page.waitForSelector('[data-shader-range="crumples"]')
        assert.equal(await page.$(folds), null)
        await page.screenshot({ path: path.join(output, 'paper-texture-optional-controls.png') })
        await page.locator('[data-shader-inspector="paper-texture"] button[title="默认"]').click()
        await waitForValue(frame, id, 'folds', 0.5)
        evidence.operations.paperTextureSections = { disabled: 0, enabled: 0.4, creasedHidesFolds: true }
      }
      if (id === 'halftone-cmyk') {
        const sections = await page.$$eval(
          '[data-shader-inspector="halftone-cmyk"] [data-property-section]',
          (panels) =>
            panels.map((panel) => [
              panel.querySelector('h3')?.textContent,
              panel.querySelectorAll('input[type="range"]').length,
            ]),
        )
        assert.deepEqual(
          sections.filter(([title]) => ['增益', '填充量'].includes(title)),
          [
            ['增益', 4],
            ['填充量', 4],
          ],
        )
        evidence.operations.cmykSections = { gain: 4, flood: 4 }
      }
      if (id === 'mesh-gradient') {
        const inspector = '[data-shader-inspector="mesh-gradient"]'
        const scale = await page.$(`${inspector} [data-shader-range="scale"] + label input`)
        const slider = await page.$('[data-shader-inspector="mesh-gradient"] [data-shader-range="distortion"]')
        assert(scale && slider)
        await scale.focus()
        await page.keyboard.press('Tab')
        assert(
          await slider.evaluate(
            (element) =>
              element === globalThis.document.activeElement &&
              element.matches(':focus-visible') &&
              globalThis.getComputedStyle(element).outlineStyle === 'solid',
          ),
          'Tab from the scale value did not show keyboard focus on the distortion slider',
        )
        await page.screenshot({ path: path.join(output, 'mesh-gradient-focus-editor.png') })
        await page.keyboard.press('Tab')
        assert(
          await page.$eval('[data-shader-range="distortion"] + label input', (input) => {
            const field = input.closest('label')
            return (
              field &&
              input === globalThis.document.activeElement &&
              globalThis.getComputedStyle(field).outlineStyle === 'solid'
            )
          }),
          'Tab from the distortion slider did not focus its numeric value',
        )
        evidence.operations.keyboardFocus = { slider: true, number: true }
        const picker = `${inspector} button[aria-label="选择前景色 1"]`
        await page.locator(picker).click()
        const hex = await page.waitForSelector('[data-slot="popover-content"] input[aria-label="十六进制颜色"]')
        await hex.focus()
        await hex.evaluate(
          (el) =>
            new Promise((resolve) =>
              globalThis.requestAnimationFrame(() => {
                el.select()
                resolve(undefined)
              }),
            ),
        )
        await page.keyboard.type('#2074d6')
        await page.keyboard.press('Enter')
        await frame.waitForFunction(
          (selector) =>
            JSON.parse(globalThis.document.querySelector(selector)?.getAttribute('data-doop-shader-settings') ?? '{}')
              .values?.colors?.at(-1)
              ?.toLowerCase()
              .startsWith('#2074d6'),
          { timeout: 12000 },
          layerSelector(id),
        )
        await page.screenshot({ path: path.join(output, 'mesh-gradient-color-picker.png') })
        await page.keyboard.press('Escape')
        await page.waitForFunction((selector) => globalThis.document.activeElement?.matches(selector), {}, picker)
        await page.locator(`${inspector} button[aria-label="添加颜色"]`).click()
        const beforeSample = await frame.waitForFunction(
          (selector) => {
            const colors = JSON.parse(
              globalThis.document.querySelector(selector)?.getAttribute('data-doop-shader-settings') ?? '{}',
            ).values?.colors
            return colors?.length === 5 && colors[4] === colors[3] ? colors.length : 0
          },
          { timeout: 12000 },
          layerSelector(id),
        )
        await page.locator(`${inspector} [data-shader-palette-trigger]`).click()
        await page.waitForSelector('[data-shader-palette-picker]', { visible: true })
        const sample = await (await frame.$(layerSelector(id))).clickablePoint()
        await page.mouse.click(sample.x, sample.y)
        await frame.waitForFunction(
          (selector, length) =>
            JSON.parse(globalThis.document.querySelector(selector)?.getAttribute('data-doop-shader-settings') ?? '{}')
              .values?.colors?.length > length,
          { timeout: 16000 },
          layerSelector(id),
          await beforeSample.jsonValue(),
        )
        evidence.operations.shaderPalette = {
          pickerWritesColor: true,
          escapeRestoresFocus: true,
          sampled: (await inputAttribute(frame, id)).values.colors.length,
        }
        await page.locator(`${inspector} button[title="默认"]`).click()
        await frame.waitForFunction(
          (selector) =>
            JSON.parse(globalThis.document.querySelector(selector)?.getAttribute('data-doop-shader-settings') ?? '{}')
              .preset === 'Default',
          { timeout: 12000 },
          layerSelector(id),
        )
      }

      const [property, changed] = variation[id]
      await setValue(page, id, property, changed)
      await waitForValue(frame, id, property, changed)
      const delta = difference(before, await drawBytes(frame, id))
      assert(delta >= 0.25, `${id} ${property} only changed ${delta} of 255`)
      await image(frame, id, `${id}-edited.png`)

      const current = await api(`/api/canvases/${canvas.id}`)
      const stored = current.frames.find(({ html }) => html.includes(`data-doop-shader-effect="${id}"`))
      assert(stored?.html.match(new RegExp(`&quot;${property}&quot;:${changed}`)), `${id} was not saved`)
      await writeFile(path.join(output, `${id}.html.txt`), stored.html)
      evidence.effects[id] = {
        frame: stored.id,
        dimensions,
        property,
        default: defaults.values[property],
        changed,
        delta,
        persisted: true,
      }

      if (id === 'mesh-gradient') {
        const beforeDrag = await drawBytes(frame, id)
        const range = await page.$('[data-shader-inspector="mesh-gradient"] [data-shader-range="distortion"]')
        await range.scrollIntoView()
        const bounds = await range.boundingBox()
        await page.mouse.move(bounds.x + bounds.width * 0.17, bounds.y + bounds.height / 2)
        await page.mouse.down()
        await page.mouse.move(bounds.x + bounds.width * 0.64, bounds.y + bounds.height / 2, { steps: 6 })
        const during = await drawBytes(frame, id)
        assert(difference(during, beforeDrag) > 1, 'drag did not repaint the artboard before pointer up')
        assert(difference(during, await drawBytes(frame, id)) < 0.1)
        assert.equal((await inputAttribute(frame, id)).values.distortion, changed)
        const displayed = await page.$eval('[data-shader-range="distortion"] + label input', (input) =>
          Number(input.value),
        )
        assert(displayed > 30, 'visible field did not follow the slider')
        await page.screenshot({ path: path.join(output, 'mesh-gradient-slider-live.png') })
        await page.mouse.up()
        await waitForValue(frame, id, 'distortion', displayed / 100)
        await range.evaluate((el) => el.blur())
        const mod = process.platform === 'darwin' ? 'Meta' : 'Control'
        await page.keyboard.down(mod)
        await page.keyboard.press('z')
        await page.keyboard.up(mod)
        await waitForValue(frame, id, 'distortion', changed)
        await page.keyboard.down(mod)
        await page.keyboard.down('Shift')
        await page.keyboard.press('z')
        await page.keyboard.up('Shift')
        await page.keyboard.up(mod)
        await waitForValue(frame, id, 'distortion', displayed / 100)
        evidence.operations.sliderUndoRedo = { displayed, undo: changed, redo: displayed / 100 }
        await page.locator('[data-shader-inspector="mesh-gradient"] button[title="墨水"]').click()
        await waitForValue(frame, id, 'rotation', 90)
        await page.screenshot({ path: path.join(output, 'mesh-gradient-ink-editor.png') })
        evidence.operations.meshPreset = 'Ink'
        const beforeColor = await drawBytes(frame, id)
        const color = await page.$('[data-shader-inspector="mesh-gradient"] input[aria-label="前景色 1"]')
        await color.focus()
        await color.evaluate((field) => field.select())
        await page.keyboard.type('1261B0')
        await page.keyboard.press('Enter')
        await frame.waitForFunction(
          (selector) => {
            const values = JSON.parse(
              globalThis.document.querySelector(selector)?.getAttribute('data-doop-shader-settings') ?? '{}',
            ).values
            return values?.colors?.at(-1) === '#1261b0ff'
          },
          { timeout: 12000 },
          layerSelector(id),
        )
        const colorDelta = difference(beforeColor, await drawBytes(frame, id))
        assert(colorDelta > 1)
        const playing = await browser.newPage()
        try {
          const element = /data-doop-id="([a-z0-9]{6})"/.exec(stored.html)?.[1]
          assert(element, 'mesh has no persistent element identifier')
          await playing.setViewport({ width: 1703, height: 1126 })
          await playing.goto(`${url}?frame=${stored.id}&element=${element}`, { waitUntil: 'domcontentloaded' })
          await playing.waitForSelector('[data-shader-inspector="mesh-gradient"]')
          const live = await artboard(playing, id)
          const time0 = await drawBytes(live, id)
          let motion = 0
          for (let attempt = 0; attempt < 12 && motion <= 0.1; attempt++) {
            await delay(250)
            motion = difference(time0, await drawBytes(live, id))
          }
          assert(motion > 0.1, 'mesh did not animate')
          await setValue(playing, id, 'speed', 0)
          await waitForValue(live, id, 'speed', 0)
          const frozen = await drawBytes(live, id)
          await delay(250)
          assert.equal(difference(frozen, await drawBytes(live, id)), 0)
          const paused = await inputAttribute(live, id)
          evidence.operations.meshColorAndPause = { colorDelta, motion, frozenTimeMs: paused.values.frame }
          await setValue(playing, id, 'speed', 1)
          await waitForValue(live, id, 'speed', 1)
        } finally {
          await playing.close()
          await page.bringToFront()
        }
        await image(frame, id, 'mesh-gradient-final.png')
      }
      if (id === 'fluted-glass' || id === 'liquid-metal') {
        const file = path.join(output, `${id}-replacement.png`)
        if (id === 'fluted-glass') {
          await sharp('public/shaders/flowers.webp').resize(600, 300).modulate({ hue: 135 }).flop().png().toFile(file)
        } else {
          const original = Buffer.from(
            '<svg width="320" height="220" xmlns="http://www.w3.org/2000/svg"><path fill="white" d="M160 18l122 184H38z"/></svg>',
          )
          await sharp(original).png().toFile(file)
        }
        const prior = await drawBytes(frame, id)
        const input = await page.$(`[data-shader-inspector="${id}"] input[type="file"]`)
        await input.uploadFile(file)
        await frame.waitForFunction(
          (selector) =>
            globalThis.document.querySelector(selector)?.getAttribute('data-doop-shader-textures')?.includes('/a/'),
          { timeout: 20000 },
          layerSelector(id),
        )
        await artboard(page, id)
        const change = difference(prior, await drawBytes(frame, id))
        assert(change > 1, `${id} replacement did not change the rendering`)
        await page.screenshot({ path: path.join(output, `${id}-replacement-editor.png`) })
        await image(frame, id, `${id}-final.png`)
        const originalMaskPreview =
          id === 'liquid-metal' &&
          (await page.$eval('[data-shader-inspector="liquid-metal"] button[aria-label="替换遮罩"] img', (img) =>
            img.src.startsWith('data:image/png;base64,'),
          ))
        if (id === 'liquid-metal') assert(originalMaskPreview)
        evidence.operations[id] = {
          replacement: path.basename(file),
          delta: change,
          ...(originalMaskPreview ? { originalMaskPreview } : {}),
        }
      }
      if (id === 'gem-smoke') {
        const inspector = '[data-shader-inspector="gem-smoke"]'
        const shape = `${inspector} select[aria-label="形状"]`
        await page.waitForSelector(shape)
        const mask = path.join(output, 'liquid-metal-replacement.png')
        const file = await page.$(`${inspector} input[type="file"]`)
        await file.uploadFile(mask)
        await page.waitForSelector(`${inspector} button[aria-label="替换遮罩"]`)
        assert.equal(await page.$(shape), null)
        await artboard(page, id)
        await page.screenshot({ path: path.join(output, 'gem-smoke-uploaded.png') })
        await page.locator(`${inspector} button[aria-label="移除遮罩"]`).click()
        await page.waitForSelector(shape)
        await artboard(page, id)
        evidence.operations.gemSmokeShape = { customMaskHidesShape: true, removingMaskRestoresShape: true }
      }

      // Keep every saved object exportable. Park previous objects out of view to
      // avoid exhausting Chromium's per-document live WebGL context budget.
      await api(`/api/frames/${stored.id}`, 'PATCH', { x: 3000 + index * 1000 })
      if (key) {
        const reopened = await api(`/api/canvases/${canvas.id}`)
        const item = reopened.frames.find(({ id }) => id === stored.id)
        await writeFile(path.join(output, `${id}-final.html.txt`), item.html)
      }
    } catch (error) {
      evidence.effects[id] = { ...evidence.effects[id], error: error.message }
      await page.screenshot({ path: path.join(output, `${id}-error.png`) }).catch(() => undefined)
      const current = await api(`/api/canvases/${canvas.id}`)
      const stored = current.frames.find(({ html }) => html.includes(`data-doop-shader-effect="${id}"`))
      if (stored) await api(`/api/frames/${stored.id}`, 'PATCH', { x: 3000 + index * 1000 })
    }
    console.log(id, JSON.stringify(evidence.effects[id]))
    await saveEvidence()
  }
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForSelector(library)
  const reopened = await api(`/api/canvases/${canvas.id}`)
  for (const [id, item] of Object.entries(evidence.effects)) {
    if (item.frame) {
      const saved = reopened.frames.find((frame) => frame.id === item.frame)
      item.reopened = saved?.html.includes(`data-doop-shader-effect="${id}"`) ?? false
      if (saved && !item.error) {
        const element = /data-doop-id="([a-z0-9]{6})"/.exec(saved.html)?.[1]
        const query = new URLSearchParams({ frame: saved.id, ...(element ? { element } : {}) })
        await page.goto(`${url}?${query.toString()}`, { waitUntil: 'domcontentloaded' })
        await page.waitForSelector(library)
        const loaded = await artboard(page, id)
        const persistedSettings = await loaded.evaluate(
          (html, selector) => {
            const original = new globalThis.DOMParser().parseFromString(html, 'text/html').querySelector(selector)
            return (
              original?.getAttribute('data-doop-shader-settings') ===
              globalThis.document.querySelector(selector)?.getAttribute('data-doop-shader-settings')
            )
          },
          saved.html,
          layerSelector(id),
        )
        assert(persistedSettings, `${id} did not reopen with its saved settings`)
        item.reopenedRender = persistedSettings
        await api(`/api/frames/${saved.id}/approval`, 'PUT', {
          status: 'ready_for_dev',
          expectedUpdatedAt: saved.updatedAt,
        })
      }
    }
  }
  await saveEvidence()
  assert(
    Object.values(evidence.effects).every((result) => !result.error),
    'One or more effects failed the real Editor check',
  )
  console.log(`Verified ${effects.length} shader effects on ${url}`)
} finally {
  await saveEvidence()
  await browser.close()
}
