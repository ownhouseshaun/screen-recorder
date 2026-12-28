import {
  clipLength, clipTrack, newId, RECORDING_MIC, RECORDING_PC, soundAt, soundOn, tidy, wraps,
  type Overlay, type Project, type TextOverlay
} from './project.ts'

import { isWritten, respell, written, type Word } from './words.ts'

/** How a transcript was made whose words are laid exactly over the sounds (2: with the "ums" the engine leaves out, and all of an "um" that is said in two goes). */
export const BY_SOUNDS = 'small+sounds2'
/** Should it be made again before one cuts by its words? The first ones often had a word at the wrong moment, and English ones can be much more exact now. */
export const isOutdated = (t: { by?: string; language: string } | undefined): boolean => !t?.by || (t.language === 'en' && t.by !== BY_SOUNDS)

/**
 * Words in the video, written down. A transcript belongs to one *sound file* (the recording's microphone, the face camera's voice,
 * a song or video the person added) and its times are the file's own, in seconds. Where the words appear in the finished video is
 * worked out from the pieces that play that file (`transcriptLines`), so cutting, moving, trimming and speeding up a piece keep
 * the words with the sound.
 */

export interface Segment {
  id: string
  /** Seconds from the start of the sound file. */
  start: number
  end: number
  text: string
  /** Every word with its own time (transcripts made by an earlier version don't have them). `text` is these, without the "ums". */
  words?: Word[]
}

export interface Transcript {
  /** The sound file this is of: 'recording', 'recording-mic', 'recording-pc', 'camera', or the id of a file the person added. */
  media: string
  /** The language it was heard in (a code such as "en"), or '' when unknown. */
  language: string
  /** When it was made. */
  made: number
  /** The model that heard it (none: one of the first, whose times are not good enough to cut by). */
  by?: string
  segments: Segment[]
}

/** One stretch of sound in the finished video that plays (part of) a sound file. */
export interface SpeechUse {
  /** The sound file (the key of its transcript). */
  media: string
  /** Where in the file it starts. */
  from: number
  /** Where on the timeline it starts, and how long it lasts there. */
  start: number
  length: number
  speed: number
  /** The piece or sound that plays it. */
  owner: string
}

/** Which sound files a piece plays, for transcribing. When a recording has both PC and mic tracks, both are offered separately. */
export function speechUses(p: Project): SpeechUse[] {
  const out: SpeechUse[] = []
  for (const c of p.clips) {
    if (c.kind === 'image' || c.card || !c.hasAudio || !soundOn(p, c.track)) continue
    const t = clipTrack(p, c)
    if (t.mode === 'media' && t.media) {
      out.push({ media: t.media, from: c.in, start: c.start, length: clipLength(c), speed: c.speed, owner: c.id })
    } else if (t.mode === 'own') {
      if (c.kind === 'recording' && p.recTracks.pc && p.recTracks.mic) {
        // Both PC and mic were recorded — offer each as a separate transcription source.
        out.push({ media: RECORDING_MIC, from: c.in, start: c.start, length: clipLength(c), speed: c.speed, owner: c.id })
        out.push({ media: RECORDING_PC, from: c.in, start: c.start, length: clipLength(c), speed: c.speed, owner: c.id })
      } else {
        const media = c.kind === 'recording' ? 'recording' : c.media
        out.push({ media, from: c.in, start: c.start, length: clipLength(c), speed: c.speed, owner: c.id })
      }
    }
  }
  for (const s of p.sounds) {
    if (!soundOn(p, s.track)) continue
    // (a sound that repeats says its words every time)
    for (let done = 0; done < s.length - 1e-6; ) {
      const from = soundAt(s, done * s.speed + 1e-6) - 1e-6
      const length = wraps(s) ? Math.min(s.length - done, Math.max(0.01, (s.duration - from) / s.speed)) : s.length
      out.push({ media: s.media, from: Math.max(0, Math.round(from * 1e5) / 1e5), start: s.start + done, length, speed: s.speed, owner: s.id })
      done += length
    }
  }
  return out
}

/** The sound files that play in the video (each once), with how many stretches play it. */
export function audibleMedia(p: Project): Array<{ media: string; uses: number }> {
  const seen = new Map<string, number>()
  for (const u of speechUses(p)) seen.set(u.media, (seen.get(u.media) ?? 0) + 1)
  return [...seen].map(([media, uses]) => ({ media, uses }))
}

/** A line of the transcript as it falls in the finished video. */
export interface Line {
  /** Unique in the video (a copied piece plays the same words twice). */
  id: string
  segment: string
  media: string
  start: number
  end: number
  /** As it is written in captions and files: without the "ums". */
  text: string
  /** The words that are heard, "ums" too, when their times are known. */
  words?: LineWord[]
}

export interface LineWord extends Word {
  /** Its number in the segment. */
  i: number
  /** Where it is heard in the finished video. */
  start: number
  end: number
  /** The stretch of sound it is heard in. */
  use: SpeechUse
}

/** Every line of every transcript whose sound plays in the video, in order of time, placed where it is heard. */
export function transcriptLines(p: Project): Line[] {
  const out: Line[] = []
  const used = new Map<string, number>()
  const name = (seg: string): string => {
    const n = used.get(seg) ?? 0
    used.set(seg, n + 1)
    return n ? `${seg}#${n}` : seg
  }
  /** The last line of each sound file, which goes on when only something in the middle of it was cut out. */
  const open = new Map<string, Line>()
  for (const u of speechUses(p).sort((a, b) => a.start - b.start)) {
    const tr = p.transcripts?.[u.media]
    if (!tr) continue
    const to = u.from + u.length * u.speed
    const at = (t: number): number => Math.min(u.start + u.length, Math.max(u.start, u.start + (t - u.from) / u.speed))
    for (const seg of tr.segments) {
      if (seg.end <= u.from || seg.start >= to) continue
      if (seg.words) {
        const words = seg.words.flatMap((w, i): LineWord[] => {
          const mid = (w.a + w.b) / 2
          return mid < u.from || mid >= to ? [] : [{ ...w, i, start: at(w.a), end: Math.max(at(w.a) + 0.02, at(w.b)), use: u }]
        })
        if (!words.length) continue
        const last = open.get(u.media)
        const before = last?.words?.[last.words.length - 1]
        if (last && before && last.segment === seg.id && before.i < words[0].i && Math.abs(before.use.start + before.use.length - u.start) < 1e-3) {
          last.words!.push(...words)
          last.end = words[words.length - 1].end
          last.text = textOf(seg.words, last.words!)
        } else {
          const line = { id: name(seg.id), segment: seg.id, media: u.media, start: words[0].start, end: words[words.length - 1].end, text: textOf(seg.words, words), words }
          open.set(u.media, line)
          out.push(line)
        }
        continue
      }
      const mid = (seg.start + seg.end) / 2
      if (mid < u.from || mid >= to || !seg.text.trim()) continue
      out.push({ id: name(seg.id), segment: seg.id, media: u.media, start: at(seg.start), end: Math.max(at(seg.start) + 0.1, at(seg.end)), text: seg.text.trim() })
    }
  }
  return out.sort((a, b) => a.start - b.start || a.end - b.end)
}

/** How the words that are heard are written. An "um" that was cut out still says that a sentence began or ended there. */
function textOf(all: Word[], heard: LineWord[]): string {
  const out: Array<Pick<Word, 'w' | 'um' | 'off' | 'tv'>> = []
  let next = heard[0].i
  while (next > 0 && all[next - 1].um) next--
  for (const w of heard) {
    for (; next < w.i; next++) if (all[next].um) out.push(all[next])
    out.push(w)
    next = w.i + 1
  }
  return written(out)
}

/** The lines that say something (a line can be nothing but "um"). */
export const spokenLines = (p: Project): Line[] => transcriptLines(p).filter((l) => l.text)

// ---------- editing ----------

export function putTranscript(p: Project, tr: Transcript): Project {
  return { ...p, transcripts: { ...(p.transcripts ?? {}), [tr.media]: tr } }
}

export function dropTranscript(p: Project, media: string): Project {
  const next = { ...(p.transcripts ?? {}) }
  delete next[media]
  return { ...p, transcripts: Object.keys(next).length ? next : undefined }
}

/** Corrects the words of one segment (empty text takes the segment away). */
export function setSegmentText(p: Project, media: string, segment: string, text: string): Project {
  const tr = p.transcripts?.[media]
  if (!tr) return p
  const clean = text.replace(/\s+/g, ' ').trim()
  const timed = tr.segments.find((s) => s.id === segment)?.words
  if (timed) return correctWords(p, media, segment, timed.map((_, i) => i), clean)
  const segments = clean ? tr.segments.map((s) => (s.id === segment ? { ...s, text: clean } : s)) : tr.segments.filter((s) => s.id !== segment)
  return putTranscript(p, { ...tr, segments })
}

/** Corrects how some of the words of a segment (by number) are written: what a line shows after cuts can be a part of the segment. */
export function correctWords(p: Project, media: string, segment: string, which: number[], text: string): Project {
  const tr = p.transcripts?.[media]
  const seg = tr?.segments.find((s) => s.id === segment)
  if (!tr || !seg?.words || !which.length) return p
  const some = new Set(which)
  const first = seg.words.findIndex((_, i) => some.has(i))
  const fresh = respell(seg.words.filter((_, i) => some.has(i)), text)
  const words = [...seg.words.slice(0, first), ...fresh, ...seg.words.slice(first).filter((_, i) => !some.has(i + first))].sort((a, b) => a.a - b.a)
  const segments = words.length ? tr.segments.map((s) => (s.id === segment ? { ...s, words, text: written(words) } : s)) : tr.segments.filter((s) => s.id !== segment)
  return putTranscript(p, { ...tr, segments })
}

/** Takes words (by number) out of the transcript only. They are still said. */
export function hideWords(p: Project, media: string, segment: string, which: number[]): Project {
  const tr = p.transcripts?.[media]
  if (!tr) return p
  const some = new Set(which)
  return putTranscript(p, {
    ...tr,
    segments: tr.segments.map((s) => {
      if (s.id !== segment || !s.words) return s
      const words = s.words.map((w, i): Word => (some.has(i) ? { ...w, off: true } : w))
      return { ...s, words, text: written(words) }
    })
  })
}

/**
 * The words that can't be heard any more, because they were taken out with the background noise (from, to in seconds, as in `silenced`), disappear from the
 * transcript of that sound; all others are there (again).
 */
export function withoutSilent(p: Project, media: string, silent: Array<[number, number]>): Project {
  const tr = p.transcripts?.[media]
  const gone = new Set(silent.map(([a, b]) => `${a} ${b}`))
  if (!tr || !tr.segments.some((s) => s.words?.some((w) => !!w.tv !== gone.has(`${w.a} ${w.b}`)))) return p
  const next = putTranscript(p, {
    ...tr,
    segments: tr.segments.map((s) => {
      if (!s.words?.some((w) => !!w.tv !== gone.has(`${w.a} ${w.b}`))) return s
      const words = s.words.map(({ tv: _, ...w }): Word => (gone.has(`${w.a} ${w.b}`) ? { ...w, tv: true } : w))
      return { ...s, words, text: written(words) }
    })
  })
  // (what stands on the picture follows)
  return hasCaptions(p) ? withCaptions(next) : next
}

// ---------- files ----------

const pad = (n: number, w = 2): string => String(Math.floor(n)).padStart(w, '0')

/** 00:01:02,345 (subtitles) or 00:01:02.345 (web video). */
export function stamp(sec: number, sep: ',' | '.'): string {
  const ms = Math.max(0, Math.round(sec * 1000))
  return `${pad(ms / 3600000)}:${pad((ms % 3600000) / 60000)}:${pad((ms % 60000) / 1000)}${sep}${pad(ms % 1000, 3)}`
}

/** Minutes and seconds for the list in the panel (1:05, 12:30, or 1:02:03 for long videos). */
export function clock(sec: number): string {
  const s = Math.max(0, Math.floor(sec))
  return s >= 3600 ? `${Math.floor(s / 3600)}:${pad((s % 3600) / 60)}:${pad(s % 60)}` : `${Math.floor(s / 60)}:${pad(s % 60)}`
}

/** Lines no longer than the gap before the next one, so two subtitles never show together. */
function spaced(lines: Line[]): Line[] {
  return lines.map((l, i) => {
    const next = lines[i + 1]
    return next && l.end > next.start ? { ...l, end: Math.max(l.start + 0.1, next.start) } : l
  })
}

export function toSrt(lines: Line[]): string {
  return spaced(lines).map((l, i) => `${i + 1}\n${stamp(l.start, ',')} --> ${stamp(l.end, ',')}\n${l.text}\n`).join('\n')
}

export function toVtt(lines: Line[]): string {
  return `WEBVTT\n\n${spaced(lines).map((l) => `${stamp(l.start, '.')} --> ${stamp(l.end, '.')}\n${l.text}\n`).join('\n')}`
}

/** Plain text: one line per sentence, no times. */
export function toText(lines: Line[]): string {
  return `${lines.map((l) => l.text).join('\n')}\n`
}

// ---------- captions on the picture ----------

/** A segment cut into pieces short enough for two lines on screen, each with its share of the time. */
export function chunkLine(l: Pick<Line, 'start' | 'end' | 'text' | 'words'>, maxChars = 84): Array<{ start: number; end: number; text: string }> {
  if (l.words) {
    // every piece when its words are heard; it stays until the next one, or for a moment when there is a pause
    const said = l.words.filter(isWritten)
    const texts = l.text.split(' ')
    if (texts.length === said.length) {
      const out: Array<{ start: number; end: number; text: string }> = []
      said.forEach((w, i) => {
        const last = out[out.length - 1]
        if (last && last.text.length + 1 + texts[i].length <= maxChars && w.start - last.end < 1.5) {
          last.text += ` ${texts[i]}`
          last.end = w.end
        } else out.push({ start: w.start, end: w.end, text: texts[i] })
      })
      out.forEach((x, i) => (x.end = Math.min(x.end + 0.5, out[i + 1]?.start ?? Math.max(x.end, l.end))))
      return out
    }
  }
  const words = l.text.split(/\s+/).filter(Boolean)
  const pieces: string[] = []
  let cur = ''
  for (const w of words) {
    if (cur && cur.length + 1 + w.length > maxChars) {
      pieces.push(cur)
      cur = w
    } else cur = cur ? `${cur} ${w}` : w
  }
  if (cur) pieces.push(cur)
  if (pieces.length <= 1) return [{ ...l, text: pieces[0] ?? l.text }]
  const total = pieces.reduce((n, x) => n + x.length, 0)
  let at = l.start
  return pieces.map((text, i) => {
    const end = i === pieces.length - 1 ? l.end : at + ((l.end - l.start) * text.length) / total
    const piece = { start: at, end, text }
    at = end
    return piece
  })
}

/** How big the captions are, in 1080p pixels, and how far from the bottom they sit. */
export const CAPTION_SIZE = 40

/** The captions as comments (plain text on a dark bar, near the bottom), one per stretch of speech: they can be moved, restyled and deleted like any comment. */
export function captionOverlays(lines: Line[]): TextOverlay[] {
  const out: TextOverlay[] = []
  for (const l of spaced(lines)) {
    for (const c of chunkLine(l)) {
      const rows = c.text.length > 62 ? 2 : 1
      const h = (rows * CAPTION_SIZE * 1.3 + CAPTION_SIZE * 0.2) / 1080
      out.push({
        id: newId('o'), kind: 'text', start: c.start, end: Math.max(c.end, c.start + 0.3), fade: false, caption: true, x: 0.1, y: Math.max(0, 0.95 - h), w: 0.8, text: c.text,
        size: CAPTION_SIZE, color: '#ffffff', bg: 'rgba(0,0,0,0.62)', font: 'sans', align: 'center', tx: 0.5, ty: 0.5
      })
    }
  }
  return out
}

/** Puts the transcript on the picture as captions (any captions made earlier are replaced, by ones that look like them; the person's own comments stay). */
export function withCaptions(p: Project): Project {
  const kept: Overlay[] = p.overlays.filter((o) => !o.caption)
  const old = p.overlays.find((o): o is TextOverlay => !!o.caption && o.kind === 'text')
  const look = old && { size: old.size, color: old.color, bg: old.bg, font: old.font, align: old.align, x: old.x, w: old.w }
  // (moved up or down: that too, measured from the bottom, as a caption of two rows is higher)
  const low = old ? old.y + captionHeight(old.text, old.size) : 0.95
  const fresh = captionOverlays(spokenLines(p)).map((o) => (look ? { ...o, ...look, y: Math.max(0, low - captionHeight(o.text, look.size)) } : o))
  return tidy({ ...p, overlays: [...kept, ...fresh] })
}

const captionHeight = (text: string, size: number): number => ((text.length > 62 ? 2 : 1) * size * 1.3 + size * 0.2) / 1080

export const hasCaptions = (p: Project): boolean => p.overlays.some((o) => o.caption)
export const withoutCaptions = (p: Project): Project => ({ ...p, overlays: p.overlays.filter((o) => !o.caption) })

/** The sound file a clip or sound plays right now (the key of its transcript), or null when it plays none. */
export function mediaOfPiece(p: Project, id: string): string | null {
  return speechUses(p).find((u) => u.owner === id)?.media ?? null
}
