import {
  addClip, cleanLook, insertClipPushing, isFloating, LOOK_PRESETS, newClipBase, newId, removeSpan, SPEEDS, splitAt, totalDuration, windowCorner,
  type Clip, type Corner, type Look, type Overlay, type Project, type TextOverlay, type TitleCard
} from './project.ts'
import { transcriptLines, withCaptions } from './transcript.ts'

/**
 * The "Ask AI" helper. The AI never edits anything itself: it answers with a *plan* (a short list of steps written as JSON), the app checks
 * every step against the list below, shows the plan, and only the steps the person ticks and applies are carried out, by the same
 * functions the editor's own buttons use. Anything the AI says that is not on the list is thrown away.
 */

export const MAX_STEPS = 12
/** A screenshot can need many small blurs (one per name in a list), and leaving some out would be worse than a long plan. */
export const SHOT_MAX_STEPS = 60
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
  | { op: 'title'; text: string; subtitle: string; seconds: number; at: 'start' | 'end'; style: TitleStyle }
  | { op: 'captions' }
  | { op: 'look'; preset: string | null; look: Look }
  | { op: 'speed'; speed: number }
  | { op: 'comment'; text: string; at: number; seconds: number }
  | { op: 'camera'; corner: Corner }
  | { op: 'split'; at: number }

/** A screenshot step. Positions are fractions of the picture (0–1), already scaled back from the (smaller) picture the AI looked at. */
export type ShotAction =
  | { op: 'blur'; x: number; y: number; w: number; h: number; mode: 'blur' | 'pixelate' }
  | { op: 'arrow'; x1: number; y1: number; x2: number; y2: number }
  | { op: 'box'; x: number; y: number; w: number; h: number }
  | { op: 'text'; x: number; y: number; text: string }
  | { op: 'crop'; x: number; y: number; w: number; h: number }

export type Action = VideoAction | ShotAction

export interface PlanStep {
  id: string
  action: Action
  /** What the step does, in plain words (written by the app from the checked values, not by the AI). */
  title: string
  /** The AI's reason, if it gave one. */
  detail: string
  /** Screenshots: two or three words for the marker on the picture ("blur · email address"). */
  tag?: string
  /** Screenshots: what the step is about, as the AI named it ("email address"), or nothing. */
  about?: string
  /** Video cuts: the stretches (in the video as it is now) that go, sorted and not touching. */
  spans?: Array<[number, number]>
  /** Video cuts: seconds taken out. */
  saves?: number
  /** Why the step can't be done yet (for example the pauses need a transcript). The step is shown but not ticked. */
  needs?: string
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

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null)
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))
/** Positions are kept to four decimals (a hundredth of a pixel on a 4K picture), so 0.2 stays 0.2. */
const r4 = (v: number): number => Math.round(v * 10000) / 10000
const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '')
const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null)

export interface RawPlan {
  summary: string
  steps: Array<Record<string, unknown>>
  cannot: string[]
}

/** The shape of every answer: { summary, steps: [{ op, ...values, why }], cannot: [...] }. Null when it isn't that. */
export function readRawPlan(text: string): RawPlan | null {
  const root = rec(extractJson(text))
  if (!root || !Array.isArray(root.steps)) return null
  const steps = root.steps.map(rec).filter((s): s is Record<string, unknown> => !!s)
  const cannot = Array.isArray(root.cannot) ? root.cannot.map((c) => str(c, 200)).filter(Boolean).slice(0, 6) : []
  return { summary: str(root.summary, 240), steps, cannot }
}

// ---------- time words ----------

/** 192.4 → "3:12", 7 → "0:07". */
export function clockText(sec: number): string {
  const s = Math.max(0, Math.round(sec))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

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
  const lines = transcriptLines(p)
  const out: Array<[number, number]> = []
  let heard = 0
  let seen = false
  for (const l of lines) {
    if (seen) {
      const gap = l.start - heard
      if (gap >= minGap) {
        const a = heard + PAUSE_KEEP / 2
        const b = Math.min(duration, l.start - PAUSE_KEEP / 2)
        if (b - a >= MIN_CUT) out.push([a, b])
      }
    }
    heard = Math.max(heard, l.end)
    seen = true
  }
  return out
}

const total = (spans: Array<[number, number]>): number => spans.reduce((n, [a, b]) => n + (b - a), 0)

/** The video steps that need a transcript or a face camera say so, instead of silently doing nothing. */
const NEEDS_TRANSCRIPT = 'Needs the Transcript tool first (it writes down what is said).'

function checkVideoStep(raw: Record<string, unknown>, p: Project, ctx: VideoContext, id: string): { step: PlanStep } | { note: string } {
  const op = str(raw.op, 24)
  const detail = str(raw.why, 160)
  const D = ctx.duration
  const step = (action: VideoAction, title: string, extra: Partial<PlanStep> = {}): { step: PlanStep } => ({ step: { id, action, title, detail, ...extra } })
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
      if (!transcriptLines(p).length) return step({ op: 'cut_pauses', minGap }, 'Cut the long pauses', { needs: NEEDS_TRANSCRIPT })
      const spans = pauseSpans(p, minGap, D)
      if (!spans.length) return { note: `There are no pauses longer than ${minGap} seconds between the words, so nothing needs cutting.` }
      const n = spans.length
      return step({ op: 'cut_pauses', minGap }, `Cut ${n} long pause${n === 1 ? '' : 's'} (saves ${saved(total(spans))})`, { spans, saves: total(spans) })
    }
    case 'title': {
      const text = str(raw.text, 80)
      if (!text) return { note: 'A title had no words, so it was left out.' }
      const style: TitleStyle = raw.style === 'gradient' || raw.style === 'brand' ? raw.style : 'dark'
      const at = raw.at === 'end' ? 'end' : 'start'
      const seconds = clamp(num(raw.seconds) ?? 3, 1, 8)
      const subtitle = str(raw.subtitle, 120)
      return step({ op: 'title', text, subtitle, seconds, at, style }, `Add a title "${text}" at the ${at} (${Math.round(seconds * 10) / 10} s)`)
    }
    case 'captions':
      return step({ op: 'captions' }, 'Add captions from the transcript', transcriptLines(p).length ? {} : { needs: NEEDS_TRANSCRIPT })
    case 'look': {
      const presetId = str(raw.preset, 24).toLowerCase()
      const preset = LOOK_PRESETS.find((x) => x.id === presetId)
      const custom = rec(raw.look)
      if (!preset && !custom) return { note: 'A colour change named a look that does not exist, so it was left out.' }
      const look = preset ? preset.look : cleanLook({ brightness: num(custom?.brightness) ?? undefined, contrast: num(custom?.contrast) ?? undefined, saturation: num(custom?.saturation) ?? undefined, warmth: num(custom?.warmth) ?? undefined })
      return step({ op: 'look', preset: preset?.id ?? null, look }, `Change the colours (${preset ? preset.name : 'adjusted'})`)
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
      return step({ op: 'comment', text, at: start, seconds }, `Add a comment at ${clockText(start)}: "${text.length > 40 ? `${text.slice(0, 39)}…` : text}"`)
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
    default:
      return { note: op ? `I can't do "${op}" yet, so that step was left out.` : 'A step had no name, so it was left out.' }
  }
}

/** Checks the AI's steps against what the editor can do and works out what each one would change. */
export function resolveVideoPlan(raw: RawPlan, p: Project, ctx: VideoContext): Plan {
  const notes: string[] = [...raw.cannot]
  const steps: PlanStep[] = []
  raw.steps.forEach((r, i) => {
    if (steps.length >= MAX_STEPS) {
      if (i === MAX_STEPS) notes.push(`Only the first ${MAX_STEPS} steps are shown.`)
      return
    }
    const out = checkVideoStep(r, p, ctx, `s${i + 1}`)
    if ('step' in out) steps.push(out.step)
    else notes.push(out.note)
  })
  return { kind: 'video', summary: raw.summary, steps, notes }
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
    width: size.width, height: size.height, card: { title: a.text, subtitle: a.subtitle, color: '#ffffff', ...base }
  }
}

export interface ApplyContext extends VideoContext {
  /** Size of the finished video in pixels (title cards are made that size). */
  size: { width: number; height: number }
}

/** The finished video's order of work: cuts and comments use times in the video as it is now, so they come first; captions follow the cuts; titles go in last. */
const ORDER: Array<VideoAction['op']> = ['split', 'comment', 'cut', 'cut_pauses', 'look', 'speed', 'camera', 'captions', 'title']

/**
 * The project after carrying out the ticked steps (ids in `chosen`). Pure: the editor passes the result to its undo step, so one Undo
 * brings everything back. Steps that can't be done (`needs`) are skipped.
 */
export function applyVideoPlan(p: Project, plan: Plan, chosen: ReadonlySet<string>, ctx: ApplyContext): Project {
  const steps = plan.steps.filter((s) => chosen.has(s.id) && !s.needs && ORDER.includes((s.action as VideoAction).op))
  const by = (op: VideoAction['op']): PlanStep[] => steps.filter((s) => s.action.op === op)
  let next = p

  for (const s of by('split')) {
    const a = s.action as Extract<VideoAction, { op: 'split' }>
    next = splitAt(next, a.at)?.project ?? next
  }
  for (const s of by('comment')) {
    const a = s.action as Extract<VideoAction, { op: 'comment' }>
    const o: TextOverlay = {
      id: newId('o'), kind: 'text', start: a.at, end: Math.min(totalDuration(next), a.at + a.seconds), fade: true, x: 0.1, y: 0.8, w: 0.8, text: a.text, size: 40,
      color: '#ffffff', bg: 'rgba(0,0,0,0.62)', font: 'sans', align: 'center', tx: 0.5, ty: 0.5
    }
    next = { ...next, overlays: [...next.overlays, o as Overlay] }
  }
  const spans = mergeSpans([...by('cut'), ...by('cut_pauses')].flatMap((s) => s.spans ?? []))
  // the latest stretch first, so the times of the earlier ones are still right
  for (const [a, b] of [...spans].reverse()) if (b > a) next = removeSpan(next, a, Math.min(b, totalDuration(next) + 1e-6))
  for (const s of by('look')) {
    const a = s.action as Extract<VideoAction, { op: 'look' }>
    next = { ...next, clips: next.clips.map((c) => (c.kind !== 'image' && !isFloating(c) ? { ...c, look: a.look } : c)) }
  }
  for (const s of by('speed')) next = { ...next, speed: (s.action as Extract<VideoAction, { op: 'speed' }>).speed }
  for (const s of by('camera')) {
    const a = s.action as Extract<VideoAction, { op: 'camera' }>
    next = { ...next, clips: next.clips.map((c) => (isFloating(c) ? { ...c, box: { ...c.box, ...windowCorner(c, ctx.aspect, a.corner) } } : c)) }
  }
  if (by('captions').length) next = withCaptions(next)
  for (const s of by('title')) {
    const a = s.action as Extract<VideoAction, { op: 'title' }>
    const clip = titleClip(a, ctx, ctx.size)
    next = a.at === 'start' ? insertClipPushing(next, clip, 0).project : addClip(next, clip, totalDuration(next)).project
  }
  return next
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

function checkShotStep(raw: Record<string, unknown>, sent: SentPicture, id: string): { step: PlanStep } | { note: string } {
  const op = str(raw.op, 24)
  const detail = str(raw.why, 160)
  // "the Save button" and "Save button" are the same thing
  const about = str(raw.label, 40).replace(/^(the|an?)\s+/i, '')
  const step = (action: ShotAction, title: string, word: string): { step: PlanStep } => ({ step: { id, action, title, detail, about, tag: about ? `${word} · ${about}` : word } })
  const where = (x: number, y: number): string => `${pct(x)} across, ${pct(y)} down`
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
      return step({ op: 'arrow', ...a }, about ? `Arrow to the ${about}` : `Draw an arrow (ends ${where(a.x2, a.y2)})`, 'arrow')
    }
    case 'box':
    case 'highlight': {
      const b = boxOf(raw, sent)
      if (!b) return { note: 'A box had no usable place on the picture, so it was left out.' }
      return step({ op: 'box', ...b }, about ? `Box round the ${about}` : `Draw a box (${where(b.x, b.y)})`, 'box')
    }
    case 'text': {
      const text = str(raw.text, 60)
      const x = num(raw.x)
      const y = num(raw.y)
      if (!text || x === null || y === null) return { note: 'A text label had no words or no place, so it was left out.' }
      const a = { x: r4(clamp(x / sent.width, 0, 1)), y: r4(clamp(y / sent.height, 0, 1)) }
      return step({ op: 'text', ...a, text }, `Write "${text}"`, 'text')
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
export function resolveShotPlan(raw: RawPlan, sent: SentPicture): Plan {
  const notes: string[] = [...raw.cannot]
  const steps: PlanStep[] = []
  raw.steps.forEach((r, i) => {
    if (steps.length >= SHOT_MAX_STEPS) {
      if (i === SHOT_MAX_STEPS) notes.push(`Only the first ${SHOT_MAX_STEPS} steps are shown. Apply them, then ask again for the rest.`)
      return
    }
    const out = checkShotStep(r, sent, `s${i + 1}`)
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

const SHOT_ORDER = ['blur', 'box', 'arrow', 'text', 'crop']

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
