import { spawn, type ChildProcess } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { constants, setPriority } from 'node:os'
import { createWriteStream, existsSync, rmSync, statSync, writeFileSync, type WriteStream } from 'node:fs'
import { gone, patience } from './files.ts'
import {
  buildConcatArgs, buildJoinReencodeArgs, buildRecordArgs, buildRemuxArgs, concatList, cutAt, effectiveEncoder, ENCODER_LABELS, outputSize,
  type Cut, type RecordArgsInput
} from './args.ts'
import { ClockLines, type Stretch } from './click-times.ts'
import { ffmpegPath, runFfmpeg } from './ffmpeg.ts'
import { ProgressParser } from './parse.ts'
import { dropPieces, joinListFor, moveFile, segmentPathFor, setAside } from './pending.ts'
import { firstPicture, probeMedia, verifyRecording, type Verdict } from './verify.ts'
import type { RecordingStatus } from '../shared/types.ts'

type Attempt = Omit<RecordArgsInput, 'outputPath'>

export interface Alongside {
  pause: () => Promise<void>
  /** Does this way of capturing give a picture right now? */
  works: (a: Attempt) => Promise<boolean>
  /** The capture is being started: goes on with it, or stays paused when that fails. */
  goOn: (launched: Promise<void>) => Promise<void>
  /** The screen recording is there (`ok`), or came to nothing: what recorded along with it is finished too. The recording counts as saved only after that. */
  finish: (file: string, ok: boolean) => Promise<void>
}

export interface RecordedInfo extends Verdict {
  /** Last lines FFmpeg printed (warnings/errors). */
  stderr: string
  /** Full FFmpeg log for this recording. */
  log: string
  /** Something the person should know about a recording that did save (e.g. only part of a paused one could be joined). */
  note?: string
  /** When each part of the video was captured (empty when that isn't known). */
  stretches: Stretch[]
  /** It couldn't be put together now. The pieces are still there: that is tried again when the app starts. */
  unfinished?: true
}

const BACKEND_LABELS: Record<Attempt['backend'], string> = {
  ddagrab: 'Desktop Duplication',
  gdigrab: 'GDI',
  avfoundation: 'AVFoundation',
  x11grab: 'X11'
}

/** A capture method must deliver a real video frame within this long, or the next one is tried. (The last one gets more time.) */
const FIRST_FRAME_TIMEOUT_MS = 10000
const LAST_FIRST_FRAME_TIMEOUT_MS = 15000
/** After Stop, FFmpeg may still have pictures from before it to work on. It is waited for, until nothing has moved for this long. */
const STUCK_MS = 30000
/** When going on in a lighter way did not work, it is tried again after this long. */
const LIGHTEN_AGAIN_MS = 30000
/** Further behind than this (seconds), and the computer can't keep up. (The tests set their own, to see what happens then.) */
const behindLimit = (): number => Number(process.env.SCREEN_SNAP_BEHIND_S) || 4
const STOP_TIMEOUT_MS = 20000
const STOP_RETRY_MS = 5000
/** A capture that broke off is tried again after this long, for as long as it takes. */
const COME_BACK_MS = 700
/** Two of them this close together: then there is no hurry. */
const TIGHT_MS = 5000
const NO_SCREEN = 'Windows isn’t showing the screen right now: it is locked, or a question is waiting for your answer. The recording goes on by itself as soon as the screen is back. Stop saves what you have so far.'
/** (One that was made to stop has no exit code.) */
const ended = (p: ChildProcess): boolean => p.exitCode !== null || p.signalCode !== null
const sizeOf = (files: string[]): number => files.reduce((n, f) => n + (existsSync(f) ? statSync(f).size : 0), 0)
const NO_ROOM = /No space left on device|not enough space on the disk/i

export class Recorder extends EventEmitter {
  private proc: ChildProcess | null = null
  private status: RecordingStatus = { state: 'idle', elapsed: 0, bytes: 0, droppedFrames: 0, speed: null, pending: null }
  private startedAt = 0
  /** When the very first piece was started (wall clock, ms): what a camera recorded alongside is lined up with. */
  firstSpawnAt = 0
  /** When the first picture of the first piece arrived (wall clock, ms). */
  firstFrameAt = 0
  private ticker: NodeJS.Timeout | null = null
  private finalPath = ''
  /** The capture method that started, reused to pick the recording back up after a pause. */
  private attempt: Attempt | null = null
  /** A paused recording is captured in pieces and joined when it stops. */
  private pieces: string[] = []
  private pieceCount = 0
  /** What says when each piece's first picture was taken. */
  private clocks = new Map<string, ClockLines>()
  /** An FFmpeg whose piece is being finished while the next one already records the piece after it. */
  private retired = new Set<ChildProcess>()
  private lightening = false
  private notBefore = 0
  /** The FFmpeg that was started and hasn't given a picture yet. */
  private starting: ChildProcess | null = null
  /** Where each piece ends: when Stop or Pause was pressed (FFmpeg goes on a little longer). */
  private ends = new Map<string, Cut>()
  /** Somebody is still reading the pieces: they can't be deleted yet. */
  private reading: Promise<unknown> = Promise.resolve()
  /** How long the video should be: the time from the first picture to Stop, without the pauses. */
  private expected = 0
  private doneSeconds = 0
  private doneBytes = 0
  private doneDropped = 0
  private pausing = false
  private transition: Promise<void> | null = null
  private resumeWarning: string | undefined
  private stopping: Promise<void> | null = null
  /** The picture has gone, and is waited for. */
  private waiting = false
  private lastBreak = 0
  /** What records along with the screen (the camera): it has to wait together with it, or it would be behind from then on. */
  alongside: Alongside | null = null
  private log: WriteStream | null = null
  private logPath = ''
  private stderrTail = ''
  private pendingNotes: string[] = []

  /** Adds a diagnostic line to this recording's log (queued until the log exists). */
  addNote(text: string): void {
    if (this.log) this.log.write(`# ${text}\n`)
    else this.pendingNotes.push(text)
  }

  getStatus(): RecordingStatus {
    return this.status
  }

  update(patch: Partial<RecordingStatus>): void {
    this.status = { ...this.status, ...patch }
    this.emit('status', this.status)
  }

  /** Tries each attempt in order (e.g. Desktop Duplication + GPU first, GDI + CPU last). */
  async start(attempts: Attempt[], finalPath: string, logPath: string): Promise<void> {
    if (this.proc) throw new Error('Already recording.')
    this.finalPath = finalPath
    this.logPath = logPath
    this.stderrTail = ''
    this.log?.end()
    // (a log that can't be written, on a full disk, must not get in the way of the recording)
    this.log = createWriteStream(logPath).on('error', () => undefined)
    for (const n of this.pendingNotes) this.log.write(`# ${n}\n`)
    this.pendingNotes = []
    this.attempt = null
    this.pieces = []
    this.clocks.clear()
    this.ends.clear()
    this.expected = 0
    this.pieceCount = 0
    this.doneSeconds = this.doneBytes = this.doneDropped = 0
    this.resumeWarning = undefined
    this.waiting = false
    this.notBefore = 0
    this.lastBreak = 0

    const errors: string[] = []
    for (const [i, attempt] of attempts.entries()) {
      try {
        // Recorded as crash-safe fragmented MP4, then remuxed losslessly to a normal MP4 on stop.
        await this.launch(attempt, segmentPathFor(finalPath, ++this.pieceCount), i < attempts.length - 1 ? FIRST_FRAME_TIMEOUT_MS : LAST_FIRST_FRAME_TIMEOUT_MS)
        this.attempt = attempt
        return
      } catch (err) {
        this.emit('attempt-failed', attempt)
        errors.push(`${attempt.backend}/${attempt.encoder}: ${(err as Error).message}`)
      }
    }
    this.log?.end()
    this.log = null
    throw new Error(`FFmpeg could not start recording.\n${errors.join('\n')}\nLog: ${logPath}`)
  }

  private launch(attempt: Attempt, piecePath: string, patience = LAST_FIRST_FRAME_TIMEOUT_MS, began?: (clock: number) => void): Promise<void> {
    const args = buildRecordArgs({ ...attempt, clock: true, outputPath: piecePath })
    const proc = spawn(ffmpegPath(), args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
    // The recording goes before what other programs are doing: they can wait a moment, the screen can't.
    try {
      if (proc.pid) setPriority(proc.pid, constants.priority.PRIORITY_ABOVE_NORMAL)
    } catch {
      // (not allowed: then it is one of many)
    }
    // (it can be gone just when it is told to finish: writing to it then is no reason to stop the app)
    proc.stdin!.on('error', () => undefined)
    this.starting = proc
    const spawnedAt = Date.now()
    const parser = new ProgressParser()
    const clock = new ClockLines()
    let stderrTail = ''
    let started = false
    let timedOut = false
    let onFirstFrame: () => void = () => undefined
    this.log?.write(`\n> ${attempt.backend} / ${attempt.encoder}\n> ffmpeg ${args.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' ')}\n`)

    proc.stdout!.setEncoding('utf8').on('data', (chunk: string) => {
      for (const p of parser.push(chunk)) {
        if (started) this.update({ bytes: this.doneBytes + p.totalSize, droppedFrames: this.doneDropped + p.dropFrames, speed: p.speed })
        if (p.frame >= 1) onFirstFrame()
      }
    })
    const said = (text: string): void => {
      if (!text) return
      this.log?.write(text)
      // (not an error, see PICTURES_WAITING: it must not end up in a message about something else)
      stderrTail = (stderrTail + text.replace(/^.*Thread message queue blocking.*\n?/gm, '')).slice(-2000)
      this.stderrTail = stderrTail
    }
    proc.stderr!.setEncoding('utf8').on('data', (chunk: string) => said(clock.push(chunk, Date.now())))
    proc.stderr!.once('end', () => said(clock.end()))

    return new Promise((resolve, reject) => {
      let settled = false
      const watchdog = setTimeout(() => {
        // FFmpeg is running but capturing nothing (e.g. a capture API that silently yields no frames).
        timedOut = true
        this.log?.write(`\n! no video frame within ${patience / 1000}s — stopping this attempt\n`)
        proc.kill('SIGKILL')
      }, patience)

      const fail = (msg: string): void => {
        if (settled) return
        settled = true
        if (this.starting === proc) this.starting = null
        clearTimeout(watchdog)
        // (somebody can be looking at it; what stays behind goes when the recording is finished)
        gone(piecePath, 2)
        reject(new Error(msg.trim().split(/\r?\n/).slice(-3).join(' ') || 'exited immediately'))
      }

      proc.once('error', (err) => fail(err.message))
      // Only reject once the process has really exited, so the next attempt never fights for the output file.
      proc.once('exit', () => fail(timedOut ? `no video frames were captured within ${patience / 1000} s` : stderrTail))

      onFirstFrame = () => {
        if (settled) return
        settled = true
        started = true
        this.starting = null
        clearTimeout(watchdog)
        this.proc = proc
        this.startedAt = clock.clock || Date.now()
        began?.(this.startedAt)
        if (this.ticker) clearInterval(this.ticker)
        let slow = 0
        if (!this.pieces.length) {
          this.firstSpawnAt = spawnedAt
          this.firstFrameAt = Date.now()
        }
        this.pieces.push(piecePath)
        this.clocks.set(piecePath, clock)
        const out = outputSize(attempt.rect, attempt.outputHeight)
        this.update({
          state: this.status.state === 'saving' ? 'saving' : 'recording', resuming: false, interrupted: false, elapsed: this.doneSeconds + (Date.now() - this.startedAt) / 1000, bytes: this.doneBytes,
          droppedFrames: this.doneDropped, speed: null, error: undefined,
          encoder: ENCODER_LABELS[effectiveEncoder(attempt.encoder, attempt.quality)] ?? attempt.encoder,
          backend: BACKEND_LABELS[attempt.backend],
          resolution: `${out.width}×${out.height} @ ${attempt.fps}fps`
        })
        // The timer counts from the first picture, so it says how long the video is. (When that was gets a little more exact in the first seconds.)
        this.ticker = setInterval(() => {
          if (clock.clock) this.startedAt = clock.clock
          this.update({ elapsed: this.doneSeconds + (Date.now() - this.startedAt) / 1000 })
          slow = clock.behind(Date.now()) > behindLimit() ? slow + 1 : 0
          if (slow >= 4 && Date.now() > this.notBefore && attempt.repeats !== false && this.proc === proc && !this.transition && !this.stopping && !this.pausing) {
            this.lightening = true
            this.transition = this.lighten(proc, attempt).finally(() => {
              this.transition = null
              this.lightening = false
            })
          }
        }, 500)
        proc.once('exit', () => {
          if (this.stopping || this.pausing || this.retired.has(proc)) return
          if (NO_ROOM.test(stderrTail)) this.stopping = this.finish('Your disk is full, so the recording stopped. What was recorded until then is saved.')
          else this.transition = this.comeBack(attempt, piecePath).finally(() => (this.transition = null))
        })
        resolve()
      }
    })
  }

  /**
   * The computer can't keep up. The recording goes on in a new piece that is less work (see `repeats`), and the piece until then is finished
   * meanwhile. They overlap, and the first one ends where the second begins, so nothing is missing in between.
   */
  private async lighten(old: ChildProcess, attempt: Attempt): Promise<void> {
    const piece = this.pieces[this.pieces.length - 1]
    const from = this.clocks.get(piece)?.clock ?? 0
    const before = this.doneSeconds
    this.log?.write(`\n# ${this.clocks.get(piece)?.behind(Date.now()).toFixed(1)}s behind: going on without repeated pictures\n`)
    this.retired.add(old)
    const light = { ...attempt, repeats: false }
    try {
      await this.launch(light, segmentPathFor(this.finalPath, ++this.pieceCount), undefined, (clock) => (this.doneSeconds = before + (clock - from) / 1000))
    } catch (err) {
      this.retired.delete(old)
      this.notBefore = Date.now() + LIGHTEN_AGAIN_MS
      this.log?.write(`\n! that did not work: ${(err as Error).message}\n`)
      // (and the old one broke off in the meantime: nobody else looks after that)
      if (ended(old) && !this.stopping) await this.comeBack(attempt, piece)
      return
    }
    this.attempt = light
    // (when the first picture of the new piece was is only known exactly after a moment)
    await new Promise((r) => setTimeout(r, 1500))
    const to = this.clocks.get(this.pieces[this.pieces.length - 1])?.clock || this.startedAt
    this.doneSeconds = before + (to - from) / 1000
    await this.catchUp(old, to, piece)
    await this.closeProcess(old)
  }

  /**
   * The picture broke off: Windows took the screen away (it was locked, "Do you want to allow this app…", another resolution), or the capture crashed. The recording
   * goes on in a new piece as soon as there is a picture again, however often that happens and however long it takes. Until then it is as if it was paused, and
   * Stop saves what there is. (It once tried only once. When that failed nothing was recorded any more, and Stop did nothing at all.)
   */
  private async comeBack(attempt: Attempt, piece: string): Promise<void> {
    const broke = Date.now()
    const tight = broke - this.lastBreak < TIGHT_MS
    this.lastBreak = broke
    this.waiting = true
    if (this.ticker) clearInterval(this.ticker)
    this.ticker = null
    this.proc = null
    const seconds = (broke - this.startedAt) / 1000
    const before = this.doneSeconds
    this.doneSeconds += seconds
    this.doneBytes = this.status.bytes
    this.doneDropped = this.status.droppedFrames
    this.log?.write(`\n# the picture broke off after ${seconds.toFixed(1)}s of this piece: ${this.stderrTail.trim().split(/\r?\n/).pop() ?? ''}\n`)
    this.update({ state: 'paused', resuming: true, interrupted: true, speed: null, elapsed: this.doneSeconds })
    const along = this.alongside
    await along?.pause()
    // (the timer should say how long the video is)
    const real = existsSync(piece) ? (await probeMedia(piece))?.duration : undefined
    if (real && real > 0 && real < seconds + 5) this.doneSeconds = before + real
    for (let n = 0; this.waiting; n++) {
      if (n || tight) for (let t = 0; t < (tight ? 3 : 1) * COME_BACK_MS && this.waiting; t += 100) await new Promise((r) => setTimeout(r, 100))
      if (n === 2) this.update({ warning: NO_SCREEN })
      // (a camera goes on at the very moment the picture does, so it is looked at first whether there is one)
      if (along && !(await along.works(attempt))) continue
      if (!this.waiting) break
      const launched = this.launch(attempt, segmentPathFor(this.finalPath, ++this.pieceCount), FIRST_FRAME_TIMEOUT_MS)
      const together = along?.goOn(launched)
      try {
        await launched
        await together
        this.waiting = false
        this.log?.write(`\n# there is a picture again after ${((Date.now() - broke) / 1000).toFixed(1)}s (try ${n + 1})\n`)
        if (this.status.warning === NO_SCREEN) this.update({ warning: undefined })
        return
      } catch (err) {
        await together
        if (n < 3) this.log?.write(`\n# still no picture: ${(err as Error).message}\n`)
      }
    }
    if (this.status.warning === NO_SCREEN) this.update({ warning: undefined })
  }

  /** Pauses: the capture stops and the piece recorded so far is closed. Resume starts a new piece from here. */
  pause(pressed = Date.now()): Promise<void> {
    if (this.lightening && this.transition) {
      this.starting?.kill('SIGKILL') // (not started yet: then it needn't any more)
      // (that can take a while on a busy computer; what is on the screen in the meantime is not in the video)
      return this.transition.then(() => this.pause(pressed))
    }
    if (this.transition) return this.transition
    const proc = this.proc
    if (this.status.state !== 'recording' || !proc || this.stopping) return Promise.resolve()
    this.transition = this.doPause(proc, Math.max(pressed, this.startedAt + 250)).finally(() => (this.transition = null))
    return this.transition
  }

  private async doPause(proc: ChildProcess, pressed: number): Promise<void> {
    const seconds = (pressed - this.startedAt) / 1000
    this.pausing = true
    if (this.ticker) clearInterval(this.ticker)
    this.ticker = null
    this.log?.write(`\n> paused after ${seconds.toFixed(1)}s of this piece\n`)
    await this.catchUp(proc, pressed)
    await this.closeProcess(proc)
    this.proc = null
    // The timer should match the video exactly, so use the real length of the piece (the clock above includes FFmpeg's start-up).
    const piece = this.pieces[this.pieces.length - 1]
    const whole = piece && existsSync(piece) ? (await probeMedia(piece))?.duration : undefined
    const real = whole && Math.min(whole, this.ends.get(piece)?.end ?? whole)
    this.doneSeconds += real && real > 0 && real < seconds + 5 ? real : seconds
    this.doneBytes = this.status.bytes
    this.doneDropped = this.status.droppedFrames
    this.pausing = false
    this.update({ state: 'paused', resuming: false, elapsed: this.doneSeconds, speed: null })
  }

  /** Picks the recording back up from where it was paused, with the same capture settings. */
  resume(): Promise<void> {
    if (this.transition) return this.transition
    if (this.status.state !== 'paused' || !this.attempt || this.stopping) return Promise.resolve()
    this.transition = this.doResume(this.attempt).finally(() => (this.transition = null))
    return this.transition
  }

  private async doResume(attempt: Attempt): Promise<void> {
    this.update({ resuming: true })
    this.log?.write('\n> resuming\n')
    try {
      await this.launch(attempt, segmentPathFor(this.finalPath, ++this.pieceCount))
      if (this.status.warning && this.status.warning === this.resumeWarning) this.update({ warning: undefined })
      this.resumeWarning = undefined
    } catch (err) {
      this.resumeWarning = `Couldn’t pick the recording back up (${(err as Error).message.slice(0, 160)}). Press Resume to try again, or Stop to save what you have so far.`
      this.log?.write(`\n! resume failed: ${(err as Error).message}\n`)
      this.update({ resuming: false, warning: this.resumeWarning })
    }
  }

  async stop(): Promise<void> {
    const pressed = Date.now()
    if (this.stopping) return this.stopping
    const waited = this.waiting
    if (waited) {
      this.waiting = false
      this.update({ state: 'saving', resuming: false, interrupted: false })
      this.starting?.kill('SIGKILL')
    }
    if (this.lightening) {
      this.update({ state: 'saving' })
      this.starting?.kill('SIGKILL')
    }
    if (this.transition) await this.transition
    if (this.stopping) return this.stopping
    if (!this.proc && this.status.state !== 'paused' && !waited) return
    this.stopping = this.finish(undefined, pressed)
    return this.stopping
  }

  /**
   * Lets FFmpeg work on until it has done everything from before Stop (or Pause) was pressed, and notes where the piece is to end. What is still
   * waiting when it is told to quit is lost, and on a busy computer that can be a lot.
   */
  private async catchUp(proc: ChildProcess, pressed: number, piece = this.pieces[this.pieces.length - 1]): Promise<void> {
    const clock = this.clocks.get(piece)
    const from = clock?.clock
    if (!clock || !from) return
    const end = (pressed - from) / 1000
    if (end <= 0.2) return
    this.expected += end
    const t0 = Date.now()
    while (clock.last < end && !ended(proc) && Date.now() - Math.max(t0, clock.saidAt) < STUCK_MS) await new Promise((r) => setTimeout(r, 50))
    const got = clock.last >= end
    if (got) this.ends.set(piece, cutAt(end, this.attempt?.fps ?? 60))
    this.log?.write(`\n> pressed at ${end.toFixed(2)}s of this piece; FFmpeg was ${got ? 'there' : `at ${clock.last.toFixed(2)}s`} ${((Date.now() - t0) / 1000).toFixed(1)}s later\n`)
  }

  /** Asks FFmpeg to finish the file cleanly ('q'), and makes sure it really has exited. */
  private async closeProcess(proc: ChildProcess): Promise<void> {
    if (ended(proc)) return
    await new Promise<void>((resolve) => {
      let retry: NodeJS.Timeout | null = null
      const killer = setTimeout(() => {
        this.log?.write('\n! FFmpeg did not stop in time — terminating it\n')
        proc.kill()
      }, STOP_TIMEOUT_MS)
      proc.once('exit', () => {
        clearTimeout(killer)
        if (retry) clearTimeout(retry)
        resolve()
      })
      // 'q' asks FFmpeg to flush and close the file cleanly. Keep stdin open: on Windows FFmpeg polls
      // it with PeekNamedPipe, which treats an already-closed pipe as "no input".
      const quit = (): void => {
        if (proc.stdin?.writable) proc.stdin.write('q')
      }
      quit()
      retry = setTimeout(quit, STOP_RETRY_MS)
    })
  }

  /** One piece → a normal faststart MP4 (falling back to the raw fragmented file if that can't be proven to play). */
  private async finishOne(piece: string): Promise<Verdict> {
    let verdict: Verdict = { ok: false, reason: 'FFmpeg did not create a recording.' }
    const remux = await runFfmpeg(buildRemuxArgs(piece, this.finalPath, this.ends.get(piece)?.end), patience(sizeOf([piece])))
    if (remux.ok) verdict = await verifyRecording(this.finalPath)
    await this.reading
    if (verdict.ok) return verdict
    const raw = await verifyRecording(piece)
    if (raw.ok) {
      // The fragmented file is still a valid MP4, just less seek-friendly: keep it rather than lose the take.
      rmSync(this.finalPath, { force: true })
      moveFile(piece, this.finalPath)
      return raw
    }
    this.log?.write(`\n! verification failed: ${verdict.reason ?? ''} / raw: ${raw.reason ?? ''}\n`)
    rmSync(this.finalPath, { force: true })
    setAside([piece]) // never thrown away: whatever was captured may still be saved by hand
    return verdict
  }

  /** Several pieces (the recording was paused) → one MP4 with the pieces back to back and nothing re-encoded. */
  private async finishMany(pieces: string[]): Promise<{ verdict: Verdict; note?: string; only?: string }> {
    const list = joinListFor(this.finalPath)
    const ends = pieces.map((p) => this.ends.get(p))
    writeFileSync(list, concatList(pieces, ends))
    const joined = await runFfmpeg(buildConcatArgs(list, this.finalPath), patience(sizeOf(pieces)))
    let verdict: Verdict = joined.ok ? await verifyRecording(this.finalPath) : { ok: false, reason: `Joining the pieces failed: ${joined.stderr.trim().split(/\r?\n/).pop() ?? ''}` }
    if (verdict.ok) return { verdict }
    this.log?.write(`\n! the straight join did not play (${verdict.reason ?? ''}) — encoding the pieces together instead\n`)

    const first = await verifyRecording(pieces[0])
    const again = await runFfmpeg(
      buildJoinReencodeArgs(pieces, this.finalPath, first.meta?.hasAudio ?? false, this.attempt?.quality ?? 'veryhigh', ends.map((c) => c?.end)),
      Math.max(60 * 60 * 1000, this.expected * 10 * 1000)
    )
    verdict = again.ok ? await verifyRecording(this.finalPath) : { ok: false, reason: 'Could not join the pieces.' }
    if (verdict.ok) return { verdict }

    // Never lose a take: keep the longest piece that plays and say that only part of it was saved.
    this.log?.write(`\n! could not join the pieces (${verdict.reason ?? ''}) — keeping the longest one that plays\n`)
    rmSync(this.finalPath, { force: true })
    const ranked = [...pieces].sort((a, b) => statSync(b).size - statSync(a).size)
    for (const piece of ranked) {
      const one = await this.finishOne(piece)
      if (one.ok) {
        await this.reading
        setAside(pieces.filter((p) => p !== piece))
        return { verdict: one, only: piece, note: 'The recording could only be saved in part: the pieces from before and after the pause could not be joined, so only one of them was kept.' }
      }
    }
    await this.reading
    setAside(pieces)
    gone(list)
    return { verdict }
  }

  /** Whatever goes wrong while the recording is put together (a full disk…), the app must not hang, and what was recorded must stay. */
  private async finish(error?: string, pressed?: number): Promise<void> {
    try {
      await this.finishUp(error, pressed)
    } catch (err) {
      const reason = (err as Error).message
      this.log?.write(`\n! could not be finished: ${reason}\n`)
      this.log?.end()
      this.log = null
      this.proc = null
      this.pieces = []
      this.stopping = null
      this.update({ state: 'idle', resuming: false, interrupted: false })
      this.emit('recorded', this.finalPath, { ok: false, reason, unfinished: true, stderr: this.stderrTail, log: this.logPath, stretches: [] } satisfies RecordedInfo)
    }
  }

  private async finishUp(error?: string, pressed?: number): Promise<void> {
    const proc = this.proc
    if (this.ticker) clearInterval(this.ticker)
    this.ticker = null
    this.update({ state: 'saving', resuming: false, interrupted: false })

    if (proc && pressed) await this.catchUp(proc, pressed)
    if (proc) await this.closeProcess(proc)
    this.proc = null

    // Join the pieces, then prove the result plays. If it doesn't, fall back to what was captured.
    const pieces = this.pieces.filter((p) => existsSync(p) && statSync(p).size > 0)
    for (const p of this.pieces) if (!pieces.includes(p)) gone(p)
    let verdict: Verdict = { ok: false, reason: 'FFmpeg did not create a recording.' }
    let note: string | undefined
    // when each piece was captured, if somebody wants to know (the clicks)
    // (while the pieces are made into a normal video, which doesn't need to know)
    const looking = Promise.all(pieces.map(async (p) => {
      const clock = this.clocks.get(p)?.clock
      if (!clock) return null
      const [first, meta] = await Promise.all([firstPicture(p), probeMedia(p)])
      return { p, clock: clock - first * 1000, length: Math.min(meta?.duration ?? 0, this.ends.get(p)?.end ?? Infinity) }
    }))
    this.reading = looking
    let only: string | undefined
    if (pieces.length === 1) verdict = await this.finishOne(pieces[0])
    else if (pieces.length > 1) ({ verdict, note, only } = await this.finishMany(pieces))
    if (verdict.ok) {
      await this.reading
      dropPieces(this.finalPath)
    }
    // It must never happen that a part is missing and nobody says so.
    const missing = this.expected - (verdict.meta?.duration ?? this.expected)
    if (verdict.ok && missing > 2) {
      this.log?.write(`\n! the video is ${missing.toFixed(1)}s shorter than the time that was recorded\n`)
      note ??= `This video is ${Math.round(missing)} seconds shorter than what you recorded: the computer could not keep up. Closing other programs while you record helps.`
    }
    const looked = (await looking).filter((x) => x !== null)
    const stretches: Stretch[] = []
    // (one piece without a clock: then it isn't known where the others start either)
    if (looked.length === pieces.length && looked.every((x) => x.length > 0)) {
      let offset = 0
      for (const { p, clock, length } of looked) {
        if (only && p !== only) continue
        stretches.push({ clock, offset, length })
        offset += this.ends.get(p)?.next ?? length
      }
    }
    for (const c of this.clocks.values()) if (c.clock) this.log?.write(`\n> first picture at ${new Date(c.clock).toISOString()} (lines came ${c.delays()} ms later)\n`)
    this.pieces = []
    this.log?.write(`\n> verdict: ${JSON.stringify(verdict)}\n`)
    await this.alongside?.finish(this.finalPath, verdict.ok).catch((e: Error) => this.log?.write(`\n! what was recorded along with it could not be finished: ${e.message}\n`))
    this.log?.end()
    this.log = null
    this.stopping = null
    this.update({ state: 'idle', error, resuming: false })
    const info: RecordedInfo = { ...verdict, stderr: this.stderrTail, log: this.logPath, note, stretches }
    this.emit('recorded', this.finalPath, info)
  }
}
