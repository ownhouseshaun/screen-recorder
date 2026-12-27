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

interface Said {
  offsets?: { from?: number; to?: number }
  text?: string
  tokens?: Array<{ text?: string; t_dtw?: number; offsets?: { from?: number; to?: number } }>
}

/** The file read as bytes (each a character): a letter can be cut in two between the engine's pieces. */
const letters = (s: string): string => (/[^\u0000-\u00ff]/.test(s) ? s : new TextDecoder().decode(Uint8Array.from(s, (c) => c.charCodeAt(0))))

/** Where the words begin and end in the sound, from the moments the engine gives: for each of them the word, and any "um" next to it that the engine left out. */
type Timer = (words: Heard[]) => Word[][] | Promise<Word[][]>

/**
 * Reads what the speech program wrote (`-oj`, `-ojf`; the file's bytes as characters, "latin1"): the segments with their times, the language it heard,
 * and with `time` where every word begins and ends.
 */
export async function parseWhisper(text: string, time?: Timer): Promise<TranscribeResult> {
  const j = JSON.parse(text) as { result?: { language?: string }; transcription?: Said[] }
  const segments: Segment[] = []
  const heard: Heard[][] = []
  for (const s of Array.isArray(j.transcription) ? j.transcription : []) {
    const words = letters(String(s.text ?? '')).replace(/\s+/g, ' ').trim()
    if (!words || TAG.test(words)) continue
    const start = Math.max(0, Number(s.offsets?.from ?? 0) / 1000)
    segments.push({ id: newId('t'), start, end: Math.max(start + 0.1, Number(s.offsets?.to ?? 0) / 1000), text: words })
    heard.push(
      heardWords((s.tokens ?? []).flatMap((t): Token[] => {
        const bytes = String(t.text ?? '')
        if (!bytes || /^\[_.*\]$/.test(bytes)) return []
        const at = Number(t.t_dtw ?? -1)
        return [{ bytes, at: at >= 0 ? at / 100 : Number(t.offsets?.to ?? 0) / 1000 }]
      }))
    )
  }
  if (time && heard.some((h) => h.length)) {
    const timed = await time(heard.flat())
    segments.forEach((s, i) => {
      const words = timed.splice(0, heard[i].length).flat()
      if (!words.length) return
      s.words = words
      s.text = written(words)
      s.start = words[0].a
      s.end = Math.max(words[words.length - 1].b, s.start + 0.1)
    })
  }
  return { language: String(j.result?.language ?? ''), segments }
}

/** By the moments of the engine and how loud it is: for every language. `pcm`: 16 000 samples a second. */
export const byLoudness = (pcm: Int16Array): Timer => (words) => timeWords(words, loudness(pcm)).map((w) => [w])

/** With the words laid over the speech sounds that are heard: far more exact, for English (the sayings are needed). */
export const bySounds = (pcm: Int16Array, sayings: Sayings, pause?: () => Promise<void>): Timer => async (words) => {
  const db = loudness(pcm)
  const { laid, missed } = layAll(words, isUm, sayings, await hearSounds(pcm, pause), pcm, db)
  // (an "um" that was left out goes with the word before it; one at the very beginning with the first)
  const all = words.flatMap((word, i) => {
    const ums = (after: number): Array<{ i: number; word: Heard; laid: Laid }> =>
      missed.filter((m) => m.after === after).map((m) => ({ i, word: { w: after < 0 || /[.?!…]["”’)]*$/.test(word.w) ? 'Um,' : 'um,', first: m.a, last: m.b, lead: 2 }, laid: { a: m.a, b: m.b } }))
    return [...(i ? [] : ums(-1)), { i, word, laid: laid[i] }, ...ums(i)]
  })
  const out: Word[][] = words.map(() => [])
  timeWords(all.map((x) => x.word), db, all.map((x) => x.laid)).forEach((w, k) => out[all[k].i].push(w))
  return out
}

/** What an exit code of the speech program means to the person. */
export function explainExit(code: number | null, signal: string | null, tail: string): string {
  if (signal === 'SIGILL' || code === 3221225501 || code === 0xc000001d) return 'This computer’s processor is too old for speech recognition.'
  if (code === 3221225781 || code === 0xc0000135) return 'A part of the speech engine is missing from this copy of the app.'
  const last = tail.trim().split(/\r?\n/).filter(Boolean).pop() ?? ''
  return `The speech engine stopped${code === null ? '' : ` (code ${code})`}${last ? `: ${last.slice(0, 160)}` : '.'}`
}
