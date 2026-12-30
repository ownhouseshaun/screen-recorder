import { clipEnd, isFloating, layerOf, soundEnd, trackById, type Clip, type Overlay, type Project, type Sound, type Track } from './project.ts'

/**
 * Short names for everything on the timeline, so the AI helper can say what it means: P1 is a piece, S1 a sound, M1 something on the picture, F1 a file that was
 * added, T1 a row. They are worked out from the project alone, so the description that is sent and the check of the answer give the same names to the same things.
 */

/** A file the person added (or had made), whether it is used or not. */
export interface AddedFile {
  id: string
  name: string
  kind: 'video' | 'image' | 'audio'
  /** Seconds; 0 for a picture. */
  duration: number
  width: number
  height: number
  hasAudio: boolean
}

export interface Names {
  pieces: Map<string, Clip>
  sounds: Map<string, Sound>
  marks: Map<string, Overlay>
  files: Map<string, AddedFile>
  rows: Map<string, Track>
}

const named = <T>(letter: string, list: T[]): Map<string, T> => new Map(list.map((x, i) => [`${letter}${i + 1}`, x]))

/** Something the person (or an earlier plan) put on the picture; captions and shortcuts are spoken of together. */
export const isMark = (o: Overlay): boolean => !o.caption && !o.keys

export function nameThings(p: Project, files: AddedFile[] = []): Names {
  return {
    pieces: named('P', [...p.clips].sort((a, b) => a.start - b.start || layerOf(p, a.track) - layerOf(p, b.track))),
    sounds: named('S', [...p.sounds].sort((a, b) => a.start - b.start)),
    marks: named('M', p.overlays.filter(isMark).sort((a, b) => a.start - b.start)),
    files: named('F', files),
    rows: named('T', p.tracks)
  }
}

const r1 = (n: number): string => (Math.round(n * 10) / 10).toString()
const pc = (n: number): string => `${Math.round(n * 100)}%`

export const kindOfPiece = (c: Clip): string => (c.card ? 'title card' : c.frozen ? 'freeze frame' : isFloating(c) || c.media === 'camera' ? 'face camera' : c.kind === 'recording' ? 'screen recording' : c.kind === 'image' ? 'picture' : c.kind)

export const KIND_OF_MARK: Record<Overlay['kind'], string> = {
  bubble: 'speech bubble', note: 'sticky note', text: 'text', arrow: 'arrow', box: 'outline', step: 'numbered step', spotlight: 'spotlight', blur: 'hidden part', zoom: 'zoom'
}

/** What the AI is told about a piece. */
export function pieceLine(p: Project, name: string, c: Clip): string {
  const more = [
    c.speed !== 1 && `speed ${r1(c.speed)}x`,
    c.box.w < 0.999 && `small window, ${pc(c.box.w)} wide`,
    c.hasAudio && c.volume !== 1 && `volume ${pc(c.volume)}`,
    c.fadeIn.dur > 0 && `fades in ${r1(c.fadeIn.dur)} s`,
    c.fadeOut.dur > 0 && `fades out ${r1(c.fadeOut.dur)} s`
  ].filter(Boolean)
  const title = c.card ? `"${c.card.title.slice(0, 80)}"${c.card.subtitle ? ` / "${c.card.subtitle.slice(0, 80)}"` : ''}` : `"${c.name}"`
  return `- ${name} ${kindOfPiece(c)} ${title} on ${trackById(p, c.track)?.name ?? 'a track'}: ${r1(c.start)}–${r1(clipEnd(c))}${more.length ? `, ${more.join(', ')}` : ''}`
}

export function soundLine(name: string, s: Sound): string {
  return `- ${name} "${s.name}" (${s.origin === 'music' ? 'added sound' : 'sound of the video'}): ${r1(s.start)}–${r1(soundEnd(s))}, volume ${pc(s.volume)}${s.duck ? ', quieter while someone speaks' : ''}`
}

export function markLine(name: string, o: Overlay): string {
  const text = 'text' in o ? ` "${o.text.replace(/\s+/g, ' ').slice(0, 80)}"` : o.kind === 'step' ? ` ${o.n}` : ''
  const color = 'color' in o ? `, ${o.color}` : ''
  const at = o.kind === 'arrow' ? `points to ${pc(o.x2)} across, ${pc(o.y2)} down` : `at ${pc(o.x)} across, ${pc(o.y)} down`
  return `- ${name} ${KIND_OF_MARK[o.kind]}${text}: ${r1(o.start)}–${r1(o.end)}, ${at}${color}`
}

export const fileLine = (name: string, f: AddedFile): string =>
  `- ${name} "${f.name}" (${f.kind === 'image' ? `picture, ${f.width}x${f.height}` : `${f.kind === 'audio' ? 'sound' : 'video'}, ${r1(f.duration)} s`})`

export const rowLine = (name: string, t: Track): string => `- ${name} ${t.kind} row "${t.name}"${t.muted ? ', muted' : ''}${t.hidden ? ', hidden' : ''}${t.locked ? ', locked' : ''}`
