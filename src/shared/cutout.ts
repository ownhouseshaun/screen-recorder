/**
 * Cutting a person out of the picture of a camera. A small network of our own (tools/person-finder) says for every point of a small copy of the picture how much of it is the
 * person: hands, hair and what moves fast too, also in the grainy picture of a webcam. Here that is made steady from one picture to the next.
 */

/** The size of the copy the network looks at: while the camera is seen live, and for the finished video. */
export const LIVE = { w: 256, h: 160 }
export const FULL = { w: 384, h: 224 }

/** What comes behind the person instead of their room. The camera itself is always recorded as it is. */
export interface CameraBackground {
  kind: 'none' | 'blur' | 'picture'
  /** Blur: how much, 1–100. */
  amount: number
  /** Picture: one that comes with the app (see PICTURES), or one of their own ("own-….jpg"). */
  picture: string
}

/** The pictures that come with the app (resources/backgrounds). They were drawn for it. */
export const PICTURES = [
  { id: 'studio', name: 'Dark studio' }, { id: 'paper', name: 'Light grey' }, { id: 'window', name: 'Sunny wall' },
  { id: 'evening', name: 'Evening lights' }, { id: 'garden', name: 'Garden' }, { id: 'waves', name: 'Red waves' }
] as const
export const OWN_PICTURE = /^own-[0-9a-f]{16}\.jpg$/
export const AS_IT_IS: CameraBackground = { kind: 'none', amount: 55, picture: 'studio' }

/** From a file or a page: whatever isn't right becomes what it is to begin with. */
export function cleanBackground(raw: unknown): CameraBackground {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<CameraBackground>
  return {
    kind: r.kind === 'blur' || r.kind === 'picture' ? r.kind : 'none',
    amount: typeof r.amount === 'number' && Number.isFinite(r.amount) ? Math.min(100, Math.max(1, Math.round(r.amount))) : AS_IT_IS.amount,
    picture: typeof r.picture === 'string' && (PICTURES.some((p) => p.id === r.picture) || OWN_PICTURE.test(r.picture)) ? r.picture : AS_IT_IS.picture
  }
}

/** How far the blur reaches, as a part of the width of the picture. (It is laid over the picture twice: with this, and with a bit over half of it.) */
export const reachOf = (amount: number): number => 0.006 + (Math.min(100, Math.max(1, amount)) / 100) * 0.055
export const SECOND = 0.55
/** The same as FFmpeg counts it (sigma), as a part of the width: the two together. See the shader BLUR: exp(-3x²). */
export const sigmaOf = (amount: number): number => (reachOf(amount) * Math.hypot(1, SECOND)) / Math.sqrt(6)
/** The blurring is done on a copy this small: it is blurred anyway. */
export const SMALL = { w: 320, h: 180 }

/** What is almost nobody is nobody, and almost somebody somebody: no veil of the old room, and no holes. */
export const edge = (v: number): number => {
  const x = Math.min(1, Math.max(0, (v - 0.12) / 0.76))
  return x * x * (3 - 2 * x)
}

/** How many points of the copy go together, to see whether something moved: the grain of the camera is gone in their mean. */
const BLOCK = 8

/**
 * The network has a slightly other opinion about every picture, and the edge would flicker. Where the picture itself stays the same the answer follows slowly, and where
 * anything moves it is taken as it comes: an outline that is late shows a piece of the room.
 */
export class Calm {
  private readonly w: number
  private readonly h: number
  private readonly bw: number
  private readonly bh: number
  private readonly last: Float32Array
  private before: Float32Array
  private here: Float32Array
  private readonly still: Float32Array
  private first = true

  constructor(size: { w: number; h: number }) {
    this.w = size.w
    this.h = size.h
    this.bw = Math.ceil(size.w / BLOCK)
    this.bh = Math.ceil(size.h / BLOCK)
    this.last = new Float32Array(size.w * size.h)
    this.before = new Float32Array(this.bw * this.bh)
    this.here = new Float32Array(this.bw * this.bh)
    this.still = new Float32Array(this.bw * this.bh)
  }

  /** The next one is a picture that has nothing to do with the one before. */
  forget(): void {
    this.first = true
  }

  /** `rgb`: the copy the network looked at (red, green and blue after each other, 0–1); `now`: what it said. Gives how much of every point is the person (0–255). */
  next(rgb: Float32Array, now: ArrayLike<number>, out = new Uint8Array(this.w * this.h)): Uint8Array {
    const { w, h, bw, bh, last, before, here, still, first } = this
    const n = w * h
    here.fill(0)
    for (let y = 0; y < h; y++) for (let x = 0, row = y * w, b = ((y / BLOCK) | 0) * bw; x < w; x++) here[b + ((x / BLOCK) | 0)] += rgb[row + x] * 0.3 + rgb[n + row + x] * 0.6 + rgb[2 * n + row + x] * 0.1
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) here[y * bw + x] /= Math.min(BLOCK, h - y * BLOCK) * Math.min(BLOCK, w - x * BLOCK)
    // (in a dark room everything differs less, and somebody who moves would seem to sit still)
    let mean = 0
    for (const v of here) mean += v / here.length
    const light = Math.min(8, Math.max(1, 0.35 / Math.max(mean, 0.01)))
    // something moves here, or right next to it: then nothing of the answer before counts
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
      let d = 0
      for (let j = Math.max(0, y - 1); j <= Math.min(bh - 1, y + 1); j++) for (let i = Math.max(0, x - 1); i <= Math.min(bw - 1, x + 1); i++) d = Math.max(d, Math.abs(here[j * bw + i] - before[j * bw + i]))
      still[y * bw + x] = first ? 0 : 0.75 * Math.min(1, Math.max(0, 1 - (d * light - 0.012) / 0.02))
    }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x
      // (between the middles of the blocks, or their edges would be seen)
      const fx = Math.min(bw - 1, Math.max(0, (x + 0.5) / BLOCK - 0.5)), fy = Math.min(bh - 1, Math.max(0, (y + 0.5) / BLOCK - 0.5)), x0 = fx | 0, y0 = fy | 0, x1 = Math.min(bw - 1, x0 + 1), y1 = Math.min(bh - 1, y0 + 1), u = fx - x0, v = fy - y0
      const k = (still[y0 * bw + x0] * (1 - u) + still[y0 * bw + x1] * u) * (1 - v) + (still[y1 * bw + x0] * (1 - u) + still[y1 * bw + x1] * u) * v
      last[i] = now[i] + (last[i] - now[i]) * k
      out[i] = Math.round(edge(last[i]) * 255)
    }
    this.before = here
    this.here = before
    this.first = false
    return out
  }
}

/** Makes a picture smaller by taking the mean of what falls on each point. `rgb`: three or four bytes a point; gives red, green and blue apart, 0–1, after each other. */
export function shrink(rgb: Uint8Array | Uint8ClampedArray, w: number, h: number, step: 3 | 4, to: { w: number; h: number }, out = new Float32Array(to.w * to.h * 3)): Float32Array {
  const n = to.w * to.h
  for (let y = 0; y < to.h; y++) {
    const y0 = Math.floor((y * h) / to.h), y1 = Math.max(y0 + 1, Math.floor(((y + 1) * h) / to.h))
    for (let x = 0; x < to.w; x++) {
      const x0 = Math.floor((x * w) / to.w), x1 = Math.max(x0 + 1, Math.floor(((x + 1) * w) / to.w))
      let r = 0, g = 0, b = 0
      for (let j = y0; j < y1; j++) for (let i = x0, p = (j * w + x0) * step; i < x1; i++, p += step) {
        r += rgb[p]
        g += rgb[p + 1]
        b += rgb[p + 2]
      }
      const k = 1 / (255 * (y1 - y0) * (x1 - x0)), at = y * to.w + x
      out[at] = r * k
      out[n + at] = g * k
      out[2 * n + at] = b * k
    }
  }
  return out
}

/** For the powers below: 1024 steps are finer than a camera sees. */
const STEPS = 1024

/**
 * The light evened out, for the network only: as bright as a normal picture, whatever the evening is like. It learned with the very same (even() in
 * tools/person-finder/data.py), so what is changed here has to be changed there too, and learned again.
 */
export function even(rgb: Float32Array, { w, h }: { w: number; h: number }, out = new Float32Array(rgb.length)): Float32Array {
  const n = w * h
  const light = (i: number): number => rgb[i] * 0.3 + rgb[n + i] * 0.6 + rgb[2 * n + i] * 0.1
  const some = new Float32Array(Math.ceil(w / 4) * Math.ceil(h / 4))
  for (let y = 0, k = 0; y < h; y += 4) for (let x = 0; x < w; x += 4) some[k++] = light(y * w + x)
  some.sort()
  const gain = Math.min(4, Math.max(0.8, 0.85 / Math.max(some[Math.floor(some.length * 0.97)], 0.05)))
  let mean = 0
  for (let i = 0; i < n; i++) mean += Math.min(1, light(i) * gain)
  const power = Math.min(1.3, Math.max(0.45, Math.log(0.42) / Math.log(Math.min(0.98, Math.max(mean / n, 0.02)))))
  const table = Float32Array.from({ length: STEPS + 2 }, (_, i) => Math.min(1, i / STEPS) ** power)
  for (let i = 0; i < rgb.length; i++) {
    const at = Math.min(1, Math.max(0, rgb[i] * gain)) * STEPS, k = at | 0
    out[i] = table[k] + (table[k + 1] - table[k]) * (at - k)
  }
  return out
}
