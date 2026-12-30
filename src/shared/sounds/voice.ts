/**
 * When the person speaks, and when it is only what is behind them: silence, a fan, a TV. For taking the noise out of a recording without touching the voice.
 * All times here are in hundredths of a second.
 */

export type Part = [number, number]

/** A gap in the speaking that is shorter than this is part of it. */
const GAP = 25
/** Something shorter than this that stands alone is a click, not a word. */
const CLICK = 6
/** This much softer than the voice usually is (dB): that is somebody else, further away. */
const FARTHER = 14
/** When softer voices do more than this part of all the speaking, it can be a conversation and not a TV: then nobody is taken out unasked. */
const CONVERSATION = 0.5
/** The same within a stretch of speaking (a TV that runs right into the first word), but only when it goes on for longer than a last word that trails off. */
const LONG = 80
/** The sound is opened a little before each word and closed a little after it, so that no word loses its edge. */
const BEFORE = 6
const AFTER = 10

const parts = (on: ArrayLike<number | boolean>): Part[] => {
  const out: Part[] = []
  for (let i = 0; i < on.length; i++) {
    if (!on[i]) continue
    const from = i
    while (i < on.length && on[i]) i++
    out.push([from, i])
  }
  return out
}
const share = (v: number[], q: number): number => [...v].sort((a, b) => a - b)[Math.min(v.length - 1, Math.floor(v.length * q))] ?? 0

export interface Voice {
  /** Where the person speaks. */
  parts: Part[]
  /** How loud the voice usually is, and what is there when nobody speaks (dB). */
  usual: number
  floor: number
  /** Soft voices that were left out: a TV, somebody further away. */
  others: number
  /** There are soft voices, whether they were left out or not. */
  softer: boolean
}

/**
 * `chance`: how likely it is that somebody speaks, for every hundredth of a second; `db`: how loud it is. `others`: what about much softer voices, further
 * away? They are left out ('out'), stay in ('in'), or are left out only when there is little of them, as with a TV ('auto'). `words`: where words of the
 * transcript are said; those stay in any case.
 */
export function findVoice(chance: Float32Array, db: Float32Array, others: 'out' | 'in' | 'auto', words: Part[] = []): Voice {
  const n = Math.min(chance.length, db.length)
  const on = new Uint8Array(n)
  for (let i = 0; i < n; i++) {
    let sum = 0
    for (let k = -2; k <= 2; k++) sum += chance[Math.max(0, Math.min(n - 1, i + k))]
    on[i] = sum / 5 > 0.45 ? 1 : 0
  }
  const said = new Uint8Array(n)
  for (const [a, b] of words) said.fill(1, Math.max(0, Math.floor(a)), Math.min(n, Math.ceil(b)))
  for (let i = 0; i < n; i++) if (said[i]) on[i] = 1
  for (const [a, b] of parts(Array.from(on, (v) => !v))) if (b - a < GAP && a > 0 && b < n) on.fill(1, a, b)
  const spoken = (a: number, b: number): boolean => said.subarray(a, b).some(Boolean)
  for (const [a, b] of parts(on)) if (b - a < CLICK && !spoken(a, b)) on.fill(0, a, b)
  // how loud each stretch is, and how loud most of the speaking is
  const all = parts(on).map(([a, b]) => ({ a, b, level: share([...db.subarray(a, b)], 0.85) }))
  const total = all.reduce((s, x) => s + x.b - x.a, 0)
  let usual = 0
  let sum = 0
  for (const x of [...all].sort((p, q) => p.level - q.level)) {
    usual = x.level
    if ((sum += x.b - x.a) >= total * 0.6) break
  }
  const far: Part[] = []
  if (others !== 'in') {
    for (const x of all) if (x.level < usual - FARTHER && !spoken(x.a, x.b)) far.push([x.a, x.b])
    // (a TV can run right into the first word)
    const soft = new Uint8Array(n)
    for (let i = 0; i < n; i++) {
      if (!on[i] || said[i]) continue
      let most = -Infinity
      for (let k = Math.max(0, i - 16); k <= Math.min(n - 1, i + 16); k++) if (db[k] > most) most = db[k]
      if (most < usual - FARTHER + 3) soft[i] = 1
    }
    for (const [a, b] of parts(soft)) if (b - a >= LONG && !far.some(([x, y]) => a < y && x < b)) far.push([a, b])
  }
  const much = far.reduce((t, [a, b]) => t + b - a, 0)
  const out = others === 'out' || much <= total * CONVERSATION
  if (out) for (const [a, b] of far) on.fill(0, a, b)
  const quiet: number[] = []
  for (let i = 0; i < n; i += 3) if (!on[i]) quiet.push(db[i])
  const wide = new Uint8Array(n)
  for (const [a, b] of parts(on)) wide.fill(1, Math.max(0, a - BEFORE), Math.min(n, b + AFTER))
  return { parts: parts(wide), usual, floor: quiet.length > 20 ? share(quiet, 0.5) : share([...db], 0.1), others: out ? much : 0, softer: much > 0 }
}

/** The noise remover may make the voice itself softer by this much, and not more (dB). */
const MOST_LOST = 1

/**
 * How much of the noise is taken out from under the voice while the person speaks (0–1). With little noise the voice is better left alone; and `lost` is how
 * much softer (dB) the voice itself becomes when all of it is taken out: some voices are taken for noise in part.
 */
export function underVoice({ usual, floor }: Voice, lost: number, strong: boolean): number {
  const much = Math.max(0.15, Math.min(0.9, 1.2 - 0.03 * (usual - floor) + (strong ? 0.25 : 0)))
  const most = lost > MOST_LOST ? (1 - 10 ** (-MOST_LOST / 20)) / (1 - 10 ** (-lost / 20)) : 1
  return Math.round(Math.min(much, most) * 100) / 100
}

/** How much softer (dB) the voice became from `before` to `after` (how loud both are at every hundredth of a second), where the person speaks. */
export function lostOf(voice: Voice, before: Float32Array, after: Float32Array): number {
  const sum = (v: Float32Array): number => voice.parts.reduce((s, [a, b]) => s + v.subarray(a, Math.min(b, before.length, after.length)).reduce((x, y) => x + 10 ** (y / 10), 0), 0)
  const [was, is] = [sum(before), sum(after)]
  return was > 0 && is > 0 ? Math.max(0, 10 * Math.log10(was / is)) : 0
}

/** What is left of the sound when the person does not speak (dB). */
export const closedBy = (strong: boolean): number => (strong ? -45 : -32)

/** How loud the sound has to be at every moment, `rate` times a second: all of it where the person speaks, softly opening and closing. */
export function envelope(voice: Voice, frames: number, closed: number, rate: number): Float32Array {
  const step = rate / 100
  const n = Math.ceil(frames * step)
  const level = new Float32Array(n).fill(closed)
  for (const [a, b] of voice.parts) level.fill(0, Math.floor(a * step), Math.ceil(b * step))
  // (in dB, over a twentieth of a second: that is heard as nothing at all)
  const half = Math.max(1, Math.round(rate / 40))
  const sums = new Float64Array(n + 1)
  for (let i = 0; i < n; i++) sums[i + 1] = sums[i] + level[i]
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const [a, b] = [Math.max(0, i - half), Math.min(n, i + half + 1)]
    out[i] = 10 ** ((sums[b] - sums[a]) / (b - a) / 20)
  }
  return out
}

/**
 * FFmpeg's noise remover (RNNoise), as part of a filter; `:mix=…` can follow. It works in blocks of 480 samples, and with a last one that is not full it reads on past the end:
 * on Windows FFmpeg then crashes about once in ten times (seen on 30 December 2026). So every block is filled up before it gets there.
 */
export const noiseRemover = (layout: 'mono' | 'stereo'): string => `aresample=48000,aformat=sample_fmts=fltp:channel_layouts=${layout},asetnsamples=n=480:p=1,arnndn=m=noise.rnnn`
