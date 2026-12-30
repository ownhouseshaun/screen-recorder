import { clicksOnTimeline } from './auto-zoom.ts'
import { envCut, MIN_SOUND, RECORDING_MIC, RECORDING_PC, removeSpan, snapSpan, soundEnd, type Project, type Sound } from './project.ts'
import { hasCaptions, transcriptLines, withCaptions, type Line, type LineWord } from './transcript.ts'
import { cutOf, isListed, type Word } from './words.ts'

/** Cutting the video by its words. All times here are seconds of the finished video, unless it says otherwise. */

export type Span = [number, number]

/** What is left of a pause that is shortened. */
const LEFT = 0.3
/** A pause this long can be shortened. */
export const LONG_PAUSE = 1.2
/** Quiet at the edge of a piece this short goes along with the words next to it: nobody needs a piece of a tenth of a second. */
const SLIVER = 0.4

const merged = (spans: Span[]): Span[] => {
  const out: Span[] = []
  for (const [a, b] of [...spans].sort((x, y) => x[0] - y[0])) {
    const last = out[out.length - 1]
    if (last && a <= last[1] + 1e-6) last[1] = Math.max(last[1], b)
    else if (b > a) out.push([a, b])
  }
  return out
}

/** Which parts of the video have to go to be rid of these words. */
export function spansOf(p: Project, picked: Array<{ line: Line; word: LineWord }>): Span[] {
  const all = new Map<string, { words: Word[]; at: Map<string, number> }>()
  const words = (media: string): { words: Word[]; at: Map<string, number> } => {
    let got = all.get(media)
    if (!got) {
      got = { words: [], at: new Map() }
      for (const s of p.transcripts?.[media]?.segments ?? []) {
        got.at.set(s.id, got.words.length)
        got.words.push(...(s.words ?? []))
      }
      all.set(media, got)
    }
    return got
  }
  // the words that are heard in one stretch of sound, by their number in the whole file
  const byUse = new Map<string, { use: LineWord['use']; ids: number[] }>()
  for (const { line, word } of picked) {
    const key = `${word.use.media}|${word.use.owner}|${word.use.start}`
    const got = byUse.get(key) ?? { use: word.use, ids: [] }
    got.ids.push(words(line.media).at.get(line.segment)! + word.i)
    byUse.set(key, got)
  }
  const end = p.clips.length ? Math.max(...p.clips.map((c) => c.start + (c.out - c.in) / c.speed)) : 0
  const out: Span[] = []
  for (const { use: u, ids } of byUse.values()) {
    const list = words(u.media).words
    const to = u.from + u.length * u.speed
    ids.sort((a, b) => a - b)
    for (let i = 0; i < ids.length; ) {
      let j = i
      while (j + 1 < ids.length && ids[j + 1] <= ids[j] + 1) j++
      let [a, b] = cutOf(list, ids[i], ids[j], u.from, to)
      if (a - u.from < SLIVER && u.start > 1e-3 && !(list[ids[i] - 1]?.b > u.from)) a = u.from
      if (to - b < SLIVER && u.start + u.length < end - 1e-3 && !(list[ids[j] + 1]?.a < to)) b = to
      out.push([u.start + (Math.max(a, u.from) - u.from) / u.speed, u.start + (Math.min(b, to) - u.from) / u.speed])
      i = j + 1
    }
  }
  return merged(out)
}

/** Every "um" and "uh" that is heard in the video. */
export const umsIn = (lines: Line[]): Array<{ line: Line; word: LineWord }> => lines.flatMap((line) => (line.words ?? []).filter((w) => w.um && isListed(w)).map((word) => ({ line, word })))

/** When something is said, in order, without overlap. */
export function speechSpans(lines: Line[]): Span[] {
  return merged(lines.flatMap((l): Span[] => (l.words ? l.words.filter((w) => !w.tv).map((w): Span => [w.start, w.end]) : [[l.start, l.end]])))
}

/** What can go from the long pauses between words: those in which nothing is clicked (then something is being shown). */
export function pauseCuts(p: Project, lines: Line[], min = LONG_PAUSE): Span[] {
  const said = speechSpans(lines)
  const clicks = clicksOnTimeline(p).map((k) => k.t)
  const out: Span[] = []
  for (let i = 1; i < said.length; i++) {
    const [from, to] = [said[i - 1][1], said[i][0]]
    if (to - from >= min && !clicks.some((t) => t > from - 0.2 && t < to + 0.2)) out.push([from + LEFT / 2, to - LEFT / 2])
  }
  return out
}

/** Sounds that belong to the picture or are what is being cut; all others (music) play on. */
function belongs(p: Project, cut: Set<string>): (s: Sound) => boolean {
  const media = new Set(['recording', RECORDING_MIC, RECORDING_PC, 'camera', ...p.clips.map((c) => c.media), ...cut])
  return (s) => s.origin === 'split' || media.has(s.media)
}

/** Takes these parts out of the video. What belongs to the picture goes with it; music plays on and only ends earlier. */
export function takeOut(p: Project, spans: Span[], media: string[] = []): Project {
  const tied = belongs(p, new Set(media))
  let next: Project = { ...p, sounds: p.sounds.filter(tied) }
  let on = p.sounds.filter((s) => !tied(s))
  for (const [from, to] of merged(spans).reverse()) {
    const [a, b] = snapSpan(next, from, to)
    next = removeSpan(next, a, b)
    const cut = b - a
    on = on.flatMap((s): Sound[] => {
      const e = soundEnd(s)
      if (s.start >= b) return [{ ...s, start: s.start - cut }]
      if (e <= a) return [s]
      if (s.start >= a) {
        // it began in what is gone: it begins at the cut, and ends no later (in the video) than it did
        const length = Math.min(s.length, Math.max(0, e - b) || 0)
        return length >= MIN_SOUND ? [{ ...s, start: a, length, volEnv: envCut(s.volEnv, 0, b - s.start) }] : []
      }
      const length = e > b ? s.length - cut : a - s.start
      return length >= MIN_SOUND ? [{ ...s, length, volEnv: envCut(s.volEnv, a - s.start, Math.min(b, e) - s.start) }] : []
    })
  }
  return { ...next, sounds: [...next.sounds, ...on] }
}

/** The same, and captions on the picture are made anew: what is gone is no longer in them. */
export function removeSpans(p: Project, spans: Span[], media: string[] = []): Project {
  const next = takeOut(p, spans, media)
  return hasCaptions(p) ? withCaptions(next) : next
}

/** How long these parts are together. */
export const lengthOf = (spans: Span[]): number => spans.reduce((n, [a, b]) => n + (b - a), 0)
