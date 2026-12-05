import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { parseColor, toHexDigits } from '@orshot/colorshot'
import puppeteer from 'puppeteer-core'

const [, , origin, output, chromePath] = process.argv
if (!origin || !output || !chromePath || !/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin)) {
  throw new Error('Usage: node scripts/bench/shader-palette.mjs http://127.0.0.1:14885 OUTPUT CHROME_PATH')
}
await mkdir(output, { recursive: true })

async function api(route, method = 'GET', body) {
  const response = await fetch(origin + route, {
    method,
    ...(body && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  })
  if (!response.ok) throw new Error(`${method} ${route}: ${response.status} ${await response.text()}`)
  return response.json()
}

const file = await api('/api/canvases', 'POST', { name: 'Shader palette isolated replay' })
const url = `${origin}/c/${file.id}`
const title = 'Shader palette sample'
const shader = 'canvas[data-doop-shader-effect="mesh-gradient"]'
const inspector = '[data-shader-inspector="mesh-gradient"]'
const trigger = `${inspector} [data-shader-palette-trigger]`
const overlay = '[data-shader-palette-picker]'
const browser = await puppeteer.launch({
  executablePath: chromePath,
  headless: true,
  args: ['--enable-webgl', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
})

try {
  const page = await browser.newPage()
  await page.setViewport({ width: 1500, height: 810 })
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }])
  await page.evaluateOnNewDocument(() => {
    if (window.top !== window) return
    localStorage.setItem('doop-theme', 'dark')
    localStorage.setItem('doop-locale', 'en')
  })
  await page.goto(url)
  await page.locator('[data-canvas-tool-rail] button[aria-label="Shader library"]').click()
  await page.locator('[data-shader-tile="mesh-gradient"]').click()
  await page.waitForSelector(inspector)

  const { frames } = await api(`/api/canvases/${file.id}`)
  const fixture = frames.find((frame) => frame.html.includes('mesh-gradient'))
  assert(fixture)
  const html = await page.evaluate(
    (html, shader) => {
      const doc = new DOMParser().parseFromString(html, 'text/html')
      const canvas = doc.querySelector(shader)
      canvas.style.cssText = 'display:block;position:absolute;left:280px;top:63px;width:350px;height:350px;margin:0;'
      canvas.width = canvas.height = 350
      canvas.setAttribute('data-doop-shader-speed', '0')
      const settings = JSON.parse(canvas.getAttribute('data-doop-shader-settings'))
      settings.values.speed = 0
      canvas.setAttribute('data-doop-shader-settings', JSON.stringify(settings))
      doc.body.removeAttribute('data-doop-canvas-element')
      doc.body.style.background = '#ffffff'
      canvas.insertAdjacentHTML(
        'beforebegin',
        `<div id="alpha" style="position:absolute;left:35px;top:50px;width:197px;height:153px;background:rgb(255 48 0 / .5)"></div>
         <div id="solid" style="position:absolute;left:35px;top:226px;width:197px;height:144px;background:#1e5afe"></div>
         <div id="gradient" style="position:absolute;left:35px;top:385px;width:197px;height:60px;background:linear-gradient(180deg, rgb(255 48 0 / .5), rgb(39 75 255 / .2))"></div>
         <div id="transparent-stop" style="position:absolute;left:280px;top:427px;width:197px;height:40px;background:linear-gradient(180deg, rgb(255 48 0 / .5), rgb(39 75 255 / 0))"></div>`,
      )
      return '<!doctype html>\n' + doc.documentElement.outerHTML
    },
    fixture.html,
    shader,
  )
  await api(`/api/frames/${fixture.id}`, 'PATCH', { html, name: title, width: 705, height: 475 })
  const iframe = await page.waitForSelector(`iframe[title="${title}"]`)
  const frame = await iframe.contentFrame()
  await frame.waitForSelector(`${shader}[data-v-shader-status="ready"]`)
  const selectedLayer = await frame.$(shader)
  await selectedLayer.click()
  await page.waitForSelector(trigger)

  const read = () => frame.$eval(shader, (el) => JSON.parse(el.getAttribute('data-doop-shader-settings')).values.colors)
  const swatches = (colors) =>
    colors.map((value) => {
      const { color } = parseColor(value)
      return [toHexDigits(color), color.alpha]
    })
  const waitFor = (colors) =>
    frame.waitForFunction(
      (shader, colors) =>
        document.querySelector(shader)?.getAttribute('data-v-shader-status') === 'ready' &&
        JSON.stringify(
          JSON.parse(document.querySelector(shader).getAttribute('data-doop-shader-settings')).values.colors,
        ) === JSON.stringify(colors),
      { timeout: 10000 },
      shader,
      colors,
    )
  const waitForCount = (size) =>
    frame.waitForFunction(
      (shader, size) =>
        JSON.parse(document.querySelector(shader).getAttribute('data-doop-shader-settings')).values.colors.length ===
        size,
      { timeout: 10000 },
      shader,
      size,
    )
  const arm = async () => {
    await page.locator(trigger).click()
    await page.waitForSelector(overlay, { visible: true })
  }
  const sample = async (source, count) => {
    await arm()
    // ElementHandle translates the iframe's design box to the stage's client coordinates.
    const paint = await frame.$(source)
    const point = await paint.clickablePoint()
    await page.mouse.click(point.x, point.y)
    await page.waitForSelector(overlay, { hidden: true })
    await waitForCount(count)
    await page.waitForSelector(trigger)
    return read()
  }
  const mod = process.platform === 'darwin' ? 'Meta' : 'Control'
  const undo = async () => {
    await page.keyboard.down(mod)
    try {
      await page.keyboard.press('z')
    } finally {
      await page.keyboard.up(mod)
    }
  }

  const before = await read()
  const pixels = () => frame.$eval(shader, (el) => el.toDataURL())
  const beforePixels = await pixels()
  await page.screenshot({ path: path.join(output, 'palette-before.png') })
  await arm()
  await page.keyboard.press('Escape')
  await page.waitForSelector(overlay, { hidden: true })
  assert.deepEqual(await read(), before)
  assert.equal(await pixels(), beforePixels)
  await page.waitForSelector(trigger)

  const alpha = await sample('#alpha', 1)
  assert.deepEqual(swatches(alpha), [['FF3000', 0.5]])
  assert.notEqual(await pixels(), beforePixels)
  await page.screenshot({ path: path.join(output, 'palette-alpha.png') })
  await undo()
  await waitFor(before)
  const opaque = await sample('#solid', 1)
  assert.deepEqual(swatches(opaque), [['1E5AFE', 1]])
  await page.screenshot({ path: path.join(output, 'palette-opaque.png') })
  await undo()
  await waitFor(before)
  const transparentStop = await sample('#transparent-stop', 2)
  assert.deepEqual(swatches(transparentStop).reverse(), [
    ['274BFF', 0],
    ['FF3000', 0.5],
  ])
  await undo()
  await waitFor(before)
  const gradient = await sample('#gradient', 2)
  assert.deepEqual(swatches(gradient).reverse(), [
    ['274BFF', 0.2],
    ['FF3000', 0.5],
  ])
  await page.screenshot({ path: path.join(output, 'palette-gradient.png') })
  await undo()
  await waitFor(before)
  await page.keyboard.down(mod)
  await page.keyboard.down('Shift')
  await page.keyboard.press('z')
  await page.keyboard.up('Shift')
  await page.keyboard.up(mod)
  await waitFor(gradient)

  const record = {
    canvas: file.id,
    frame: fixture.id,
    viewport: [1500, 810],
    source: { artboard: [705, 475], shader: [350, 350] },
    before: swatches(before).reverse(),
    canceled: true,
    alpha: swatches(alpha),
    opaque: swatches(opaque),
    gradient: swatches(gradient).reverse(),
    transparentStop: swatches(transparentStop).reverse(),
    undo: true,
    redo: true,
  }
  await page.reload()
  const reopened = await (await page.waitForSelector(`iframe[title="${title}"]`)).contentFrame()
  await reopened.waitForSelector(`${shader}[data-v-shader-status="ready"]`)
  const reopenedColors = await reopened.$eval(
    shader,
    (el) => JSON.parse(el.getAttribute('data-doop-shader-settings')).values.colors,
  )
  assert.deepEqual(reopenedColors, gradient)
  await writeFile(path.join(output, 'palette.json'), JSON.stringify({ ...record, reopened: true }, null, 2) + '\n')
  console.log(record)
} finally {
  await browser.close()
}
