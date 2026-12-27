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
  /** Which word it is part of; -1: silence; below that: an "um" that was left out (-3 - the word before it); from -1e6 down: something else that is said. */
  word: number
  /** What it costs to come here. */
  price?: number
}

export interface Laid {
  a: number
  b: number
}

/** An "um" the engine left out of what it wrote: after which word it is said (-1: before the first). */
export interface Missed extends Laid {
  after: number
}

/**
 * "Ums". The engine leaves many of them out, and then the words next to one are stretched over it; and now and then it writes one down that nobody said. As the
 * network knows an "um" by its sound, there can be one between any two words, when that is worth more than `price`; and one that was written down can be left
 * out for `skip`. One is at least `least` hundredths of a second long. `around`: how far from the engine's marks it can reach (seconds): near an "um" those are often wrong.
 */
export const UMS = { price: 25, skip: 12, least: 9, around: 0.3, more: -0.7, hums: 0.15 }
const UM = SOUNDS.indexOf('UM')
/** How an "um" is said, in the sounds of words: that is how its edges are found best. */
const UM_WAYS = ['AH', 'AH M', 'ER', 'M', 'AA M', 'AA', 'EH'].map((x) => x.split(' ').map((s) => SOUNDS.indexOf(s)))
/** One that the engine wrote down: that, or any of the sounds it is made of (an accent can make them different ones). */
const WRITTEN = -2
const HUMS = 'AH M ER AA EH AE AO UH N'.split(' ').map((s) => SOUNDS.indexOf(s))
/** Words the engine did not write down either: whichever sounds fit best, for a price, and with every hundredth of a second worth this much less. They are left alone: without a place of their own an "um" would be stretched over them, and cut. */
export const UNKNOWN = { price: 30, each: 2 }
const ANY = -1

/** What layWords finds besides the words themselves. */
export interface Found {
  /** "Ums" that are heard between the words but were not written down. */
  missed: Missed[]
  /** The numbers of the "ums" that were written down but can't be heard. */
  unsaid: Set<number>
  /** Other things that are said and were not written down. */
  unknown: Missed[]
}

/**
 * `fits`: how well every sound fits at every moment (hearSounds). Returns where each word begins and ends, in seconds; null where it can't be told.
 * With `found` it is taken into account that something can be said that was not written down, and the other way round; that is added to it. Without it, everything
 * that was written down gets a place, and nothing else: that is a little more exact.
 */
export function layWords(words: Heard[], isUm: (w: string) => boolean, sayings: Sayings, fits: Float32Array, found?: Found): Array<Laid | null> {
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
    if (part(words, from, to, isUm, sayings, fits, out, found) || to - from < 2) return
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
  // an "um" that has no place was not heard, so there is nothing to cut
  if (found) words.forEach((h, i) => isUm(h.w) && !out[i] && found.unsaid.add(i))
  return out
}

/** Where a word can begin at the earliest: shortly before the word before it ends. Now and then the engine gives several words in a row the same moment, that of the last one: then all of them are somewhere since the word before those. */
function earliest(words: Heard[], i: number, um: boolean): number {
  let k = i
  while (k > 0 && words[k].first - words[k - 1].last < 0.045) k--
  return Math.max((k ? words[k - 1].last : 0) - 0.25, words[i].first - (um ? 2.2 : k < i ? 2.5 : 1))
}

function part(words: Heard[], from: number, to: number, isUm: (w: string) => boolean, sayings: Sayings, fits: Float32Array, out: Array<Laid | null>, more?: Found): boolean {
  const frames = fits.length / N
  const last = frames - 1
  const at = (s: number): number => Math.max(0, Math.min(last, Math.round(s * 100)))
  const states: State[] = []
  const add = (s: State): number => states.push(s) - 1
  const begin = from ? at(words[from - 1].last - 0.2) : 0
  let ends = [add({ sound: 0, lo: begin, hi: at(words[from].first + 0.05), before: [], word: -1 })]
  /** An "um" that begins after `before`. */
  const um = (word: number, lo: number, hi: number, before: number[], price: number, sound = UM): number => {
    let one = before
    for (let k = 0; k < UMS.least; k++, price = 0) one = [add({ sound, lo, hi, before: one, word, price })]
    return one[0]
  }
  /** Between word `i` and the next one there can be one or two that were not written down. */
  const between = (i: number, lo: number, hi: number): void => {
    if (hi - lo < UMS.least) return
    for (let k = 0; k < 2; k++) {
      const one = um(-3 - i, lo, hi, ends, UMS.price)
      let other = ends
      for (let q = 0, price = UNKNOWN.price; q < 4; q++, price = 0) other = [add({ sound: ANY, lo, hi, before: other, word: -1e6 - (i + 1) * 2 - k, price })]
      ends = [...ends, one, ...other, add({ sound: 0, lo, hi, before: [one, ...other], word: -1 })]
    }
  }
  const around = more ? UMS.around : 0.05
  if (more && !from) between(-1, begin, at(words[from].first + around))
  for (let i = from; i < to; i++) {
    const h = words[i]
    const isOne = isUm(h.w)
    const next = words[i + 1]?.first ?? Infinity
    const until = i + 1 < to ? at(next + around) : at(Math.min(next, h.last + 1.5))
    // (the moment of an "um" is somewhere in it, and it can go on for a second or two)
    const lo = at(earliest(words, i, isOne))
    if (isOne && more) {
      const one = um(i, lo, at(Math.min(next + UMS.around, h.last + 2.2)), ends, 0, WRITTEN)
      // (or it was not said at all)
      const none = add({ sound: 0, lo, hi: until, before: ends, word: -1, price: UMS.skip })
      ends = [one, none, add({ sound: 0, lo: at(h.last - 0.6), hi: until, before: [one], word: -1 })]
      between(i, at(h.last - UMS.around), until)
      continue
    }
    const hi = at(Math.min(next + 0.05, h.last + (isOne ? 2.2 : 0.6)))
    const done: number[] = []
    for (const way of isOne ? UM_WAYS : sayings.of(h.w)) {
      let before = ends
      for (const sound of way) for (let k = 0; k < LEAST; k++) before = [add({ sound, lo, hi, before, word: i })]
      done.push(...before)
    }
    ends = [...done, add({ sound: 0, lo: at(h.last - 0.2), hi: until, before: done, word: -1 })]
    if (more) between(i, at(h.last - around), until)
  }
  // how well a sound fits, also when it is said in one of the other ways
  const fit = (t: number, sound: number): number => {
    if (sound === ANY) {
      let best = NEVER
      for (let j = 1; j < N; j++) if (j !== UM && fits[t * N + j] > best) best = fits[t * N + j]
      return best - UNKNOWN.each
    }
    if (sound === WRITTEN) {
      let sum = Math.exp(fits[t * N + UM])
      for (const j of HUMS) sum += UMS.hums * Math.exp(fits[t * N + j])
      return Math.log(sum)
    }
    const own = fits[t * N + sound] + (sound === UM ? UMS.more : 0)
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
        const w = p >= 0 && p < score[b].length ? score[b][p] - (s.price ?? 0) + (states[b].word === s.word ? 0 : mark(states[b].word, s.word, t)) : NEVER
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
    if (s.word >= 0 || s.word < -1) {
      const f = found.get(s.word)
      if (f) f[0] = t
      else found.set(s.word, [t, t + 1])
    }
    const c = came[state][t - s.lo]
    if (c >= 0) state = s.before[c]
  }
  for (const [i, [a, b]] of found) {
    if (i >= 0) out[i] = { a: a / 100, b: b / 100 }
    else if (i > -1e6) more?.missed.push({ after: -3 - i, a: a / 100, b: b / 100 })
    else more?.unknown.push({ after: Math.floor((-1e6 - i) / 2) - 1, a: a / 100, b: b / 100 })
  }
  return true
}
