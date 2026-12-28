import { reachOf, SECOND, SMALL, type CameraBackground } from '../../shared/cutout.ts'

/**
 * Puts a person in front of a blurred background or a picture, on the graphics card. The background is blurred without the person: otherwise their colours would run
 * out into it and they would have a glow around them.
 */

const VERTEX = `#version 300 es
out vec2 at; void main() { vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); at = p; gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`

/** How much of a point is the person. `cam` is upside down for the card: its first row is the top of the picture. */
const MASK = `
uniform sampler2D cam; uniform sampler2D mixed; uniform bool stacked; uniform bool mirror;
vec2 way(vec2 p) { return mirror ? vec2(1.0 - p.x, p.y) : p; }
vec3 seen(vec2 q) { vec2 p = way(q); return texture(cam, stacked ? vec2(p.x, p.y * 0.5) : p).rgb; }
float person(vec2 q) {
  vec2 p = way(q);
  if (stacked) return texture(cam, vec2(p.x, 0.5 + clamp(p.y, 0.002, 0.998) * 0.5)).g;
  // the mask is much smaller than the picture: read softly between its points (as FFmpeg's bicubic does), or its steps would be seen
  vec2 size = vec2(textureSize(mixed, 0)); vec2 t = p * size - 0.5; vec2 f = fract(t); t -= f;
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f)); vec2 w1 = 1.0 + f * f * (-2.5 + 1.5 * f); vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f)); vec2 w3 = f * f * (-0.5 + 0.5 * f);
  vec2 w12 = w1 + w2; vec2 at0 = (t - 0.5) / size; vec2 at3 = (t + 2.5) / size; vec2 at12 = (t + 0.5 + w2 / w12) / size;
  float r = texture(mixed, vec2(at0.x, at0.y)).r * w0.x * w0.y + texture(mixed, vec2(at12.x, at0.y)).r * w12.x * w0.y + texture(mixed, vec2(at3.x, at0.y)).r * w3.x * w0.y
    + texture(mixed, vec2(at0.x, at12.y)).r * w0.x * w12.y + texture(mixed, vec2(at12.x, at12.y)).r * w12.x * w12.y + texture(mixed, vec2(at3.x, at12.y)).r * w3.x * w12.y
    + texture(mixed, vec2(at0.x, at3.y)).r * w0.x * w3.y + texture(mixed, vec2(at12.x, at3.y)).r * w12.x * w3.y + texture(mixed, vec2(at3.x, at3.y)).r * w3.x * w3.y;
  return clamp(r, 0.0, 1.0);
}`

const BEHIND = `#version 300 es
precision highp float; in vec2 at; out vec4 o; ${MASK}
void main() { vec2 p = vec2(at.x, 1.0 - at.y); float w = 1.0 - person(p); w = w * w + 0.0005; o = vec4(seen(p) * w, w); }`

const BLUR = `#version 300 es
precision highp float; in vec2 at; out vec4 o; uniform sampler2D from; uniform vec2 step1; uniform float size;
void main() { vec4 s = vec4(0.0); float t = 0.0; for (int i = -12; i <= 12; i++) { float x = float(i) / 12.0; float w = exp(-x * x * 3.0); s += texture(from, at + step1 * size * x) * w; t += w; } o = s / t; }`

const FINISH = `#version 300 es
precision highp float; in vec2 at; out vec4 o; ${MASK}
uniform int kind; uniform sampler2D blurred; uniform sampler2D picture; uniform vec2 fit;
void main() {
  vec2 p = vec2(at.x, 1.0 - at.y); vec3 me = seen(p);
  if (kind == 0) { o = vec4(me, 1.0); return; }
  vec4 b = texture(blurred, at);
  vec3 back = kind == 1 ? b.rgb / b.a : texture(picture, (p - 0.5) * fit + 0.5).rgb;
  o = vec4(mix(back, me, person(p)), 1.0);
}`

type Source = HTMLVideoElement | HTMLCanvasElement | HTMLImageElement | ImageBitmap | VideoFrame | OffscreenCanvas

export type Look = Pick<CameraBackground, 'kind' | 'amount'>

export class Painter {
  readonly gl: WebGL2RenderingContext
  private readonly programs: Record<'behind' | 'blur' | 'finish', WebGLProgram>
  private readonly tex: Record<'cam' | 'mixed' | 'picture' | 'one' | 'two', WebGLTexture>
  private readonly frame: WebGLFramebuffer
  private readonly small = SMALL
  private picture = { w: 0, h: 0 }

  /** `mirror`: the person sees themselves as in a mirror; the picture behind them stays the right way round. */
  constructor(readonly canvas: HTMLCanvasElement | OffscreenCanvas, private readonly stacked = false, private readonly mirror = false) {
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, preserveDrawingBuffer: true }) as WebGL2RenderingContext | null
    if (!gl) throw new Error('This computer’s graphics card can’t do this.')
    this.gl = gl
    gl.getExtension('EXT_color_buffer_float')
    gl.getExtension('EXT_color_buffer_half_float')
    this.programs = { behind: this.program(BEHIND), blur: this.program(BLUR), finish: this.program(FINISH) }
    const texture = (filter: number = gl.LINEAR): WebGLTexture => {
      const t = gl.createTexture()!
      gl.bindTexture(gl.TEXTURE_2D, t)
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, filter], [gl.TEXTURE_MAG_FILTER, filter], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v)
      return t
    }
    this.tex = { cam: texture(), mixed: texture(), picture: texture(), one: texture(), two: texture() }
    for (const t of [this.tex.one, this.tex.two]) {
      gl.bindTexture(gl.TEXTURE_2D, t)
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, this.small.w, this.small.h)
    }
    this.frame = gl.createFramebuffer()!
  }

  private program(fragment: string): WebGLProgram {
    const gl = this.gl
    const p = gl.createProgram()!
    for (const [kind, text] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const s = gl.createShader(kind)!
      gl.shaderSource(s, text)
      gl.compileShader(s)
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader')
      gl.attachShader(p, s)
    }
    gl.linkProgram(p)
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'program')
    return p
  }

  /** The picture that comes in the place of the background. */
  setPicture(image: Source, w: number, h: number): void {
    const gl = this.gl
    gl.bindTexture(gl.TEXTURE_2D, this.tex.picture)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image as TexImageSource)
    this.picture = { w, h }
  }

  /** What is the person in the picture that is drawn next (a byte for every point). */
  setMask(mask: Uint8Array, { w, h }: { w: number; h: number }): void {
    const gl = this.gl
    gl.bindTexture(gl.TEXTURE_2D, this.tex.mixed)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, w, h, 0, gl.RED, gl.UNSIGNED_BYTE, mask)
  }

  private use(p: WebGLProgram, textures: Partial<Record<string, WebGLTexture>>): (name: string) => WebGLUniformLocation | null {
    const gl = this.gl
    gl.useProgram(p)
    Object.entries(textures).forEach(([name, t], i) => {
      gl.activeTexture(gl.TEXTURE0 + i)
      gl.bindTexture(gl.TEXTURE_2D, t!)
      gl.uniform1i(gl.getUniformLocation(p, name), i)
    })
    gl.activeTexture(gl.TEXTURE0 + 7)
    gl.uniform1i(gl.getUniformLocation(p, 'stacked'), this.stacked ? 1 : 0)
    gl.uniform1i(gl.getUniformLocation(p, 'mirror'), this.mirror ? 1 : 0)
    return (name) => gl.getUniformLocation(p, name)
  }

  draw(cam: Source, look: Look): void {
    const { gl, tex, small } = this
    gl.activeTexture(gl.TEXTURE0 + 7)
    gl.bindTexture(gl.TEXTURE_2D, tex.cam)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cam as TexImageSource)
    const onto = (t: WebGLTexture | null, w: number, h: number): void => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, t ? this.frame : null)
      if (t) gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0)
      gl.viewport(0, 0, w, h)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    }
    if (look.kind === 'blur') {
      this.use(this.programs.behind, { cam: tex.cam, mixed: tex.mixed })
      onto(tex.one, small.w, small.h)
      // twice: much smoother than once with the same reach
      for (const size of [reachOf(look.amount), reachOf(look.amount) * SECOND]) {
        for (const [from, to, x, y] of [[tex.one, tex.two, 1, 0], [tex.two, tex.one, 0, small.w / small.h]] as const) {
          const u = this.use(this.programs.blur, { from })
          gl.uniform2f(u('step1'), x, y)
          gl.uniform1f(u('size'), size)
          onto(to, small.w, small.h)
        }
      }
    }
    const u = this.use(this.programs.finish, { cam: tex.cam, mixed: tex.mixed, blurred: tex.one, picture: tex.picture })
    gl.uniform1i(u('kind'), look.kind === 'blur' ? 1 : look.kind === 'picture' && this.picture.w ? 2 : 0)
    // the picture fills the frame; what sticks out is cut off
    const { width: W, height: H } = this.canvas
    const ratio = (W / H) / ((this.picture.w || 16) / (this.picture.h || 9))
    gl.uniform2f(u('fit'), Math.min(1, ratio), Math.min(1, 1 / ratio))
    onto(null, W, H)
  }

  close(): void {
    this.gl.getExtension('WEBGL_lose_context')?.loseContext()
  }
}
