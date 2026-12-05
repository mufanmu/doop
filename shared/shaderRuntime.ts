import { DOOP_ATTR } from './doopAttrs.ts'
import { GLSL_TYPE, readShaderDefinition, type ShaderDefinition } from './shaderDefinition.ts'

/** The same renderer runs in Doop's frame and in the offline index's trusted shell.
 * Arguments supply all dependencies of the standalone function. */
function createShaderRenderer(
  doc: Document,
  attrs: typeof DOOP_ATTR,
  glslType: string,
  read: typeof readShaderDefinition,
  assetOrigin?: string,
  composite = false,
) {
  const view = doc.defaultView!
  const surfaces = new Map<HTMLCanvasElement, { key: string; dispose: () => void; settled: Promise<void> }>()

  function textureUrl(source: string): string {
    if (/^data:image\/(?:png|jpeg|webp|gif|avif);/i.test(source)) return source
    const url = assetOrigin && URL.parse(source, assetOrigin)
    if (
      url &&
      url.origin === assetOrigin &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      /^\/a\/[a-z0-9_-]{1,128}\.(?:png|jpe?g|webp|gif|avif)$/i.test(url.pathname)
    )
      return url.href
    throw new Error('unsupported-shader-texture-url')
  }

  function setStatus(canvas: HTMLCanvasElement, status: string): void {
    canvas.setAttribute('data-v-shader-status', status)
  }

  function mount(canvas: HTMLCanvasElement, definition: ShaderDefinition, key: string) {
    const cleanups: (() => void)[] = []
    let animation = 0
    let disposed = false
    const dispose = () => {
      disposed = true
      view.cancelAnimationFrame(animation)
      for (const cleanup of cleanups.splice(0).reverse()) cleanup()
    }
    setStatus(canvas, 'loading')

    const settled = (async () => {
      if (!canvas.width || !canvas.height || canvas.width > 2048 || canvas.height > 2048)
        throw new Error('invalid-shader-canvas-size')
      /* A script-disabled document paints canvas fallback content, even when the
         parent runs the program. In the offline shell, its fallback image shows
         the current WebGL draw through an in-memory URL at preview frame rate. */
      const surface = composite ? doc.createElement('canvas') : canvas
      const presentation = composite ? doc.createElement('img') : null
      let published = ''
      let publishing = false
      let lastPublish = 0
      if (composite) {
        surface.width = canvas.width
        surface.height = canvas.height
      }
      if (presentation) {
        const fallback = Array.from(canvas.childNodes)
        presentation.alt = ''
        presentation.width = canvas.width
        presentation.height = canvas.height
        presentation.setAttribute('data-v-shader-presentation', '')
        presentation.style.cssText = 'display:block;width:100%;height:100%;object-fit:fill'
        cleanups.push(() => {
          if (published) URL.revokeObjectURL(published)
          if (presentation.parentNode === canvas) canvas.replaceChildren(...fallback)
        })
      }
      async function present(now: number) {
        if (!presentation || publishing || (lastPublish && now - lastPublish < 1000 / 24)) return
        publishing = true
        try {
          const blob = await new Promise<Blob | null>((resolve) => surface.toBlob(resolve))
          if (disposed) return
          if (!blob) throw new Error('shader-presentation-unavailable')
          const url = URL.createObjectURL(blob)
          presentation.src = url
          if (published) URL.revokeObjectURL(published)
          published = url
          await presentation.decode()
          if (!disposed && presentation.parentNode !== canvas) canvas.replaceChildren(presentation)
          lastPublish = now
        } finally {
          publishing = false
        }
      }
      const gl = surface.getContext('webgl', { preserveDrawingBuffer: true, premultipliedAlpha: false })
      if (!gl) throw new Error('webgl-unavailable')
      const program = gl.createProgram()
      if (!program) throw new Error('webgl-program-unavailable')
      cleanups.push(() => {
        gl.clear(gl.COLOR_BUFFER_BIT)
        gl.useProgram(null)
        gl.deleteProgram(program)
      })
      function attach(ctx: WebGLRenderingContext, type: number, source: string) {
        const shader = ctx.createShader(type)
        if (!shader) throw new Error('webgl-shader-unavailable')
        ctx.shaderSource(shader, source)
        ctx.compileShader(shader)
        ctx.attachShader(program!, shader)
        const compiled = ctx.getShaderParameter(shader, ctx.COMPILE_STATUS) as boolean
        ctx.deleteShader(shader)
        if (!compiled) throw new Error('shader-compile-failed')
      }
      attach(gl, gl.VERTEX_SHADER, 'attribute vec2 a_position; void main(){gl_Position=vec4(a_position,0.0,1.0);}')
      attach(gl, gl.FRAGMENT_SHADER, definition.source)
      gl.bindAttribLocation(program, 0, 'a_position')
      gl.linkProgram(program)
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error('shader-link-failed')

      const buffer = gl.createBuffer()
      if (!buffer) throw new Error('webgl-buffer-unavailable')
      cleanups.push(() => {
        gl.disableVertexAttribArray(0)
        gl.deleteBuffer(buffer)
      })
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
      gl.enableVertexAttribArray(0)
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
      gl.useProgram(program)

      for (const [name, value] of Object.entries(definition.uniforms)) {
        const location = gl.getUniformLocation(program, name)
        if (typeof value === 'number') gl.uniform1f(location, value)
        else if (value.length === 2) gl.uniform2fv(location, value)
        else if (value.length === 3) gl.uniform3fv(location, value)
        else gl.uniform4fv(location, value)
      }
      await Promise.all(
        Object.entries(definition.textures).map(async ([name, source], index) => {
          const image = doc.createElement('img')
          image.crossOrigin = 'anonymous'
          image.src = textureUrl(source)
          try {
            await image.decode()
          } catch {
            throw new Error(`shader-texture-decode-failed:${name}`)
          }
          if (disposed) return
          if (image.naturalWidth > 4096 || image.naturalHeight > 4096)
            throw new Error(`shader-texture-size-limit:${name}`)
          const texture = gl.createTexture()
          if (!texture) throw new Error('webgl-texture-unavailable')
          cleanups.push(() => gl.deleteTexture(texture))
          gl.activeTexture(gl.TEXTURE0 + index)
          gl.bindTexture(gl.TEXTURE_2D, texture)
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image)
          gl.uniform1i(gl.getUniformLocation(program, name), index)
        }),
      )
      if (disposed) return
      const time = gl.getUniformLocation(program, 'u_time')
      gl.uniform2f(gl.getUniformLocation(program, 'u_resolution'), canvas.width, canvas.height)
      gl.viewport(0, 0, canvas.width, canvas.height)
      const motion = view.matchMedia('(prefers-reduced-motion: reduce)')
      const start = view.performance.now()
      function draw(now: number) {
        gl!.uniform1f(time, definition.time + (motion.matches ? 0 : ((now - start) / 1000) * definition.speed))
        gl!.drawArrays(gl!.TRIANGLES, 0, 3)
      }
      draw(start)
      if (gl.getError() !== gl.NO_ERROR) throw new Error('shader-draw-failed')
      await present(start)
      if (disposed) return
      setStatus(canvas, 'ready')
      function tick(now: number) {
        if (disposed || !canvas.isConnected) return
        draw(now)
        void present(now).catch(() => {
          if (!disposed) {
            dispose()
            setStatus(canvas, 'shader-presentation-failed')
          }
        })
        animation = view.requestAnimationFrame(tick)
      }
      if (time && definition.speed && !motion.matches) animation = view.requestAnimationFrame(tick)
    })().catch((error: unknown) => {
      if (!disposed) {
        dispose()
        setStatus(canvas, (error as Error).message)
      }
    })
    return { key, dispose, settled }
  }

  function refresh(): Promise<void[]> {
    const canvases = [...doc.querySelectorAll<HTMLCanvasElement>(`canvas[${attrs.shader}]`)]
    for (const [canvas, surface] of surfaces) {
      if (!canvases.includes(canvas)) {
        surface.dispose()
        surfaces.delete(canvas)
        canvas.removeAttribute('data-v-shader-status')
      }
    }
    if (!canvases.length) return Promise.resolve([])
    const sources = new Map<string, string | undefined>()
    for (const node of doc.querySelectorAll(`script[type="${glslType}"][id]:not([src])`))
      sources.set(node.id, sources.has(node.id) ? undefined : (node.textContent ?? ''))
    return Promise.all(
      canvases.map(async (canvas, index) => {
        const current = surfaces.get(canvas)
        const result = read(
          {
            source: canvas.getAttribute(attrs.shader) ?? '',
            uniforms: canvas.getAttribute(attrs.shaderUniforms),
            textures: canvas.getAttribute(attrs.shaderTextures),
            time: canvas.getAttribute(attrs.shaderTime),
            speed: canvas.getAttribute(attrs.shaderSpeed),
          },
          (id) => sources.get(id),
        )
        const key = JSON.stringify([result, canvas.width, canvas.height])
        if (index < 8 && current?.key === key) return current.settled
        current?.dispose()
        surfaces.delete(canvas)
        if (index >= 8) {
          setStatus(canvas, 'shader-surface-limit')
          return
        }
        if (!result.definition) {
          setStatus(canvas, result.reason)
          return
        }
        const next = mount(canvas, result.definition, key)
        surfaces.set(canvas, next)
        return next.settled
      }),
    )
  }

  return {
    refresh,
    dispose() {
      for (const surface of surfaces.values()) surface.dispose()
      surfaces.clear()
    },
  }
}

export function shadersForDocument(doc: Document, assetOrigin?: string, composite = false) {
  return createShaderRenderer(doc, DOOP_ATTR, GLSL_TYPE, readShaderDefinition, assetOrigin, composite)
}

/** A factory expression for the trusted browser shell and the server renderer. No frame text is code. */
export function shaderRuntimeExpression(): string {
  const attrs = Object.fromEntries(Object.entries(DOOP_ATTR).filter(([name]) => name.startsWith('shader')))
  return `(doc, origin, composite) => (${createShaderRenderer.toString()})(doc, ${JSON.stringify(attrs)}, ${JSON.stringify(GLSL_TYPE)}, ${readShaderDefinition.toString()}, origin, composite)`
}
