import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { app } from 'electron'
import type { CleanSound } from '../shared/project.ts'
import { hearSounds, speechChance } from '../shared/sounds/hear.ts'
import { findPerson, gainsFor, keepPerson, together, ToneMixer } from '../shared/sounds/keep.ts'
import { closedBy, envelope, findVoice, lostOf, underVoice, type Part } from '../shared/sounds/voice.ts'
import { look } from '../shared/sounds/voices.ts'
import { busiest } from '../shared/whisper.ts'
import { loudness } from '../shared/words.ts'
import { ffmpegPath, runFfmpeg } from './ffmpeg.ts'
import { ProgressParser } from './parse.ts'
import { voices } from './voices.ts'

/**
 * Takes the noise out from behind a voice, on this computer. The sound file stays as it is; a cleaned copy is written next to it.
 *
 * Normally only the voice of the person it is about stays (keep.ts): it is known by its sound, so a TV goes also where it is as loud as the person, and what
 * is behind the voice is turned down while they speak. When everybody is to stay (a conversation), two things together: FFmpeg's noise remover (RNNoise, for a
 * fan, hum, hiss), only as much of it as there is noise, as it takes a little of the voice too; and between the words the sound is closed.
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
        progress(Math.min(50, Math.round((++done / steps) * 50)))
        await new Promise((r) => setImmediate(r))
        if (this.stopped) throw new Error('Stopped.')
      })
      const strong = job.how.level === 'strong'
      const seconds = pcm.length / 16000
      const breathe = async (): Promise<void> => {
        await new Promise((r) => setImmediate(r))
        if (this.stopped) throw new Error('Stopped.')
      }
      const words = (job.words ?? []).map(([a, b]): Part => [a * 100, b * 100])
      const chance = speechChance(fits)
      const made = join(work, 'clean.flac')
      let how: CleanSound = job.how
      if (job.how.others) {
        const seen = await look(pcm, breathe)
        const person = await findPerson(voices(), seen, chance, words, breathe)
        progress(60)
        if (person) {
          const { chance: now, share } = await voices().mine(seen.tones, person.voice, person.usual, breathe)
          const theirs = together(now, seen.level, chance, person)
          progress(75)
          const kept = keepPerson(chance, theirs.mine, seen.level, words)
          if (!(job.auto && kept.conversation)) {
            await this.remix(job.input, made, gainsFor(seen.tones, share, theirs, kept.parts, strong), seconds, work, (p) => progress(75 + Math.round(p * 24)))
            this.keep(made, job.output(how))
            progress(100)
            return { how, others: kept.others / 100 }
          }
          // (a conversation: nobody was left out, so that is what it is called)
          how = { ...job.how, others: false }
        }
      }
      const loud = loudness(pcm)
      const voice = findVoice(chance, loud, how.others ? 'out' : 'in', words)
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
      this.keep(made, job.output(how))
      progress(100)
      return { how, others: voice.others / 100 }
    } finally {
      this.busy = false
      this.child = null
      rmSync(work, { recursive: true, force: true })
    }
  }

  /** Puts the finished copy where it belongs: all of it at once, or not at all. */
  private keep(made: string, output: string): void {
    mkdirSync(dirname(output), { recursive: true })
    const part = `${output}.part`
    rmSync(part, { force: true })
    writeFileSync(part, readFileSync(made))
    renameSync(part, output)
  }

  /** Writes the sound anew with its tones turned up and down (`gains`). It goes through bit by bit, so an hour of it needs no more room than a minute. */
  private async remix(input: string, output: string, gains: Float32Array, seconds: number, cwd: string, progress: (part: number) => void): Promise<void> {
    const channels = await this.channels(input)
    const raw = ['-f', 'f32le', '-ar', '48000', '-ac', String(channels)]
    const from = spawn(ffmpegPath(), ['-hide_banner', '-loglevel', 'error', '-nostdin', '-i', input, '-map', '0:a:0', ...raw, '-'], { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    const to = spawn(ffmpegPath(), ['-hide_banner', '-loglevel', 'error', '-y', ...raw, '-i', '-', '-c:a', 'flac', '-compression_level', '3', '-sample_fmt', 's16', output], { cwd, windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] })
    this.child = from
    let said = ''
    for (const [who, p] of [['reading', from], ['writing', to]] as const) p.stderr.setEncoding('utf8').on('data', (t: string) => (said = `${said}[${who}] ${t}`.slice(-1500)))
    let broken: Error | null = null
    for (const p of [from, to]) p.on('error', (e) => (broken ??= e))
    to.stdin.on('error', (e) => (broken ??= e))
    const ended = new Promise<number | null>((r) => to.once('close', r))
    const closed = new Promise<number | null>((r) => from.once('close', r))
    try {
      const mixer = new ToneMixer(channels, gains)
      const size = 4 * channels
      const most = Math.ceil(seconds * 48000)
      let rest = Buffer.alloc(0)
      let count = 0
      const write = async (x: Float32Array): Promise<void> => {
        const n = Math.min(x.length, (most - count) * channels)
        if (n <= 0) return
        count += n / channels
        if (!to.stdin.write(Buffer.from(x.buffer, x.byteOffset, n * 4))) await Promise.race([new Promise((r) => to.stdin.once('drain', r)), ended])
      }
      for await (const chunk of from.stdout as AsyncIterable<Buffer>) {
        if (this.stopped) throw new Error('Stopped.')
        if (broken) break
        const all = rest.length ? Buffer.concat([rest, chunk]) : chunk
        const whole = all.length - (all.length % size)
        rest = Buffer.from(all.subarray(whole))
        await write(mixer.push(new Float32Array(all.buffer.slice(all.byteOffset, all.byteOffset + whole))))
        progress(Math.min(1, count / most))
      }
      await write(mixer.end())
      to.stdin.end()
      const codes = [await closed, await ended]
      if (this.stopped) throw new Error('Stopped.')
      if (broken || codes.some((c) => c !== 0) || !count) throw new Error(`The noise could not be taken out (${codes.join(' and ')}, signals ${from.signalCode} and ${to.signalCode}, ${count} of ${most}, ${(broken as Error | null)?.message ?? 'no error'}): ${said.trim().slice(-400)}`)
    } finally {
      from.kill()
      to.kill()
    }
  }

  /** How many channels the sound has (1 or more). */
  private async channels(file: string): Promise<1 | 2> {
    const { stderr } = await runFfmpeg(['-hide_banner', '-i', file])
    return /Audio:[^\n]*\bmono\b/.test(stderr.split(/\r?\n/).find((l) => /Stream #\d+:\d+.*Audio:/.test(l)) ?? '') ? 1 : 2
  }

  /** Runs FFmpeg in `cwd` and returns what it writes to its output (or passes it on while it does). */
  private ffmpeg(args: string[], cwd: string, onText?: (chunk: string) => void): Promise<Buffer> {
    if (this.stopped) return Promise.reject(new Error('Stopped.'))
    return new Promise((resolve, reject) => {
      const p = (this.child = spawn(ffmpegPath(), ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', ...args], { cwd, windowsHide: true }))
      const out: Buffer[] = []
      const began = Date.now()
      let said = ''
      p.stdout.on('data', (b: Buffer) => (onText ? onText(b.toString('utf8')) : out.push(b)))
      p.stderr.setEncoding('utf8').on('data', (t: string) => (said = (said + t).slice(-1500)))
      p.once('error', reject)
      p.once('close', (code, signal) => {
        if (this.stopped) reject(new Error('Stopped.'))
        else if (code === 0) resolve(Buffer.concat(out))
        else reject(new Error(`The noise could not be taken out (${code === null ? 'null' : `0x${(code >>> 0).toString(16)}`}, signal ${signal}, ${out.reduce((n, b) => n + b.length, 0)} bytes, after ${Date.now() - began} ms, step ${args.includes('-filter_complex') ? 'writing' : args.includes('-af') ? 'measuring' : 'reading'}): ${said.trim().slice(-400)}`))
      })
    })
  }
}

/** How loud a sound file is at every hundredth of a second (dB). It is read bit by bit: an hour of sound needs little room. */
export function loudnessOf(file: string): Promise<Float32Array> {
  return new Promise((resolve, reject) => {
    const p = spawn(ffmpegPath(), ['-hide_banner', '-loglevel', 'error', '-nostdin', '-i', file, '-map', '0:a:0', '-ac', '1', '-ar', '16000', '-f', 's16le', '-'], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
    const parts: Float32Array[] = []
    let rest = Buffer.alloc(0)
    p.stdout.on('data', (chunk: Buffer) => {
      const all = rest.length ? Buffer.concat([rest, chunk]) : chunk
      const whole = all.length - (all.length % 320)
      rest = Buffer.from(all.subarray(whole))
      parts.push(loudness(new Int16Array(all.buffer.slice(all.byteOffset, all.byteOffset + whole))))
    })
    p.once('error', reject)
    p.once('close', (code) => {
      if (code !== 0) return reject(new Error('That sound could not be read.'))
      const out = new Float32Array(parts.reduce((s, x) => s + x.length, 0))
      let at = 0
      for (const x of parts) {
        out.set(x, at)
        at += x.length
      }
      resolve(out)
    })
  })
}

/** (FLAC: nothing is lost, and it is written many times faster than AAC.) */
export const cleanFileIn = (dir: string, id: string): string => join(dir, `${id}.flac`)
export const cleanFileThere = (dir: string, id: string): boolean => existsSync(cleanFileIn(dir, id))
