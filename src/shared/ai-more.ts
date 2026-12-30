import { autoCount, clicksOnTimeline, remakeAutoZooms, removeAutoZooms, RING_COLOR, type ZoomLevel } from './auto-zoom.ts'
import { BACKDROPS, cleanBackdrop, NEW_BACKDROP, type Backdrop } from './backdrop.ts'
import { isMark, nameThings, type AddedFile, type Names } from './ai-names.ts'
import { withKeys, withoutKeys } from './key-labels.ts'
import {
  activeClips, addAudioTrack, addClip, addSound, addVideoTrack, clipBoxHeight, clipEnd, cleanLook, detachSound, DISSOLVE, envDip, freezeFrame, FULL_BOX, insertClipPushing, insertGap, isFloating, isFree, LOOK_PRESETS, MAX_FREEZE, MAX_SPEED,
  MIN_FREEZE, MIN_SPEED, moveClip, moveSound, moveSpan, newClipBase, newId, patchTrack, removeSpan, setClipSpeed, setSoundSpeed, snapEdge, soundEnd, speedSpan, splitClipAt, totalDuration, trackById, trimClip, trimSound, voiceMedia, windowCorner,
  type CleanSound, type Clip, type ClipShape, type Corner, type Look, type Overlay, type Project, type Sound, type Still, type TextOverlay
} from './project.ts'
import { correctWords, hasCaptions, setSegmentText, transcriptLines, withCaptions, withoutCaptions, withoutSilent, type Line, type LineWord } from './transcript.ts'
import type { Rect } from './types.ts'
import { spansOf } from './word-cuts.ts'
import { isListed } from './words.ts'

/**
 * The steps of the AI helper that do what a person can do by hand beyond the first ones (see ai.ts): adding and making pictures, music, changing, moving and removing what is there,
 * freezing, fading, backgrounds, cropping, sound. Every step is checked here before it is shown, and carried out by the functions the editor's own buttons use.
 */

// ---------- reading values ----------

export const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null)
export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))
export const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '')
/** Positions are kept to four decimals (a hundredth of a pixel on a 4K picture), so 0.2 stays 0.2. */
export const r4 = (v: number): number => Math.round(v * 10000) / 10000
const r2 = (v: number): number => Math.round(v * 100) / 100
const yes = (v: unknown): boolean | null => (typeof v === 'boolean' ? v : v === 'true' || v === 'on' ? true : v === 'false' || v === 'off' ? false : null)

/** 192.4 → "3:12", 7 → "0:07". */
export function clockText(sec: number): string {
  const s = Math.max(0, Math.round(sec))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
const secs = (n: number): string => `${Math.round(n * 10) / 10} s`
const span = (a: number, b: number): string => `${clockText(a)} – ${clockText(b)}`
const short = (t: string, most = 40): string => (t.length > most ? `${t.slice(0, most - 1)}…` : t)

const COLORS: Record<string, string> = {
  white: '#ffffff', black: '#111827', red: '#ef4444', orange: '#f97316', yellow: '#fde047', green: '#22c55e', blue: '#3b82f6', purple: '#8b5cf6', pink: '#ec4899', grey: '#6b7280', gray: '#6b7280', brown: '#92400e',
  navy: '#1e3a8a', teal: '#14b8a6', gold: '#eab308'
}
/** A colour as the AI wrote it, as #rrggbb; null when it is none. */
export function colorOf(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const t = v.trim().toLowerCase()
  if (/^#[0-9a-f]{6}$/.test(t)) return t
  if (/^#[0-9a-f]{3}$/.test(t)) return `#${[...t.slice(1)].map((c) => c + c).join('')}`
  return COLORS[t] ?? null
}

export const SPOTS = ['top-left', 'top', 'top-right', 'left', 'middle', 'right', 'bottom-left', 'bottom', 'bottom-right'] as const
export type Spot = (typeof SPOTS)[number]
const spotOf = (v: unknown): Spot | null => {
  const t = typeof v === 'string' ? v.trim().toLowerCase().replace(/[\s_]+/g, '-').replace('center', 'middle').replace('centre', 'middle') : ''
  const same = t === 'middle-left' || t === 'left-middle' ? 'left' : t === 'middle-right' || t === 'right-middle' ? 'right' : t === 'top-middle' ? 'top' : t === 'bottom-middle' ? 'bottom' : t
  return (SPOTS as readonly string[]).includes(same) ? (same as Spot) : null
}
/** The top left corner of something w × h (parts of the picture) that sits in this spot, with a small margin. */
export function placeAt(spot: Spot, w: number, h: number, margin = 0.04): { x: number; y: number } {
  const x = spot.endsWith('left') ? margin : spot.endsWith('right') ? 1 - w - margin : (1 - w) / 2
  const y = spot.startsWith('top') ? margin * 1.5 : spot.startsWith('bottom') ? 1 - h - margin * 1.5 : (1 - h) / 2
  return { x: r4(clamp(x, 0, Math.max(0, 1 - w))), y: r4(clamp(y, 0, Math.max(0, 1 - h))) }
}

// ---------- the steps ----------

/** Where something goes in the picture: all of it, or a window that wide in a spot. */
export type Size = { full: true } | { w: number; spot: Spot }

export interface MarkPatch {
  text?: string
  color?: string
  /** '' takes it away. */
  bg?: string
  size?: number
  font?: string
  align?: 'left' | 'center'
  style?: 'bubble' | 'note' | 'text'
  spot?: Spot
  x?: number
  y?: number
  from?: number
  to?: number
  /** Thickness of an arrow or an outline. */
  width?: number
  hide?: 'blur' | 'pixelate'
}

export interface CardPatch {
  title?: string
  subtitle?: string
  color?: string
  bg?: [string, string]
  font?: string
  align?: 'left' | 'center'
}

export interface CaptionStyle {
  size?: number
  color?: string
  bg?: string
  font?: string
  where?: 'top' | 'bottom'
}

export type MoreAction =
  | { op: 'picture'; prompt: string; shape: PictureShape; at: number; seconds: number; size: Size; push: boolean }
  | { op: 'add'; media: string | null; name: string; at: number; seconds: number | null; size: Size; push: boolean }
  | { op: 'music'; media: string | null; name: string; from: number; to: number | null; volume: number; duck: boolean; loop: boolean }
  | { op: 'change'; marks: string[]; cards: string[]; captions: boolean; patch: MarkPatch; card: CardPatch; style: CaptionStyle }
  | { op: 'length'; clips: string[]; seconds: number }
  | { op: 'remove'; marks: string[]; clips: string[]; sounds: string[]; captions: boolean; keys: boolean }
  | { op: 'move'; kind: 'mark' | 'clip' | 'sound'; id: string; to: number; own: boolean }
  | { op: 'copy'; kind: 'mark' | 'clip' | 'sound'; id: string; to: number }
  | { op: 'trim'; kind: 'clip' | 'sound'; id: string; from: number; to: number }
  | { op: 'freeze'; at: number; seconds: number; clip: string; media: string; source: number }
  | { op: 'part_speed'; from: number; to: number; speed: number }
  | { op: 'piece_speed'; clips: string[]; sounds: string[]; speed: number }
  | { op: 'fade'; clips: string[]; sounds: string[]; fadeIn: number | null; fadeOut: number | null; color: string }
  | { op: 'cut_words' }
  | { op: 'fix_words'; wrong: string; right: string }
  | { op: 'volume'; clips: string[]; sounds: string[]; level: number; from: number | null; to: number | null }
  | { op: 'noise'; how: CleanSound | null; media: string[] }
  | { op: 'source'; clips: string[]; use: 'mix' | 'pc' | 'mic' | 'none' }
  | { op: 'separate'; clip: string }
  | { op: 'row'; row: string; muted?: boolean; hidden?: boolean }
  | { op: 'background'; backdrop: Backdrop | null }
  | { op: 'crop'; crop: Rect | null; shape: string }
  | { op: 'window'; clips: string[]; size?: number; full?: boolean; spot?: Corner; shape?: ClipShape; border?: boolean; hidden?: boolean; from: number | null; to: number | null }
  | { op: 'rings'; on: boolean; color: string | null }
  | { op: 'auto_zoom'; on: boolean; level: ZoomLevel; every: boolean }
  | { op: 'shortcuts'; on: boolean; where: 'top' | 'bottom' }
  | { op: 'open'; what: 'upright' | 'guide' }

export const MORE_OPS: ReadonlySet<string> = new Set<MoreAction['op']>([
  'picture', 'add', 'music', 'change', 'length', 'remove', 'move', 'copy', 'trim', 'freeze', 'part_speed', 'piece_speed', 'fade', 'cut_words', 'fix_words', 'volume', 'noise', 'source', 'separate', 'row', 'background', 'crop',
  'window', 'rings', 'auto_zoom', 'shortcuts', 'open'
])
export const isMore = (a: { op: string }): a is MoreAction => MORE_OPS.has(a.op)

export type PictureShape = 'wide' | 'square' | 'tall'

/** What the check may use besides the project. */
export interface MoreContext {
  duration: number
  aspect: number
  fonts: string[]
  files: AddedFile[]
  /** Can new pictures be made with what is set up? If not, why not. */
  noPictures?: string
}

export interface Found {
  action: MoreAction
  title: string
  tag?: string
  needs?: string
  /** What the person can do about `needs`. */
  help?: 'transcript' | 'picture' | 'music' | 'file'
  spans?: Array<[number, number]>
  saves?: number
}
export type Check = Found | { note: string }

/** (the same words as in ai.ts) */
const NEEDS_WORDS = 'Needs the transcript first (what is said, written down).'

/** What "of" names: things on the timeline, by their short names or as a group. */
function targets(raw: unknown, p: Project, n: Names): { clips: Clip[]; sounds: Sound[]; marks: Overlay[]; captions: boolean; keys: boolean; lost: string[] } {
  const out = { clips: [] as Clip[], sounds: [] as Sound[], marks: [] as Overlay[], captions: false, keys: false, lost: [] as string[] }
  const list = (Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[,\s]+/) : []).filter((x): x is string => typeof x === 'string' && x.trim() !== '').map((x) => x.trim())
  const marks = p.overlays.filter(isMark)
  const add = <T>(to: T[], some: T[]): boolean => (some.forEach((x) => to.includes(x) || to.push(x)), some.length > 0)
  for (const one of list) {
    const k = one.toUpperCase()
    const w = one.toLowerCase().replace(/[\s-]+/g, '_')
    const clip = n.pieces.get(k)
    const sound = n.sounds.get(k)
    const mark = n.marks.get(k)
    let ok = true
    if (clip) add(out.clips, [clip])
    else if (sound) add(out.sounds, [sound])
    else if (mark) add(out.marks, [mark])
    else if (w === 'captions' || w === 'subtitles') ok = out.captions = hasCaptions(p)
    else if (w === 'shortcuts') ok = out.keys = p.overlays.some((o) => o.keys)
    else if (w === 'video' || w === 'all' || w === 'everything') ok = add(out.clips, p.clips)
    else if (w === 'recording') ok = add(out.clips, p.clips.filter((c) => c.kind === 'recording'))
    else if (w === 'camera' || w === 'face_camera') ok = add(out.clips, cameraClips(p))
    else if (w === 'music') ok = add(out.sounds, p.sounds.filter((s) => s.origin === 'music'))
    else if (w === 'sounds') ok = add(out.sounds, p.sounds)
    else if (w === 'titles') ok = add(out.clips, p.clips.filter((c) => c.card))
    else if (w === 'pictures') ok = add(out.clips, p.clips.filter((c) => c.kind === 'image' && !c.card && !c.frozen))
    else if (w === 'comments') ok = add(out.marks, marks.filter((o) => 'text' in o))
    else if (w === 'marks') ok = add(out.marks, marks)
    else {
      const kind = ({ arrows: 'arrow', boxes: 'box', outlines: 'box', steps: 'step', spotlights: 'spotlight', zooms: 'zoom', blurs: 'blur', hidden: 'blur', bubbles: 'bubble', notes: 'note', texts: 'text' } as Record<string, Overlay['kind']>)[w]
      ok = !!kind && add(out.marks, marks.filter((o) => o.kind === kind))
    }
    if (!ok) out.lost.push(one.slice(0, 40))
  }
  const open = (track: string): boolean => !trackById(p, track)?.locked
  const locked = [...out.clips, ...out.sounds].filter((x) => !open(x.track))
  if (locked.length) out.lost.push(`${locked[0].name} (its row is locked)`)
  out.clips = out.clips.filter((x) => open(x.track))
  out.sounds = out.sounds.filter((x) => open(x.track))
  return out
}

/** The pieces that show the person: the camera, and what sits on the picture like one. */
export const cameraClips = (p: Project): Clip[] => p.clips.filter((c) => c.media === 'camera' || isFloating(c))

/** Is there another piece behind (or in front of) this one all the time? Then nothing is missing when it goes. */
export function isCovered(p: Project, c: Clip, without: ReadonlySet<string> = new Set([c.id])): boolean {
  return holesIn(p.clips.filter((x) => x.id !== c.id && !without.has(x.id)), c.start, clipEnd(c)).length === 0
}

/** The stretches between a and b in which none of these pieces fills the picture (a small window alone, like the face camera, doesn't). */
function holesIn(clips: Clip[], a: number, b: number): Array<[number, number]> {
  const out: Array<[number, number]> = []
  let at = a
  for (const c of clips.filter((x) => !isFloating(x) && x.box.w >= 0.999).sort((x, y) => x.start - y.start)) {
    if (c.start > at + 0.02 && at < b) out.push([at, Math.min(b, c.start)])
    at = Math.max(at, clipEnd(c))
  }
  if (at < b - 0.02) out.push([at, b])
  return out
}

/** What is left empty when these pieces go: it closes. */
export const holesAfter = (p: Project, gone: ReadonlySet<string>): Array<[number, number]> => {
  const left = p.clips.filter((c) => !gone.has(c.id))
  const had = holesIn(p.clips, 0, totalDuration(p))
  return holesIn(left, 0, totalDuration(p)).filter(([a, b]) => !had.some(([x, y]) => a >= x - 0.02 && b <= y + 0.02))
}

/** The piece whose picture a freeze holds at time t: the one in front of the screen, not a small window. The same rule as the editor's own button. */
export function pieceToFreeze(p: Project, t: number): Clip | null {
  const usable = (c: Clip): boolean => {
    const tr = trackById(p, c.track)
    return c.kind !== 'image' && !c.card && t > c.start + 0.1 && t < clipEnd(c) - 0.1 && !!tr && !tr.locked && !tr.hidden
  }
  const showing = activeClips(p, t).filter(usable).reverse()
  return showing.find((c) => !isFloating(c)) ?? showing[0] ?? null
}

const bare = (w: string): string => w.toLowerCase().replace(/[^\p{L}\p{N}']+/gu, '')

/** Everywhere these words are said, one after another. */
export function findWords(lines: Line[], text: string): Array<{ line: Line; words: LineWord[] }> {
  const want = text.split(/\s+/).map(bare).filter(Boolean)
  if (!want.length) return []
  return lines.flatMap((line) => {
    const said = (line.words ?? []).filter((w) => isListed(w) && !w.um && bare(w.w))
    const out: Array<{ line: Line; words: LineWord[] }> = []
    for (let i = 0; i + want.length <= said.length; i++) {
      if (!want.every((w, k) => bare(said[i + k].w) === w)) continue
      out.push({ line, words: said.slice(i, i + want.length) })
      i += want.length - 1
    }
    return out
  })
}

const sizeFrom = (raw: Record<string, unknown>, small: number): Size => {
  const w = num(raw.width)
  const spot = spotOf(raw.spot)
  if (raw.size === 'full' || (raw.size !== 'small' && w === null && !spot)) return { full: true }
  return { w: clamp(w === null ? small : w > 1 ? w / 100 : w, 0.05, 1), spot: spot ?? 'middle' }
}
const sizeText = (s: Size): string => ('full' in s ? '' : `, ${Math.round(s.w * 100)}% wide, ${s.spot === 'middle' ? 'in the middle' : `at the ${s.spot.replace('-', ' ')}`}`)

/** When something is shown, held inside the video. "end" is after everything. */
function when(raw: unknown, D: number, or: number): number {
  if (raw === 'start') return 0
  if (raw === 'end') return D
  return clamp(num(raw) ?? or, 0, D)
}

const fontOf = (v: unknown, ctx: MoreContext): string | null => {
  const t = str(v, 60).toLowerCase()
  return t ? (ctx.fonts.find((f) => f.toLowerCase() === t) ?? null) : null
}

function cardBg(raw: Record<string, unknown>): [string, string] | undefined {
  const list = (Array.isArray(raw.background) ? raw.background : [raw.background]).map(colorOf).filter((c): c is string => !!c)
  return list.length ? [list[0], list[1] ?? list[0]] : undefined
}

/** Checks one of the steps of this file. Null: it is none of them. */
export function checkMore(op: string, raw: Record<string, unknown>, p: Project, ctx: MoreContext): Check | null {
  const D = ctx.duration
  const n = nameThings(p, ctx.files)
  const of = targets(raw.of, p, n)
  const nothing = (what: string): Check => ({ note: of.lost.length ? `${what} was left out: there is no “${of.lost[0]}” in this video.` : `${what} did not say what it is about, so it was left out.` })
  const said = (list: unknown[], one: string, many: string): string => (list.length === 1 ? one : `${list.length} ${many}`)

  switch (op) {
    case 'picture': {
      const prompt = str(raw.prompt, 1500)
      if (!prompt) return { note: 'A picture had no description, so it was left out.' }
      const size = sizeFrom(raw, 0.35)
      const asked = raw.shape
      const shape: PictureShape = asked === 'square' || asked === 'tall' || asked === 'wide' ? asked : 'full' in size ? (ctx.aspect > 1.2 ? 'wide' : ctx.aspect < 0.85 ? 'tall' : 'square') : 'square'
      const at = when(raw.at, D, 0)
      const seconds = clamp(num(raw.seconds) ?? 3, 0.5, 60)
      const push = 'full' in size && yes(raw.over) !== true
      return {
        action: { op: 'picture', prompt, shape, at, seconds, size, push }, title: `New picture ${at <= 0 ? 'at the start' : at >= D ? 'at the end' : `at ${clockText(at)}`} (${secs(seconds)}${sizeText(size)}): “${short(prompt, 90)}”`, tag: 'new picture',
        needs: ctx.noPictures ?? 'Not made yet.', ...(ctx.noPictures ? {} : { help: 'picture' as const })
      }
    }
    case 'add': {
      const file = n.files.get(str(raw.file, 12).toUpperCase())
      if (file?.kind === 'audio') return checkMore('music', raw, p, ctx)
      const name = file?.name ?? (str(raw.name, 60) || 'a picture or video')
      const size = sizeFrom(raw, 0.3)
      const at = when(raw.at, D, 0)
      const asked = num(raw.seconds)
      const seconds = asked === null ? null : clamp(asked, 0.5, 600)
      const push = 'full' in size && yes(raw.over) !== true
      return {
        action: { op: 'add', media: file?.id ?? null, name, at, seconds, size, push }, title: `Add ${file ? `“${short(file.name)}”` : name} ${at <= 0 ? 'at the start' : at >= D ? 'at the end' : `at ${clockText(at)}`}${seconds ? ` (${secs(seconds)})` : ''}${sizeText(size)}`, tag: file ? short(file.name, 24) : 'your file',
        ...(file ? {} : { needs: 'Choose the picture or video on your computer.', help: 'file' as const })
      }
    }
    case 'music': {
      const file = n.files.get(str(raw.file, 12).toUpperCase())
      if (file && !file.hasAudio && file.kind !== 'audio') return { note: `“${short(file.name)}” has no sound, so it can't be the music.` }
      const from = when(raw.from ?? raw.at, D, 0)
      const end = num(raw.to)
      const to = end === null || end >= D - 0.05 ? null : Math.max(from + 0.5, end)
      const volume = levelOf(raw.volume) ?? 0.4
      const duck = yes(raw.quieter) ?? p.clips.some((c) => c.kind !== 'image' && c.hasAudio)
      return {
        action: { op: 'music', media: file?.id ?? null, name: file?.name ?? 'music', from, to, volume, duck, loop: yes(raw.repeat) ?? true },
        title: `Put ${file ? `“${short(file.name)}”` : 'your music'} under the video${from > 0 || to !== null ? ` (${span(from, to ?? D)})` : ''}, ${Math.round(volume * 100)}% loud${duck ? ', quieter while someone speaks' : ''}`, tag: 'music',
        ...(file ? {} : { needs: 'Choose the music on your computer.', help: 'music' as const })
      }
    }
    case 'change': {
      const cards = of.clips.filter((c) => c.card)
      const still = of.clips.filter((c) => c.kind === 'image' && !cards.includes(c))
      const seconds = num(raw.seconds)
      const text = str(raw.text, 200)
      const color = colorOf(raw.color)
      const bgNone = raw.background === 'none' || raw.background === ''
      const bg = bgNone ? '' : colorOf(Array.isArray(raw.background) ? raw.background[0] : raw.background)
      const font = fontOf(raw.font, ctx)
      const size = num(raw.size)
      const align = raw.align === 'left' ? 'left' as const : raw.align === 'center' || raw.align === 'centre' ? 'center' as const : null
      const from = num(raw.from)
      const to = num(raw.to)
      const spot = spotOf(raw.spot)
      const style = raw.style === 'bubble' || raw.style === 'note' || raw.style === 'text' ? raw.style : null
      const patch: MarkPatch = {
        ...(text ? { text } : {}), ...(color ? { color } : {}), ...(bg !== null ? { bg } : {}), ...(size !== null ? { size: clamp(size, 14, 140) } : {}), ...(font ? { font } : {}), ...(align ? { align } : {}), ...(style ? { style } : {}), ...(spot ? { spot } : {}),
        ...(num(raw.x) !== null ? { x: clamp(num(raw.x)! / 100, 0, 1) } : {}), ...(num(raw.y) !== null ? { y: clamp(num(raw.y)! / 100, 0, 1) } : {}), ...(from !== null ? { from: clamp(from, 0, D) } : {}), ...(to !== null ? { to: clamp(to, 0, D) } : {}),
        ...(num(raw.thickness) !== null ? { width: clamp(num(raw.thickness)!, 2, 24) } : {}), ...(raw.hide_with === 'blur' || raw.hide_with === 'pixelate' ? { hide: raw.hide_with } : {})
      }
      const both = cardBg(raw)
      const card: CardPatch = { ...(text ? { title: text } : {}), ...(typeof raw.subtitle === 'string' ? { subtitle: str(raw.subtitle, 120) } : {}), ...(color ? { color } : {}), ...(both ? { bg: both } : {}), ...(font ? { font } : {}), ...(align ? { align } : {}) }
      const caption: CaptionStyle = captionStyle(raw, ctx)
      const does = [
        text && `the words “${short(text, 30)}”`, 'subtitle' in card && 'the line underneath', color && 'the colour', bg !== null && (bg ? 'the background' : 'no background'), size !== null && 'the size', font && `the font ${font}`, (spot || patch.x !== undefined || patch.y !== undefined) && 'the place',
        (from !== null || to !== null) && 'when it is shown', style && `a ${style === 'text' ? 'plain text' : style === 'note' ? 'sticky note' : 'speech bubble'}`, align && 'the alignment', patch.width !== undefined && 'the thickness', patch.hide && 'how it is hidden'
      ].filter(Boolean)
      const who = [of.marks.length ? said(of.marks, nameOf(of.marks[0]), 'things on the picture') : '', cards.length ? said(cards, `the title “${short(cards[0].card!.title, 30)}”`, 'titles') : '', of.captions ? 'the captions' : ''].filter(Boolean).join(' and ')
      if (seconds !== null && (cards.length || still.length) && !does.length) {
        const s = clamp(seconds, 0.5, 600)
        return { action: { op: 'length', clips: [...cards, ...still].map((c) => c.id), seconds: s }, title: `Show ${said([...cards, ...still], cards.length ? `the title “${short(cards[0].card!.title, 30)}”` : `“${short(still[0].name)}”`, 'pieces')} for ${secs(s)}` }
      }
      if (!who) return nothing('A change')
      if (!does.length) return { note: `A change to ${who} did not say what should be different, so it was left out.` }
      return { action: { op: 'change', marks: of.marks.map((o) => o.id), cards: cards.map((c) => c.id), captions: of.captions, patch, card, style: caption }, title: `Change ${who}: ${does.join(', ')}` }
    }
    case 'remove': {
      const clips = of.clips
      if (clips.length && clips.length >= p.clips.length) return { note: 'That would remove the whole video, so it was left out.' }
      if (!clips.length && !of.sounds.length && !of.marks.length && !of.captions && !of.keys) return nothing('Something to remove')
      const spans = holesAfter(p, new Set(clips.map((c) => c.id)))
      const saves = spans.reduce((m, [a, b]) => m + b - a, 0)
      if (clips.length && D - saves < 0.5) return { note: 'That would remove the whole video, so it was left out.' }
      const what = [
        clips.length && said(clips, clips[0].card ? `the title “${short(clips[0].card.title, 30)}”` : `“${short(clips[0].name)}” (${span(clips[0].start, clipEnd(clips[0]))})`, 'pieces'),
        of.sounds.length && said(of.sounds, `the sound “${short(of.sounds[0].name)}”`, 'sounds'), of.marks.length && said(of.marks, nameOf(of.marks[0]), 'things on the picture'), of.captions && 'the captions', of.keys && 'the shortcuts'
      ].filter(Boolean).join(', ')
      return {
        action: { op: 'remove', marks: of.marks.map((o) => o.id), clips: clips.map((c) => c.id), sounds: of.sounds.map((s) => s.id), captions: of.captions, keys: of.keys }, title: `Remove ${what}${saves >= 0.5 ? ` (saves ${secs(saves)})` : ''}`,
        ...(spans.length ? { spans, saves } : {})
      }
    }
    case 'move':
    case 'copy': {
      const one = of.marks[0] ?? of.clips[0] ?? of.sounds[0]
      const to = raw.to === 'start' ? 0 : raw.to === 'end' ? D : num(raw.to ?? raw.at)
      if (!one) return nothing(op === 'move' ? 'A move' : 'A copy')
      if (to === null) return { note: `${op === 'move' ? 'A move' : 'A copy'} did not say where to, so it was left out.` }
      const kind = of.marks[0] ? 'mark' as const : of.clips[0] ? 'clip' as const : 'sound' as const
      const what = kind === 'mark' ? nameOf(of.marks[0]) : kind === 'clip' && of.clips[0].card ? `the title “${short(of.clips[0].card!.title, 30)}”` : `“${short((of.clips[0] ?? of.sounds[0]).name)}”`
      const at = clamp(to, 0, D)
      const where = at <= 0 ? 'to the start' : at >= D ? 'to the end' : `to ${clockText(at)}`
      if (op === 'copy') return { action: { op, kind, id: one.id, to: at }, title: `Copy ${what} ${where}` }
      return { action: { op, kind, id: one.id, to: at, own: kind === 'clip' && !isCovered(p, of.clips[0]) }, title: `Move ${what} ${where}` }
    }
    case 'trim': {
      const one = of.clips[0] ?? of.sounds[0]
      if (!one) return nothing('A trim')
      const end = of.clips[0] ? clipEnd(of.clips[0]) : soundEnd(of.sounds[0])
      const from = clamp(num(raw.from) ?? one.start, 0, D)
      const to = clamp(num(raw.to) ?? end, 0, D)
      if (to - from < 0.2) return { note: 'A trim left nothing over, so it was left out.' }
      return { action: { op: 'trim', kind: of.clips[0] ? 'clip' : 'sound', id: one.id, from, to }, title: `Play “${short(one.name)}” only from ${clockText(from)} to ${clockText(to)}` }
    }
    case 'freeze': {
      const at = num(raw.at)
      if (at === null) return { note: 'A freeze did not say when, so it was left out.' }
      // (right at an edge there is nothing to hold: a moment further in shows the same)
      const near = [at, at - 0.15, at + 0.15, at - 0.3, at + 0.3].map((t) => clamp(t, 0, D)).find((t) => pieceToFreeze(p, t))
      const c = near === undefined ? null : pieceToFreeze(p, near)
      if (near === undefined || !c) return { note: `At ${clockText(at)} there is no video that can be held still, so that was left out.` }
      const seconds = clamp(num(raw.seconds) ?? 2, MIN_FREEZE, MAX_FREEZE)
      return { action: { op: 'freeze', at: near, seconds, clip: c.id, media: c.kind === 'recording' ? 'recording' : c.media, source: c.in + (near - c.start) * c.speed }, title: `Hold the picture at ${clockText(near)} for ${secs(seconds)}`, tag: 'freeze' }
    }
    case 'part_speed': {
      const speed = num(raw.speed)
      const [a, b] = [num(raw.from), num(raw.to)]
      if (speed === null || a === null || b === null) return { note: 'A change of speed had no times or no speed, so it was left out.' }
      const k = clamp(speed, MIN_SPEED, MAX_SPEED)
      const [from, to] = [clamp(Math.min(a, b), 0, D), clamp(Math.max(a, b), 0, D)]
      if (to - from < 0.3) return { note: 'A change of speed was outside the video, so it was left out.' }
      return { action: { op, from, to, speed: k }, title: `Play ${span(from, to)} at ${r2(k)}× speed`, tag: `${r2(k)}×` }
    }
    case 'piece_speed': {
      const speed = num(raw.speed)
      if (speed === null) return { note: 'A change of speed did not say how fast, so it was left out.' }
      if (!of.clips.length && !of.sounds.length) return nothing('A change of speed')
      const k = clamp(speed, MIN_SPEED, MAX_SPEED)
      return { action: { op, clips: of.clips.map((c) => c.id), sounds: of.sounds.map((s) => s.id), speed: k }, title: `Play ${said([...of.clips, ...of.sounds], `“${short((of.clips[0] ?? of.sounds[0]).name)}”`, 'pieces')} at ${r2(k)}× speed` }
    }
    case 'fade': {
      const whole = raw.of === undefined || raw.of === 'video' || raw.of === 'all'
      const [a, b] = [num(raw.in), num(raw.out)]
      if (a === null && b === null) return { note: 'A fade had no length, so it was left out.' }
      const [fadeIn, fadeOut] = [a === null ? null : clamp(a, 0, 8), b === null ? null : clamp(b, 0, 8)]
      const color = raw.color === 'dissolve' ? DISSOLVE : (colorOf(raw.color) ?? '#000000')
      const words = [fadeIn !== null && (fadeIn ? `in over ${secs(fadeIn)}` : 'not in'), fadeOut !== null && (fadeOut ? `out over ${secs(fadeOut)}` : 'not out')].filter(Boolean).join(' and ')
      if (whole) return { action: { op, clips: ['*'], sounds: [], fadeIn, fadeOut, color }, title: `Fade the video ${words}` }
      if (!of.clips.length && !of.sounds.length) return nothing('A fade')
      return { action: { op, clips: of.clips.map((c) => c.id), sounds: of.sounds.map((s) => s.id), fadeIn, fadeOut, color }, title: `Fade ${said([...of.clips, ...of.sounds], `“${short((of.clips[0] ?? of.sounds[0]).name)}”`, 'pieces')} ${words}` }
    }
    case 'cut_words': {
      const text = str(raw.text, 200)
      if (!text) return { note: 'Words to cut were not named, so that was left out.' }
      const lines = transcriptLines(p)
      if (!lines.some((l) => l.words)) return { action: { op }, title: `Cut the words “${short(text)}”`, needs: lines.length ? 'This transcript was made before words could be cut: make it again.' : NEEDS_WORDS, help: 'transcript' }
      let hits = findWords(lines, text)
      if (!hits.length) return { note: `“${short(text)}” was not heard in this video, so there is nothing to cut.` }
      const near = num(raw.at)
      if (near !== null || yes(raw.all) === false) hits = [...hits].sort((x, y) => Math.abs(x.words[0].start - (near ?? 0)) - Math.abs(y.words[0].start - (near ?? 0))).slice(0, 1)
      const spans = spansOf(p, hits.flatMap(({ line, words }) => words.map((word) => ({ line, word }))))
      const saves = spans.reduce((m, [a, b]) => m + b - a, 0)
      return { action: { op }, title: `Cut “${short(text)}”${hits.length > 1 ? ` ${hits.length} times` : ` at ${clockText(hits[0].words[0].start)}`} (saves ${secs(Math.max(0.1, saves))})`, spans, saves }
    }
    case 'fix_words': {
      const [wrong, right] = [str(raw.wrong, 100), str(raw.right, 100)]
      if (!wrong || !right) return { note: 'A correction of words was not complete, so it was left out.' }
      const lines = transcriptLines(p)
      if (!lines.length) return { action: { op, wrong, right }, title: `Write “${short(right)}” instead of “${short(wrong)}”`, needs: NEEDS_WORDS, help: 'transcript' }
      const times = timesWritten(p, wrong)
      if (!times) return { note: `“${short(wrong)}” is not in the transcript, so there is nothing to correct.` }
      return { action: { op, wrong, right }, title: `Write “${short(right)}” instead of “${short(wrong)}” in the transcript${times > 1 ? ` (${times} times)` : ''}` }
    }
    case 'volume': {
      const level = levelOf(raw.level ?? raw.volume)
      if (level === null) return { note: 'A change of volume did not say how loud, so it was left out.' }
      const loud = [...of.clips.filter((c) => c.kind !== 'image' && c.hasAudio), ...of.sounds]
      if (!loud.length) return of.clips.length ? { note: 'That piece has no sound, so its volume was left alone.' } : nothing('A change of volume')
      const [a, b] = [num(raw.from), num(raw.to)]
      const part = a !== null || b !== null
      const [from, to] = [clamp(a ?? 0, 0, D), clamp(b ?? D, 0, D)]
      if (part && to - from < 0.2) return { note: 'A change of volume was outside the video, so it was left out.' }
      if (part && level > 1) return { note: 'For a part of the time a sound can only be made softer, not louder than the rest, so that was left out.' }
      const who = said(loud, `“${short(loud[0].name)}”`, 'sounds')
      return {
        action: { op, clips: of.clips.map((c) => c.id), sounds: of.sounds.map((s) => s.id), level, from: part ? from : null, to: part ? to : null },
        title: `${level === 0 ? `Silence ${who}` : `Set ${who} to ${Math.round(level * 100)}% loud`}${part ? ` from ${clockText(from)} to ${clockText(to)}` : ''}`
      }
    }
    case 'noise': {
      const media = voiceMedia(p)
      if (!media.length) return { note: 'There is no recorded voice in this video to take noise out of.' }
      if (yes(raw.on) === false) return p.clean && Object.keys(p.clean).length ? { action: { op, how: null, media }, title: 'Put the background noise back' } : { note: 'The noise was not taken out, so there is nothing to put back.' }
      const how: CleanSound = { level: raw.level === 'strong' ? 'strong' : 'normal', others: yes(raw.others) ?? true }
      return { action: { op, how, media }, title: `Take out the background noise${how.others ? ', and other voices such as a TV' : ''}${how.level === 'strong' ? ' (strong)' : ''}` }
    }
    case 'source': {
      const use = ({ both: 'mix', all: 'mix', microphone: 'mic', mic: 'mic', computer: 'pc', pc: 'pc', none: 'none' } as Record<string, 'mix' | 'mic' | 'pc' | 'none' | undefined>)[str(raw.use, 20).toLowerCase()]
      const clips = (of.clips.length ? of.clips : p.clips).filter((c) => c.kind === 'recording')
      if (!use || !clips.length) return { note: 'Which sound of the recording to use was not clear, so that was left out.' }
      if (!(p.recTracks.pc && p.recTracks.mic) && use !== 'none' && use !== 'mix') return { note: `This recording doesn't hold the ${use === 'mic' ? 'microphone' : 'computer’s sound'} separately, so that was left out.` }
      return { action: { op, clips: clips.map((c) => c.id), use }, title: { mix: 'Use the microphone and the computer’s sound', mic: 'Use only the microphone, not the computer’s sound', pc: 'Use only the computer’s sound, not the microphone', none: 'Use no sound of the recording' }[use] }
    }
    case 'separate': {
      const c = of.clips.find((x) => x.kind !== 'image' && x.hasAudio)
      return c ? { action: { op, clip: c.id }, title: `Separate the sound of “${short(c.name)}”` } : nothing('Separating a sound')
    }
    case 'row': {
      const t = n.rows.get(str(raw.of, 8).toUpperCase())
      const [muted, hidden] = [yes(raw.muted), yes(raw.hidden)]
      if (!t || (muted === null && hidden === null)) return { note: 'A row of the timeline was not named, so that was left out.' }
      const words = [muted !== null && (muted ? 'mute' : 'unmute'), hidden !== null && (hidden ? 'hide' : 'show')].filter(Boolean).join(' and ')
      return { action: { op, row: t.id, ...(muted !== null ? { muted } : {}), ...(hidden !== null ? { hidden } : {}) }, title: `${words[0].toUpperCase()}${words.slice(1)} the row “${t.name}”` }
    }
    case 'background': {
      if (raw.none === true || raw.colors === 'none') return p.backdrop ? { action: { op, backdrop: null }, title: 'Take the background away' } : { note: 'There is no background to take away.' }
      const preset = BACKDROPS.find((b) => b.id === str(raw.preset, 20).toLowerCase())
      const list = (Array.isArray(raw.colors) ? raw.colors : [raw.colors ?? raw.color]).map(colorOf).filter((c): c is string => !!c)
      const colors = preset?.colors ?? (list.length ? ([list[0], list[1] ?? list[0]] as [string, string]) : p.backdrop?.colors ?? BACKDROPS[0].colors)
      const pad = num(raw.space)
      const radius = num(raw.corners)
      const backdrop = cleanBackdrop({ ...NEW_BACKDROP, ...p.backdrop, colors, ...(pad !== null ? { pad: pad > 1 ? pad / 100 : pad } : {}), ...(radius !== null ? { radius } : {}), ...(yes(raw.shadow) !== null ? { shadow: yes(raw.shadow) } : {}) })
      if (!backdrop) return { note: 'A background had no usable colour, so it was left out.' }
      return { action: { op, backdrop }, title: `Put a background round the video (${preset?.name ?? (list.length ? (colors[0] === colors[1] ? colors[0] : `${colors[0]} to ${colors[1]}`) : 'as it is now')}${backdrop.radius ? ', round corners' : ', square corners'}${backdrop.shadow ? ', shadow' : ''})` }
    }
    case 'crop': {
      if (raw.none === true || raw.shape === 'none') return p.crop ? { action: { op, crop: null, shape: '' }, title: 'Take the crop away' } : { note: 'The video is not cropped, so there is nothing to take away.' }
      const now = p.crop ?? { x: 0, y: 0, width: 1, height: 1 }
      const shape = str(raw.shape, 8).replace(/\s*[x/]\s*/, ':')
      const m = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(shape)
      let box: Rect
      if (m && Number(m[1]) > 0 && Number(m[2]) > 0) {
        // (the biggest part of that shape, round the middle or the side that was asked for)
        const ratio = Number(m[1]) / Number(m[2]) / ctx.aspect
        const [w, h] = ratio >= 1 ? [1, 1 / ratio] : [ratio, 1]
        const spot = spotOf(raw.spot) ?? 'middle'
        box = { x: spot.endsWith('left') ? 0 : spot.endsWith('right') ? 1 - w : (1 - w) / 2, y: spot.startsWith('top') ? 0 : spot.startsWith('bottom') ? 1 - h : (1 - h) / 2, width: w, height: h }
      } else {
        const v = [raw.left, raw.top, raw.right, raw.bottom].map((x) => clamp((num(x) ?? 0) / 100, 0, 0.9))
        if (!v.some((x) => x > 0)) return { note: 'A crop did not say what should stay, so it was left out.' }
        box = { x: v[0], y: v[1], width: 1 - v[0] - v[2], height: 1 - v[1] - v[3] }
      }
      if (box.width < 0.1 || box.height < 0.1) return { note: 'A crop left too little of the picture, so it was left out.' }
      const crop = { x: r4(now.x + box.x * now.width), y: r4(now.y + box.y * now.height), width: r4(box.width * now.width), height: r4(box.height * now.height) }
      return { action: { op, crop, shape: m ? shape : '' }, title: m ? `Crop the video to ${shape}` : `Crop the video to ${Math.round(box.width * 100)}% × ${Math.round(box.height * 100)}% of the picture` }
    }
    case 'window': {
      const cam = raw.of === undefined || raw.of === 'camera'
      const clips = cam ? cameraClips(p).filter((c) => !trackById(p, c.track)?.locked) : of.clips
      const corner = spotOf(raw.corner ?? raw.spot)
      const spot = corner && corner.includes('-') ? (corner as Corner) : undefined
      const w = num(raw.size)
      const full = raw.size === 'full'
      const size = w === null ? undefined : clamp(w > 1 ? w / 100 : w, 0.08, 0.95)
      const shape = ({ circle: 'circle', round: 'circle', rounded: 'rounded', square: 'square', rectangle: 'rect', rect: 'rect' } as const)[str(raw.shape, 12).toLowerCase() as 'circle']
      const border = yes(raw.border) ?? undefined
      const hidden = yes(raw.hidden) ?? undefined
      const [a, b] = [num(raw.from), num(raw.to)]
      const part = a !== null || b !== null
      const [from, to] = [clamp(a ?? 0, 0, D), clamp(b ?? D, 0, D)]
      const does = [
        spot && `to the ${spot.replace('-', ' ')}`, full && 'over the whole picture', size !== undefined && `${Math.round(size * 100)}% wide`, shape && ({ circle: 'round', rounded: 'with round corners', square: 'square', rect: 'with its own shape' } as const)[shape],
        border !== undefined && (border ? 'with a white edge' : 'without an edge'), hidden !== undefined && (hidden ? 'out of sight' : 'in sight')
      ].filter(Boolean)
      const what = cam ? 'the face camera' : clips.length === 1 ? `“${short(clips[0].name)}”` : `${clips.length} pieces`
      if (!clips.length && !cam) return nothing('A change to a window')
      if (!does.length) return { note: `A change to ${what} named a place or size that does not exist, so it was left out.` }
      if (part && to - from < 0.3) return { note: `A change to ${what} was outside the video, so it was left out.` }
      return {
        action: { op, clips: clips.map((c) => c.id), ...(size !== undefined ? { size } : {}), ...(full ? { full } : {}), ...(spot ? { spot } : {}), ...(shape ? { shape } : {}), ...(border !== undefined ? { border } : {}), ...(hidden !== undefined ? { hidden } : {}), from: part ? from : null, to: part ? to : null },
        title: does.length === 1 && spot ? `Move ${what} ${does[0]}${part ? ` (${span(from, to)})` : ''}` : `Put ${what} ${does.join(', ')}${part ? ` (${span(from, to)})` : ''}`,
        ...(clips.length ? {} : { needs: 'There is no face camera in this video.' })
      }
    }
    case 'rings': {
      const on = yes(raw.on) ?? true
      if (!p.clicks?.at.length) return { action: { op, on, color: null }, title: 'Show a ring at every click', needs: 'No clicks were noticed in this recording.' }
      const color = colorOf(raw.color)
      return { action: { op, on, color }, title: on ? `Show a ring at every click${color ? ' in that colour' : ''}` : 'Don’t show rings at the clicks' }
    }
    case 'auto_zoom': {
      const on = yes(raw.on) ?? true
      const level: ZoomLevel = raw.level === 'gentle' || raw.level === 'close' ? raw.level : 'normal'
      if (!on) return autoCount(p) ? { action: { op, on, level, every: false }, title: `Take the ${autoCount(p)} automatic zooms away` } : { note: 'There are no automatic zooms to take away.' }
      if (!p.clicks?.at.length || !clicksOnTimeline(p).length) return { action: { op, on, level, every: true }, title: 'Zoom in where you clicked', needs: 'No clicks were noticed in this recording.' }
      return { action: { op, on, level, every: true }, title: `Zoom in at every click (${{ gentle: 'a little', normal: 'closer', close: 'very close' }[level]})` }
    }
    case 'shortcuts': {
      const on = yes(raw.on) ?? true
      const where = raw.where === 'top' ? 'top' : 'bottom'
      if (on && !p.keys?.at.length) return { action: { op, on, where }, title: 'Show the shortcuts you pressed', needs: 'No shortcuts were noticed. Switch that on in Settings before you record.' }
      if (!on && !p.overlays.some((o) => o.keys)) return { note: 'No shortcuts are shown, so there is nothing to take away.' }
      return { action: { op, on, where }, title: on ? `Show the shortcuts you pressed, at the ${where}` : 'Don’t show the shortcuts' }
    }
    case 'open': {
      const what = raw.what === 'upright' || raw.what === 'guide' ? raw.what : null
      if (!what) return { note: 'A window to open was not named, so that was left out.' }
      return { action: { op, what }, title: what === 'upright' ? 'Then open the upright version, for TikTok, Reels and Shorts' : 'Then open the written step-by-step guide' }
    }
    default:
      return null
  }
}

/** 0–2 from what the AI gave: 0.5, or 50 for "50%". */
function levelOf(v: unknown): number | null {
  const n = num(typeof v === 'string' ? v.replace('%', '') : v)
  return n === null ? null : clamp(n > 2 ? n / 100 : n, 0, 2)
}

export function captionStyle(raw: Record<string, unknown>, ctx: Pick<MoreContext, 'fonts'>): CaptionStyle {
  const size = num(raw.size)
  const color = colorOf(raw.color)
  const bg = raw.background === 'none' ? '' : colorOf(raw.background)
  const font = str(raw.font, 60).toLowerCase()
  const known = ctx.fonts.find((f) => f.toLowerCase() === font)
  const spot = spotOf(raw.where ?? raw.spot)
  const where = spot?.startsWith('top') ? 'top' as const : spot?.startsWith('bottom') ? 'bottom' as const : null
  return { ...(size !== null ? { size: clamp(size, 14, 90) } : {}), ...(color ? { color } : {}), ...(bg !== null ? { bg } : {}), ...(known ? { font: known } : {}), ...(where ? { where } : {}) }
}

const NAME: Record<Overlay['kind'], string> = { bubble: 'the comment', note: 'the note', text: 'the text', arrow: 'the arrow', box: 'the outline', step: 'step', spotlight: 'the spotlight', blur: 'the hidden part', zoom: 'the zoom' }
const nameOf = (o: Overlay): string => ('text' in o ? `${NAME[o.kind]} “${short(o.text, 30)}”` : o.kind === 'step' ? `step ${o.n}` : `${NAME[o.kind]} at ${clockText(o.start)}`)

// ---------- correcting words ----------

const pattern = (text: string): RegExp => new RegExp(`(?<![\\p{L}\\p{N}])${text.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')}(?![\\p{L}\\p{N}])`, 'giu')

/** How often something is written in the transcripts. */
export const timesWritten = (p: Project, text: string): number =>
  Object.values(p.transcripts ?? {}).reduce((n, tr) => n + tr.segments.reduce((m, s) => m + (s.text.match(pattern(text)) ?? []).length, 0), 0)

function correct(p: Project, wrong: string, right: string): Project {
  let next = p
  for (const [media, tr] of Object.entries(p.transcripts ?? {})) {
    for (const seg of tr.segments) {
      const text = seg.text.replace(pattern(wrong), () => right)
      if (text === seg.text) continue
      const shown = (seg.words ?? []).map((w, i) => ({ w, i })).filter(({ w }) => isListed(w)).map(({ i }) => i)
      next = seg.words ? correctWords(next, media, seg.id, shown.filter((i) => !seg.words![i].um), text) : setSegmentText(next, media, seg.id, text)
    }
  }
  return next
}

// ---------- carrying them out ----------

/** What had to be fetched or worked out before the steps can be carried out (by the number of the step). */
export interface Ready {
  stills: Record<string, Still>
  clean: Array<{ media: string; how: CleanSound; silent: Array<[number, number]> }>
}

export interface Step {
  id: string
  action: MoreAction
  /** A picture that was made, or a file that was picked, for this step. */
  file?: AddedFile
}

export interface ApplyMore extends MoreContext {
  size: { width: number; height: number }
  ready?: Ready
}

/**
 * Where a moment of the video as it was is in the video as it is now. Every step that makes the video longer or shorter tells the clock, so the times of the
 * plan stay right whatever the order.
 */
export class Clock {
  private readonly steps: Array<(t: number, end: boolean) => number> = []

  /** `end`: it is the end of something, which stays before what is put in right there. */
  at(t: number, end = false): number {
    return this.steps.reduce((x, f) => f(x, end), t)
  }

  cut(a: number, b: number): void {
    this.steps.push((t) => (t <= a ? t : t >= b ? t - (b - a) : a))
  }

  open(at: number, len: number): void {
    this.steps.push((t, end) => (t > at + 1e-6 || (!end && t >= at - 1e-6) ? t + len : t))
  }

  speed(a: number, b: number, by: number): void {
    this.steps.push((t) => (t <= a ? t : t >= b ? t - (b - a) * (1 - 1 / by) : a + (t - a) / by))
  }
}

const inSome = (list: string[]) => (x: { id: string }): boolean => list.includes(x.id)
const mapClips = (p: Project, ids: string[], fn: (c: Clip) => Clip): Project => ({ ...p, clips: p.clips.map((c) => (ids.includes(c.id) ? fn(c) : c)) })

/** The whole picture, or a window in a spot of it. */
export function boxFor(size: Size, clip: Pick<Clip, 'width' | 'height'>, aspect: number): Pick<Clip, 'box' | 'border'> {
  if ('full' in size) return { box: FULL_BOX, border: false }
  const h = size.w * aspect * ((clip.height || 9) / (clip.width || 16))
  return { box: { ...placeAt(size.spot, size.w, h, 0.03), w: size.w }, border: false }
}

function fileClip(f: AddedFile, seconds: number | null, size: Size, aspect: number): Clip {
  const long = f.kind === 'image' ? (seconds ?? 5) : Math.max(0.2, Math.min(f.duration, seconds ?? f.duration))
  return {
    ...newClipBase(), id: newId('c'), kind: f.kind === 'image' ? 'image' : 'video', media: f.id, name: f.name, in: 0, out: long, hasAudio: f.hasAudio, volume: 1, width: f.width, height: f.height, track: '', start: 0, ...boxFor(size, f, aspect)
  }
}

function patchMark(o: Overlay, m: MarkPatch, D: number): Overlay {
  let next = { ...o } as Overlay
  const from = m.from ?? o.start
  const to = m.to ?? (m.from !== undefined ? m.from + (o.end - o.start) : o.end)
  if (m.from !== undefined || m.to !== undefined) next = { ...next, start: clamp(Math.min(from, to), 0, Math.max(0, D - 0.3)), end: clamp(Math.max(to, from + 0.3), 0.3, D) }
  if (next.kind === 'zoom' && next.auto) next = { ...next, auto: 'changed' }
  if ('text' in next) {
    const t: TextOverlay = { ...next, ...(m.text ? { text: m.text } : {}), ...(m.color ? { color: m.color } : {}), ...(m.bg !== undefined ? { bg: m.bg } : {}), ...(m.size ? { size: m.size } : {}), ...(m.font ? { font: m.font } : {}), ...(m.align ? { align: m.align } : {}) }
    if (m.style && m.style !== t.kind) {
      t.kind = m.style
      if (m.bg === undefined) t.bg = m.style === 'note' ? '#fde047' : m.style === 'bubble' ? '#ffffff' : t.bg
      if (!m.color && m.style !== 'text') t.color = '#111827'
    }
    next = t
  } else if ('color' in next && m.color) next = { ...next, color: m.color, ...(next.kind === 'box' && next.fill ? { fill: m.color } : {}) }
  if ((next.kind === 'arrow' || next.kind === 'box') && m.width) next = { ...next, width: m.width }
  if (next.kind === 'step' && m.size) next = { ...next, size: clamp(m.size, 24, 100) }
  if (next.kind === 'blur' && m.hide) next = { ...next, mode: m.hide, ...(m.hide === 'blur' ? { strong: undefined } : {}) }
  if (m.spot !== undefined || m.x !== undefined || m.y !== undefined) {
    if (next.kind === 'arrow') {
      const [dx, dy] = [next.x2 - next.x1, next.y2 - next.y1]
      const at = m.spot ? placeAt(m.spot, 0, 0, 0.1) : { x: m.x ?? next.x2, y: m.y ?? next.y2 }
      next = { ...next, x1: r4(clamp(at.x - dx, 0, 1)), y1: r4(clamp(at.y - dy, 0, 1)), x2: at.x, y2: at.y }
    } else {
      const w = 'w' in next ? next.w : 0
      const h = 'h' in next ? next.h : 'text' in next ? rowsHigh(next) : 0
      const at = m.spot ? placeAt(m.spot, w, h) : { x: next.x, y: next.y }
      next = { ...next, x: r4(clamp(m.x ?? at.x, 0, Math.max(0, 1 - w))), y: r4(clamp(m.y ?? at.y, 0, 0.98)) }
    }
  }
  return next
}

/** About how high a text is (part of the picture's height), for putting it in a spot. */
export const rowsHigh = (o: Pick<TextOverlay, 'text' | 'size' | 'w'>, aspect = 16 / 9): number => {
  const inRow = Math.max(4, (o.w * 1080 * aspect) / (o.size * 0.55))
  return Math.min(0.9, (Math.ceil(o.text.length / inRow) * o.size * 1.3 + o.size * 0.6) / 1080)
}

/** The captions that are there, in another style. */
export function styleCaptions(p: Project, c: CaptionStyle): Project {
  return {
    ...p,
    overlays: p.overlays.map((o) => {
      if (!o.caption || o.kind !== 'text') return o
      const next = { ...o, ...(c.size ? { size: c.size } : {}), ...(c.color ? { color: c.color } : {}), ...(c.bg !== undefined ? { bg: c.bg } : {}), ...(c.font ? { font: c.font } : {}) }
      const high = ((next.text.length > 62 ? 2 : 1) * next.size * 1.3 + next.size * 0.2) / 1080
      if (c.where) next.y = c.where === 'top' ? 0.05 : Math.max(0, 0.95 - high)
      else if (c.size) next.y = Math.max(0, Math.min(o.y, 0.97 - high))
      return next
    })
  }
}

/** Another crop: what points at something stays on it, and what has gone out of the picture goes away. */
function recrop(p: Project, crop: Rect | null): Project {
  const was = p.crop ?? { x: 0, y: 0, width: 1, height: 1 }
  const now = crop ?? { x: 0, y: 0, width: 1, height: 1 }
  const X = (x: number): number => r4((was.x + x * was.width - now.x) / now.width)
  const Y = (y: number): number => r4((was.y + y * was.height - now.y) / now.height)
  const [kx, ky] = [was.width / now.width, was.height / now.height]
  const overlays = p.overlays.flatMap((o): Overlay[] => {
    if (o.caption || o.keys || 'text' in o) return [o]
    if (o.kind === 'arrow') return X(o.x2) < 0 || X(o.x2) > 1 || Y(o.y2) < 0 || Y(o.y2) > 1 ? [] : [{ ...o, x1: clamp(X(o.x1), 0, 1), y1: clamp(Y(o.y1), 0, 1), x2: X(o.x2), y2: Y(o.y2) }]
    if (o.kind === 'step') return X(o.x) < 0 || X(o.x) > 1 || Y(o.y) < 0 || Y(o.y) > 1 ? [] : [{ ...o, x: X(o.x), y: Y(o.y) }]
    const [x0, y0, x1, y1] = [clamp(X(o.x), 0, 1), clamp(Y(o.y), 0, 1), clamp(X(o.x) + o.w * kx, 0, 1), clamp(Y(o.y) + o.h * ky, 0, 1)]
    return x1 - x0 < 0.005 || y1 - y0 < 0.005 ? [] : [{ ...o, x: x0, y: y0, w: r4(x1 - x0), h: r4(y1 - y0) }]
  })
  return { ...p, crop, overlays }
}

const act = <K extends MoreAction['op']>(steps: Step[], op: K): Array<{ step: Step; a: Extract<MoreAction, { op: K }> }> =>
  steps.filter((s) => s.action.op === op).map((step) => ({ step, a: step.action as Extract<MoreAction, { op: K }> }))

/** First of all: changes to what is there, by name, before anything moves in time. */
export function applyFirst(p: Project, steps: Step[], ctx: ApplyMore): Project {
  let next = p
  for (const { a } of act(steps, 'row')) next = patchTrack(next, a.row, { ...(a.muted !== undefined ? { muted: a.muted } : {}), ...(a.hidden !== undefined ? { hidden: a.hidden } : {}) })
  for (const { a } of act(steps, 'source')) next = mapClips(next, a.clips, (c) => ({ ...c, audioSource: a.use }))
  for (const { a } of act(steps, 'fix_words')) next = correct(next, a.wrong, a.right)
  for (const { a } of act(steps, 'noise')) {
    if (!a.how) next = a.media.reduce<Project>((q, m) => withoutSilent(q, m, []), { ...next, clean: Object.fromEntries(Object.entries(next.clean ?? {}).filter(([m]) => !a.media.includes(m))) })
    for (const c of a.how ? (ctx.ready?.clean ?? []) : []) next = withoutSilent({ ...next, clean: { ...next.clean, [c.media]: c.how } }, c.media, c.silent)
  }
  for (const { a } of act(steps, 'volume')) {
    const loud = <T extends Clip | Sound>(x: T, len: number): T => {
      if (a.from === null || a.to === null) return { ...x, volume: a.level, volEnv: a.level > 0 && x.volume === 0 ? undefined : x.volEnv }
      const [f, t] = [Math.max(0, a.from - x.start), Math.min(len, a.to - x.start)]
      const ramp = Math.min(0.3, (t - f) / 4)
      return t - f < 0.1 ? x : { ...x, volEnv: envDip(x.volEnv, f, t - f - 2 * ramp, clamp(a.level / Math.max(0.01, x.volume), 0, 1), ramp) }
    }
    next = { ...next, clips: next.clips.map((c) => (a.clips.includes(c.id) && c.hasAudio ? loud(c, clipEnd(c) - c.start) : c)), sounds: next.sounds.map((s) => (a.sounds.includes(s.id) ? loud(s, s.length) : s)) }
  }
  for (const { a } of act(steps, 'fade')) {
    const half = (c: Clip, d: number): number => Math.min(d, (clipEnd(c) - c.start) / 2)
    if (a.clips[0] === '*') {
      const all = [...next.clips].sort((x, y) => x.start - y.start)
      const D = totalDuration(next)
      next = {
        ...next,
        clips: next.clips.map((c) => ({
          ...c, ...(a.fadeIn !== null && c.start <= (all[0]?.start ?? 0) + 0.01 ? { fadeIn: { dur: half(c, a.fadeIn), color: isFloating(c) ? DISSOLVE : a.color } } : {}), ...(a.fadeOut !== null && clipEnd(c) >= D - 0.01 ? { fadeOut: { dur: half(c, a.fadeOut), color: isFloating(c) ? DISSOLVE : a.color } } : {})
        }))
      }
    } else next = mapClips(next, a.clips, (c) => ({ ...c, ...(a.fadeIn !== null ? { fadeIn: { dur: half(c, a.fadeIn), color: a.color } } : {}), ...(a.fadeOut !== null ? { fadeOut: { dur: half(c, a.fadeOut), color: a.color } } : {}) }))
    next = { ...next, sounds: next.sounds.map((s) => (a.sounds.includes(s.id) ? { ...s, ...(a.fadeIn !== null ? { fadeIn: Math.min(a.fadeIn, s.length / 2) } : {}), ...(a.fadeOut !== null ? { fadeOut: Math.min(a.fadeOut, s.length / 2) } : {}) } : s)) }
  }
  for (const { a } of act(steps, 'change')) {
    next = { ...next, overlays: next.overlays.map((o) => (a.marks.includes(o.id) ? patchMark(o, a.patch, ctx.duration) : o)) }
    next = mapClips(next, a.cards, (c) => ({ ...c, card: { ...c.card!, ...a.card } }))
    if (a.captions) next = styleCaptions(next, a.style)
  }
  for (const { a } of act(steps, 'window')) next = shapeWindow(next, a, ctx)
  for (const { a } of act(steps, 'separate')) next = detachSound(next, a.clip)?.project ?? next
  for (const { a } of act(steps, 'trim')) {
    if (a.kind === 'sound') next = trimSound(trimSound(next, a.id, 'start', a.from) ?? next, a.id, 'end', a.to) ?? next
    else {
      const c = next.clips.find((x) => x.id === a.id)
      const long = c?.kind === 'image' ? null : (ctx.files.find((f) => f.id === c?.media)?.duration ?? c?.out ?? null)
      next = trimClip(trimClip(next, a.id, 'start', a.from, long) ?? next, a.id, 'end', a.to, long) ?? next
    }
  }
  return next
}

function shapeWindow(p: Project, a: Extract<MoreAction, { op: 'window' }>, ctx: ApplyMore): Project {
  let ids = a.clips
  let next = p
  // for a part of the time: the piece is cut there, and only that part is changed (going out of sight for a while needs no cut)
  const gone = a.hidden !== undefined && a.size === undefined && !a.full && !a.spot && !a.shape && a.border === undefined
  if (a.from !== null && a.to !== null && !gone) {
    const [from, to] = [a.from, a.to]
    const inside: string[] = []
    next = {
      ...p,
      clips: p.clips.flatMap((c) => {
        if (!a.clips.includes(c.id)) return [c]
        const parts = [from, to].reduce<Clip[]>((list, t) => list.flatMap((x) => (t > x.start + 0.1 && t < clipEnd(x) - 0.1 ? splitClipAt(x, t) : [x])), [c])
        for (const x of parts) if (x.start >= from - 0.11 && clipEnd(x) <= to + 0.11) inside.push(x.id)
        return parts
      })
    }
    ids = inside
  }
  return mapClips(next, ids, (c) => {
    let x: Clip = { ...c, ...(a.shape ? { shape: a.shape } : {}), ...(a.border !== undefined ? { border: a.border } : {}) }
    if (a.full) x = { ...x, box: FULL_BOX, shape: 'rect', border: false }
    if (a.size !== undefined) {
      // it grows and shrinks round its middle, and stays in the picture
      const [w0, h0] = [x.box.w >= 0.999 ? 1 : x.box.w, x.box.w >= 0.999 ? 1 : clipBoxHeight(x, ctx.aspect)]
      const mid = x.box.w >= 0.999 ? { x: 0.8, y: 0.8 } : { x: x.box.x + w0 / 2, y: x.box.y + h0 / 2 }
      if (x.box.w >= 0.999 && !a.shape && c.media === 'camera') x = { ...x, shape: 'circle', border: true }
      x = { ...x, box: { ...x.box, w: a.size } }
      const h = clipBoxHeight(x, ctx.aspect)
      x = { ...x, box: { x: r4(clamp(mid.x - a.size / 2, 0, 1 - a.size)), y: r4(clamp(mid.y - h / 2, 0, Math.max(0, 1 - h))), w: a.size } }
    }
    if (a.spot && x.box.w < 0.999) x = { ...x, box: { ...x.box, ...windowCorner(x, ctx.aspect, a.spot) } }
    if (a.hidden !== undefined) {
      if (a.from === null || a.to === null) x = { ...x, showEnv: a.hidden ? [{ t: 0, v: 0 }] : undefined }
      else if (a.hidden) {
        const [f, t] = [Math.max(0, a.from - x.start), Math.min(clipEnd(x) - x.start, a.to - x.start)]
        const ramp = Math.min(0.3, (t - f) / 4)
        if (t - f > 0.2) x = { ...x, showEnv: envDip(x.showEnv, f, t - f - 2 * ramp, 0, ramp) }
      }
    }
    return x
  })
}

/** A part of the video that changes places: from, to, and where it goes; `last`: to the very end. */
export interface Moved { from: number; to: number; at: number; last: boolean }

/** Then what goes, moves or is copied without making the video longer; what is left empty comes back as `holes`, and what has to wait until the times are done as `carried` and `moved`. */
export function applyThings(p: Project, steps: Step[]): { project: Project; holes: Array<[number, number]>; carried: Array<{ clip: Clip; to: number }>; moved: Moved[] } {
  let next = p
  const D = totalDuration(p)
  // "to the end" of the video: it ends there, or nobody would see or hear it
  const late = (to: number, length: number): number => (to >= D - 0.05 ? Math.max(0, D - length) : to)
  const put = (o: Overlay, to: number): Overlay => {
    const start = late(to, o.end - o.start)
    return { ...o, start, end: Math.min(Math.max(D, start + 0.1), start + (o.end - o.start)) }
  }
  const gone = new Set(act(steps, 'remove').flatMap(({ a }) => a.clips))
  const carried: Array<{ clip: Clip; to: number }> = []
  const moved: Moved[] = []
  for (const { a } of act(steps, 'move')) {
    if (a.kind === 'mark') next = { ...next, overlays: next.overlays.map((o) => (o.id === a.id ? { ...put(o, a.to), ...(o.kind === 'zoom' && o.auto ? { auto: 'changed' as const } : {}) } : o)) }
    else if (a.kind === 'sound') next = placeSound(next, a.id, late(a.to, next.sounds.find((s) => s.id === a.id)?.length ?? 0))
    else if (!gone.has(a.id)) {
      const c = next.clips.find((x) => x.id === a.id)
      if (c && a.own) moved.push({ from: c.start, to: clipEnd(c), at: a.to, last: a.to >= D - 0.05 })
      else if (c) next = moveClip(next, a.id, c.track, a.to) ?? next
    }
  }
  for (const { a } of act(steps, 'copy')) {
    if (a.kind === 'mark') next = { ...next, overlays: [...next.overlays, ...next.overlays.filter((o) => o.id === a.id).map((o): Overlay => ({ ...put(JSON.parse(JSON.stringify(o)) as Overlay, a.to), id: newId('o') }))] }
    else if (a.kind === 'sound') {
      const s = next.sounds.find((x) => x.id === a.id)
      if (s) next = addSound(next, { ...s, id: newId('s'), start: late(a.to, s.length) }).project
    } else {
      const c = next.clips.find((x) => x.id === a.id)
      if (c && isCovered(p, c)) next = addClip(next, { ...(JSON.parse(JSON.stringify(c)) as Clip), id: newId('c') }, a.to).project
      else if (c) carried.push({ clip: { ...(JSON.parse(JSON.stringify(c)) as Clip), id: newId('c') }, to: a.to })
    }
  }
  const holes = holesAfter(next, gone)
  for (const { a } of act(steps, 'remove')) {
    next = { ...next, overlays: next.overlays.filter((o) => !a.marks.includes(o.id) && !(a.keys && o.keys)), sounds: next.sounds.filter((s) => !inSome(a.sounds)(s)) }
    if (a.captions) next = withoutCaptions(next)
  }
  if (gone.size && next.clips.some((c) => !gone.has(c.id))) next = { ...next, clips: next.clips.filter((c) => !gone.has(c.id)) }
  return { project: next, holes, carried, moved }
}

/** Very last of what has to do with time: the parts that change places, with everything that was done to them. */
export function applyMoves(p: Project, moved: Moved[], clock: Clock): Project {
  let next = p
  const maps: Array<(t: number, end?: boolean) => number> = []
  const now = (t: number, end = false): number => maps.reduce((x, f) => f(x, end), clock.at(t, end))
  for (const m of moved) {
    const r = moveSpan(next, now(m.from), now(m.to, true), m.last ? totalDuration(next) : now(m.at))
    next = r.project
    maps.push(r.map)
  }
  return next
}

function placeSound(p: Project, id: string, to: number): Project {
  const s = p.sounds.find((x) => x.id === id)
  if (!s) return p
  if (isFree(p, s.track, to, to + s.length, id)) return moveSound(p, id, s.track, to) ?? p
  const r = addAudioTrack(p)
  return moveSound(r.project, id, r.track.id, to) ?? p
}

/** Then what makes the video longer or shorter (its cuts are done), always telling the clock. `cards`: title cards in the middle, made by the caller. */
export function applyTimes(p: Project, steps: Step[], clock: Clock, ctx: ApplyMore, carried: Array<{ clip: Clip; to: number }>, cards: Array<{ clip: Clip; at: number }>): Project {
  let next = p
  const faster = [
    ...act(steps, 'part_speed').map(({ a }) => ({ from: a.from, to: a.to, speed: a.speed })),
    ...act(steps, 'piece_speed').flatMap(({ a }) => a.clips.flatMap((id) => {
      const c = p.clips.find((x) => x.id === id)
      return c && !isCovered(p, c) ? [{ from: NaN, to: NaN, speed: a.speed / c.speed, id }] : []
    }))
  ]
  for (const f of faster) {
    const c = 'id' in f ? next.clips.find((x) => x.id === f.id) : null
    const [a, b] = c ? [c.start, clipEnd(c)] : [clock.at(f.from), clock.at(f.to, true)]
    if (!(b - a > 0.1)) continue
    const r = speedSpan(next, a, b, f.speed)
    next = r.project
    if (r.by !== 1) clock.speed(r.a, r.b, r.by)
  }
  for (const { a } of act(steps, 'piece_speed')) {
    for (const id of a.clips) {
      const c = next.clips.find((x) => x.id === id)
      if (c && isCovered(p, c)) next = setClipSpeed(next, id, a.speed) ?? next
    }
    for (const id of a.sounds) next = setSoundSpeed(next, id, a.speed) ?? next
  }
  for (const { a } of act(steps, 'length')) {
    for (const id of a.clips) {
      const c = next.clips.find((x) => x.id === id)
      if (!c) continue
      const [end, by] = [clipEnd(c), a.seconds - (clipEnd(c) - c.start)]
      if (Math.abs(by) < 0.02) continue
      if (isCovered(next, c)) next = mapClips(next, [id], (x) => ({ ...x, out: x.in + a.seconds * x.speed }))
      else if (by < 0) {
        next = removeSpan(next, end + by, end)
        clock.cut(end + by, end)
      } else {
        next = mapClips(insertGap(next, end, by), [id], (x) => ({ ...x, out: x.in + a.seconds * x.speed }))
        clock.open(end, by)
      }
    }
  }
  for (const { step, a } of act(steps, 'freeze')) {
    const still = ctx.ready ? ctx.ready.stills[step.id] : { media: 'still', name: 'Freeze frame', ...ctx.size }
    const at = clock.at(a.at)
    // (the piece may have been cut in the meantime: it is the part of it that shows that moment)
    const c = next.clips.find((x) => x.kind !== 'image' && (x.kind === 'recording' ? 'recording' : x.media) === a.media && at > x.start + 0.1 && at < clipEnd(x) - 0.1 && Math.abs(x.in + (at - x.start) * x.speed - a.source) < 0.5)
    const r = still && c ? freezeFrame(next, c.id, at, still, a.seconds) : null
    if (!r) continue
    next = r.project
    clock.open(at, a.seconds)
  }
  // (what is put in at the same moment stays in the order of the plan: so the last one first)
  const put: Array<{ clip: Clip; at: number }> = [
    ...cards,
    ...steps.flatMap((s) => {
      const a = s.action
      if ((a.op !== 'picture' && a.op !== 'add') || !a.push) return []
      const f = fileOf(s, ctx)
      return f ? [{ clip: fileClip(f, a.seconds, a.size, ctx.aspect), at: a.at }] : []
    }),
    ...carried.map(({ clip, to }) => ({ clip, at: to }))
  ]
  for (const { clip, at } of put.reverse()) {
    const D = totalDuration(next)
    const t = snapEdge(next, Math.min(D, clock.at(at, true)))
    next = insertClipPushing(next, clip, t).project
    clock.open(t, clipEnd({ ...clip, start: 0 }))
  }
  return next
}

/** The file a step puts in: the one it names, the one the person picked, or the picture that was made. */
export const fileOf = (s: Step, ctx: Pick<MoreContext, 'files'>): AddedFile | undefined => s.file ?? ('media' in s.action && s.action.media ? ctx.files.find((f) => f.id === (s.action as { media: string }).media) : undefined)

/** Last, what lies over the finished length: windows on the picture, music, and everything about the video as a whole. */
export function applyLast(p: Project, steps: Step[], clock: Clock, ctx: ApplyMore): Project {
  let next = p
  for (const s of steps) {
    const a = s.action
    if ((a.op !== 'picture' && a.op !== 'add') || a.push) continue
    const f = fileOf(s, ctx)
    if (!f) continue
    const clip = fileClip(f, a.seconds, a.size, ctx.aspect)
    const D = totalDuration(next)
    const start = Math.min(clock.at(a.at), Math.max(0, D - 0.3))
    clip.out = Math.min(clip.out, Math.max(0.3, D - start))
    const r = addVideoTrack(next)
    // in front of the screen, but under the face camera
    const cam = cameraClips(next)[0]
    const placed = cam ? addVideoTrack(next, next.tracks[next.tracks.findIndex((t) => t.id === cam.track) + 1]?.id) : r
    next = { ...placed.project, clips: [...placed.project.clips, { ...clip, track: placed.track.id, start }] }
  }
  for (const s of steps) {
    const a = s.action
    if (a.op !== 'music') continue
    const f = fileOf(s, ctx)
    if (!f) continue
    const D = totalDuration(next)
    const start = Math.min(clock.at(a.from), Math.max(0, D - 0.5))
    const end = a.to === null ? D : Math.min(D, clock.at(a.to, true))
    const long = Math.max(0.5, end - start)
    const short = f.duration > 0 && f.duration < long
    next = addSound(next, {
      id: newId('s'), origin: 'music', media: f.id, name: f.name, duration: f.duration, offset: 0, start, speed: 1, length: short && !a.loop ? Math.max(0.5, f.duration) : long, volume: a.volume, fadeIn: 1, fadeOut: Math.min(2, long / 3), loop: short && a.loop, duck: a.duck
    }).project
  }
  for (const { a } of act(steps, 'background')) next = { ...next, backdrop: a.backdrop ?? undefined }
  for (const { a } of act(steps, 'crop')) next = recrop(next, a.crop)
  for (const { a } of act(steps, 'rings')) if (next.clicks) next = { ...next, clicks: { ...next.clicks, ring: a.on, ...(a.color ? { color: a.color } : { color: next.clicks.color || RING_COLOR }) } }
  for (const { a } of act(steps, 'auto_zoom')) next = a.on ? remakeAutoZooms(next.clicks ? { ...next, clicks: { ...next.clicks, every: a.every } } : next, a.level) : removeAutoZooms(next)
  for (const { a } of act(steps, 'shortcuts')) next = a.on ? withKeys(next, ctx.aspect, a.where) : withoutKeys(next)
  if (act(steps, 'fix_words').length && hasCaptions(next)) next = withCaptions(next)
  return next
}

/** Colours for some pieces only. */
export const lookFor = (p: Project, ids: string[], look: Look): Project => mapClips(p, ids, (c) => ({ ...c, look }))
export { cleanLook, LOOK_PRESETS, targets }
