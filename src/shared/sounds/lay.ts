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

/** What a sound can also be heard as, and how much that counts: people from elsewhere say it that way ("aftuh dat" for "after that"), or it is just alike. */
const ALIKE: Record<string, Record<string, number>> = {
  ER: { AH: 0.4 }, AE: { EH: 0.35 }, EH: { AE: 0.2, IH: 0.15 }, DH: { D: 0.4 }, TH: { T: 0.2, F: 0.2 }, IH: { AH: 0.2, IY: 0.15 }, IY: { IH: 0.2 }, AA: { AO: 0.35 }, AO: { AA: 0.3, OW: 0.15 },
  AH: { IH: 0.15, AA: 0.1, ER: 0.1 }, T: { D: 0.2, CH: 0.15 }, D: { T: 0.2, JH: 0.1 }, Z: { S: 0.4 }, S: { Z: 0.1 }, V: { F: 0.2 }, NG: { N: 0.3 }, L: { OW: 0.1, W: 0.1 }, UW: { UH: 0.2, IY: 0.1 }, UH: { UW: 0.2, AH: 0.2 }, W: { V: 0.1 }, OW: { AO: 0.15 }, EY: { AY: 0.1, EH: 0.1 }
}
const others = SOUNDS.map((s) => Object.entries(ALIKE[s] ?? {}).map(([x, much]): [number, number] => [SOUNDS.indexOf(x), much]))

/** The engine's marks are a guide: how far a word's end may be from its mark, to both sides (seconds), and its beginning. More than that has to be earned by the sounds. */
const END = { at: 0.05, before: 0.08, after: 0.16 }
const START = { base: 0.08, letter: 0.024, before: 0.12, after: 0.07 }
/** How much the marks count, and how much at most. */
const TRUST = 2
const MOST = 8
const pull = (off: number, before: number, after: number): number => -TRUST * Math.min(MOST, 0.5 * (off / (off < 0 ? before : after)) ** 2)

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
  /** Where to divide: at the longest pause between the moments, in [lo, hi). */
  const divide = (lo: number, hi: number): number => {
    let best = lo
    let most = -Infinity
    for (let i = lo; i < hi; i++) {
      const gap = words[i].first - words[i - 1].last
      if (gap > most) [best, most] = [i, gap]
    }
    return best
  }
  // When the words don't fit in (the engine wrote down more than was said, or all of it at one moment), it goes in halves: so only those are left out.
  const lay = (from: number, to: number): void => {
    if (part(words, from, to, isUm, sayings, fits, out) || to - from < 2) return
    const n = to - from
    const mid = divide(from + Math.max(1, Math.floor(n * 0.3)), Math.max(from + 2, to - Math.floor(n * 0.3)))
    lay(from, mid)
    lay(mid, to)
  }
  // in parts, as they have nothing to do with each other, and it stays small
  for (let from = 0; from < words.length; ) {
    const to = words.length - from <= 120 ? words.length : divide(from + 40, from + 121)
    lay(from, to)
    from = to
  }
  return out
}

/** Where a word can begin at the earliest: shortly before the word before it ends. Now and then the engine gives several words in a row the same moment, that of the last one: then all of them are somewhere since the word before those. */
function earliest(words: Heard[], i: number, um: boolean): number {
  let k = i
  while (k > 0 && words[k].first - words[k - 1].last < 0.045) k--
  return Math.max((k ? words[k - 1].last : 0) - 0.25, words[i].first - (um ? 2.2 : k < i ? 2.5 : 1))
}

function part(words: Heard[], from: number, to: number, isUm: (w: string) => boolean, sayings: Sayings, fits: Float32Array, out: Array<Laid | null>): boolean {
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
    const lo = at(earliest(words, i, um))
    const hi = at(Math.min(next + 0.05, h.last + (um ? 2.2 : 0.6)))
    const done: number[] = []
    for (const way of sayings.of(h.w, um)) {
      let before = ends
      for (const sound of way) for (let k = 0; k < LEAST; k++) before = [add({ sound, lo, hi, before, word: i })]
      done.push(...before)
    }
    ends = [...done, add({ sound: 0, lo: at(h.last - 0.2), hi: i + 1 < to ? at(next + 0.05) : at(Math.min(next, h.last + 1.5)), before: done, word: -1 })]
  }
  // how well a sound fits, also when it is said in one of the other ways
  const fit = (t: number, sound: number): number => {
    const own = fits[t * N + sound]
    const more = others[sound]
    if (!more.length) return own
    let sum = Math.exp(own)
    for (const [x, much] of more) sum += much * Math.exp(fits[t * N + x])
    return Math.log(sum)
  }
  /** Going from one state to the next at `t`: where a word begins or ends, the marks have a say. */
  const mark = (a: number, b: number, t: number): number => {
    if (a === b) return 0
    let v = 0
    if (a >= 0) {
      const off = t / 100 - words[a].last
      // (the mark of an "um" is somewhere in it: it can't have ended long before that)
      if (!isUm(words[a].w)) v += pull(off - END.at, END.before, END.after)
      else if (off < -0.2) v += pull(off + 0.2, 0.07, 1)
    }
    if (b >= 0) {
      const off = t / 100 - words[b].first
      if (!isUm(words[b].w)) v += pull(off + START.base + START.letter * Math.min(8, words[b].lead), START.before, START.after)
      else if (off > -0.1) v += pull(off + 0.1, 1, 0.05)
    }
    return v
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
        const w = p >= 0 && p < score[b].length ? score[b][p] + (states[b].word === s.word ? 0 : mark(states[b].word, s.word, t)) : NEVER
        if (w > best) [best, where] = [w, q]
      })
      if (best > NEVER / 2) {
        v[k] = best + fit(t, s.sound)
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
  if (state < 0) return false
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
  return true
}
