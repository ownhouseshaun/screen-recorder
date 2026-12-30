import {
  addClip, cleanLook, insertClipPushing, isFloating, LOOK_PRESETS, newClipBase, newId, removeSpan, snapSpan, SPEEDS, splitAt, totalDuration, windowCorner, zoomTarget,
  type Clip, type Corner, type Look, type Overlay, type Project, type TextOverlay, type TitleCard, type ZoomOverlay
} from './project.ts'
import type { Look as Still } from './ai-look.ts'
import {
  applyFirst, applyLast, applyMoves, applyThings, applyTimes, captionStyle, checkMore, clamp, Clock, clockText, colorOf, isMore, num, placeAt, r4, rowsHigh, SPOTS, str, styleCaptions, targets,
  type CaptionStyle, type CardPatch, type MoreAction, type Ready, type Spot, type Step
} from './ai-more.ts'
import { nameThings, type AddedFile } from './ai-names.ts'
import { hasCaptions, spokenLines, transcriptLines, withCaptions } from './transcript.ts'
import { spansOf, speechSpans, takeOut, umsIn } from './word-cuts.ts'

/**
 * The "Ask AI" helper. The AI never edits anything itself: it answers with a *plan* (a short list of steps written as JSON), the app checks
 * every step against the list below, shows the plan, and only the steps the person ticks and applies are carried out, by the same
 * functions the editor's own buttons use. Anything the AI says that is not on the list is thrown away.
 */

export const MAX_STEPS = 24
/** A screenshot can need many small blurs (one per name in a list), and leaving some out would be worse than a long plan. */
export const SHOT_MAX_STEPS = 60
/** The same for a video whose pictures were looked at: a tutorial has many small steps. */
export const EYES_MAX_STEPS = 60
/** Gaps between two lines of speech that are at least this long (seconds) count as a pause. */
export const DEFAULT_PAUSE = 1.5
/** How much of a pause stays after "cut the long pauses" (seconds), so the speech doesn't run together. */
export const PAUSE_KEEP = 0.4
export const MIN_CUT = 0.2
/** The least that must be left of a video after its cuts (seconds). */
export const MIN_LEFT = 0.5

export type PlanKind = 'video' | 'shot'

// ---------- what a plan may contain ----------

export type TitleStyle = 'dark' | 'gradient' | 'brand'

export type VideoAction =
  | { op: 'cut'; from: number; to: number }
  | { op: 'cut_pauses'; minGap: number }
  | { op: 'cut_ums' }
  | { op: 'title'; text: string; subtitle: string; seconds: number; at: 'start' | 'end' | number; style: TitleStyle; card?: CardPatch }
  | { op: 'captions'; style?: CaptionStyle }
  | { op: 'look'; preset: string | null; look: Look; clips?: string[] }
  | { op: 'speed'; speed: number }
  | { op: 'comment'; text: string; at: number; seconds: number; as?: CommentLook }
  | { op: 'camera'; corner: Corner }
  | { op: 'split'; at: number }
  | Marking
  | MoreAction

/** How a comment looks, when something else than usual was asked for. */
export interface CommentLook {
  style?: 'bubble' | 'note' | 'text'
  spot?: Spot
  color?: string
  bg?: string
  size?: number
  font?: string
}

/** Steps that sit somewhere on the picture for a while; only possible when the AI was shown pictures of the video. Positions are fractions (0–1). */
export type Marking =
  | {
      op: 'hide'; x: number; y: number; w: number; h: number; windows: Array<[number, number]>
      /** While it moves to its place in the next picture (scrolling), everything between the two places is covered. */
      moves?: Array<{ x: number; y: number; w: number; h: number; from: number; to: number }>
    }
  | { op: 'zoom'; x: number; y: number; w: number; h: number; from: number; to: number }
  | { op: 'step'; x: number; y: number; text: string; from: number; to: number; color?: string }
  | { op: 'point'; x1: number; y1: number; x2: number; y2: number; from: number; to: number; color?: string }
  | { op: 'outline'; x: number; y: number; w: number; h: number; from: number; to: number; color?: string }
  | { op: 'spotlight'; x: number; y: number; w: number; h: number; from: number; to: number }

const MARKINGS = ['hide', 'zoom', 'step', 'point', 'outline', 'spotlight']
export const isMarking = (a: Action): a is Marking => MARKINGS.includes(a.op)

/** A screenshot step. Positions are fractions of the picture (0–1), already scaled back from the (smaller) picture the AI looked at. */
export type ShotAction =
  | { op: 'blur'; x: number; y: number; w: number; h: number; mode: 'blur' | 'pixelate' }
  | { op: 'arrow'; x1: number; y1: number; x2: number; y2: number; color?: string }
  | { op: 'box' | 'circle' | 'mark'; x: number; y: number; w: number; h: number; color?: string }
  | { op: 'text'; x: number; y: number; text: string; color?: string; big?: number }
  /** A new picture that is made and laid on it; `id`: the step it belongs to. The height follows from the picture. */
  | { op: 'drawing'; id: string; prompt: string; aspect: number; x: number; y: number; w: number }
  | { op: 'crop'; x: number; y: number; w: number; h: number }

export type Action = VideoAction | ShotAction

export interface PlanStep {
  id: string
  action: Action
  /** What the step does, in plain words (written by the app from the checked values, not by the AI). */
  title: string
  /** The AI's reason, if it gave one. */
  detail: string
  /** Two or three words for the marker on the picture ("blur · email address"). */
  tag?: string
  /** What the step is about, as the AI named it ("email address"), or nothing. */
  about?: string
  /** Video cuts: the stretches (in the video as it is now) that go, sorted and not touching. */
  spans?: Array<[number, number]>
  /** Video cuts: seconds taken out. */
  saves?: number
  /** Why the step can't be done yet (for example the pauses need a transcript). The step is shown but not ticked. */
  needs?: string
  /** What the person can do about that, right there in the plan. */
  help?: 'transcript' | 'picture' | 'music' | 'file'
  /** The picture that was made for this step, or the file that was picked for it. */
  file?: AddedFile
}

export interface Plan {
  kind: PlanKind
  summary: string
  steps: PlanStep[]
  /** Things the AI was asked for and could not do, plus steps the app threw away, each in plain words. */
  notes: string[]
}

// ---------- reading the AI's answer ----------

/** Pulls the JSON object out of an answer (the AI may wrap it in a code fence or add a sentence around it). Null if there is none. */
export function extractJson(text: string): unknown | null {
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(text)
  const candidates = fence ? [fence[1], text] : [text]
  for (const c of candidates) {
    const start = c.indexOf('{')
    if (start < 0) continue
    let depth = 0
    let inStr = false
    let esc = false
    for (let i = start; i < c.length; i++) {
      const ch = c[i]
      if (inStr) {
        if (esc) esc = false
        else if (ch === '\\') esc = true
        else if (ch === '"') inStr = false
        continue
      }
      if (ch === '"') inStr = true
      else if (ch === '{') depth++
      else if (ch === '}' && --depth === 0) {
        try {
          return JSON.parse(c.slice(start, i + 1))
        } catch {
          break
        }
      }
    }
  }
  return null
}

const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null)

export interface RawPlan {
  summary: string
  steps: Array<Record<string, unknown>>
  cannot: string[]
  /** The AI says it has to see the video before it can answer. */
  look?: boolean
}

/** The shape of every answer: { summary, steps: [{ op, ...values, why }], cannot: [...] }. Null when it isn't that. */
export function readRawPlan(text: string): RawPlan | null {
  const root = rec(extractJson(text))
  if (root?.look === true && !(Array.isArray(root.steps) && root.steps.length)) return { summary: '', steps: [], cannot: [], look: true }
  if (!root || !Array.isArray(root.steps)) return null
  const steps = root.steps.map(rec).filter((s): s is Record<string, unknown> => !!s)
  const cannot = Array.isArray(root.cannot) ? root.cannot.map((c) => str(c, 200)).filter(Boolean).slice(0, 6) : []
  return { summary: str(root.summary, 240), steps, cannot }
}

// ---------- time words ----------

export { clockText }

/** "23 s" for short times, "1:05" for longer ones: how much a step saves. */
const saved = (sec: number): string => (sec < 60 ? `${Math.max(1, Math.round(sec))} s` : clockText(sec))

// ---------- video: checking the steps ----------

export interface VideoContext {
  /** Length of the video now, seconds. */
  duration: number
  /** Output picture shape (width ÷ height), for placing small windows. */
  aspect: number
  /** The person's brand colours and fonts (for "brand" title cards). */
  brand: { colors: string[]; fonts: Array<{ name: string }> }
  /** The pictures of the video the AI was shown (in the order it was given them) and their size. */
  seen?: { looks: Still[]; size: SentPicture }
  /** The files the person added (or had made), used or not. */
  files?: AddedFile[]
  /** The names of the fonts there are. */
  fonts?: string[]
  /** Why no new picture can be made with what is set up (nothing: it can). */
  noPictures?: string
}

/** Stretches that overlap or touch joined into one, sorted. */
export function mergeSpans(spans: Array<[number, number]>): Array<[number, number]> {
  const sorted = spans.filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0])
  const out: Array<[number, number]> = []
  for (const [a, b] of sorted) {
    const last = out[out.length - 1]
    if (last && a <= last[1] + 1e-6) last[1] = Math.max(last[1], b)
    else out.push([a, b])
  }
  return out
}

/** The pauses between lines of speech: [from, to] stretches to take out, leaving PAUSE_KEEP seconds of the quiet. */
export function pauseSpans(p: Project, minGap: number, duration: number): Array<[number, number]> {
  const said = speechSpans(transcriptLines(p))
  const out: Array<[number, number]> = []
  for (let i = 1; i < said.length; i++) {
    const [heard, next] = [said[i - 1][1], said[i][0]]
    if (next - heard < minGap) continue
    const [a, b] = [heard + PAUSE_KEEP / 2, Math.min(duration, next - PAUSE_KEEP / 2)]
    if (b - a >= MIN_CUT) out.push([a, b])
  }
  return out
}

const total = (spans: Array<[number, number]>): number => spans.reduce((n, [a, b]) => n + (b - a), 0)

/** The video steps that need a transcript or a face camera say so, instead of silently doing nothing. */
const NEEDS_TRANSCRIPT = 'Needs the transcript first (what is said, written down).'

function checkVideoStep(raw: Record<string, unknown>, p: Project, ctx: VideoContext, id: string): { step: PlanStep } | { note: string } {
  const op = str(raw.op, 24)
  const detail = str(raw.why, 160)
  const D = ctx.duration
  const step = (action: VideoAction, title: string, extra: Partial<PlanStep> = {}): { step: PlanStep } => ({ step: { id, action, title, detail, ...extra } })
  const fonts = ctx.fonts ?? ['sans', ...ctx.brand.fonts.map((f) => f.name)]
  // some of the first steps can do more when more is said: then they are one of the later ones
  const given = (...keys: string[]): boolean => keys.some((k) => raw[k] !== undefined && raw[k] !== null)
  const really = op === 'speed' && given('from', 'to') ? 'part_speed' : op === 'speed' && given('of') && raw.of !== 'video' ? 'piece_speed' : op === 'camera' && given('size', 'shape', 'border', 'hidden', 'from', 'to') ? 'window' : op
  const more = checkMore(really, op === 'camera' ? { ...raw, of: 'camera' } : raw, p, { duration: D, aspect: ctx.aspect, fonts, files: ctx.files ?? [], noPictures: ctx.noPictures })
  if (more) {
    if ('note' in more) return more
    const { action, title, ...extra } = more
    return step(action, title, extra)
  }
  switch (op) {
    case 'cut': {
      let a = num(raw.from)
      let b = num(raw.to)
      if (a === null || b === null) return { note: 'A cut had no start or end time, so it was left out.' }
      if (a > b) [a, b] = [b, a]
      a = clamp(a, 0, D)
      b = clamp(b, 0, D)
      if (b - a < MIN_CUT) return { note: `A cut at ${clockText(a)} was too short or outside the video, so it was left out.` }
      return step({ op: 'cut', from: a, to: b }, `Cut ${clockText(a)} – ${clockText(b)} (saves ${saved(b - a)})`, { spans: [[a, b]], saves: b - a })
    }
    case 'cut_pauses': {
      const minGap = clamp(num(raw.min_gap) ?? DEFAULT_PAUSE, 0.5, 10)
      if (!transcriptLines(p).length) return step({ op: 'cut_pauses', minGap }, 'Cut the long pauses', { needs: NEEDS_TRANSCRIPT, help: 'transcript' })
      const spans = pauseSpans(p, minGap, D)
      if (!spans.length) return { note: `There are no pauses longer than ${minGap} seconds between the words, so nothing needs cutting.` }
      const n = spans.length
      return step({ op: 'cut_pauses', minGap }, `Cut ${n} long pause${n === 1 ? '' : 's'} (saves ${saved(total(spans))})`, { spans, saves: total(spans) })
    }
    case 'cut_ums': {
      const lines = transcriptLines(p)
      if (!lines.some((l) => l.words)) return step({ op: 'cut_ums' }, 'Take out the “ums”', { needs: lines.length ? 'This transcript was made before words could be cut: transcribe the sound again.' : NEEDS_TRANSCRIPT, help: 'transcript' })
      const ums = umsIn(lines)
      if (!ums.length) return { note: 'No “um” or “uh” was heard, so there is nothing to take out.' }
      const spans = spansOf(p, ums)
      return step({ op: 'cut_ums' }, `Take out ${ums.length} “um${ums.length === 1 ? '' : 's'}” (saves ${saved(total(spans))})`, { spans, saves: total(spans) })
    }
    case 'title': {
      const text = str(raw.text, 80)
      if (!text) return { note: 'A title had no words, so it was left out.' }
      const style: TitleStyle = raw.style === 'gradient' || raw.style === 'brand' ? raw.style : 'dark'
      const t = num(raw.at)
      const at = raw.at === 'end' || (t !== null && t >= D - 0.2) ? 'end' : t !== null && t > 0.2 ? t : 'start'
      const seconds = clamp(num(raw.seconds) ?? 3, 1, 8)
      const subtitle = str(raw.subtitle, 120)
      const colors = (Array.isArray(raw.background) ? raw.background : [raw.background]).map(colorOf).filter((c): c is string => !!c)
      const color = colorOf(raw.color)
      const font = fonts.find((f) => f.toLowerCase() === str(raw.font, 60).toLowerCase())
      const card: CardPatch = { ...(colors.length ? { bg: [colors[0], colors[1] ?? colors[0]] } : {}), ...(color ? { color } : {}), ...(font ? { font } : {}), ...(raw.align === 'left' ? { align: 'left' as const } : raw.align === 'center' ? { align: 'center' as const } : {}) }
      return step({ op: 'title', text, subtitle, seconds, at, style, ...(Object.keys(card).length ? { card } : {}) }, `Add a title "${text}" at ${typeof at === 'number' ? clockText(at) : `the ${at}`} (${Math.round(seconds * 10) / 10} s)`)
    }
    case 'captions': {
      const style = captionStyle(raw, { fonts })
      return step({ op: 'captions', ...(Object.keys(style).length ? { style } : {}) }, `Add captions from the transcript${style.where === 'top' ? ', at the top' : ''}`, spokenLines(p).length ? {} : { needs: NEEDS_TRANSCRIPT, help: 'transcript' })
    }
    case 'look': {
      const presetId = str(raw.preset, 24).toLowerCase()
      const preset = LOOK_PRESETS.find((x) => x.id === presetId)
      const custom = rec(raw.look)
      if (!preset && !custom) return { note: 'A colour change named a look that does not exist, so it was left out.' }
      const look = preset ? preset.look : cleanLook({ brightness: num(custom?.brightness) ?? undefined, contrast: num(custom?.contrast) ?? undefined, saturation: num(custom?.saturation) ?? undefined, warmth: num(custom?.warmth) ?? undefined })
      const of = given('of') && raw.of !== 'video' && raw.of !== 'all' ? targets(raw.of, p, nameThings(p, ctx.files)).clips : null
      if (of && !of.length) return { note: 'A colour change named a piece that does not exist, so it was left out.' }
      return step({ op: 'look', preset: preset?.id ?? null, look, ...(of ? { clips: of.map((c) => c.id) } : {}) }, `Change the colours${of ? ` of “${of[0].name}”${of.length > 1 ? ` and ${of.length - 1} more` : ''}` : ''} (${preset ? preset.name : 'adjusted'})`)
    }
    case 'speed': {
      const asked = num(raw.speed)
      if (asked === null || asked < 0.25 || asked > 4) return { note: 'A speed change was outside 0.25× – 4×, so it was left out.' }
      // the nearest speed the editor's own Speed list has, so the list shows what was chosen
      const speed = SPEEDS.reduce((best, v) => (Math.abs(v - asked) < Math.abs(best - asked) ? v : best))
      return step({ op: 'speed', speed }, `Play the whole video at ${speed}× speed`)
    }
    case 'comment': {
      const text = str(raw.text, 140)
      const at = num(raw.at)
      if (!text || at === null) return { note: 'A comment had no words or no time, so it was left out.' }
      const start = clamp(at, 0, Math.max(0, D - 0.5))
      const seconds = clamp(num(raw.seconds) ?? 4, 1, 15)
      const [color, spot] = [colorOf(raw.color), typeof raw.spot === 'string' && (SPOTS as readonly string[]).includes(raw.spot) ? (raw.spot as Spot) : null]
      const bg = raw.background === 'none' ? '' : colorOf(raw.background)
      const [size, font] = [num(raw.size), fonts.find((f) => f.toLowerCase() === str(raw.font, 60).toLowerCase())]
      const as: CommentLook = {
        ...(raw.style === 'bubble' || raw.style === 'note' ? { style: raw.style } : {}), ...(spot ? { spot } : {}), ...(color ? { color } : {}), ...(bg !== null ? { bg } : {}), ...(size !== null ? { size: clamp(size, 14, 140) } : {}), ...(font ? { font } : {})
      }
      return step({ op: 'comment', text, at: start, seconds, ...(Object.keys(as).length ? { as } : {}) }, `Add a comment at ${clockText(start)}: "${text.length > 40 ? `${text.slice(0, 39)}…` : text}"`)
    }
    case 'camera': {
      const corner = raw.corner
      if (corner !== 'top-left' && corner !== 'top-right' && corner !== 'bottom-left' && corner !== 'bottom-right') return { note: 'A face-camera move named a corner that does not exist, so it was left out.' }
      const has = p.clips.some((c) => isFloating(c))
      return step({ op: 'camera', corner }, `Move the face camera to the ${corner.replace('-', ' ')}`, has ? {} : { needs: 'There is no face camera in this video.' })
    }
    case 'split': {
      const at = num(raw.at)
      if (at === null || at <= 0.2 || at >= D - 0.2) return { note: 'A split was outside the video, so it was left out.' }
      return step({ op: 'split', at }, `Split the video at ${clockText(at)}`)
    }
    case 'hide':
    case 'blur':
    case 'pixelate':
    case 'zoom':
    case 'step':
    case 'arrow':
    case 'box':
    case 'spotlight':
      return checkMarking(op === 'blur' || op === 'pixelate' ? 'hide' : op, raw, ctx, step)
    default:
      return { note: op ? `I can't do "${op}" yet, so that step was left out.` : 'A step had no name, so it was left out.' }
  }
}

/** How long things stay on screen (seconds). */
const MIN_SHOWN = 1.5
/** A zoom closer than this only shows blocks. */
const CLOSEST = 0.3

type MakeStep = (action: VideoAction, title: string, extra?: Partial<PlanStep>) => { step: PlanStep }

/** Steps with a place on the picture. The AI names the picture it means, and with it the stretch of video in which that place is right. */
function checkMarking(op: string, raw: Record<string, unknown>, ctx: VideoContext, step: MakeStep): { step: PlanStep } | { note: string } {
  const NAMES: Record<string, string> = { hide: 'Something to hide', zoom: 'A zoom', step: 'A numbered step', arrow: 'An arrow', box: 'An outline', spotlight: 'A spotlight' }
  const lost = (why: string): { note: string } => ({ note: `${NAMES[op]} ${why}, so it was left out.` })
  if (!ctx.seen) return lost('was asked for without looking at the video')
  const { looks, size } = ctx.seen
  const about = str(raw.label, 40).replace(/^(the|an?)\s+/i, '')
  const wanted = (Array.isArray(raw.pictures) ? raw.pictures : [raw.picture]).map(num).filter((n): n is number => n !== null && Number.isInteger(n) && n >= 1 && n <= looks.length)
  if (!wanted.length) return lost('did not say where in the video it goes')
  const D = ctx.duration

  if (op === 'hide') {
    const b = boxOf(raw, size)
    if (!b) return lost('had no usable place')
    // a little room on every side: missing the edge of a password by a few pixels would defeat the purpose
    const px = Math.max(4 / size.width, b.h * 0.2 * (size.height / size.width))
    const py = Math.max(4 / size.height, b.h * 0.2)
    const x = r4(clamp(b.x - px, 0, 1))
    const y = r4(clamp(b.y - py, 0, 1))
    const box = { x, y, w: r4(clamp(b.x + b.w + px, 0, 1) - x), h: r4(clamp(b.y + b.h + py, 0, 1) - y) }
    const windows = mergeSpans(wanted.map((n): [number, number] => [looks[n - 1].from, looks[n - 1].to]))
    return step({ op: 'hide', ...box, windows }, '', { about, tag: `hide · ${about || 'this'}` })
  }

  const still = looks[wanted[0] - 1]
  const own = colorOf(raw.color)
  const tint = own ? { color: own } : {}
  const asked = num(raw.seconds)
  // Without a time of its own it goes at the end of the stretch: that is just before the click that changes the screen.
  const place = (seconds: number, stretch: boolean): { from: number; to: number } => {
    const at = num(raw.at)
    const last = stretch ? D : Math.max(still.to, still.from + MIN_SHOWN)
    const from = at !== null && at >= still.from - 0.5 && at < still.to ? Math.max(at, still.from) : Math.max(still.from, still.to - seconds)
    const to = Math.min(D, last, from + seconds)
    return { from: Math.max(0, Math.min(from, to - MIN_SHOWN)), to }
  }
  const when = (t: { from: number }): string => `at ${clockText(t.from)}`

  if (op === 'step') {
    const text = str(raw.text, 70)
    const x = num(raw.x)
    const y = num(raw.y)
    if (!text || x === null || y === null) return lost('had no words or no place')
    const t = place(clamp(asked ?? 4, 2, 10), false)
    return step({ op: 'step', x: r4(clamp(x / size.width, 0.02, 0.98)), y: r4(clamp(y / size.height, 0.03, 0.97)), text, ...t, ...tint }, `Step ${when(t)}: "${text}"`, { tag: `step · ${text}` })
  }
  if (op === 'arrow') {
    const v = [raw.x1, raw.y1, raw.x2, raw.y2].map(num)
    if (v.some((n) => n === null)) return lost('had no usable place')
    const [x1, y1, x2, y2] = v.map((n, i) => r4(clamp(n! / (i % 2 ? size.height : size.width), 0, 1)))
    if (Math.hypot(x2 - x1, y2 - y1) < 0.02) return lost('was too short')
    const t = place(clamp(asked ?? 4, 2, 10), false)
    return step({ op: 'point', x1, y1, x2, y2, ...t, ...tint }, `Arrow ${about ? `to the ${about} ` : ''}${when(t)}`, { about, tag: `arrow${about ? ` · ${about}` : ''}` })
  }
  const b = boxOf(raw, size)
  if (!b) return lost('had no usable place')
  if (op === 'zoom') {
    const big = Math.max(b.w, b.h)
    if (big > 0.85) return lost('covered nearly the whole picture')
    const grow = Math.max(0, CLOSEST - big) / 2
    const x = r4(clamp(b.x - grow, 0, 1))
    const y = r4(clamp(b.y - grow, 0, 1))
    const t = place(clamp(asked ?? 5, 3, 20), true)
    return step({ op: 'zoom', x, y, w: r4(Math.min(1 - x, b.w + grow * 2)), h: r4(Math.min(1 - y, b.h + grow * 2)), ...t }, `Zoom in ${about ? `on the ${about} ` : ''}${when(t)}`, { about, tag: `zoom${about ? ` · ${about}` : ''}` })
  }
  const t = place(clamp(asked ?? 4, 2, 10), false)
  return op === 'box'
    ? step({ op: 'outline', ...b, ...t, ...tint }, `Outline ${about ? `round the ${about} ` : ''}${when(t)}`, { about, tag: `outline${about ? ` · ${about}` : ''}` })
    : step({ op: 'spotlight', ...b, ...t }, `Spotlight ${about ? `on the ${about} ` : ''}${when(t)}`, { about, tag: `spotlight${about ? ` · ${about}` : ''}` })
}

type Hide = Extract<Marking, { op: 'hide' }>

/** Boxes over (nearly) the same place become one, for all the times together; then each gets its words. */
function joinHides(steps: PlanStep[]): PlanStep[] {
  const out: PlanStep[] = []
  for (const s of steps) {
    if (s.action.op !== 'hide') {
      out.push(s)
      continue
    }
    const a = s.action as Hide
    const same = out.find((o) => {
      if (o.action.op !== 'hide' || (o.about ?? '').toLowerCase() !== (s.about ?? '').toLowerCase()) return false
      const b = o.action as Hide
      const both = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))
      return both > 0.6 * (a.w * a.h + b.w * b.h - both)
    })
    if (!same) {
      out.push(s)
      continue
    }
    const b = same.action as Hide
    const x = Math.min(a.x, b.x)
    const y = Math.min(a.y, b.y)
    same.action = { op: 'hide', x, y, w: r4(Math.max(a.x + a.w, b.x + b.w) - x), h: r4(Math.max(a.y + a.h, b.y + b.h) - y), windows: mergeSpans([...a.windows, ...b.windows]) }
  }
  const hides = out.filter((s) => s.action.op === 'hide').map((s) => ({ about: (s.about ?? '').toLowerCase(), a: s.action as Hide }))
  for (const { about, a } of hides) {
    for (const [f0, t0] of a.windows) {
      // the nearest one of the same kind and size that takes over when this one goes, straight below, above or beside it
      const next = hides
        .filter((o) => o.a !== a && o.about === about && Math.abs(o.a.h - a.h) < 0.4 * Math.max(a.h, o.a.h) && Math.abs(o.a.w - a.w) < 0.4 * Math.max(a.w, o.a.w))
        .filter((o) => Math.abs(o.a.x - a.x) < 0.03 || Math.abs(o.a.y - a.y) < 0.03)
        .map((o) => ({ b: o.a, at: o.a.windows.find(([f1, t1]) => f1 > f0 && f1 < t0 && t1 > t0), far: Math.abs(o.a.x - a.x) + Math.abs(o.a.y - a.y) }))
        .filter((o) => o.at)
        .sort((m, n) => m.far - n.far)[0]
      if (!next) continue
      const { b } = next
      const x = Math.min(a.x, b.x)
      const y = Math.min(a.y, b.y)
      a.moves = [...(a.moves ?? []), { x, y, w: r4(Math.max(a.x + a.w, b.x + b.w) - x), h: r4(Math.max(a.y + a.h, b.y + b.h) - y), from: next.at![0], to: t0 }]
    }
  }
  for (const s of out) {
    if (s.action.op !== 'hide') continue
    const [from, to] = (s.action as Hide).windows[0]
    const more = (s.action as Hide).windows.length - 1
    s.title = `Hide ${s.about ? `the ${s.about}` : 'something'} (${clockText(from)} – ${clockText(to)}${more ? ` and ${more} more time${more === 1 ? '' : 's'}` : ''})`
  }
  return out
}

/** Video steps shown as one line with one tick: everything hidden for the same reason goes together. */
export function groupVideo(steps: PlanStep[]): Array<{ steps: PlanStep[]; title: string }> {
  const groups = new Map<string, PlanStep[]>()
  for (const s of steps) {
    const key = s.action.op === 'hide' ? `hide|${(s.about ?? '').toLowerCase()}` : s.id
    groups.set(key, [...(groups.get(key) ?? []), s])
  }
  return [...groups.values()].map((g) => ({ steps: g, title: g.length === 1 ? g[0].title : `Hide ${g.length} × ${g[0].about || 'private part'}` }))
}

/** Checks the AI's steps against what the editor can do and works out what each one would change. */
export function resolveVideoPlan(raw: RawPlan, p: Project, ctx: VideoContext): Plan {
  const most = ctx.seen ? EYES_MAX_STEPS : MAX_STEPS
  const notes: string[] = [...raw.cannot]
  const steps: PlanStep[] = []
  raw.steps.forEach((r, i) => {
    if (steps.length >= most) {
      if (i === most) notes.push(`Only the first ${most} steps are shown.`)
      return
    }
    const out = checkVideoStep(r, p, ctx, `s${i + 1}`)
    if ('step' in out) steps.push(out.step)
    else notes.push(out.note)
  })
  return { kind: 'video', summary: raw.summary, steps: joinHides(steps), notes }
}

// ---------- video: carrying the steps out ----------

const CARD_COLORS: Record<TitleStyle, (b: VideoContext['brand']) => Pick<TitleCard, 'bg' | 'align' | 'font'>> = {
  dark: () => ({ bg: ['#111827', '#111827'], align: 'center', font: 'sans' }),
  gradient: () => ({ bg: ['#4f46e5', '#9333ea'], align: 'center', font: 'sans' }),
  brand: (b) => ({ bg: [b.colors[0] ?? '#ef4444', b.colors[0] ?? '#ef4444'], align: 'left', font: b.fonts[0]?.name ?? 'sans' })
}

function titleClip(a: Extract<VideoAction, { op: 'title' }>, ctx: VideoContext, size: { width: number; height: number }): Clip {
  const base = CARD_COLORS[a.style](ctx.brand)
  return {
    id: newId('c'), kind: 'image', media: 'card', name: 'Title card', in: 0, out: a.seconds, hasAudio: false, volume: 1, track: '', start: 0, ...newClipBase(),
    width: size.width, height: size.height, card: { title: a.text, subtitle: a.subtitle, color: '#ffffff', ...base, ...a.card }
  }
}

export interface ApplyContext extends VideoContext {
  /** Size of the finished video in pixels (title cards are made that size). */
  size: { width: number; height: number }
  /** What was fetched and worked out for the steps before they are carried out (nothing: this is only to see how long the video would be). */
  ready?: Ready
}

/** The steps of this file (the others are in ai-more.ts). Cuts and comments use times in the video as it is now, so they come first; captions follow the cuts; titles go in last. */
const ORDER: Array<VideoAction['op']> = ['split', 'comment', 'hide', 'zoom', 'step', 'point', 'outline', 'spotlight', 'cut', 'cut_ums', 'cut_pauses', 'look', 'speed', 'camera', 'captions', 'title']

type Pt = [number, number]

/** The points of a mark that must stay in view. */
function pointsOf(a: Marking): Pt[] {
  if (a.op === 'step') return [[a.x, a.y]]
  if (a.op === 'point') return [[a.x1, a.y1], [a.x2, a.y2]]
  return [[a.x, a.y], [a.x + a.w, a.y + a.h]]
}

/** The time a zoom stands still (it glides in before and out after). */
const steady = (z: ZoomOverlay): [number, number] => [z.start + z.ease, z.end - z.ease]

/**
 * Comments and arrows stay where they are while the picture zooms, so one that points at something must be put where that thing is *in the
 * zoomed picture*, and only for as long as the zoom stands still.
 */
function seat(zooms: ZoomOverlay[], a: { from: number; to: number }, pts: Pt[]): { from: number; to: number; map: (q: Pt) => Pt; k: number } {
  const plain = { from: a.from, to: a.to, map: (q: Pt): Pt => q, k: 1 }
  const z = zooms.filter((o) => o.start < a.to && o.end > a.from).sort((m, n) => Math.min(n.end, a.to) - Math.max(n.start, a.from) - (Math.min(m.end, a.to) - Math.max(m.start, a.from)))[0]
  if (!z) return plain
  const t = zoomTarget(z)
  const map = ([x, y]: Pt): Pt => [r4((x - t.cx) * t.z + 0.5), r4((y - t.cy) * t.z + 0.5)]
  const [s0, s1] = steady(z)
  const inside: Pt = [Math.max(a.from, s0), Math.min(a.to, s1)]
  const visible = pts.every((q) => map(q).every((v) => v >= -0.001 && v <= 1.001))
  const before: Pt = [a.from, Math.min(a.to, z.start)]
  const after: Pt = [Math.max(a.from, z.end), a.to]
  const len = (w: Pt): number => w[1] - w[0]
  const clear = len(before) >= len(after) ? before : after
  if (visible && len(inside) >= Math.min(1, len(clear) + 1e-6)) return { from: inside[0], to: inside[1], map, k: t.z }
  return len(clear) >= 0.5 ? { ...plain, from: clear[0], to: clear[1] } : plain
}

/** Puts the ticked marks on the video (times and places are those of the video as it is now). */
function placeMarks(p: Project, marks: Marking[], ctx: VideoContext): Project {
  const color = ctx.brand.colors[0] ?? '#ef4444'
  const hides: Overlay[] = marks.flatMap((a) =>
    a.op !== 'hide' ? [] : [...a.windows.map(([from, to]) => ({ x: a.x, y: a.y, w: a.w, h: a.h, from, to })), ...(a.moves ?? [])].map((b): Overlay => ({
      id: newId('o'), kind: 'blur', start: b.from, end: b.to, fade: false, x: b.x, y: b.y, w: b.w, h: b.h, mode: 'pixelate', strength: 10, strong: true
    })))
  // a zoom that was asked for takes the place of an automatic one
  const wanted = marks.filter((m) => m.op === 'zoom') as Array<Extract<Marking, { op: 'zoom' }>>
  const gives = (o: Overlay): boolean => o.kind === 'zoom' && o.auto === 'made' && wanted.some((w) => w.from < o.end && w.to > o.start)
  p = { ...p, overlays: p.overlays.filter((o) => !gives(o)) }
  const mine = p.overlays.filter((o): o is ZoomOverlay => o.kind === 'zoom')
  const rest = marks.filter((a): a is Exclude<Marking, { op: 'hide' | 'zoom' }> => a.op !== 'hide' && a.op !== 'zoom').sort((a, b) => a.from - b.from)

  const zooms: ZoomOverlay[] = []
  for (const a of marks.filter((m): m is Extract<Marking, { op: 'zoom' }> => m.op === 'zoom').sort((m, n) => m.from - n.from)) {
    // two zooms at the same time would add up: the later one waits for the earlier one
    let start = a.from
    let end = a.to
    for (const z of [...mine, ...zooms]) {
      if (z.end <= start || z.start >= end) continue
      if (z.start <= start) start = z.end
      else end = z.start
    }
    if (end - start < 2) continue
    // wide enough for whatever is pointed at while it is zoomed in
    let [x0, y0, x1, y1] = [a.x, a.y, a.x + a.w, a.y + a.h]
    for (const m of rest) {
      if (Math.min(m.to, end) - Math.max(m.from, start) < (m.to - m.from) / 2) continue
      for (const [x, y] of pointsOf(m)) {
        x0 = Math.min(x0, Math.max(0, x - 0.05))
        y0 = Math.min(y0, Math.max(0, y - 0.05))
        x1 = Math.max(x1, Math.min(1, x + 0.05))
        y1 = Math.max(y1, Math.min(1, y + 0.05))
      }
    }
    if (Math.max(x1 - x0, y1 - y0) > 0.9) continue
    zooms.push({ id: newId('o'), kind: 'zoom', start, end, fade: false, x: r4(x0), y: r4(y0), w: r4(x1 - x0), h: r4(y1 - y0), ease: 0.6 })
  }

  const drawn: Overlay[] = []
  let n = p.overlays.filter((o) => o.kind === 'step').length
  for (const a of rest) {
    const s = seat([...mine, ...zooms], a, pointsOf(a))
    const base = { start: s.from, end: s.to, fade: true }
    if (a.op === 'point') {
      const [x1, y1] = s.map([a.x1, a.y1])
      const [x2, y2] = s.map([a.x2, a.y2])
      drawn.push({ ...base, id: newId('o'), kind: 'arrow', x1, y1, x2, y2, color: a.color ?? color, width: 9 })
    } else if (a.op === 'step') {
      const [x, y] = s.map([a.x, a.y])
      const size = 32
      const w = Math.min(0.36, (a.text.length * size * 0.58 + 60) / (1080 * ctx.aspect))
      const gap = 52 / (1080 * ctx.aspect)
      const left = x + gap + w > 0.99
      drawn.push({ ...base, id: newId('o'), kind: 'step', x, y, n: ++n, color: a.color ?? color, size: 44 })
      drawn.push({
        ...base, id: newId('o'), kind: 'text', x: r4(clamp(left ? x - gap - w : x + gap, 0.01, 0.99 - w)), y: r4(clamp(y - 0.032, 0.01, 0.9)), w: r4(w), text: a.text, size,
        color: '#ffffff', bg: 'rgba(17,24,39,0.88)', font: 'sans', align: 'left', tx: 0.5, ty: 0.5
      })
    } else {
      const [x, y] = s.map([a.x, a.y])
      const at = { x, y, w: r4(a.w * s.k), h: r4(a.h * s.k) }
      if (a.op === 'outline') drawn.push({ ...base, id: newId('o'), kind: 'box', ...at, color: a.color ?? color, width: 6, radius: 14, fill: null })
      else drawn.push({ ...base, id: newId('o'), kind: 'spotlight', ...at, shape: 'rect', dim: 0.6 })
    }
  }
  return { ...p, overlays: [...p.overlays, ...hides, ...zooms, ...drawn] }
}

/**
 * The project after carrying out the ticked steps (ids in `chosen`). Pure: the editor passes the result to its undo step, so one Undo
 * brings everything back. Steps that can't be done (`needs`) are skipped.
 */
export function applyVideoPlan(p: Project, plan: Plan, chosen: ReadonlySet<string>, ctx: ApplyContext): Project {
  const steps = plan.steps.filter((s) => chosen.has(s.id) && !s.needs && (ORDER.includes((s.action as VideoAction).op) || isMore(s.action)))
  const by = (op: VideoAction['op']): PlanStep[] => steps.filter((s) => s.action.op === op)
  const more = steps.filter((s): s is PlanStep & Step => isMore(s.action))
  const mctx = { duration: ctx.duration, aspect: ctx.aspect, fonts: ctx.fonts ?? [], files: ctx.files ?? [], size: ctx.size, ready: ctx.ready }
  // first what is changed by its name (before anything is cut in two and gets another one)
  let next = applyFirst(p, more, mctx)
  for (const s of by('look')) {
    const a = s.action as Extract<VideoAction, { op: 'look' }>
    if (a.clips) next = { ...next, clips: next.clips.map((c) => (a.clips!.includes(c.id) ? { ...c, look: a.look } : c)) }
  }
  const things = applyThings(next, more)
  next = things.project

  for (const s of by('split')) {
    const a = s.action as Extract<VideoAction, { op: 'split' }>
    next = splitAt(next, a.at)?.project ?? next
  }
  for (const s of by('comment')) next = { ...next, overlays: [...next.overlays, commentOverlay(s.action as Extract<VideoAction, { op: 'comment' }>, totalDuration(next), ctx.aspect)] }
  const marks = steps.map((s) => s.action).filter(isMarking)
  if (marks.length) next = placeMarks(next, marks, ctx)
  // the latest stretch first, so the times of the earlier ones are still right; between words the music plays on
  const clock = new Clock()
  const parts = [...by('cut').flatMap((s) => s.spans ?? []), ...things.holes]
  const spans = mergeSpans([...parts, ...by('cut_ums').flatMap((s) => s.spans ?? []), ...by('cut_pauses').flatMap((s) => s.spans ?? []), ...by('cut_words').flatMap((s) => s.spans ?? [])])
  const media = Object.keys(p.transcripts ?? {})
  for (const [from, end] of [...spans].reverse()) {
    if (end <= from || from >= totalDuration(next)) continue
    const [a, to] = snapSpan(next, from, Math.min(end, totalDuration(next)))
    next = parts.some((x) => x[0] < end && x[1] > from) ? removeSpan(next, a, to) : takeOut(next, [[a, to]], media)
    clock.cut(a, to)
  }
  const titles = by('title').map((s) => s.action as Extract<VideoAction, { op: 'title' }>)
  next = applyTimes(next, more, clock, mctx, things.carried, titles.flatMap((a) => (typeof a.at === 'number' ? [{ clip: titleClip(a, ctx, ctx.size), at: a.at }] : [])))
  next = applyLast(next, more, clock, mctx)
  next = applyMoves(next, things.moved, clock)
  for (const s of by('look')) {
    const a = s.action as Extract<VideoAction, { op: 'look' }>
    if (!a.clips) next = { ...next, clips: next.clips.map((c) => (c.kind !== 'image' && !isFloating(c) ? { ...c, look: a.look } : c)) }
  }
  for (const s of by('speed')) next = { ...next, speed: (s.action as Extract<VideoAction, { op: 'speed' }>).speed }
  for (const s of by('camera')) {
    const a = s.action as Extract<VideoAction, { op: 'camera' }>
    next = { ...next, clips: next.clips.map((c) => (isFloating(c) ? { ...c, box: { ...c.box, ...windowCorner(c, ctx.aspect, a.corner) } } : c)) }
  }
  for (const s of by('captions')) {
    const a = s.action as Extract<VideoAction, { op: 'captions' }>
    next = withCaptions(next)
    if (a.style) next = styleCaptions(next, a.style)
  }
  // (words that were cut are not in the captions any more)
  if (!by('captions').length && by('cut_words').length && hasCaptions(next)) next = withCaptions(next)
  for (const a of titles.filter((x) => x.at === 'end')) next = addClip(next, titleClip(a, ctx, ctx.size), totalDuration(next)).project
  for (const a of titles.filter((x) => x.at === 'start').reverse()) next = insertClipPushing(next, titleClip(a, ctx, ctx.size), 0).project
  return next
}

function commentOverlay(a: Extract<VideoAction, { op: 'comment' }>, D: number, aspect: number): Overlay {
  const as = a.as ?? {}
  const base: TextOverlay = {
    id: newId('o'), kind: 'text', start: a.at, end: Math.min(D, a.at + a.seconds), fade: true, x: 0.1, y: 0.8, w: 0.8, text: a.text, size: 40,
    color: '#ffffff', bg: 'rgba(0,0,0,0.62)', font: 'sans', align: 'center', tx: 0.5, ty: 0.5
  }
  if (as.style === 'bubble') Object.assign(base, { kind: 'bubble', w: 0.3, x: 0.3, y: 0.3, size: 34, color: '#111827', bg: '#ffffff', align: 'left', ty: 0.62 })
  if (as.style === 'note') Object.assign(base, { kind: 'note', w: 0.24, x: 0.08, y: 0.12, size: 30, color: '#1f2937', bg: '#fde047', align: 'left' })
  if (as.size) base.size = as.size
  if (as.color) base.color = as.color
  if (as.bg !== undefined) base.bg = as.bg
  if (as.font) base.font = as.font
  if (as.spot) {
    if (base.kind === 'text' && as.spot.includes('-')) base.w = 0.4
    Object.assign(base, placeAt(as.spot, base.w, rowsHigh(base, aspect)))
    if (base.kind === 'bubble') base.ty = Math.min(0.98, base.y + rowsHigh(base, aspect) + 0.12)
  }
  return base
}

/** How long the finished video plays (the whole-video speed counts). */
export const finishedLength = (p: Project): number => totalDuration(p) / p.speed

/** How long the finished video would be after the ticked steps. */
export function lengthAfter(p: Project, plan: Plan, chosen: ReadonlySet<string>, ctx: ApplyContext): number {
  return finishedLength(applyVideoPlan(p, plan, chosen, ctx))
}

/** Would the ticked cuts leave (next to) nothing of the video? Then they must not be applied. */
export function cutsEverything(p: Project, plan: Plan, chosen: ReadonlySet<string>): boolean {
  const spans = mergeSpans(plan.steps.filter((s) => chosen.has(s.id) && !s.needs).flatMap((s) => s.spans ?? []))
  return spans.length > 0 && totalDuration(p) - total(spans) < MIN_LEFT
}

// ---------- screenshots: checking the steps ----------

export interface SentPicture {
  /** The size of the picture the AI was shown, pixels (the real screenshot may be bigger). */
  width: number
  height: number
}

/** Smaller than this (pixels of the picture the AI saw) is not a box but a slip. */
const MIN_BOX = 3

function boxOf(raw: Record<string, unknown>, sent: SentPicture): { x: number; y: number; w: number; h: number } | null {
  const x = num(raw.x)
  const y = num(raw.y)
  const w = num(raw.w)
  const h = num(raw.h)
  if (x === null || y === null || w === null || h === null || w <= 0 || h <= 0) return null
  const x0 = clamp(x / sent.width, 0, 1)
  const y0 = clamp(y / sent.height, 0, 1)
  const x1 = clamp((x + w) / sent.width, 0, 1)
  const y1 = clamp((y + h) / sent.height, 0, 1)
  if ((x1 - x0) * sent.width < MIN_BOX || (y1 - y0) * sent.height < MIN_BOX) return null
  return { x: r4(x0), y: r4(y0), w: r4(x1 - x0), h: r4(y1 - y0) }
}

const pct = (n: number): string => `${Math.round(n * 100)}%`

function checkShotStep(raw: Record<string, unknown>, sent: SentPicture, id: string, noPictures?: string): { step: PlanStep } | { note: string } {
  const op = str(raw.op, 24)
  const detail = str(raw.why, 160)
  // "the Save button" and "Save button" are the same thing
  const about = str(raw.label, 40).replace(/^(the|an?)\s+/i, '')
  const step = (action: ShotAction, title: string, word: string): { step: PlanStep } => ({ step: { id, action, title, detail, about, tag: about ? `${word} · ${about}` : word } })
  const where = (x: number, y: number): string => `${pct(x)} across, ${pct(y)} down`
  const own = colorOf(raw.color)
  const tint = own ? { color: own } : {}
  switch (op) {
    case 'blur':
    case 'pixelate': {
      const b = boxOf(raw, sent)
      if (!b) return { note: 'A blur had no usable box on the picture, so it was left out.' }
      const mode = op === 'pixelate' || raw.mode === 'pixelate' ? 'pixelate' : 'blur'
      return step({ op: 'blur', ...b, mode }, `${mode === 'pixelate' ? 'Pixelate' : 'Blur'} ${about ? `the ${about}` : `one part (${where(b.x, b.y)})`}`, mode)
    }
    case 'arrow': {
      const x1 = num(raw.x1)
      const y1 = num(raw.y1)
      const x2 = num(raw.x2)
      const y2 = num(raw.y2)
      if (x1 === null || y1 === null || x2 === null || y2 === null) return { note: 'An arrow had no start or end point, so it was left out.' }
      const a = { x1: r4(clamp(x1 / sent.width, 0, 1)), y1: r4(clamp(y1 / sent.height, 0, 1)), x2: r4(clamp(x2 / sent.width, 0, 1)), y2: r4(clamp(y2 / sent.height, 0, 1)) }
      if (Math.hypot((a.x2 - a.x1) * sent.width, (a.y2 - a.y1) * sent.height) < 10) return { note: 'An arrow was too short, so it was left out.' }
      return step({ op: 'arrow', ...a, ...tint }, about ? `Arrow to the ${about}` : `Draw an arrow (ends ${where(a.x2, a.y2)})`, 'arrow')
    }
    case 'box':
    case 'circle':
    case 'highlight': {
      const b = boxOf(raw, sent)
      if (!b) return { note: `A ${op} had no usable place on the picture, so it was left out.` }
      if (op === 'highlight') return step({ op: 'mark', ...b, ...tint }, about ? `Highlight the ${about}` : `Highlight a part (${where(b.x, b.y)})`, 'highlight')
      const name = op === 'circle' ? 'Circle' : 'Box'
      return step({ op, ...b, ...tint }, about ? `${name} round the ${about}` : `Draw a ${op} (${where(b.x, b.y)})`, op)
    }
    case 'picture': {
      const prompt = str(raw.prompt, 1500)
      if (!prompt) return { note: 'A picture had no description, so it was left out.' }
      const aspect = raw.shape === 'wide' ? 16 / 9 : raw.shape === 'tall' ? 9 / 16 : 1
      const w = clamp((num(raw.w) ?? sent.width * 0.3) / sent.width, 0.03, 1)
      const h = (w * sent.width) / aspect / sent.height
      const at = { x: r4(clamp((num(raw.x) ?? 0) / sent.width, 0, Math.max(0, 1 - w))), y: r4(clamp((num(raw.y) ?? 0) / sent.height, 0, Math.max(0, 1 - h))), w: r4(w) }
      const made = step({ op: 'drawing', id, prompt, aspect, ...at }, `New picture (${pct(w)} wide): “${prompt.length > 90 ? `${prompt.slice(0, 89)}…` : prompt}”`, 'new picture')
      return { step: { ...made.step, needs: noPictures ?? 'Not made yet.', ...(noPictures ? {} : { help: 'picture' as const }) } }
    }
    case 'text': {
      const text = str(raw.text, 60)
      const x = num(raw.x)
      const y = num(raw.y)
      if (!text || x === null || y === null) return { note: 'A text label had no words or no place, so it was left out.' }
      const a = { x: r4(clamp(x / sent.width, 0, 1)), y: r4(clamp(y / sent.height, 0, 1)) }
      const big = num(raw.size)
      return step({ op: 'text', ...a, text, ...tint, ...(big !== null ? { big: r4(clamp(big / sent.height, 0.01, 0.4)) } : {}) }, `Write "${text}"`, 'text')
    }
    case 'crop': {
      const b = boxOf(raw, sent)
      if (!b) return { note: 'A crop had no usable box on the picture, so it was left out.' }
      if (b.w < 0.05 || b.h < 0.05) return { note: 'A crop was far too small, so it was left out.' }
      return step({ op: 'crop', ...b }, about ? `Crop to the ${about}` : `Crop to ${pct(b.w)} × ${pct(b.h)} of the picture`, 'crop')
    }
    default:
      return { note: op ? `I can't do "${op}" yet, so that step was left out.` : 'A step had no name, so it was left out.' }
  }
}

/** Checks the AI's screenshot steps and turns their positions (pixels of the picture it saw) into fractions of the real screenshot. */
export function resolveShotPlan(raw: RawPlan, sent: SentPicture, noPictures?: string): Plan {
  const notes: string[] = [...raw.cannot]
  const steps: PlanStep[] = []
  raw.steps.forEach((r, i) => {
    if (steps.length >= SHOT_MAX_STEPS) {
      if (i === SHOT_MAX_STEPS) notes.push(`Only the first ${SHOT_MAX_STEPS} steps are shown. Apply them, then ask again for the rest.`)
      return
    }
    const out = checkShotStep(r, sent, `s${i + 1}`, noPictures)
    if ('note' in out) notes.push(out.note)
    else if (out.step.action.op === 'crop' && steps.some((s) => s.action.op === 'crop')) notes.push('A picture can be cropped once at a time, so the second crop was left out.')
    else steps.push(out.step)
  })
  return { kind: 'shot', summary: raw.summary, steps, notes }
}

/** Steps shown as one line with one tick: all the blurs over the same kind of thing go together. */
export interface ShotGroup {
  ids: string[]
  title: string
  detail: string
}

export function groupShot(steps: PlanStep[]): ShotGroup[] {
  const groups = new Map<string, PlanStep[]>()
  for (const s of steps) {
    const a = s.action
    const key = a.op === 'blur' ? `${a.mode}|${(s.about ?? '').toLowerCase()}` : s.id
    groups.set(key, [...(groups.get(key) ?? []), s])
  }
  return [...groups.values()].map((g) => {
    const a = g[0].action
    const verb = a.op === 'blur' && a.mode === 'pixelate' ? 'Pixelate' : 'Blur'
    return {
      ids: g.map((s) => s.id),
      title: g.length === 1 ? g[0].title : g[0].about ? `${verb} ${g.length} × ${g[0].about}` : `${verb} ${g.length} parts`,
      detail: g.find((s) => s.detail)?.detail ?? ''
    }
  })
}

const SHOT_ORDER = ['blur', 'drawing', 'mark', 'circle', 'box', 'arrow', 'text', 'crop']

/** The order the ticked steps are carried out in: hiding first (so a blur never smears an arrow), cropping last (positions are of the whole picture). */
export const shotActions = (steps: PlanStep[]): ShotAction[] =>
  steps.map((s) => s.action as ShotAction).sort((a, b) => SHOT_ORDER.indexOf(a.op) - SHOT_ORDER.indexOf(b.op))

/**
 * The biggest picture a service looks at without shrinking it first. If it did shrink it, every position it gives back would be off.
 * Anthropic's numbers are from its "image coordinates" guide (December 2026) and hold for all the models offered here; the smaller
 * limits are its older models' and are used for every other service.
 */
export interface PictureLimit {
  side: number
  tokens: number
}
export const ANTHROPIC_PICTURE: PictureLimit = { side: 2576, tokens: 4784 }
export const OTHER_PICTURE: PictureLimit = { side: 1568, tokens: 1568 }

/** Services refuse a picture file over 5 MB once it is written out as text, which makes it a third longer. */
export const MAX_SENT_BYTES = 3_700_000

/** What a picture costs to look at: one token for each square of 28 pixels. */
export const pictureTokens = (width: number, height: number): number => Math.ceil(width / 28) * Math.ceil(height / 28)

/** The size of the copy the AI sees: as big as the service takes as it is, never bigger than the original. */
export function sentSize(width: number, height: number, limit: PictureLimit = OTHER_PICTURE): SentPicture {
  const fits = (w: number, h: number): boolean => Math.ceil(Math.max(w, h) / 28) * 28 <= limit.side && pictureTokens(w, h) <= limit.tokens
  if (fits(width, height)) return { width, height }
  const at = (long: number): SentPicture => {
    const short = Math.max(1, Math.round((long * Math.min(width, height)) / Math.max(width, height)))
    return width >= height ? { width: long, height: short } : { width: short, height: long }
  }
  let lo = 1
  let hi = Math.max(width, height)
  while (lo + 1 < hi) {
    const mid = Math.floor((lo + hi) / 2)
    const s = at(mid)
    if (fits(s.width, s.height)) lo = mid
    else hi = mid
  }
  return at(lo)
}

// ---------- on the whole ----------

/** The steps that can be ticked (the rest are shown greyed out with their reason). */
export const doable = (plan: Plan): PlanStep[] => plan.steps.filter((s) => !s.needs)
