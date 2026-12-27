import type { Heard } from '../words.ts'
import { layWords, type Laid, type Missed } from './lay.ts'
import type { Sayings } from './say.ts'

/** An "um" is at least this long (seconds), and no more than this much softer (dB) than the words next to it: it isn't somebody on a TV. */
const LEAST = 0.18
const SOFTER = 12
/** So much of it has to be a voice and not breath. */
const VOICED = 0.6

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
  const level = (w: Laid | null | undefined): number => {
    const v = w ? db.slice(Math.round(w.a * 100), Math.max(Math.round(w.a * 100) + 1, Math.round(w.b * 100))).sort() : []
    return v.length ? v[Math.floor(v.length * 0.8)] : -Infinity
  }
  return missed.filter((m) => {
    const near = [laid[m.after], laid[m.after + 1]].filter(Boolean)
    return m.b - m.a >= LEAST && near.length > 0 && level(m) >= Math.max(...near.map(level)) - SOFTER && voiced(pcm, m.a, m.b) >= VOICED
  })
}

/**
 * Lays the words over the sounds (layWords), and finds the "ums" the engine did not write down: about one in ten, more with an accent or a noise. Four in
 * five of those are found, and hardly anything else. The words next to one are laid again, as they may have been stretched over it.
 */
export function layAll(words: Heard[], isUm: (w: string) => boolean, sayings: Sayings, fits: Float32Array, pcm: Int16Array, db: Float32Array): { laid: Array<Laid | null>; missed: Missed[] } {
  const laid = layWords(words, isUm, sayings, fits)
  const maybe: Missed[] = []
  const again = layWords(words, isUm, sayings, fits, maybe)
  const missed = realUms(maybe, again, pcm, db)
  for (const m of missed) for (const i of [m.after, m.after + 1]) if (laid[i] && again[i]) laid[i] = again[i]
  // (one of the two can reach into the "um" as it was laid before)
  for (const m of missed) {
    const [before, after] = [laid[m.after], laid[m.after + 1]]
    if (before && before.b > m.a) laid[m.after] = { a: before.a, b: Math.max(before.a + 0.02, m.a) }
    if (after && after.a < m.b) laid[m.after + 1] = { a: Math.min(m.b, after.b - 0.02), b: after.b }
  }
  return { laid, missed }
}
