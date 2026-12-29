import type { CameraBackground } from '../shared/cutout.ts'
import { spawn } from 'node:child_process'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { writeSafely } from './files.ts'
import { ffmpegPath, runFfmpegBinary } from './ffmpeg.ts'
import { ProgressParser } from './parse.ts'
import { probeMedia } from './verify.ts'
import { bestLag, envelope } from '../shared/sync.ts'

export interface CameraResult {
  /** The finished camera video (a normal H.264 MP4). */
  file: string
  /** Camera time = recording time + offset, in seconds. */
  offset: number
  width: number
  height: number
  duration: number
  /** The camera file carries the person's voice too. */
  hasAudio: boolean
  /** How the offset was found: by matching the voice in both, or only from when each started. */
  method: 'voice' | 'clock'
}

/** A few seconds of the sound of a file as mono samples, for comparing recordings. */
async function listen(file: string, seconds: number): Promise<Float32Array | null> {
  const res = await runFfmpegBinary(['-hide_banner', '-loglevel', 'error', '-i', file, '-vn', '-ac', '1', '-ar', '8000', '-t', String(seconds), '-f', 'f32le', '-'], 60000)
  if (!res.ok || res.stdout.length < 8000) return null
  const b = res.stdout
  return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length - (b.length % 4)))
}

/** Nothing more has come of it for this long: then it hangs. (How long all of it takes depends on the recording and the computer: that is no reason to stop.) */
const STUCK_MS = 3 * 60_000

/** Turns the camera's raw recording into a normal, seekable H.264 video (done while the screen recording is being finished). `progress`: the seconds of it that are done. */
export async function convertCamera(raw: string, out: string, fps: number, note?: (t: string) => void, progress?: (seconds: number) => void): Promise<boolean> {
  if (!existsSync(raw)) return false
  const rate = Math.max(10, Math.min(30, Math.round(fps)))
  const withVoice = !!(await probeMedia(raw))?.hasAudio
  // The voice stays with the picture in the same file, so the two can never drift apart.
  const audio = withVoice ? ['-map', '0:v:0', '-map', '0:a:0', '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-af', 'aresample=async=1:first_pts=0'] : ['-an']
  const args = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-i', raw, ...audio, '-vf', `fps=${rate},scale=-2:'min(720,ih)',format=yuv420p`, '-c:v', 'libx264', '-preset', 'superfast', '-crf', '21', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-movflags', '+faststart', '-progress', 'pipe:1', out]
  const failed = await new Promise<string | null>((resolve) => {
    const p = spawn(ffmpegPath(), args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    const parser = new ProgressParser()
    let said = ''
    let moved = Date.now()
    const watch = setInterval(() => Date.now() - moved > STUCK_MS && p.kill('SIGKILL'), 5000)
    p.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      for (const x of parser.push(chunk)) {
        moved = Date.now()
        progress?.(x.outTimeUs / 1e6)
      }
    })
    p.stderr.setEncoding('utf8').on('data', (t: string) => (said = (said + t).slice(-1500)))
    const over = (why: string | null): void => {
      clearInterval(watch)
      resolve(why)
    }
    p.once('error', (e) => over(e.message))
    p.once('close', (code) => over(code === 0 ? null : said.trim().split(/\r?\n/).pop() || `it ended with ${code}`))
  })
  if (failed !== null || !existsSync(out)) {
    note?.(`camera: could not make the camera video: ${failed ?? 'there is none'}`)
    rmSync(out, { force: true })
    return false
  }
  return true
}

/** What has to be known to put the camera and the screen together later, when the app was closed before that was done. */
export interface CameraStart {
  /** When each began (wall clock, ms). */
  cameraStart: number
  screenStart: number
  background: unknown
}

export function readCameraStart(path: string): CameraStart | null {
  try {
    const j = JSON.parse(readFileSync(path, 'utf8')) as CameraStart
    return Number.isFinite(j.cameraStart) && Number.isFinite(j.screenStart) ? j : null
  } catch {
    return null
  }
}

/**
 * Works out how the camera lines up with the screen recording. Both heard the same microphone, so when each has sound the
 * voice is matched exactly; otherwise it goes by when each one began. `raw` is the camera's own recording (it has the sound).
 */
export async function alignCamera(opts: {
  raw: string
  video: string
  screen: string
  /** When the camera and the screen recording began (wall clock, ms). */
  cameraStart: number
  screenStart: number
  note?: (text: string) => void
}): Promise<CameraResult | null> {
  const clock = (opts.screenStart - opts.cameraStart) / 1000
  let offset = clock
  let method: CameraResult['method'] = 'clock'
  try {
    const [a, b] = await Promise.all([listen(opts.screen, 120), listen(opts.raw, 120)])
    if (a && b) {
      const step = 0.01
      const m = bestLag(envelope(a, 80), envelope(b, 80), 250, Math.round(clock / step))
      opts.note?.(`camera: clock says ${clock.toFixed(2)}s; voice match ${m ? `${(m.lag * step).toFixed(2)}s (score ${m.score.toFixed(2)}, strength ${m.strength.toFixed(2)})` : 'none'}`)
      if (m && m.score > 0.55 && m.strength > 0.08) {
        offset = m.lag * step
        method = 'voice'
      }
    }
  } catch (err) {
    opts.note?.(`camera: voice match failed: ${(err as Error).message}`)
  }
  const meta = await probeMedia(opts.video)
  if (!meta) return null
  return { file: opts.video, offset, width: meta.width, height: meta.height, duration: meta.duration, hasAudio: meta.hasAudio, method }
}

/** `background`: what the person wanted behind them when they recorded this. */
export function writeCameraInfo(path: string, r: CameraResult, background: CameraBackground): void {
  writeSafely(path, JSON.stringify({ background, offset: r.offset, width: r.width, height: r.height, duration: r.duration, hasAudio: r.hasAudio, method: r.method }))
}
