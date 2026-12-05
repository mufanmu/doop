import { DOOP_ATTR } from './doopAttrs.ts'
import {
  GLSL_TYPE,
  readShaderDefinition,
  type ShaderDefinition,
  type ShaderPreviewParameters,
} from './shaderDefinition.ts'

/** @isolated - the same renderer runs in the editor, previews and server capture. */
function createShaderRenderer(
  doc: Document,
  attrs: typeof DOOP_ATTR,
  glslType: string,
  read: typeof readShaderDefinition,
  assetOrigin?: string,
  composite = false,
  deferOffscreen = false,
) {
  const view = doc.defaultView!
  // The exported artboard is script-disabled. The trusted shell owns its clock.
  const clock = composite ? (view.parent as typeof view) : view
  const surfaces = new Map<HTMLCanvasElement, ReturnType<typeof mount>>()
  const motion = clock.matchMedia('(prefers-reduced-motion: reduce)')
  const visibility = new Map<HTMLCanvasElement, boolean>()
  const deferred = deferOffscreen
    ? new clock.IntersectionObserver((entries) => {
        for (const entry of entries) {
          const canvas = entry.target as HTMLCanvasElement
          if (!visibility.has(canvas)) continue
          visibility.set(canvas, entry.isIntersecting)
          const current = surfaces.get(canvas)
          const available = current?.setVisible(entry.isIntersecting) ?? true
          if (entry.isIntersecting && available) void refresh(canvas)
        }
      })
    : null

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

  function colorSpace(gl: WebGLRenderingContext, wide: boolean, hasImageTexture: boolean): PredefinedColorSpace {
    const canDrawP3 = 'drawingBufferColorSpace' in gl
    const canUnpackP3 = 'unpackColorSpace' in gl
    if (wide && canDrawP3 && (!hasImageTexture || canUnpackP3)) {
      try {
        gl.drawingBufferColorSpace = 'display-p3'
        if (hasImageTexture) gl.unpackColorSpace = 'display-p3'
        if (gl.drawingBufferColorSpace === 'display-p3' && (!hasImageTexture || gl.unpackColorSpace === 'display-p3'))
          return 'display-p3'
      } catch {
        // Use the original sRGB inputs if either color-space setting is unavailable.
      }
    }
    if (canDrawP3 && gl.drawingBufferColorSpace === 'display-p3') gl.drawingBufferColorSpace = 'srgb'
    if (canUnpackP3 && gl.unpackColorSpace === 'display-p3') gl.unpackColorSpace = 'srgb'
    return 'srgb'
  }

  function mount(canvas: HTMLCanvasElement, original: ShaderDefinition, key: string, preferDisplayP3: boolean) {
    const cleanups: (() => void)[] = []
    let definition = original
    let phase = original.time
    let last = clock.performance.now()
    let animation = 0
    let disposed = false
    let visible = true
    let draw = (_now: number) => {}
    let release = 0
    let setVisible = (next: boolean) => {
      visible = next
      return true
    }
    const dispose = () => {
      disposed = true
      clock.cancelAnimationFrame(animation)
      clock.clearTimeout(release)
      for (const cleanup of cleanups.splice(0).reverse()) cleanup()
    }
    setStatus(canvas, 'loading')
    canvas.removeAttribute('data-v-shader-color-space')

    const settled = (async () => {
      const responsive = !!original.vertex
      if (!responsive && (!canvas.width || !canvas.height || canvas.width > 2048 || canvas.height > 2048))
        throw new Error('invalid-shader-canvas-size')
      // An offline artboard has scripts disabled. Its parent renders to a
      // separate buffer and paints the result as canvas fallback content.
      const surface = composite ? doc.createElement('canvas') : canvas
      const presentation = composite ? doc.createElement('img') : null
      let published = ''
      let publishing = false
      let lastPublish = 0
      let pendingPresentation = false
      if (presentation) {
        surface.width = canvas.width
        surface.height = canvas.height
        presentation.alt = ''
        presentation.setAttribute('data-v-shader-presentation', '')
        presentation.style.cssText = 'display:block;width:100%;height:100%;object-fit:fill'
        cleanups.push(() => {
          if (published) URL.revokeObjectURL(published)
          presentation.remove()
        })
      }
      async function present(now: number, force = false) {
        if (!presentation) return
        if (publishing) {
          pendingPresentation ||= force
          return
        }
        publishing = true
        try {
          const blob = await new Promise<Blob | null>((resolve) => surface.toBlob(resolve))
          if (disposed) return
          if (!blob) throw new Error('shader-presentation-unavailable')
          const url = URL.createObjectURL(blob)
          const previous = published
          published = url
          presentation.src = url
          if (previous) URL.revokeObjectURL(previous)
          await presentation.decode()
          if (!disposed && !presentation.parentNode) canvas.append(presentation)
          lastPublish = now
        } finally {
          publishing = false
        }
        if (pendingPresentation && !disposed) {
          pendingPresentation = false
          draw(clock.performance.now())
        }
      }
      const options = {
        preserveDrawingBuffer: true,
        premultipliedAlpha: responsive,
        antialias: false,
        depth: false,
        stencil: false,
      }
      const gl = surface.getContext(responsive ? 'webgl2' : 'webgl', options) as WebGLRenderingContext | null
      if (!gl) throw new Error('webgl-unavailable')
      const imageTexture = Object.keys(original.textures).some((name) => name !== 'u_noiseTexture')
      const space = colorSpace(gl, preferDisplayP3, imageTexture)
      canvas.setAttribute('data-v-shader-color-space', space)
      const program = gl.createProgram()
      if (!program) throw new Error('webgl-program-unavailable')
      const contextControl = (deferred && responsive) || composite ? gl.getExtension('WEBGL_lose_context') : null
      let suspended = false
      cleanups.push(() => {
        gl.clear(gl.COLOR_BUFFER_BIT)
        gl.useProgram(null)
        gl.deleteProgram(program)
        if (composite || !canvas.isConnected) contextControl?.loseContext()
      })
      const contextLost = (event: Event) => {
        event.preventDefault()
        clock.cancelAnimationFrame(animation)
        animation = 0
        setStatus(canvas, suspended ? 'offscreen' : 'webgl-context-lost')
        if (suspended && visible) contextControl?.restoreContext()
      }
      const contextRestored = () => {
        dispose()
        surfaces.delete(canvas)
        void refresh()
      }
      surface.addEventListener('webglcontextlost', contextLost)
      surface.addEventListener('webglcontextrestored', contextRestored)
      cleanups.push(() => {
        surface.removeEventListener('webglcontextlost', contextLost)
        surface.removeEventListener('webglcontextrestored', contextRestored)
      })
      const lowPrecision =
        responsive && (gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.MEDIUM_FLOAT)?.precision ?? 23) < 23
      function attach(ctx: WebGLRenderingContext, type: number, source: string) {
        const shader = ctx.createShader(type)
        if (!shader) throw new Error('webgl-shader-unavailable')
        const code = lowPrecision
          ? source
              .replace(/precision\s+(?:lowp|mediump)\s+float/g, 'precision highp float')
              .replace(/\b(uniform|varying|attribute)\s+(?:lowp|mediump)\s+(\w+)/g, '$1 highp $2')
          : source
        ctx.shaderSource(shader, code)
        ctx.compileShader(shader)
        ctx.attachShader(program!, shader)
        const compiled = ctx.getShaderParameter(shader, ctx.COMPILE_STATUS) as boolean
        ctx.deleteShader(shader)
        if (!compiled) throw new Error('shader-compile-failed')
      }
      attach(
        gl,
        gl.VERTEX_SHADER,
        original.vertex ?? 'attribute vec2 a_position; void main(){gl_Position=vec4(a_position,0.0,1.0);}',
      )
      attach(gl, gl.FRAGMENT_SHADER, original.source)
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

      const uniforms = new Map<string, { info: WebGLActiveInfo; location: WebGLUniformLocation }>()
      for (let i = 0; i < (gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) as number); i++) {
        const info = gl.getActiveUniform(program, i)
        const location = info && gl.getUniformLocation(program, info.name)
        if (info && location) uniforms.set(info.name.replace(/\[0\]$/, ''), { info, location })
      }
      let lastUniforms: ShaderDefinition | undefined
      function setUniforms(ctx: WebGLRenderingContext) {
        if (lastUniforms === definition) return
        lastUniforms = definition
        const values =
          space === 'display-p3' ? { ...definition.uniforms, ...definition.p3Uniforms } : definition.uniforms
        for (const [name, value] of Object.entries(values)) {
          const uniform = uniforms.get(name)
          if (!uniform) continue
          const { info, location } = uniform
          if (typeof value === 'boolean') ctx.uniform1i(location, Number(value))
          else if (typeof value === 'number') {
            if (info.type === ctx.BOOL || info.type === ctx.INT) ctx.uniform1i(location, value)
            else ctx.uniform1f(location, value)
          } else {
            // WebGL initializes unassigned spots to zero. Only the active palette is read by Paper's shaders.
            const elements = value.flat()
            if (info.type === ctx.FLOAT_VEC2) ctx.uniform2fv(location, elements.slice(0, info.size * 2))
            else if (info.type === ctx.FLOAT_VEC3) ctx.uniform3fv(location, elements.slice(0, info.size * 3))
            else if (info.type === ctx.FLOAT_VEC4) ctx.uniform4fv(location, elements.slice(0, info.size * 4))
          }
        }
      }
      if (responsive) gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
      gl.uniform1f(gl.getUniformLocation(program, 'u_imageAspectRatio'), 1)
      await Promise.all(
        Object.entries(original.textures).map(async ([name, source], index) => {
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
          // Paper's noise sampler supplies numeric data, while artboard images supply colors.
          if (space === 'display-p3' && imageTexture)
            gl.unpackColorSpace = name === 'u_noiseTexture' ? 'srgb' : 'display-p3'
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image)
          if (responsive && original.mipmaps?.includes(name)) {
            gl.generateMipmap(gl.TEXTURE_2D)
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
          }
          gl.uniform1i(gl.getUniformLocation(program, name), index)
          gl.uniform1f(gl.getUniformLocation(program, `${name}AspectRatio`), image.naturalWidth / image.naturalHeight)
        }),
      )
      if (disposed) return
      const time = gl.getUniformLocation(program, 'u_time')
      const resolution = gl.getUniformLocation(program, 'u_resolution')
      const pixelRatio = gl.getUniformLocation(program, 'u_pixelRatio')
      const observedSize = { width: canvas.clientWidth, height: canvas.clientHeight }

      function resize() {
        let density = 1
        if (responsive) {
          const width = Math.max(1, observedSize.width || canvas.width)
          const height = Math.max(1, observedSize.height || canvas.height)
          density = Math.min(
            Math.max(view.devicePixelRatio, 2),
            2048 / width,
            2048 / height,
            Math.sqrt(4_194_304 / (width * height)),
          )
          if (!composite && !canvas.hasAttribute('data-v-shader-size')) {
            canvas.setAttribute(
              'data-v-shader-size',
              JSON.stringify([canvas.getAttribute('width'), canvas.getAttribute('height')]),
            )
          }
          const w = Math.max(1, Math.round(width * density))
          const h = Math.max(1, Math.round(height * density))
          if (surface.width !== w) surface.width = w
          if (surface.height !== h) surface.height = h
        }
        gl!.uniform2f(resolution, surface.width, surface.height)
        gl!.uniform1f(pixelRatio, density)
        gl!.viewport(0, 0, surface.width, surface.height)
      }
      resize()
      let firstDraw = true
      draw = (now) => {
        clock.cancelAnimationFrame(animation)
        animation = 0
        if (disposed || !canvas.isConnected || gl.isContextLost()) return
        const moving = Boolean(time && definition.speed && visible && !motion.matches && !clock.document.hidden)
        if (moving) {
          animation = clock.requestAnimationFrame(draw)
          // Do not queue GPU frames while the offline preview is encoding its previous image.
          if (presentation && (publishing || (lastPublish && now - lastPublish < 1000 / 24))) return
        }
        if (moving) phase += ((now - last) / 1000) * definition.speed
        last = now
        setUniforms(gl)
        gl.clear(gl.COLOR_BUFFER_BIT)
        gl.uniform1f(time, phase)
        gl.drawArrays(gl.TRIANGLES, 0, 3)
        if (presentation && !firstDraw) {
          void present(now, !moving).catch(() => {
            if (!disposed) {
              dispose()
              setStatus(canvas, 'shader-presentation-failed')
            }
          })
        }
      }
      setVisible = (next) => {
        if (visible === next) return !suspended
        visible = next
        clock.clearTimeout(release)
        if (!visible && deferred && contextControl && !gl.isContextLost()) {
          release = clock.setTimeout(() => {
            suspended = true
            contextControl.loseContext()
          }, 750)
        }
        if (visible && suspended) contextControl?.restoreContext()
        last = clock.performance.now()
        draw(last)
        return !suspended
      }
      if (responsive) {
        const observer = new clock.ResizeObserver(([entry]) => {
          if (!entry || !entry.contentRect.width || !entry.contentRect.height || gl.isContextLost()) return
          observedSize.width = entry.contentRect.width
          observedSize.height = entry.contentRect.height
          resize()
          draw(clock.performance.now())
        })
        observer.observe(canvas)
        cleanups.push(() => observer.disconnect())
      }
      if (!deferred || !responsive) {
        const intersection = new clock.IntersectionObserver(([entry]) => setVisible(entry?.isIntersecting ?? true))
        intersection.observe(canvas)
        cleanups.push(() => intersection.disconnect())
      }
      const redraw = () => {
        last = clock.performance.now()
        draw(last)
      }
      clock.document.addEventListener('visibilitychange', redraw)
      motion.addEventListener('change', redraw)
      cleanups.push(() => {
        clock.document.removeEventListener('visibilitychange', redraw)
        motion.removeEventListener('change', redraw)
      })
      redraw()
      if (gl.getError() !== gl.NO_ERROR) throw new Error('shader-draw-failed')
      await present(last, true)
      if (disposed) return
      firstDraw = false
      setStatus(canvas, 'ready')
    })().catch((error: unknown) => {
      if (!disposed) {
        dispose()
        setStatus(canvas, (error as Error).message)
      }
    })
    return {
      key,
      dispose,
      phase: () => phase,
      setVisible: (visible: boolean) => setVisible(visible),
      update(next: ShaderDefinition) {
        if (
          JSON.stringify(definition.uniforms) === JSON.stringify(next.uniforms) &&
          JSON.stringify(definition.p3Uniforms) === JSON.stringify(next.p3Uniforms) &&
          definition.time === next.time &&
          definition.speed === next.speed
        )
          return settled
        if (definition.time !== next.time) phase = next.time
        definition = next
        last = clock.performance.now()
        draw(last)
        return settled
      },
    }
  }

  function refresh(target?: HTMLCanvasElement, edit?: ShaderPreviewParameters): Promise<void[]> {
    const canvases = [...doc.querySelectorAll<HTMLCanvasElement>(`canvas[${attrs.shader}]`)]
    for (const canvas of visibility.keys()) {
      if (canvases.includes(canvas) && canvas.hasAttribute(attrs.shaderVertex)) continue
      visibility.delete(canvas)
      deferred?.unobserve(canvas)
    }
    for (const [canvas, surface] of surfaces) {
      if (canvases.includes(canvas)) continue
      surface.dispose()
      surfaces.delete(canvas)
      canvas.removeAttribute('data-v-shader-status')
      canvas.removeAttribute('data-v-shader-color-space')
    }
    if (!canvases.length) return Promise.resolve([])
    const selector = `script[type="${glslType}"]:not([src])`
    const globalSources = new Map<string, string | undefined>()
    for (const node of doc.querySelectorAll<HTMLScriptElement>(`${selector}[id]`))
      globalSources.set(node.id, globalSources.has(node.id) ? undefined : node.textContent)
    return Promise.all(
      canvases.map(async (canvas, index) => {
        if (target && target !== canvas) return
        const current = surfaces.get(canvas)
        if (deferred && canvas.hasAttribute(attrs.shaderVertex)) {
          if (!visibility.has(canvas)) {
            visibility.set(canvas, false)
            deferred.observe(canvas)
          }
          if (!visibility.get(canvas)) {
            if (!current) setStatus(canvas, 'offscreen')
            return
          }
        }
        if (current && canvas.getAttribute('data-v-shader-status') === 'offscreen') return
        const localSources = new Map<string, string | undefined>()
        for (const node of canvas.querySelectorAll<HTMLScriptElement>(`${selector}[${attrs.shaderSource}]`)) {
          const id = node.getAttribute(attrs.shaderSource)!
          localSources.set(id, localSources.has(id) ? undefined : node.textContent)
        }
        const result = read(
          {
            source: canvas.getAttribute(attrs.shader) ?? '',
            vertex: canvas.getAttribute(attrs.shaderVertex),
            uniforms: edit?.uniforms ?? canvas.getAttribute(attrs.shaderUniforms),
            p3Uniforms: edit ? edit.p3Uniforms : canvas.getAttribute(attrs.shaderP3Uniforms),
            textures: canvas.getAttribute(attrs.shaderTextures),
            time: edit?.time ?? canvas.getAttribute(attrs.shaderTime),
            speed: edit?.speed ?? canvas.getAttribute(attrs.shaderSpeed),
            mipmaps: canvas.getAttribute(attrs.shaderMipmaps),
          },
          (id) => (localSources.has(id) ? localSources.get(id) : globalSources.get(id)),
        )
        if (index >= 8 || !result.definition) {
          current?.dispose()
          surfaces.delete(canvas)
          canvas.removeAttribute('data-v-shader-color-space')
          setStatus(canvas, index >= 8 ? 'shader-surface-limit' : (result.reason ?? 'invalid-shader-definition'))
          return
        }
        const { definition } = result
        // The Paper Mesh Gradient reference matches the sRGB rendering of its authored P3 colors.
        const preferDisplayP3 = !!definition.p3Uniforms && canvas.getAttribute(attrs.shaderEffect) !== 'mesh-gradient'
        const key = JSON.stringify([
          definition.source,
          definition.vertex,
          definition.textures,
          definition.mipmaps,
          preferDisplayP3,
          definition.vertex ? null : [canvas.width, canvas.height],
        ])
        if (current?.key === key) return current.update(definition)
        current?.dispose()
        const next = mount(canvas, definition, key, preferDisplayP3)
        surfaces.set(canvas, next)
        return next.update(definition)
      }),
    )
  }

  return {
    refresh,
    phase: (canvas: HTMLCanvasElement) => surfaces.get(canvas)?.phase(),
    dispose() {
      for (const surface of surfaces.values()) surface.dispose()
      surfaces.clear()
      visibility.clear()
      deferred?.disconnect()
    },
  }
}

export function shadersForDocument(doc: Document, assetOrigin?: string, composite = false, deferOffscreen = false) {
  return createShaderRenderer(doc, DOOP_ATTR, GLSL_TYPE, readShaderDefinition, assetOrigin, composite, deferOffscreen)
}

/** A factory expression for the trusted browser shell and the server renderer. No frame text is code. */
export function shaderRuntimeExpression(): string {
  const attrs = Object.fromEntries(Object.entries(DOOP_ATTR).filter(([name]) => name.startsWith('shader')))
  return `(doc, origin, composite) => (${createShaderRenderer.toString()})(doc, ${JSON.stringify(attrs)}, ${JSON.stringify(GLSL_TYPE)}, ${readShaderDefinition.toString()}, origin, composite)`
}
