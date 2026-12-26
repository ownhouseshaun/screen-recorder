import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { app } from 'electron'
import type { CleanSound } from '../shared/project.ts'
import { hearSounds, speechChance } from '../shared/sounds/hear.ts'
import { closedBy, envelope, findVoice, lostOf, underVoice, type Part } from '../shared/sounds/voice.ts'
import { busiest } from '../shared/whisper.ts'
import { loudness } from '../shared/words.ts'
import { ffmpegPath, runFfmpeg } from './ffmpeg.ts'
import { ProgressParser } from './parse.ts'

/**
 * Takes the noise out from behind a voice, on this computer. The sound file stays as it is; a cleaned copy is written next to it. Two things together:
 * FFmpeg's noise remover (RNNoise, for a fan, hum, hiss), only as much of it as there is noise, as it takes a little of the voice too; and between the words
 * the sound is closed, by what the small network hears (that takes out a TV, typing and people further away).
 */

/** How many times a second the opening and closing is written down. */
const RATE = 1000
/** FFmpeg's noise remover works in steps of 480 samples, and is one behind. */
const LATE = 480

export interface CleanJob {
  input: string
  /** Where the cleaned copy goes. */
  output: (how: CleanSound) => string
  how: CleanSound
  /** The person has not said what to do with soft voices: they are only left out when it looks like a TV. */
  auto?: boolean
  /** Where the words of the transcript are, in seconds: they are never closed off. */
  words?: Array<[number, number]>
}

export class SoundCleaner {
  private child: ChildProcess | null = null
  private stopped = false
  busy = false

  cancel(): void {
    this.stopped = true
    this.child?.kill()
  }

  /** Returns how it was done in the end, and how many seconds of soft voices were left out. */
  async run(job: CleanJob, progress: (percent: number) => void): Promise<{ how: CleanSound; others: number }> {
    if (this.busy) throw new Error('Another sound is being cleaned. Try again in a moment.')
    this.busy = true
    this.stopped = false
    const work = mkdtempSync(join(tmpdir(), 'snap-clean-'))
    try {
      progress(0)
      const raw = await this.ffmpeg(['-i', job.input, '-map', '0:a:0', '-ac', '1', '-ar', '16000', '-f', 's16le', '-'], work)
      const pcm = new Int16Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + (raw.length & ~1)))
      if (pcm.length < 1600) throw new Error('There is no sound in that file.')
      // (listening takes most of the time; the app goes on in between)
      const steps = Math.ceil(pcm.length / 480000) + Math.ceil(pcm.length / 240000)
      let done = 0
      const fits = await hearSounds(pcm, async () => {
        progress(Math.min(70, Math.round((++done / steps) * 70)))
        await new Promise((r) => setImmediate(r))
        if (this.stopped) throw new Error('Stopped.')
      })
      const strong = job.how.level === 'strong'
      const loud = loudness(pcm)
      const voice = findVoice(speechChance(fits), loud, !job.how.others ? 'in' : job.auto ? 'auto' : 'out', (job.words ?? []).map(([a, b]): Part => [a * 100, b * 100]))
      const seconds = pcm.length / 16000
      writeFileSync(join(work, 'open.f32'), Buffer.from(envelope(voice, Math.ceil(seconds * 100) + 200, closedBy(strong), RATE).buffer))
      // (FFmpeg can't look into the app's own archive, and a path in a filter is asking for trouble: so by its plain name, from this folder)
      writeFileSync(join(work, 'noise.rnnn'), readFileSync(join(app.getAppPath(), 'resources', 'noise.rnnn')))
      // first all of it, for the minute in which most is said, to see how much of the voice itself would go with the noise
      const [from, to] = busiest(pcm, 60)
      // (one channel stays one channel: FFmpeg would make it softer by turning it into two)
      const layout = (await this.channels(job.input)) === 1 ? 'mono' : 'stereo'
      const remover = `aresample=48000,aformat=sample_fmts=fltp:channel_layouts=${layout},arnndn=m=noise.rnnn`
      const after = await this.ffmpeg(['-ss', String(from / 16000), '-t', String((to - from) / 16000 + 0.1), '-i', job.input, '-map', '0:a:0', '-af', `${remover},atrim=start_sample=${LATE},asetpts=N/SR/TB`, '-ac', '1', '-ar', '16000', '-f', 's16le', '-'], work)
      const there = { ...voice, parts: voice.parts.map(([a, b]): Part => [Math.max(0, a - from / 160), b - from / 160]).filter(([a, b]) => b > a) }
      const lost = lostOf(there, loud.subarray(from / 160, to / 160), loudness(new Int16Array(after.buffer.slice(after.byteOffset, after.byteOffset + (after.length & ~1)))))
      progress(75)
      const made = join(work, 'clean.flac')
      const graph =
        `[0:a:0]${remover}:mix=${underVoice(voice, lost, strong)},atrim=start_sample=${LATE},asetpts=N/SR/TB[v];` +
        `[1:a]aresample=48000${layout === 'mono' ? '' : ',pan=stereo|c0=c0|c1=c0'},aformat=sample_fmts=fltp[o];[v][o]amultiply,atrim=duration=${seconds.toFixed(3)}[out]`
      const parser = new ProgressParser()
      await this.ffmpeg(
        ['-i', job.input, '-f', 'f32le', '-ar', String(RATE), '-ac', '1', '-i', 'open.f32', '-filter_complex', graph, '-map', '[out]', '-c:a', 'flac', '-compression_level', '3', '-sample_fmt', 's16', '-progress', 'pipe:1', made],
        work,
        (chunk) => {
          for (const p of parser.push(chunk)) progress(Math.min(99, 75 + Math.round((p.outTimeUs / 1e6 / seconds) * 24)))
        }
      )
      // (a conversation: nobody was left out, so that is what it is called)
      const how: CleanSound = { ...job.how, others: job.how.others && (!job.auto || voice.others > 0 || !voice.softer) }
      const output = job.output(how)
      mkdirSync(dirname(output), { recursive: true })
      const part = `${output}.part`
      rmSync(part, { force: true })
      writeFileSync(part, readFileSync(made))
      renameSync(part, output)
      progress(100)
      return { how, others: voice.others / 100 }
    } finally {
      this.busy = false
      this.child = null
      rmSync(work, { recursive: true, force: true })
    }
  }

  /** How many channels the sound has (1 or more). */
  private async channels(file: string): Promise<number> {
    const { stderr } = await runFfmpeg(['-hide_banner', '-i', file])
    return /Audio:[^\n]*\bmono\b/.test(stderr.split(/\r?\n/).find((l) => /Stream #\d+:\d+.*Audio:/.test(l)) ?? '') ? 1 : 2
  }

  /** Runs FFmpeg in `cwd` and returns what it writes to its output (or passes it on while it does). */
  private ffmpeg(args: string[], cwd: string, onText?: (chunk: string) => void): Promise<Buffer> {
    if (this.stopped) return Promise.reject(new Error('Stopped.'))
    return new Promise((resolve, reject) => {
      const p = (this.child = spawn(ffmpegPath(), ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', ...args], { cwd, windowsHide: true }))
      const out: Buffer[] = []
      let said = ''
      p.stdout.on('data', (b: Buffer) => (onText ? onText(b.toString('utf8')) : out.push(b)))
      p.stderr.setEncoding('utf8').on('data', (t: string) => (said = (said + t).slice(-1500)))
      p.once('error', reject)
      p.once('close', (code) => {
        if (this.stopped) reject(new Error('Stopped.'))
        else if (code === 0) resolve(Buffer.concat(out))
        else reject(new Error(`The noise could not be taken out${said.trim() ? `: ${said.trim().split(/\r?\n/).pop()!.slice(0, 160)}` : '.'}`))
      })
    })
  }
}

/** (FLAC: nothing is lost, and it is written many times faster than AAC.) */
export const cleanFileIn = (dir: string, id: string): string => join(dir, `${id}.flac`)
export const cleanFileThere = (dir: string, id: string): boolean => existsSync(cleanFileIn(dir, id))
