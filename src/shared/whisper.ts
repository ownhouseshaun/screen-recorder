import { newId } from './project.ts'
import type { Segment } from './transcript.ts'
import { hearSounds } from './sounds/hear.ts'
import { layAll } from './sounds/ums.ts'
import type { Laid } from './sounds/lay.ts'
import type { Sayings } from './sounds/say.ts'
import { heardWords, isUm, loudness, timeWords, written, type Heard, type Token, type Word } from './words.ts'

export interface TranscribeResult {
  language: string
  segments: Segment[]
  /** The model that heard it. */
  by?: string
}

/** Segments that are only a sound tag ("[BLANK_AUDIO]", "(music)") are not words. */
const TAG = /^[[(][^\])]*[\])]$/

/**
 * The engine leaves "um" and "uh" out of what it writes, unless what it is told was said before is full of them. Of 96 in real speech it then
 * hears 87 (without: 1), and the other words slightly better. It is English, so it is only given for English.
 */
export const UM_HINT = 'Um, so, uh, I was like, um, you know, uh, hmm, let me think... Uh, okay, um.'
/** How long that is in the engine's own pieces of words. */
const HINT_PIECES = 29

/**
 * What the engine is told beforehand. By itself it also reads what it wrote last. That helps it (4 of 100 words wrong instead of 6), but it can get stuck on it: after
 * a minute of silence ("[no audio]", "[no audio]") it wrote the same for the minute and a half of speech that followed. So what it left out (leftOut) it hears
 * once more by itself (`again`): then it is told the hint and nothing more, or nothing at all.
 */
export const toldBefore = (lang: string, again = false): string[] => [
  ...(lang === 'en' ? ['--prompt', UM_HINT, '--carry-initial-prompt'] : []),
  ...(again ? ['-mc', lang === 'en' ? String(HINT_PIECES + 1) : '0'] : [])
]

/** The languages a person can choose, and the only ones that are believed when the engine says it hears one. */
export const LANGUAGES: Array<[string, string]> = [
  ['auto', 'Auto-detect'], ['en', 'English'], ['af', 'Afrikaans'], ['es', 'Spanish'], ['fr', 'French'], ['de', 'German'], ['it', 'Italian'], ['pt', 'Portuguese'], ['nl', 'Dutch'],
  ['sw', 'Swahili'], ['ar', 'Arabic'], ['hi', 'Hindi'], ['zh', 'Chinese'], ['ja', 'Japanese'], ['ko', 'Korean'], ['ru', 'Russian'], ['tr', 'Turkish'], ['pl', 'Polish'], ['uk', 'Ukrainian']
]

export const languageName = (code: string): string => (code === 'auto' ? '' : (LANGUAGES.find(([id]) => id === code)?.[1] ?? ''))

/** The language the engine says it hears (`-dl`) and how sure it is (0–1), or null. */
export function languageHeard(said: string): { language: string; sure: number } | null {
  const m = /auto-detected language:\s*([a-z]{2,3})\b(?:\s*\(p\s*=\s*([\d.]+))?/.exec(said)
  return m && { language: m[1], sure: Number(m[2] ?? 0) || 0 }
}

/**
 * Which language to listen in. The engine is asked, but not always believed: English with an accent it takes for Latin (up to 76 % sure), and a language it
 * doesn't know for one that it does (Zulu: Swahili, up to 58 %). Of speech in the languages that can be chosen it was never less than 69 % sure. So: one of
 * those, and sure enough, or a language this computer is set to; otherwise the computer's own language.
 */
export function pickLanguage(heard: { language: string; sure: number } | null, computer: string[]): string {
  const offered = (code: string): boolean => code !== 'auto' && LANGUAGES.some(([id]) => id === code)
  const home = computer.map((x) => x.toLowerCase().split(/[-_]/)[0]).filter(offered)
  if (heard && offered(heard.language) && (heard.sure >= 0.65 || home.includes(heard.language))) return heard.language
  return home[0] ?? 'en'
}

/** The stretch of a sound (16 000 samples a second) in which most is said, `seconds` long: [from, to) in samples. A screen recording often begins in silence. */
export function busiest(pcm: Int16Array, seconds: number): [number, number] {
  const db = loudness(pcm)
  const size = seconds * 100
  if (db.length <= size) return [0, pcm.length]
  const loud = [...db].sort((a, b) => a - b)[Math.floor(db.length * 0.95)] - 30
  const said = new Uint32Array(db.length + 1)
  for (let i = 0; i < db.length; i++) said[i + 1] = said[i] + (db[i] > loud ? 1 : 0)
  let best = 0
  for (let i = 0; i + size <= db.length; i += 50) if (said[i + size] - said[i] > said[best + size] - said[best]) best = i
  return [best * 160, (best + size) * 160]
}

/** Silence at least this long is not given to the engine, but for a little at both ends of it (seconds). */
const SILENCE = 4
const KEEP = 0.75
/** That is what is this much softer than the loudest there is, or so soft that it is nothing at all (dB). */
const SOFTER = 38
const NOTHING = 22

/**
 * The sound without its long silences, and where a moment of that was in the whole sound (seconds). In silence the engine makes words up ("Yeah, yeah, yeah"),
 * and takes longer over it than over speech; and a screen recording can have minutes of it.
 */
export function withoutSilence(pcm: Int16Array): { pcm: Int16Array; back: (t: number) => number } {
  const db = loudness(pcm)
  const least = Math.max(NOTHING, [...db].sort((a, b) => a - b)[Math.floor(db.length * 0.98)] - SOFTER)
  const kept: Array<[number, number]> = []
  let from = 0
  for (let i = 0; i < db.length; ) {
    if (db[i] >= least) {
      i++
      continue
    }
    const a = i
    // (a click of the mouse does not end a silence)
    for (let loud = 0; i < db.length && loud < 6; i++) loud = db[i] >= least ? loud + 1 : 0
    const b = i < db.length ? i - 6 : db.length
    if (b - a >= SILENCE * 100) {
      const to = a ? a + KEEP * 100 : 0
      if (to > from) kept.push([from, to])
      from = b < db.length ? b - KEEP * 100 : db.length
    }
  }
  if (from < db.length) kept.push([from, Infinity])
  const parts = kept.map(([a, b]) => pcm.subarray(a * 160, Math.min(pcm.length, b * 160)))
  const out = new Int16Array(parts.reduce((s, p) => s + p.length, 0))
  let at = 0
  const joints = parts.map((p, i) => {
    out.set(p, at)
    at += p.length
    return { at: (at - p.length) / 16000, more: kept[i][0] / 100 - (at - p.length) / 16000 }
  })
  return { pcm: out, back: (t) => t + (joints.filter((j) => j.at <= t).pop()?.more ?? 0) }
}

interface Said {
  offsets?: { from?: number; to?: number }
  text?: string
  tokens?: Array<{ text?: string; t_dtw?: number; offsets?: { from?: number; to?: number } }>
}

/** The file read as bytes (each a character): a letter can be cut in two between the engine's pieces. */
const letters = (s: string): string => (/[^\u0000-\u00ff]/.test(s) ? s : new TextDecoder().decode(Uint8Array.from(s, (c) => c.charCodeAt(0))))

/** Where the words begin and end in the sound, from the moments the engine gives: for each of them the word, and any "um" next to it that the engine left out. */
type Timer = (words: Heard[]) => Word[][] | Promise<Word[][]>

/** A sentence or so as the engine heard it, with its words and the moments the engine gives for them. */
export interface Piece {
  start: number
  end: number
  text: string
  words: Heard[]
}

/**
 * Reads what the speech program wrote (`-oj`, `-ojf`; the file's bytes as characters, "latin1"): what was said with its times, and the language it heard.
 * `back`: where a moment of what the engine was given is in the whole sound (seconds; withoutSilence, onlyThese).
 */
export function readPieces(text: string, back: (t: number) => number = (t) => t): { language: string; pieces: Piece[] } {
  const j = JSON.parse(text) as { result?: { language?: string }; transcription?: Said[] }
  const pieces: Piece[] = []
  for (const s of Array.isArray(j.transcription) ? j.transcription : []) {
    const words = letters(String(s.text ?? '')).replace(/\s+/g, ' ').trim()
    if (!words || TAG.test(words)) continue
    const start = back(Math.max(0, Number(s.offsets?.from ?? 0) / 1000))
    pieces.push({
      start,
      end: Math.max(start + 0.1, back(Number(s.offsets?.to ?? 0) / 1000)),
      text: words,
      words: heardWords((s.tokens ?? []).flatMap((t): Token[] => {
        const bytes = String(t.text ?? '')
        if (!bytes || /^\[_.*\]$/.test(bytes)) return []
        const at = Number(t.t_dtw ?? -1)
        return [{ bytes, at: back(at >= 0 ? at / 100 : Number(t.offsets?.to ?? 0) / 1000) }]
      }))
    })
  }
  return { language: String(j.result?.language ?? ''), pieces }
}

/** What was heard, as segments of a transcript; with `time` it is known where every word begins and ends. */
export async function segmentsOf(pieces: Piece[], time?: Timer): Promise<Segment[]> {
  const segments = pieces.map(({ start, end, text }): Segment => ({ id: newId('t'), start, end, text }))
  if (time && pieces.some((p) => p.words.length)) {
    const timed = await time(pieces.flatMap((p) => p.words))
    segments.forEach((s, i) => {
      const words = timed.splice(0, pieces[i].words.length).flat()
      if (!words.length) return
      s.words = words
      s.text = written(words)
      s.start = words[0].a
      s.end = Math.max(words[words.length - 1].b, s.start + 0.1)
    })
  }
  return segments
}

/** Both at once. */
export async function parseWhisper(text: string, time?: Timer, back?: (t: number) => number): Promise<TranscribeResult> {
  const { language, pieces } = readPieces(text, back)
  return { language, segments: await segmentsOf(pieces, time) }
}

/** A word is said in this time before and after the moments the engine gives for it (seconds). */
const ROUND = { before: 1.1, after: 0.4 }
/** This much speech without a word (seconds) was left out; pauses of a second belong to it. */
const LEFT = 1
/** Somebody this much softer than what was written down (dB) is a TV across the room, and is better left out. */
const FAR = 8

/**
 * Where somebody speaks and the engine wrote nothing (from, to in seconds): now and then it passes over whole sentences. `chance`: how likely it is that somebody
 * speaks, at every hundredth of a second (speechChance), `db`: how loud it is.
 */
export function leftOut(pieces: Piece[], chance: Float32Array, db: Float32Array): Array<[number, number]> {
  const n = Math.min(chance.length, db.length)
  const words = pieces.flatMap((p) => p.words).sort((x, y) => x.first - y.first)
  const known = new Uint8Array(n)
  for (const w of words) known.fill(1, Math.max(0, Math.floor((w.first - ROUND.before) * 100)), Math.max(0, Math.min(n, Math.ceil((w.last + ROUND.after) * 100))))
  const loud = (all: boolean): number[] => Array.from(db.subarray(0, n)).filter((_, t) => chance[t] > 0.5 && (all || known[t])).sort((x, y) => x - y)
  const level = [loud(false), loud(true)].find((v) => v.length > 100)
  if (!level) return []
  const least = level[Math.floor(level.length * 0.5)] - FAR
  const out: Array<[number, number]> = []
  const end = (a: number, b: number, much: number): void => {
    if (much < LEFT * 100) return
    // (up to where the next word can begin)
    const next = words.find((w) => w.first * 100 > b)?.first ?? Infinity
    out.push([Math.max(0, a / 100 - 0.25), Math.min(n / 100, Math.max(b / 100 + 0.25, Math.min(next - 0.45, b / 100 + ROUND.before)))])
  }
  let [a, b, much] = [-1, -1, 0]
  for (let t = 0; t < n; t++) {
    if (a >= 0 && (known[t] || t - b > 100)) {
      end(a, b, much)
      ;[a, much] = [-1, 0]
    }
    if (known[t] || chance[t] <= 0.5) continue
    // (soft sounds are part of loud speech, but there has to be a second of the loud)
    if (a < 0) a = t
    b = t
    if (db[t] > least) much++
  }
  if (a >= 0) end(a, b, much)
  return out
}

/** Does it say the same again and again ("yeah, yeah, yeah, yeah")? That is what the engine writes when it hears nothing it knows. */
export function goesRound(words: string[]): boolean {
  const w = words.map((x) => x.toLowerCase().replace(/[^\p{L}\p{N}']+/gu, ''))
  for (let size = 1; size <= 4; size++) {
    for (let i = 0, same = 0; i + size < w.length; i++) {
      same = w[i] === w[i + size] ? same + 1 : 0
      if (same >= size * 3) return true
    }
  }
  return false
}

/** When every word is said, more or less (from, to in seconds), by the moments the engine gives. */
export const about = (pieces: Piece[]): Array<[number, number]> => pieces.flatMap((p) => p.words.map((w): [number, number] => [w.first - 0.6, w.last + 0.1]))

/** Only these stretches of a sound (from, to in seconds), with a little silence between them; and where a moment of that was in the whole sound. */
export function onlyThese(pcm: Int16Array, stretches: Array<[number, number]>): { pcm: Int16Array; back: (t: number) => number } {
  const gap = 0.6 * 16000
  const parts = stretches.map(([a, b]) => ({ from: Math.round(a * 16000), sound: pcm.subarray(Math.round(a * 16000), Math.round(b * 16000)) }))
  const out = new Int16Array(parts.reduce((s, p) => s + p.sound.length + gap, gap))
  let at = gap
  const places = parts.map(({ from, sound }) => {
    out.set(sound, at)
    const place = { at: at / 16000, end: (at + sound.length) / 16000, from: from / 16000 }
    at += sound.length + gap
    return place
  })
  return {
    pcm: out,
    // (a moment in the silence between belongs to the nearer one)
    back: (t) => {
      const p = places.reduce((x, y) => (Math.max(y.at - t, t - y.end) < Math.max(x.at - t, t - x.end) ? y : x))
      return p.from + Math.max(0, Math.min(p.end - p.at, t - p.at))
    }
  }
}

/** Puts what was heard the second time where it belongs; a sentence that was going on there is divided. */
export function putIn(pieces: Piece[], more: Piece[]): Piece[] {
  const out = [...pieces]
  for (const m of more) {
    if (!m.words.length) continue
    const at = m.words[0].first
    const i = out.findIndex((p) => p.words.length > 1 && p.words[0].first < at && p.words[p.words.length - 1].first > at)
    if (i < 0) continue
    const k = out[i].words.findIndex((w) => w.first > at)
    const half = (words: Heard[]): Piece => ({ start: words[0].first, end: words[words.length - 1].last, text: words.map((w) => w.w).join(' '), words })
    out.splice(i, 1, { ...half(out[i].words.slice(0, k)), start: out[i].start }, { ...half(out[i].words.slice(k)), end: out[i].end })
  }
  return [...out, ...more.filter((m) => m.words.length)].sort((x, y) => (x.words[0]?.first ?? x.start) - (y.words[0]?.first ?? y.start))
}

/** By the moments of the engine and how loud it is: for every language. `pcm`: 16 000 samples a second. */
export const byLoudness = (pcm: Int16Array): Timer => (words) => timeWords(words, loudness(pcm)).map((w) => [w])

/** With the words laid over the speech sounds that are heard: far more exact, for English (the sayings are needed). */
export const bySounds = (pcm: Int16Array, sayings: Sayings, fits?: Float32Array): Timer => async (words) => {
  const db = loudness(pcm)
  const { laid, missed, unsaid, unknown } = layAll(words, isUm, sayings, fits ?? (await hearSounds(pcm)), pcm, db)
  // (what was left out goes with the word before it; at the very beginning with the first)
  const more = [...missed.map((m) => ({ ...m, um: true })), ...unknown.map((m) => ({ ...m, um: false }))].sort((x, y) => x.a - y.a)
  const all = words.flatMap((word, i) => {
    const left = (after: number): Array<{ i: number; word: Heard; laid: Laid; off?: boolean }> =>
      more.filter((m) => m.after === after).map(({ a, b, um }) => ({ i, word: { w: !um ? '…' : after < 0 || /[.?!…]["”’)]*$/.test(word.w) ? 'Um,' : 'um,', first: a, last: b, lead: 2 }, laid: { a, b }, off: !um }))
    return [...(i ? [] : left(-1)), ...(unsaid.has(i) ? [] : [{ i, word, laid: laid[i] }]), ...left(i)]
  })
  const out: Word[][] = words.map(() => [])
  timeWords(all.map((x) => x.word), db, all.map((x) => x.laid)).forEach((w, k) => out[all[k].i].push('off' in all[k] && all[k].off ? { ...w, off: true } : w))
  return out
}

/** The speech program hears half a minute at a time, and only says how far it is after each: on a slow computer that is a minute or more without a word. */
const PIECE = 30

/**
 * How far it is, also in between: it goes on from what was said last towards what will be said next, ever more slowly, and never gets there by itself.
 * `said`: per cent, `since`: seconds since that was said, `pace`: how long a piece takes (seconds), `length`: of the sound (seconds).
 */
export function between(said: number, since: number, pace: number, length: number): number {
  const next = Math.min(100, said + (100 * PIECE) / Math.max(PIECE, length))
  return said + (next - said) * 0.96 * (1 - Math.exp((-1.6 * since) / pace))
}

/** What an exit code of the speech program means to the person. */
export function explainExit(code: number | null, signal: string | null, tail: string): string {
  if (signal === 'SIGILL' || code === 3221225501 || code === 0xc000001d) return 'This computer’s processor is too old for speech recognition.'
  if (code === 3221225781 || code === 0xc0000135) return 'A part of the speech engine is missing from this copy of the app.'
  const last = tail.trim().split(/\r?\n/).filter(Boolean).pop() ?? ''
  return `The speech engine stopped${code === null ? '' : ` (code ${code})`}${last ? `: ${last.slice(0, 160)}` : '.'}`
}
