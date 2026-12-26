import { clipEnd, trackById, type BlurOverlay, type Click, type Project } from './project.ts'
import type { Rect } from './types.ts'

/** One step of a written guide: a moment of the recording, the mark in its picture, and what to do. */
export interface GuideStep {
  id: string
  /** Seconds into the recording: cutting the video afterwards doesn't change a guide. */
  t: number
  text: string
  /** Where the click was, in the recording's picture (0–1). None for a step without a mark (a shortcut, or a picture added by hand). */
  mark?: { x: number; y: number; /** It was dragged to here. */ to?: { x: number; y: number } }
  /** The whole picture, not only the part round the mark. */
  whole?: boolean
}

export interface Guide {
  title: string
  /** A few words under the title ('' for none). */
  intro: string
  steps: GuideStep[]
}

/** Two presses on one spot within this time are a double click (seconds, and part of the picture). */
const DOUBLE = 0.55
const SPOT = 0.012
export const MOST_STEPS = 200

const quoted = (name: string): string => `“${name}”`
/** "Save as…" and "Save as..." are one name, and "Open Ctrl+O" is called "Open". */
const tidyName = (name: string): string => name.replace(/\s+(Ctrl|Alt|Shift|Win)\s?\+\s?\S+$/i, '').replace(/\.{3}$/, '…').trim()

/** What to do, in words, from what Windows calls the thing that was clicked. */
export function stepText(k: Click, how: 'click' | 'double' | 'drag'): string {
  const kind = k.what?.kind ?? ''
  const name = tidyName(k.what?.name ?? '')
  if (how === 'drag') return name ? `Drag ${quoted(name)} to where the arrow points.` : 'Drag from here to where the arrow points.'
  const act = how === 'double' ? 'Double-click' : k.right ? 'Right-click' : 'Click'
  if (kind === 'password') return `${act} in the password box.`
  if (kind === 'edit') return name ? `${act} in the ${quoted(name)} box.` : `${act} in this box.`
  if (!name) return `${act} here.`
  if (act !== 'Click') return `${act} ${quoted(name)}.`
  switch (kind) {
    case 'hyperlink':
      return `Click the link ${quoted(name)}.`
    case 'tabitem':
      return `Open the ${quoted(name)} tab.`
    case 'menuitem':
      return `Choose ${quoted(name)}.`
    case 'combobox':
      return `Open the ${quoted(name)} list.`
    case 'listitem':
    case 'treeitem':
    case 'dataitem':
      return `Choose ${quoted(name)}.`
    default:
      return `Click ${quoted(name)}.`
  }
}

const near = (a: { x: number; y: number }, b: { x: number; y: number }): boolean => Math.abs(a.x - b.x) <= SPOT && Math.abs(a.y - b.y) <= SPOT

/** Is this moment of the recording still in the edited video? */
const inVideo = (p: Project, t: number): boolean =>
  p.clips.some((c) => c.kind === 'recording' && !trackById(p, c.track)?.hidden && t >= c.in && t < c.out)

/** The steps for what was clicked (and which shortcuts were pressed) in the part of the recording that is still in the video. */
export function guideSteps(p: Project): GuideStep[] {
  const clicks = (p.clicks?.at ?? []).filter((k) => inVideo(p, k.t) && (!p.crop || inside(p.crop, k)))
  const out: Array<GuideStep & { click?: Click; how?: 'click' | 'double' | 'drag'; key?: string; times?: number }> = []
  for (const k of clicks) {
    const last = out[out.length - 1]
    if (k.up) {
      if (last?.mark && last.click && last.how === 'click') {
        last.mark.to = { x: k.x, y: k.y }
        last.how = 'drag'
      }
      continue
    }
    if (last?.click && last.mark && !last.mark.to && !k.right && !last.click.right && k.t - last.t <= DOUBLE && near(last.click, k)) {
      last.how = 'double'
      continue
    }
    out.push({ id: '', t: k.t, text: '', mark: { x: k.x, y: k.y }, click: k, how: 'click' })
  }
  for (const k of p.keys?.at ?? []) if (inVideo(p, k.t)) out.push({ id: '', t: k.t, text: '', key: k.text, times: 1 })
  out.sort((a, b) => a.t - b.t)
  const steps: GuideStep[] = []
  let before: (typeof out)[number] | undefined
  for (const s of out) {
    // the same shortcut again right away is one step
    if (s.key && before?.key === s.key && s.t - before.t < 3) {
      before.times!++
      before.t = s.t
      steps[steps.length - 1].text = `Press ${s.key} ${before.times} times.`
      continue
    }
    before = s
    steps.push({ id: `g${steps.length + 1}`, t: s.t, text: s.key ? `Press ${s.key}.` : stepText(s.click!, s.how!), ...(s.mark ? { mark: s.mark } : {}), ...(s.key ? { whole: true } : {}) })
    if (steps.length >= MOST_STEPS) break
  }
  return steps
}

const inside = (c: Rect, k: { x: number; y: number }): boolean => k.x >= c.x && k.x <= c.x + c.width && k.y >= c.y && k.y <= c.y + c.height

export const makeGuide = (p: Project, title: string): Guide => ({ title, intro: '', steps: guideSteps(p) })

/** A number no other step of this guide has. */
export function newStepId(g: Guide): string {
  const used = new Set(g.steps.map((s) => s.id))
  let n = g.steps.length + 1
  while (used.has(`g${n}`)) n++
  return `g${n}`
}

export function moveStep(g: Guide, id: string, by: -1 | 1): Guide {
  const i = g.steps.findIndex((s) => s.id === id)
  const j = i + by
  if (i < 0 || j < 0 || j >= g.steps.length) return g
  const steps = [...g.steps]
  ;[steps[i], steps[j]] = [steps[j], steps[i]]
  return { ...g, steps }
}

/** What the person hid in the video at this moment of the recording (and a little before and after), as parts of the finished picture. */
export function hiddenInStep(p: Project, t: number): Rect[] {
  const AROUND = 0.4
  const at = p.clips.filter((c) => c.kind === 'recording' && t >= c.in - AROUND && t < c.out + AROUND).map((c) => Math.min(clipEnd(c), Math.max(c.start, c.start + (t - c.in) / c.speed)))
  return p.overlays
    .filter((o): o is BlurOverlay => o.kind === 'blur' && (at.length ? at.some((v) => o.start < v + AROUND && o.end > v - AROUND) : true))
    .map((o) => ({ x: o.x, y: o.y, width: o.w, height: o.h }))
}

/** How much of the picture's width a close-up shows, and the shape of it. */
const CLOSE = 0.5
const CLOSE_SHAPE = 16 / 10
/** A close-up is never fewer pixels wide than this (when the picture has them). */
const CLOSE_LEAST = 760

/** The part of a picture of W × H pixels that a step shows, in whole pixels. `mark` is a place in that picture (0–1). */
export function stepView(W: number, H: number, s: Pick<GuideStep, 'mark' | 'whole'>): Rect {
  if (!s.mark || s.whole) return { x: 0, y: 0, width: W, height: H }
  const { mark } = s
  let width = Math.min(W, Math.max(CLOSE_LEAST, W * CLOSE))
  let [cx, cy] = [mark.x * W, mark.y * H]
  if (mark.to) {
    // both ends of a drag, with room round them
    width = Math.min(W, Math.max(width, Math.abs(mark.to.x - mark.x) * W * 1.3, Math.abs(mark.to.y - mark.y) * H * 1.3 * CLOSE_SHAPE))
    ;[cx, cy] = [((mark.x + mark.to.x) / 2) * W, ((mark.y + mark.to.y) / 2) * H]
  }
  const height = Math.min(H, Math.round(width / CLOSE_SHAPE))
  width = Math.round(width)
  return { x: Math.round(Math.min(W - width, Math.max(0, cx - width / 2))), y: Math.round(Math.min(H - height, Math.max(0, cy - height / 2))), width, height }
}

/** A guide from a saved edit, without anything that can't be right; null when it isn't one. */
export function cleanGuide(raw: unknown): Guide | null {
  const g = raw as Partial<Guide> | null | undefined
  if (!g || typeof g !== 'object' || !Array.isArray(g.steps)) return null
  const at = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1
  const steps = g.steps.filter((s) => !!s && typeof s.id === 'string' && typeof s.text === 'string' && Number.isFinite(s.t) && s.t >= 0).slice(0, MOST_STEPS)
  return {
    title: typeof g.title === 'string' ? g.title.slice(0, 200) : '',
    intro: typeof g.intro === 'string' ? g.intro.slice(0, 2000) : '',
    steps: steps.map((s) => ({
      id: s.id, t: s.t, text: s.text.slice(0, 2000),
      ...(s.mark && at(s.mark.x) && at(s.mark.y) ? { mark: { x: s.mark.x, y: s.mark.y, ...(s.mark.to && at(s.mark.to.x) && at(s.mark.to.y) ? { to: { x: s.mark.to.x, y: s.mark.to.y } } : {}) } } : {}),
      ...(s.whole ? { whole: true } : {})
    }))
  }
}
