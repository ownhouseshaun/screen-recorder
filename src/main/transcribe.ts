import { gunzipSync } from 'node:zlib'
import { spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { join, relative } from 'node:path'
import { app, net } from 'electron'
import { runFfmpeg } from './ffmpeg.ts'
import { voices } from './voices.ts'
import { Sayings } from '../shared/sounds/say.ts'
import { hearSounds, speechChance } from '../shared/sounds/hear.ts'
import { saidByThem } from '../shared/sounds/keep.ts'
import { look } from '../shared/sounds/voices.ts'
import { BY_SOUNDS } from '../shared/transcript.ts'
import { loudness } from '../shared/words.ts'
import { about, between, busiest, byLoudness, bySounds, explainExit, goesRound, languageHeard, leftOut, onlyThese, pickLanguage, putIn, readPieces, segmentsOf, toldBefore, withoutSilence, type TranscribeResult } from '../shared/whisper.ts'

/**
 * Speech to text, on this computer: the words never leave it. The engine is whisper.cpp (a small command-line program built by the
 * project's build and shipped inside the app); the speech model is a file downloaded once from the Hugging Face Hub and checked
 * against its published SHA-256.
 */

/**
 * The model: multilingual "small", in a compressed form (190 MB). "Base" (148 MB), which came first, hears less, and on unhurried speech with long "um"s
 * and pauses it puts a quarter of the words at the wrong moment, by up to two seconds: no good for cutting. This one is never more than half a second off there.
 */
export const MODEL = {
  id: 'small',
  file: 'ggml-small-q5_1.bin',
  url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small-q5_1.bin',
  bytes: 190085487,
  sha256: 'ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb'
}
/** Models of earlier versions: they are cleared away when the new one is there. */
const FORMER = ['ggml-base.bin']

/** Tests may point the download at a file server on this very computer (then the size and checksum can't match the real model). */
const LOCAL_URL = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//

export interface TranscribeStatus {
  /** The speech program is part of this build. */
  engine: boolean
  /** The model is on this computer. */
  model: boolean
  /** It isn't, but the one of an earlier version is: this person has used it before, and wonders where it went. */
  former: boolean
  modelBytes: number
  /** What the model is called, for the panel. */
  modelName: string
}

export interface TranscribeProgress {
  phase: 'model' | 'audio' | 'speech'
  /** 0–100 */
  percent: number
}

const platformDir = (): string => (process.platform === 'win32' ? 'win' : process.platform === 'darwin' ? 'mac' : 'linux')

/** Where the speech program is: inside the packaged app, or (running from source, for tests) wherever SCREEN_SNAP_WHISPER says. */
export function whisperPath(): string {
  if (!app.isPackaged && process.env.SCREEN_SNAP_WHISPER) return process.env.SCREEN_SNAP_WHISPER
  const exe = process.platform === 'win32' ? 'whisper-cli.exe' : 'whisper-cli'
  const dir = app.isPackaged ? join(process.resourcesPath, 'whisper') : join(app.getAppPath(), 'resources', 'whisper', platformDir())
  return join(dir, exe)
}

export const modelDir = (): string => join(app.getPath('userData'), 'models')
export const modelPath = (): string => join(modelDir(), MODEL.file)

/** How far the bar is when the engine is done, when the sounds of speech are found, and when the engine has heard what it had left out. */
const HEARD = 82
const SOUNDS_FOUND = 88
const AGAIN = 98
/** Finding out which language it is takes the first bit of it. */
const LANGUAGE = 8
/** How long the first half minute of sound may take, before it is known (seconds). */
const PACE = 25

/** How English words are said, for finding exactly where they begin and end. Null when the list can't be read (then it goes by the engine's moments). */
let said: Sayings | null = null
function sayings(): Sayings | null {
  try {
    return (said ??= new Sayings(gunzipSync(readFileSync(join(app.getAppPath(), 'resources', 'words-en.gz'))).toString('latin1')))
  } catch {
    return null
  }
}

export class Transcriber {
  private child: ChildProcess | null = null
  private abort: AbortController | null = null
  private busy = false
  /** The person pressed Stop. */
  private stopped = false

  status(): TranscribeStatus {
    return { engine: existsSync(whisperPath()), model: this.hasModel(), former: !this.hasModel() && FORMER.some((f) => existsSync(join(modelDir(), f))), modelBytes: MODEL.bytes, modelName: 'Small · many languages' }
  }

  private hasModel(): boolean {
    try {
      return statSync(modelPath()).size > 1024
    } catch {
      return false
    }
  }

  get running(): boolean {
    return this.busy
  }

  cancel(): void {
    this.stopped = true
    this.abort?.abort()
    this.child?.kill()
  }

  /** Downloads the model the first time (progress as 0–100), keeping it under the app's own data folder. */
  async ensureModel(progress: (p: TranscribeProgress) => void): Promise<void> {
    if (this.hasModel()) return
    const override = !app.isPackaged && process.env.SCREEN_SNAP_MODEL_URL
    const url = override && LOCAL_URL.test(override) ? override : MODEL.url
    mkdirSync(modelDir(), { recursive: true })
    const part = `${modelPath()}.part`
    rmSync(part, { force: true })
    const abort = (this.abort = new AbortController())
    const res = await net.fetch(url, { signal: abort.signal }).catch((err: Error) => {
      throw new Error(abort.signal.aborted ? 'Stopped.' : `The speech model couldn’t be downloaded. Check the internet connection and try again. (${err.message})`)
    })
    if (!res.ok || !res.body) throw new Error(`The speech model couldn’t be downloaded (${res.status}). Check the internet connection and try again.`)
    const total = Number(res.headers.get('content-length')) || MODEL.bytes
    const out = createWriteStream(part)
    let bad: Error | null = null
    out.on('error', (e) => (bad = e))
    const hash = createHash('sha256')
    let got = 0
    let shown = -1
    try {
      const reader = res.body.getReader()
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        if (bad) throw bad
        hash.update(value)
        got += value.length
        if (!out.write(value)) await once(out, 'drain')
        const pct = Math.min(99, Math.floor((got / total) * 100))
        if (pct !== shown) {
          shown = pct
          progress({ phase: 'model', percent: pct })
        }
      }
      out.end()
      if (!out.closed) await once(out, 'close')
      if (bad) throw bad
    } catch (err) {
      out.destroy()
      rmSync(part, { force: true })
      if (abort.signal.aborted) throw new Error('Stopped.')
      throw new Error(`The speech model couldn’t be downloaded completely. Check the internet connection and try again. (${(err as Error).message})`)
    }
    if (url === MODEL.url && (got !== MODEL.bytes || hash.digest('hex') !== MODEL.sha256)) {
      rmSync(part, { force: true })
      throw new Error('The speech model arrived damaged. Please try again.')
    }
    renameSync(part, modelPath())
    for (const old of FORMER) rmSync(join(modelDir(), old), { force: true })
    progress({ phase: 'model', percent: 100 })
  }

  /** Turns the speech in one sound file into text. `language` is a code such as "en", or "auto". */
  async run(file: string, language: string, progress: (p: TranscribeProgress) => void): Promise<TranscribeResult> {
    if (this.busy) throw new Error('Already working on a transcript.')
    const bin = whisperPath()
    if (!existsSync(bin)) throw new Error('This copy of Screen Snap doesn’t include the speech engine.')
    this.stopped = false
    // The speech program doesn't understand folders with é, ñ or 日 in their name, and many people have those in their own name. So it is started in the folder of the
    // model, and everything it gets is in there too, under names without any of that.
    mkdirSync(modelDir(), { recursive: true })
    for (const old of readdirSync(modelDir())) if (old.startsWith('work-')) rmSync(join(modelDir(), old), { recursive: true, force: true })
    const work = mkdtempSync(join(modelDir(), 'work-'))
    const near = (file: string): string => relative(modelDir(), file)
    this.busy = true
    try {
      await this.ensureModel(progress)
      progress({ phase: 'audio', percent: 0 })
      const wav = join(work, 'speech.wav')
      const cut = await runFfmpeg(['-hide_banner', '-loglevel', 'error', '-y', '-i', file, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', wav], 30 * 60 * 1000)
      if (this.stopped) throw new Error('Stopped.')
      if (!cut.ok || !existsSync(wav)) throw new Error('The sound couldn’t be read from that file.')
      progress({ phase: 'speech', percent: 0 })
      const threads = Math.max(1, Math.min(8, availableParallelism() - 1))
      const sound = samplesOf(readFileSync(wav))
      const heard = withoutSilence(sound)
      const common = ['-m', near(modelPath()), '-f', near(wav), '-ng', '-t', String(threads)]
      // which language comes first: what the engine is told beforehand depends on it
      let lang = /^[a-z]{2,3}$/.test(language) && language !== 'auto' ? language : ''
      const begin = lang ? 0 : LANGUAGE
      const shown = (from: number, to: number) => (percent: number): void => progress({ phase: 'speech', percent: Math.round(from + ((to - from) * percent) / 100) })
      if (!lang) {
        const part = join(work, 'part.wav')
        writeFileSync(part, wavOf(sound.subarray(...busiest(sound, 30))))
        const said = await this.listen(bin, ['-m', near(modelPath()), '-f', near(part), '-ng', '-t', String(threads), '-l', 'auto', '-dl'], 30, shown(0, begin))
        lang = pickLanguage(languageHeard(said.tail), app.getPreferredSystemLanguages())
      }
      // (nothing but silence: there is nothing to hear)
      if (heard.pcm.length < 1600) return { language: lang, segments: [], by: MODEL.id }
      if (heard.pcm.length < sound.length) writeFileSync(wav, wavOf(heard.pcm))
      // -ojf, -dtw: when every word is said, as exactly as the engine knows (that needs its plain way of paying attention, -nfa)
      const hear = async (given: { pcm: Int16Array; back: (t: number) => number }, again: boolean, from: number, to: number): Promise<ReturnType<typeof readPieces>> => {
        const prefix = join(work, again ? 'again' : 'out')
        const args = [...common, '-l', lang, '-ojf', '-of', near(prefix), '-pp', '-nfa', '-dtw', MODEL.id, ...toldBefore(lang, again)]
        const code = await this.listen(bin, args, given.pcm.length / 16000, shown(from, to))
        if (code.code !== 0) throw new Error(explainExit(code.code, code.signal, code.tail))
        const json = `${prefix}.json`
        if (!existsSync(json)) throw new Error('The speech engine finished without writing anything.')
        if (this.stopped) throw new Error('Stopped.')
        return readPieces(readFileSync(json, 'latin1'), given.back)
      }
      const first = await hear(heard, false, begin, HEARD)
      // (listening for the sounds takes a few seconds for a long recording: the app goes on in between, and so does the bar)
      const steps = Math.ceil(sound.length / 480000) + Math.ceil(sound.length / 240000)
      let done = 0
      const breathe = async (): Promise<void> => {
        await new Promise((r) => setImmediate(r))
        if (this.stopped) throw new Error('Stopped.')
      }
      const fits = await hearSounds(sound, async () => {
        progress({ phase: 'speech', percent: Math.min(SOUNDS_FOUND, HEARD + Math.round((++done / steps) * (SOUNDS_FOUND - HEARD))) })
        await breathe()
      })
      // now and then the engine passes over whole sentences: where somebody speaks and nothing was written it listens once more, to only that (and not to a TV)
      let pieces = first.pieces
      const chance = speechChance(fits)
      let left = leftOut(pieces, chance, loudness(sound))
      if (left.length) left = await saidByThem(voices(), await look(sound, breathe), chance, about(pieces), left, breathe)
      if (left.length) {
        const only = onlyThese(sound, left)
        writeFileSync(wav, wavOf(only.pcm))
        const more = (await hear(only, true, SOUNDS_FOUND, AGAIN)).pieces
        pieces = putIn(pieces, more.filter((p) => !goesRound(p.words.map((w) => w.w))))
      }
      const words = lang === 'en' ? sayings() : null
      const segments = await segmentsOf(pieces, words ? bySounds(sound, words, fits) : byLoudness(sound))
      progress({ phase: 'speech', percent: 100 })
      return { language: first.language, segments, by: words ? BY_SOUNDS : MODEL.id }
    } finally {
      this.busy = false
      this.child = null
      this.abort = null
      rmSync(work, { recursive: true, force: true })
    }
  }

  /** Runs the speech program and waits for it, telling how far it is all the time. `length`: of the sound, in seconds. */
  private async listen(bin: string, args: string[], length: number, progress: (percent: number) => void): Promise<{ code: number | null; signal: string | null; tail: string }> {
    const done = await new Promise<{ code: number | null; signal: string | null; tail: string }>((resolve, reject) => {
      const child = (this.child = spawn(bin, args, { cwd: modelDir(), windowsHide: true }))
      let tail = ''
      let last = -1
      let [said, at, pace, pieces] = [0, Date.now(), PACE, 0]
      const tell = (): void => {
        const pct = Math.floor(between(said, (Date.now() - at) / 1000, pace, length))
        if (pct > last) progress((last = pct))
      }
      const timer = setInterval(tell, 500)
      child.stderr.on('data', (d: Buffer) => {
        const s = d.toString()
        tail = (tail + s).slice(-6000)
        const m = /progress\s*=\s*(\d+)%/g
        let x: RegExpExecArray | null
        while ((x = m.exec(s))) {
          const pct = Math.min(99, Number(x[1]))
          if (pct <= said) continue
          const took = (Date.now() - at) / 1000
          pace = (pace * pieces + Math.max(1, took)) / ++pieces
          said = pct
          at = Date.now()
          tell()
        }
      })
      child.stdout.resume()
      const over = (): void => clearInterval(timer)
      child.once('error', (err) => (over(), reject(err)))
      child.once('close', (c, signal) => (over(), resolve({ code: c, signal, tail })))
    })
    this.child = null
    if (this.stopped) throw new Error('Stopped.')
    return done
  }
}

/** A sound file of these samples (16 000 a second, one channel). */
export function wavOf(pcm: Int16Array): Buffer {
  const data = Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength)
  const head = Buffer.alloc(44)
  head.write('RIFF', 0, 'latin1')
  head.writeUInt32LE(36 + data.length, 4)
  head.write('WAVEfmt ', 8, 'latin1')
  head.writeUInt32LE(16, 16)
  head.writeUInt16LE(1, 20)
  head.writeUInt16LE(1, 22)
  head.writeUInt32LE(16000, 24)
  head.writeUInt32LE(32000, 28)
  head.writeUInt16LE(2, 32)
  head.writeUInt16LE(16, 34)
  head.write('data', 36, 'latin1')
  head.writeUInt32LE(data.length, 40)
  return Buffer.concat([head, data])
}

/** The samples of a sound file as FFmpeg writes it (16-bit, one channel): what is in its "data" part. */
export function samplesOf(wav: Buffer): Int16Array {
  let at = 12
  while (at + 8 <= wav.length && wav.toString('latin1', at, at + 4) !== 'data') at += 8 + wav.readUInt32LE(at + 4) + (wav.readUInt32LE(at + 4) % 2)
  const from = Math.min(wav.length, at + 8)
  const n = Math.floor(Math.min(wav.length - from, at + 8 <= wav.length ? wav.readUInt32LE(at + 4) : 0) / 2)
  return new Int16Array(wav.buffer.slice(wav.byteOffset + from, wav.byteOffset + from + n * 2))
}
