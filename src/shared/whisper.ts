import { newId } from './project.ts'
import type { Segment } from './transcript.ts'
import { heardWords, loudness, timeWords, written, type Heard, type Token } from './words.ts'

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

/** The language the engine says it hears (`-dl`), or null. */
export const languageHeard = (said: string): string | null => /auto-detected language:\s*([a-z]{2,3})\b/.exec(said)?.[1] ?? null

interface Said {
  offsets?: { from?: number; to?: number }
  text?: string
  tokens?: Array<{ text?: string; t_dtw?: number; offsets?: { from?: number; to?: number } }>
}

/** The file read as bytes (each a character): a letter can be cut in two between the engine's pieces. */
const letters = (s: string): string => (/[^\u0000-\u00ff]/.test(s) ? s : new TextDecoder().decode(Uint8Array.from(s, (c) => c.charCodeAt(0))))

/**
 * Reads what the speech program wrote (`-oj`, `-ojf`; the file's bytes as characters, "latin1"): the segments with their times, the language it heard,
 * and with the sound itself (`pcm`, 16 000 samples a second) where every word begins and ends.
 */
export function parseWhisper(text: string, pcm?: Int16Array): TranscribeResult {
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
  if (pcm && heard.some((h) => h.length)) {
    const timed = timeWords(heard.flat(), loudness(pcm))
    segments.forEach((s, i) => {
      const words = timed.splice(0, heard[i].length)
      if (!words.length) return
      s.words = words
      s.text = written(words)
      s.start = words[0].a
      s.end = Math.max(words[words.length - 1].b, s.start + 0.1)
    })
  }
  return { language: String(j.result?.language ?? ''), segments }
}

/** What an exit code of the speech program means to the person. */
export function explainExit(code: number | null, signal: string | null, tail: string): string {
  if (signal === 'SIGILL' || code === 3221225501 || code === 0xc000001d) return 'This computer’s processor is too old for speech recognition.'
  if (code === 3221225781 || code === 0xc0000135) return 'A part of the speech engine is missing from this copy of the app.'
  const last = tail.trim().split(/\r?\n/).filter(Boolean).pop() ?? ''
  return `The speech engine stopped${code === null ? '' : ` (code ${code})`}${last ? `: ${last.slice(0, 160)}` : '.'}`
}
