import { WEIGHTS } from './weights.ts'

/**
 * Which speech sound is heard at every hundredth of a second: a small network (tools/word-borders tells how it was made), fast enough to go over an hour of
 * speech in a quarter of a minute. It was taught with fans, hiss, typing and other people talking in the background, which it leaves out.
 */

/** The sounds it knows. The first is that nobody speaks (or not the one the recording is about). */
export const SOUNDS = 'SIL AA AE AH AO AW AY B CH D DH EH ER EY F G HH IH IY JH K L M N NG OW OY P R S SH T TH UH UW V W Y Z ZH'.split(' ')
const N = SOUNDS.length

const HOP = 160
const WIN = 400
const FFT = 512
const BANDS = 20
const SEEN = BANDS * 2

// ---------- what it gets to see: twenty bands, against how loud the speaking is, and against what is there when nobody speaks ----------

const HANN = Float64Array.from({ length: WIN }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / WIN))
const COS = Float64Array.from({ length: FFT / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / FFT))
const SIN = Float64Array.from({ length: FFT / 2 }, (_, i) => Math.sin((2 * Math.PI * i) / FFT))
const HALF = FFT / 2
const BACK = Uint16Array.from({ length: HALF }, (_, i) => {
  let r = 0
  for (let b = 1, k = HALF >> 1; k; b <<= 1, k >>= 1) if (i & b) r |= k
  return r
})

/** For each band the first frequency line it has, and how much of each line from there. */
const BANK = ((): Array<{ from: number; share: Float64Array }> => {
  const mel = (f: number): number => 2595 * Math.log10(1 + f / 700)
  const hz = (m: number): number => 700 * (10 ** (m / 2595) - 1)
  const [lo, hi] = [mel(100), mel(7600)]
  const edge = Array.from({ length: BANDS + 2 }, (_, i) => hz(lo + ((hi - lo) * i) / (BANDS + 1)))
  return Array.from({ length: BANDS }, (_, b) => {
    const all = Array.from({ length: HALF + 1 }, (_, k) => {
      const f = (k * 16000) / FFT
      return Math.max(0, Math.min((f - edge[b]) / (edge[b + 1] - edge[b]), (edge[b + 2] - f) / (edge[b + 2] - edge[b + 1])))
    })
    const from = all.findIndex((v) => v > 0)
    const share = all.slice(from).filter((v, i, a) => v > 0 || a.slice(i).some((x) => x > 0))
    const sum = share.reduce((x, y) => x + y, 0)
    return { from, share: Float64Array.from(share, (v) => v / sum) }
  })
})()

/** How loud each band is (dB) at every hundredth of a second. `pcm`: 16 000 samples a second. */
export function bandsOf(pcm: Int16Array): Float32Array {
  const n = Math.floor(pcm.length / HOP)
  const out = new Float32Array(n * BANDS)
  const re = new Float64Array(HALF)
  const im = new Float64Array(HALF)
  const power = new Float64Array(HALF + 1)
  for (let t = 0; t < n; t++) {
    const at = t * HOP - WIN / 2
    // (two samples at a time as one complex number: half the work)
    for (let i = 0; i < HALF; i++) {
      const j = BACK[i] * 2
      re[i] = j < WIN ? (pcm[at + j] ?? 0) * HANN[j] : 0
      im[i] = j + 1 < WIN ? (pcm[at + j + 1] ?? 0) * HANN[j + 1] : 0
    }
    for (let size = 2; size <= HALF; size <<= 1) {
      const half = size >> 1
      const step = FFT / size
      for (let i = 0; i < HALF; i += size) {
        for (let k = 0; k < half; k++) {
          const [c, s] = [COS[k * step], SIN[k * step]]
          const [a, b] = [i + k, i + k + half]
          const x = re[b] * c + im[b] * s
          const y = im[b] * c - re[b] * s
          re[b] = re[a] - x
          im[b] = im[a] - y
          re[a] += x
          im[a] += y
        }
      }
    }
    for (let k = 0; k <= HALF; k++) {
      const [i, j] = [k % HALF, (HALF - k) % HALF]
      const [er, ei] = [(re[i] + re[j]) / 2, (im[i] - im[j]) / 2]
      const [or, oi] = [(im[i] + im[j]) / 2, (re[j] - re[i]) / 2]
      const [c, s] = k === HALF ? [-1, 0] : [COS[k], SIN[k]]
      const x = er + or * c + oi * s
      const y = ei + oi * c - or * s
      power[k] = x * x + y * y
    }
    for (let b = 0; b < BANDS; b++) {
      const { from, share } = BANK[b]
      let e = 0
      for (let k = 0; k < share.length; k++) e += share[k] * power[from + k]
      out[t * BANDS + b] = 10 * Math.log10(e + 30)
    }
  }
  return out
}

/** For every second and band: what is there when nobody speaks, and how loud the speaking is (over the nine seconds round it). */
function levels(bands: Float32Array): { floor: Float32Array; top: Float32Array } {
  const n = bands.length / BANDS
  const blocks = Math.ceil(n / 100)
  const [floor, top] = [new Float32Array(blocks * BANDS), new Float32Array(blocks * BANDS)]
  for (let s = 0; s < blocks; s++) {
    const [lo, hi] = [Math.max(0, s * 100 - 400), Math.min(n, s * 100 + 500)]
    const v = new Float32Array(Math.ceil((hi - lo) / 3))
    for (let b = 0; b < BANDS; b++) {
      for (let i = 0; i < v.length; i++) v[i] = bands[(lo + i * 3) * BANDS + b]
      v.sort()
      floor[s * BANDS + b] = v[Math.floor(v.length * 0.08)]
      top[s * BANDS + b] = v[Math.min(v.length - 1, Math.floor(v.length * 0.95))]
    }
  }
  return { floor, top }
}

function seen(bands: Float32Array): Float32Array {
  const n = bands.length / BANDS
  const { floor, top } = levels(bands)
  const out = new Float32Array(n * SEEN)
  const clip = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v)
  for (let t = 0; t < n; t++) {
    const s = Math.floor(t / 100) * BANDS
    for (let b = 0; b < BANDS; b++) {
      const v = bands[t * BANDS + b]
      out[t * SEEN + b] = clip((v - top[s + b]) / 20, -2.5, 0.5)
      out[t * SEEN + BANDS + b] = clip((v - floor[s + b]) / 15, -1, 3)
    }
  }
  return out
}

// ---------- the network ----------

interface Layer {
  w: Float32Array
  b: Float32Array
}

let made: { width: number; steps: number[]; first: Layer; along: Layer[]; across: Layer[]; last: Layer } | null = null

/** The numbers of the network, as they were written down by tools/word-borders/export.py: whole numbers, each part with a scale of its own. */
function network(): NonNullable<typeof made> {
  if (made) return made
  const bin = Uint8Array.from(atob(WEIGHTS.data), (c) => c.charCodeAt(0))
  const all = new Int16Array(bin.buffer)
  let at = 0
  let part = 0
  const take = (n: number): Float32Array => {
    const scale = WEIGHTS.scales[part++]
    return Float32Array.from(all.subarray(at, (at += n)), (v) => v * scale)
  }
  const { width: h, steps } = WEIGHTS
  const layer = (w: number, b: number): Layer => ({ w: take(w), b: take(b) })
  const first = layer(h * SEEN * 3, h)
  const along = steps.map(() => layer(h * 7, h))
  const across = steps.map(() => layer(h * h, h))
  return (made = { width: h, steps, first, along, across, last: layer(N * h, N) })
}

/** How far to both sides of a moment the network looks. */
const reach = (steps: number[]): number => 1 + steps.reduce((s, d) => s + 3 * d, 0)

/** `x`: frames × SEEN. Returns frames × N: how likely each sound is there (logarithms). */
function run(x: Float32Array): Float32Array {
  const { width: h, steps, first, along, across, last } = network()
  const n = x.length / SEEN
  let y = new Float32Array(n * h)
  const [fw, fb] = [first.w, first.b]
  for (let t = 0; t < n; t++) {
    for (let j = 0; j < h; j++) {
      let v = fb[j]
      for (let k = 0; k < 3; k++) {
        const u = t + k - 1
        if (u < 0 || u >= n) continue
        const [wi, xi] = [j * SEEN * 3 + k, u * SEEN]
        for (let i = 0; i < SEEN; i++) v += fw[wi + i * 3] * x[xi + i]
      }
      y[t * h + j] = v > 0 ? v : 0
    }
  }
  const z = new Float32Array(h)
  steps.forEach((step, l) => {
    const next = new Float32Array(n * h)
    const [aw, ab, cw, cb] = [along[l].w, along[l].b, across[l].w, across[l].b]
    for (let t = 0; t < n; t++) {
      for (let c = 0; c < h; c++) {
        let v = ab[c]
        for (let k = 0; k < 7; k++) {
          const u = t + (k - 3) * step
          if (u >= 0 && u < n) v += aw[c * 7 + k] * y[u * h + c]
        }
        z[c] = v
      }
      for (let j = 0; j < h; j++) {
        let v = cb[j]
        const o = j * h
        // (four at a time: that is twice as fast; the width is a multiple of four)
        for (let c = 0; c < h; c += 4) v += cw[o + c] * z[c] + cw[o + c + 1] * z[c + 1] + cw[o + c + 2] * z[c + 2] + cw[o + c + 3] * z[c + 3]
        next[t * h + j] = y[t * h + j] + (v > 0 ? v : 0)
      }
    }
    y = next
  })
  const out = new Float32Array(n * N)
  for (let t = 0; t < n; t++) {
    let most = -Infinity
    for (let j = 0; j < N; j++) {
      let v = last.b[j]
      for (let c = 0; c < h; c++) v += last.w[j * h + c] * y[t * h + c]
      out[t * N + j] = v
      if (v > most) most = v
    }
    let sum = 0
    for (let j = 0; j < N; j++) sum += Math.exp(out[t * N + j] - most)
    const less = most + Math.log(sum)
    for (let j = 0; j < N; j++) out[t * N + j] -= less
  }
  return out
}

/**
 * How well every sound fits at every hundredth of a second (frames × SOUNDS): more than 0 is better than what one would expect without listening.
 * `pause` is called now and then, so that the app can do something else in between.
 */
export async function hearSounds(pcm: Int16Array, pause: () => Promise<void> = async () => undefined): Promise<Float32Array> {
  const piece = 30 * 16000
  const n = Math.floor(pcm.length / HOP)
  const bands = new Float32Array(n * BANDS)
  for (let at = 0; at < n; at += piece / HOP) {
    // (a little more to both sides, as every moment is looked at with what is round it)
    const from = Math.max(0, at - 2)
    const got = bandsOf(pcm.subarray(from * HOP, Math.min(pcm.length, at * HOP + piece + 2 * HOP)))
    bands.set(got.subarray((at - from) * BANDS, Math.min((at - from + piece / HOP) * BANDS, (n - from) * BANDS)), at * BANDS)
    await pause()
  }
  const x = seen(bands)
  const side = reach(network().steps)
  const out = new Float32Array(n * N)
  for (let at = 0; at < n; at += 1500) {
    const [from, to] = [Math.max(0, at - side), Math.min(n, at + 1500 + side)]
    const got = run(x.subarray(from * SEEN, to * SEEN))
    out.set(got.subarray((at - from) * N, (Math.min(n, at + 1500) - from) * N), at * N)
    await pause()
  }
  for (let t = 0; t < n; t++) for (let j = 0; j < N; j++) out[t * N + j] -= 0.7 * WEIGHTS.usual[j]
  return out
}

/** From what hearSounds says: how likely it is that somebody speaks, at every hundredth of a second (0–1). */
export function speechChance(fits: Float32Array): Float32Array {
  return Float32Array.from({ length: fits.length / N }, (_, t) => 1 - Math.exp(fits[t * N] + 0.7 * WEIGHTS.usual[0]))
}
