import { clipEnd, clipLength, isFloating, isFullBox, layerOf, trackById, type BlurOverlay, type Clip, type Project } from './project.ts'
import type { Rect } from './types.ts'

/**
 * Choosing which still pictures of a video the AI gets to see. A screen recording mostly stands still, so instead of a picture every few
 * seconds the app finds the moments where the screen changes and takes one picture for each stretch in between. A box the AI draws on a
 * picture then holds for that whole stretch, which is what makes "hide this" cover the thing for as long as it is on screen.
 */

/** One look at a video file: when, how much changed since the look before (0 = nothing), and where. Positions are fractions of the picture. */
export interface Sample {
  t: number
  score: number
  area: Rect | null
}

export interface Look {
  clip: Clip
  /** The stretch of the timeline this picture stands for. It reaches to the last moment known to look different, on both sides. */
  from: number
  to: number
  /** The moment the picture is taken (timeline) and where that is in the file. */
  at: number
  source: number
  /** What changed since the picture before. */
  area: Rect | null
}

export interface Looks {
  looks: Look[]
  /** How many changes on screen got no picture of their own, because there were too many. */
  missed: number
}

export const LOOK_W = 160
export const LOOK_H = 90
const BLOCK = 10
/** Average change (0–255) of a block that counts as "something changed" (more than a mouse pointer passing by). */
const BLOCK_CHANGED = 5

/** Compares small grey pictures (LOOK_W × LOOK_H, one after the other in `data`) with the one before each. */
export function compareSamples(data: Uint8Array, times: number[]): Sample[] {
  const size = LOOK_W * LOOK_H
  const cols = LOOK_W / BLOCK
  const rows = LOOK_H / BLOCK
  const n = Math.min(times.length, Math.floor(data.length / size))
  const out: Sample[] = []
  const sums = new Float64Array(cols * rows)
  for (let i = 0; i < n; i++) {
    if (!i) {
      out.push({ t: times[0], score: 0, area: null })
      continue
    }
    sums.fill(0)
    const a = (i - 1) * size
    const b = i * size
    for (let y = 0; y < LOOK_H; y++) {
      const row = Math.floor(y / BLOCK) * cols
      for (let x = 0; x < LOOK_W; x++) sums[row + Math.floor(x / BLOCK)] += Math.abs(data[a + y * LOOK_W + x] - data[b + y * LOOK_W + x])
    }
    let score = 0
    let [x0, y0, x1, y1] = [cols, rows, 0, 0]
    sums.forEach((v, k) => {
      if (v / (BLOCK * BLOCK) < BLOCK_CHANGED) return
      score++
      const c = k % cols
      const r = Math.floor(k / cols)
      x0 = Math.min(x0, c)
      y0 = Math.min(y0, r)
      x1 = Math.max(x1, c + 1)
      y1 = Math.max(y1, r + 1)
    })
    out.push({ t: times[i], score, area: score ? { x: x0 / cols, y: y0 / rows, width: (x1 - x0) / cols, height: (y1 - y0) / rows } : null })
  }
  return out
}

/** A little more than noise: what decides when a change begins and ends. It is lower than BLOCK_CHANGED, so in doubt the time is longer. */
const BLOCK_STIRRED = 1.5

/**
 * When exactly the screen went from one picture to the next. `data` holds every frame of the short time in between, in small. Returns the
 * last moment that still looks like the first frame and the first moment from which it looks like the last one, or null when that can't be told.
 */
export function edgeOf(data: Uint8Array, times: number[]): { first: number; last: number } | null {
  const size = LOOK_W * LOOK_H
  const n = Math.min(times.length, Math.floor(data.length / size))
  if (n < 2) return null
  const cols = LOOK_W / BLOCK
  const sums = new Float64Array(cols * (LOOK_H / BLOCK))
  const differ = (i: number, j: number): boolean => {
    sums.fill(0)
    for (let y = 0; y < LOOK_H; y++) {
      const row = Math.floor(y / BLOCK) * cols
      for (let x = 0; x < LOOK_W; x++) sums[row + Math.floor(x / BLOCK)] += Math.abs(data[i * size + y * LOOK_W + x] - data[j * size + y * LOOK_W + x])
    }
    return sums.some((v) => v / (BLOCK * BLOCK) >= BLOCK_STIRRED)
  }
  if (!differ(0, n - 1)) return null
  let a = 0
  while (a + 1 < n && !differ(0, a + 1)) a++
  let b = n - 1
  while (b > 0 && !differ(n - 1, b - 1)) b--
  return { first: times[a], last: times[Math.max(b, a + 1)] }
}

/** The short times in which the screen went from one picture to the next (seconds into the file); only those worth looking at more closely. */
export const edgesOf = (looks: Look[]): Array<{ index: number; clip: Clip; from: number; to: number }> =>
  looks.flatMap((l, i) => {
    const before = looks[i - 1]
    if (!before || before.clip !== l.clip || before.to <= l.from || l.clip.kind === 'image') return []
    const source = (t: number): number => l.clip.in + (t - l.clip.start) * l.clip.speed
    return [{ index: i, clip: l.clip, from: source(l.from), to: source(before.to) }]
  })

/**
 * A box is there this much earlier and later than what it covers (seconds). The picture of a recording starts up to two frames after its sound,
 * and the saved video leaves that out: everything in it comes that much earlier than in the file that was looked at.
 */
const SPARE = 0.1

/** Makes the times of two neighbours exact, so a box doesn't sit there long before the thing it covers (or long after it), and never too short. */
export function tighten(looks: Look[], index: number, edge: { first: number; last: number }): void {
  const [a, b] = [looks[index - 1], looks[index]]
  const { clip } = b
  const time = (source: number): number => clip.start + (source - clip.in) / clip.speed
  const [from, to] = [b.from, a.to]
  // The time to spare comes on top, also when the change is right at the beginning or the end of the time that was looked at. (It once was kept
  // inside that time, and then a private thing could be seen for a frame.)
  const inside = (t: number): number => Math.min(to, Math.max(from, t))
  b.from = Math.max(a.from, inside(time(edge.first)) - SPARE)
  a.to = Math.min(b.to, inside(time(edge.last)) + SPARE)
}

interface Piece {
  clip: Clip
  from: number
  to: number
}

/** The piece that fills the picture at each moment (small windows and title cards are left out). */
export function mainPieces(p: Project): Piece[] {
  const shown = p.clips.filter((c) => !trackById(p, c.track)?.hidden && !isFloating(c) && (isFullBox(c.box) || !!c.card))
  const edges = [...new Set(shown.flatMap((c) => [c.start, clipEnd(c)]))].sort((a, b) => a - b)
  const out: Piece[] = []
  for (let i = 1; i < edges.length; i++) {
    const [from, to] = [edges[i - 1], edges[i]]
    if (to - from < 0.05) continue
    const mid = (from + to) / 2
    const front = shown.filter((c) => c.start <= mid && clipEnd(c) > mid).sort((a, b) => layerOf(p, b.track) - layerOf(p, a.track))[0]
    if (!front || front.card) continue
    const last = out[out.length - 1]
    if (last && last.clip === front && Math.abs(last.to - from) < 1e-6) last.to = to
    else out.push({ clip: front, from, to })
  }
  return out
}

/** The files that have to be looked through for changes. */
export const filesToWatch = (p: Project): string[] => [...new Set(mainPieces(p).filter((x) => x.clip.kind !== 'image').map((x) => x.clip.media))]

interface Stretch {
  piece: Piece
  /** First and last look that show this stretch, and the looks on either side of it. */
  first: number
  last: number
  before: number
  after: number
  score: number
  area: Rect | null
}

/** One picture for each stretch in which the screen stays the same, at most `most`. */
export function chooseLooks(p: Project, samples: Record<string, Sample[] | undefined>, most: number): Looks {
  let all: Stretch[] = []
  for (const piece of mainPieces(p)) {
    const { clip, from, to } = piece
    const time = (source: number): number => clip.start + (source - clip.in) / clip.speed
    const seen = clip.kind === 'image' ? [] : (samples[clip.media] ?? []).map((s) => ({ ...s, t: time(s.t) })).filter((s) => s.t >= from && s.t < to - 0.02)
    if (!seen.length) {
      all.push({ piece, first: from, last: (from + to) / 2, before: from, after: to, score: Infinity, area: null })
      continue
    }
    seen.forEach((s, i) => {
      const open = all[all.length - 1]
      if (i && !s.score && open) {
        open.last = s.t
        return
      }
      if (i && open) open.after = s.t
      all.push({ piece, first: s.t, last: s.t, before: i ? seen[i - 1].t : from, after: to, score: i ? s.score : Infinity, area: i ? s.area : null })
    })
  }
  let missed = 0
  // too many: join the two neighbours that differ least
  while (all.length > most) {
    let least = -1
    for (let i = 1; i < all.length; i++) if (all[i].piece === all[i - 1].piece && (least < 0 || all[i].score < all[least].score)) least = i
    if (least < 0) break
    const [a, b] = [all[least - 1], all[least]]
    all.splice(least - 1, 2, { ...a, last: b.last, after: b.after })
    missed++
  }
  if (all.length > most) {
    const keep = new Set([...all].sort((a, b) => b.after - b.before - (a.after - a.before)).slice(0, most))
    missed += all.length - keep.size
    all = all.filter((s) => keep.has(s))
  }
  const looks = all.map(({ piece: { clip }, last, before, after, area }): Look => ({
    clip, from: before, to: after, at: last, source: clip.in + (Math.min(last, clip.start + clipLength(clip) - 0.05) - clip.start) * clip.speed, area
  }))
  return { looks, missed }
}

/** Parts the person has already hidden at that moment: they are painted black before the picture is sent. */
export const hiddenAt = (p: Project, look: Look): Rect[] =>
  p.overlays.filter((o): o is BlurOverlay => o.kind === 'blur' && o.start < look.to && o.end > look.from).map((o) => ({ x: o.x, y: o.y, width: o.w, height: o.h }))
