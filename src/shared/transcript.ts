import {
  clipLength, clipTrack, newId, RECORDING_MIC, RECORDING_PC, soundOn, tidy,
  type Overlay, type Project, type TextOverlay
} from './project.ts'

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
}

export interface Transcript {
  /** The sound file this is of: 'recording', 'recording-mic', 'recording-pc', 'camera', or the id of a file the person added. */
  media: string
  /** The language it was heard in (a code such as "en"), or '' when unknown. */
  language: string
  /** When it was made. */
  made: number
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
  for (const s of p.sounds) if (soundOn(p, s.track)) out.push({ media: s.media, from: s.offset, start: s.start, length: s.length, speed: s.speed, owner: s.id })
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
  text: string
}

/** Every line of every transcript whose sound plays in the video, in order of time, placed where it is heard. */
export function transcriptLines(p: Project): Line[] {
  const out: Line[] = []
  const used = new Map<string, number>()
  for (const u of speechUses(p)) {
    const tr = p.transcripts?.[u.media]
    if (!tr) continue
    const to = u.from + u.length * u.speed
    for (const seg of tr.segments) {
      const mid = (seg.start + seg.end) / 2
      if (mid < u.from || mid >= to || !seg.text.trim()) continue
      const at = (t: number): number => Math.min(u.start + u.length, Math.max(u.start, u.start + (t - u.from) / u.speed))
      const n = used.get(seg.id) ?? 0
      used.set(seg.id, n + 1)
      out.push({ id: n ? `${seg.id}#${n}` : seg.id, segment: seg.id, media: u.media, start: at(seg.start), end: Math.max(at(seg.start) + 0.1, at(seg.end)), text: seg.text.trim() })
    }
  }
  return out.sort((a, b) => a.start - b.start || a.end - b.end)
}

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
  const segments = clean ? tr.segments.map((s) => (s.id === segment ? { ...s, text: clean } : s)) : tr.segments.filter((s) => s.id !== segment)
  return putTranscript(p, { ...tr, segments })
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
export function chunkLine(l: { start: number; end: number; text: string }, maxChars = 84): Array<{ start: number; end: number; text: string }> {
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

/** Puts the transcript on the picture as captions (any captions made earlier are replaced; the person's own comments stay). */
export function withCaptions(p: Project): Project {
  const kept: Overlay[] = p.overlays.filter((o) => !o.caption)
  return tidy({ ...p, overlays: [...kept, ...captionOverlays(transcriptLines(p))] })
}

export const hasCaptions = (p: Project): boolean => p.overlays.some((o) => o.caption)
export const withoutCaptions = (p: Project): Project => ({ ...p, overlays: p.overlays.filter((o) => !o.caption) })

/** The sound file a clip or sound plays right now (the key of its transcript), or null when it plays none. */
export function mediaOfPiece(p: Project, id: string): string | null {
  return speechUses(p).find((u) => u.owner === id)?.media ?? null
}
