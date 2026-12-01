import { newId } from './project.ts'
import type { Segment } from './transcript.ts'

export interface TranscribeResult {
  language: string
  segments: Segment[]
}

/** Segments that are only a sound tag ("[BLANK_AUDIO]", "(music)") are not words. */
const TAG = /^[[(][^\])]*[\])]$/

/** Reads what the speech program wrote (`-oj`): the segments with their times in milliseconds, and the language it heard. */
export function parseWhisper(text: string): TranscribeResult {
  const j = JSON.parse(text) as { result?: { language?: string }; transcription?: Array<{ offsets?: { from?: number; to?: number }; text?: string }> }
  const segments: Segment[] = []
  for (const s of Array.isArray(j.transcription) ? j.transcription : []) {
    const words = String(s.text ?? '').replace(/\s+/g, ' ').trim()
    if (!words || TAG.test(words)) continue
    const start = Math.max(0, Number(s.offsets?.from ?? 0) / 1000)
    segments.push({ id: newId('t'), start, end: Math.max(start + 0.1, Number(s.offsets?.to ?? 0) / 1000), text: words })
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
