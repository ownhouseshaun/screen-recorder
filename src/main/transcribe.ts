import { spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs'
import { availableParallelism, tmpdir } from 'node:os'
import { join } from 'node:path'
import { app, net } from 'electron'
import { runFfmpeg } from './ffmpeg.ts'
import { explainExit, parseWhisper, type TranscribeResult } from '../shared/whisper.ts'

/**
 * Speech to text, on this computer: the words never leave it. The engine is whisper.cpp (a small command-line program built by the
 * project's build and shipped inside the app); the speech model is a file downloaded once from the Hugging Face Hub and checked
 * against its published SHA-256.
 */

/** The model: multilingual "base" (good for many languages, about 148 MB). */
export const MODEL = {
  id: 'base',
  file: 'ggml-base.bin',
  url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin',
  bytes: 147951465,
  sha256: '60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe'
}

/** Tests may point the download at a file server on this very computer (then the size and checksum can't match the real model). */
const LOCAL_URL = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//

export interface TranscribeStatus {
  /** The speech program is part of this build. */
  engine: boolean
  /** The model is on this computer. */
  model: boolean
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

export class Transcriber {
  private child: ChildProcess | null = null
  private abort: AbortController | null = null
  private busy = false

  status(): TranscribeStatus {
    return { engine: existsSync(whisperPath()), model: this.hasModel(), modelBytes: MODEL.bytes, modelName: 'Base · many languages' }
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
    this.abort?.abort()
    this.child?.kill()
  }

  /** Downloads the model the first time (progress as 0–100), keeping it under the app's own data folder. */
  async ensureModel(progress: (p: TranscribeProgress) => void): Promise<void> {
    if (this.hasModel()) return
    const override = process.env.SCREEN_SNAP_MODEL_URL
    const url = override && LOCAL_URL.test(override) ? override : MODEL.url
    mkdirSync(modelDir(), { recursive: true })
    const part = `${modelPath()}.part`
    rmSync(part, { force: true })
    const abort = (this.abort = new AbortController())
    const res = await net.fetch(url, { signal: abort.signal })
    if (!res.ok || !res.body) throw new Error(`The speech model couldn’t be downloaded (${res.status}). Check the internet connection and try again.`)
    const total = Number(res.headers.get('content-length')) || MODEL.bytes
    const out = createWriteStream(part)
    const hash = createHash('sha256')
    let got = 0
    let shown = -1
    try {
      const reader = res.body.getReader()
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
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
      await once(out, 'close')
    } catch (err) {
      out.destroy()
      rmSync(part, { force: true })
      if (abort.signal.aborted) throw new Error('Stopped.')
      throw new Error(`The speech model couldn’t be downloaded: ${(err as Error).message}`)
    }
    if (url === MODEL.url && (got !== MODEL.bytes || hash.digest('hex') !== MODEL.sha256)) {
      rmSync(part, { force: true })
      throw new Error('The speech model arrived damaged. Please try again.')
    }
    renameSync(part, modelPath())
    progress({ phase: 'model', percent: 100 })
  }

  /** Turns the speech in one sound file into text. `language` is a code such as "en", or "auto". */
  async run(file: string, language: string, progress: (p: TranscribeProgress) => void): Promise<TranscribeResult> {
    if (this.busy) throw new Error('Already working on a transcript.')
    const bin = whisperPath()
    if (!existsSync(bin)) throw new Error('This copy of Screen Snap doesn’t include the speech engine.')
    this.busy = true
    const work = mkdtempSync(join(tmpdir(), 'snap-speech-'))
    try {
      await this.ensureModel(progress)
      progress({ phase: 'audio', percent: 0 })
      const wav = join(work, 'speech.wav')
      const cut = await runFfmpeg(['-hide_banner', '-loglevel', 'error', '-y', '-i', file, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', wav], 30 * 60 * 1000)
      if (!cut.ok || !existsSync(wav)) throw new Error('The sound couldn’t be read from that file.')
      progress({ phase: 'speech', percent: 0 })
      const lang = /^[a-z]{2,3}$/.test(language) ? language : 'auto'
      const threads = Math.max(1, Math.min(8, availableParallelism() - 1))
      const prefix = join(work, 'out')
      const code = await new Promise<{ code: number | null; signal: string | null; tail: string }>((resolve, reject) => {
        const child = (this.child = spawn(bin, ['-m', modelPath(), '-f', wav, '-l', lang, '-oj', '-of', prefix, '-pp', '-ng', '-t', String(threads)], { windowsHide: true }))
        let tail = ''
        let last = -1
        child.stderr.on('data', (d: Buffer) => {
          const s = d.toString()
          tail = (tail + s).slice(-1500)
          const m = /progress\s*=\s*(\d+)%/g
          let x: RegExpExecArray | null
          while ((x = m.exec(s))) {
            const pct = Math.min(99, Number(x[1]))
            if (pct !== last) {
              last = pct
              progress({ phase: 'speech', percent: pct })
            }
          }
        })
        child.stdout.resume()
        child.once('error', (err) => reject(err))
        child.once('close', (c, signal) => resolve({ code: c, signal, tail }))
      })
      this.child = null
      if (code.code !== 0) throw new Error(explainExit(code.code, code.signal, code.tail))
      const json = `${prefix}.json`
      if (!existsSync(json)) throw new Error('The speech engine finished without writing anything.')
      progress({ phase: 'speech', percent: 100 })
      return parseWhisper(readFileSync(json, 'utf8'))
    } finally {
      this.busy = false
      this.child = null
      this.abort = null
      rmSync(work, { recursive: true, force: true })
    }
  }
}
