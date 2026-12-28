/**
 * Cutting a person out of the picture of a camera. A small network says for every point of a small copy of the picture how sure it is that it belongs to a person. Here
 * that is made into something that can be used: firm, steady from one picture to the next, and following the edges that are really in the picture.
 */

/** The size of the copy the network looks at. */
export const SIDE = 256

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

/**
 * "Rather yes" becomes yes, and "rather no" no; only what is really on the edge stays in between. (These numbers and the ones below were measured against a much bigger
 * network, on made-up people in front of difficult backgrounds. A bit of the old room next to the hair is seen sooner than a bit of hair that is missing.)
 */
export const firm = (v: number): number => {
  const x = Math.min(1, Math.max(0, (v - 0.38) / 0.47))
  return x * x * (3 - 2 * x)
}

/**
 * The network has another opinion about every picture, and the edge would flicker. Where little changes it follows slowly, and where much does (somebody moves) at once.
 * Changes `last`, and gives it.
 */
export function steady(last: Float32Array, now: ArrayLike<number>, first: boolean): Float32Array {
  for (let i = 0; i < last.length; i++) {
    const v = firm(now[i])
    if (first) last[i] = v
    else {
      const d = v - last[i]
      last[i] += d * Math.min(1, 0.3 + Math.abs(d) * 1.6)
    }
  }
  return last
}

/** The mean of a square around every point (`r` to each side), in a time that doesn't depend on `r`. */
function boxed(src: Float32Array, w: number, h: number, r: number, tmp: Float32Array, out: Float32Array): Float32Array {
  for (let y = 0; y < h; y++) {
    const row = y * w
    let sum = 0
    for (let x = -r; x <= r; x++) sum += src[row + Math.min(w - 1, Math.max(0, x))]
    for (let x = 0; x < w; x++) {
      tmp[row + x] = sum
      sum += src[row + Math.min(w - 1, x + r + 1)] - src[row + Math.max(0, x - r)]
    }
  }
  const n = 1 / ((2 * r + 1) * (2 * r + 1))
  for (let x = 0; x < w; x++) {
    let sum = 0
    for (let y = -r; y <= r; y++) sum += tmp[Math.min(h - 1, Math.max(0, y)) * w + x]
    for (let y = 0; y < h; y++) {
      out[y * w + x] = sum * n
      sum += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x]
    }
  }
  return out
}

/**
 * Follows the edges of the picture ("guided filter", He et al.): around every point the mask is written as a mix of the three colours, so where the picture has an edge the
 * mask has it too, at exactly the same place. What comes out are the numbers of that mix. They change slowly, so they may be made bigger, and with the full picture they give
 * a mask as sharp as that picture: mask = red × a + green × b + blue × c + d.
 */
export class EdgeFinder {
  readonly w: number
  readonly h: number
  private readonly r: number
  private readonly eps: number
  private readonly n: number
  private readonly at: Float32Array[]
  private readonly tmp: Float32Array
  /** Four numbers for every point: a, b, c and d. */
  readonly mix: Float32Array

  constructor(w = SIDE, h = SIDE, r = 4, eps = 0.0006) {
    this.w = w
    this.h = h
    this.r = r
    this.eps = eps
    this.n = w * h
    this.at = Array.from({ length: 24 }, () => new Float32Array(this.n))
    this.tmp = new Float32Array(this.n)
    this.mix = new Float32Array(this.n * 4)
  }

  /** `rgb`: red, green and blue of every point after each other, 0–1. */
  run(rgb: Float32Array[], mask: Float32Array): Float32Array {
    const { n, w, h, r, eps, tmp, at, mix } = this
    const [R, G, B] = rgb
    const mean = (src: Float32Array, k: number): Float32Array => boxed(src, w, h, r, tmp, at[k])
    const product = (a: Float32Array, b: Float32Array, k: number): Float32Array => {
      const p = at[23]
      for (let i = 0; i < n; i++) p[i] = a[i] * b[i]
      return mean(p, k)
    }
    const [mr, mg, mb, mp] = [mean(R, 0), mean(G, 1), mean(B, 2), mean(mask, 3)]
    const [rr, rg, rb, gg, gb, bb] = [product(R, R, 4), product(R, G, 5), product(R, B, 6), product(G, G, 7), product(G, B, 8), product(B, B, 9)]
    const [rp, gp, bp] = [product(R, mask, 10), product(G, mask, 11), product(B, mask, 12)]
    const [oa, ob, oc, od] = [at[13], at[14], at[15], at[16]]
    for (let i = 0; i < n; i++) {
      const a = rr[i] - mr[i] * mr[i] + eps, b = rg[i] - mr[i] * mg[i], c = rb[i] - mr[i] * mb[i]
      const d = gg[i] - mg[i] * mg[i] + eps, e = gb[i] - mg[i] * mb[i], f = bb[i] - mb[i] * mb[i] + eps
      const x = rp[i] - mr[i] * mp[i], y = gp[i] - mg[i] * mp[i], z = bp[i] - mb[i] * mp[i]
      const A = d * f - e * e, B2 = c * e - b * f, C = b * e - c * d
      const det = a * A + b * B2 + c * C || 1e-12
      const D = a * f - c * c, E = b * c - a * e, F = a * d - b * b
      oa[i] = (A * x + B2 * y + C * z) / det
      ob[i] = (B2 * x + D * y + E * z) / det
      oc[i] = (C * x + E * y + F * z) / det
      od[i] = mp[i] - oa[i] * mr[i] - ob[i] * mg[i] - oc[i] * mb[i]
    }
    for (const [k, src] of [oa, ob, oc, od].entries()) {
      const m = mean(src, 17 + k)
      for (let i = 0; i < n; i++) mix[i * 4 + k] = m[i]
    }
    return mix
  }
}

/** The mask of the full picture. `rgb`: three bytes a point, `w` × `h`; `out`: one byte a point. */
export function sharpMask(mix: Float32Array, side: { w: number; h: number }, rgb: Uint8Array | Uint8ClampedArray, w: number, h: number, step: 3 | 4, out: Uint8Array): Uint8Array {
  const at = (y: number, x: number, k: number): number => mix[(y * side.w + x) * 4 + k]
  for (let y = 0; y < h; y++) {
    const fy = Math.min(side.h - 1, Math.max(0, ((y + 0.5) * side.h) / h - 0.5)), y0 = Math.floor(fy), y1 = Math.min(side.h - 1, y0 + 1), ty = fy - y0
    for (let x = 0; x < w; x++) {
      const fx = Math.min(side.w - 1, Math.max(0, ((x + 0.5) * side.w) / w - 0.5)), x0 = Math.floor(fx), x1 = Math.min(side.w - 1, x0 + 1), tx = fx - x0
      const p = (y * w + x) * step
      let v = 0
      for (let k = 0; k < 4; k++) {
        const top = at(y0, x0, k) * (1 - tx) + at(y0, x1, k) * tx, low = at(y1, x0, k) * (1 - tx) + at(y1, x1, k) * tx
        v += (top * (1 - ty) + low * ty) * (k < 3 ? rgb[p + k] / 255 : 1)
      }
      out[y * w + x] = Math.round(edge(v) * 255)
    }
  }
  return out
}

/** What is almost nobody is nobody, and almost somebody somebody: no veil of the old background, and no holes. (Also in the shader of the live picture.) */
export const EDGE = { from: 0.05, to: 0.95 }
export const edge = (v: number): number => {
  const x = Math.min(1, Math.max(0, (v - EDGE.from) / (EDGE.to - EDGE.from)))
  return x * x * (3 - 2 * x)
}

/** Makes a picture smaller by taking the mean of what falls on each point. `rgb`: three bytes a point; gives red, green and blue apart, 0–1, after each other. */
export function shrink(rgb: Uint8Array | Uint8ClampedArray, w: number, h: number, step: 3 | 4, out: Float32Array, side = SIDE): Float32Array {
  const n = side * side
  for (let y = 0; y < side; y++) {
    const y0 = Math.floor((y * h) / side), y1 = Math.max(y0 + 1, Math.floor(((y + 1) * h) / side))
    for (let x = 0; x < side; x++) {
      const x0 = Math.floor((x * w) / side), x1 = Math.max(x0 + 1, Math.floor(((x + 1) * w) / side))
      let r = 0, g = 0, b = 0
      for (let j = y0; j < y1; j++) for (let i = x0, p = (j * w + x0) * step; i < x1; i++, p += step) {
        r += rgb[p]
        g += rgb[p + 1]
        b += rgb[p + 2]
      }
      const k = 1 / (255 * (y1 - y0) * (x1 - x0)), at = y * side + x
      out[at] = r * k
      out[n + at] = g * k
      out[2 * n + at] = b * k
    }
  }
  return out
}
