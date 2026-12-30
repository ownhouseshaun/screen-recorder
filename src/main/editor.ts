import { spawn, type ChildProcess } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { copyFile } from 'node:fs/promises'
import { fileTrouble, gone, patience, retryBusy, unfinishedFor, writeSafely } from './files.ts'
import { basename, dirname, extname, join, sep } from 'node:path'
import { app, BrowserWindow, dialog, ipcMain, screen } from 'electron'
import { buildCopyArgs, buildProxyArgs, TRACK_NAMES } from './args.ts'
import { chooseEncoder, ffmpegPath, needsBasicTuning, runFfmpeg, runFfmpegBinary, letGo } from './ffmpeg.ts'
import { mediaUrl, addedMediaUrl } from './media-protocol.ts'
import { showInFolder } from './store-files.ts'
import { FROM_ELSEWHERE, isMediaFile, ProgressParser, parseMediaInfo } from './parse.ts'
import { cameraFileFor, cameraInfoFor, cameraMaskFor, clicksFileFor, formerMaskFor, isKept, keysFileFor, mediaDirFor, projectFileFor, proxyPathFor, readKept, removePending, removeWhenFree, resolvePending, sanitizeFileName, thumbFileFor, trackFileFor, uniquePath, writeKept } from './pending.ts'
import { buildProjectArgs, shortCommand, cropPixels, type ExportMedia, type ExportPicture } from './project-export.ts'
import { findChanges, findEdge, takePicture } from './look.ts'
import { silenced } from '../shared/words.ts'
import { cleanFileIn, cleanFileThere, loudnessOf, SoundCleaner } from './clean-sound.ts'
import { Transcriber } from './transcribe.ts'
import { checkStructure, probeMedia } from './verify.ts'
import { AS_IT_IS, cleanBackground, OWN_PICTURE, type CameraBackground } from '../shared/cutout.ts'
import { keepPictureWith, ownPicturePath } from './backgrounds.ts'
import { ownWindow, tell } from './own-windows.ts'
import { awakeFor } from './awake.ts'
import { composeArgs } from './compose.ts'
import { MaskMaker } from './cutout.ts'
import { cleanId, formerCleanId, isPlain, totalDuration, type CleanSound, type Click, type Project } from '../shared/project.ts'
import { cleanClicks } from '../shared/auto-zoom.ts'
import { MOST_STEPS } from '../shared/guide.ts'
import type { ShowMe } from '../shared/howto.ts'
import { guideDocx, guideHtml } from './guide-doc.ts'
import { cleanPath, type Glide } from '../shared/upright.ts'
import { cleanKeys, type KeyPress } from '../shared/key-labels.ts'
import type { AiMade, AiPictureAsk, AssetSave, GuideSave, EditorLoad, LookSpec } from '../shared/api.ts'
import type { EditorSource } from '../shared/types.ts'
import type { Segment } from '../shared/transcript.ts'
import { videoFormat } from '../shared/formats.ts'
import type { Brand, BrandFont, DrawnPicture, EncoderInfo, MediaInfo, PreviewRequest, RecordingMeta, Rect, SaveRequest, Settings, VideoFormat } from '../shared/types.ts'

const VIDEO_EXT = ['mp4', 'm4v', 'mov', 'mkv', 'webm', 'avi', 'wmv', 'mpg', 'mpeg']
const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif']
const AUDIO_EXT = ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'flac', 'wma']
const FONT_EXT = ['ttf', 'otf', 'woff', 'woff2']
const extOf = (f: string): string => extname(f).slice(1).toLowerCase()

interface Added {
  info: MediaInfo
  path: string
}

interface Deps {
  preload: string
  icon: string
  load: (win: BrowserWindow) => void
  settings: () => Settings
  encoders: () => Promise<EncoderInfo[]>
  formats: () => Promise<VideoFormat[]>
  /** A video was saved (the editor stays open so the person can carry on editing). */
  onSaved: (path: string) => void
  /** The person is done with this recording (Finish, or closed the window after saving). */
  onFinished: () => void
  onDiscarded: () => void
  onClosed: () => void
  saveBrand: (brand: Brand) => Brand
  /** Has a new picture made by the AI helper. */
  makePicture: (req: AiPictureAsk) => Promise<{ ok: true; made: AiMade } | { ok: false; error: string; kind: string }>
  /** A recording was kept as a project (or one was changed or deleted), so the list on the home panel is out of date. */
  onProjectsChanged: () => void
}

const NO_BACKGROUND = 'The background behind you could not be made. Try it again, or choose “As it is” for the camera.'

export class EditorController {
  private win: BrowserWindow | null = null
  private file: string | null = null
  private exportProc: ChildProcess | null = null
  private flushed: () => void = () => undefined
  private cancelled = false
  /** Files the person added to this video, by id (the recording itself is 'recording'). */
  private readonly added = new Map<string, Added>()
  private counter = 0
  /** The recording holds more than one sound track (a mix and the two it was made from). */
  private multiTrack = false
  /** Something has been saved from this recording; the recording itself stays until the person finishes. */
  private savedOnce = false
  private readonly cleaner = new SoundCleaner()
  /** The recording a video is being made of right now. The editor can go on to a new recording in the meantime. */
  private saving: string | null = null
  private readonly savedPaths = new Set<string>()
  /** Background FFmpeg jobs that read the recording to draw the timeline; they must not still be running when it is moved or deleted. */
  private readonly previewJobs = new Set<ChildProcess>()
  private readonly strips = new Map<string, string>()
  private readonly waves = new Map<string, number[]>()
  private readonly transcriber = new Transcriber()
  /** What is behind the person now, as the window says. */
  private background: CameraBackground = AS_IT_IS
  private readonly masks = new MaskMaker()
  private masking: { of: string; done: Promise<boolean>; settle: (ok: boolean) => void } | null = null

  /** Runs FFmpeg and returns what it printed, in a way that can be stopped (see `stopPreviewJobs`). */
  private preview(args: string[], timeoutMs: number): Promise<{ ok: boolean; stdout: Buffer }> {
    return new Promise((resolve) => {
      const proc = spawn(ffmpegPath(), args, { windowsHide: true })
      this.previewJobs.add(proc)
      const out: Buffer[] = []
      let size = 0
      const timer = setTimeout(() => proc.kill(), timeoutMs)
      proc.stdout.on('data', (c: Buffer) => {
        size += c.length
        if (size <= 256 * 1024 * 1024) out.push(c)
      })
      proc.stderr.resume()
      const done = (ok: boolean): void => {
        clearTimeout(timer)
        this.previewJobs.delete(proc)
        resolve({ ok, stdout: Buffer.concat(out) })
      }
      proc.once('error', () => done(false))
      proc.once('close', (code) => done(code === 0))
    })
  }

  /** Stops the jobs that draw the timeline and waits until they have let go of the files. */
  private async stopPreviewJobs(): Promise<void> {
    await Promise.all([...this.previewJobs].map(letGo))
  }

  /** Before a recording is deleted: stops everything that reads it, and waits for that. (Windows doesn't delete a file that a program still has open.) */
  private async letGoOfFiles(): Promise<void> {
    this.masking?.settle(false)
    this.masking = null
    await Promise.all([this.stopPreviewJobs(), this.masks.stop()])
  }

  /** Where the media:// protocol finds an added file. */
  addedPath(id: string): string | null {
    const a = this.added.get(id)
    return a && existsSync(a.path) ? a.path : null
  }

  constructor(private readonly deps: Deps) {
    ipcMain.handle('editor:pick-media', (e, kind: 'clip' | 'music' | 'any') => (this.owns(e.sender) ? this.pickMedia(kind) : []))
    ipcMain.handle('editor:add-media', (e, paths: string[], kind: 'clip' | 'music' | 'any') => (this.owns(e.sender) ? this.addMedia(paths, kind) : []))
    ipcMain.handle('editor:save-asset', (e, spec: AssetSave) => (this.owns(e.sender) ? this.saveAsset(spec) : { error: 'Not available.' }))
    ipcMain.handle('editor:transcribe-status', (e) => (this.owns(e.sender) ? this.transcriber.status() : null))
    ipcMain.handle('editor:transcribe', (e, spec: { media: string; language: string }) => (this.owns(e.sender) ? awakeFor('transcript', () => this.transcribe(spec)) : { ok: false, error: 'Not available.' }))
    ipcMain.handle('editor:transcribe-cancel', (e) => {
      if (this.owns(e.sender)) this.transcriber.cancel()
    })
    ipcMain.handle('editor:save-text', (e, spec: { name: string; ext: 'txt' | 'srt' | 'vtt'; content: string }) => (this.owns(e.sender) ? this.saveText(spec) : {}))
    ipcMain.handle('editor:flushed', (e) => this.owns(e.sender) && this.flushed())
    ipcMain.handle('editor:save-project', (e, req: { project: Project; fileName: string; of?: string }) => (this.owns(e.sender) ? this.saveProject(req) : false))
    // looking at the video for the AI helper: everything here stays on this computer; only pressing Ask sends pictures
    ipcMain.handle('editor:look-changes', async (e, spec: { media: string; crop: Rect | null }) => {
      const src = this.owns(e.sender) && typeof spec?.media === 'string' ? await this.seenPathOf(spec.media) : null
      if (!src || !existsSync(src)) return null
      this.looking ??= new AbortController()
      const { signal } = this.looking
      const meta = await probeMedia(src)
      if (!meta || signal.aborted) return null
      return findChanges(ffmpegPath(), src, spec.media === 'recording' ? cropPixels(spec.crop, meta.width, meta.height) : null, meta.duration, signal)
    })
    ipcMain.handle('editor:look-edge', async (e, spec: { media: string; crop: Rect | null; from: number; to: number }) => {
      const src = this.owns(e.sender) && typeof spec?.media === 'string' ? await this.seenPathOf(spec.media) : null
      if (!src || !existsSync(src) || !Number.isFinite(spec.from) || !Number.isFinite(spec.to)) return null
      this.looking ??= new AbortController()
      const { signal } = this.looking
      const meta = spec.media === 'recording' && spec.crop ? await probeMedia(src) : null
      return findEdge(ffmpegPath(), src, meta ? cropPixels(spec.crop, meta.width, meta.height) : null, spec.from, spec.to, signal)
    })
    ipcMain.handle('editor:look-picture', async (e, spec: LookSpec) => {
      const src = this.owns(e.sender) && typeof spec?.media === 'string' ? await this.seenPathOf(spec.media) : null
      const side = (n: number): boolean => Number.isInteger(n) && n > 0 && n <= 4000
      if (!src || !existsSync(src) || !Number.isFinite(spec.time) || !side(spec.width) || !side(spec.height) || !Array.isArray(spec.hide)) return null
      this.looking ??= new AbortController()
      const { signal } = this.looking
      const meta = spec.media === 'recording' && spec.crop ? await probeMedia(src) : null
      return takePicture(ffmpegPath(), { ...spec, path: src, crop: meta ? cropPixels(spec.crop, meta.width, meta.height) : null }, signal)
    })
    ipcMain.handle('editor:look-stop', (e) => {
      if (!this.owns(e.sender)) return
      this.looking?.abort()
      this.looking = null
    })
    ipcMain.handle('editor:save-guide', (e, req: GuideSave) => (this.owns(e.sender) ? this.saveGuide(req) : {}))
    ipcMain.handle('editor:grab-frame', (e, spec: { media: string; time: number; crop: Rect | null }) => (this.owns(e.sender) ? this.grabFrame(spec) : { error: 'Not available.' }))
    ipcMain.handle('editor:make-picture', (e, req: AiPictureAsk) => (this.owns(e.sender) ? this.newPicture(req) : { error: 'Not available.' }))
    // the camera with another background: the person is found in every picture of it (see cutout.ts)
    ipcMain.handle('editor:background', (e, look: unknown) => {
      if (!this.owns(e.sender) || !this.file) return
      this.background = cleanBackground(look)
      if (this.background.kind === 'none') return
      if (OWN_PICTURE.test(this.background.picture)) keepPictureWith(this.background.picture, mediaDirFor(this.file))
      void this.ensureMasks(false)
    })
    ipcMain.handle('editor:waveform', (e, id: string, buckets: number) => (this.owns(e.sender) ? this.waveform(id, buckets) : []))
    ipcMain.handle('editor:strip', (e, id: string, count: number) => (this.owns(e.sender) ? this.strip(id, count) : ''))
    ipcMain.handle('editor:save-brand', (e, brand: Brand) => (this.owns(e.sender) ? this.deps.saveBrand(brand) : brand))
    ipcMain.handle('editor:pick-font', (e) => (this.owns(e.sender) ? this.pickFont() : null))
    ipcMain.handle('editor:font-data', (e, file: string) => (this.owns(e.sender) ? this.fontData(file) : new Uint8Array()))
    ipcMain.handle('editor:load', (e) => (this.owns(e.sender) ? this.source() : { error: 'Not available.' }))
    ipcMain.handle('editor:silent-words', (e, req: { media: string; how: CleanSound; words: Array<[number, number]> }) => (this.owns(e.sender) ? this.silentWords(req) : []))
    ipcMain.handle('editor:clean-sound', (e, req: { media: string; how: CleanSound; auto?: boolean; words?: Array<[number, number]> }) => (this.owns(e.sender) ? awakeFor('noise', () => this.cleanSound(req)) : { ok: false, error: 'Not available.' }))
    ipcMain.handle('editor:clean-cancel', (e) => {
      if (this.owns(e.sender)) this.cleaner.cancel()
    })
    ipcMain.handle('editor:reveal', (e) => {
      if (this.owns(e.sender) && this.file && existsSync(this.file)) showInFolder(this.file)
    })
    ipcMain.handle('editor:proxy', (e) => (this.owns(e.sender) ? this.makeProxy() : ''))
    ipcMain.handle('editor:save', (e, req: SaveRequest) => (this.owns(e.sender) ? this.save(req) : { ok: false }))
    ipcMain.handle('editor:cancel', (e) => {
      if (!this.owns(e.sender)) return
      this.cancelled = true
      this.exportProc?.kill()
      // (waiting for the masks: they stop too, and are made another time)
      if (this.masking) {
        void this.masks.stop()
        this.masking.settle(false)
        this.masking = null
      }
    })
    ipcMain.handle('editor:discard', (e) => (this.owns(e.sender) ? this.discard() : false))
    ipcMain.handle('editor:preview-final', (e, req: PreviewRequest) => (this.owns(e.sender) ? this.previewFinal(req) : { ok: false }))
    ipcMain.handle('editor:finish', (e) => (this.owns(e.sender) ? this.finish() : false))
    ipcMain.handle('editor:reveal-path', (e, path: string) => {
      if (this.owns(e.sender) && this.savedPaths.has(path) && existsSync(path)) showInFolder(path)
    })
  }

  /** A video may only be shared by this window, and only when it was saved from here. */
  maySend(page: Electron.WebContents, path: string): boolean {
    return this.owns(page) && this.savedPaths.has(path) && existsSync(path)
  }

  /** Where the files of the project in this window are, if it is the editor. */
  folderOf(page: Electron.WebContents): string | null {
    return this.owns(page) && this.file ? mediaDirFor(this.file) : null
  }

  private owns(sender: Electron.WebContents): boolean {
    return !!this.win && !this.win.isDestroyed() && sender === this.win.webContents
  }

  get currentFile(): string | null {
    return this.file
  }

  /** Points something out in the editor. False when it isn't open. */
  showMe(to: ShowMe): boolean {
    const win = this.win
    if (!win || win.isDestroyed()) return false
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
    tell(win, 'show-me', to)
    return true
  }

  isOpen(): boolean {
    return !!this.win && !this.win.isDestroyed()
  }

  /** Why the editor can't be closed right now, or null. */
  working(): string | null {
    if (this.exportProc || this.saving) return 'A video is being saved. Restart when it is done.'
    if (this.transcriber.running) return 'A transcript is being made. Restart when it is done.'
    if (this.cleaner.busy) return 'The noise is being taken out of a sound. Restart when that is done.'
    return null
  }

  /** Before a restart: writes down the latest changes. Returns the recording to open again afterwards (none once it has been saved as a video). */
  async putAway(): Promise<string | null> {
    if (!this.isOpen() || !this.file) return null
    const done = new Promise<void>((resolve) => (this.flushed = resolve))
    tell(this.win, 'editor:flush')
    await Promise.race([done, new Promise((resolve) => setTimeout(resolve, 4000))])
    return this.savedOnce && !isKept(this.file) ? null : this.file
  }

  open(file: string): void {
    this.dropCutout()
    this.file = file
    this.savedOnce = false
    this.savedPaths.clear()
    this.added.clear()
    this.strips.clear()
    this.waves.clear()
    if (this.win && !this.win.isDestroyed()) {
      this.deps.load(this.win)
      this.win.show()
      this.win.focus()
      return
    }
    const area = screen.getPrimaryDisplay().workArea
    this.win = new BrowserWindow({
      width: Math.min(1440, area.width - 24),
      height: Math.min(920, area.height - 24),
      minWidth: Math.min(1100, area.width - 24),
      minHeight: Math.min(720, area.height - 24),
      show: false,
      title: 'Review recording',
      backgroundColor: '#101216',
      autoHideMenuBar: true,
      icon: this.deps.icon,
      webPreferences: { preload: this.deps.preload }
    })
    ownWindow(this.win)
    this.win.once('ready-to-show', () => {
      const w = this.win
      if (w) {
        // If the window was previously dragged above the top of the work area, bring it back down.
        const b = w.getBounds()
        const wa = screen.getDisplayMatching(b).workArea
        if (b.y < wa.y) w.setPosition(b.x, wa.y)
        w.show()
        w.focus()
      }
    })
    this.win.on('close', (e) => {
      if (this.exportProc || this.saving) e.preventDefault()
    })
    // If any part of the window ends up below the usable screen (under the taskbar), the page is told how much, so the
    // save row and the timeline stay on screen whatever the monitor, its scaling or where the window was dragged.
    let below = -1
    const watch = (): void => {
      const w = this.win
      if (!w || w.isDestroyed() || w.isFullScreen() || w.isMinimized()) return
      const cb = w.getContentBounds()
      const wa = screen.getDisplayMatching(w.getBounds()).workArea
      const zoom = w.webContents.getZoomFactor() || 1
      const px = Math.max(0, Math.round((cb.y + cb.height - (wa.y + wa.height)) / zoom))
      if (px !== below) {
        below = px
        tell(w, 'editor:below-screen', px)
      }
    }
    const watchTimer = setInterval(watch, 700)
    for (const ev of ['resize', 'move', 'maximize', 'unmaximize', 'restore', 'show'] as const) this.win.on(ev as 'resize', watch)
    this.win.webContents.on('did-finish-load', () => {
      below = -1
      watch()
    })
    this.win.on('closed', () => {
      clearInterval(watchTimer)
      this.transcriber.cancel()
      this.cleaner.cancel()
    })
    this.win.on('closed', () => {
      this.win = null
      for (const p of this.previewJobs) p.kill()
      this.dropCutout()
      // Closing the window after saving counts as finishing: the recording has been turned into a video, so it goes
      // (unless the person keeps recordings as projects, which can be opened and changed again later).
      if (this.savedOnce && this.file) {
        const f = this.file
        this.file = null
        this.savedOnce = false
        const kept = this.deps.settings().keepProjects && this.keep(f)
        if (!kept) {
          try {
            removePending(f)
          } catch {
            // a file that is still in use is cleaned up the next time the app starts
          }
        }
        this.deps.onFinished()
        if (kept) void this.makeThumb(f)
        return
      }
      // a kept project that was opened and closed again is not "the recording being reviewed": it can be opened or deleted from the list
      if (this.file && isKept(this.file)) this.file = null
      this.deps.onClosed()
    })
    this.deps.load(this.win)
  }

  /** Lets go of everything that was made for the camera of a recording. */
  private dropCutout(): void {
    void this.masks.stop()
    this.masking?.settle(false)
    this.masking = null
    this.background = AS_IT_IS
    rmSync(this.cutoutDir(), { recursive: true, force: true })
  }

  close(): void {
    this.file = null
    this.dropCutout()
    rmSync(this.previewDir(), { recursive: true, force: true })
    for (const p of this.previewJobs) p.kill()
    if (this.win && !this.win.isDestroyed()) this.win.destroy()
  }

  private async source(): Promise<EditorLoad> {
    const file = this.file
    if (!file || !existsSync(file)) return { error: 'This recording has already been saved or deleted.' }
    const [meta, tracks, formats] = await Promise.all([probeMedia(file), this.loadTracks(file), this.deps.formats()])
    if (!meta) {
      // (nobody may be told to throw away a good recording because the computer was too busy to look at it)
      if ((await checkStructure(file)).unsure) return { error: 'This recording can’t be opened right now, because your computer is very busy. It is still there: close this window, and open it again in a moment.' }
      return { error: "This recording can't be opened -- it has no video in it (the recording probably failed). You can discard it." }
    }
    const name = basename(file)
    const camera = this.loadCamera(file)
    const trackFiles = ['recording-pc', 'recording-mic'].map((id) => this.added.get(id)?.info).filter((x): x is MediaInfo => !!x)
    const wanted = this.deps.settings().videoFormat
    const saved = this.restore(file)
    const clicks = this.loadClicks(file)
    return {
      source: {
        name,
        url: mediaUrl(name),
        meta,
        sizeBytes: statSync(file).size,
        defaultName: name.replace(/\.mp4$/i, ''),
        outputDir: this.deps.settings().outputDir,
        formats,
        format: formats.includes(wanted) ? wanted : 'mp4',
        brand: this.deps.settings().brand,
        offerBackground: this.deps.settings().offerBackground,
        camera,
        tracks,
        trackFiles,
        clicks: { at: clicks.filter((k) => !k.zoom), spots: clicks.filter((k) => k.zoom), ring: this.deps.settings().clickRings },
        keys: this.loadKeys(file),
        ...(saved ? { saved } : {})
      }
    }
  }

  /**
   * Finds out which sounds the recording holds. Recorded with both the computer's sound and the microphone, it has a mix
   * and a track for each; those two are taken out as files of their own so the editor can use them separately.
   */
  private async loadTracks(file: string): Promise<{ pc: boolean; mic: boolean }> {
    this.multiTrack = false
    const { stderr } = await runFfmpeg(['-hide_banner', '-i', file])
    const names: string[] = []
    const lines = stderr.split(/\r?\n/)
    lines.forEach((line, i) => {
      if (!/Stream #\d+:\d+.*: Audio:/.test(line)) return
      let name = ''
      for (let j = i + 1; j < lines.length && !/Stream #/.test(lines[j]); j++) {
        const m = /handler_name\s*:\s*(.+)$/.exec(lines[j])
        if (m) name = m[1].trim()
      }
      names.push(name)
    })
    const has = (n: string): boolean => names.includes(n)
    this.multiTrack = names.length > 1
    if (names.length >= 3 && has(TRACK_NAMES.pc) && has(TRACK_NAMES.mic)) {
      // extract both (a plain copy, quick); the editor plays and mixes them like any added sound
      const kinds = (['pc', 'mic'] as const).map((kind) => ({ kind, out: trackFileFor(file, kind), stream: names.indexOf(TRACK_NAMES[kind]) }))
      const todo = kinds.filter((k) => !existsSync(k.out))
      if (todo.length) {
        const r = await runFfmpeg(['-hide_banner', '-loglevel', 'error', '-y', '-i', file, ...todo.flatMap((k) => ['-map', `0:a:${k.stream}`, '-vn', '-c:a', 'copy', unfinishedFor(k.out)])], patience(statSync(file).size))
        if (!r.ok) {
          for (const k of todo) gone(unfinishedFor(k.out))
          return { pc: false, mic: false }
        }
        for (const k of todo) retryBusy(() => renameSync(unfinishedFor(k.out), k.out), 12, 100)
      }
      const lengths = await Promise.all(kinds.map((k) => this.durationOf(k.out)))
      kinds.forEach(({ kind, out }, i) => {
        const id = kind === 'pc' ? 'recording-pc' : 'recording-mic'
        const info: MediaInfo = { id, name: kind === 'pc' ? 'Computer sound' : 'Microphone', kind: 'audio', duration: lengths[i], width: 0, height: 0, hasAudio: true, url: addedMediaUrl(id) }
        this.added.set(id, { info, path: out })
      })
      return { pc: true, mic: true }
    }
    if (names.length === 1) return { pc: has(TRACK_NAMES.pc), mic: has(TRACK_NAMES.mic) }
    return { pc: false, mic: false }
  }

  private async durationOf(path: string): Promise<number> {
    const { stderr } = await runFfmpeg(['-hide_banner', '-i', path])
    const d = /Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/.exec(stderr)
    return d ? Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]) : 0
  }

  private loadClicks(file: string): Click[] {
    try {
      return cleanClicks(JSON.parse(readFileSync(clicksFileFor(file), 'utf8')))
    } catch {
      return []
    }
  }

  private loadKeys(file: string): KeyPress[] {
    try {
      return cleanKeys(JSON.parse(readFileSync(keysFileFor(file), 'utf8')))
    } catch {
      return []
    }
  }

  /** The face camera recorded with this recording, made available to the editor like any added file. */
  private loadCamera(file: string): EditorSource['camera'] {
    const video = cameraFileFor(file)
    const note = cameraInfoFor(file)
    if (!existsSync(video) || !existsSync(note)) return null
    try {
      const j = JSON.parse(readFileSync(note, 'utf8')) as { offset: number; width: number; height: number; duration: number; hasAudio?: boolean; background?: unknown }
      if (!(j.duration > 0) || !Number.isFinite(j.offset)) return null
      const info: MediaInfo = { id: 'camera', name: 'Face camera', kind: 'video', duration: j.duration, width: j.width, height: j.height, hasAudio: !!j.hasAudio, url: addedMediaUrl('camera') }
      this.added.set('camera', { info, path: video })
      return { info, offset: j.offset, background: cleanBackground(j.background) }
    } catch {
      return null
    }
  }

  private async makeProxy(): Promise<string> {
    const file = this.file
    if (!file) return ''
    const proxy = proxyPathFor(file)
    if (!existsSync(proxy)) {
      const part = unfinishedFor(proxy)
      const res = await runFfmpeg(buildProxyArgs(file, part), 6 * 60 * 60 * 1000)
      if (!res.ok) {
        gone(part)
        return ''
      }
      retryBusy(() => renameSync(part, proxy), 12, 100)
    }
    return mediaUrl(basename(proxy))
  }

  private async save(req: SaveRequest): Promise<{ ok: boolean; path?: string; error?: string }> {
    const file = this.file
    const win = this.win
    if (!file || !win) return { ok: false }
    if (this.saving && this.saving !== file) return { ok: false, error: 'The video you made before this one is still being saved. Try again when that is done.' }
    if (this.exportProc || this.saving) return { ok: false }
    this.saving = file
    this.cancelled = false
    try {
      return await awakeFor('save', () => this.saveVideo(req, file, win))
    } catch (err) {
      return { ok: false, error: fileTrouble((err as Error).message, join(this.deps.settings().outputDir, 'x')) }
    } finally {
      this.saving = null
    }
  }

  private async saveVideo(req: SaveRequest, file: string, win: BrowserWindow): Promise<{ ok: boolean; path?: string; error?: string }> {
    await this.stopPreviewJobs()
    const meta = await probeMedia(file)
    if (!meta) return { ok: false, error: 'Could not read the recording.' }

    const format: VideoFormat = (await this.deps.formats()).includes(req.format) ? req.format : 'mp4'
    const info = videoFormat(format)
    const outputDir = this.deps.settings().outputDir
    const fileName = sanitizeFileName(req.fileName, basename(file, '.mp4'), info.ext)
    let target: string
    if (req.saveAs) {
      const res = await dialog.showSaveDialog(win, {
        title: 'Save recording',
        defaultPath: join(outputDir, fileName),
        filters: [{ name: `${info.ext.toUpperCase()} video`, extensions: [info.ext] }]
      })
      if (res.canceled || !res.filePath) return { ok: false }
      target = new RegExp(`\\.${info.ext}$`, 'i').test(res.filePath) ? res.filePath : `${res.filePath}.${info.ext}`
      mkdirSync(dirname(target), { recursive: true })
    } else {
      mkdirSync(outputDir, { recursive: true })
      target = uniquePath(outputDir, fileName)
    }

    const project = req.project
    if (!project || !Array.isArray(project.clips) || !project.clips.length) return { ok: false, error: 'There is nothing to save.' }
    const convert = meta.yuv444 && req.compatible
    const container = format === 'mkv' ? 'mkv' : format === 'mov' ? 'mov' : 'mp4'
    const keepsFile = format === 'mp4' || format === 'mkv' || format === 'mov'
    let scratch: string | null = null
    // Made next to it under another name: a video that is there already (the person said that it may be replaced) stays until the new one is complete.
    const part = unfinishedFor(target)
    try {
      const upright = cleanPath(req.upright)
      if (!upright && keepsFile && isPlain(project, meta.duration) && !convert) {
        // Untouched recording: no re-encode, zero quality loss -- moved as-is (MP4) or re-wrapped (MKV/MOV).
        // A recording with separate sound tracks is re-wrapped (no re-encode) so the saved file has just the mix, one track.
        // (not all at once: a big one takes a while, and the app has to go on, with a recording perhaps)
        if (format === 'mp4' && !this.multiTrack) await copyFile(file, part)
        else await this.run(buildCopyArgs(file, part, container), meta.duration)
      } else {
        scratch = mkdtempSync(join(app.getPath('userData'), 'export-'))
        const built = await this.buildExport(project, req.pictures ?? [], scratch, file, meta, part, format, convert, false, upright)
        await this.run(built.args, built.seconds)
      }
      if (this.cancelled) throw new Error('cancelled')
      // (it is only said to be saved when it is really there)
      if (!existsSync(part) || statSync(part).size < 100) throw new Error('The video could not be written.')
      retryBusy(() => renameSync(part, target), 12, 100)
    } catch (err) {
      gone(part)
      return this.cancelled ? { ok: false } : { ok: false, error: fileTrouble((err as Error).message, target) }
    } finally {
      if (scratch) rmSync(scratch, { recursive: true, force: true })
    }

    // The editor stays open: the recording is kept until the person chooses Finish, so a mistake can still be put right.
    // (An upright copy shows only a part of the picture: with nothing but that saved, the recording is not to be cleared away.)
    // (And when a new recording has been made in the meantime, it is not that one that was saved.)
    if (this.file === file) {
      if (!req.upright) this.savedOnce = true
      this.savedPaths.add(target)
    }
    this.deps.onSaved(target)
    return { ok: true, path: target }
  }

  private previewDir(): string {
    return join(app.getPath('userData'), 'preview')
  }

  private previewCount = 0

  /** A small, quick version of the finished video (every edit, the speed and the sound) to watch before saving. */
  private async previewFinal(req: PreviewRequest): Promise<{ ok: boolean; url?: string; duration?: number; error?: string }> {
    const file = this.file
    if (!file || !this.win || this.exportProc) return { ok: false }
    const project = req.project
    if (!project || !Array.isArray(project.clips) || !project.clips.length) return { ok: false, error: 'There is nothing to preview.' }
    this.cancelled = false
    const meta = await probeMedia(file)
    if (!meta) return { ok: false, error: 'Could not read the recording.' }
    rmSync(this.previewDir(), { recursive: true, force: true })
    mkdirSync(this.previewDir(), { recursive: true })
    const n = ++this.previewCount
    const output = join(this.previewDir(), `preview-${n}.mp4`)
    const scratch = mkdtempSync(join(app.getPath('userData'), 'export-'))
    try {
      const built = await this.buildExport(project, req.pictures ?? [], scratch, file, meta, output, 'mp4', false, true, cleanPath(req.upright))
      await this.run(built.args, built.seconds)
      const id = `preview${n}`
      const info: MediaInfo = { id, name: 'Preview', kind: 'video', duration: built.seconds, width: 0, height: 0, hasAudio: true, url: addedMediaUrl(id) }
      this.added.set(id, { info, path: output })
      return { ok: true, url: info.url, duration: built.seconds }
    } catch (err) {
      rmSync(output, { force: true })
      return this.cancelled ? { ok: false } : { ok: false, error: (err as Error).message }
    } finally {
      rmSync(scratch, { recursive: true, force: true })
    }
  }

  /** Done with this recording: the saved videos stay, the recording and its editing files are removed. */
  private async finish(): Promise<boolean> {
    const file = this.file
    if (!file || this.exportProc || this.saving === file) return false
    await this.stopPreviewJobs()
    const keepIt = this.deps.settings().keepProjects && this.keep(file)
    await this.letGoOfFiles()
    // (still held by another program after ten seconds: then it is offered again, and can be thrown away later)
    if (!keepIt) await removeWhenFree(file).catch(() => undefined)
    this.savedOnce = false
    this.close()
    this.deps.onFinished()
    if (keepIt) void this.makeThumb(file)
    return true
  }

  /** Writes the editor's pictures to disk and builds the FFmpeg command for the whole project. */
  private async buildExport(
    project: Project, drawn: DrawnPicture[], scratch: string, file: string, meta: RecordingMeta, target: string, format: VideoFormat,
    convert: boolean, preview = false, upright?: Glide[]
  ): Promise<{ args: string[]; seconds: number }> {
    const pictures: Record<string, ExportPicture> = {}
    drawn.forEach((d, i) => {
      const path = join(scratch, `picture-${i}.png`)
      writeFileSync(path, Buffer.from(d.png))
      pictures[d.key] = { path, x: Math.round(d.x), y: Math.round(d.y), width: d.width, height: d.height }
    })
    const media: Record<string, ExportMedia> = {
      recording: { path: file, kind: 'video', hasAudio: meta.hasAudio, duration: meta.duration, width: meta.width, height: meta.height }
    }
    for (const [id, a] of this.added) {
      if (a.info.kind === 'audio') media[id] = { path: a.path, kind: 'video', hasAudio: true, duration: a.info.duration, width: 0, height: 0 }
      else media[id] = { path: a.path, kind: a.info.kind, hasAudio: a.info.hasAudio, duration: a.info.duration, width: a.info.width, height: a.info.height }
    }
    // the camera with another background; when that can't be made there is no video, rather than one that shows the room
    const look = cleanBackground(project.cameraBackground)
    if (look.kind !== 'none' && media.camera && project.clips.some((c) => c.media === 'camera')) {
      this.stage('Finding you in the picture of the camera, for the background…')
      const seen = await this.cameraWith(look, (args, seconds) => {
        this.stage('Putting the background behind you…')
        return this.run(args, seconds)
      })
      if (this.cancelled) throw new Error('cancelled')
      if (!seen) throw new Error(NO_BACKGROUND)
      media.camera = { ...media.camera, path: seen }
      this.stage('')
    }
    // Re-encode at the top tier so edits don't visibly lose quality.
    const quality = meta.yuv444 && !convert ? 'studio' : 'maximum'
    const s = this.deps.settings()
    const encoders = await this.deps.encoders()
    const encoder = chooseEncoder(encoders, s.encoder, quality)
    const built = buildProjectArgs({
      project, media, pictures, recording: { width: meta.width, height: meta.height }, fps: meta.fps, output: target, format, quality, encoder,
      basicTuning: needsBasicTuning(encoders, encoder), preview, ...(upright ? { upright } : {})
    })
    const args = shortCommand(built.args, (text) => {
      const path = join(scratch, 'filters.txt')
      writeFileSync(path, text)
      return path
    })
    return { args, seconds: built.seconds }
  }

  // ---------- files added to the video ----------

  private async pickMedia(kind: 'clip' | 'music' | 'any'): Promise<MediaInfo[]> {
    if (!this.win) return []
    const res = await dialog.showOpenDialog(this.win, {
      title: kind === 'music' ? 'Choose audio files' : kind === 'clip' ? 'Add videos or pictures' : 'Add videos, pictures or audio',
      properties: ['openFile', 'multiSelections'],
      filters:
        kind === 'music'
          ? [{ name: 'Audio', extensions: [...AUDIO_EXT, ...VIDEO_EXT] }, { name: 'Audio only', extensions: AUDIO_EXT }]
          : kind === 'clip'
            ? [
                { name: 'Videos and pictures', extensions: [...VIDEO_EXT, ...IMAGE_EXT] },
                { name: 'Videos', extensions: VIDEO_EXT },
                { name: 'Pictures', extensions: IMAGE_EXT }
              ]
            : [
                { name: 'Videos, pictures and audio', extensions: [...VIDEO_EXT, ...IMAGE_EXT, ...AUDIO_EXT] },
                { name: 'Videos', extensions: VIDEO_EXT },
                { name: 'Pictures', extensions: IMAGE_EXT },
                { name: 'Audio', extensions: AUDIO_EXT }
              ]
    })
    return res.canceled ? [] : this.addMedia(res.filePaths, kind)
  }

  private async addMedia(paths: string[], kind: 'clip' | 'music' | 'any'): Promise<MediaInfo[]> {
    const out: MediaInfo[] = []
    const refused: string[] = []
    for (const path of paths.slice(0, 40)) {
      if (!existsSync(path) || !statSync(path).isFile()) continue
      const ext = extOf(path)
      const allowed = kind === 'music' ? [...AUDIO_EXT, ...VIDEO_EXT] : kind === 'clip' ? [...VIDEO_EXT, ...IMAGE_EXT] : [...VIDEO_EXT, ...IMAGE_EXT, ...AUDIO_EXT]
      if (!allowed.includes(ext)) {
        refused.push(basename(path))
        continue
      }
      const { stderr } = await runFfmpeg(['-hide_banner', ...FROM_ELSEWHERE, '-i', path])
      if (!isMediaFile(stderr)) {
        refused.push(basename(path))
        continue
      }
      const d = /Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/.exec(stderr)
      const duration = d ? Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]) : 0
      let info: Omit<MediaInfo, 'id' | 'url' | 'name'> | null = null
      // An audio file is a sound; a video added as "music" is used for its sound only (the sound track of a video).
      if (AUDIO_EXT.includes(ext) || kind === 'music') {
        if (/Stream #.*: Audio:/.test(stderr) && duration > 0) {
          const v = parseMediaInfo(stderr)
          info = AUDIO_EXT.includes(ext)
            ? { kind: 'audio', duration, width: 0, height: 0, hasAudio: true }
            : { kind: 'video', duration, width: v?.width ?? 0, height: v?.height ?? 0, hasAudio: true }
        }
      } else {
        const v = parseMediaInfo(stderr)
        if (v) {
          const image = IMAGE_EXT.includes(ext)
          info = { kind: image ? 'image' : 'video', duration: image ? 0 : v.duration, width: v.width, height: v.height, hasAudio: !image && v.hasAudio }
        }
      }
      if (!info) {
        refused.push(basename(path))
        continue
      }
      const id = `m${++this.counter}`
      const full: MediaInfo = { ...info, id, name: basename(path), url: addedMediaUrl(id) }
      this.added.set(id, { info: full, path })
      out.push(full)
    }
    // (not waited for: what did fit is added in the meantime)
    if (refused.length && this.win && !this.win.isDestroyed())
      void dialog.showMessageBox(this.win, {
        type: 'info', buttons: ['OK'], message: refused.length === 1 ? `“${refused[0].slice(0, 80)}” can’t be added` : `${refused.length} files can’t be added`,
        detail: `Screen Snap can’t read ${refused.length === 1 ? 'this file' : `these files: ${refused.slice(0, 5).join(', ').slice(0, 300)}`}. Save it as MP4 (a video), MP3 (a sound) or PNG (a picture) and try again.`
      })
    return out
  }

  // ---------- projects: the edit is saved as the person works, so a recording can be opened again later ----------

  /** The cleaned copy of a sound, known to the editor under its own name. */
  private addClean(file: string, media: string, how: CleanSound): MediaInfo {
    const id = cleanId(media, how)
    const of = this.added.get(media)?.info
    const info: MediaInfo = { id, name: of?.name ?? 'Recording', kind: 'audio', duration: of?.duration ?? 1e9, width: 0, height: 0, hasAudio: true, url: addedMediaUrl(id) }
    this.added.set(id, { info, path: cleanFileIn(mediaDirFor(file), id) })
    return info
  }

  private async cleanSound(req: { media: string; how: CleanSound; auto?: boolean; words?: Array<[number, number]> }): Promise<{ ok: true; info: MediaInfo; how: CleanSound; others: number } | { ok: false; error: string }> {
    const file = this.file
    const input = typeof req?.media === 'string' ? this.pathOf(req.media) : null
    if (!file || !input || !existsSync(input)) return { ok: false, error: 'That sound is no longer available.' }
    const dir = mediaDirFor(file)
    const want: CleanSound = { level: req.how?.level === 'strong' ? 'strong' : 'normal', others: req.how?.others !== false }
    try {
      // (made before: that is what is played again)
      const there = [want, ...(req.auto ? [{ ...want, others: false }] : [])].find((how) => cleanFileThere(dir, cleanId(req.media, how)))
      const words = (Array.isArray(req.words) ? req.words : []).filter((w) => Array.isArray(w) && w.every(Number.isFinite))
      const made = there ? { how: there, others: 0 } : await this.cleaner.run({ input, output: (how) => cleanFileIn(dir, cleanId(req.media, how)), how: want, auto: req.auto === true, words }, (percent) => {
        if (this.file === file) tell(this.win, 'editor:clean-progress', percent)
      })
      // (the editor can have gone on to another recording in the meantime)
      if (this.file !== file) return { ok: false, error: 'Stopped.' }
      for (const level of ['normal', 'strong'] as const) rmSync(cleanFileIn(dir, formerCleanId(req.media, { level, others: true })), { force: true })
      return { ok: true, info: this.addClean(file, req.media, made.how), ...made }
    } catch (err) {
      return { ok: false, error: (err as Error).message }
    }
  }

  /** Which of these words went out of the sound with the background noise (a TV, somebody further away). */
  private async silentWords(req: { media: string; how: CleanSound; words: Array<[number, number]> }): Promise<Array<[number, number]>> {
    const input = typeof req?.media === 'string' ? this.pathOf(req.media) : null
    if (!this.file || !input || !req.how) return []
    const cleaned = cleanFileIn(mediaDirFor(this.file), cleanId(req.media, req.how))
    const words = (Array.isArray(req.words) ? req.words : []).filter((w) => Array.isArray(w) && w.length === 2 && w.every(Number.isFinite))
    if (!words.length || !existsSync(input) || !existsSync(cleaned)) return []
    try {
      const [before, after] = await Promise.all([input, cleaned].map(loudnessOf))
      return silenced(words, before, after)
    } catch {
      return []
    }
  }

  /** Writes the speech in one sound file down (the model is downloaded first when this is the first time). */
  private async transcribe(spec: { media: string; language: string }): Promise<{ ok: true; language: string; segments: Segment[]; by?: string } | { ok: false; error: string }> {
    const path = typeof spec?.media === 'string' ? this.pathOf(spec.media) : null
    if (!path || !existsSync(path)) return { ok: false, error: 'That sound is no longer available.' }
    try {
      const r = await this.transcriber.run(path, String(spec.language || 'auto'), (p) => {
        tell(this.win, 'editor:transcribe-progress', p)
      })
      return { ok: true, language: r.language, segments: r.segments, by: r.by }
    } catch (err) {
      return { ok: false, error: (err as Error).message }
    }
  }

  /** Asks where to put a transcript (text or subtitles) and writes it there. */
  private async saveText(spec: { name: string; ext: 'txt' | 'srt' | 'vtt'; content: string }): Promise<{ path?: string; error?: string }> {
    const win = this.win
    if (!win || !['txt', 'srt', 'vtt'].includes(spec.ext) || typeof spec.content !== 'string') return {}
    const label = spec.ext === 'txt' ? 'Text' : spec.ext === 'srt' ? 'Subtitles (SubRip)' : 'Subtitles (WebVTT)'
    const res = await dialog.showSaveDialog(win, {
      title: 'Save the transcript',
      defaultPath: join(this.deps.settings().outputDir, sanitizeFileName(spec.name, 'Transcript', spec.ext)),
      filters: [{ name: label, extensions: [spec.ext] }]
    })
    if (res.canceled || !res.filePath) return {}
    const target = new RegExp(`\\.${spec.ext}$`, 'i').test(res.filePath) ? res.filePath : `${res.filePath}.${spec.ext}`
    try {
      mkdirSync(dirname(target), { recursive: true })
      writeSafely(target, spec.content)
      return { path: target }
    } catch (err) {
      return { error: fileTrouble((err as Error).message, target) }
    }
  }

  /** Writes a guide where the person wants it. The PDF is printed by the app itself, from the web page. */
  private async saveGuide(req: GuideSave): Promise<{ path?: string; error?: string }> {
    const win = this.win
    const kinds = { pdf: 'PDF', docx: 'Word document', html: 'Web page' } as const
    const text = (v: unknown, most: number): v is string => typeof v === 'string' && v.length <= most
    const fine =
      !!req && Object.hasOwn(kinds, req.format) && text(req.title, 200) && text(req.intro, 2000) && Array.isArray(req.steps) && req.steps.length > 0 && req.steps.length <= MOST_STEPS &&
      req.steps.every((s) => text(s?.text, 2000) && s.jpeg instanceof Uint8Array && s.width > 0 && s.height > 0)
    if (!win || !fine) return { error: 'There is nothing to save yet.' }
    const res = await dialog.showSaveDialog(win, {
      title: 'Save the guide',
      defaultPath: join(this.deps.settings().outputDir, sanitizeFileName(req.title, 'Guide', req.format)),
      filters: [{ name: kinds[req.format], extensions: [req.format] }]
    })
    if (res.canceled || !res.filePath) return {}
    const target = new RegExp(`\\.${req.format}$`, 'i').test(res.filePath) ? res.filePath : `${res.filePath}.${req.format}`
    let scratch: string | null = null
    let page: BrowserWindow | null = null
    try {
      let data: Buffer
      if (req.format === 'docx') data = guideDocx(req)
      else if (req.format === 'html') data = Buffer.from(guideHtml(req), 'utf8')
      else {
        scratch = mkdtempSync(join(app.getPath('userData'), 'export-'))
        const file = join(scratch, 'guide.html')
        writeFileSync(file, guideHtml(req), 'utf8')
        page = new BrowserWindow({ show: false, width: 900, height: 1200, webPreferences: { javascript: false, sandbox: true } })
        await page.loadFile(file)
        data = await page.webContents.printToPDF({
          printBackground: true, preferCSSPageSize: true, displayHeaderFooter: true, headerTemplate: '<span></span>',
          footerTemplate: '<div style="width:100%;text-align:center;font:8px sans-serif;color:#8a92a0"><span class="pageNumber"></span> / <span class="totalPages"></span></div>'
        })
      }
      mkdirSync(dirname(target), { recursive: true })
      writeSafely(target, data)
      this.savedPaths.add(target)
      return { path: target }
    } catch (e) {
      const { code } = e as NodeJS.ErrnoException
      return { error: code === 'EBUSY' || code === 'EPERM' || code === 'EACCES' ? 'The file could not be written. Is it still open in another program?' : 'The guide could not be saved.' }
    } finally {
      page?.destroy()
      if (scratch) rmSync(scratch, { recursive: true, force: true })
    }
  }

  /** A file that came from the person (an added video, picture or sound, or a freeze-frame picture), by its id. */
  private static readonly OWN = /^m\d+$/

  /**
   * Writes the edit and the files it uses next to the recording (files added from elsewhere are copied in, so they can't go missing). `of` says which recording:
   * when the editor has just gone on to a new one, the last changes to the one before still come in.
   */
  private saveProject(req: { project: Project; fileName: string; of?: string }): Promise<boolean> {
    // One after the other: copying a big file that was added takes longer than it takes to change something else.
    const mine = this.writing.catch(() => false).then(() => this.writeProject(req))
    this.writing = mine
    return mine
  }

  private writing: Promise<unknown> = Promise.resolve()

  private async writeProject(req: { project: Project; fileName: string; of?: string }): Promise<boolean> {
    const before = !!req.of && (!this.file || req.of !== basename(this.file))
    const file = before ? resolvePending(req.of!) : this.file
    if (!file || !existsSync(file) || !req.project || !Array.isArray(req.project.clips)) return false
    const dir = mediaDirFor(file)
    const media: Array<{ info: MediaInfo; file: string }> = before ? this.mediaOf(file) : []
    for (const [id, a] of before ? [] : [...this.added]) {
      if (!EditorController.OWN.test(id) || !existsSync(a.path)) continue
      if (!a.path.startsWith(dir + sep)) {
        mkdirSync(dir, { recursive: true })
        const copy = join(dir, `${id}${extname(a.path)}`)
        if (!existsSync(copy)) {
          try {
            // (it only gets its name when all of it is there: half a video must never be taken for the whole one)
            await copyFile(a.path, unfinishedFor(copy))
            retryBusy(() => renameSync(unfinishedFor(copy), copy), 12, 100)
          } catch {
            gone(unfinishedFor(copy))
            continue
          }
        }
        // (thrown away in the meantime)
        if (!existsSync(file)) {
          gone(copy)
          return false
        }
        a.path = copy
      }
      media.push({ info: a.info, file: basename(a.path) })
    }
    try {
      writeSafely(projectFileFor(file), JSON.stringify({ version: 1, project: req.project, fileName: req.fileName, media }))
      return true
    } catch {
      return false
    }
  }

  /** The files that were written down with the edit of a recording. */
  private mediaOf(file: string): Array<{ info: MediaInfo; file: string }> {
    try {
      const j = JSON.parse(readFileSync(projectFileFor(file), 'utf8')) as { media?: Array<{ info: MediaInfo; file: string }> }
      return Array.isArray(j.media) ? j.media : []
    } catch {
      return []
    }
  }

  /** The edit saved earlier for this recording, with its added files brought back under the ids the edit uses. */
  private restore(file: string): { project: Project; media: MediaInfo[]; fileName: string; again: Array<[string, CleanSound]> } | null {
    const path = projectFileFor(file)
    if (!existsSync(path)) return null
    try {
      const j = JSON.parse(readFileSync(path, 'utf8')) as { version: number; project: Project; fileName?: string; media?: Array<{ info: MediaInfo; file: string }> }
      if (j.version !== 1 || !j.project || !Array.isArray(j.project.clips) || !j.project.clips.length) return null
      const media: MediaInfo[] = []
      for (const m of j.media ?? []) {
        const p = join(mediaDirFor(file), basename(m.file))
        if (!existsSync(p) || !EditorController.OWN.test(m.info.id)) continue
        const info: MediaInfo = { ...m.info, url: addedMediaUrl(m.info.id) }
        this.added.set(info.id, { info, path: p })
        this.counter = Math.max(this.counter, Number(info.id.slice(1)))
        media.push(info)
      }
      // the copies without noise; when one is gone, the sound is played as it was recorded
      const clean: Record<string, CleanSound> = {}
      // (…or taken out again, when that was done in the old way, which left a loud TV in)
      const again: Array<[string, CleanSound]> = []
      for (const [id, how] of Object.entries(j.project.clean ?? {})) {
        if (how.others && !cleanFileThere(mediaDirFor(file), cleanId(id, how)) && cleanFileThere(mediaDirFor(file), formerCleanId(id, how))) again.push([id, how])
        if (!cleanFileThere(mediaDirFor(file), cleanId(id, how))) continue
        clean[id] = how
        media.push(this.addClean(file, id, how))
      }
      const { clean: _, ...project } = j.project
      return { project: Object.keys(clean).length ? { ...project, clean } : project, media, fileName: typeof j.fileName === 'string' ? j.fileName : '', again }
    } catch {
      return null
    }
  }

  /** Keeps the recording, its edit and its files as a project to open again from the home panel. False when there is no edit to keep. */
  private keep(file: string): boolean {
    let project: Project | null = null
    let fileName = ''
    try {
      const j = JSON.parse(readFileSync(projectFileFor(file), 'utf8')) as { project: Project; fileName?: string }
      project = j.project
      fileName = j.fileName ?? ''
    } catch {
      // without a readable edit there is nothing to open again
    }
    if (!project) return false
    const before = readKept(file)
    writeKept(file, {
      name: fileName || before?.name || basename(file).replace(/\.mp4$/i, ''),
      savedAt: Date.now(),
      duration: totalDuration(project),
      outputs: [...new Set([...(before?.outputs ?? []), ...this.savedPaths])]
    })
    this.deps.onProjectsChanged()
    return true
  }

  /** A small picture for the project list (the list is shown first and gets its picture a moment later). */
  private async makeThumb(file: string): Promise<void> {
    await runFfmpeg(['-hide_banner', '-loglevel', 'error', '-y', '-ss', '1', '-i', file, '-frames:v', '1', '-vf', 'scale=224:-2', '-q:v', '5', thumbFileFor(file)])
    this.deps.onProjectsChanged()
  }

  /** Stops the search for changes and the taking of pictures when aborted. */
  private looking: AbortController | null = null

  /**
   * A picture of one moment of a video (for a freeze frame), kept with the recording's other files and registered like any added
   * picture. The recording's crop is applied so the still matches what the video shows.
   */
  private async grabFrame(spec: { media: string; time: number; crop: Rect | null }): Promise<MediaInfo | { error: string }> {
    const src = await this.seenPathOf(spec.media)
    if (!this.file || !src || !existsSync(src) || !Number.isFinite(spec.time)) return { error: spec.media === 'camera' && this.background.kind !== 'none' ? NO_BACKGROUND : 'That picture is no longer available.' }
    const meta = spec.media === 'recording' && spec.crop ? await probeMedia(src) : null
    const crop = meta ? cropPixels(spec.crop, meta.width, meta.height) : null
    const id = `m${++this.counter}`
    const dir = mediaDirFor(this.file)
    mkdirSync(dir, { recursive: true })
    const out = join(dir, `freeze-${id}.png`)
    // -ss before -i seeks to the nearest keyframe without decoding the whole file first (fast seek).
    // scale=iw:ih forces a software pixel format conversion before format=rgb24, needed when the source was hardware-decoded (QSV).
    const time = Math.max(0, spec.time).toFixed(3)
    const vf = [...(crop ? [`crop=${crop.width}:${crop.height}:${crop.x}:${crop.y}`] : []), 'scale=iw:ih', 'format=rgb24'].join(',')
    const grabArgs = ['-hide_banner', '-loglevel', 'error', '-ss', time, '-i', src, '-an', '-vf', vf, '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', '-']
    const grab = await runFfmpegBinary(grabArgs, 20000)
    if (!grab.ok || grab.stdout.length < 100) return { error: "Couldn't take a picture of that moment." }
    writeFileSync(out, grab.stdout)
    const probeResult = await runFfmpeg(['-hide_banner', '-i', out])
    const { stderr } = probeResult
    const v = parseMediaInfo(stderr)
    if (!v) return { error: "Couldn't take a picture of that moment." }
    const full: MediaInfo = { id, name: `Frame at ${Math.floor(spec.time / 60)}:${String(Math.floor(spec.time % 60)).padStart(2, '0')}.png`, kind: 'image', duration: 0, width: v.width, height: v.height, hasAudio: false, url: addedMediaUrl(id) }
    this.added.set(id, { info: full, path: out })
    return full
  }

  /** A picture that the AI helper had made, kept with the recording's other files like one that was added. */
  private async newPicture(req: AiPictureAsk): Promise<{ info: MediaInfo; cost: string } | { error: string }> {
    const file = this.file
    if (!file) return { error: 'This recording is no longer open.' }
    const r = await this.deps.makePicture(req)
    if (!r.ok) return { error: r.error }
    if (this.file !== file || !existsSync(file)) return { error: 'This recording is no longer open.' }
    const { data, ext, width, height, cost } = r.made
    const id = `m${++this.counter}`
    const dir = mediaDirFor(file)
    const out = join(dir, `${id}.${ext}`)
    try {
      mkdirSync(dir, { recursive: true })
      writeSafely(out, data)
      // (what a service sends is looked at like any file from elsewhere)
      const { stderr } = await runFfmpeg(['-hide_banner', ...FROM_ELSEWHERE, '-i', out])
      if (!isMediaFile(stderr) || !parseMediaInfo(stderr)) throw new Error('not a picture')
    } catch {
      gone(out)
      return { error: 'The picture was made, but it could not be kept on this computer.' }
    }
    const what = req.prompt.replace(/[^\p{L}\p{N} ,.'-]+/gu, ' ').replace(/\s+/g, ' ').trim()
    const info: MediaInfo = { id, name: `AI picture: ${what.length > 48 ? `${what.slice(0, 47)}…` : what}`, kind: 'image', duration: 0, width, height, hasAudio: false, url: addedMediaUrl(id) }
    this.added.set(id, { info, path: out })
    return { info, cost }
  }

  /** Saves a stretch of one file as a file of its own: just its picture, or just its sound. */
  private async saveAsset(spec: AssetSave): Promise<{ path?: string; error?: string }> {
    const win = this.win
    let src = this.pathOf(spec.media)
    if (!win || !src || !existsSync(src)) return { error: 'That file is no longer available.' }
    if (!(spec.to > spec.from) || spec.from < 0 || (spec.what !== 'video' && spec.what !== 'audio')) return { error: 'Nothing to save there.' }
    const meta = await probeMedia(src)
    const whole = !!meta && spec.from <= 0.02 && spec.to >= meta.duration - 0.05
    const base = sanitizeFileName(spec.name.replace(/\.[a-z0-9]{2,4}$/i, ''), 'Screen Snap piece', '').replace(/\.$/, '')
    const outputDir = this.deps.settings().outputDir
    const filters =
      spec.what === 'video'
        ? [{ name: 'MP4 video (no sound)', extensions: ['mp4'] }]
        : [{ name: 'MP3 audio', extensions: ['mp3'] }, { name: 'WAV audio (lossless)', extensions: ['wav'] }, { name: 'M4A audio (AAC)', extensions: ['m4a'] }]
    const res = await dialog.showSaveDialog(win, {
      title: spec.what === 'video' ? 'Save the video without sound' : 'Save the sound',
      defaultPath: join(outputDir, `${base}${spec.what === 'video' ? ' (video only)' : ' (sound)'}`),
      filters
    })
    if (res.canceled || !res.filePath) return {}
    const ext = extOf(res.filePath)
    const target = spec.what === 'video' ? (ext === 'mp4' ? res.filePath : `${res.filePath}.mp4`) : ['mp3', 'wav', 'm4a'].includes(ext) ? res.filePath : `${res.filePath}.mp3`
    // (the picture of the camera, with the background that was chosen for it, or not at all)
    if (spec.what === 'video') src = await this.seenPathOf(spec.media)
    if (!src) return { error: NO_BACKGROUND }
    const part = unfinishedFor(target)
    try {
      mkdirSync(dirname(target), { recursive: true })
    } catch (err) {
      return { error: fileTrouble((err as Error).message, target) }
    }
    const cut = whole ? [] : ['-ss', String(spec.from), '-t', String(Math.max(0.1, spec.to - spec.from))]
    const args =
      spec.what === 'video'
        ? ['-hide_banner', '-loglevel', 'error', '-y', ...cut, '-i', src, '-map', '0:v:0', '-an', ...(whole ? ['-c:v', 'copy'] : ['-c:v', 'libx264', '-preset', 'medium', '-crf', '14', '-pix_fmt', 'yuv420p']), '-movflags', '+faststart', part]
        : [
            '-hide_banner', '-loglevel', 'error', '-y', ...cut, '-i', src, '-vn', '-map', '0:a:0',
            ...(extOf(target) === 'wav' ? ['-c:a', 'pcm_s16le'] : extOf(target) === 'm4a' ? ['-c:a', 'aac', '-b:a', '256k'] : ['-c:a', 'libmp3lame', '-b:a', '320k']),
            part
          ]
    const r = await runFfmpeg(args, 3 * 60 * 60 * 1000)
    if (!r.ok || !existsSync(part)) {
      gone(part)
      const said = fileTrouble(r.stderr, target)
      return { error: spec.what === 'audio' && /Stream map|does not contain any stream/i.test(r.stderr) ? 'That piece has no sound to save.' : said === r.stderr ? 'Could not save that piece.' : said }
    }
    try {
      retryBusy(() => renameSync(part, target), 12, 100)
    } catch (err) {
      gone(part)
      return { error: fileTrouble((err as Error).message, target) }
    }
    return { path: target }
  }

  /** The file with the pictures of a piece the way they are to be seen: a camera with another background never gives its own away. */
  private async seenPathOf(id: string): Promise<string | null> {
    return id === 'camera' && this.background.kind !== 'none' ? this.cameraWith(this.background) : this.pathOf(id)
  }

  private cutoutDir(): string {
    return join(app.getPath('userData'), 'cutout')
  }

  /** Makes sure that there is a mask for every picture of the camera. `wanted`: somebody is waiting for it, so it goes as fast as it can and is seen in the bar. */
  private ensureMasks(wanted: boolean): Promise<boolean> {
    const file = this.file
    if (!file || !this.win || this.win.isDestroyed()) return Promise.resolve(false)
    if (existsSync(cameraMaskFor(file))) return Promise.resolve(true)
    rmSync(formerMaskFor(file), { force: true })
    if (this.masking?.of !== file) {
      this.masking?.settle(false)
      let settle: (ok: boolean) => void = () => undefined
      const done = new Promise<boolean>((resolve) => (settle = resolve))
      const job = (this.masking = { of: file, done, settle })
      const say = (part: number): void => {
        tell(this.win, 'editor:masks', part)
      }
      void this.masks.make(cameraFileFor(file), cameraMaskFor(file), say).catch(() => false).then((ok) => {
        // (a job that was stopped has nothing to say about the one that came after it)
        if (this.masking !== job) return
        this.masking = null
        say(1)
        settle(ok)
      })
    }
    if (wanted) this.masks.hurry()
    return this.masking?.done ?? Promise.resolve(false)
  }

  /** The camera with that background, as a file. Null when it can't be made: then nothing may be shown or saved instead. */
  private async cameraWith(look: CameraBackground, step?: (args: string[], seconds: number) => Promise<void>): Promise<string | null> {
    // (it is made once, however many ask for it at the same time)
    for (let going = this.putting; going; going = this.putting) await going.catch(() => null)
    const mine = (this.putting = this.putBehind(look, step))
    try {
      return await mine
    } finally {
      if (this.putting === mine) this.putting = null
    }
  }

  private putting: Promise<string | null> | null = null

  private async putBehind(look: CameraBackground, step?: (args: string[], seconds: number) => Promise<void>): Promise<string | null> {
    const file = this.file
    if (!file) return null
    const camera = cameraFileFor(file)
    const mine = look.kind === 'picture' && OWN_PICTURE.test(look.picture)
    const from = look.kind !== 'picture' ? null : mine ? ownPicturePath(look.picture, mediaDirFor(file)) : join(__dirname, '../../resources/backgrounds', `${look.picture}.webp`)
    if (look.kind === 'picture' && (!from || !existsSync(from))) return null
    const out = join(this.cutoutDir(), `${basename(file, '.mp4')}-${look.kind === 'blur' ? `blur-${look.amount}` : look.picture.replace(/\W/g, '')}.mp4`)
    if (existsSync(out)) return out
    if (!(await this.ensureMasks(true)) || this.file !== file) return null
    const meta = await probeMedia(camera)
    if (!meta) return null
    mkdirSync(this.cutoutDir(), { recursive: true })
    // (FFmpeg can't look inside the app's own file)
    let picture: string | null = null
    if (from) writeFileSync((picture = join(this.cutoutDir(), `picture${extname(from)}`)), readFileSync(from))
    const part = `${out}.part.mp4`
    const args = composeArgs({ camera, mask: cameraMaskFor(file), look, picture, width: meta.width, height: meta.height, fps: meta.fps || 30, duration: meta.duration, out: part })
    try {
      if (step) await step(args, meta.duration)
      // (in a way that can be stopped, for when the recording is thrown away in the meantime)
      else if (!(await this.preview(args, 60 * 60 * 1000)).ok || this.file !== file) return null
      renameSync(part, out)
      return out
    } finally {
      rmSync(part, { force: true })
    }
  }

  private pathOf(id: string): string | null {
    return id === 'recording' ? this.file : (this.added.get(id)?.path ?? null)
  }

  /** Loudness every so often along an audio file, for drawing its waveform. */
  private async waveform(id: string, buckets: number): Promise<number[]> {
    const cached = this.waves.get(`${id}:${buckets}`)
    if (cached) return cached
    const path = this.pathOf(id)
    if (!path) return []
    const res = await this.preview(['-hide_banner', '-loglevel', 'error', '-i', path, '-vn', '-ac', '1', '-ar', '2000', '-t', '7200', '-f', 'f32le', '-'], 120000)
    if (!res.ok || res.stdout.length < 8) return []
    const bytes = res.stdout
    const samples = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length - (bytes.length % 4)))
    const n = Math.max(8, Math.min(2000, Math.round(buckets)))
    const per = Math.max(1, Math.floor(samples.length / n))
    const peaks: number[] = []
    for (let b = 0; b < n; b++) {
      let max = 0
      for (let i = b * per; i < Math.min(samples.length, (b + 1) * per); i++) max = Math.max(max, Math.abs(samples[i]))
      peaks.push(Math.min(1, max))
    }
    this.waves.set(`${id}:${buckets}`, peaks)
    return peaks
  }

  /** A strip of small pictures spread across a video, for the timeline (one data URL per file). */
  private async strip(id: string, count: number): Promise<string> {
    const key = `${id}:${count}`
    const cached = this.strips.get(key)
    if (cached) return cached
    const path = this.pathOf(id)
    const info = id === 'recording' ? await probeMedia(path ?? '') : null
    const duration = id === 'recording' ? (info?.duration ?? 0) : (this.added.get(id)?.info.duration ?? 0)
    if (!path || duration <= 0) return ''
    const n = Math.max(2, Math.min(80, Math.round(count)))
    const res = await this.preview(
      ['-hide_banner', '-loglevel', 'error', '-i', path, '-an', '-vf', `fps=${(n / duration).toFixed(5)},scale=-2:56,tile=${n}x1`, '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', '-'],
      120000
    )
    if (!res.ok || res.stdout.length < 100) return ''
    const url = `data:image/png;base64,${res.stdout.toString('base64')}`
    this.strips.set(key, url)
    return url
  }

  // ---------- fonts ----------

  private fontsDir(): string {
    const dir = join(app.getPath('userData'), 'fonts')
    mkdirSync(dir, { recursive: true })
    return dir
  }

  private async pickFont(): Promise<BrandFont | null> {
    if (!this.win) return null
    const res = await dialog.showOpenDialog(this.win, { title: 'Add a font', properties: ['openFile'], filters: [{ name: 'Fonts', extensions: FONT_EXT }] })
    if (res.canceled || !res.filePaths[0] || !FONT_EXT.includes(extOf(res.filePaths[0]))) return null
    const name = basename(res.filePaths[0], extname(res.filePaths[0])).replace(/[-_]+/g, ' ').trim() || 'My font'
    let target = join(this.fontsDir(), basename(res.filePaths[0]))
    if (existsSync(target)) target = uniquePath(this.fontsDir(), basename(res.filePaths[0]))
    copyFileSync(res.filePaths[0], target)
    return { name, file: basename(target) }
  }

  private fontData(file: string): Uint8Array {
    if (!file || file !== basename(file)) return new Uint8Array()
    const path = join(this.fontsDir(), file)
    return existsSync(path) ? readFileSync(path) : new Uint8Array()
  }

  /** Runs FFmpeg with progress reporting to the review window; rejects on failure or cancel. */
  /** What is being done now, for under the bar ('': the usual). */
  private stage(text: string): void {
    tell(this.win, 'editor:stage', text)
  }

  private async run(args: string[], seconds: number): Promise<void> {
    const total = Math.max(0.1, seconds)
    const of = this.saving ?? this.file
    // (Stop was pressed while everything was being got ready)
    if (this.cancelled) throw new Error('cancelled')

    await new Promise<void>((resolve, reject) => {
      const proc = spawn(ffmpegPath(), args, { windowsHide: true })
      this.exportProc = proc
      const parser = new ProgressParser()
      let stderr = ''
      proc.stdout.setEncoding('utf8').on('data', (chunk: string) => {
        // (the page of another recording has nothing to do with it)
        for (const p of parser.push(chunk)) if (this.file === of) tell(this.win, 'editor:progress', Math.min(1, p.outTimeUs / 1e6 / total))
      })
      proc.stderr.setEncoding('utf8').on('data', (c: string) => (stderr = (stderr + c).slice(-2000)))
      proc.once('error', reject)
      proc.once('exit', (code) => {
        this.exportProc = null
        if (code === 0) resolve()
        else reject(new Error(this.cancelled ? 'cancelled' : stderr.trim().split(/\r?\n/).pop() || `FFmpeg exited with ${code}`))
      })
    })
  }

  private async discard(): Promise<boolean> {
    const file = this.file
    if (!file || !this.win || this.saving === file) return false
    const res = await dialog.showMessageBox(this.win, {
      type: 'warning',
      buttons: ['Discard', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      title: 'Discard recording',
      message: 'Discard this recording?',
      detail: this.savedOnce ? 'The video you saved stays where it is; the recording is deleted.' : 'It will be permanently deleted.'
    })
    if (res.response !== 0) return false
    await this.letGoOfFiles()
    try {
      await removeWhenFree(file)
    } catch {
      void dialog.showMessageBox(this.win, { type: 'info', buttons: ['OK'], message: 'This recording can’t be deleted right now', detail: 'Another program has it open. Close that, or try again in a moment.' })
      return false
    }
    this.savedOnce = false
    this.close()
    this.deps.onDiscarded()
    return true
  }
}
