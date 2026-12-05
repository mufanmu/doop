import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import puppeteer from 'puppeteer-core'
import sharp from 'sharp'
import { shaderGroups } from '../../src/lib/shaders/catalogData.ts'

const [, , root, output, chromePath] = process.argv
if (!root || !output || !chromePath) {
  throw new Error('Usage: node scripts/bench/shader-handoff.mjs PACKAGE OUTPUT CHROME_PATH')
}
await mkdir(output, { recursive: true })
const manifest = JSON.parse(await readFile(path.join(root, 'handoff.json'), 'utf8'))
const expected = shaderGroups.flatMap(({ ids }) => ids)
const shaderObjects = manifest.objects.filter(({ kind, values }) => kind === 'shader' && values.effect)
assert.deepEqual(shaderObjects.map(({ values }) => values.effect).sort(), expected.toSorted())
assert.equal(manifest.assets.filter((asset) => asset.kind === 'shader-vertex').length, expected.length)
assert.equal(manifest.losses.length, 0, JSON.stringify(manifest.losses))
assert.match(await readFile(path.join(root, 'shaders/PAPER-LICENSE.txt'), 'utf8'), /Apache License/)
assert.match(await readFile(path.join(root, 'shaders/PAPER-NOTICE.txt'), 'utf8'), /Copyright 2026 Paper/)

const browser = await puppeteer.launch({
  executablePath: chromePath,
  headless: true,
  args: ['--enable-webgl', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
})
const evidence = { revision: manifest.revision, file: 'index.html', externalRequests: [], errors: [], effects: {} }

async function pixels(bytes) {
  return sharp(bytes).resize(128, 96).ensureAlpha().raw().toBuffer()
}

function change(a, b) {
  return Number((a.reduce((sum, v, i) => sum + Math.abs(v - b[i]), 0) / a.length).toFixed(3))
}

try {
  const page = await browser.newPage()
  await page.setViewport({ width: 1220, height: 850 })
  await page.setOfflineMode(true)
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }])
  page.on('request', (request) => {
    if (/^https?:/.test(request.url())) evidence.externalRequests.push(request.url())
  })
  page.on('pageerror', (error) => evidence.errors.push(error.message))
  await page.goto(pathToFileURL(path.resolve(root, 'index.html')).href)
  for (const {
    frames: [id],
    values,
  } of shaderObjects) {
    const { effect, speed } = values
    await page.select('#frame', id)
    await page.waitForFunction(
      (effect) => {
        const doc = globalThis.document.querySelector('iframe#artboard')?.contentDocument
        return !!doc?.querySelector(
          `canvas[data-doop-shader-effect="${effect}"][data-v-shader-status="ready"] img[data-v-shader-presentation]`,
        )
      },
      { timeout: 15000 },
      effect,
    )
    const frame = await (await page.$('#artboard')).contentFrame()
    const canvas = await frame.$('canvas[data-doop-shader-effect]')
    const preview = await canvas.$('img[data-v-shader-presentation]')
    const inspection = await canvas.evaluate((node) => ({
      status: node.getAttribute('data-v-shader-status'),
      programs: node.querySelectorAll('script[type="text/x-glsl"]').length,
      bitmap: [node.querySelector('img').naturalWidth, node.querySelector('img').naturalHeight],
      textures: Object.keys(JSON.parse(node.getAttribute('data-doop-shader-textures'))),
    }))
    assert.equal(inspection.programs, 2)
    assert.deepEqual(inspection.bitmap, [1600, 1200])
    const still = await preview.screenshot({ path: path.join(output, `${effect}.png`) })
    const initial = await pixels(still)
    const varied = [...initial].some((v, i) => v !== initial[i % 4])
    assert(varied, `${effect} painted a flat image`)
    let motion = null
    if (Number(speed) !== 0) {
      const first = await preview.evaluate((image) => image.src)
      await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'no-preference' }])
      try {
        await page.waitForFunction(
          (first) => {
            const image = globalThis.document
              .querySelector('#artboard')
              ?.contentDocument?.querySelector('img[data-v-shader-presentation]')
            return image?.src !== first && image?.complete && image?.naturalWidth > 0
          },
          { timeout: 12000, polling: 100 },
          first,
        )
      } catch (error) {
        const status = await canvas.evaluate((node) => node.getAttribute('data-v-shader-status'))
        throw new Error(`${effect} did not present a new frame (${String(status)})`, { cause: error })
      }
      motion = 0
      for (let frame = 0; frame < 5 && motion <= 0.1; frame++) {
        await delay(250)
        motion = change(initial, await pixels(await preview.screenshot()))
      }
      assert(motion > 0.1, `${effect} did not animate offline`)
      await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }])
    }
    evidence.effects[effect] = { ...inspection, motion }
    assert.match(await page.$eval('#frame-status', (el) => el.textContent), /Shader 1\/1/)
    console.log(effect, JSON.stringify(evidence.effects[effect]))
  }
  assert.deepEqual(evidence.externalRequests, [])
  assert.deepEqual(evidence.errors, [])
} finally {
  await writeFile(path.join(output, 'offline.json'), JSON.stringify(evidence, null, 2))
  await browser.close()
}
