import { clicksOnTimeline } from './auto-zoom.ts'
import { goesOn } from './runs.ts'
import { keyOverlays } from './key-labels.ts'
import { clipEnd, isFloating, isFullBox, layerOf, newId, trackById, zoomTarget, type Clip, type Overlay, type Project, type TextOverlay } from './project.ts'
import { chunkLine, spokenLines } from './transcript.ts'

/** The upright version for TikTok, Reels and Shorts: always this size. */
export const UPRIGHT = { width: 1080, height: 1920 } as const

/** What the person chose for it. */
export interface UprightChoice {
  /** The picture follows the clicks (otherwise it shows the middle). */
  follow: boolean
  captions: boolean
}

/** From `from` to `to` (seconds) the middle of the upright window goes from `a` to `b` (0–1 across the picture). It stands still when they are the same. */
export interface Glide {
  from: number
  to: number
  a: number
  b: number
}

/** Seconds a glide takes when there is time for it, and at the least. */
const GLIDE = 0.8
const QUICK = 0.25
/** The window has arrived this long before the click. */
const LEAD = 0.25
/** A click this near the middle of the window (1 = up to its edge) needs no glide: a picture that is always on the move makes people seasick. */
const CALM = 0.45

/** How much of the picture's width the upright window shows (1 or more: all of it, with room above and below). */
export const windowShare = (W: number, H: number): number => (H * (UPRIGHT.width / UPRIGHT.height)) / W

interface Stretch {
  from: number
  to: number
  clip: Clip | null
}

/** What fills the picture at each moment. */
function stretches(p: Project, total: number): Stretch[] {
  const shown = p.clips.filter((c) => !trackById(p, c.track)?.hidden && !isFloating(c) && isFullBox(c.box))
  const edges = [...new Set([0, total, ...shown.flatMap((c) => [c.start, clipEnd(c)])])].filter((t) => t >= 0 && t <= total).sort((a, b) => a - b)
  const out: Stretch[] = []
  for (let i = 1; i < edges.length; i++) {
    const [from, to] = [edges[i - 1], edges[i]]
    if (to - from < 1e-6) continue
    const mid = (from + to) / 2
    const clip = shown.filter((c) => c.start <= mid && clipEnd(c) > mid).sort((a, b) => layerOf(p, b.track) - layerOf(p, a.track))[0] ?? null
    const last = out[out.length - 1]
    // (a word or a pause that was cut out is no new scene: the window goes on as if nothing had happened)
    if (last && (last.clip === clip || (last.clip && clip && goesOn(last.clip, clip) && clip.in - last.clip.out < 2))) Object.assign(last, { to, clip })
    else out.push({ from, to, clip })
  }
  return out
}

/** Where the window is all through the video. `share`: how much of the width it shows. */
export function uprightPath(p: Project, total: number, share: number, follow: boolean): Glide[] {
  if (share >= 1 || !follow) return [{ from: 0, to: total, a: 0.5, b: 0.5 }]
  const inside = (c: number): number => Math.min(1 - share / 2, Math.max(share / 2, c))
  const clicks = clicksOnTimeline(p).map((k) => ({ t: k.t, x: k.x }))
  // no clicks noticed: then where the person zoomed in
  const wanted = clicks.length ? clicks : p.overlays.flatMap((o) => (o.kind === 'zoom' ? [{ t: o.start + o.ease + LEAD, x: zoomTarget(o).cx }] : [])).sort((a, b) => a.t - b.t)
  const out: Glide[] = []
  let at = 0.5
  for (const s of stretches(p, total)) {
    const recording = s.clip?.kind === 'recording'
    const list = recording ? wanted.filter((k) => k.t >= s.from && k.t < s.to) : []
    // a new piece begins with a cut, and what follows a cut may be anywhere: it starts where its first click will be. A title is in the middle.
    if (!recording) at = 0.5
    else if (list.length) at = inside(list[0].x)
    let now = s.from
    for (const k of list) {
      if (Math.abs(k.x - at) <= (share / 2) * CALM || Math.abs(inside(k.x) - at) < 1e-6) continue
      const arrive = Math.max(now + QUICK, k.t - LEAD)
      const go = Math.max(now, arrive - GLIDE)
      if (arrive > s.to) break
      const to = inside(k.x)
      if (go > now) out.push({ from: now, to: go, a: at, b: at })
      out.push({ from: go, to: arrive, a: at, b: to })
      now = arrive
      at = to
    }
    if (s.to > now) out.push({ from: now, to: s.to, a: at, b: at })
  }
  return out
}

/** Where the middle of the window is at a moment. The saved video works it out the same way. */
export function windowAt(path: Glide[], t: number): number {
  const g = path.find((x) => t < x.to) ?? path[path.length - 1]
  if (!g) return 0.5
  const k = Math.min(1, Math.max(0, (t - g.from) / Math.max(1e-6, g.to - g.from)))
  return g.a + (g.b - g.a) * k * k * (3 - 2 * k)
}

/** In 1080p pixels, on a picture that is 1080 of them high (so 607 wide). */
const CAPTION = 33
const ASPECT = UPRIGHT.width / UPRIGHT.height
/** Captions end here: below it the apps put their own buttons and words. */
const BOTTOM = 0.8

/** The words as captions made for an upright picture: short, and never cut off at the sides. */
export function uprightCaptions(p: Project): TextOverlay[] {
  return spokenLines(p).flatMap((l) => chunkLine(l, 46)).map((c) => {
    const rows = Math.max(1, Math.ceil(c.text.length / 25))
    const h = (rows * CAPTION * 1.3 + CAPTION * 0.2) / 1080
    return {
      id: newId('o'), kind: 'text', start: c.start, end: Math.max(c.end, c.start + 0.3), fade: false, caption: true, x: 0.08, y: BOTTOM - h, w: 0.84, text: c.text,
      size: CAPTION, color: '#ffffff', bg: 'rgba(0,0,0,0.66)', font: 'sans', align: 'center', tx: 0.5, ty: 0.5
    }
  })
}

/** Captions and shortcuts lie on the upright picture itself; everything else is part of the picture that is looked at. */
export const onWindow = (o: Overlay): boolean => !!o.caption || !!o.keys

/** The edit as the upright version shows it. The window takes the place of the zooms. */
export function uprightProject(p: Project, choice: UprightChoice): Project {
  const keys = p.overlays.some((o) => o.keys)
  const texts = [...(choice.captions ? uprightCaptions(p) : []), ...(keys ? keyOverlays(p, ASPECT).map((o) => ({ ...o, y: 0.1, size: 30 })) : [])]
  return { ...p, guide: undefined, overlays: [...p.overlays.filter((o) => o.kind !== 'zoom' && !onWindow(o)), ...texts] }
}

/** Where a small round or square window (the face camera) goes on the upright picture: the same corner, bigger, and clear of the captions. */
export function uprightBox(box: { x: number; y: number; w: number }, aspect: number): { x: number; y: number; w: number } {
  const w = Math.min(0.46, Math.max(0.3, box.w * 2))
  const [cx, cy] = [box.x + box.w / 2, box.y + (box.w * aspect) / 2]
  const h = w * ASPECT
  const side = (c: number, size: number, edge: number, end: number): number => (c < 0.4 ? edge : c > 0.6 ? end - size : (edge + end - size) / 2)
  return { x: side(cx, w, 0.05, 0.95), y: side(cy, h, 0.06, BOTTOM - 0.11), w }
}

/** A path from the page, without anything that can't be right (it becomes part of a command); undefined when there is none. */
export function cleanPath(raw: unknown): Glide[] | undefined {
  if (!Array.isArray(raw) || !raw.length) return undefined
  const ok = (v: unknown, most: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= most
  const path = raw.filter((x): x is Glide => !!x && ok(x.from, 1e6) && ok(x.to, 1e6) && x.to > x.from && ok(x.a, 1) && ok(x.b, 1)).map(({ from, to, a, b }) => ({ from, to, a, b }))
  return path.length ? path : undefined
}
