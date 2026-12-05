import { beforeEach, describe, expect, it } from 'vitest'
import type { Page } from 'puppeteer-core'
import { findBrowserPath } from '../server/screenshot.ts'
import { fixtureUrl, pagePerTest } from './browser.ts'

type Inspect = { classes: string[]; backgroundColor: string; padding: number[] } | null
type Message = { type: string; reqId?: string; info?: Inspect }
/* the replay fixture collects every frame message on window.messages; the
   cast is inlined because puppeteer serialises each callback's source */
type Fixture = { messages: Message[]; testReady: boolean }

// Agent design systems (design.how's "glaze", "quartz") scope every rule under
// a class on <body>. The runtime morphs incoming HTML into its bootstrap
// document, so the body's own attributes have to travel too or the whole
// stylesheet matches nothing and the frame renders as browser defaults.
describe.skipIf(!findBrowserPath())('frame runtime body attributes', () => {
  const pages = pagePerTest()
  let page: Page
  let seq = 0
  beforeEach(async () => {
    seq = 0
    page = await pages.open()
    await page.goto(fixtureUrl('frameReplay.html'))
    await page.waitForFunction(
      () =>
        (window as unknown as Fixture).testReady &&
        (window as unknown as Fixture).messages.some((m) => m.type === 'doop:frame-ready'),
      {
        timeout: 60_000,
      },
    )
  }, 60_000)

  async function ask<T extends Message>(message: Record<string, unknown>, reply: string): Promise<T> {
    const reqId = `req-${++seq}`
    await page.evaluate((message) => document.querySelector('iframe')!.contentWindow!.postMessage(message, '*'), {
      ...message,
      reqId,
    })
    await page.waitForFunction(
      (reply, reqId) => (window as unknown as Fixture).messages.some((m) => m.type === reply && m.reqId === reqId),
      {},
      reply,
      reqId,
    )
    return page.evaluate(
      (reply, reqId) => (window as unknown as Fixture).messages.find((m) => m.type === reply && m.reqId === reqId) as T,
      reply,
      reqId,
    )
  }
  const render = (html: string) => ask({ type: 'doop:html', html }, 'doop:html-result')
  const inspectBody = async () =>
    (await ask<Message>({ type: 'doop:inspect', selector: 'body' }, 'doop:inspect-result')).info

  it('applies styles scoped under a body class', async () => {
    await render(
      '<!doctype html><html><head><style>.glaze{background:rgb(1, 2, 3);padding:7px}</style></head>' +
        '<body class="glaze"><h1>Scoped</h1></body></html>',
    )
    const body = await inspectBody()
    expect(body?.classes).toEqual(['glaze'])
    expect(body?.backgroundColor).toBe('rgb(1, 2, 3)')
    expect(body?.padding).toEqual([7, 7, 7, 7])
  })

  it('keeps inline body styles and drops attributes the next design no longer carries', async () => {
    await render('<!doctype html><html><body style="background:rgb(4, 5, 6)"><p>Inline</p></body></html>')
    const inline = await inspectBody()
    expect(inline?.classes).toEqual([])
    expect(inline?.backgroundColor).toBe('rgb(4, 5, 6)')

    await render('<!doctype html><html><body><p>Plain</p></body></html>')
    const plain = await inspectBody()
    expect(plain?.backgroundColor).toBe('rgba(0, 0, 0, 0)')
  })

  it('compiles declarative GLSL and redraws on a real frame edit', async () => {
    const source = (time: number) => `<!doctype html><html><body>
      <script type="text/x-glsl" id="channel">float channel(float t) { return 0.2 + t * 0.6; }</script>
      <script type="text/x-glsl" id="effect">
        precision mediump float;
        uniform float u_time;
        #include <channel>
        void main() { gl_FragColor = vec4(channel(u_time), 0.1, 0.0, 1.0); }
      </script>
      <canvas data-doop-shader="effect" data-doop-shader-time="${time}" width="16" height="8"></canvas>
      </body></html>`
    const child = page.frames().find((frame) => frame !== page.mainFrame())!
    const pixel = async () => {
      await child.waitForSelector('canvas[data-v-shader-status="ready"]')
      return child.$eval('canvas', (canvas) => {
        const gl = canvas.getContext('webgl')!
        const bytes = new Uint8Array(4)
        gl.readPixels(4, 4, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, bytes)
        return [...bytes]
      })
    }
    await render(source(0))
    const initial = await pixel()
    await render(source(1))
    const edited = await pixel()
    expect(initial[0]).toBeCloseTo(51, 0)
    expect(edited[0]).toBeCloseTo(204, 0)
    expect(edited.slice(2)).toEqual([0, 255])
    await render(source(0).replace('#include <channel>', '#include <missing>'))
    await child.waitForSelector('canvas[data-v-shader-status="missing-shader-source:missing"]')
  })

  it('keeps a copied shader program scoped to its canvas and updates its palette', async () => {
    const layer = (id: string, rgb: [number, number, number]) => `
      <canvas id="${id}" width="32" height="16" style="width:32px;height:16px"
        data-doop-shader="fragment" data-doop-shader-vertex="vertex"
        data-doop-shader-uniforms='{"u_colors":[[0,0,0,1],[${rgb.join(',')},1]],"u_variant":true}'>
        <script type="text/x-glsl" data-doop-shader-source="vertex">#version 300 es
          layout(location=0) in vec4 a_position;
          void main(){gl_Position=a_position;}
        </script>
        <script type="text/x-glsl" data-doop-shader-source="fragment">#version 300 es
          precision lowp float;
          uniform vec4 u_colors[2];
          uniform bool u_variant;
          out vec4 frag;
          void main(){frag=u_variant?u_colors[1]:u_colors[0];}
        </script>
      </canvas>`
    const document = (rgb: [number, number, number]) =>
      `<body>${layer('first', rgb)}${layer('second', [0, 0, 1])}</body>`
    const child = page.frames().find((frame) => frame !== page.mainFrame())!
    const pixel = async (id: string) => {
      await child.waitForSelector(`#${id}[data-v-shader-status="ready"]`)
      return child.$eval(`canvas#${id}`, (canvas) => {
        const gl = canvas.getContext('webgl2')!
        const rgba = new Uint8Array(4)
        gl.readPixels(2, 2, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, rgba)
        return [...rgba]
      })
    }
    await render(document([1, 0, 0]))
    expect(await pixel('first')).toEqual([255, 0, 0, 255])
    expect(await pixel('second')).toEqual([0, 0, 255, 255])
    await render(document([0, 1, 0]))
    expect(await pixel('first')).toEqual([0, 255, 0, 255])
    expect(await pixel('second')).toEqual([0, 0, 255, 255])
  })

  // A frame is an artboard: content taller than it still scrolls, but no
  // scrollbar ever eats into its width, even when the design asks for one.
  it('never shows a scrollbar on the frame', async () => {
    await render(
      '<!doctype html><html><head><style>:root,body.glaze{scrollbar-width:thin!important;overflow:scroll}</style></head>' +
        '<body class="glaze" style="margin:0"><div style="height:5000px;width:5000px"></div></body></html>',
    )
    const frame = page.frames().find((f) => f !== page.mainFrame())!
    // headless Chromium hides scrollbars itself, so the gutter cannot be measured
    const widths = await frame.evaluate(() => [
      getComputedStyle(document.documentElement).scrollbarWidth,
      getComputedStyle(document.body).scrollbarWidth,
    ])
    expect(widths).toEqual(['none', 'none'])
  })
})
