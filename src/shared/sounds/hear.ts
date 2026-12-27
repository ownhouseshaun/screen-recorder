import { blend } from './blend.ts'
import { above, clip, mix, spread } from './net.ts'
import { UM_WEIGHTS } from './um-weights.ts'
import { WEIGHTS } from './weights.ts'

/**
 * Which speech sound is heard at every hundredth of a second: a small network (tools/word-borders tells how it was made), fast enough to go over an hour of
 * speech in a quarter of a minute. It was taught with fans, hiss, typing and other people talking in the background, which it leaves out.
 */

/** The sounds it knows. The first is that nobody speaks (or not the one the recording is about), the last is an "um" or "uh": a sound of its own. */
export const SOUNDS = 'SIL AA AE AH AO AW AY B CH D DH EH ER EY F G HH IH IY JH K L M N NG OW OY P R S SH T TH UH UW V W Y Z ZH UM'.split(' ')
const N = SOUNDS.length
const UM = N - 1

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

/** For every second and band: what is there when nobody speaks, and how loud the speaking is (over the nine seconds round it). `lone`: also when there is only a word here and there. */
function levels(bands: Float32Array, lone: boolean): { floor: Float32Array; top: Float32Array } {
  const n = bands.length / BANDS
  const blocks = Math.ceil(n / 100)
  const [floor, top] = [new Float32Array(blocks * BANDS), new Float32Array(blocks * BANDS)]
  for (let s = 0; s < blocks; s++) {
    const [lo, hi] = [Math.max(0, s * 100 - 400), Math.min(n, s * 100 + 500)]
    const v = new Float32Array(Math.ceil((hi - lo) / 3))
    const at = (part: number): number => v[Math.min(v.length - 1, Math.floor(v.length * part))]
    for (let b = 0; b < BANDS; b++) {
      for (let i = 0; i < v.length; i++) v[i] = bands[(lo + i * 3) * BANDS + b]
      v.sort()
      floor[s * BANDS + b] = at(0.08)
      top[s * BANDS + b] = lone ? Math.max(at(0.95), at(0.99) - 8) : at(0.95)
    }
  }
  return { floor, top }
}

function seen(bands: Float32Array, lone: boolean): Float32Array {
  const n = bands.length / BANDS
  const { floor, top } = levels(bands, lone)
  const out = new Float32Array(n * SEEN)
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

interface Net {
  width: number
  steps: number[]
  sounds: number
  first: Layer
  along: Layer[]
  across: Layer[]
  last: Layer
}

const made = new Map<typeof WEIGHTS, Net>()

/** The numbers of a network, as they were written down by tools/word-borders/export.py: whole numbers, each part with a scale of its own. */
function network(from: typeof WEIGHTS): Net {
  const was = made.get(from)
  if (was) return was
  const bin = Uint8Array.from(atob(from.data), (c) => c.charCodeAt(0))
  const all = new Int16Array(bin.buffer)
  let at = 0
  let part = 0
  const take = (n: number): Float32Array => {
    const scale = from.scales[part++]
    return Float32Array.from(all.subarray(at, (at += n)), (v) => v * scale)
  }
  const { width: h, steps } = from
  const sounds = from.usual.length
  const layer = (w: number, b: number): Layer => ({ w: take(w), b: take(b) })
  const first = layer(h * SEEN * 3, h)
  const along = steps.map(() => layer(h * 7, h))
  const across = steps.map(() => layer(h * h, h))
  const net: Net = { width: h, steps, sounds, first, along, across, last: layer(sounds * h, sounds) }
  made.set(from, net)
  return net
}

/** How far to both sides of a moment the network looks. */
const reach = (steps: number[]): number => 1 + steps.reduce((s, d) => s + 3 * d, 0)

/** `x`: frames × SEEN. Returns frames × sounds: how likely each sound is there (logarithms). */
function run(x: Float32Array, { width: h, steps, sounds: N, first, along, across, last }: Net): Float32Array {
  const y = above(spread(x, SEEN, first.w, first.b, h, 1))
  steps.forEach((step, l) => {
    const more = mix(y, h, step, [along[l].w, along[l].b], [across[l].w, across[l].b])
    for (let i = 0; i < y.length; i++) if (more[i] > 0) y[i] += more[i]
  })
  const out = blend(y, h, last.w, last.b, N)
  for (let t = 0; t < out.length; t += N) {
    let most = -Infinity
    for (let j = 0; j < N; j++) if (out[t + j] > most) most = out[t + j]
    let sum = 0
    for (let j = 0; j < N; j++) sum += Math.exp(out[t + j] - most)
    const less = most + Math.log(sum)
    for (let j = 0; j < N; j++) out[t + j] -= less
  }
  return out
}

/**
 * How well every sound fits at every hundredth of a second (frames × SOUNDS): more than 0 is better than what one would expect without listening. Two networks
 * listen: one is good at telling the sounds of the words apart, the other one at "ums", which it was taught as a sound of its own.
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
  const out = new Float32Array(n * N)
  const listen = async (net: Net, x: Float32Array, keep: (t: number, got: Float32Array, o: number) => void): Promise<void> => {
    const side = reach(net.steps)
    for (let at = 0; at < n; at += 1500) {
      const [from, to] = [Math.max(0, at - side), Math.min(n, at + 1500 + side)]
      const got = run(x.subarray(from * SEEN, to * SEEN), net)
      for (let t = at; t < Math.min(n, at + 1500); t++) keep(t, got, (t - from) * net.sounds)
      await pause()
    }
  }
  await listen(network(WEIGHTS), seen(bands, false), (t, got, o) => {
    for (let j = 0; j < UM; j++) out[t * N + j] = got[o + j] - 0.7 * WEIGHTS.usual[j]
  })
  await listen(network(UM_WEIGHTS), seen(bands, true), (t, got, o) => {
    // (the odds of an "um"; an even chance is as good as a sound that fits tolerably)
    const p = Math.min(0.999, Math.max(1e-4, Math.exp(got[o + UM])))
    out[t * N + UM] = 1 + 0.8 * Math.log(p / (1 - p))
  })
  return out
}

/** From what hearSounds says: how likely it is that somebody speaks, at every hundredth of a second (0–1). */
export function speechChance(fits: Float32Array): Float32Array {
  return Float32Array.from({ length: fits.length / N }, (_, t) => 1 - Math.exp(fits[t * N] + 0.7 * WEIGHTS.usual[0]))
}
