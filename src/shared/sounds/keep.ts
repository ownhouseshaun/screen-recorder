import { closedBy, envelope, findVoice, type Part } from './voice.ts'
import { Fourier, likeness, LINES, MIDDLE, TONES, unit, WHOSE, type Seen, type Voices } from './voices.ts'

/**
 * Keeps the voice of the person a recording is about, and takes out the others (a TV, people further away) and the noise: also under the voice, and also where
 * they are as loud as the person. First it finds out whose voice it is, then what of the sound is theirs.
 */

/** A voice is listened to for this long at a time, and again after this long (hundredths of a second). */
const LISTEN = 160
const AGAIN = 40
/**
 * Two stretches at least this alike are the same person. (Of people it never heard, with others behind them: 0.72 in the middle for the same person, and 3 in 100
 * others above 0.55.) When somebody sounds very much the same all the time it can be stricter: this much less than that.
 */
export const SAME = { least: 0.52, most: 0.8, less: 0.15 }

export interface Person {
  /** Whose voice it is, and how loud each tone of it usually is (dB). */
  voice: Float32Array
  usual: Float32Array
  /** How much of the speaking is theirs (0–1, by time). */
  much: number
  /** How alike the voice that is heard is to theirs, and how loud it is (dB), from moment to moment (every fifth of a second, over a good second). */
  alike: Float32Array
  loud: Float32Array
  /** How alike and how loud it usually is when they speak. */
  usually: { alike: number; loud: number }
}

/** The voice from moment to moment: this often, over this long (hundredths of a second). */
const STEPS = 20
const OVER = 120

/**
 * The person who speaks the most, where loud counts for more than soft. `chance`: how likely it is that anybody speaks, at every hundredth of a second;
 * `words`: where words of the transcript are said (hundredths of a second), which counts for more too: a TV across the room is seldom understood.
 */
export async function findPerson(voices: Voices, { bands, tones, level }: Seen, chance: Float32Array, words: Array<[number, number]> = [], pause: () => Promise<void> = async () => undefined): Promise<Person | null> {
  const n = level.length
  const heard = await voices.listen(bands, level, pause)
  const said = new Uint8Array(n)
  for (const [a, b] of words) said.fill(1, Math.max(0, Math.floor(a)), Math.min(n, Math.ceil(b)))
  const all: Array<{ at: number; raw: Float32Array; v: Float32Array; weight: number; db: number; speech: number }> = []
  let most = -Infinity
  for (let at = 0; at === 0 || at + LISTEN <= n; at += AGAIN) {
    const to = Math.min(n, at + LISTEN)
    let [speech, known, e] = [0, 0, 0]
    for (let t = at; t < to; t++) {
      if (chance[t] > 0.5) {
        speech++
        e += 10 ** (level[t] / 10)
      }
      known += said[t]
    }
    if (speech < 40) continue
    const db = 10 * Math.log10(e / speech)
    most = Math.max(most, db)
    const raw = voices.whose(heard, at, to)
    all.push({ at, raw, v: voices.special(raw), weight: (speech / (to - at)) * (1 + (2 * known) / (to - at)), db, speech })
  }
  if (!all.length) return null
  // (6 dB softer counts half)
  for (const x of all) x.weight *= 10 ** ((x.db - most) / 20)
  const centre = (of: typeof all, what: 'raw' | 'v'): Float32Array => {
    const sum = new Float32Array(WHOSE)
    for (const x of of) for (let i = 0; i < WHOSE; i++) sum[i] += x[what][i] * x.weight
    return unit(sum)
  }
  // the stretch with the most (and the loudest) others like it; for a long recording a few hundred are tried
  let best = all[0]
  let score = -1
  const every = Math.max(1, Math.floor(all.length / 300))
  for (let i = 0; i < all.length; i += every) {
    let sum = 0
    for (let j = 0; j < all.length; j += every) sum += all[j].weight * Math.max(0, likeness(all[i].v, all[j].v) - SAME.least + 0.1)
    if (sum * all[i].weight ** 0.25 > score) [score, best] = [sum * all[i].weight ** 0.25, all[i]]
  }
  let middle = best.v
  let own = [best]
  let same = SAME.least
  for (let round = 0; round < 6; round++) {
    own = all.filter((x) => likeness(x.v, middle) >= same)
    if (!own.length) own = [best]
    middle = centre(own, 'v')
    const alike = own.map((x) => likeness(x.v, middle)).sort((a, b) => a - b)[Math.floor(own.length / 2)]
    same = Math.min(SAME.most, Math.max(SAME.least, alike - SAME.less))
  }
  // how loud their tones are, where they speak
  const loud = [...own.map((x) => x.db)].sort((a, b) => a - b)[Math.floor(own.length * 0.6)]
  const sum = new Float64Array(TONES)
  let count = 0
  const seen = new Uint8Array(n)
  for (const x of own) for (let t = x.at; t < Math.min(n, x.at + LISTEN); t++) {
    if (seen[t] || chance[t] < 0.5 || level[t] < loud - 15) continue
    seen[t] = 1
    count++
    for (let k = 0; k < TONES; k++) sum[k] += tones[t * TONES + k]
  }
  if (count < 30) return null
  const alike = new Float32Array(Math.max(1, Math.ceil(n / STEPS)))
  const louder = new Float32Array(alike.length)
  const theirs: number[][] = [[], []]
  for (let i = 0; i < alike.length; i++) {
    const from = Math.max(0, Math.min(n - OVER, i * STEPS - OVER / 2))
    const to = Math.min(n, from + OVER)
    alike[i] = likeness(voices.special(voices.whose(heard, from, to)), middle)
    louder[i] = level.slice(from, to).sort()[Math.floor((to - from) * 0.85)]
    if (own.some((x) => x.at <= from + OVER / 2 && x.at + LISTEN > from + OVER / 2)) {
      theirs[0].push(alike[i])
      theirs[1].push(louder[i])
    }
    if (i % 500 === 499) await pause()
  }
  const mid = (v: number[]): number => v.sort((a, b) => a - b)[Math.floor(v.length / 2)] ?? 0
  return { alike, loud: louder, usually: { alike: mid(theirs[0]), loud: mid(theirs[1]) }, voice: centre(own, 'raw'), usual: Float32Array.from(sum, (v) => v / count), much: own.reduce((s, x) => s + x.speech, 0) / all.reduce((s, x) => s + x.speech, 0) }
}

/** A voice at least this alike to what was written down is one of those (left-out speech of the same people: 0.7 to 0.9; a TV: 0.4 to 0.55). */
const WRITTEN = 0.6

/**
 * Which of the stretches `ask` (from, to in seconds) are said by somebody of whom something else is written down already (`words`: from, to in seconds), and not
 * by a TV. When next to nothing is written down there is nothing to compare with: then all of them.
 */
export async function saidByThem(voices: Voices, { bands, level }: Seen, chance: Float32Array, words: Array<[number, number]>, ask: Array<[number, number]>, pause: () => Promise<void> = async () => undefined): Promise<Array<[number, number]>> {
  const n = level.length
  const heard = await voices.listen(bands, level, pause)
  const written = new Uint8Array(n)
  for (const [a, b] of words) written.fill(1, Math.max(0, Math.floor(a * 100)), Math.max(0, Math.min(n, Math.ceil(b * 100))))
  const them: Float32Array[] = []
  // (of a long recording a few hundred moments are enough)
  for (let at = 0, step = Math.max(60, Math.floor(n / 600)); at + LISTEN <= n; at += step) {
    let count = 0
    for (let t = at; t < at + LISTEN; t++) if (written[t] && chance[t] > 0.5) count++
    if (count > 0.7 * LISTEN) them.push(voices.special(voices.whose(heard, at, at + LISTEN)))
  }
  if (them.length < 3) return ask
  return ask.filter(([a, b]) => {
    const alike: number[] = []
    const [from, to] = [Math.max(0, Math.floor(a * 100)), Math.min(n, Math.ceil(b * 100))]
    for (let t = from; t === from || t + OVER <= to; t += AGAIN) {
      const v = voices.special(voices.whose(heard, t, Math.min(to, t + LISTEN)))
      // (the third best: one or two can be a TV that was written down)
      alike.push(them.map((x) => likeness(x, v)).sort((x, y) => y - x)[2])
    }
    return alike.sort((x, y) => x - y)[Math.floor(alike.length / 2)] >= WRITTEN
  })
}

/** Others who speak this much of the time, and are no more than this much softer than the person (dB), can be the other half of a conversation: then nobody is taken out unasked. */
const TALK = 0.25
const NEAR = 6

/**
 * How much everything counts that says whether the person speaks (logarithms of the odds; weighed on 25 recordings with a TV in them, `tools/one-voice`):
 * `mine` what is heard at the very moment (less a part, `sure`, of how sure that usually is with them), `alike` how alike the voice is over a good second (against
 * how alike theirs usually is), `loud` every dB softer than they usually are, and `both` when the voice is theirs (`near`) and is about as loud (`soft`): a TV can
 * sound a little like them, or be as loud, but hardly ever both. `all`: the rest.
 */
export const LIKE = { mine: 1, sure: 0.35, alike: 2.4, loud: 0.07, both: 1.6, near: -0.17, soft: -12, all: 0.7 }

/** So much louder than nearly everything of the others (dB), and as alike as this or as surely theirs by what is heard at the moment (logarithm of the odds), says this much for the person. */
export const LOUDER = { than: 5, much: 3, near: -0.12, sure: 2.8 }

/** For `leave`: so alike (against how alike theirs usually is), so loud (dB, against how loud they usually are), and at most this much. */
export const LEAVE = { near: -0.15, soft: -9, most: 0.9 }

/**
 * How likely it is that the person speaks, from everything together (`mine`; `now` is what is heard at the very moment, `level` how loud it is in dB, `chance` how likely it is that anybody
 * speaks). And `leave`: how
 * much of every tone stays in any case, because the voice around it is theirs and it is as loud as they are, though the moment itself was not known as theirs.
 */
export function together(now: Float32Array, level: Float32Array, chance: Float32Array, { alike, loud, usually }: Pick<Person, 'alike' | 'loud' | 'usually'>): { mine: Float32Array; leave: Float32Array } {
  const clip = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v))
  const share = (v: number): number => 1 / (1 + Math.exp(-v))
  const odd = now.map((p) => clip(Math.log(Math.max(1e-4, p) / Math.max(1e-4, 1 - p)), -6, 6))
  // how sure it usually is where the voice is theirs without a doubt: the surer that is, the less a "perhaps" counts
  const certain: number[] = []
  alike.forEach((a, i) => {
    const t = i * STEPS
    if (a > usually.alike - 0.1 && loud[i] > usually.loud - 8 && t < odd.length) certain.push(odd[t])
  })
  const usual = clip(certain.sort((a, b) => a - b)[Math.floor(certain.length / 2)] ?? 0, 0, 6)
  const leave = new Float32Array(now.length)
  const loudest = new Float32Array(now.length)
  const known = new Float32Array(now.length)
  const odds = odd.map((o, t) => {
    const at = Math.min(alike.length - 1, t / STEPS)
    const i = Math.floor(at)
    const near = alike[i] + (alike[Math.min(alike.length - 1, i + 1)] - alike[i]) * (at - i) - usually.alike
    // (the loudest close by: a sound begins and ends softly)
    let top = -Infinity
    for (let u = Math.max(0, t - 6); u <= Math.min(level.length - 1, t + 6); u++) if (level[u] > top) top = level[u]
    top -= usually.loud
    loudest[t] = top
    known[t] = Math.max(share((near - LOUDER.near) / 0.04), share((o - LOUDER.sure) / 0.3))
    const both = share((near - LIKE.near) / 0.05) * share((top - LIKE.soft) / 2)
    leave[t] = share((near - LEAVE.near) / 0.03) * share((top - LEAVE.soft) / 1.5) * clip((0.9 - now[t]) / 0.3, 0, 1) * LEAVE.most
    return LIKE.mine * (o - LIKE.sure * usual) + LIKE.alike * clip(near, -0.6, 0.1) + LIKE.loud * clip(top, -25, 3) + LIKE.both * both + LIKE.all
  })
  // what is louder than the others usually are, and is not clearly another voice, is theirs
  const others = loudest.filter((_, t) => chance[t] > 0.6 && odds[t] < -1).sort()
  if (others.length > 200) {
    const most = others[Math.floor(others.length * 0.95)] + LOUDER.than
    loudest.forEach((v, t) => (odds[t] += LOUDER.much * known[t] * share((v - most) / 1.5)))
  }
  return { mine: odds.map(share), leave }
}

/** Less likely than this it is somebody else, also in the middle of what the person says. */
export const DOUBT = 0.03

/** Changing from "the person speaks" to "they don't" has to be worth this much, and no moment counts for more than this (logarithms of the odds). */
export const TURN = { cost: 70, most: 4, gap: 45, still: 0.3 }

/**
 * When the person speaks and when not: of all ways to divide the time over the two, the one that fits best when every change has its price. So half a second of a
 * TV that sounds a little like them does not open the sound, and a soft syllable in the middle of a sentence does not close it. `mine`: how likely it is that they
 * speak, `chance`: that anybody does (when nobody does, that says little about whose turn it is).
 */
export function turns(mine: Float32Array, chance?: Float32Array): Uint8Array {
  const n = mine.length
  const from = new Uint8Array(n * 2)
  let [no, yes] = [0, -TURN.cost]
  for (let t = 0; t < n; t++) {
    const p = Math.min(1 - 1e-4, Math.max(1e-4, mine[t]))
    const odds = (Math.max(-TURN.most, Math.min(TURN.most, Math.log(p / (1 - p)))) / 2) * (chance ? Math.max(TURN.still, chance[t]) : 1)
    from[t * 2] = yes - TURN.cost > no ? 1 : 0
    from[t * 2 + 1] = no - TURN.cost > yes ? 0 : 1
    ;[no, yes] = [Math.max(no, yes - TURN.cost) - odds, Math.max(yes, no - TURN.cost) + odds]
  }
  const on = new Uint8Array(n)
  let state = yes > no ? 1 : 0
  for (let t = n - 1; t >= 0; t--) {
    on[t] = state
    state = from[t * 2 + state]
  }
  // (nobody else gets a word in in so short a time: that is a sound of theirs that is hard to know)
  for (let t = 0, last = -1; t < n; t++) {
    if (!on[t]) continue
    if (last >= 0 && t - last > 1 && t - last <= TURN.gap) on.fill(1, last, t)
    last = t
  }
  return on
}

export interface Kept {
  /** Where the person speaks (hundredths of a second), a little wider than the words. */
  parts: Part[]
  /** How long others speak whose voice is taken out (hundredths of a second). */
  others: number
  /** The others are as loud as the person and talk a lot: it can be a conversation. */
  conversation: boolean
}

/**
 * Where the person speaks. `chance`: that anybody does; `mine`: that it is them (both 0–1, at every hundredth of a second). `words`: where words of the
 * transcript are said: those stay, unless it is clearly somebody else who says them.
 */
export function keepPerson(chance: Float32Array, mine: Float32Array, level: Float32Array, words: Part[] = []): Kept {
  const n = Math.min(chance.length, mine.length, level.length)
  const theirs = words.filter(([a, b]) => {
    const v = mine.subarray(Math.max(0, Math.floor(a)), Math.min(n, Math.ceil(b)))
    return v.length > 0 && v.reduce((x, y) => x + y, 0) / v.length > 0.12
  })
  const turn = turns(mine.subarray(0, n), chance.subarray(0, n))
  // (while it is their turn, whatever is said is theirs, unless it is quite clear that it isn't: some of their own sounds are hard to know)
  const { parts } = findVoice(mine.subarray(0, n).map((p, t) => (!turn[t] ? 0 : chance[t] > 0.5 && p > DOUBT ? Math.max(p, 0.6) : p)), level.subarray(0, n), 'in', theirs)
  const on = new Uint8Array(n)
  for (const [a, b] of parts) on.fill(1, a, b)
  const [own, other]: [number[], number[]] = [[], []]
  for (let t = 0; t < n; t++) {
    if (mine[t] > 0.6) own.push(level[t])
    else if (chance[t] > 0.6 && !on[t]) other.push(level[t])
  }
  const middle = (v: number[]): number => v.sort((a, b) => a - b)[Math.floor(v.length * 0.6)] ?? -Infinity
  return { parts, others: other.length, conversation: other.length > TALK * (own.length + other.length) && middle(other) > middle(own) - NEAR }
}

/** What is left of the tones that are not theirs while the person speaks (as a part of 1). */
const UNDER = { normal: 0.1, strong: 0.04 }
/** …and at a moment at which they certainly speak: no tone of theirs may be missing. */
export const SURE = { normal: 0.4, strong: 0.25 }

/**
 * How much of every tone stays at every hundredth of a second (frames × TONES). Where the person does not speak everything is closed; where they do, only what is
 * not theirs is turned down, and never so far that their voice itself loses more than `most` dB.
 */
export function gainsFor(tones: Float32Array, share: Float32Array, { mine, leave }: { mine: Float32Array; leave: Float32Array }, parts: Part[], strong: boolean, most = strong ? 1.5 : 1): Float32Array {
  const n = share.length / TONES
  const open = envelope({ parts, usual: 0, floor: 0, others: 0, softer: false }, n, closedBy(strong), 100)
  const much = howMuch(tones, share, Array.from(mine, (v) => v > 0.6), most)
  const [under, sure] = strong ? [UNDER.strong, SURE.strong] : [UNDER.normal, SURE.normal]
  const out = new Float32Array(share.length)
  for (let t = 0; t < n; t++) {
    const least = Math.max(leave[t], under + (sure - under) * Math.max(0, Math.min(1, (mine[t] - 0.4) / 0.4)))
    for (let k = 0; k < TONES; k++) out[t * TONES + k] = open[t] * Math.max(least, share[t * TONES + k] ** much)
  }
  return out
}

/** How many lines of 31 Hz a tone stands for. */
const WIDTH = MIDDLE.map((f, k) => (k < LINES ? 1 : ((MIDDLE[k + 1] ?? 2 * f - MIDDLE[k - 1]) - MIDDLE[k - 1]) / 62.5))

/** How much softer (dB) the sound of the voice becomes when every tone is turned down to its share, `much` times (as a power). `on`: where the person speaks. */
function lost(tones: Float32Array, share: Float32Array, on: ArrayLike<number | boolean>, much: number): number {
  let [was, is] = [0, 0]
  for (let t = 0; t < on.length; t++) {
    if (!on[t]) continue
    for (let k = 0; k < TONES; k++) {
      const e = WIDTH[k] * 10 ** (tones[t * TONES + k] / 10)
      was += e
      is += e * share[t * TONES + k] ** (2 * much)
    }
  }
  return was > 0 ? 10 * Math.log10(was / Math.max(is, 1e-9)) : 0
}

/** The network is careful: when something is hardly theirs it says "four fifths". So what it says counts more than once, up to this often. */
const MOST = 4

/** How often what the network says counts (0–4), so that the voice does not become more than `most` dB softer. */
export function howMuch(tones: Float32Array, share: Float32Array, on: ArrayLike<number | boolean>, most: number): number {
  if (lost(tones, share, on, MOST) <= most) return MOST
  let [lo, hi] = [0, MOST]
  for (let i = 0; i < 10; i++) {
    const mid = (lo + hi) / 2
    if (lost(tones, share, on, mid) <= most) lo = mid
    else hi = mid
  }
  return lo
}

const SIZE = 1024
const STEP = SIZE / 2
const WINDOW = Float64Array.from({ length: SIZE }, (_, i) => Math.sin((Math.PI * (i + 0.5)) / SIZE))

/** Turns the tones of a sound up and down from moment to moment. It is given the sound bit by bit (48 000 a second, the channels side by side) and gives it back the same way. */
export class ToneMixer {
  private readonly channels: 1 | 2
  private readonly gains: Float32Array
  private readonly fft = new Fourier(SIZE)
  private readonly re = new Float64Array(SIZE)
  private readonly im = new Float64Array(SIZE)
  private readonly gain = new Float64Array(STEP + 1)
  private readonly from: Array<{ b: number; part: number }>
  private readonly inside: Float32Array
  private readonly tail: Float64Array
  private filled = STEP
  private frame = 0
  /** How many moments have gone in, and come out. */
  private taken = 0
  private given = 0

  /** `gains`: how much of every tone stays (0–1) at every hundredth of a second, frames × TONES. */
  constructor(channels: 1 | 2, gains: Float32Array, rate = 48000) {
    this.channels = channels
    this.gains = gains
    this.inside = new Float32Array(SIZE * channels)
    this.tail = new Float64Array(STEP * 2)
    // (between the middles of two tones a bit of both)
    this.from = Array.from({ length: STEP + 1 }, (_, k) => {
      const f = (k * rate) / SIZE
      if (f >= MIDDLE[TONES - 1]) return { b: TONES - 2, part: 1 }
      let b = 0
      while (MIDDLE[b + 1] <= f) b++
      return { b, part: (f - MIDDLE[b]) / (MIDDLE[b + 1] - MIDDLE[b]) }
    })
  }

  push(x: Float32Array): Float32Array {
    this.taken += x.length / this.channels
    return this.work(x)
  }

  /** What is still inside: all together as much has come out as has gone in. */
  end(): Float32Array {
    const rest = this.taken - this.given
    return this.work(new Float32Array(2 * STEP * this.channels)).subarray(0, rest * this.channels)
  }

  private work(x: Float32Array): Float32Array {
    const out: Float32Array[] = []
    const c = this.channels
    for (let at = 0; at < x.length; ) {
      const take = Math.min((SIZE - this.filled) * c, x.length - at)
      this.inside.set(x.subarray(at, at + take), this.filled * c)
      this.filled += take / c
      at += take
      if (this.filled === SIZE) out.push(this.turn())
    }
    const all = join(out)
    this.given += all.length / c
    return all
  }

  private turn(): Float32Array {
    const { re, im, inside, channels: c, tail, gain } = this
    for (let i = 0; i < SIZE; i++) {
      re[i] = inside[i * c] * WINDOW[i]
      im[i] = c === 2 ? inside[i * c + 1] * WINDOW[i] : 0
    }
    this.fft.run(re, im)
    // (the middle of this piece, in hundredths of a second)
    const t = (this.frame * STEP * 100) / 48000
    const n = this.gains.length / TONES
    const a = Math.min(n - 1, Math.floor(t))
    const b = Math.min(n - 1, a + 1)
    const p = t - Math.floor(t)
    const at = (k: number): number => this.gains[a * TONES + k] * (1 - p) + this.gains[b * TONES + k] * p
    for (let k = 0; k <= STEP; k++) {
      const { b: q, part } = this.from[k]
      gain[k] = at(q) * (1 - part) + at(q + 1) * part
    }
    for (let k = 0; k < SIZE; k++) {
      const g = gain[k <= STEP ? k : SIZE - k] / SIZE
      // (backwards: the same transform, with the imaginary part turned round)
      re[k] *= g
      im[k] *= -g
    }
    this.fft.run(re, im)
    const out = new Float32Array(STEP * c)
    for (let i = 0; i < STEP; i++) {
      out[i * c] = tail[i * 2] + re[i] * WINDOW[i]
      if (c === 2) out[i * c + 1] = tail[i * 2 + 1] - im[i] * WINDOW[i]
      tail[i * 2] = re[i + STEP] * WINDOW[i + STEP]
      tail[i * 2 + 1] = -im[i + STEP] * WINDOW[i + STEP]
    }
    inside.copyWithin(0, STEP * c)
    this.filled = STEP
    this.frame++
    // (the first piece begins before the sound does)
    return this.frame === 1 ? new Float32Array(0) : out
  }
}

function join(parts: Float32Array[]): Float32Array {
  if (parts.length === 1) return parts[0]
  const out = new Float32Array(parts.reduce((s, p) => s + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}
