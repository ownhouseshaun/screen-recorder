import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, renameSync, rmSync } from 'node:fs'
import type { MaskJob } from '../shared/api.ts'
import { ffmpegPath, runFfmpeg } from './ffmpeg.ts'
import { probeMedia } from './verify.ts'

/**
 * The camera with another background, for the finished video. In two steps: for every picture of the camera a mask is made once (white is the person; the network that
 * finds them runs in the editor's window, see renderer/cutout), and FFmpeg puts the person in front of whatever was chosen (compose.ts). The camera's own file is never
 * changed.
 */

/** The size the masks are made in. The edges are as sharp as in a picture of this size, and the camera is mostly shown small. */
const WIDE = 640

/** How many bytes are kept ready. */
const ENOUGH = 40_000_000

async function picturesIn(file: string): Promise<number> {
  const { stderr } = await runFfmpeg(['-hide_banner', '-i', file, '-map', '0:v:0', '-c', 'copy', '-f', 'null', '-'], 120_000)
  return Number([...stderr.matchAll(/frame=\s*(\d+)/g)].pop()?.[1] ?? 0)
}

/** Hands out the pictures of a camera recording one bunch after the other, and writes down the masks that come back. */
export class MaskMaker {
  private from: ChildProcess | null = null
  private to: ChildProcess | null = null
  private size = 0
  private done: Promise<number | null> | null = null
  private part = ''
  private out = ''
  private given = 0
  /** What FFmpeg has given and nobody has taken yet. (It is taken out of its pipe at once: Node throws away what is still in there when a program ends.) */
  private store: Buffer[] = []
  private waiting = 0
  private ended = false
  private wake: () => void = () => undefined
  private camera = ''
  private taken = 0

  async begin(camera: string, out: string): Promise<MaskJob | null> {
    this.stop()
    const meta = await probeMedia(camera)
    if (!meta || !meta.width || !meta.height) return null
    const w = WIDE
    const h = Math.max(2, Math.round((WIDE * meta.height) / meta.width / 2) * 2)
    this.size = w * h
    this.out = out
    this.part = `${out}.part`
    this.given = this.taken = this.waiting = 0
    this.store = []
    this.ended = false
    this.camera = camera
    const quiet = ['-hide_banner', '-loglevel', 'error']
    this.from = spawn(ffmpegPath(), [...quiet, '-nostdin', '-i', camera, '-map', '0:v:0', '-vf', `scale=${w}:${h}:flags=area`, '-fps_mode', 'passthrough', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
    this.to = spawn(ffmpegPath(), [...quiet, '-y', '-f', 'rawvideo', '-pix_fmt', 'gray', '-s', `${w}x${h}`, '-r', String(meta.fps || 30), '-i', '-', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '14', '-pix_fmt', 'gray', '-color_range', 'pc', '-f', 'matroska', this.part], { windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] })
    const from = this.from
    from.stdout!.on('data', (b: Buffer) => {
      if (this.from !== from) return
      this.store.push(b)
      this.waiting += b.length
      if (this.waiting > ENOUGH) from.stdout!.pause()
      this.wake()
    })
    for (const ev of ['end', 'close'] as const) from.stdout!.once(ev, () => {
      if (this.from !== from) return
      this.ended = true
      this.wake()
    })
    this.to.stdin!.on('error', () => undefined)
    this.from.on('error', () => undefined)
    this.done = new Promise((resolve) => {
      this.to!.once('close', resolve)
      this.to!.once('error', () => resolve(null))
    })
    return { w, h, frames: Math.max(1, Math.round(meta.duration * (meta.fps || 30))) }
  }

  /** The next pictures (at most this many); empty when there are no more. */
  async next(count: number): Promise<Uint8Array> {
    const one = this.size * 3
    if (!one) return new Uint8Array()
    const want = one * Math.min(60, Math.max(1, Math.round(count)))
    while (this.waiting < want && !this.ended) await new Promise<void>((resolve) => (this.wake = resolve))
    const got: Buffer[] = []
    let n = 0
    while (n < want && this.store.length) {
      const b = this.store.shift()!
      const take = Math.min(b.length, want - n)
      got.push(b.subarray(0, take))
      if (take < b.length) this.store.unshift(b.subarray(take))
      n += take
    }
    this.waiting -= n
    if (this.waiting < ENOUGH / 2) this.from?.stdout?.resume()
    const whole = Math.floor(n / one)
    this.given += whole
    return Buffer.concat(got, n).subarray(0, whole * one)
  }

  /** The masks of the pictures that were handed out, in the same order. */
  async put(masks: Uint8Array): Promise<void> {
    const to = this.to?.stdin
    if (!to || to.destroyed || masks.length % this.size) return
    this.taken += masks.length / this.size
    if (!to.write(Buffer.from(masks.buffer, masks.byteOffset, masks.byteLength))) await Promise.race([once(to, 'drain'), once(to, 'close')]).catch(() => undefined)
  }

  /** There were no more. True when there is a mask for every picture. */
  async end(): Promise<boolean> {
    if (!this.to || !this.done) return false
    this.to.stdin!.end()
    const code = await this.done
    // one mask for every picture, or the person would be in the wrong place, or gone, in a part of the video
    const [want, got] = code === 0 && existsSync(this.part) ? await Promise.all([picturesIn(this.camera), picturesIn(this.part)]) : [0, 0]
    const ok = want > 0 && want === got && this.given === this.taken
    if (ok) {
      rmSync(this.out, { force: true })
      renameSync(this.part, this.out)
    } else rmSync(this.part, { force: true })
    this.from = this.to = this.done = null
    return ok
  }

  stop(): void {
    if (!this.from && !this.to) return
    this.ended = true
    this.wake()
    this.store = []
    this.from?.kill()
    this.to?.kill()
    const part = this.part
    void this.done?.then(() => rmSync(part, { force: true }))
    this.from = this.to = this.done = null
  }
}
