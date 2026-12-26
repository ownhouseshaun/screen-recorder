import { clipEnd, isFullBox, newId, totalDuration, trackById, type Click, type Clip, type Project, type ZoomOverlay } from './project.ts'

export type { Click } from './project.ts'

/**
 * Turns the clicks made during a recording into zooms, and works out the ring that shows at every click.
 * Everything here is worked out from the edit as it is now, so it stays right after cutting, speeding up or cropping.
 */

export type ZoomLevel = 'gentle' | 'normal' | 'close'
/** How many times bigger the picture gets. */
export const ZOOM_LEVELS: Record<ZoomLevel, number> = { gentle: 1.5, normal: 2, close: 2.8 }

/** Seconds to glide in, out, or across to the next spot. */
const GLIDE = 0.7
/** The picture has arrived this long before the click. */
const LEAD = 0.25
/** It stays this long after the last click. */
const HOLD = 1.6
/** With less of the whole screen than this between two zooms, the picture moves straight across instead of out and in again. */
const BREATH = 1.4
/** When two clicks have to share a picture they may be this far out from its middle (1 = up to its edge). */
const ROOM = 0.76
/** Clicks no further apart than this (part of the screen) are on the same spot. Any others get the picture's middle for themselves. */
const SAME_SPOT = 0.02
/** A zoom that has to be wider than this to hold its clicks isn't worth making. */
const LEAST = 1.2
/** The person is on their way to stop: a click in the last moments isn't part of the story. */
const TAIL = 0.8
/** Shorter than this and it is only a twitch. */
const SHORTEST = 2 * GLIDE + 0.2

/** The clicks from a file, in order, without anything that can't be right. */
export function cleanClicks(raw: unknown): Click[] {
  if (!Array.isArray(raw)) return []
  const ok = (n: unknown, max: number): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= max
  return raw
    .filter((k): k is Click => !!k && typeof k === 'object' && ok((k as Click).t, 1e6) && ok((k as Click).x, 1) && ok((k as Click).y, 1))
    .map((k) => ({
      t: k.t, x: k.x, y: k.y, ...(k.up === true ? { up: true as const } : {}), ...(k.right === true ? { right: true as const } : {}),
      ...(typeof k.what?.kind === 'string' && /^[a-z]{1,20}$/.test(k.what.kind) && typeof k.what.name === 'string' ? { what: { kind: k.what.kind, name: k.what.name.replace(/\s+/g, ' ').trim().slice(0, 80) } } : {})
    }))
    .sort((a, b) => a.t - b.t)
}

const showsScreen = (p: Project, c: Clip): boolean => c.kind === 'recording' && !trackById(p, c.track)?.hidden

/** Where a click is in the finished picture (0–1), or null when it has been cropped away. */
function place(p: Project, k: Click): { x: number; y: number } | null {
  const c = p.crop
  const x = c ? (k.x - c.x) / c.width : k.x
  const y = c ? (k.y - c.y) / c.height : k.y
  return x < 0 || x > 1 || y < 0 || y > 1 ? null : { x, y }
}

/** The presses inside one piece of the recording: time since the piece started, place in its picture. These get a ring. */
export function clipClicks(p: Project, c: Clip): Click[] {
  if (!p.clicks?.ring || !showsScreen(p, c) || !isFullBox(c.box)) return []
  return p.clicks.at.flatMap((k) => {
    if (k.up || k.t < c.in || k.t >= c.out) return []
    const q = place(p, k)
    return q ? [{ t: (k.t - c.in) / c.speed, ...q }] : []
  })
}

/** Every click at its time in the edited video (before the speed of the whole video). */
export function clicksOnTimeline(p: Project): Click[] {
  const out: Click[] = []
  for (const c of p.clips) {
    if (!showsScreen(p, c) || !isFullBox(c.box)) continue
    for (const k of p.clicks?.at ?? []) {
      const q = k.t >= c.in && k.t < c.out ? place(p, k) : null
      if (q) out.push({ ...k, ...q, t: Math.min(clipEnd(c), c.start + (k.t - c.in) / c.speed) })
    }
  }
  return out.sort((a, b) => a.t - b.t)
}

/** Some clicks the picture stays still for. */
interface Shot {
  first: number
  last: number
  x0: number
  y0: number
  x1: number
  y1: number
}

const join = (a: Shot, b: Shot): Shot => ({
  first: Math.min(a.first, b.first), last: Math.max(a.last, b.last),
  x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1)
})
const factorFor = (s: Shot, most: number): number => Math.min(most, ROOM / Math.max(s.x1 - s.x0, s.y1 - s.y0, 1e-6))

/** The zooms for the clicks as the video is now. */
export function autoZooms(p: Project, level: ZoomLevel = 'normal'): ZoomOverlay[] {
  const most = ZOOM_LEVELS[level]
  const total = totalDuration(p)
  // clicking the same spot again keeps the picture there, for as long as it would still be there
  let shots: Shot[] = []
  for (const k of clicksOnTimeline(p)) {
    if (k.t > total - TAIL) continue
    const one: Shot = { first: k.t, last: k.t, x0: k.x, y0: k.y, x1: k.x, y1: k.y }
    const now = shots[shots.length - 1]
    const same = now && Math.max(Math.abs(k.x - now.x0), Math.abs(k.y - now.y0)) <= SAME_SPOT
    if (same && k.t - now.last < HOLD + LEAD + 2 * GLIDE + BREATH) now.last = k.t
    else shots.push(one)
  }
  // too little time to move from one to the next: one wider shot for both
  for (let i = 0; i + 1 < shots.length; ) {
    if (shots[i + 1].first - shots[i].last >= GLIDE + 0.3) i++
    else {
      shots.splice(i, 2, join(shots[i], shots[i + 1]))
      i = Math.max(0, i - 1)
    }
  }
  const wide = shots.filter((s) => factorFor(s, most) < LEAST)
  shots = shots.filter((s) => !wide.includes(s))

  const out: ZoomOverlay[] = []
  let before: Shot | null = null
  for (const s of shots) {
    let start = Math.max(0, s.first - LEAD - GLIDE)
    let end = Math.min(total, s.last + HOLD + GLIDE)
    // the whole screen is needed for clicking all over the place, before or after this one
    for (const w of wide) {
      if (w.last < s.first) start = Math.max(start, Math.min(w.last + 0.1, s.first))
      else end = Math.min(end, Math.max(w.first, s.last + 0.2))
    }
    const size = 1 / factorFor(s, most)
    const prev = out[out.length - 1]
    if (prev && before && start - prev.end < BREATH && !wide.some((w) => w.first > before!.last && w.last < s.first)) {
      start = Math.max(before.last + 0.3, s.first - LEAD - GLIDE)
      prev.end = start + GLIDE
    }
    const at = (lo: number, hi: number): number => Math.min(1 - size, Math.max(0, (lo + hi) / 2 - size / 2))
    out.push({ id: newId('o'), kind: 'zoom', auto: 'made', start, end, fade: false, x: at(s.x0, s.x1), y: at(s.y0, s.y1), w: size, h: size, ease: GLIDE })
    before = s
  }
  return out.filter((z) => z.end - z.start >= SHORTEST)
}

const isZoom = (o: Project['overlays'][number]): o is ZoomOverlay => o.kind === 'zoom'
export const autoCount = (p: Project): number => p.overlays.filter((o) => isZoom(o) && o.auto).length

/** Makes the automatic zooms anew. The ones the person changed, and their own, stay and are worked round. */
export function remakeAutoZooms(p: Project, level: ZoomLevel = 'normal'): Project {
  const keep = p.overlays.filter((o) => !isZoom(o) || o.auto !== 'made')
  const taken = keep.filter(isZoom)
  // (sharing no more than a glide is a pan from one to the other)
  const clash = (a: ZoomOverlay, b: ZoomOverlay): boolean => Math.min(a.end, b.end) - Math.max(a.start, b.start) > GLIDE + 1e-6
  const fresh = autoZooms(p, level).filter((z) => !taken.some((k) => clash(k, z)))
  return { ...p, overlays: [...keep, ...fresh] }
}

/** Takes every automatic zoom out, also the ones that were changed. */
export const removeAutoZooms = (p: Project): Project => ({ ...p, overlays: p.overlays.filter((o) => !isZoom(o) || !o.auto) })

// ---------- the ring at a click ----------

export const RING_SECONDS = 0.5
export const RING_COLOR = '#fbbf24'
/** The ring as a strip of this many little pictures, for the saved video. */
export const RING_FRAMES = 24
/** The key of that strip among the pictures sent to be laid over the video. */
export const RING_PICTURE = 'click-ring'
/** Side of the ring's square as a fraction of the picture's height. */
export const RING_SIZE = 0.11

/** The ring on show at a time (the latest click wins), and how far along it is (0–1). `list` is in order. */
export function clickAt(list: Click[], t: number): { click: Click; p: number } | null {
  let lo = 0
  let hi = list.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (list[mid].t <= t) lo = mid + 1
    else hi = mid
  }
  const click = list[lo - 1]
  return click && t - click.t < RING_SECONDS ? { click, p: (t - click.t) / RING_SECONDS } : null
}
