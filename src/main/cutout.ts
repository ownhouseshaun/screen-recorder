import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, renameSync, rmSync } from 'node:fs'
import { maskSize } from '../shared/cutout.ts'
import { ffmpegPath, letGo } from './ffmpeg.ts'
import { rank, startPerson } from './person.ts'
import { probeMedia } from './verify.ts'

/**
 * The camera with another background, for the finished video. In two steps: for every picture of the camera a mask is made once (white is the person, see person.ts), and
 * FFmpeg puts the person in front of whatever was chosen (compose.ts). The camera's own file is never changed.
 */
export class MaskMaker {
  /** Every program that has a file of the recording open, and which job it is now: a job that was stopped does nothing more. */
  private readonly running = new Set<ChildProcess>()
  private turn = 0
  private part = ''
  private quiet = true

  /**
   * Makes the masks of a camera recording. True when there is one for every picture. It works quietly, while the person goes on with their work, until somebody waits for
   * it (`hurry`). `progress`: 0–1.
   */
  async make(camera: string, out: string, progress: (part: number) => void): Promise<boolean> {
    const before = this.stop()
    const turn = this.turn
    const [meta] = await Promise.all([probeMedia(camera), before])
    if (turn !== this.turn || !meta || !meta.width || !meta.height) return false
    const { w, h } = maskSize(meta)
    const part = (this.part = `${out}.part`)
    const said = ['-hide_banner', '-loglevel', 'error']
    const from = spawn(ffmpegPath(), [...said, '-nostdin', '-i', camera, '-map', '0:v:0', '-vf', `scale=${w}:${h}:flags=area`, '-fps_mode', 'passthrough', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
    const person = startPerson({ w, h }, { live: false })
    const to = spawn(ffmpegPath(), [...said, '-y', '-f', 'rawvideo', '-pix_fmt', 'gray', '-s', `${w}x${h}`, '-r', String(meta.fps || 30), '-i', '-', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '14', '-pix_fmt', 'gray', '-color_range', 'pc', '-f', 'matroska', part], { windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] })
    const all = [from, person, to]
    const ends = all.map((p) => {
      this.follow(p)
      rank(p, this.quiet ? 'last' : 'usual')
      return new Promise<boolean>((resolve) => {
        p.once('error', () => resolve(false))
        p.once('close', (code) => resolve(code === 0))
      })
    })
    to.stdin!.on('error', () => undefined)
    // when one of them stops too early the others have nothing left to do
    ends.forEach((end) => void end.then((ok) => (ok ? undefined : all.forEach((p) => p.kill('SIGKILL')))))
    const frames = Math.max(1, Math.round(meta.duration * (meta.fps || 30)))
    let done = 0
    let told = 0
    person.stdout!.on('data', (b: Buffer) => {
      done += b.length
      if (turn !== this.turn || Date.now() - told < 250) return
      told = Date.now()
      progress(Math.min(0.99, done / (w * h) / frames))
    })
    from.stdout!.on('error', () => undefined).pipe(person.stdin!)
    person.stdout!.on('error', () => undefined).pipe(to.stdin!)
    const well = (await Promise.all(ends)).every(Boolean)
    if (turn !== this.turn) return false
    // one mask for every picture, or the person would be in the wrong place, or gone, in a part of the video
    const [want, got] = well && existsSync(part) ? await Promise.all([this.picturesIn(camera), this.picturesIn(part)]) : [0, 0]
    if (turn !== this.turn) return false
    const ok = want > 0 && want === got
    if (ok) {
      rmSync(out, { force: true })
      renameSync(part, out)
    } else rmSync(part, { force: true })
    this.part = ''
    return ok
  }

  /** Somebody waits for it: as fast as the computer can. */
  hurry(): void {
    this.quiet = false
    for (const p of this.running) rank(p, 'usual')
  }

  /** Stops it, whatever it is doing. The answer comes when no program has a file of the recording open any more. */
  async stop(): Promise<void> {
    this.turn++
    this.quiet = true
    const part = this.part
    this.part = ''
    await Promise.all([...this.running].map(letGo))
    if (part) rmSync(part, { force: true })
  }

  private follow(p: ChildProcess): void {
    this.running.add(p)
    p.on('error', () => this.running.delete(p))
    p.once('exit', () => this.running.delete(p))
  }

  private picturesIn(file: string): Promise<number> {
    return new Promise((resolve) => {
      const p = spawn(ffmpegPath(), ['-hide_banner', '-i', file, '-map', '0:v:0', '-c', 'copy', '-f', 'null', '-'], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] })
      this.follow(p)
      let said = ''
      p.stderr!.on('data', (b: Buffer) => (said = (said + b.toString()).slice(-4000)))
      p.once('error', () => resolve(0))
      p.once('close', () => resolve(Number([...said.matchAll(/frame=\s*(\d+)/g)].pop()?.[1] ?? 0)))
    })
  }
}
