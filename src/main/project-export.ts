import type { Quality, Rect, VideoFormat } from '../shared/types.ts'
import {
  pixelGrid, cleanLook, clipEnd, clipLength, clipPlaysOwnSound, clipVoiceParts, DISSOLVE, FADE_SECONDS, isFloating, isFullBox, isNeutralLook, paintOrder, soundEnd, soundMedia, soundOn, wraps,
  totalDuration, WARMTH_LEVELS, zoomState, zoomTarget, type BlurOverlay, type Click, type Clip, type EnvPoint, type Fade, type Look, type Overlay, type Project, type ZoomOverlay
} from '../shared/project.ts'
import { BACKDROP_PICTURE, backdropLayout } from '../shared/backdrop.ts'
import { onWindow, UPRIGHT, uprightBox, windowShare, type Glide } from '../shared/upright.ts'
import { goesOn, inRuns, soundGoesOn } from '../shared/runs.ts'
import { clipClicks, RING_FRAMES, RING_PICTURE, RING_SECONDS } from '../shared/auto-zoom.ts'
import {
  audioEncodeArgs, AUDIO_RATE, COLOR_TAGS, effectiveEncoder, encoderArgs, even, GIF_MAX_FPS, GIF_MAX_WIDTH, is444, pixelFormatFor, SWS_FLAGS
} from './args.ts'

/** A file the project uses: the recording, or something the person added. */
export interface ExportMedia {
  path: string
  kind: 'video' | 'image'
  hasAudio: boolean
  duration: number
  width: number
  height: number
}

/** A picture drawn by the editor (a comment, an arrow, a title card…) and where it goes, in output pixels. */
export interface ExportPicture {
  path: string
  x: number
  y: number
  width: number
  height: number
}

export interface ProjectExportInput {
  project: Project
  /** 'recording' plus every file the person added, by id. */
  media: Record<string, ExportMedia>
  /** Drawn overlays by overlay id; title cards by `card:<clip id>`. */
  pictures: Record<string, ExportPicture>
  /** The recording's own size, which the crop is relative to. */
  recording: { width: number; height: number }
  fps: number
  output: string
  format: VideoFormat
  quality: Quality
  encoder: string
  basicTuning?: boolean
  /** A small, quick version to watch before saving: 540 p, light encode, always MP4. */
  preview?: boolean
  /** The upright version (9:16): the picture is seen through a window that goes along this path. The project is one made by `uprightProject`. */
  upright?: Glide[]
}

/**
 * A long recording with hundreds of clicks makes a description longer than Windows allows on a command line, so a long one goes in a file
 * (`write` puts it there and says where). Short ones stay as they are.
 */
export function shortCommand(args: string[], write: (text: string) => string): string[] {
  const i = args.indexOf('-filter_complex')
  if (i < 0 || args[i + 1].length < 8000) return args
  return [...args.slice(0, i), '-/filter_complex', write(args[i + 1]), ...args.slice(i + 2)]
}

export interface ProjectExport {
  args: string[]
  /** Length of the finished video, for the progress bar. */
  seconds: number
  /** Size of the finished video. */
  width: number
  height: number
}

const MIN_LEN = 0.1
const num = (n: number): string => (Math.round(n * 10000) / 10000).toString()
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))

/** The crop in whole, even source pixels (null = whole frame). */
export function cropPixels(crop: Rect | null, w: number, h: number): Rect | null {
  if (!crop) return null
  const off = (n: number): number => Math.max(0, Math.floor(n / 2) * 2)
  const x = off(Math.round(crop.x * w))
  const y = off(Math.round(crop.y * h))
  const cw = Math.min(even(Math.round(crop.width * w)), even(w - x))
  const ch = Math.min(even(Math.round(crop.height * h)), even(h - y))
  if (cw >= even(w) && ch >= even(h)) return null
  return { x, y, width: cw, height: ch }
}

/** A sound this long (seconds) that repeats is kept in memory (at most about 230 MB); a longer one is opened once for every time it plays. */
const MOST_REPEATED = 600

/** A stretch of a file in a run: from where in the file (seconds), where in the video it starts, and for how long. */
interface Part {
  from: number
  start: number
  length: number
  speed: number
  volume: number
  env?: EnvPoint[]
}

/** Which steps (frames, or samples of sound: `rate` a second) of a run's file are used: [first, end) each. No step is lost or used twice, so nothing drifts however many pieces there are. */
export function keptSteps(parts: Array<Pick<Part, 'from' | 'start' | 'length' | 'speed'>>, rate: number): Array<[number, number]> {
  const out: Array<[number, number]> = []
  const [t0, f0] = [parts[0].start, parts[0].from]
  let used = 0
  for (const x of parts) {
    const n = Math.round((x.start + x.length - t0) * rate) - Math.round((x.start - t0) * rate)
    if (n <= 0) continue
    const a = Math.max(used, Math.round(((x.from - f0) / x.speed) * rate))
    const last = out[out.length - 1]
    if (last && last[1] === a) last[1] = a + n
    else out.push([a, a + n])
    used = a + n
  }
  return out
}

/** 1 for the steps that are used, 0 for the others. Null when that is all of them from the start. */
function keepExpr(kept: Array<[number, number]>): string | null {
  if (kept.length === 1 && kept[0][0] === 0) return null
  return pickExpr('n', [0, ...kept.flat()], ['0', ...kept.flatMap(() => ['1', '0'])])
}

/** The size of the finished video: the recording (cropped, if asked), made even. */
export function exportSize(recording: { width: number; height: number }, crop: Rect | null): { width: number; height: number } {
  const c = cropPixels(crop, recording.width, recording.height)
  return c ? { width: c.width, height: c.height } : { width: even(recording.width), height: even(recording.height) }
}

const num6 = (n: number): string => (Math.round(n * 1e6) / 1e6).toString()

/** An expression that picks one of many by where `v` is: `at[i]` is where entry i begins (entry 0 also counts for everything before it). */
export function pickExpr(v: string, at: number[], values: string[]): string {
  const pick = (lo: number, hi: number): string => {
    if (hi - lo === 1) return values[lo]
    const mid = (lo + hi) >> 1
    return `if(lt(${v},${num(at[mid])}),${pick(lo, mid)},${pick(mid, hi)})`
  }
  return pick(0, values.length)
}

/**
 * The zooms as one `perspective` filter: unlike `zoompan`, which only moves by whole pixels (the picture shakes while it glides), it can
 * take any part of a pixel. Same maths as `zoomState`. Null when no zoom shows. It works only during the zooms and lets every other frame through untouched.
 */
export function zoomFilter(zooms: ZoomOverlay[], fps: number, totalFrames: number, interpolation: 'cubic' | 'linear'): string | null {
  const frame = (t: number): number => clamp(Math.ceil(t * fps - 1e-6), 0, totalFrames)
  const all = zooms.map((o) => ({ o, ease: Math.max(0.05, Math.min(o.ease, (o.end - o.start) / 2)), to: zoomTarget(o) }))
  const marks = [...new Set([0, totalFrames, ...all.flatMap(({ o, ease }) => [o.start, o.start + ease, o.end - ease, o.end].map(frame))])].sort((a, b) => a - b)
  // `on` counts frames from 1
  const t = `((on-1)/${fps})`
  const sm = (x: string): string => `(st(0,clip(${x},0,1));ld(0)*ld(0)*(3-2*ld(0)))`
  const spans: Array<{ from: number; to: number; x: [string, string]; y: [string, string] }> = []
  for (let i = 0; i + 1 < marks.length; i++) {
    const [from, to] = [marks[i], marks[i + 1]]
    const on = all.filter(({ o }) => o.start < (to - 1) / fps + 1e-6 && o.end > from / fps + 1e-6)
    if (!on.length) {
      spans.push({ from, to, x: ['0', '1'], y: ['0', '1'] })
      continue
    }
    const still = on.every(({ o, ease }) => from / fps >= o.start + ease - 1e-6 && (to - 1) / fps <= o.end - ease + 1e-6)
    if (still) {
      const s = zoomState(on.map(({ o }) => o), (from + to - 1) / 2 / fps)
      const side = (c: number): [string, string] => [num6(c - 0.5 / s.z), num6(c + 0.5 / s.z)]
      spans.push({ from, to, x: side(s.cx), y: side(s.cy) })
      continue
    }
    // how far in each zoom is (1 …), their sum when that is over one (9), and how close the picture is (8)
    const weights = on.map(({ o, ease }, k) => `st(${k + 1},${sm(`(${t}-${num(o.start)})/${num(ease)}`)}*${sm(`(${num(o.end)}-${t})/${num(ease)}`)})`)
    const sum = (of: (to: { z: number; cx: number; cy: number }) => number): string => on.map(({ to: tg }, k) => `(${num6(of(tg))})*ld(${k + 1})`).join('+')
    const head = `${weights.join(';')};st(9,max(1,${on.map((_, k) => `ld(${k + 1})`).join('+')}));st(8,1+(${sum((q) => q.z - 1)})/ld(9))`
    const side = (of: (to: { z: number; cx: number; cy: number }) => number): [string, string] => {
      const low = `${head};clip(0.5+(${sum((q) => of(q) - 0.5)})/ld(9)-0.5/ld(8),0,1-1/ld(8))`
      return [`(${low})`, `(${low}+1/ld(8))`]
    }
    spans.push({ from, to, x: side((q) => q.cx), y: side((q) => q.cy) })
  }
  const busy = spans.filter((s) => s.x[1] !== '1' || s.x[0] !== '0')
  if (!busy.length) return null
  const starts = spans.map((s) => s.from + 1)
  const corner = (of: (s: (typeof spans)[number]) => string, size: string): string => `'${size}*(${pickExpr('on', starts, spans.map(of))})'`
  const [l, r, u, d] = [corner((s) => s.x[0], 'W'), corner((s) => s.x[1], 'W'), corner((s) => s.y[0], 'H'), corner((s) => s.y[1], 'H')]
  const runs: Array<[number, number]> = []
  for (const s of busy) {
    const last = runs[runs.length - 1]
    if (last && last[1] === s.from) last[1] = s.to
    else runs.push([s.from, s.to])
  }
  return `perspective=x0=${l}:y0=${u}:x1=${r}:y1=${u}:x2=${l}:y2=${d}:x3=${r}:y3=${d}:interpolation=${interpolation}:sense=source:eval=frame:enable='${runs.map(([a, b]) => `between(n,${a},${b - 1})`).join('+')}'`
}

class Graph {
  readonly inputs: string[] = []
  readonly lines: string[] = []
  private inputCount = 0
  private labels = 0

  /** Adds `-i path` with the given options in front of it. */
  file(options: string[], path: string): number {
    this.inputs.push(...options, '-i', path)
    return this.inputCount++
  }

  label(prefix: string): string {
    return `${prefix}${this.labels++}`
  }

  add(line: string): void {
    this.lines.push(line)
  }
}

/**
 * Turns a project into one FFmpeg command: every clip is cut to length and joined (with cross-fades where asked), then
 * blur, zoom, picture-in-picture and the editor's drawn pictures go on top, and the music is mixed in.
 */
export function buildProjectArgs(o: ProjectExportInput): ProjectExport {
  // (a sound the noise was taken out of is played from its cleaned copy)
  const p: Project = o.project.clean ? { ...o.project, sounds: o.project.sounds.map((x) => ({ ...x, media: soundMedia(o.project, x.media) })) } : o.project
  const fps = Math.max(1, Math.round(o.fps))
  const frames = (s: number): number => Math.max(1, Math.round(s * fps))
  const sec = (f: number): number => f / fps
  const crop = cropPixels(p.crop, o.recording.width, o.recording.height)
  const out = exportSize(o.recording, p.crop)
  const W = out.width
  const H = out.height
  const encoder = effectiveEncoder(o.encoder, o.quality)
  const wide = o.format === 'mp4' || o.format === 'mkv' || o.format === 'mov' ? is444(o.quality) : false
  const wf = wide ? 'yuv444p' : 'yuv420p'
  const alphaFormat = wide ? 'yuva444p' : 'yuva420p'
  const overlayFormat = wide ? 'yuv444' : 'yuv420'
  const g = new Graph()

  // ---- how long the whole video is, in whole frames ----
  const totalFrames = Math.max(1, frames(totalDuration(p)))
  const T = sec(totalFrames)

  const mediaOf = (id: string): ExportMedia => {
    const m = o.media[id]
    if (!m) throw new Error(`A file used in this video is missing (${id}).`)
    return m
  }
  const evenPx = (n: number): number => Math.max(2, Math.floor(n / 2) * 2)
  const colourHex = (c: string): string => `0x${c.replace('#', '').slice(0, 6).padEnd(6, '0')}`
  /** `atempo` only does 0.5–2 at a time, so bigger changes are chained. */
  const tempo = (speed: number): string[] => {
    const steps: number[] = []
    let rest = speed
    while (rest > 2 + 1e-9) {
      steps.push(2)
      rest /= 2
    }
    while (rest < 0.5 - 1e-9) {
      steps.push(0.5)
      rest /= 0.5
    }
    if (Math.abs(rest - 1) > 1e-9) steps.push(rest)
    return steps.map((x) => `atempo=${num(x)}`)
  }
  /**
   * A level that changes over time, as an FFmpeg expression of time (straight lines between the points). `at` is where the
   * expression's own clock starts on the line's clock, so a piece that begins at 12 s on the timeline passes 12.
   */
  const envExpr = (env: EnvPoint[] | undefined, tv: string, at = 0): string | null => {
    const pts = (env ?? []).filter((q) => Number.isFinite(q.t) && Number.isFinite(q.v)).sort((a, b) => a.t - b.t)
    if (!pts.length || pts.every((q) => Math.abs(q.v - 1) < 1e-4)) return null
    const x = at ? `(${tv}+${num(at)})` : tv
    if (pts.length > 30) {
      // (FFmpeg gives up on more than a hundred levels, so many points become a tree)
      const level = (q: EnvPoint): number => clamp(q.v, 0, 1)
      const spans = pts.slice(1).map((b, i) => {
        const a = pts[i]
        return b.t - a.t < 1e-4 ? num(level(b)) : `${num(level(a))}+(${num(level(b) - level(a))})*(${x}-${num(a.t)})/${num(b.t - a.t)}`
      })
      return pickExpr(x, [0, ...pts.map((q) => q.t)], [num(level(pts[0])), ...spans, num(level(pts[pts.length - 1]))])
    }
    let expr = num(clamp(pts[pts.length - 1].v, 0, 1))
    for (let i = pts.length - 1; i >= 1; i--) {
      const a = pts[i - 1]
      const b = pts[i]
      const seg = b.t - a.t < 1e-6 ? num(clamp(b.v, 0, 1)) : `${num(clamp(a.v, 0, 1))}+(${num(clamp(b.v - a.v, -1, 1))})*(${x}-${num(a.t)})/${num(b.t - a.t)}`
      expr = `if(lt(${x},${num(b.t)}),${seg},${expr})`
    }
    return `if(lt(${x},${num(pts[0].t)}),${num(clamp(pts[0].v, 0, 1))},${expr})`
  }
  /** `volume` that follows a line over time (or nothing at all when there is none). */
  const levelOver = (env: EnvPoint[] | undefined, at = 0): string[] => {
    const e = envExpr(env, 't', at)
    return e ? [`volume='${e}':eval=frame`] : []
  }
  /** The sound of a run, from an input to the level it has, as the beginning of a line of the graph: only what is used, at its speed and level, starting at 0. */
  const soundOf = (input: string, parts: Part[], pre: string, first: 'volume' | 'length'): string => {
    const one = parts[0]
    const len = parts[parts.length - 1].start + parts[parts.length - 1].length - one.start
    const loud = (v: number): string => `volume=${num(clamp(v, 0, 2))}`
    const head = [pre, ...tempo(one.speed)]
    if (parts.length === 1) {
      const order = [loud(one.volume), `atrim=duration=${num(len)}`]
      return `[${input}]${[...head, ...(first === 'volume' ? order : order.reverse()), ...levelOver(one.env)].join(',')}`
    }
    const kept = keptSteps(parts, AUDIO_RATE)
    let from = `[${input}]${head.join(',')}`
    if (kept.length > 1 || kept[0][0] > 0) {
      // taken apart exactly at the cuts and put together again without what is left out; at a cut the sound goes down and up within a few thousandths of a second, or it would click
      const marks = kept.flat().slice(kept[0][0] === 0 ? 1 : 0, -1)
      const names = [...marks, 0].map(() => g.label('sg'))
      g.add(`${from},asegment=samples=${marks.join('|')}${names.map((x) => `[${x}]`).join('')}`)
      const joined: string[] = []
      names.forEach((x, i) => {
        const k = kept[0][0] === 0 ? (i % 2 ? null : i / 2) : i % 2 ? (i - 1) / 2 : null
        if (k === null) return g.add(`[${x}]anullsink`)
        const d = (kept[k][1] - kept[k][0]) / AUDIO_RATE
        const soft = Math.min(0.005, d / 2)
        const y = g.label('sk')
        g.add(`[${x}]asetpts=PTS-STARTPTS${k ? `,afade=t=in:st=0:d=${num6(soft)}` : ''}${k < kept.length - 1 ? `,afade=t=out:st=${num6(d - soft)}:d=${num6(soft)}` : ''}[${y}]`)
        joined.push(`[${y}]`)
      })
      const whole = g.label('sw')
      g.add(`${joined.join('')}concat=n=${joined.length}:v=0:a=1[${whole}]`)
      from = `[${whole}]asetpts=PTS-STARTPTS`
    }
    const top = Math.max(...parts.map((x) => x.volume))
    const level = parts.some((x) => x.env?.length || x.volume !== top)
      ? parts.flatMap((x): EnvPoint[] => {
          const [at, k] = [x.start - one.start, top > 0 ? x.volume / top : 0]
          return x.env?.length ? x.env.filter((q) => q.t >= 0 && q.t <= x.length).map((q) => ({ t: at + q.t, v: q.v * k })) : [{ t: at, v: k }, { t: at + x.length, v: k }]
        })
      : undefined
    return `${from},${[loud(top), `atrim=duration=${num(len)}`, ...levelOver(level)].join(',')}`
  }
  const partOf = (c: Clip): Part => ({ from: c.in, start: c.start, length: clipLength(c), speed: c.speed, volume: c.volume, env: c.volEnv })
  /** How a run's pictures are read: at its speed, every frame at its time, and only the frames that are used. */
  const paceOf = (run: Clip[]): string[] => {
    const keep = run.length > 1 ? keepExpr(keptSteps(run.map(partOf), fps)) : null
    return [run[0].speed === 1 ? 'setpts=PTS-STARTPTS' : `setpts=(PTS-STARTPTS)/${num(run[0].speed)}`, `fps=${fps}`, ...(keep ? [`select='${keep}'`, `setpts=N/(${fps}*TB)`] : [])]
  }
  const fadeVideo = (f: Fade, dir: 'in' | 'out', len: number): string => {
    const d = Math.min(f.dur, len / 2)
    if (d < 0.02) return ''
    const st = dir === 'in' ? 0 : len - d
    return f.color === DISSOLVE
      ? `,fade=t=${dir}:st=${num(st)}:d=${num(d)}:alpha=1`
      : `,fade=t=${dir}:st=${num(st)}:d=${num(d)}:color=${colourHex(f.color)}`
  }

  /**
   * Colour and brightness (a piece's `look`), done on the picture itself in its own colour format: `eq` changes the light and the
   * colour amount, `lutyuv` moves the colour planes for warmth. The preview does the same maths (see `lookMatrix`).
   */
  const lookFilters = (look: Look | undefined): string[] => {
    if (isNeutralLook(look)) return []
    const l = cleanLook(look)
    const out = [`format=${wf}`]
    if (Math.abs(l.brightness) > 1e-3 || Math.abs(l.contrast - 1) > 1e-3 || Math.abs(l.saturation - 1) > 1e-3) {
      out.push(`eq=brightness=${num(l.brightness)}:contrast=${num(l.contrast)}:saturation=${num(l.saturation)}`)
    }
    const k = Math.round(l.warmth * WARMTH_LEVELS)
    if (k) out.push(`lutyuv=u='clip(val-${k},16,240)':v='clip(val+${k},16,240)'`)
    return out
  }

  // ---- video: a black canvas, then every piece from the back of the picture to the front ----
  /** Scales a picture to the frame; `between` (the colour look) goes after the scaling and before any black bars are added, so the bars stay black. */
  const scaleTo = (sw: number, sh: number, matrix = true, between: string[] = []): string => {
    const colour = matrix ? ':out_color_matrix=bt709:out_range=tv' : ''
    const mid = between.length ? `,${between.join(',')}` : ''
    if (sw === W && sh === H) return `scale=${SWS_FLAGS}${colour}${mid}`
    return (
      `scale=${W}:${H}:force_original_aspect_ratio=decrease:force_divisible_by=2:${SWS_FLAGS}${colour}${mid},` +
      `pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=black`
    )
  }
  const floating = isFloating
  const canvas = g.label('base')
  g.add(`color=c=black:s=${W}x${H}:r=${fps}:d=${num(T)},format=${wf},setsar=1,settb=AVTB[${canvas}]`)
  let video = canvas
  /** Which FFmpeg input each piece was opened as (its sound comes from the same one). */
  const clipInput = new Map<string, number>()
  /** The pieces of a row that are shown, as runs that are each made in one go. */
  const runsOn = (track: string, wanted: (c: Clip) => boolean): Clip[][] =>
    inRuns(p.clips.filter((x) => x.track === track && x.start < T - 0.02 && wanted(x)).sort((a, b) => a.start - b.start), goesOn)
  const shownRuns: Clip[][] = []
  for (const tr of paintOrder(p)) {
    if (tr.hidden) continue
    for (const run of runsOn(tr.id, (x) => !floating(x))) {
      const c = run[0]
      const last = run[run.length - 1]
      const len = run.length === 1 ? clipLength(c) : clipEnd(last) - c.start
      shownRuns.push(run)
      const n = frames(len)
      const filters: string[] = []
      let idx: number
      let sw: number
      let sh: number
      if (c.kind === 'image') {
        const path = c.card ? o.pictures[`card:${c.id}`]?.path : mediaOf(c.media).path
        if (!path) throw new Error('A title card picture is missing.')
        idx = g.file(['-loop', '1', '-framerate', String(fps), '-t', num(len)], path)
        sw = c.card ? W : c.width
        sh = c.card ? H : c.height
        filters.push('setpts=PTS-STARTPTS')
      } else {
        const m = mediaOf(c.media)
        idx = g.file([...(c.in > 0.001 ? ['-ss', num(c.in)] : []), '-t', num((run.length === 1 ? len * c.speed : last.out - c.in) + 0.5)], m.path)
        filters.push(...paceOf(run))
        if (c.kind === 'recording' && crop) filters.push(`crop=${crop.width}:${crop.height}:${crop.x}:${crop.y}`)
        sw = c.kind === 'recording' ? (crop?.width ?? even(o.recording.width)) : c.width
        sh = c.kind === 'recording' ? (crop?.height ?? even(o.recording.height)) : c.height
        // A source that ends a hair early is held on its last frame rather than throwing every later piece out of step.
        filters.push('tpad=stop_mode=clone:stop_duration=1')
      }
      clipInput.set(c.id, idx)
      let source = `${idx}:v`
      let x = 0
      let y = 0
      const full = isFullBox(c.box) || !!c.card
      const look = lookFilters(c.look)
      if (full) filters.push(scaleTo(sw, sh, true, look))
      else {
        const pw = evenPx(c.box.w * W)
        const ph = evenPx((pw * (sh || 9)) / (sw || 16))
        const frame = c.border ? 4 : 0
        filters.push(`scale=${pw}:${ph}:${SWS_FLAGS}:out_color_matrix=bt709:out_range=tv`, ...look)
        if (c.border) filters.push(`pad=${pw + 8}:${ph + 8}:4:4:color=white`)
        x = clamp(Math.round(c.box.x * W), 0, Math.max(0, W - pw - frame * 2))
        y = clamp(Math.round(c.box.y * H), 0, Math.max(0, H - ph - frame * 2))
      }
      const dissolves = (c.fadeIn.color === DISSOLVE && c.fadeIn.dur > 0.02) || (last.fadeOut.color === DISSOLVE && last.fadeOut.dur > 0.02)
      filters.push('setsar=1', `format=${dissolves ? alphaFormat : wf}`, `trim=end_frame=${n}`, 'setpts=PTS-STARTPTS')
      const label = g.label('v')
      const taps = run.flatMap((x) => clipClicks(p, x).map((k) => (x === c ? k : { ...k, t: k.t + x.start - c.start })))
      const strip = taps.length ? o.pictures[RING_PICTURE] : undefined
      if (strip) {
        // the ring at every click: one strip of little pictures, of which the right one is shown at the right place
        const side = strip.height
        const at = taps.map((k) => k.t)
        const since = `(t-${pickExpr('t', at, at.map(num))})`
        const place = (of: (k: Click) => number, size: number): string => `'${pickExpr('t', at, taps.map((k) => num(Math.round(of(k) * size - side / 2))))}'`
        const ring = g.label('ri')
        const plain = g.label('ri')
        const mixed = g.label('ri')
        const pic = g.file([], strip.path)
        g.add(
          `[${pic}:v]format=rgba,scale=out_color_matrix=bt709:out_range=tv:flags=bicubic,format=${alphaFormat},loop=loop=-1:size=1:start=0,setpts=N/(${fps}*TB),trim=end_frame=${n},` +
            `crop=${side}:${side}:x='${side}*clip(floor(${since}*${num(RING_FRAMES / RING_SECONDS)}),0,${RING_FRAMES - 1})':y=0[${ring}]`
        )
        // (the pieces are joined up again below: everything so far, the ring over it, and the rest)
        g.add(`[${idx}:v]${filters.slice(0, -4).join(',')},format=${wf}[${plain}]`)
        g.add(`[${plain}][${ring}]overlay=x=${place((k) => k.x, W)}:y=${place((k) => k.y, H)}:eof_action=pass:format=${overlayFormat}:enable='gte(t,${num(at[0])})*lt(${since},${RING_SECONDS})'[${mixed}]`)
        filters.splice(0, filters.length - 4)
        source = mixed
      }
      const fades = `${fadeVideo(c.fadeIn, 'in', len)}${fadeVideo(last.fadeOut, 'out', len)}`
      // the fade filter forgets which colour matrix the picture uses; say so again or the colours shift
      g.add(`[${source}]${filters.join(',')}${fades}${fades ? ',setparams=range=tv:colorspace=bt709' : ''},setpts=PTS+${num(c.start)}/TB[${label}]`)
      const nv = g.label('vl')
      g.add(`[${video}][${label}]overlay=${x}:${y}:eof_action=pass:format=${overlayFormat}:enable='between(t,${num(c.start)},${num(Math.min(T, clipEnd(last)))})'[${nv}]`)
      video = nv
    }
  }

  // ---- blur / pixelate: part of the picture, so it goes under everything else ----
  const window = (a: Overlay): string => `enable='between(t,${num(a.start)},${num(a.end)})'`
  for (const b of p.overlays.filter((x): x is BlurOverlay => x.kind === 'blur')) {
    const x = clamp(Math.floor((b.x * W) / 2) * 2, 0, W - 2)
    const y = clamp(Math.floor((b.y * H) / 2) * 2, 0, H - 2)
    const w = evenPx(Math.min(b.w * W, W - x))
    const h = evenPx(Math.min(b.h * H, H - y))
    const s = clamp(Math.round(b.strength), 1, 10)
    const grid = pixelGrid(b, w, h, W)
    // a strong one goes through full colour (a single row of squares has no room for the paired colours of video) and is truly averaged
    const squares = b.strong
      ? `format=gbrp,scale=${grid.cols}:${grid.rows}:flags=area,scale=${w}:${h}:flags=neighbor,format=${wf}`
      : `scale=${grid.cols}:${grid.rows}:flags=bilinear,scale=${w}:${h}:flags=neighbor`
    const effect =
      b.mode === 'pixelate'
        ? squares
        : `boxblur=luma_radius=${Math.max(1, Math.min(s * 4, Math.floor(Math.min(w, h) / 4)))}:luma_power=3:chroma_radius=${Math.max(1, Math.min(s * 2, Math.floor(Math.min(w, h) / 8)))}:chroma_power=3`
    const a = g.label('b')
    const c = g.label('b')
    const bl = g.label('bl')
    const nv = g.label('vb')
    g.add(`[${video}]split[${a}][${c}]`)
    g.add(`[${c}]crop=${w}:${h}:${x}:${y},${effect}[${bl}]`)
    g.add(`[${a}][${bl}]overlay=${x}:${y}:format=${overlayFormat}:${window(b)}[${nv}]`)
    video = nv
  }

  // ---- the editor's drawn pictures (comments, arrows, spotlights…), in the order they were added ----
  const fade = (a: Overlay, len: number): string => {
    if (!a.fade) return ''
    const d = Math.min(FADE_SECONDS, len / 2)
    return d > 0.02 ? `,fade=t=in:st=0:d=${num(d)}:alpha=1,fade=t=out:st=${num(len - d)}:d=${num(d)}:alpha=1` : ''
  }
  const drawn = (list: Overlay[]): void => {
    for (const a of list) {
      const start = clamp(a.start, 0, T)
      const end = clamp(a.end, start, T)
      if (end - start < 0.05) continue
      const pic = o.pictures[a.id]
      if (!pic) continue
      const len = end - start
      const idx = g.file(['-loop', '1', '-framerate', String(fps), '-t', num(len)], pic.path)
      const label = g.label('pc')
      g.add(
        `[${idx}:v]format=rgba${fade(a, len)},scale=out_color_matrix=bt709:out_range=tv:flags=bicubic,format=${alphaFormat},setpts=PTS+${num(start)}/TB[${label}]`
      )
      const nv = g.label('vo')
      g.add(`[${video}][${label}]overlay=${pic.x}:${pic.y}:eof_action=pass:format=${overlayFormat}:${window(a)}[${nv}]`)
      video = nv
    }
  }

  // ---- upright: the picture as high as the video, seen through a window that glides to where things happen ----
  /** The size of the picture that what comes next is put on. */
  let [FW, FH] = [W, H]
  if (o.upright) {
    drawn(p.overlays.filter((x) => !onWindow(x)))
    ;[FW, FH] = [UPRIGHT.width, UPRIGHT.height]
    const nv = g.label('up')
    const flags = o.preview ? 'flags=bilinear' : SWS_FLAGS
    if (windowShare(W, H) >= 1) g.add(`[${video}]scale=${FW}:${evenPx((FW * H) / W)}:${flags},pad=${FW}:${FH}:0:(oh-ih)/2:color=black,setsar=1[${nv}]`)
    else {
      // made big first, so the window glides over fine pixels
      const wide = evenPx((FH * W) / H)
      const path = o.upright.map((x) => ({ ...x, n: Math.round(x.from * fps), to: Math.round(x.to * fps) })).filter((x) => x.to > x.n)
      const px = (c: number): number => clamp(2 * Math.round((c * wide - FW / 2) / 2), 0, wide - FW)
      const value = path.map((x) => {
        const [a, b] = [px(x.a), px(x.b)]
        return a === b ? String(a) : `${a}+(${b - a})*(st(0,clip((n-${x.n})/${x.to - x.n},0,1));ld(0)*ld(0)*(3-2*ld(0)))`
      })
      g.add(`[${video}]scale=${wide}:${FH}:${flags},crop=${FW}:${FH}:'${pickExpr('n', path.map((x) => x.n), value)}':0,setsar=1[${nv}]`)
    }
    video = nv
  }

  // ---- zoom: glides in on an area, holds, glides back out ----
  const zoom = o.upright ? null : zoomFilter(p.overlays.filter((x): x is ZoomOverlay => x.kind === 'zoom'), fps, totalFrames, o.preview ? 'linear' : 'cubic')
  if (zoom) {
    const nv = g.label('z')
    g.add(`[${video}]${zoom}[${nv}]`)
    video = nv
  }

  drawn(o.upright ? p.overlays.filter(onWindow) : p.overlays)

  // ---- round / rounded / square windows (the face camera): on top of everything else, front-most track last ----
  for (const tr of paintOrder(p)) {
    if (tr.hidden) continue
    for (const run of runsOn(tr.id, floating)) {
      const c = run[0]
      const last = run[run.length - 1]
      const len = run.length === 1 ? clipLength(c) : clipEnd(last) - c.start
      if (c.kind !== 'image') shownRuns.push(run)
      const m = c.kind === 'image' ? null : mediaOf(c.media)
      const box = o.upright ? uprightBox(c.box, W / H) : c.box
      const D = evenPx(box.w * FW)
      const bw = c.border ? Math.max(2, Math.round(D * 0.03)) : 0
      const full = D + bw * 2
      const x = clamp(Math.round(box.x * FW), 0, Math.max(0, FW - full))
      const y = clamp(Math.round(box.y * FH), 0, Math.max(0, FH - full))
      // distance from the shape's edge in units of half the window (negative inside), the same for every colour plane
      const hx = 'abs((X+0.5)/W-0.5)*2'
      const hy = 'abs((Y+0.5)/H-0.5)*2'
      const rr = 0.44
      const dist =
        c.shape === 'circle'
          ? `(hypot(${hx},${hy})-1)`
          : c.shape === 'rounded'
            ? `(hypot(max(${hx}-${1 - rr},0),max(${hy}-${1 - rr},0))-${rr})`
            : `(max(${hx},${hy})-1)`
      // how much of a point is the ring: the points on its inner edge are partly that and partly the picture, or it would have steps
      const ring = bw ? `clip(0.5+(${dist}+${num((2 * bw) / full)})*W/2,0,1)` : ''
      const withRing = (white: number, plane: string): string => (ring ? `st(0,${ring});${white}*ld(0)+${plane}(X,Y)*(1-ld(0))` : `${plane}(X,Y)`)
      const shaped = c.shape !== 'square'
      const showEnv = run.length === 1 || !run.some((x) => x.showEnv?.length)
        ? c.showEnv
        : run.flatMap((x): EnvPoint[] => (x.showEnv?.length ? x.showEnv.map((q) => ({ t: q.t + x.start - c.start, v: q.v })) : [{ t: x.start - c.start, v: 1 }, { t: clipEnd(x) - c.start, v: 1 }]))
      const show = envExpr(showEnv, 'T', 0)
      const base = shaped ? `255*clip(0.5-${dist}*${num(full / 2)},0,1)` : '255'
      const geq =
        `geq=lum='${withRing(235, 'lum')}':cb='${withRing(128, 'cb')}':cr='${withRing(128, 'cr')}'` + `:a='${show ? `(${base})*(${show})` : base}'`
      const idx = m
        ? g.file([...(c.in > 0.001 ? ['-ss', num(c.in)] : []), '-t', num((run.length === 1 ? len * c.speed : last.out - c.in) + 0.5)], m.path)
        : g.file(['-loop', '1', '-framerate', String(fps), '-t', num(len)], mediaOf(c.media).path)
      clipInput.set(c.id, idx)
      const label = g.label('win')
      const d1 = Math.min(c.fadeIn.dur, len / 2)
      const d2 = Math.min(last.fadeOut.dur, len / 2)
      const fadeIn = d1 > 0.02 ? `,fade=t=in:st=0:d=${num(d1)}:alpha=1` : ''
      const fadeOut = d2 > 0.02 ? `,fade=t=out:st=${num(len - d2)}:d=${num(d2)}:alpha=1` : ''
      const pace = m ? [...paceOf(run), 'tpad=stop_mode=clone:stop_duration=1'] : ['setpts=PTS-STARTPTS']
      g.add(
        `[${idx}:v]${pace.join(',')},crop='min(iw,ih)':'min(iw,ih)',scale=${full}:${full}:${SWS_FLAGS}:out_color_matrix=bt709:out_range=tv,${[...lookFilters(c.look), 'setsar=1'].join(',')},` +
          `format=${alphaFormat},${geq}${fadeIn}${fadeOut},trim=duration=${num(len)},setpts=PTS+${num(c.start)}/TB[${label}]`
      )
      const nv = g.label('vo')
      g.add(`[${video}][${label}]overlay=${x}:${y}:eof_action=pass:format=${overlayFormat}:enable='between(t,${num(c.start)},${num(Math.min(T, clipEnd(last)))})'[${nv}]`)
      video = nv
    }
  }

  // ---- the coloured background: the finished picture gets room round it, and one drawn picture with a hole for it goes on top ----
  let [outW, outH] = [FW, FH]
  const backdrop = p.backdrop && o.pictures[BACKDROP_PICTURE]
  if (p.backdrop && backdrop) {
    const l = backdropLayout(FW, FH, p.backdrop)
    if (!o.upright) [outW, outH] = [l.width, l.height]
    const room = g.label('bk')
    const pic = g.label('bk')
    const nv = g.label('bk')
    g.add(`[${video}]${l.w === FW && l.h === FH ? '' : `scale=${l.w}:${l.h}:${SWS_FLAGS},`}pad=${l.width}:${l.height}:${l.x}:${l.y}:color=black[${room}]`)
    // (read once and repeated, so it costs next to nothing)
    g.add(
      `[${g.file([], backdrop.path)}:v]format=rgba,scale=out_color_matrix=bt709:out_range=tv:flags=bicubic,format=${alphaFormat},` +
        `loop=loop=-1:size=1:start=0,setpts=N/(${fps}*TB),trim=end_frame=${totalFrames}[${pic}]`
    )
    g.add(`[${room}][${pic}]overlay=0:0:eof_action=pass:format=${overlayFormat}${o.upright ? `,scale=${FW}:${FH}:${SWS_FLAGS},setsar=1` : ''}[${nv}]`) // (upright: always the same size)
    video = nv
  }

  // ---- sound: every piece's own (the camera's voice is the sound of its clip), the recording's own tracks, then every sound on the audio tracks ----
  const ownRuns = shownRuns.filter(([c]) => clipPlaysOwnSound(p, c) && !!o.media[c.media]?.hasAudio && clipInput.has(c.id))
  // the computer sound or the microphone alone, taken out of the recording
  const trackRuns = inRuns(
    p.tracks.flatMap((t) => p.clips.filter((c) => c.track === t.id).sort((a, b) => a.start - b.start)).flatMap((c) => clipVoiceParts({ ...p, clips: [c] }).map((v) => ({ c, v }))).filter(({ v }) => o.media[v.media]?.hasAudio && v.start < T - 0.02),
    (a, b) => goesOn(a.c, b.c)
  ).map((run) => run.map(({ v }) => v))
  const sounds = p.sounds.filter((x) => soundOn(p, x.track) && o.media[x.media]?.hasAudio && o.media[x.media].kind === 'video' && x.start < T - 0.05)
  const anySound = o.format !== 'gif' && (ownRuns.length > 0 || trackRuns.length > 0 || sounds.length > 0)
  let audio: string | null = null
  if (anySound) {
    const pre = `aresample=${AUDIO_RATE},aformat=sample_fmts=fltp:channel_layouts=stereo,asetpts=PTS-STARTPTS`
    const ms = (s: number): number => Math.max(0, Math.round(s * 1000))
    const voiceParts: string[] = []
    for (const run of ownRuns) {
      const c = run[0]
      const last = run[run.length - 1]
      const len = run.length === 1 ? clipLength(c) : clipEnd(last) - c.start
      const label = g.label('a')
      const fi = Math.min(c.fadeIn.dur, len / 2)
      const fo = Math.min(last.fadeOut.dur, len / 2)
      const sound = soundOf(`${clipInput.get(c.id)}:a`, run.map(partOf), pre, 'volume')
      g.add(
        sound +
          (fi > 0.02 ? `,afade=t=in:st=0:d=${num(fi)}` : '') +
          (fo > 0.02 ? `,afade=t=out:st=${num(len - fo)}:d=${num(fo)}` : '') +
          `,adelay=${ms(c.start)}|${ms(c.start)}[${label}]`
      )
      voiceParts.push(label)
    }
    for (const run of trackRuns) {
      const [v, last] = [run[0], run[run.length - 1]]
      const len = Math.min(last.start + last.length - v.start, Math.max(0.1, T - v.start))
      const idx = g.file(['-ss', num(v.from), '-t', num((run.length === 1 ? len * v.speed : last.from + last.length * last.speed - v.from) + 0.1)], mediaOf(v.media).path)
      const label = g.label('tp')
      const sound = soundOf(`${idx}:a`, run.length === 1 ? [{ ...v, length: len }] : run, pre, 'volume')
      const [fi, fo] = [Math.min(v.fadeIn ?? 0, len / 2), Math.min(last.fadeOut ?? 0, len / 2)]
      g.add(sound + (fi > 0.02 ? `,afade=t=in:st=0:d=${num(fi)}` : '') + (fo > 0.02 ? `,afade=t=out:st=${num(len - fo)}:d=${num(fo)}` : '') + `,adelay=${ms(v.start)}|${ms(v.start)}[${label}]`)
      voiceParts.push(label)
    }
    let voice = g.label('vx')
    if (voiceParts.length) {
      const joined = voiceParts.length === 1 ? `[${voiceParts[0]}]anull` : `${voiceParts.map((x) => `[${x}]`).join('')}amix=inputs=${voiceParts.length}:duration=longest:normalize=0`
      g.add(`${joined},apad=whole_dur=${num(T)},atrim=duration=${num(T)}[${voice}]`)
    } else {
      g.add(`anullsrc=r=${AUDIO_RATE}:cl=stereo,atrim=duration=${num(T)},asetpts=PTS-STARTPTS[${voice}]`)
    }
    const voiceHeard = voiceParts.length > 0
    const mixIn: string[] = []
    const soundRuns = inRuns(p.tracks.flatMap((t) => sounds.filter((x) => x.track === t.id).sort((a, b) => a.start - b.start)), soundGoesOn)
    for (const run of soundRuns) {
      const m = run[0]
      const last = run[run.length - 1]
      const file = mediaOf(m.media)
      const room = Math.max(0.1, T - m.start)
      const len = Math.min(room, Math.max(MIN_LEN, run.length === 1 ? m.length : soundEnd(last) - m.start))
      const need = run.length === 1 ? len * m.speed : last.offset + last.length * last.speed - m.offset
      const plain = (from: number, secs: number): string => `${g.file(['-ss', num(from), '-t', num(secs)], file.path)}:a`
      let source: string
      let begin = pre
      if (run.length === 1 && wraps({ ...m, length: len })) {
        // A sound that repeats goes through its file from where it is to the end, and then from where it goes back to, again and again.
        // (Not with FFmpeg's own -stream_loop: it can wait for itself for ever when the video ends where the file does, and it starts at the wrong place.)
        const back = Math.min(m.loopFrom ?? m.offset, m.duration - 0.1)
        const round = m.duration - back
        if (round <= MOST_REPEATED) {
          source = plain(back, round)
          begin = `${pre},atrim=end=${num(round)},aloop=loop=-1:size=${Math.round(round * AUDIO_RATE)},atrim=start=${num(m.offset - back)},asetpts=PTS-STARTPTS`
        } else {
          const parts = [plain(m.offset, m.duration - m.offset)]
          for (let done = m.duration - m.offset; done < need; done += round) parts.push(plain(back, round))
          source = g.label('lp')
          const each = parts.map((x) => {
            const label = g.label('lx')
            g.add(`[${x}]${pre}[${label}]`)
            return `[${label}]`
          })
          g.add(`${each.join('')}concat=n=${each.length}:v=0:a=1[${source}]`)
        }
      } else source = plain(m.offset, need)
      const fi = clamp(m.fadeIn, 0, len / 2)
      const fo = clamp(last.fadeOut, 0, len / 2)
      const ml = g.label('m')
      const sound = soundOf(source, run.map((x) => ({ from: x.offset, start: x.start, length: run.length === 1 ? len : x.length, speed: x.speed, volume: x.volume, env: x.volEnv })), begin, 'length')
      g.add(
        sound +
          (fi > 0.02 ? `,afade=t=in:st=0:d=${num(fi)}` : '') +
          (fo > 0.02 ? `,afade=t=out:st=${num(len - fo)}:d=${num(fo)}` : '') +
          `,adelay=${ms(m.start)}|${ms(m.start)}[${ml}]`
      )
      let bed = ml
      if (m.duck && voiceHeard) {
        // Whenever the video has sound (a voice), this sound steps back until it stops.
        const v1 = g.label('d')
        const v2 = g.label('d')
        const ducked = g.label('md')
        g.add(`[${voice}]asplit[${v1}][${v2}]`)
        g.add(`[${bed}][${v2}]sidechaincompress=threshold=0.02:ratio=8:attack=30:release=500:makeup=1[${ducked}]`)
        voice = v1
        bed = ducked
      }
      mixIn.push(bed)
    }
    audio = g.label('am')
    if (mixIn.length) {
      g.add(`[${voice}]${mixIn.map((x) => `[${x}]`).join('')}amix=inputs=${mixIn.length + 1}:duration=first:normalize=0,alimiter=limit=0.95,apad=whole_dur=${num(T)},atrim=duration=${num(T)}[${audio}]`)
    } else {
      g.add(`[${voice}]alimiter=limit=0.95,apad=whole_dur=${num(T)},atrim=duration=${num(T)}[${audio}]`)
    }
  }

  // ---- speed of the whole finished video ----
  const speed = clamp(p.speed || 1, 0.25, 4)
  const outSeconds = T / speed
  if (speed !== 1) {
    const sv = g.label('sp')
    g.add(`[${video}]setpts=PTS/${num(speed)},fps=${fps},settb=AVTB[${sv}]`)
    video = sv
    if (audio) {
      // atempo only does 0.5–2 at a time, so bigger changes are chained
      const steps: number[] = []
      let rest = speed
      while (rest > 2 + 1e-9) {
        steps.push(2)
        rest /= 2
      }
      while (rest < 0.5 - 1e-9) {
        steps.push(0.5)
        rest /= 0.5
      }
      steps.push(rest)
      const sa = g.label('sa')
      g.add(`[${audio}]${steps.map((x) => `atempo=${num(x)}`).join(',')},atrim=duration=${num(outSeconds)},asetpts=PTS-STARTPTS[${sa}]`)
      audio = sa
    }
  }

  // ---- the last steps depend on the format being made ----
  const args = ['-hide_banner', '-loglevel', 'error', '-nostats', '-y', ...g.inputs]
  let finalVideo: string
  if (o.format === 'gif') {
    const gifFps = Math.min(GIF_MAX_FPS, Math.max(1, fps))
    const a = g.label('ga')
    const b = g.label('gb')
    const pal = g.label('gp')
    finalVideo = g.label('gv')
    g.add(`[${video}]fps=${gifFps},scale='min(${GIF_MAX_WIDTH},iw)':-2:flags=lanczos,split[${a}][${b}]`)
    g.add(`[${a}]palettegen=stats_mode=diff[${pal}]`)
    g.add(`[${b}][${pal}]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle[${finalVideo}]`)
    audio = null
  } else {
    finalVideo = g.label('vf')
    const fmt = !o.preview && (o.format === 'mp4' || o.format === 'mkv' || o.format === 'mov') ? pixelFormatFor(encoder, o.quality) : 'yuv420p'
    g.add(`[${video}]${o.preview ? `scale=-2:'min(${o.upright ? 960 : 540},ih)':flags=bilinear,` : ''}format=${fmt}[${finalVideo}]`)
  }
  args.push('-filter_complex', g.lines.join(';'), '-map', `[${finalVideo}]`)
  if (audio) args.push('-map', `[${audio}]`)

  if (o.preview) {
    args.push('-fps_mode', 'cfr', '-r', String(Math.min(fps, 30)), '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '27', '-tag:v', 'avc1', ...COLOR_TAGS)
    if (audio) args.push('-c:a', 'aac', '-b:a', '128k')
    args.push('-movflags', '+faststart')
  } else if (o.format === 'gif') {
    args.push('-an', '-loop', '0')
  } else if (o.format === 'hevc') {
    args.push('-fps_mode', 'cfr', '-r', String(fps), '-g', String(fps * 2))
    args.push('-c:v', 'libx265', '-preset', 'medium', '-crf', '15', '-tag:v', 'hvc1', '-x265-params', 'log-level=error', ...COLOR_TAGS)
    if (audio) args.push('-c:a', 'aac', '-b:a', '320k')
    args.push('-movflags', '+faststart')
  } else if (o.format === 'webm') {
    args.push('-fps_mode', 'cfr', '-r', String(fps), '-g', String(fps * 2))
    args.push(
      '-c:v', 'libvpx-vp9', '-crf', '17', '-b:v', '0', '-deadline', 'good', '-cpu-used', '3', '-row-mt', '1', '-tile-columns', '2',
      ...COLOR_TAGS
    )
    if (audio) args.push('-c:a', 'libopus', '-b:a', '192k')
  } else {
    args.push('-fps_mode', 'cfr', '-r', String(fps))
    args.push(...encoderArgs(encoder, o.quality, outW * outH * fps, o.basicTuning), '-g', String(fps * 2), ...COLOR_TAGS)
    if (audio) args.push(...audioEncodeArgs(o.quality))
    if (o.format !== 'mkv') args.push('-movflags', '+faststart')
  }
  args.push('-t', num(outSeconds), '-progress', 'pipe:1', o.output)
  return { args, seconds: outSeconds, width: outW, height: outH }
}
