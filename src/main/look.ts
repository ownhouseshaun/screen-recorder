import { execFile } from 'node:child_process'
import { statSync } from 'node:fs'
import { compareSamples, edgeOf, LOOK_H, LOOK_W, type Sample } from '../shared/ai-look.ts'
import type { Rect } from '../shared/types.ts'

/** Looking through a video for the moments where the screen changes, and taking small pictures of it for the AI helper. Nothing here is sent anywhere. */

interface Pixels {
  width: number
  height: number
  x: number
  y: number
}

const run = (ffmpeg: string, args: string[], timeout: number, signal: AbortSignal): Promise<{ ok: boolean; out: Buffer; err: string }> =>
  new Promise((resolve) => {
    execFile(ffmpeg, args, { windowsHide: true, timeout, maxBuffer: 96 * 1024 * 1024, encoding: 'buffer', signal }, (e, out, err) =>
      resolve({ ok: !e, out: out as Buffer, err: String(err) }))
  })

const showTimes = (log: string): number[] => [...log.matchAll(/Parsed_showinfo[^\n]*? pts_time:\s*(-?[\d.]+)/g)].map((m) => Math.max(0, Number(m[1])))

/** Longer videos are looked through by their key frames only (every 2 seconds in this app's recordings), which is many times faster. */
const EVERY_FRAME_UP_TO = 480
const MOST_LOOKS = 2400

const known = new Map<string, Sample[]>()

export async function findChanges(ffmpeg: string, path: string, crop: Pixels | null, duration: number, signal: AbortSignal): Promise<Sample[] | null> {
  const key = `${path}|${statSync(path).mtimeMs}|${crop ? Object.values(crop).join(',') : ''}`
  const have = known.get(key)
  if (have) return have
  const step = Math.max(0.5, duration / MOST_LOOKS)
  const go = async (keyFrames: boolean): Promise<Sample[] | null> => {
    const vf = [
      `select='isnan(prev_selected_t)+gte(t-prev_selected_t,${step.toFixed(3)}-0.001)'`,
      ...(crop ? [`crop=${crop.width}:${crop.height}:${crop.x}:${crop.y}`] : []),
      `scale=${LOOK_W}:${LOOK_H}:flags=area`, 'format=gray', 'showinfo'
    ].join(',')
    const r = await run(ffmpeg, ['-hide_banner', '-nostats', ...(keyFrames ? ['-skip_frame', 'nokey'] : []), '-i', path, '-map', '0:v:0', '-an', '-vf', vf, '-fps_mode', 'passthrough', '-f', 'rawvideo', '-'], 240_000, signal)
    if (!r.ok) return null
    const found = compareSamples(r.out, showTimes(r.err))
    return found.length ? found : null
  }
  const found = await go(duration > EVERY_FRAME_UP_TO)
  if (found) {
    if (known.size > 20) known.clear()
    known.set(key, found)
  }
  return found
}

/** When exactly the screen changed between two moments that are close together (every frame in between is looked at). */
export async function findEdge(ffmpeg: string, path: string, crop: Pixels | null, from: number, to: number, signal: AbortSignal): Promise<{ first: number; last: number } | null> {
  if (!(to > from) || to - from > 12) return null
  const vf = [...(crop ? [`crop=${crop.width}:${crop.height}:${crop.x}:${crop.y}`] : []), `scale=${LOOK_W}:${LOOK_H}:flags=area`, 'format=gray', 'showinfo'].join(',')
  const r = await run(ffmpeg, ['-hide_banner', '-nostats', '-ss', Math.max(0, from).toFixed(3), '-t', (to - from + 0.05).toFixed(3), '-i', path, '-map', '0:v:0', '-an', '-vf', vf, '-fps_mode', 'passthrough', '-f', 'rawvideo', '-'], 30_000, signal)
  if (!r.ok) return null
  return edgeOf(r.out, showTimes(r.err).map((t) => from + t))
}

export interface PictureSpec {
  path: string
  /** A still picture (no moment to go to). */
  still: boolean
  time: number
  crop: Pixels | null
  width: number
  height: number
  /** Parts painted black, as fractions of the finished picture. */
  hide: Rect[]
}

/** One picture as JPEG, laid out in the frame exactly as the finished video does it (black bars where the shapes differ). */
export async function takePicture(ffmpeg: string, s: PictureSpec, signal: AbortSignal): Promise<Buffer | null> {
  const px = (n: number, of: number): number => Math.round(Math.min(1, Math.max(0, n)) * of)
  const vf = [
    ...(s.crop ? [`crop=${s.crop.width}:${s.crop.height}:${s.crop.x}:${s.crop.y}`] : []),
    `scale=${s.width}:${s.height}:force_original_aspect_ratio=decrease:flags=lanczos`,
    'format=rgb24', // video colours come in pairs of pixels, and these sizes can be odd
    `pad=${s.width}:${s.height}:(ow-iw)/2:(oh-ih)/2:color=black`,
    ...s.hide.map((r) => `drawbox=x=${px(r.x, s.width)}:y=${px(r.y, s.height)}:w=${Math.max(2, px(r.width, s.width))}:h=${Math.max(2, px(r.height, s.height))}:color=black:t=fill`),
    'format=yuvj420p'
  ].join(',')
  const r = await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', ...(s.still ? [] : ['-ss', Math.max(0, s.time).toFixed(3)]), '-i', s.path, '-an', '-vf', vf, '-frames:v', '1', '-q:v', '3', '-f', 'image2pipe', '-c:v', 'mjpeg', '-'], 30_000, signal)
  return r.ok && r.out.length > 100 ? r.out : null
}
