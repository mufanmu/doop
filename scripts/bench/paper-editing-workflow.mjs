import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import puppeteer from 'puppeteer-core'

const [address, output, restoreAddress] = process.argv.slice(2)
assert(
  address && output,
  'Usage: node scripts/bench/paper-editing-workflow.mjs <personal origin> <evidence directory> [fresh restore origin]',
)
function loopback(address) {
  const url = new URL(address)
  assert(url.protocol === 'http:' && url.hostname === '127.0.0.1', 'Run on a disposable loopback personal server')
  assert(url.href === `${url.origin}/`, 'Pass the origin without a path')
  return url
}
const origin = loopback(address)
const restoreOrigin = restoreAddress ? loopback(restoreAddress) : null
assert(origin.origin !== restoreOrigin?.origin, 'Use an independent server and an empty data directory for restore')
await mkdir(output, { recursive: true })

async function api(path, data, method = data === undefined ? 'GET' : 'POST', host = origin) {
  const response = await fetch(new URL(path, host), {
    method,
    headers: { Origin: host.origin, 'Content-Type': 'application/json' },
    body: data === undefined ? undefined : JSON.stringify(data),
    redirect: 'error',
  })
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status} ${await response.text()}`)
  return response.json()
}

assert((await api('/api/locale-config')).personalLocal, 'Start the isolated personal build')
if (restoreOrigin) {
  assert((await api('/api/locale-config', undefined, 'GET', restoreOrigin)).personalLocal)
  assert.deepEqual(
    await api('/api/canvases', undefined, 'GET', restoreOrigin),
    [],
    'Start restore in a fresh data directory',
  )
}
const { id: canvasId } = await api('/api/canvases', { name: 'Paper 编辑复验 · 交接清单' })
const board = await api(`/api/canvases/${canvasId}/frames`, {
  name: '渐变复验',
  x: 100,
  y: 80,
  width: 640,
  height: 300,
  html: `<!doctype html>
<html lang="zh-CN"><head><style>
:root { --accent: #6558d9; }
html, body { margin: 0; width: 100%; height: 100%; }
#card { box-sizing: border-box; position: absolute; width: calc(100% - 48px); max-width: 500px;
  left: 24px; top: 44px; min-height: 176px; border-radius: 20px; color: #18263a; padding: 24px;
  display: flex; flex-direction: column; gap: 12px; font-family: "PingFang SC", system-ui, sans-serif; }
h1 { font-size: 28px; margin: 0; }
p { margin: 0; }
</style></head>
<body style="background-image:radial-gradient(circle at 30% 40%, #e1e5fc, #f6f8fb)">
<main id="card" style="background-image:linear-gradient(90deg, var(--accent) 0%, #abc3ed 50%, #dee5fc 100%), linear-gradient(white, white)">
<h1>交接清单</h1><p>字号核对 · 待交接</p><p>图标归档 · 已完成</p>
</main></body></html>`,
})

const viewport = { width: 1440, height: 900, deviceScaleFactor: 1 }
const executablePath =
  process.env.CHROME_PATH ||
  (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : '/usr/bin/chromium')
const browser = await puppeteer.launch({ executablePath, headless: true, defaultViewport: viewport })
const canvasUrl = new URL(`/c/${canvasId}`, origin).href
const errors = []
const externalRequests = []
try {
  const context = await browser.createBrowserContext()
  const page = await context.newPage()
  const cdp = await page.createCDPSession()
  const insertText = (text) => cdp.send('Input.insertText', { text })
  page.setDefaultTimeout(8_000)
  page.on('pageerror', (error) => errors.push(error.message))
  await page.setRequestInterception(true)
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (url.protocol.startsWith('http') && url.origin !== origin.origin) {
      externalRequests.push(url.hostname)
      void request.abort()
    } else void request.continue()
  })
  await page.goto(canvasUrl)
  await page.waitForSelector('.stage [data-frame-title]')
  const dockClose = await page.$('button[aria-label="关闭面板"], button[aria-label="Close panel"]')
  if (dockClose) await dockClose.click()
  const state = async () => (await api(`/api/canvases/${canvasId}`)).frames.find((frame) => frame.id === board.id).html
  const waitFor = async (check, message) => {
    const end = Date.now() + 7_000
    while (Date.now() < end) {
      if (await check()) return
      await new Promise((resolve) => setTimeout(resolve, 35))
    }
    assert.fail(message)
  }
  const screenCenter = (selector) =>
    page.$eval(selector, (element) => {
      const rect = element.getBoundingClientRect()
      return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2, width: rect.width }
    })
  const modifier = process.platform === 'darwin' ? 'Meta' : 'Control'
  async function shortcut(key, shift = false) {
    await page.keyboard.down(modifier)
    if (shift) await page.keyboard.down('Shift')
    await page.keyboard.press(key)
    if (shift) await page.keyboard.up('Shift')
    await page.keyboard.up(modifier)
  }
  async function mouseDrag(selector, dx, dy, onPreview) {
    const { x, y } = await screenCenter(selector)
    const hittable = await page.$eval(
      selector,
      (element, left, top) => element.contains(globalThis.document.elementFromPoint(left, top)),
      x,
      y,
    )
    assert.ok(hittable, `${selector} is covered by the editor chrome`)
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + dx, y + dy, { steps: 5 })
    if (onPreview) await onPreview()
    await page.mouse.up()
  }
  async function chooseGradient(index = 0) {
    const buttons = 'button[aria-label="在画布上编辑渐变"], button[aria-label="Edit gradient on canvas"]'
    try {
      await page.waitForFunction((sel, n) => globalThis.document.querySelectorAll(sel).length > n, {}, buttons, index)
    } catch (error) {
      await page.screenshot({ path: join(output, 'gradient-unavailable.png') })
      throw error
    }
    const handle = (await page.$$(buttons))[index]
    await handle.click()
    await page.waitForSelector('[data-canvas-gradient]')
  }

  // Click the board title for its fill, then deep-select the card for the layer fill.
  await page.click('[data-frame-title]')
  await chooseGradient()
  const center = '[data-gradient-handle="center"]'
  const radialBefore = await state()
  await mouseDrag(center, 50, 35, async () => assert.equal(await state(), radialBefore))
  await waitFor(async () => (await state()) !== radialBefore, 'radial center drag did not save')
  const radialAfter = await state()
  assert.match(radialAfter, /radial-gradient\(circle at (?!30% 40%)/)
  await page.screenshot({ path: join(output, 'radial-center.png') })
  await page.keyboard.press('Escape')
  await page.waitForSelector('[data-canvas-gradient]', { hidden: true })

  const frame = await page.waitForSelector('iframe[title="渐变复验"]')
  const outer = await frame.boundingBox()
  const zoom = await page.$eval('.stage', (stage) => parseFloat(stage.style.getPropertyValue('--zoom')))
  await page.keyboard.down(modifier)
  await page.mouse.click(outer.x + 330 * zoom, outer.y + 58 * zoom)
  await page.keyboard.up(modifier)
  await chooseGradient()
  const stop = '[data-gradient-handle="stop:1"]'
  const angle = '[data-gradient-handle="end"]'
  const cardRuntime = await frame.contentFrame()
  const readGradient = () =>
    cardRuntime.$eval('#card', (element) => globalThis.getComputedStyle(element).backgroundImage)

  await mouseDrag(stop, 50, 0, async () => {
    await waitFor(async () => !(await readGradient()).includes('50%'), 'stop drag showed no preview')
    assert.equal(await state(), radialAfter)
  })
  await waitFor(async () => (await state()) !== radialAfter, 'stop drag did not save')
  const stopAfter = await state()
  assert.match(stopAfter, /var\(--accent\)/)
  assert.match(stopAfter, /linear-gradient\(white, white\)/)
  const begin = await screenCenter(angle)
  await page.mouse.move(begin.x, begin.y)
  await page.mouse.down()
  await page.mouse.move(begin.x - 40, begin.y + 55, { steps: 5 })
  await waitFor(async () => !(await readGradient()).includes('90deg'), 'angle drag showed no preview')
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await waitFor(async () => (await readGradient()).includes('90deg'), 'Escape did not restore the angle')
  assert.equal(await state(), stopAfter)

  await shortcut('Minus')
  await waitFor(
    () => page.$eval('.stage', (stage, before) => parseFloat(stage.style.getPropertyValue('--zoom')) < before, zoom),
    'canvas did not zoom',
  )
  assert.ok(Math.abs((await screenCenter(angle)).width - begin.width) < 1)
  await mouseDrag(angle, -35, 60)
  await waitFor(async () => !/linear-gradient\(90deg/.test(await state()), 'angle drag at zoom did not save')
  const angleAfter = await state()
  assert.doesNotMatch(angleAfter, /linear-gradient\(90deg/)
  await page.screenshot({ path: join(output, 'linear-handles.png') })
  await shortcut('z')
  await waitFor(async () => (await state()) === stopAfter, 'one undo did not undo the whole angle drag')
  await shortcut('z', true)
  await waitFor(async () => (await state()) === angleAfter, 'redo did not restore the angle')
  await page.reload()
  await page.waitForSelector('iframe[title="渐变复验"]')
  assert.equal(await state(), angleAfter)

  const { id: editingCanvas } = await api('/api/canvases', { name: '手工编辑 · 交接清单' })
  const editingUrl = new URL(`/c/${editingCanvas}`, origin).href
  const readCanvas = () => api(`/api/canvases/${editingCanvas}`)
  const readBoard = async () => (await readCanvas()).frames[0]
  await page.goto(editingUrl)
  await page.waitForSelector('.stage')
  const closeDock = await page.$('button[aria-label="关闭面板"], button[aria-label="Close panel"]')
  if (closeDock) await closeDock.click()
  await shortcut('Digit0')

  async function draw(key, start, end) {
    await page.keyboard.press(key)
    await page.mouse.move(...start)
    await page.mouse.down()
    await page.mouse.move(...end, { steps: 6 })
    await page.mouse.up()
  }

  await draw('KeyF', [404, 162], [1044, 482])
  await waitFor(async () => !!(await readBoard()), 'F did not create an artboard')
  const authored = await readBoard()
  assert.deepEqual([authored.width, authored.height], [640, 320])
  const authoredElement = await page.waitForSelector(`iframe[title="${authored.name}"]`)
  const artboard = await authoredElement.contentFrame()
  async function artboardPoint(x, y) {
    const box = await authoredElement.boundingBox()
    const current = await readBoard()
    const scale = box.width / current.width
    return [box.x + x * scale, box.y + y * scale]
  }
  async function addText(x, y, value) {
    await page.keyboard.press('KeyT')
    await page.mouse.click(...(await artboardPoint(x, y)))
    await page.waitForSelector('textarea[data-drawing-input]')
    await insertText(value)
    await shortcut('Enter')
    await waitFor(async () => (await readBoard()).html.includes(value), 'T did not save the new text')
  }
  async function pickLayer(selector, { deep = false, add = false } = {}) {
    const rect = await artboard.$eval(selector, (element) => {
      const bounds = element.getBoundingClientRect()
      return { x: bounds.x + Math.min(bounds.width / 2, 30), y: bounds.y + bounds.height / 2 }
    })
    if (deep) await page.keyboard.down(modifier)
    if (add) await page.keyboard.down('Shift')
    await page.mouse.click(...(await artboardPoint(rect.x, rect.y)))
    if (add) await page.keyboard.up('Shift')
    if (deep) await page.keyboard.up(modifier)
  }
  async function shiftKey(key) {
    await page.keyboard.down('Shift')
    await page.keyboard.press(key)
    await page.keyboard.up('Shift')
  }
  async function waitForPick(selector) {
    const id = await artboard.$eval(selector, (element) => element.id)
    await page.waitForFunction(
      (key) => globalThis.document.querySelector(`[data-row-key="${key}"][aria-selected="true"]`),
      {},
      `${authored.id}|#${id}`,
    )
  }

  await addText(42, 32, '交接清单草稿')
  const titleLayer = 'p[data-doop-drawing="text"]'
  await artboard.waitForSelector(titleLayer)
  await pickLayer(titleLayer)
  await page.waitForSelector('[data-element-outline]')
  await page.keyboard.press('Enter')
  await artboard.waitForSelector('[contenteditable="true"]')
  await insertText('交接清单')
  await page.keyboard.press('Escape')
  await artboard.waitForSelector('[contenteditable="true"]', { hidden: true })
  await waitFor(async () => (await readBoard()).html.includes('>交接清单<'), 'Enter text edit did not save')
  await page.keyboard.press('Escape')
  await page.waitForSelector('[data-frame-selection]')

  await draw('KeyR', await artboardPoint(42, 100), await artboardPoint(102, 147))
  await artboard.waitForSelector('[data-doop-drawing="rectangle"]')
  await addText(42, 176, '字号核对 · 待交接')
  const labelLayer = `${titleLayer}:nth-of-type(2)`
  await artboard.waitForSelector(labelLayer)
  await waitForPick(labelLayer)
  await page.keyboard.press('KeyV')
  await page.waitForSelector('button[aria-pressed="true"]:is([aria-label="选择"], [aria-label="Select"])')
  await pickLayer(titleLayer, { deep: true })
  await waitForPick(titleLayer)
  await pickLayer('[data-doop-drawing="rectangle"]', { add: true })
  await pickLayer(labelLayer, { add: true })
  await waitForPick(labelLayer)
  await page.waitForFunction(() => globalThis.document.querySelectorAll('[data-picked-element]').length >= 2)
  await shiftKey('KeyA')
  const group = '[data-doop-drawing="group"]'
  await artboard.waitForSelector(group)
  await waitFor(async () => (await readBoard()).html.includes('display: flex'), 'Wrap in flex did not save')
  const gap = '[data-flex-handle="row-gap"]'
  await page.waitForSelector(gap)
  const gapBefore = +(await page.$eval(gap, (button) => button.dataset.flexValue))
  const columnsBefore = (await readBoard()).html
  await mouseDrag(gap, 0, 14, async () => {
    await waitFor(
      () =>
        artboard.$eval(
          group,
          (element, value) => parseFloat(globalThis.getComputedStyle(element).rowGap) > value,
          gapBefore,
        ),
      'gap drag showed no preview',
    )
    assert.equal((await readBoard()).html, columnsBefore)
  })
  await waitFor(async () => (await readBoard()).html !== columnsBefore, 'gap drag did not save')
  const gapAfter = (await readBoard()).html
  await mouseDrag('[data-flex-handle="padding-left"]', 18, 0)
  await waitFor(async () => (await readBoard()).html.includes('padding-left: 18px'), 'padding drag did not save')
  await page.screenshot({ path: join(output, 'drawn-layout.png') })
  await shortcut('z')
  await waitFor(async () => (await readBoard()).html === gapAfter, 'one undo did not undo the whole padding drag')
  await shortcut('z', true)
  await waitFor(async () => (await readBoard()).html.includes('padding-left: 18px'), 'padding redo did not restore it')

  await page.keyboard.press('Enter')
  await page.waitForSelector('[data-element-outline]')
  await page.keyboard.press('Escape')
  await page.waitForSelector(gap)
  await shiftKey('Escape')
  await page.waitForSelector('[data-element-outline]', { hidden: true })
  await shortcut('Slash')
  const external = 'button[aria-label="关闭面板"], button[aria-label="Close panel"]'
  await page.waitForSelector(external)
  assert.ok(
    await page.evaluate(
      () =>
        globalThis.document.body.innerText.includes('连接外部 Agent') ||
        globalThis.document.body.innerText.includes('Connect an external agent'),
    ),
  )
  const dockWidth = '[data-activity-resize="width"]'
  const dockHeight = '[data-activity-resize="height"]'
  const dockSize = () =>
    Promise.all(
      [dockWidth, dockHeight].map((selector) =>
        page.$eval(selector, (handle) => Number(handle.getAttribute('aria-valuenow'))),
      ),
    )
  assert.equal(await page.$eval(dockWidth, (handle) => handle.parentElement.querySelectorAll('[role="tab"]').length), 4)
  const oldDock = await dockSize()
  await mouseDrag(dockWidth, 60, 0)
  await mouseDrag(dockHeight, 0, -44)
  const resizedDock = await dockSize()
  assert.deepEqual(resizedDock, [oldDock[0] + 60, oldDock[1] + 44])
  await page.screenshot({ path: join(output, 'resized-dock.png') })
  await page.click(external)

  async function control(labels, selector = 'button, [role="tab"], [role="menuitem"]') {
    const handle = await page.waitForFunction(
      (values, query) =>
        [...globalThis.document.querySelectorAll(query)].find((element) => {
          return values.includes(element.textContent.trim()) && element.getBoundingClientRect().height > 0
        }),
      {},
      labels,
      selector,
    )
    await handle.asElement().click()
  }

  // Keep the artboard's drawn card and use its own HTML tab for CSS media
  // rules. The wrapper, both drawn text layers and the shape keep their IDs.
  await pickLayer(group)
  await page.waitForSelector(gap)
  await control(['HTML'], '[role="tab"]')
  const htmlField = await page.waitForSelector('textarea[spellcheck="false"]')
  const responsive = await htmlField.evaluate((field) => {
    const template = globalThis.document.createElement('template')
    template.innerHTML = field.value
    const card = template.content.firstElementChild
    const oldHeading = card.querySelector('p')
    const heading = globalThis.document.createElement('h1')
    for (const attr of oldHeading.attributes) heading.setAttribute(attr.name, attr.value)
    heading.textContent = oldHeading.textContent
    heading.style.width = '168px'
    heading.style.height = 'auto'
    heading.setAttribute('data-doop-prop', 'title')
    oldHeading.replaceWith(heading)
    const status = globalThis.document.createElement('div')
    status.id = 'task-status'
    status.className = 'task-status'
    status.style.cssText = 'min-width:0; width:184px; padding:4px;'
    const note = card.querySelector('p')
    note.style.width = '100%'
    note.style.height = 'auto'
    note.before(status)
    status.append(note)
    const rules = globalThis.document.createElement('style')
    rules.textContent = `
      [data-card-role="checklist"] { flex-direction: row; }
      @media (max-width: 520px) {
        [data-card-role="checklist"] { flex-direction: column; align-items: flex-start; }
      }`
    card.prepend(rules)
    card.id = 'checklist-card'
    card.dataset.cardRole = 'checklist'
    card.style.removeProperty('flex-direction')
    card.style.boxSizing = 'border-box'
    card.style.width = 'calc(100% - 84px)'
    card.style.maxWidth = '556px'
    card.style.flexWrap = 'wrap'
    card.style.gap = '12px'
    card.style.padding = '16px 18px'
    card.style.borderRadius = '20px'
    return card.outerHTML
  })
  await htmlField.click()
  await htmlField.evaluate((field) => field.select())
  await insertText(responsive)
  await waitFor(
    async () => (await readBoard()).html.includes('@media (max-width: 520px)'),
    'responsive CSS did not save',
  )
  await control(['设计', 'Design'], '[role="tab"]')
  await artboard.waitForSelector('#checklist-card')
  const direction = () => artboard.$eval('#checklist-card', (card) => globalThis.getComputedStyle(card).flexDirection)
  assert.equal(await direction(), 'row')
  await page.click(`[data-row-key="${authored.id}"]`)
  const scale = (await authoredElement.boundingBox()).width / authored.width
  await mouseDrag('[data-frame-resize-handle="e"]', (375 - authored.width) * scale, 0)
  await waitFor(
    async () => (await readBoard()).width === 375 && (await direction()) === 'column',
    'narrow artboard did not reflow',
  )
  await page.screenshot({ path: join(output, 'resized-artboard-375.png') })
  await shortcut('z')
  await waitFor(
    async () => (await readBoard()).width === 640 && (await direction()) === 'row',
    'undo did not restore wide layout',
  )
  await page.click(`[data-row-key="${authored.id}|#checklist-card"]`)

  await page.locator('button[aria-label="添加填充"], button[aria-label="Add fill"]').click()
  await control(['线性渐变', 'Linear gradient'], '[role="dialog"] button')
  await waitFor(async () => (await readBoard()).html.includes('linear-gradient'), 'card gradient did not save')
  await page.click(`[data-row-key="${authored.id}|#checklist-card"]`)
  await chooseGradient()
  const paintingBefore = (await readBoard()).html
  await mouseDrag('[data-gradient-handle="end"]', -42, 35)
  await waitFor(
    async () => (await readBoard()).html !== paintingBefore,
    'the drawn card did not save the gradient angle',
  )
  await page.screenshot({ path: join(output, 'drawn-card-gradient.png') })
  await page.keyboard.press('Escape')

  const rect = '[data-doop-drawing="rectangle"]'
  await pickLayer(rect, { deep: true })
  const tokenPicker = page.locator(
    'label:has(input[aria-label="填充颜色"]) button[aria-label="绑定变量"], label:has(input[aria-label="Fill color"]) button[aria-label="Use a token"]',
  )
  await tokenPicker.click()
  await page.click('button[aria-label="从当前值创建变量"], button[aria-label="Create a token from this value"]')
  async function fill(selector, value) {
    const field = await page.waitForSelector(selector)
    await field.click()
    await field.evaluate((input) => input.select())
    await insertText(value)
  }
  await fill('input[aria-label="变量名称"], input[aria-label="New token name"]', 'checklist-accent')
  await fill('input[aria-label="值"], input[aria-label="Value"]', '#6558d9')
  await control(['创建变量', 'Create token'])
  await waitFor(
    async () => (await readBoard()).html.includes('var(--checklist-accent)'),
    'color token binding did not save',
  )

  await page.keyboard.press('Escape')
  await page.evaluate(() => globalThis.document.activeElement.blur())
  await page.click(`[data-row-key="${authored.id}|#checklist-card"]`)
  await page.keyboard.down('Alt')
  await shortcut('KeyK')
  await page.keyboard.up('Alt')
  await waitFor(async () => (await readCanvas()).components?.length === 1, 'component creation did not save')
  const [def] = (await readCanvas()).components
  assert.ok(def.props.some(({ name }) => name === 'title'))
  const mainRow = `[data-row-key="${authored.id}|#checklist-card"]`
  const mapping = '[data-component-code-mapping]'
  const mappingDetails = `details:has(${mapping})`
  const code = { path: 'developer/ChecklistCard.tsx', name: 'ChecklistCard', snippet: 'title and taskStatus slot' }
  await page.click(mainRow)
  await page.click(`${mappingDetails} > summary`)
  for (const [field, value] of Object.entries(code)) {
    await fill(`${mapping} [name="${field}"]`, value)
  }
  await page.click(`${mapping} button[type="submit"]`)
  await waitFor(async () => (await readCanvas()).components[0].code?.path === code.path, 'code mapping did not save')
  assert.deepEqual((await readCanvas()).components[0].code, code)

  await pickLayer('#task-status', { deep: true })
  const slotRow = await page.$(`[data-row-key="${authored.id}|#task-status"]`)
  if (slotRow) await slotRow.click()
  await control(['公开为插槽', 'Make a slot'])
  await waitFor(
    async () => (await readCanvas()).components[0].slots.length === 1,
    'exposing a slot did not update the component',
  )
  const [slot] = (await readCanvas()).components[0].slots
  // The destination boards are created using the project API. Placing the
  // actual instances uses the Components panel in the live editor.
  const destinations = []
  for (const [index, name] of ['实例甲', '实例乙'].entries()) {
    destinations.push(
      await api(`/api/canvases/${editingCanvas}/frames`, {
        name,
        pageId: authored.pageId,
        x: authored.x + 700 + index * 430,
        y: authored.y,
        width: 375,
        height: 320,
        html: '<!doctype html><html lang="zh-CN"><body style="margin:0"></body></html>',
      }),
    )
  }
  const getInstanceFrame = async (id) => (await readCanvas()).frames.find((item) => item.id === id)
  for (const instance of destinations) {
    await page.click(`[data-row-key="${instance.id}"]`)
    await control(['组件', 'Components'], '[role="tab"]')
    await page.waitForSelector('[data-component-card] [data-component-menu]')
    await page.click('[data-component-card] [data-component-menu]')
    await control(['插入实例', 'Insert instance'])
    await waitFor(
      async () => (await getInstanceFrame(instance.id)).html.includes('data-doop-instance='),
      'inserting an instance did not save',
    )
    await control(['图层', 'Layers'], '[role="tab"]')
  }

  const [instanceA, instanceB] = destinations
  async function focusBoard(board) {
    await page.click(`[data-row-key="${board.id}"]`)
    await page.evaluate(() => globalThis.document.activeElement.blur())
    await shiftKey('Digit2')
    return page.waitForSelector(`iframe[title="${board.name}"]`)
  }
  async function pickText(board, selector) {
    const outer = await focusBoard(board)
    const runtime = await outer.contentFrame()
    await runtime.waitForSelector(selector)
    const at = await runtime.$eval(selector, (el) => {
      const box = el.getBoundingClientRect()
      return { x: box.x + Math.min(box.width / 2, 24), y: box.y + box.height / 2 }
    })
    const box = await outer.boundingBox()
    const scale = box.width / board.width
    await page.keyboard.down(modifier)
    await page.mouse.click(box.x + at.x * scale, box.y + at.y * scale)
    await page.keyboard.up(modifier)
    const key = await runtime.$eval(selector, (el) => {
      const parts = []
      for (let node = el; node && node !== globalThis.document.documentElement; node = node.parentElement) {
        if (node.id) {
          parts.unshift('#' + globalThis.CSS.escape(node.id))
          break
        }
        let nth = 1
        for (let sib = node.previousElementSibling; sib; sib = sib.previousElementSibling)
          if (sib.tagName === node.tagName) nth++
        parts.unshift(`${node.tagName.toLowerCase()}:nth-of-type(${nth})`)
      }
      return parts.join(' > ')
    })
    await page.waitForFunction(
      (rowKey) =>
        [...globalThis.document.querySelectorAll('[data-row-key][aria-selected="true"]')].some(
          (row) => row.dataset.rowKey === rowKey,
        ),
      {},
      `${board.id}|${key}`,
    )
    return runtime
  }
  async function editText(board, selector, value) {
    const runtime = await pickText(board, selector)
    await page.keyboard.press('Enter')
    await runtime.waitForSelector('[contenteditable="true"]')
    await insertText(value)
    await page.keyboard.press('Escape')
    await runtime.waitForSelector('[contenteditable="true"]', { hidden: true })
    await waitFor(
      async () => (await getInstanceFrame(board.id)).html.includes(value),
      `text edit did not save on ${board.name}`,
    )
  }
  async function componentRow(board) {
    await focusBoard(board)
    const row = await page.waitForFunction(
      (prefix) =>
        [...globalThis.document.querySelectorAll('[data-row-key]')].find(
          (element) =>
            element.dataset.rowKey.startsWith(prefix) && element.querySelector('[data-component-icon="instance"]'),
        ),
      {},
      `${board.id}|`,
    )
    return row.asElement()
  }
  await (await componentRow(instanceA)).click()
  await fill('[data-slot="component-section"] input[aria-label="title"]', '交接清单 · 实例甲')
  await page.keyboard.press('Enter')
  await waitFor(
    async () => (await getInstanceFrame(instanceA.id)).html.includes('data-doop-props='),
    'the instance title property did not save',
  )
  await editText(instanceA, '#task-status p', '图标归档 · 已完成')
  await editText(authored, 'h1', '本机交接清单')
  await waitFor(
    async () => (await getInstanceFrame(instanceB.id)).html.includes('本机交接清单'),
    'the main title did not reach instance B',
  )
  assert.match((await getInstanceFrame(instanceA.id)).html, /交接清单 · 实例甲/)
  assert.match((await getInstanceFrame(instanceA.id)).html, /图标归档 · 已完成/)
  assert.match((await getInstanceFrame(instanceB.id)).html, /字号核对 · 待交接/)

  await (await componentRow(instanceA)).click({ button: 'right' })
  await control(['分离实例', 'Detach instance'])
  await waitFor(
    async () => (await getInstanceFrame(instanceA.id)).html.includes('data-doop-detached-from='),
    'the native detach did not save',
  )
  assert.match((await getInstanceFrame(instanceA.id)).html, /图标归档 · 已完成/)
  await shortcut('z')
  await waitFor(
    async () => (await getInstanceFrame(instanceA.id)).html.includes(`data-doop-instance="${def.id}"`),
    'undo did not restore the instance',
  )
  assert.match((await getInstanceFrame(instanceA.id)).html, /图标归档 · 已完成/)
  await page.reload()
  await page.waitForSelector(`[data-row-key="${instanceA.id}"]`)
  if (!(await page.$(dockWidth))) await shortcut('Slash')
  await page.waitForSelector(dockWidth)
  assert.deepEqual(await dockSize(), resizedDock)
  await page.click(external)
  await (await componentRow(instanceA)).click()
  const restoredTitle = await page.waitForSelector('[data-slot="component-section"] input[aria-label="title"]')
  assert.equal(await restoredTitle.evaluate((input) => input.value), '交接清单 · 实例甲')
  await page.screenshot({ path: join(output, 'component-after-reopen.png') })

  const mainRuntime = await (await focusBoard(authored)).contentFrame()
  await page.click(mainRow)
  const reopenedMapping = await page.waitForSelector(mappingDetails)
  if (!(await reopenedMapping.evaluate((details) => details.open))) await page.click(`${mappingDetails} > summary`)
  for (const [field, value] of Object.entries(code)) {
    assert.equal(await page.$eval(`${mapping} [name="${field}"]`, (input) => input.value), value)
  }
  await page.screenshot({ path: join(output, 'code-mapping-after-reopen.png') })
  await shortcut('Slash')
  await page.waitForSelector(dockWidth)
  const client = new Client({ name: 'Isolated editor workflow', version: '1.0.0' })
  const key = await api('/api/agent-keys', { name: '工作流复验 Agent' })
  const transport = new StreamableHTTPClientTransport(new URL('/mcp', origin), {
    requestInit: { headers: { Authorization: `Bearer ${key.secret}` } },
  })
  const agent = '工作流复验 Agent'
  const lease = `[data-mcp-working-frame="${authored.id}"]`
  const steps = []
  let exportDir
  let manifest
  try {
    await client.connect(transport)
    async function call(name, args) {
      const response = await client.callTool({ name, arguments: args })
      assert.ok(!response.isError, `${name} failed: ${JSON.stringify(response.content)}`)
      return response
    }
    async function edit(old_str, new_str, selector, number) {
      const current = await call('get_frame', { frame_id: authored.id, agent_name: agent })
      assert.ok(current.content.some((item) => item.type === 'text' && item.text.includes(old_str)))
      await call('edit_frame_html', { frame_id: authored.id, agent_name: agent, old_str, new_str })
      await page.waitForSelector(lease)
      await page.waitForFunction(
        (selector) =>
          globalThis.document
            .querySelector(selector)
            ?.getAnimations({ subtree: true })
            .some((item) => item.animationName === 'mcp-progress' && item.playState === 'running'),
        {},
        lease,
      )
      await waitFor(async () => (await getInstanceFrame(authored.id)).html.includes(new_str), 'MCP did not save a step')
      await mainRuntime.waitForFunction(
        (query, expected) => globalThis.document.querySelector(query)?.textContent === expected,
        {},
        selector,
        new_str,
      )
      await page.screenshot({ path: join(output, `mcp-step-${number}.png`) })
      steps.push({ old: old_str, saved: new_str, animation: 'mcp-progress' })
    }
    await edit('本机交接清单', '本机交接清单 · 已复核', '#checklist-card h1', 1)
    await edit('字号核对 · 待交接', '字号核对 · 已复核', '#task-status p', 2)
    await call('finish_working_on_frames', { canvas_id: editingCanvas })
    await page.waitForSelector('[data-mcp-working-frame]', { hidden: true })
    await waitFor(
      async () => (await getInstanceFrame(instanceB.id)).html.includes('字号核对 · 已复核'),
      'the inherited slot did not receive the main edit',
    )
    assert.match((await getInstanceFrame(instanceA.id)).html, /图标归档 · 已完成/)

    for (const frame of (await readCanvas()).frames) {
      await api(
        `/api/frames/${frame.id}/approval`,
        { status: 'ready_for_dev', expectedUpdatedAt: frame.updatedAt },
        'PUT',
      )
    }
    const cli = fileURLToPath(new URL('../../public/cli/doop.mjs', import.meta.url))
    const handoffRun = await mkdtemp(resolve(output, 'handoff-'))
    exportDir = join(handoffRun, 'package')
    const cliEnv = { ...process.env, DOOP_API_KEY: key.secret, DOOP_CONFIG_DIR: join(handoffRun, 'config') }
    function handoff(args) {
      return execFileSync(process.execPath, [cli, 'handoff', ...args], { env: cliEnv, encoding: 'utf8' })
    }
    handoff(['export', '--server', origin.origin, '--canvas', editingCanvas, '-o', exportDir])
    handoff(['verify', exportDir])
    manifest = JSON.parse(await readFile(join(exportDir, 'handoff.json'), 'utf8'))
    assert.deepEqual(
      manifest.frames.map((item) => item.id).sort((a, b) => a.localeCompare(b)),
      destinations.map((item) => item.id).sort((a, b) => a.localeCompare(b)),
    )
    assert.deepEqual(manifest.objects.find((item) => item.id === def.id)?.values.code, code)
    assert.ok(manifest.objects.some((item) => item.id === '--checklist-accent'))
    const [override, inherited] = destinations.map((board) => manifest.frames.find((item) => item.id === board.id))
    const overrideSource = await readFile(join(exportDir, override.source), 'utf8')
    const inheritedSource = await readFile(join(exportDir, inherited.source), 'utf8')
    assert.match(overrideSource, /<template slot=/)
    assert.match(overrideSource, /图标归档 · 已完成/)
    assert.match(inheritedSource, /<doop-use/)
    assert.doesNotMatch(inheritedSource, /<template slot=/)
  } finally {
    try {
      await client.close()
    } finally {
      await api(`/api/agent-keys/${key.id}`, undefined, 'DELETE')
    }
  }

  const headers = { Origin: origin.origin }
  const backupResponse = await fetch(new URL(`/api/project-backups/${editingCanvas}/download`, origin), {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: '{}',
  })
  assert.ok(backupResponse.ok, `backup failed: ${backupResponse.status}`)
  const backup = new Uint8Array(await backupResponse.arrayBuffer())
  await writeFile(join(output, 'checklist.doop-backup'), backup)

  const { id: wrapId } = await api('/api/canvases', { name: '用画板包住选择 · 复验' })
  const wrapUrl = new URL(`/c/${wrapId}`, origin).href
  const wrapFrames = async () => (await api(`/api/canvases/${wrapId}`)).frames
  await page.goto(wrapUrl, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.stage')
  const wrapDock = await page.$(external)
  if (wrapDock) await wrapDock.click()
  await shortcut('Digit0')
  await draw('KeyR', [400, 162], [478, 220])
  try {
    await waitFor(async () => (await wrapFrames()).length === 1, 'first loose shape did not save')
  } catch (error) {
    await page.screenshot({ path: join(output, 'frame-wrap-failure.png') })
    throw error
  }
  await draw('KeyO', [525, 162], [606, 220])
  await waitFor(async () => (await wrapFrames()).length === 2, 'second loose shape did not save')
  const roots = await wrapFrames()
  const firstShapeRow = `[data-row-key^="${roots[0].id}|"]`
  await page.waitForSelector(firstShapeRow)
  await page.click(firstShapeRow)
  const other = await page.waitForSelector(`iframe[title="${roots[1].name}"]`)
  const otherBounds = await other.boundingBox()
  await page.keyboard.down('Shift')
  await page.mouse.click(otherBounds.x + otherBounds.width / 2, otherBounds.y + otherBounds.height / 2)
  await page.keyboard.up('Shift')
  await page.waitForFunction(
    (ids) => ids.every((id) => globalThis.document.querySelector(`[data-row-key^="${id}|"][aria-selected="true"]`)),
    {},
    roots.map((frame) => frame.id),
  )
  await page.evaluate(() => globalThis.document.activeElement.blur())
  await shiftKey('KeyF')
  await waitFor(async () => {
    const frames = await wrapFrames()
    return (
      frames.length === 1 &&
      frames[0].html.includes('data-doop-drawing="rectangle"') &&
      frames[0].html.includes('data-doop-drawing="circle"')
    )
  }, 'Shift+F did not wrap the selected shapes')
  const [wrapped] = await wrapFrames()
  const design = ({ name, x, y, width, height, html }) => ({ name, x, y, width, height, html })
  const designs = (frames) => frames.map(design).sort((a, b) => a.name.localeCompare(b.name))
  await shortcut('z')
  await waitFor(async () => {
    const frames = await wrapFrames()
    return frames.length === 2 && frames.every((frame) => frame.id !== wrapped.id)
  }, 'undo did not restore both loose shapes')
  const restoredShapes = await wrapFrames()
  assert.deepEqual(designs(restoredShapes), designs(roots))
  await shortcut('z', true)
  await waitFor(async () => {
    const [frame, ...other] = await wrapFrames()
    return !other.length && frame?.html === wrapped.html
  }, 'redo did not restore the artboard')
  const [rewrapped] = await wrapFrames()
  assert.deepEqual(design(rewrapped), design(wrapped))
  await page.screenshot({ path: join(output, 'framed-selection.png') })

  const previews = []
  const previewPage = await context.newPage()
  await previewPage.setOfflineMode(true)
  const previewFrame = manifest.frames.find((item) => item.id === instanceB.id)
  for (const width of [375, 520, 521, 800]) {
    await previewPage.setViewport({ width, height: 320, deviceScaleFactor: 1 })
    await previewPage.goto(pathToFileURL(join(exportDir, previewFrame.preview)).href)
    const measurement = await previewPage.$eval('[data-card-role="checklist"]', (card) => ({
      viewport: globalThis.innerWidth,
      width: card.getBoundingClientRect().width,
      right: card.getBoundingClientRect().right,
      bottom: card.getBoundingClientRect().bottom,
      direction: globalThis.getComputedStyle(card).flexDirection,
      gradient: globalThis.getComputedStyle(card).backgroundImage,
      title: card.querySelector('h1').textContent,
      status: card.querySelector('.task-status p').textContent,
    }))
    assert.equal(measurement.viewport, width)
    assert.ok(measurement.right <= width && measurement.bottom <= 320)
    assert.equal(measurement.direction, width <= 520 ? 'column' : 'row')
    assert.match(measurement.gradient, /linear-gradient/)
    assert.equal(measurement.title, '本机交接清单 · 已复核')
    assert.equal(measurement.status, '字号核对 · 已复核')
    previews.push(measurement)
    await previewPage.screenshot({ path: join(output, `preview-${width}.png`) })
  }
  await previewPage.close()

  let restoredCanvas = null
  if (restoreOrigin) {
    const restored = await fetch(new URL('/api/project-backups/restore', restoreOrigin), {
      method: 'POST',
      headers: { Origin: restoreOrigin.origin, 'Content-Type': 'application/octet-stream' },
      body: backup,
    })
    assert.ok(restored.ok, `restore failed: ${restored.status}`)
    const { id } = await restored.json()
    assert.equal(id, editingCanvas)
    const restoredProject = await api(`/api/canvases/${id}`, undefined, 'GET', restoreOrigin)
    assert.equal(restoredProject.components?.[0]?.slots?.[0]?.name, slot.name)
    assert.match(restoredProject.frames.find((frame) => frame.name === instanceA.name).html, /图标归档 · 已完成/)
    assert.match(restoredProject.frames.find((frame) => frame.name === instanceB.name).html, /字号核对 · 已复核/)
    restoredCanvas = new URL(`/c/${id}`, restoreOrigin).href
  }

  assert.deepEqual(errors, [])
  const report = {
    canvasUrl,
    editingUrl,
    frameIds: [authored.id, ...destinations.map((item) => item.id)],
    component: { id: def.id, slot: slot.name, overrides: ['title', slot.name] },
    steps,
    dock: { before: oldDock, after: resizedDock },
    backup: { restoredCanvas, bytes: backup.byteLength },
    framedSelection: {
      url: wrapUrl,
      originalShapeIds: roots.map((frame) => frame.id),
      restoredShapeIds: restoredShapes.map((frame) => frame.id),
      wrappedId: wrapped.id,
      rewrappedId: rewrapped.id,
    },
    handoff: { directory: exportDir, revision: manifest.revision, previews },
    environment: 'Isolated headless Chromium editor',
    browser: await browser.version(),
    viewport,
    checks: [
      'radial center',
      'linear stop preview and save',
      'Escape cancels angle drag',
      'fixed-size grips under zoom',
      'angle undo and redo',
      'saved HTML after reload',
      'F creates an artboard; T and R create layers',
      'Enter edits Chinese text; Escape walks out',
      'Shift selects siblings; Shift+A wraps in flex',
      'direct gap and padding previews, save and undo',
      'the Agent shortcut opens external MCP status',
      'four-tab dock resizes in both dimensions and retains its size on reopen',
      'responsive card with gradient and a bound color token',
      'native artboard grip reflows the card at 375 px; undo restores 640 px',
      'native main, two instances, title and slot overrides, detach, undo and reopen',
      'component code mapping saved in the inspector, reopened and included in the developer package',
      'two real external MCP calls, running canvas animation and finish',
      'verified developer package and offline previews at 375, 520, 521 and 800 px',
      'Shift+F wraps two loose shapes into one artboard with undo and redo',
      restoredCanvas ? 'project backup restored in a second personal installation' : 'project backup downloaded',
    ],
    externalRequests,
  }
  await writeFile(join(output, 'results.json'), JSON.stringify(report, null, 2) + '\n')
  console.log(JSON.stringify(report))
} finally {
  await browser.close()
}
