/**
 * Two small networks that tell one voice from another (tools/one-voice tells how they were made): one says whose voice it is, as 256 numbers that are alike for
 * the same person; the other one is told whose voice to keep, and says for every hundredth of a second whether that person speaks, and how much of every tone is
 * theirs. The rest is a TV, somebody else in the room, a fan. All on this computer.
 */

import { blend } from './blend.ts'
import { above, clip, mix, spread } from './net.ts'

const HOP = 160
const WIN = 400
const FFT = 512
export const BANDS = 40
/** The numbers that say whose voice it is. */
export const WHOSE = 256
const LOW = 80
const HIGH = 7800

const mel = (f: number): number => 2595 * Math.log10(1 + f / 700)
const hz = (m: number): number => 700 * (10 ** (m / 2595) - 1)
/** The edges of the bands (Hz): band b goes from b to b + 2, and is loudest at b + 1. */
export const EDGES = Array.from({ length: BANDS + 2 }, (_, i) => hz(mel(LOW) + ((mel(HIGH) - mel(LOW)) * i) / (BANDS + 1)))

const BANK = Array.from({ length: BANDS }, (_, b) => {
  const all = Array.from({ length: FFT / 2 + 1 }, (_, k) => {
    const f = (k * 16000) / FFT
    return Math.max(0, Math.min((f - EDGES[b]) / (EDGES[b + 1] - EDGES[b]), (EDGES[b + 2] - f) / (EDGES[b + 2] - EDGES[b + 1])))
  })
  if (!all.some((v) => v > 0)) all[Math.round((EDGES[b + 1] * FFT) / 16000)] = 1
  const from = all.findIndex((v) => v > 0)
  const share = all.slice(from, all.length - [...all].reverse().findIndex((v) => v > 0))
  const sum = share.reduce((x, y) => x + y, 0)
  return { from, share: Float64Array.from(share, (v) => v / sum) }
})
const HANN = Float64Array.from({ length: WIN }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / WIN))

/** A Fourier transform of `size` numbers (a power of two), in place. */
export class Fourier {
  readonly size: number
  private readonly cos: Float64Array
  private readonly sin: Float64Array
  private readonly back: Uint32Array

  constructor(size: number) {
    this.size = size
    this.cos = Float64Array.from({ length: size / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / size))
    this.sin = Float64Array.from({ length: size / 2 }, (_, i) => Math.sin((2 * Math.PI * i) / size))
    this.back = Uint32Array.from({ length: size }, (_, i) => {
      let r = 0
      for (let b = 1, k = size >> 1; k; b <<= 1, k >>= 1) if (i & b) r |= k
      return r
    })
  }

  run(re: Float64Array, im: Float64Array): void {
    const { size, cos, sin, back } = this
    for (let i = 0; i < size; i++) {
      const j = back[i]
      if (j > i) {
        const [a, b] = [re[i], im[i]]
        re[i] = re[j]
        im[i] = im[j]
        re[j] = a
        im[j] = b
      }
    }
    for (let part = 2; part <= size; part <<= 1) {
      const half = part >> 1
      const step = size / part
      for (let i = 0; i < size; i += part) {
        for (let k = 0; k < half; k++) {
          const c = cos[k * step]
          const s = sin[k * step]
          const a = i + k
          const b = a + half
          const x = re[b] * c + im[b] * s
          const y = im[b] * c - re[b] * s
          re[b] = re[a] - x
          im[b] = im[a] - y
          re[a] += x
          im[a] += y
        }
      }
    }
  }
}

/** What the second network sees: fine tones up to 2 kHz (a line every 31 Hz), and bands above that. */
export const LINES = 64
const ABOVE = 32
export const TONES = LINES + ABOVE
const UPPER = Array.from({ length: ABOVE + 2 }, (_, i) => hz(mel(1970) + ((mel(HIGH) - mel(1970)) * i) / (ABOVE + 1)))
const UPPER_BANK = Array.from({ length: ABOVE }, (_, b) => {
  const all = Array.from({ length: FFT / 2 + 1 }, (_, k) => {
    const f = (k * 16000) / FFT
    return Math.max(0, Math.min((f - UPPER[b]) / (UPPER[b + 1] - UPPER[b]), (UPPER[b + 2] - f) / (UPPER[b + 2] - UPPER[b + 1])))
  })
  const from = all.findIndex((v) => v > 0)
  const share = all.slice(from, all.length - [...all].reverse().findIndex((v) => v > 0))
  const sum = share.reduce((x, y) => x + y, 0)
  return { from, share: Float64Array.from(share, (v) => v / sum) }
})
/** The middle of every tone (Hz). */
export const MIDDLE = Array.from({ length: TONES }, (_, k) => (k < LINES ? (k * 16000) / FFT : UPPER[k - LINES + 1]))

export interface Seen {
  /** How loud each band is (dB), frames × BANDS, and each tone, frames × TONES, at every hundredth of a second; and all of it together. */
  bands: Float32Array
  tones: Float32Array
  level: Float32Array
}

/** Looks at a sound (16 000 samples a second) the way the two networks do. */
export async function look(pcm: Int16Array, pause: () => Promise<void> = async () => undefined): Promise<Seen> {
  const n = Math.floor(pcm.length / HOP)
  const bands = new Float32Array(n * BANDS)
  const tones = new Float32Array(n * TONES)
  const fft = new Fourier(FFT)
  const re = new Float64Array(FFT)
  const im = new Float64Array(FFT)
  const power = [new Float64Array(FFT / 2 + 1), new Float64Array(FFT / 2 + 1)]
  const sum = (p: Float64Array, { from, share }: { from: number; share: Float64Array }): number => {
    let e = 0
    for (let q = 0; q < share.length; q++) e += share[q] * p[from + q]
    return e
  }
  // (two moments at once: one as the real part, one as the imaginary part)
  for (let t = 0; t < n; t += 2) {
    if (t && t % 3000 === 0) await pause()
    for (let i = 0; i < FFT; i++) {
      re[i] = i < WIN ? (pcm[t * HOP - WIN / 2 + i] ?? 0) * HANN[i] : 0
      im[i] = i < WIN && t + 1 < n ? (pcm[(t + 1) * HOP - WIN / 2 + i] ?? 0) * HANN[i] : 0
    }
    fft.run(re, im)
    for (let k = 0; k <= FFT / 2; k++) {
      const j = (FFT - k) % FFT
      const [ar, ai, br, bi] = [(re[k] + re[j]) / 2, (im[k] - im[j]) / 2, (im[k] + im[j]) / 2, (re[j] - re[k]) / 2]
      power[0][k] = ar * ar + ai * ai
      power[1][k] = br * br + bi * bi
    }
    for (let u = 0; u < 2 && t + u < n; u++) {
      const p = power[u]
      for (let b = 0; b < BANDS; b++) bands[(t + u) * BANDS + b] = 10 * Math.log10(sum(p, BANK[b]) + 30)
      for (let k = 0; k < LINES; k++) tones[(t + u) * TONES + k] = 10 * Math.log10(p[k] + 30)
      for (let b = 0; b < ABOVE; b++) tones[(t + u) * TONES + LINES + b] = 10 * Math.log10(sum(p, UPPER_BANK[b]) + 30)
    }
  }
  return { bands, tones, level: levelOf(bands) }
}

/** How loud all bands together are (dB), for every hundredth of a second. */
export function levelOf(bands: Float32Array): Float32Array {
  return Float32Array.from({ length: bands.length / BANDS }, (_, t) => {
    let e = 0
    for (let b = 0; b < BANDS; b++) e += 10 ** (bands[t * BANDS + b] / 10)
    return 10 * Math.log10(e / BANDS + 1)
  })
}

// ---------- the networks ----------

type Numbers = Record<string, Float32Array>

interface Net {
  who: Numbers
  mine: Numbers
  whoSteps: number[]
  mineSteps: number[]
  /** How wide the first one is; and the second one, along the time and in each tone. */
  width: number
  wide: number
  deep: number
}

/** Reads the numbers of both networks (resources/voices.bin): first how long the list of what is in it is, then that list, then whole numbers, each part with a scale of its own. */
export function readNumbers(file: Uint8Array): Net {
  const bytes = file.slice()
  const size = new DataView(bytes.buffer).getUint32(0, true)
  const { parts, ...head } = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + size))) as Omit<Net, 'who' | 'mine'> & { parts: Array<{ net: 'who' | 'mine'; name: string; size: number; scale: number }> }
  const all = new Int16Array(bytes.buffer, 4 + size)
  const out: Net = { ...head, who: {}, mine: {} }
  let at = 0
  for (const p of parts) out[p.net][p.name] = Float32Array.from(all.subarray(at, (at += p.size)), (v) => v * p.scale)
  return out
}


/** Neighbouring tones (five) and moments (three), each channel for itself, and then all channels together; half as many tones come out. `x`: moments × tones × channels. */
function halve(x: Float32Array, tones: number, from: number, net: Numbers, name: string, to: number): Float32Array {
  const n = x.length / tones / from
  const half = tones / 2
  const [w, b] = [net[`${name}.d.weight`], net[`${name}.d.bias`]]
  const y = new Float32Array(n * half * from)
  for (let t = 0; t < n; t++) {
    for (let f = 0; f < half; f++) {
      const o = (t * half + f) * from
      for (let c = 0; c < from; c++) y[o + c] = b[c]
      for (let kf = 0; kf < 5; kf++) {
        const g = f * 2 + kf - 2
        if (g < 0 || g >= tones) continue
        for (let kt = 0; kt < 3; kt++) {
          const u = t + kt - 1
          if (u < 0 || u >= n) continue
          const i = (u * tones + g) * from
          const k = kf * 3 + kt
          for (let c = 0; c < from; c++) y[o + c] += w[c * 15 + k] * x[i + c]
        }
      }
    }
  }
  return above(blend(y, from, net[`${name}.p.weight`], net[`${name}.p.bias`], to))
}

/** Twice as many tones again (each is there twice), with what was there on the way in next to it. */
function beside(q: Float32Array, from: number, x: Float32Array, more: number, tones: number): Float32Array {
  const n = x.length / tones / more
  const all = from + more
  const out = new Float32Array(n * tones * all)
  for (let t = 0; t < n; t++) {
    for (let f = 0; f < tones; f++) {
      const o = (t * tones + f) * all
      const i = (t * (tones / 2) + (f >> 1)) * from
      const j = (t * tones + f) * more
      for (let c = 0; c < from; c++) out[o + c] = q[i + c]
      for (let c = 0; c < more; c++) out[o + from + c] = x[j + c]
    }
  }
  return out
}

const reach = (steps: number[]): number => steps.reduce((s, d) => s + 3 * d, 0) + 2
type Pause = () => Promise<void>

export class Voices {
  private readonly net: ReturnType<typeof readNumbers>

  constructor(file: Uint8Array) {
    this.net = readNumbers(file)
  }

  /** What the network that says whose voice it is makes of every fiftieth of a second. */
  async listen(bands: Float32Array, level: Float32Array, pause: Pause = async () => undefined): Promise<{ y: Float32Array; w: Float32Array }> {
    const { who, whoSteps, width: h } = this.net
    const n = level.length
    // against how loud it is round that moment (the loudest of 0.8 s to both sides)
    const soft = Float32Array.from({ length: n }, (_, t) => {
      let sum = 0
      for (let k = -4; k <= 4; k++) sum += level[t + k] ?? 0
      return sum / 9
    })
    const top = new Float32Array(n)
    for (let t = 0; t < n; t++) {
      if (t && t % 6000 === 0) await pause()
      let most = -Infinity
      for (let u = Math.max(0, t - 80); u <= Math.min(n - 1, t + 80); u++) if (soft[u] > most) most = soft[u]
      top[t] = most
    }
    const half = Math.ceil(n / 2)
    const [y, w] = [new Float32Array(half * h), new Float32Array(half)]
    const side = reach(whoSteps) * 2
    for (let at = 0; at < n; at += 2000) {
      const [from, to] = [Math.max(0, at - side), Math.min(n, at + 2000 + side)]
      const x = new Float32Array((to - from) * BANDS)
      for (let t = from; t < to; t++) for (let b = 0; b < BANDS; b++) x[(t - from) * BANDS + b] = clip((bands[t * BANDS + b] - top[t]) / 20, -3, 1)
      let z = spread(x, BANDS, who['i.weight'], who['i.bias'], h, 2, 2)
      for (let i = 0; i < z.length; i++) if (z[i] < 0) z[i] = 0
      whoSteps.forEach((step, l) => {
        const more = mix(z, h, step, [who[`d.${l}.weight`], who[`d.${l}.bias`]], [who[`p.${l}.weight`], who[`p.${l}.bias`]])
        for (let i = 0; i < z.length; i++) if (more[i] > 0) z[i] += more[i]
      })
      const [first, last] = [at / 2, Math.min(half, (at + 2000) / 2)]
      y.set(z.subarray((first - from / 2) * h, (last - from / 2) * h), first * h)
      for (let t = first; t < last; t++) {
        let v = who['w.bias'][0]
        for (let c = 0; c < h; c++) v += who['w.weight'][c] * y[t * h + c]
        w[t] = v
      }
      await pause()
    }
    return { y, w }
  }

  /** Whose voice it is from `a` to `b` (hundredths of a second), as numbers with length 1. */
  whose({ y, w }: { y: Float32Array; w: Float32Array }, a: number, b: number): Float32Array {
    const { who, width: h } = this.net
    const [from, to] = [Math.floor(a / 2), Math.min(w.length, Math.ceil(b / 2))]
    let most = -Infinity
    for (let t = from; t < to; t++) most = Math.max(most, w[t])
    let sum = 0
    const mean = new Float64Array(h)
    const square = new Float64Array(h)
    for (let t = from; t < to; t++) {
      const much = Math.exp(w[t] - most)
      sum += much
      for (let c = 0; c < h; c++) {
        const v = y[t * h + c]
        mean[c] += much * v
        square[c] += much * v * v
      }
    }
    const all = new Float64Array(2 * h)
    for (let c = 0; c < h; c++) {
      all[c] = mean[c] / sum
      all[h + c] = Math.sqrt(Math.max(1e-4, square[c] / sum - all[c] * all[c]))
    }
    const out = new Float32Array(WHOSE)
    for (let j = 0; j < WHOSE; j++) {
      let v = who['o.bias'][j]
      for (let c = 0; c < 2 * h; c++) v += who['o.weight'][j * 2 * h + c] * all[c]
      out[j] = v
    }
    return unit(out)
  }

  /** What is special about a voice: how it differs from what all voices have in common. That is what is compared. */
  special(v: Float32Array): Float32Array {
    const { mean } = this.net.who
    return unit(v.map((x, i) => x - mean[i]))
  }

  /**
   * How likely it is that this person speaks (0–1) at every hundredth of a second, and how much of each tone is theirs (0–1, frames × TONES).
   * `voice`: whose voice (whose()); `usual`: how loud each of their tones usually is (dB).
   */
  async mine(tones: Float32Array, voice: Float32Array, usual: Float32Array, pause: Pause = async () => undefined): Promise<{ chance: Float32Array; share: Float32Array }> {
    const { mine: net, mineSteps: steps, wide: h, deep: C } = this.net
    const n = tones.length / TONES
    const D = 2 * C
    const loud = usual.reduce((a, b) => a + b, 0) / TONES
    const told = above(blend(voice, WHOSE, net['v.weight'], net['v.bias'], 48))
    const film = steps.map((_, l) => blend(told, 48, net[`f.${l}.weight`], net[`f.${l}.bias`], 2 * h))
    const chance = new Float32Array(n)
    const share = new Float32Array(n * TONES)
    const side = 4 + steps.reduce((s, d) => s + 2 * d, 0)
    const PIECE = 500
    for (let at = 0; at < n; at += PIECE) {
      const [from, to] = [Math.max(0, at - side), Math.min(n, at + PIECE + side)]
      const m = to - from
      // each tone against how loud it usually is with them, and against how loud they are; and how loud all of it is
      const x = new Float32Array(m * TONES * 3)
      for (let t = 0; t < m; t++) {
        const o = (from + t) * TONES
        let e = 0
        for (let k = 0; k < TONES; k++) e += 10 ** (tones[o + k] / 10) - 30
        const all = clip((10 * Math.log10(e / TONES + 30) - loud) / 20, -3, 1.5)
        for (let k = 0; k < TONES; k++) {
          const i = (t * TONES + k) * 3
          x[i] = clip((tones[o + k] - usual[k]) / 20, -3, 1.5)
          x[i + 1] = clip((tones[o + k] - loud) / 20, -3, 1.5)
          x[i + 2] = all
        }
      }
      const a = this.first(x, m, C)
      const b = halve(a, 96, C, net, 'b', D)
      const c = halve(b, 48, D, net, 'c', D)
      const e = halve(c, 24, D, net, 'e', D)
      // (in the numbers the channels come first and then the tones)
      const flat = new Float32Array(e.length)
      for (let t = 0; t < m; t++) for (let f = 0; f < 12; f++) for (let k = 0; k < D; k++) flat[t * 12 * D + k * 12 + f] = e[(t * 12 + f) * D + k]
      const y = above(blend(flat, 12 * D, net['i.weight'], net['i.bias'], h))
      steps.forEach((step, l) => {
        const more = mix(y, h, step, [net[`d.${l}.weight`], net[`d.${l}.bias`]], [net[`p.${l}.weight`], net[`p.${l}.bias`]], 5)
        const g = film[l]
        for (let i = 0, k = 0; i < y.length; i++, k = k + 1 === h ? 0 : k + 1) {
          const v = more[i] * (1 + g[k]) + g[h + k]
          if (v > 0) y[i] += v
        }
      })
      const speaks = blend(y, h, net['t.weight'], net['t.bias'], 1)
      const back = above(blend(y, h, net['o.weight'], net['o.bias'], 12 * D))
      let q = new Float32Array(back.length)
      for (let t = 0; t < m; t++) for (let f = 0; f < 12; f++) for (let k = 0; k < D; k++) q[(t * 12 + f) * D + k] = back[t * 12 * D + k * 12 + f]
      q = above(blend(beside(q, D, c, D, 24), 2 * D, net['x.weight'], net['x.bias'], D))
      q = above(blend(beside(q, D, b, D, 48), 2 * D, net['y.weight'], net['y.bias'], C))
      q = beside(q, C, a, C, 96)
      const [zw, zb] = [net['z.weight'], net['z.bias'][0]]
      for (let t = at - from; t < Math.min(m, at + PIECE - from); t++) {
        chance[from + t] = 1 / (1 + Math.exp(-speaks[t]))
        for (let f = 0; f < TONES; f++) {
          let v = zb
          for (let k = 0; k < 5; k++) {
            const g = f + k - 2
            if (g < 0 || g >= TONES) continue
            const i = (t * TONES + g) * 2 * C
            for (let r = 0; r < 2 * C; r++) v += zw[r * 5 + k] * q[i + r]
          }
          share[(from + t) * TONES + f] = 1 / (1 + Math.exp(-v))
        }
      }
      await pause()
    }
    return { chance, share }
  }

  /** The first look: three tones and three moments at a time. */
  private first(x: Float32Array, m: number, C: number): Float32Array {
    const { 'a.weight': w, 'a.bias': b } = this.net.mine
    const out = new Float32Array(m * TONES * C)
    for (let t = 0; t < m; t++) {
      for (let f = 0; f < TONES; f++) {
        const o = (t * TONES + f) * C
        for (let j = 0; j < C; j++) out[o + j] = b[j]
        for (let kf = 0; kf < 3; kf++) {
          const g = f + kf - 1
          if (g < 0 || g >= TONES) continue
          for (let kt = 0; kt < 3; kt++) {
            const u = t + kt - 1
            if (u < 0 || u >= m) continue
            const i = (u * TONES + g) * 3
            const k = kf * 3 + kt
            const [x0, x1, x2] = [x[i], x[i + 1], x[i + 2]]
            for (let j = 0; j < C; j++) out[o + j] += w[j * 27 + k] * x0 + w[j * 27 + 9 + k] * x1 + w[j * 27 + 18 + k] * x2
          }
        }
      }
    }
    return above(out)
  }
}

/** The same direction, with length 1. */
export function unit(v: Float32Array): Float32Array {
  let sum = 0
  for (const x of v) sum += x * x
  const by = 1 / Math.sqrt(sum + 1e-12)
  return v.map((x) => x * by)
}

/** How alike two voices are (what is special about them): 1 = the same, 0 = nothing in common. */
export function likeness(a: Float32Array, b: Float32Array): number {
  let sum = 0
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i]
  return sum
}
