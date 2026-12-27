import type { Heard } from '../words.ts'
import { layWords, type Found, type Laid, type Missed } from './lay.ts'
import type { Sayings } from './say.ts'

/**
 * Before an "um" that was not written down is believed: it is at least this long and at most this long (seconds), no more than this much softer (dB) than the
 * words next to it (it isn't somebody on a TV), and so much of it is a voice and not breath. Otherwise it is something unknown, and stays.
 */
export const BELIEVE = { least: 0.12, most: 2.2, softer: 12, voiced: 0.5 }

/** So much more of an "um" (seconds) is worth taking its place from the second time. */
export const LONGER = 0.1

/** How much of a stretch is voice: sound that repeats itself 70 to 400 times a second. `pcm`: 16 000 samples a second. */
export function voiced(pcm: Int16Array, a: number, b: number): number {
  let yes = 0
  let all = 0
  for (let at = Math.round(a * 16000); at + 480 <= Math.min(pcm.length - 230, Math.round(b * 16000)); at += 160) {
    all++
    let best = 0
    for (let lag = 40; lag <= 230; lag += 2) {
      let [xy, xx, yy] = [0, 1, 1]
      for (let i = at; i < at + 480; i += 2) {
        const [x, y] = [pcm[i], pcm[i + lag]]
        xy += x * y
        xx += x * x
        yy += y * y
      }
      best = Math.max(best, xy / Math.sqrt(xx * yy))
    }
    if (best > 0.6) yes++
  }
  return all ? yes / all : 0
}

/** Of the "ums" that seem to have been left out, the ones that certainly are. `db`: how loud it is at every hundredth of a second. */
export function realUms(missed: Missed[], laid: Array<Laid | null>, pcm: Int16Array, db: Float32Array): Missed[] {
  return near(missed, laid, db, BELIEVE.softer).filter((m) => m.b - m.a >= BELIEVE.least && m.b - m.a <= BELIEVE.most && voiced(pcm, m.a, m.b) >= BELIEVE.voiced)
}

/** The ones that are about as loud as the words next to them: the same person, and not a TV across the room. */
function near(list: Missed[], laid: Array<Laid | null>, db: Float32Array, softer: number): Missed[] {
  const level = (w: Laid | null | undefined): number => {
    const v = w ? db.slice(Math.round(w.a * 100), Math.max(Math.round(w.a * 100) + 1, Math.round(w.b * 100))).sort() : []
    return v.length ? v[Math.floor(v.length * 0.8)] : -Infinity
  }
  return list.filter((m) => {
    const next = [laid[m.after], laid[m.after + 1]].filter(Boolean)
    return next.length > 0 && level(m) >= Math.max(...next.map(level)) - softer
  })
}

export interface Placed {
  laid: Array<Laid | null>
  /** "Ums" the engine did not write down. */
  missed: Missed[]
  /** The numbers of those that it wrote down, but nobody said. */
  unsaid: Set<number>
  /** Something else that is said and not written down: it is no pause, and must not go when an "um" next to it does. */
  unknown: Missed[]
}

/**
 * Lays the words over the sounds (layWords), with everything that is said and was not written down. First as they were written down, which gives the most exact
 * edges. Then once more with room for "ums" and words that were left out: where there is one, the words next to it take their places from that.
 */
export function layAll(words: Heard[], isUm: (w: string) => boolean, sayings: Sayings, fits: Float32Array, pcm: Int16Array, db: Float32Array): Placed {
  const laid = layWords(words, isUm, sayings, fits)
  const found: Found = { missed: [], unsaid: new Set(), unknown: [] }
  const again = layWords(words, isUm, sayings, fits, found)
  const missed = realUms(found.missed, again, pcm, db)
  const unknown = near([...found.unknown, ...found.missed.filter((m) => !missed.includes(m) && m.b - m.a >= BELIEVE.least)], again, db, BELIEVE.softer).sort((x, y) => x.a - y.a)
  const take = (i: number): void => {
    if (again[i]) laid[i] = again[i]
  }
  for (const m of [...missed, ...unknown]) for (const i of [m.after, m.after + 1]) if (i >= 0 && i < words.length) take(i)
  // (an "um" that turns out to be longer, or somewhere else, takes its place from the second time as well; so do the words next to one that wasn't said)
  words.forEach((h, i) => {
    if (!isUm(h.w)) return
    const [was, is] = [laid[i], again[i]]
    if (found.unsaid.has(i) || !was || (is && (is.a < was.a - LONGER || is.b > was.b + LONGER || is.a > was.b || is.b < was.a))) for (const k of [i - 1, i, i + 1]) if (k >= 0 && k < words.length) take(k)
  })
  // where the two meet nothing may lie over anything else
  const all = [...laid.map((l, i) => ({ l, after: i - 0.5 })), ...[...missed, ...unknown].map((l) => ({ l, after: l.after + 0.1 }))].filter((x) => x.l).sort((x, y) => x.after - y.after || x.l!.a - y.l!.a)
  for (let i = 1; i < all.length; i++) {
    const [p, q] = [all[i - 1].l!, all[i].l!]
    if (q.a < p.b) p.b = q.a = Math.max(p.a + 0.02, Math.min(q.b - 0.02, (q.a + p.b) / 2))
  }
  return { laid, missed, unsaid: found.unsaid, unknown }
}
