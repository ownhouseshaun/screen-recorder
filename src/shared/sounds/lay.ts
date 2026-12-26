import type { Heard } from '../words.ts'
import { SOUNDS } from './hear.ts'
import type { Sayings } from './say.ts'

/**
 * Lays the words that were said over the sounds that are heard, near the moments the speech engine gives: of all ways to divide the time over the sounds of the
 * words (with or without a silence in between) the one that fits best. That is how a word's beginning and end are found to a hundredth of a second or two.
 */

const N = SOUNDS.length
/** A sound lasts at least this many hundredths of a second. */
const LEAST = 3
const NEVER = -1e9

interface State {
  sound: number
  /** The first and last moment it can be there. */
  lo: number
  hi: number
  before: number[]
  word: number
}

export interface Laid {
  a: number
  b: number
}

/** `fits`: how well every sound fits at every moment (hearSounds). Returns where each word begins and ends, in seconds; null where it can't be told. */
export function layWords(words: Heard[], isUm: (w: string) => boolean, sayings: Sayings, fits: Float32Array): Array<Laid | null> {
  const out: Array<Laid | null> = words.map(() => null)
  // in parts, divided where there is a pause between the moments: they have nothing to do with each other then, and it stays small
  let from = 0
  while (from < words.length) {
    let to = Math.min(words.length, from + 120)
    if (to < words.length) {
      let best = to
      let most = -1
      for (let i = from + 40; i <= to; i++) {
        const gap = words[i].first - words[i - 1].last
        if (gap > most) [best, most] = [i, gap]
      }
      to = best
    }
    part(words, from, to, isUm, sayings, fits, out)
    from = to
  }
  return out
}

function part(words: Heard[], from: number, to: number, isUm: (w: string) => boolean, sayings: Sayings, fits: Float32Array, out: Array<Laid | null>): void {
  const frames = fits.length / N
  const last = frames - 1
  const at = (s: number): number => Math.max(0, Math.min(last, Math.round(s * 100)))
  const states: State[] = []
  const add = (s: State): number => states.push(s) - 1
  const begin = from ? at(words[from - 1].last - 0.2) : 0
  let ends = [add({ sound: 0, lo: begin, hi: at(words[from].first + 0.05), before: [], word: -1 })]
  for (let i = from; i < to; i++) {
    const h = words[i]
    const um = isUm(h.w)
    const next = words[i + 1]?.first ?? Infinity
    // (the moment of an "um" is somewhere in it, and it can go on for a second or two)
    const lo = at(Math.max((i ? words[i - 1].last : 0) - 0.25, h.first - (um ? 2.2 : 1)))
    const hi = at(Math.min(next + 0.05, h.last + (um ? 2.2 : 0.6)))
    const done: number[] = []
    for (const way of sayings.of(h.w, um)) {
      let before = ends
      for (const sound of way) for (let k = 0; k < LEAST; k++) before = [add({ sound, lo, hi, before, word: i })]
      done.push(...before)
    }
    ends = [...done, add({ sound: 0, lo: at(h.last - 0.2), hi: i + 1 < to ? at(next + 0.05) : at(Math.min(next, h.last + 1.5)), before: done, word: -1 })]
  }
  // the best sum up to every moment, for each state in turn; and from where it came (-1: it was here already)
  const score: Float32Array[] = []
  const came: Int16Array[] = []
  states.forEach((s, n) => {
    const size = Math.max(0, s.hi - s.lo + 1)
    const v = new Float32Array(size).fill(NEVER)
    const c = new Int16Array(size).fill(-1)
    for (let k = 0; k < size; k++) {
      const t = s.lo + k
      let best = k ? v[k - 1] : NEVER
      let where = -1
      if (!n && !k) best = 0
      s.before.forEach((b, q) => {
        const p = t - 1 - states[b].lo
        const w = p >= 0 && p < score[b].length ? score[b][p] : NEVER
        if (w > best) [best, where] = [w, q]
      })
      if (best > NEVER / 2) {
        v[k] = best + fits[t * N + s.sound]
        c[k] = where
      }
    }
    score.push(v)
    came.push(c)
  })
  // back from the best end: everything ends when the silence after the last word does
  const end = states[ends[ends.length - 1]].hi
  let state = -1
  let t = end
  let most = NEVER / 2
  for (const e of ends) {
    const v = score[e][end - states[e].lo] ?? NEVER
    if (v > most) [most, state] = [v, e]
  }
  if (state < 0) return
  const found = new Map<number, [number, number]>()
  for (; t >= states[state].lo; t--) {
    const s = states[state]
    if (s.word >= 0) {
      const f = found.get(s.word)
      if (f) f[0] = t
      else found.set(s.word, [t, t + 1])
    }
    const c = came[state][t - s.lo]
    if (c >= 0) state = s.before[c]
  }
  for (const [i, [a, b]] of found) out[i] = { a: a / 100, b: b / 100 }
}
