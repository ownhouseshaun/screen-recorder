import './hide-consoles.ts' // first: nothing this app starts may ever show a terminal
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import {
  app, BrowserWindow, desktopCapturer, dialog, globalShortcut, ipcMain, Menu, nativeImage, Notification, powerMonitor, screen, shell,
  systemPreferences, Tray, type Display
} from 'electron'
import { buildConcatArgs, buildJoinReencodeArgs, buildRemuxArgs, buildTryArgs, concatList, effectiveEncoder, type AudioInput, type RecordArgsInput } from './args.ts'
import { cipher, makeNewPicture, registerAiIpc, stopAi } from './ai/index.ts'
import { registerSharing, Sharing } from './share/index.ts'
import { registerBackgrounds } from './backgrounds.ts'
import { registerPerson } from './person.ts'
import { AudioCapture, type AudioConfig } from './audio.ts'
import { stayAwake } from './awake.ts'
import { dxgiOutputs, invalidateDxgiOutputs, matchOutput, rankOutputs } from './displays.ts'
import { HowTo } from './howto.ts'
import { guardSession, guardWindows, noDebugger } from './guard.ts'
import { openPath, showInFolder } from './store-files.ts'
import { EditorController } from './editor.ts'
import { videoClicks, videoKeys } from './click-times.ts'
import { ClickWatcher } from './clicks.ts'
import { bringToFront, openWindows, placeOn } from './windows.ts'
import { helperPath, openAfterUpdate, rememberOpen, takeReopen, updateAtWork } from './helper.ts'
import { buildGrabArgs, compareBar, ENOUGH } from './barprobe.ts'
import { availableFormats } from './ffmpeg-codecs.ts'
import { migrateFromOldName } from './migrate.ts'
import { ShotReview } from './shots.ts'
import { clearShotTmp, Snapper } from './snap.ts'
import { Updater } from './updater.ts'
import { avfoundationScreens, chooseEncoder, detectFeatures, needsBasicTuning, runFfmpeg, runFfmpegBinary } from './ffmpeg.ts'
import { macDisplayOrder } from './mac-helper.ts'
import { handleMediaProtocol, registerMediaScheme, setAddedMediaResolver } from './media-protocol.ts'
import { cameraFileFor, cameraInfoFor, cameraLeft, cameraRawFor, cameraStartFor, clicksFileFor, cutOff, damagedOf, joinListFor, keysFileFor, listKept, listPending, pendingDir, projectSize, readKept, recoverInterrupted, removeWhenFree, resolvePending, segmentsOf, setAside, thumbFileFor } from './pending.ts'
import { alignCamera, convertCamera, readCameraStart, writeCameraInfo, type CameraStart } from './camera.ts'
import { clearLeftovers, goOnWhenSomethingFails, keepLog, step } from './tidy.ts'
import { fileTrouble, gone, patience, writeSafely } from './files.ts'
import { Recorder, type Alongside, type RecordedInfo } from './recorder.ts'
import { GETTING_LOW, inWords, roomLeft, TOO_LITTLE } from './room.ts'
import { checkStructure, probeMedia } from './verify.ts'
import { getSettings, updateSettings } from './settings.ts'
import type { OverlayResult, SoundTrouble } from '../shared/api.ts'
import type { CaptureMode, Capabilities, DisplayInfo, ProjectEntry, Rect, Settings } from '../shared/types.ts'
import { acceleratorLabel } from '../shared/hotkeys.ts'
import { AS_IT_IS, cleanBackground } from '../shared/cutout.ts'
import { updateButton } from '../shared/updates.ts'
import { keepOut, ownWindow, tell } from './own-windows.ts'
import { awayPlacement, BAR_HEIGHT, BAR_WIDTH, barPlacement, onAScreen, overlaps } from './placement.ts'

const RESOURCES = join(__dirname, '../../resources')
const ICON = join(RESOURCES, 'icon.png')
const PANEL_WIDTH = 460
const IS_MAC = process.platform === 'darwin'
type Attempt = Omit<RecordArgsInput, 'outputPath'>
type Page = 'index.html' | 'overlay.html' | 'editor.html' | 'shot.html' | 'audio.html' | 'countdown.html' | 'bar.html' | 'selfview.html' | 'howto.html'
interface Target {
  display: Display
  /** DIP rectangle to record (the whole display, a dragged region, or where a window is). */
  rect: Rect
  /** The window that was picked. */
  window?: string
}

noDebugger()
goOnWhenSomethingFails()
registerMediaScheme()

const recorder = new Recorder()
let mainWindow: BrowserWindow | null = null
let tray: Tray | null = null
let hotkeyRegistered = false
let shotHotkeyRegistered = false
let pauseHotkeyRegistered = false

/** A webcam recording going on alongside the screen recording. */
interface CameraSession {
  /** When the camera began (wall clock, ms). */
  startedAt: number
  /** True when the screen recording's own clock starts the moment it is launched (it has sound), false when it starts at the first picture. */
  clockAtLaunch: boolean
  /** Stopping the camera and turning what it recorded into a normal video (started the moment the screen recording is stopped). */
  stopping: Promise<boolean> | null
  /** When the screen began (wall clock, ms). */
  screenStart: number
  rawPath: string
  videoPath: string
}
let cameraSession: CameraSession | null = null
let quitting = false
let bar: BrowserWindow | null = null
let panelHiddenForRecording = false
let cancelSelection: (() => void) | null = null
let cancelCountdown: (() => void) | null = null
let startAborted = false
let countdownWin: BrowserWindow | null = null

// Opened while an update is replacing the program: that update opens the app when it is done.
const updating = updateAtWork()
if (updating) openAfterUpdate()
// Already open: the copy that is running comes to the front (see 'second-instance'), and this one must not touch anything.
const isFirst = !updating && app.requestSingleInstanceLock()
guardWindows()
if (!isFirst) app.exit(0)

function loadPage(win: BrowserWindow, page: Page, query: Record<string, string> = {}): void {
  const devUrl = process.env.ELECTRON_RENDERER_URL
  const search = new URLSearchParams(query).toString()
  if (!app.isPackaged && devUrl) void win.loadURL(`${devUrl}/${page}${search ? `?${search}` : ''}`)
  else void win.loadFile(join(__dirname, '../renderer', page), { query })
}

const audio = new AudioCapture(join(__dirname, '../preload/audio.js'), (w) => loadPage(w, 'audio.html'))

const editor = new EditorController({
  preload: join(__dirname, '../preload/editor.js'),
  icon: ICON,
  load: (w) => loadPage(w, 'editor.html'),
  settings: getSettings,
  encoders: async () => (await detectFeatures()).encoders,
  formats: async () => availableFormats((await detectFeatures()).codecs).video,
  onSaved: (path) => {
    const n = new Notification({ title: 'Recording saved', body: basename(path) })
    n.on('click', () => showInFolder(path))
    n.show()
    recorder.update({ lastFile: path })
  },
  onFinished: () => afterReview(),
  onDiscarded: () => afterReview(),
  onClosed: () => maybeQuit(),
  saveBrand: (brand) => updateSettings({ brand }).brand,
  makePicture: (req) => makeNewPicture(getSettings(), req),
  onProjectsChanged: () => tell(mainWindow, 'projects:changed')
})
setAddedMediaResolver((id) => editor.addedPath(id))

const shots = new ShotReview({
  preload: join(__dirname, '../preload/shot.js'),
  icon: ICON,
  load: (w) => loadPage(w, 'shot.html'),
  settings: getSettings,
  formats: async () => availableFormats((await detectFeatures()).codecs).image,
  onSaved: (path) => {
    const n = new Notification({ title: 'Screenshot saved', body: basename(path) })
    n.on('click', () => showInFolder(path))
    n.show()
    recorder.update({ lastShot: path })
    maybeQuit()
  },
  onClosed: () => maybeQuit()
})

// (it does not keep the app alive: when the rest of Screen Snap is closed, the guide goes too)
const howTo = new HowTo({
  preload: join(__dirname, '../preload/howto.js'),
  icon: ICON,
  load: (w) => loadPage(w, 'howto.html'),
  // (only a shortcut that works is named)
  keys: () => {
    const s = getSettings()
    return { record: hotkeyRegistered ? label(s.hotkeyRecord) : '', shot: shotHotkeyRegistered ? label(s.hotkeyShot) : '', pause: pauseHotkeyRegistered ? label(s.hotkeyPause) : '' }
  },
  show: (to) => {
    if (to.in === 'editor') return editor.showMe(to) ? '' : 'This is in the editor: open a recording first, and press this again.'
    if (recorder.getStatus().state !== 'idle') return 'Screen Snap is busy recording. Press this again when you have stopped.'
    const isNew = !mainWindow
    showMainWindow()
    const send = (): void => tell(mainWindow, 'show-me', to)
    if (isNew) mainWindow?.webContents.once('did-finish-load', () => setTimeout(send, 800))
    else send()
    return ''
  }
})

/** Hides this app's own windows (so they can't be in a picture of the screen); the returned function shows them again. */
function hideAppWindows(): () => void {
  const hidden = BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed() && w.isVisible())
  for (const w of hidden) w.hide()
  return () => {
    for (const w of hidden) if (!w.isDestroyed()) w.showInactive()
  }
}

const snapper = new Snapper({
  settings: getSettings,
  attempts: (display) => grabAttempts(display),
  choose: (mode, frozen) => chooseTarget(mode, frozen),
  countdown: (display, seconds) => runCountdown({ display, rect: display.bounds }, seconds, 'Taking a screenshot…', true),
  hideApp: hideAppWindows,
  setBusy: (busy) => {
    recorder.update(busy ? { state: 'snapping', error: undefined } : { state: 'idle' })
    if (!busy) maybeQuit()
  },
  open: (png) => shots.open(png),
  fail: (message) => {
    recorder.update({ error: message })
    showMainWindow()
  }
})

const updater = new Updater({
  auto: () => getSettings().autoUpdate,
  busy: () => {
    if (recorder.getStatus().state !== 'idle') return 'Finish your recording (or screenshot) first, then restart to update.'
    if (shots.isOpen()) return 'Save or discard the screenshot you are editing first — unsaved screenshots are not kept across a restart.'
    return editor.working()
  },
  // An open video doesn't stand in the way: the edit is kept, and it is opened again after the restart.
  prepare: async () => {
    const file = await editor.putAway()
    if (file) rememberOpen(basename(file))
  }
})
// Say so once per version, even when the app is in the background: a notice that opens Screen Snap, where a green button at the top does the rest.
let noticeFor = ''
/** (It is kept, or a click on it would come to nothing.) */
let notice: Notification | null = null
updater.on('status', (status) => {
  tell(mainWindow, 'update:status', status)
  tellOfUpdate()
})

function tellOfUpdate(): void {
  const status = updater.getStatus()
  // (not in somebody's recording; it is said as soon as that is over)
  if (!updateButton(status) || !status.latest || noticeFor === status.latest || recorder.getStatus().state !== 'idle') return
  noticeFor = status.latest
  try {
    if (!Notification.isSupported()) return
    notice = new Notification({
      title: 'A new version of Screen Snap is here',
      body: `Click here, then on the green “Update now” at the top. Your settings and recordings are kept. (Version ${status.latest})`,
      silent: false
    })
    notice.on('click', () => showMainWindow())
    notice.show()
  } catch {
    // a notice is only a convenience; the button in the app says the same
  }
}

function newestPending(): string | null {
  const [first] = listPending()
  return first ? basename(first) : null
}

function afterReview(): void {
  const next = newestPending()
  recorder.update({ pending: next })
  const file = next && resolvePending(next)
  if (file) editor.open(file)
  maybeQuit()
}

/** The recordings kept as projects, newest first, for the home panel. */
function listProjects(): ProjectEntry[] {
  const out: ProjectEntry[] = []
  for (const f of listKept()) {
    const info = readKept(f)
    let thumb = ''
    try {
      thumb = `data:image/jpeg;base64,${readFileSync(thumbFileFor(f)).toString('base64')}`
    } catch {
      // no picture (yet)
    }
    out.push({ id: basename(f), name: info.name, savedAt: info.savedAt, duration: info.duration, sizeBytes: projectSize(f), thumb })
  }
  return out
}

/** Opens a kept project in the editor, with everything as it was left. */
function openProject(id: string): { ok: boolean; reason?: string } {
  const file = resolvePending(id)
  if (!file) return { ok: false, reason: 'That project is no longer there.' }
  if (editor.isOpen() && editor.currentFile !== file) return { ok: false, reason: 'Finish or close the video you are editing first.' }
  editor.open(file)
  return { ok: true }
}

async function deleteProject(id: string): Promise<boolean> {
  const file = resolvePending(id)
  if (!file || editor.currentFile === file) return false
  const { name } = readKept(file)
  const res = await dialog.showMessageBox(mainWindow ?? undefined!, {
    type: 'warning',
    buttons: ['Delete project', 'Keep it'],
    defaultId: 1,
    cancelId: 1,
    title: 'Delete project',
    message: `Delete “${name}”?`,
    detail: 'The recording and everything you changed in it are removed from this computer. Videos you already saved stay where they are.'
  })
  if (res.response !== 0) return false
  try {
    await removeWhenFree(file)
  } catch (err) {
    keepLog('deleting a project', err)
    recorder.update({ warning: `“${name}” can’t be deleted completely right now: another program has it open. Try again in a moment.` })
    return false
  } finally {
    tell(mainWindow, 'projects:changed')
  }
  return true
}

function openReview(): void {
  // Always prefer the pending recording (the one that just finished) over whatever the editor
  // already has open — the button is labelled "Review & save" for the new recording, so it must
  // open that one even if the editor is currently showing an older project.
  const pending = recorder.getStatus().pending && resolvePending(recorder.getStatus().pending!)
  const file = pending ?? editor.currentFile
  if (file) editor.open(file)
}

function createMainWindow(): void {
  mainWindow = new BrowserWindow({
    width: PANEL_WIDTH,
    height: 640,
    useContentSize: true,
    resizable: false,
    maximizable: false,
    show: false,
    title: 'Screen Snap',
    backgroundColor: '#101216',
    autoHideMenuBar: true,
    icon: ICON,
    webPreferences: { preload: join(__dirname, '../preload/index.js') }
  })
  ownWindow(mainWindow)
  const win = mainWindow
  let appeared = false
  const appear = (): void => {
    if (appeared || win.isDestroyed()) return
    appeared = true
    if (!win.isVisible() && !panelHiddenForRecording) win.show()
  }
  win.once('ready-to-show', appear)
  // Whatever goes wrong with drawing it, a click on the shortcut must open something. (Not sooner: before its first picture the window is white.)
  setTimeout(appear, 6000)
  mainWindow.on('focus', () => updater.checkIfStale())
  mainWindow.on('close', (e) => {
    if (!quitting && recorder.getStatus().state !== 'idle') {
      e.preventDefault()
      mainWindow?.hide()
      new Notification({ title: 'Still recording', body: `Stop with ${stopHint()}.` }).show()
    }
  })
  mainWindow.on('closed', () => {
    mainWindow = null
    maybeQuit()
  })
  loadPage(mainWindow, 'index.html')
}

function showMainWindow(): void {
  if (!app.isReady()) return // still starting: the window is on its way
  if (!mainWindow) createMainWindow()
  else {
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.show()
    mainWindow.moveTop()
    mainWindow.focus()
  }
}

let relaunching = false
/** The shortcut was clicked while the app is open (or is just closing). */
function openedAgain(): void {
  const anythingLeft = BrowserWindow.getAllWindows().some((w) => !w.isDestroyed() && w.isVisible())
  if (!quitting || (anythingLeft && recorder.getStatus().state === 'idle' && !updater.isRestarting)) {
    quitting = false
    showMainWindow()
    return
  }
  // It is on its way out: it opens again as soon as it has closed (after the update, if one is about to be installed).
  if (relaunching || updater.reopenAfterQuit()) return
  relaunching = true
  app.relaunch()
}

// The hidden audio window keeps Electron's window-all-closed from firing, so quit explicitly.
function maybeQuit(): void {
  if (!mainWindow && !editor.isOpen() && !shots.isOpen() && recorder.getStatus().state === 'idle') app.quit()
}

const label = (accelerator: string): string => acceleratorLabel(accelerator, IS_MAC)

/** "Stop with Alt+Shift+R or the tray icon" — only names a shortcut that is actually registered. */
function stopHint(): string {
  return hotkeyRegistered ? `${label(getSettings().hotkeyRecord)} or the tray icon` : 'the tray icon'
}

/**
 * (Re)registers the global shortcuts from Settings. They work in any app, so the defaults avoid the ones other
 * apps use (browsers: Ctrl+Shift+R hard refresh, Ctrl+Shift+I developer tools), and either can be changed or turned off.
 */
function applyHotkeys(): void {
  globalShortcut.unregisterAll()
  const s = getSettings()
  const register = (accelerator: string, run: () => void): boolean => {
    if (!accelerator) return false
    try {
      return globalShortcut.register(accelerator, run)
    } catch {
      return false // not a valid accelerator
    }
  }
  hotkeyRegistered = register(s.hotkeyRecord, () => void toggleRecording())
  shotHotkeyRegistered = s.hotkeyShot === s.hotkeyRecord ? false : register(s.hotkeyShot, () => void toggleScreenshot())
  pauseHotkeyRegistered = [s.hotkeyRecord, s.hotkeyShot].includes(s.hotkeyPause) ? false : register(s.hotkeyPause, () => void togglePause())
  updateTray()
}

function trayImage(recording: boolean): Electron.NativeImage {
  // macOS menu bar icons are 16pt "template" images that adapt to light/dark menu bars.
  if (IS_MAC) return nativeImage.createFromPath(join(RESOURCES, recording ? 'mac/trayRec.png' : 'mac/trayTemplate.png'))
  return nativeImage.createFromPath(join(RESOURCES, recording ? 'tray-rec.png' : 'tray-idle.png'))
}

function updateTray(): void {
  if (!tray) return
  const { state } = recorder.getStatus()
  const paused = state === 'paused'
  const recording = state === 'recording' || paused
  tray.setImage(trayImage(recording))
  tray.setToolTip(paused ? 'Screen Snap — paused' : recording ? 'Screen Snap — recording' : 'Screen Snap')
  tray.setContextMenu(
    Menu.buildFromTemplate([
      ...(recording ? [{ label: paused ? 'Resume recording' : 'Pause recording', click: () => void togglePause() }] : []),
      { label: recording ? 'Stop recording' : 'Start recording', click: () => void toggleRecording() },
      { label: 'Take a screenshot', click: () => void toggleScreenshot() },
      { label: 'Show window', click: showMainWindow },
      { label: 'Open recordings folder', click: () => void openDir(getSettings().outputDir) },
      { type: 'separator' },
      { label: 'Quit', click: () => app.quit() }
    ])
  )
}

function createTray(): void {
  tray = new Tray(trayImage(false))
  if (!IS_MAC) tray.on('click', showMainWindow)
  updateTray()
}

function displayLabel(d: Display, index: number): string {
  return d.id === screen.getPrimaryDisplay().id ? `Screen ${index + 1} (main)` : `Screen ${index + 1}`
}

function physicalSize(d: Display): { width: number; height: number } {
  return { width: Math.round(d.size.width * d.scaleFactor), height: Math.round(d.size.height * d.scaleFactor) }
}

function listDisplays(): DisplayInfo[] {
  const primaryId = screen.getPrimaryDisplay().id
  return screen.getAllDisplays().map((d, i) => ({
    id: d.id,
    label: displayLabel(d, i),
    ...physicalSize(d),
    scaleFactor: d.scaleFactor,
    primary: d.id === primaryId
  }))
}

async function getCapabilities(refresh = false): Promise<Capabilities> {
  if (refresh) invalidateDxgiOutputs()
  // On macOS, only read mic names once access is granted so the app doesn't prompt at launch.
  const primeMics = !IS_MAC || systemPreferences.getMediaAccessStatus('microphone') === 'granted'
  const [features, microphones] = await Promise.all([detectFeatures(refresh), audio.listMicrophones(primeMics)])
  const displays = listDisplays()
  const formats = availableFormats(features.codecs)
  return {
    platformSupported: process.platform === 'win32' || IS_MAC || process.platform === 'linux',
    ffmpegVersion: features.version,
    ddagrab: features.ddagrab,
    displays,
    encoders: features.encoders,
    microphones,
    hotkey: hotkeyRegistered ? label(getSettings().hotkeyRecord) : null,
    shotHotkey: shotHotkeyRegistered ? label(getSettings().hotkeyShot) : null,
    pauseHotkey: pauseHotkeyRegistered ? label(getSettings().hotkeyPause) : null,
    videoFormats: formats.video,
    imageFormats: formats.image
  }
}

function toPhysical(rect: Rect): Rect {
  if (process.platform === 'win32') return screen.dipToScreenRect(null, rect)
  const f = screen.getDisplayMatching(rect).scaleFactor
  return { x: Math.round(rect.x * f), y: Math.round(rect.y * f), width: Math.round(rect.width * f), height: Math.round(rect.height * f) }
}

/**
 * Like the Snipping Tool: an overlay covers every screen. In region mode the user drags an area on
 * any screen; in whole-screen mode they click the screen they want (skipped with a single screen).
 */
async function chooseTarget(mode: CaptureMode, frozen?: Map<number, string>): Promise<Target | null> {
  const displays = screen.getAllDisplays()
  const windows = mode === 'window' ? await openWindows() : []
  if (mode === 'fullscreen' && displays.length === 1) return Promise.resolve({ display: displays[0], rect: displays[0].bounds })

  return new Promise((resolve) => {
    const cursorDisplay = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
    const overlays: { win: BrowserWindow; display: Display }[] = []
    let done = false

    const finish = (target: Target | null): void => {
      if (done) return
      done = true
      cancelSelection = null
      ipcMain.removeListener('overlay:done', onDone)
      for (const o of overlays) if (!o.win.isDestroyed()) o.win.destroy()
      resolve(target)
    }
    const onDone = (e: Electron.IpcMainEvent, result: OverlayResult): void => {
      const o = overlays.find((x) => x.win.webContents === e.sender)
      if (!o) return
      if (!result) return finish(null)
      if ('screen' in result) return finish({ display: o.display, rect: o.display.bounds })
      if ('window' in result) {
        const w = windows[result.window]
        const on = w && placeOn(w, o.display)
        if (!on) return finish(null)
        return finish({ display: o.display, rect: { x: o.display.bounds.x + on.x, y: o.display.bounds.y + on.y, width: on.width, height: on.height }, window: w.id })
      }
      const r = result.rect
      const valid = [r.x, r.y, r.width, r.height].every(Number.isFinite) && r.width >= 16 && r.height >= 16
      if (!valid) return finish(null)
      const b = o.display.bounds
      finish({ display: o.display, rect: { x: b.x + r.x, y: b.y + r.y, width: r.width, height: r.height } })
    }
    ipcMain.on('overlay:done', onDone)
    cancelSelection = () => finish(null)

    displays.forEach((d, i) => {
      const win = new BrowserWindow({
        ...d.bounds,
        frame: false,
        transparent: true,
        alwaysOnTop: true,
        skipTaskbar: true,
        resizable: false,
        movable: false,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        hasShadow: false,
        show: false,
        // macOS otherwise keeps windows below the menu bar, leaving that strip unselectable.
        enableLargerThanScreen: true,
        webPreferences: { preload: join(__dirname, '../preload/overlay.js') }
      })
      win.setAlwaysOnTop(true, 'screen-saver')
      overlays.push({ win, display: d })
      win.on('closed', () => finish(null))
      win.once('ready-to-show', () => {
        win.setBounds(d.bounds)
        if (d.id === cursorDisplay.id) {
          win.show()
          win.focus()
        } else win.showInactive()
      })
      const size = physicalSize(d)
      loadPage(win, 'overlay.html', {
        ...(frozen?.get(d.id) ? { kind: 'shot', shot: frozen.get(d.id)! } : {}),
        mode: mode === 'fullscreen' ? 'screen' : mode,
        ...(mode === 'window' ? { windows: JSON.stringify(windows.map((w, n) => ({ n, title: w.title, rect: placeOn(w, d) })).filter((w) => w.rect)) } : {}),
        label: displayLabel(d, i),
        size: `${size.width}×${size.height}`,
        active: d.id === cursorDisplay.id ? '1' : '0'
      })
    })
  })
}

/** Big 3-2-1 centred on the area being recorded. Resolves false if cancelled. */
function setCountdownNote(text: string): void {
  if (countdownWin && !countdownWin.isDestroyed()) {
    void countdownWin.webContents.executeJavaScript(
      `(() => { const n = document.getElementById('note'); if (n) { n.textContent = ${JSON.stringify(text)}; n.hidden = false } })()`
    ).catch(() => undefined)
  }
}

function runCountdown(target: Target, seconds: number, note?: string, quiet = false): Promise<boolean> {
  if (seconds <= 0) return Promise.resolve(true)
  return new Promise((resolve) => {
    const width = 320
    const height = 290
    const cx = target.rect.x + target.rect.width / 2
    const cy = target.rect.y + target.rect.height / 2
    const win = new BrowserWindow({
      x: Math.round(cx - width / 2),
      y: Math.round(cy - height / 2),
      width,
      height,
      frame: false,
      transparent: true,
      alwaysOnTop: true,
      skipTaskbar: true,
      focusable: false,
      resizable: false,
      movable: false,
      hasShadow: false,
      show: false
    })
    win.setIgnoreMouseEvents(true)
    win.setContentProtection(true)
    win.setAlwaysOnTop(true, 'screen-saver')
    countdownWin = win

    let left = seconds
    let timer: NodeJS.Timeout | null = null
    const finish = (ok: boolean): void => {
      if (timer) clearTimeout(timer)
      timer = null
      cancelCountdown = null
      if (countdownWin === win) countdownWin = null
      if (!win.isDestroyed()) win.destroy()
      resolve(ok)
    }
    cancelCountdown = () => finish(false)
    const tick = (): void => {
      if (left === 0) return finish(true)
      if (!quiet) recorder.update({ state: 'countdown', countdown: left })
      left -= 1
      timer = setTimeout(tick, 1000)
    }
    win.once('ready-to-show', () => {
      win.showInactive()
      win.setContentProtection(true) // re-apply now that the window really exists on screen
      tick()
    })
    loadPage(win, 'countdown.html', { s: String(seconds), ...(note ? { note } : {}) })
  })
}

/** Small floating timer + Stop button, excluded from the recording like the Snipping Tool's bar. */
function showBar(target: Target): void {
  closeBar()
  barTarget = target
  makeBar()
  barWatch = setInterval(lookAfterBar, 1000)
}

/** What is being recorded, for as long as there has to be a bar. */
let barTarget: Target | null = null
let barWatch: NodeJS.Timeout | null = null
/** It was really seen in the picture, and there is no other screen to put it on: the only reason to take it away. */
let barInPicture = false
let barMadeAt = 0
/** It is taken away for a quarter of a second, to look whether it is in the picture. */
let barAside = false

/**
 * Without the bar nobody sees that a recording is going on, or can stop it. So every second it is looked at whether it is really there, and it is brought back when it
 * isn't: hidden by whatever, on a screen that is gone, or crashed.
 */
function lookAfterBar(): void {
  if (!barTarget || barInPicture || barAside || Date.now() - barMadeAt < 1500) return
  if (!bar || bar.isDestroyed() || bar.webContents.isCrashed()) {
    recorder.addNote('the bar was gone: made again')
    if (bar && !bar.isDestroyed()) bar.destroy()
    makeBar()
    return
  }
  if (!onAScreen(bar.getBounds(), screen.getAllDisplays())) {
    const home = screen.getAllDisplays().find((d) => d.id === barTarget!.display.id) ?? screen.getPrimaryDisplay()
    const at = barPlacement(home, barTarget.rect, screen.getAllDisplays())
    recorder.addNote(`the bar was not on a screen (${JSON.stringify(bar.getBounds())}): put back`)
    bar.setBounds({ x: at.x, y: at.y, width: BAR_WIDTH, height: BAR_HEIGHT })
  }
  if (!bar.isVisible() || bar.isMinimized()) {
    recorder.addNote('the bar was not to be seen: shown again')
    if (bar.isMinimized()) bar.restore()
    bar.showInactive()
    bar.setContentProtection(true)
  }
  // (another program can put itself in front of everything too)
  bar.setAlwaysOnTop(true, 'screen-saver')
}

function makeBar(): void {
  const target = barTarget!
  barMadeAt = Date.now()
  const place = barPlacement(target.display, target.rect, screen.getAllDisplays())
  bar = new BrowserWindow({
    x: place.x,
    y: place.y,
    width: BAR_WIDTH,
    height: BAR_HEIGHT,
    frame: false,
    // Opaque on purpose: Windows' capture exclusion is far more dependable for ordinary windows than
    // for see-through (layered/composition-alpha) ones.
    transparent: false,
    backgroundColor: '#181b21',
    alwaysOnTop: true,
    skipTaskbar: true,
    focusable: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    hasShadow: false,
    show: false,
    webPreferences: { preload: join(__dirname, '../preload/index.js') }
  })
  bar.setContentProtection(true)
  bar.setAlwaysOnTop(true, 'screen-saver')
  if (IS_MAC) bar.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  const win = bar
  win.webContents.once('did-finish-load', () => tell(win, 'rec:status', recorder.getStatus()))
  win.once('ready-to-show', () => {
    win.showInactive()
    // With screens of different scaling Windows can put a new window on the wrong screen (the one the app is on):
    // once it is shown, put it exactly where it was meant to go, on the screen being recorded.
    const want = { x: place.x, y: place.y, width: BAR_WIDTH, height: BAR_HEIGHT }
    const settle = (): void => {
      if (win.isDestroyed()) return
      const b = win.getBounds()
      if (Math.abs(b.x - want.x) > 2 || Math.abs(b.y - want.y) > 2 || b.width !== want.width || b.height !== want.height) win.setBounds(want)
    }
    settle()
    setTimeout(settle, 250)
    // Re-apply once the window is really on screen, and again shortly after: on Windows the flag was found
    // switched off when set only at creation.
    win.setContentProtection(true)
    setTimeout(() => !win.isDestroyed() && win.setContentProtection(true), 400)
  })
  win.on('closed', () => {
    if (bar === win) bar = null
  })
  loadPage(win, 'bar.html')
}

function closeBar(): void {
  barTarget = null
  barInPicture = false
  if (barWatch) clearInterval(barWatch)
  barWatch = null
  if (bar && !bar.isDestroyed()) bar.destroy()
  bar = null
  closeSelfView()
}

/** The person's own camera, small, in a corner of the screen being recorded. Kept out of the recording like the bar is. */
let selfView: BrowserWindow | null = null

function closeSelfView(): void {
  if (selfView && !selfView.isDestroyed()) selfView.destroy()
  selfView = null
}

function showSelfView(display: Display, device: string): void {
  closeSelfView()
  const w = 256
  const h = 144
  const m = 18
  const area = display.workArea
  selfView = new BrowserWindow({
    x: area.x + area.width - w - m, y: area.y + area.height - h - m, width: w, height: h, frame: false, transparent: false, backgroundColor: '#000000',
    alwaysOnTop: true, skipTaskbar: true, focusable: false, resizable: false, minimizable: false, maximizable: false, fullscreenable: false,
    hasShadow: true, show: false, title: 'You', webPreferences: { preload: join(__dirname, '../preload/index.js'), backgroundThrottling: false }
  })
  const win = selfView
  win.setContentProtection(true)
  win.setAlwaysOnTop(true, 'screen-saver')
  if (IS_MAC) win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  win.once('ready-to-show', () => {
    win.showInactive()
    win.setContentProtection(true)
    setTimeout(() => !win.isDestroyed() && win.setContentProtection(true), 400)
  })
  win.on('closed', () => {
    if (selfView === win) selfView = null
  })
  loadPage(win, 'selfview.html', { device })
}

/**
 * Does the bar show up in a screen capture of its own area? Windows' "exclude from capture" flag isn't
 * honoured everywhere (virtual displays, some capture methods, newer macOS), so rather than trust it the app
 * grabs a frame the same way the recording will and compares it with what the bar actually looks like.
 * It samples several times because a window can take a moment to appear on screen, and stops (and calls
 * `onLeak`) when the bar is really seen: also when it is taken away for a moment the picture has to change. "Couldn't tell" is
 * no reason to take it away: a recording without a bar can't be stopped by somebody who doesn't know how.
 */
/** Ways of capturing that were tried out since the app was opened, and whether they gave a picture. */
const captureWorks = new Map<string, boolean>()
const captureKey = (a: Attempt): string => JSON.stringify([a.backend, a.dda, a.avf, a.x11Display, effectiveEncoder(a.encoder, a.quality), a.quality, a.fps])
recorder.on('attempt-failed', (a: Attempt) => captureWorks.set(captureKey(a), false))

/** The same ways of capturing, with those that give no picture on this computer put last. Each one is tried out once. */
async function workingFirst(attempts: Attempt[]): Promise<Attempt[]> {
  for (const a of attempts.length > 1 ? attempts : []) {
    const key = captureKey(a)
    if (!captureWorks.has(key)) {
      const t0 = Date.now()
      const r = await runFfmpeg(buildTryArgs(a), 4000)
      captureWorks.set(key, r.ok)
      recorder.addNote(`trying ${a.backend}/${a.encoder}: ${r.ok ? 'works' : `no picture (${lastLine(r.stderr) || 'no answer'})`} after ${Date.now() - t0} ms`)
    }
    if (captureWorks.get(key)) break
  }
  const bad = (a: Attempt): boolean => captureWorks.get(captureKey(a)) === false
  return [...attempts.filter((a) => !bad(a)), ...attempts.filter(bad)]
}

/** Displays and ways of capturing for which the bar was seen to stay out of the picture: that needn't be looked at before every recording. */
const barStaysOut = new Set<string>()

async function barLeaksIntoCapture(
  win: BrowserWindow,
  attemptsFor: (dipRect: Rect) => Promise<Attempt[]>,
  onLeak: () => void
): Promise<boolean> {
  const note = (t: string): void => recorder.addNote(`bar check: ${t}`)
  try {
    if (win.webContents.isLoading()) await new Promise<void>((r) => win.webContents.once('did-finish-load', () => r()))
    const bounds = win.getBounds()
    const attempts = (await attemptsFor(bounds)).filter(
      (a, i, all) => all.findIndex((b) => JSON.stringify([b.backend, b.dda, b.avf]) === JSON.stringify([a.backend, a.dda, a.avf])) === i
    )
    note(`bar at ${JSON.stringify(bounds)}; capture methods: ${attempts.map((a) => `${a.backend} ${JSON.stringify(a.rect)}`).join(' | ')}`)
    const known = JSON.stringify([screen.getDisplayMatching(bounds).id, captureKey(attempts[0])])
    if (barStaysOut.has(known)) {
      note('it stayed out of the picture before')
      return false
    }
    let decidedAny = false
    for (let i = 1; i <= 3; i++) {
      await new Promise((r) => setTimeout(r, 600))
      if (win.isDestroyed() || startAborted) return false
      for (const attempt of attempts) {
        const { width, height } = attempt.rect
        const before = await win.webContents.capturePage()
        const grab = await runFfmpegBinary(buildGrabArgs(attempt), 4000)
        const after = await win.webContents.capturePage()
        if (!grab.ok || grab.stdout.length < width * height * 3) {
          note(`sample ${i} ${attempt.backend}: no frame (${grab.stderr.trim().split(/\r?\n/).pop() ?? ''})`)
          continue
        }
        const results = [before, after].map((img) => {
          const size = img.getSize()
          return size.width === width && size.height === height ? compareBar(img.toBitmap(), width, height, grab.stdout) : null
        })
        note(`sample ${i} ${attempt.backend}: page ${before.getSize().width}x${before.getSize().height} vs grab ${width}x${height}; ` +
          results.map((r) => (r ? `${r.compared} px compared, ${(r.matched * 100).toFixed(0)}% match` : 'size mismatch')).join(' / '))
        if (!results.some((r) => r && r.compared >= ENOUGH)) continue
        decidedAny = true
        if (results.some((r) => r?.visible)) {
          // is it the bar, or something on the screen that looks like it? without the bar the picture has to be another one
          barAside = true
          win.hide()
          await new Promise((r) => setTimeout(r, 250))
          const without = await runFfmpegBinary(buildGrabArgs(attempt), 4000).finally(() => (barAside = false))
          if (win.isDestroyed() || startAborted) return false
          win.showInactive()
          win.setContentProtection(true)
          const same = without.ok && [before, after].some((img) => img.getSize().width === width && compareBar(img.toBitmap(), width, height, without.stdout).visible)
          if (!without.ok || same) {
            note(`something on the screen looks like the bar (sample ${i}), also without it — it stays`)
            break
          }
          note(`the bar IS visible in the capture (sample ${i}) — hiding it`)
          onLeak()
          return true
        }
        break // this capture method worked; no need to try the others this round
      }
    }
    note(decidedAny ? 'the bar never showed up in the capture — keeping it on screen' : 'could not tell — the bar stays on the screen')
    if (decidedAny) barStaysOut.add(known)
    return false
  } catch (err) {
    note(`check failed (${(err as Error).message}) — the bar stays on the screen`)
    return false
  }
}

/** The control panel is hidden while choosing and recording so it can never end up in the video. */
function hidePanel(): void {
  if (mainWindow?.isVisible()) {
    panelHiddenForRecording = true
    mainWindow.hide()
  }
}

function restorePanel(): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.setTitle('Screen Snap')
    if (mainWindow.isMinimized() && panelHiddenForRecording) mainWindow.restore()
  }
  if (panelHiddenForRecording && mainWindow && !mainWindow.isDestroyed()) mainWindow.showInactive()
  panelHiddenForRecording = false
}

function logsDir(): string {
  const dir = app.getPath('logs')
  mkdirSync(dir, { recursive: true })
  return dir
}

/** A fresh log file for one recording; only the newest 20 are kept. */
function newLogPath(stamp: string): string {
  const dir = logsDir()
  const old = readdirSync(dir)
    .filter((n) => /^recording .*\.log$/i.test(n))
    .map((n) => join(dir, n))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)
  for (const f of old.slice(19)) rmSync(f, { force: true })
  return join(dir, `recording ${stamp}.log`)
}

function lastLine(text: string): string {
  return text.trim().split(/\r?\n/).filter(Boolean).pop() ?? ''
}

function timestamp(): string {
  const d = new Date()
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`
}

async function audioConfig(s: Settings): Promise<AudioConfig> {
  let mic: string | null = s.micEnabled ? s.micDevice : null
  if (mic && mic !== 'default') {
    // Device ids can change when a headset is re-plugged; fall back to matching by name.
    const mics = await audio.listMicrophones()
    if (!mics.some((m) => m.id === mic)) mic = mics.find((m) => m.label === s.micLabel)?.id ?? mic
  }
  return { system: s.systemAudio, systemVolume: s.systemVolume, mic, micVolume: s.micVolume, noiseSuppression: s.noiseSuppression }
}

function describeAudio(started: string[]): string {
  const names = started.map((s) => (s === 'system' ? 'computer sound' : 'mic'))
  const text = names.join(' + ')
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** macOS asks for Screen Recording permission once; recording can't work until it's granted. */
async function ensureMacPermissions(s: Settings): Promise<void> {
  if (systemPreferences.getMediaAccessStatus('screen') !== 'granted') {
    // Asking for sources registers the app and shows the macOS prompt the first time.
    await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 1, height: 1 } }).catch(() => [])
    if (systemPreferences.getMediaAccessStatus('screen') !== 'granted') {
      void shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture')
      throw new Error(
        'Screen Snap needs permission to see your screen. Turn it on in System Settings › Privacy & Security › ' +
          'Screen & System Audio Recording, then quit and reopen Screen Snap.'
      )
    }
  }
  if (s.micEnabled || s.camera) await systemPreferences.askForMediaAccess('microphone')
  if (s.camera) await systemPreferences.askForMediaAccess('camera')
}

function windowsAttempts(base: Omit<Attempt, 'backend' | 'rect'>, s: Settings, display: Display, rect: Rect, ddagrab: boolean, outputs: Awaited<ReturnType<typeof dxgiOutputs>>): Attempt[] {
  const attempts: Attempt[] = []
  if (ddagrab && s.backend !== 'gdigrab') {
    const physical = toPhysical(display.bounds)
    // Only try adapters that the DXGI probe actually found — brute-forcing higher adapter indices hits
    // the Microsoft Basic Render Driver (software adapter) which creates a D3D11 device but captures
    // only duplicate frames, making it appear to succeed while producing garbage content.
    for (const { output, score } of rankOutputs(outputs, physical)) {
      if (score > 200) break
      attempts.push({
        ...base,
        backend: 'ddagrab',
        dda: { adapter: output.adapter, output: output.output },
        rect: { x: Math.max(0, rect.x - output.left), y: Math.max(0, rect.y - output.top), width: rect.width, height: rect.height }
      })
    }
  }
  attempts.push({ ...base, backend: 'gdigrab', rect })
  if (base.encoder !== 'libx264') attempts.push({ ...base, backend: 'gdigrab', rect, encoder: 'libx264' })
  return attempts
}

async function macAttempts(base: Omit<Attempt, 'backend' | 'rect'>, display: Display, dipRect: Rect): Promise<Attempt[]> {
  const [order, screens] = await Promise.all([macDisplayOrder(), avfoundationScreens()])
  const all = screen.getAllDisplays()
  const primary = screen.getPrimaryDisplay()
  // Without the helper, assume FFmpeg's order: main display first, then the rest.
  const fallback = [primary, ...all.filter((d) => d.id !== primary.id)].map((d) => d.id)
  const n = Math.max(0, (order ?? fallback).indexOf(display.id))
  const device = screens.get(n) ?? `Capture screen ${n}`
  const f = display.scaleFactor
  const rect = {
    x: Math.round((dipRect.x - display.bounds.x) * f),
    y: Math.round((dipRect.y - display.bounds.y) * f),
    width: Math.round(dipRect.width * f),
    height: Math.round(dipRect.height * f)
  }
  const attempts: Attempt[] = [
    { ...base, backend: 'avfoundation', avf: { device, pixelFormat: 'bgr0' }, rect },
    { ...base, backend: 'avfoundation', avf: { device, pixelFormat: null }, rect }
  ]
  if (base.encoder !== 'libx264') attempts.push({ ...base, backend: 'avfoundation', avf: { device, pixelFormat: null }, rect, encoder: 'libx264' })
  return attempts
}

/** Capture methods for one whole screen, best first — what a screenshot uses (the same ones recording uses). */
async function grabAttempts(display: Display): Promise<Attempt[]> {
  const s = getSettings()
  const base = {
    fps: 60, outputHeight: null, quality: 'maximum' as const, encoder: 'libx264', basicTuning: false, audio: [], showCursor: false
  }
  let list: Attempt[]
  if (IS_MAC) list = await macAttempts(base, display, display.bounds)
  else if (process.platform === 'linux') {
    list = [{ ...base, backend: 'x11grab', x11Display: process.env.DISPLAY ?? ':0', rect: toPhysical(display.bounds) }]
  } else {
    const features = await detectFeatures()
    const outputs = s.backend === 'gdigrab' ? [] : await dxgiOutputs(helperPath())
    list = windowsAttempts(base, s, display, toPhysical(display.bounds), features.ddagrab, outputs)
  }
  // The encoder doesn't matter for one picture, so drop the duplicates that only differ by it.
  return list.filter((a, i, all) => all.findIndex((b) => b.backend === a.backend && JSON.stringify(b.avf) === JSON.stringify(a.avf)) === i)
}

async function startRecording(): Promise<void> {
  if (!['win32', 'darwin', 'linux'].includes(process.platform)) throw new Error('Recording is supported on Windows and macOS only.')
  const s = getSettings()
  startAborted = false
  recorder.update({ error: undefined, warning: undefined, finishing: undefined })
  stoppedFor = undefined
  soundNote = cameraNote = ''
  recorder.update({ soundTrouble: undefined })
  const room = await roomLeft(pendingDir())
  if (room < TOO_LITTLE) throw new Error(`There is not enough room on your disk to record (${inWords(room)} left). Delete something, or saved projects you no longer need, and try again.`)
  if (IS_MAC) await ensureMacPermissions(s)

  hidePanel()
  recorder.update({ state: 'selecting' })
  const target = await chooseTarget(s.mode)
  if (!target) {
    recorder.update({ state: 'idle' })
    restorePanel()
    return
  }
  const { display, rect: dipRect } = target
  if (target.window) await bringToFront(target.window)

  // Everything slow happens before the countdown, so recording starts right after "1".
  const [features, outputs] = await Promise.all([
    detectFeatures(),
    process.platform !== 'win32' || s.backend === 'gdigrab' ? Promise.resolve([]) : dxgiOutputs(helperPath())
  ])
  const encoder = chooseEncoder(features.encoders, s.encoder, s.quality)

  let audioInputs: AudioInput[] = []
  let audioLabel: string | undefined
  let warning: string | undefined = room < GETTING_LOW ? `There is only ${inWords(room)} left on your disk. The recording stops by itself, and is saved, before it is full.` : undefined
  if (s.systemAudio || s.micEnabled) {
    try {
      const res = await audio.start(await audioConfig(s), true)
      if (res.inputs.length) {
        audioInputs = res.inputs
        audioLabel = describeAudio(res.started)
      } else await audio.stop()
      if (res.errors.length) warning = `Some audio isn't being recorded — ${res.errors.join('; ')}`
    } catch (err) {
      warning = `Recording without audio — ${(err as Error).message}`
      await audio.stop()
    }
  }

  // The camera is opened now (so it is ready the instant recording starts) but only starts recording with the screen.
  let cameraReady = false
  if (s.camera) {
    await new Promise((r) => setTimeout(r, 400)) // the panel's own preview lets go of the camera first (many cameras can only be opened by one thing)
    // The camera always records your voice with its picture (the microphone chosen for recording, or the computer's
    // default one), so picture and sound are one recording and can never drift apart.
    const camMic = (await audioConfig(s)).mic ?? 'default'
    const res = await audio.openCamera({ device: s.cameraDevice, mic: camMic })
    if (res.ok) {
      cameraReady = true
      if (res.hasAudio === false) warning = `${warning ? `${warning}\n` : ''}The camera is recording without its sound — the microphone could not be opened. Your voice will come from the screen recording instead.`
    } else warning = `${warning ? `${warning}\n` : ''}Recording without the camera — ${res.error ?? 'it could not be opened'}`
  }

  const base = {
    fps: s.fps,
    outputHeight: s.outputHeight,
    quality: s.quality,
    encoder,
    basicTuning: needsBasicTuning(features.encoders, encoder),
    audio: audioInputs,
    showCursor: s.showCursor
  }
  const attemptsFor = async (rect: Rect): Promise<Attempt[]> =>
    IS_MAC
      ? macAttempts(base, display, rect)
      : process.platform === 'linux'
        ? [process.env.SCREEN_SNAP_DEAD_SCREEN, process.env.DISPLAY ?? ':0'].flatMap((d) => (d ? [{ ...base, backend: 'x11grab' as const, x11Display: d, rect: toPhysical(rect) }] : [])) // (the first one: only in the tests)
        : windowsAttempts(base, s, display, toPhysical(rect), features.ddagrab, outputs)
  let attempts = await attemptsFor(dipRect)

  showBar(target)
  recorder.update({ state: 'countdown', countdown: undefined })
  // Which way of capturing works on this computer is found out while the countdown runs, not when the recording should already be going.
  const tried = workingFirst(attempts).then((order) => (attempts = order))
  const hideNote = `Stop with ${stopHint()}. The bar hides while recording so it can't appear in your video.`
  let barMovedAway = false
  // The timer sits on the screen being recorded. The check runs while the countdown plays; if the bar ever shows
  // up in the capture it moves to the other screen (or hides, with only one screen) so it can't be in the video.
  const check =
    bar && overlaps(bar.getBounds(), target.rect, 0)
      ? barLeaksIntoCapture(bar, async (r) => (await tried, workingFirst(await attemptsFor(r))), () => {
          const away = bar ? awayPlacement(display, screen.getAllDisplays()) : null
          if (bar && away) {
            bar.setPosition(away.x, away.y)
            barMovedAway = true
            setCountdownNote('The timer is on your other screen so it can’t appear in your video.')
          } else {
            barInPicture = true
            bar?.hide()
            setCountdownNote(hideNote)
          }
        })
      : Promise.resolve(false)

  const counted = await runCountdown(target, s.countdown)
  recorder.update({ state: 'countdown', countdown: 0 }) // ("Starting…")
  await tried
  const hideBar = await check
  if (startAborted || !counted || startAborted) {
    await audio.stop()
    if (cameraReady) await audio.stopCamera()
    closeBar()
    recorder.update({ state: 'idle', countdown: undefined })
    restorePanel()
    return
  }
  if (hideBar && !barMovedAway) {
    bar?.hide()
    // then there is at least something in the taskbar to stop it with
    if (process.platform !== 'linux' && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setTitle('Recording: click here to stop')
      mainWindow.minimize()
    }
  }
  // Capture starts now. The timer only starts when the first picture is really there (the state is 'recording' then).
  recorder.update({ state: 'countdown', countdown: 0 })

  try {
    const stamp = timestamp()
    const finalPath = join(pendingDir(), `Recording ${stamp}.mp4`)
    const clockAtLaunch = audioInputs.length > 0
    // With sound, the screen recording's clock starts as it is launched: start the camera with it. Without, it starts at the first picture.
    const startCamera = (): Promise<void> =>
      audio.startCamera(cameraRawFor(finalPath)).then(
        (startedAt) => {
          cameraSession = { startedAt, clockAtLaunch, stopping: null, screenStart: 0, rawPath: cameraRawFor(finalPath), videoPath: cameraFileFor(finalPath) }
          recorder.alongside = cameraAlongside(clockAtLaunch)
          recorder.update({ camera: true })
          showSelfView(display, s.cameraDevice)
        },
        (err: Error) => {
          warning = `${warning ? `${warning}\n` : ''}Recording without the camera — ${err.message}`
          void audio.stopCamera()
        }
      )
    // With sound, the screen recording's clock starts the moment FFmpeg connects to the sound pipes: the camera starts then.
    if (s.autoZoom || s.clickRings || s.showKeys || s.clickNames) {
      clickArea = toPhysical(dipRect)
      recorder.update({ zooms: 0 })
      clicks.start(onOwnControls, (t) => recorder.addNote(t), { keys: s.showKeys, names: s.clickNames, zoom: s.autoZoom, bar: windowNumber(bar) }, (zooms) => recorder.update({ zooms }))
    }
    if (cameraReady && clockAtLaunch) {
      const connected = audio.nextConnect(20000)
      await Promise.all([recorder.start(attempts, finalPath, newLogPath(stamp)), connected.then(() => startCamera())])
    }
    else {
      await recorder.start(attempts, finalPath, newLogPath(stamp))
      if (cameraReady) await startCamera()
    }
    noteCameraStart(finalPath)
  } catch (err) {
    clicks.stop()
    clickArea = null
    await audio.stop()
    if (cameraReady) await audio.stopCamera()
    // (the screen was never recorded, so there is nothing its picture belongs to)
    if (cameraSession) gone((cameraSession as CameraSession).rawPath)
    cameraSession = null
    recorder.alongside = null
    throw err
  }
  recorder.update({ audio: audioLabel, warning, countdown: undefined })
  // Stop was pressed while it was starting. Nobody knows whether that was a "no" or a very short recording: so there is one, to keep or to throw away.
  if (startAborted) await recorder.stop()
}

/** Why the app stopped the recording by itself. */
let stoppedFor: string | undefined
let lookedAtRoom = 0
/** A full disk would cut the recording off, and there would be no room to finish it. So it is stopped before that. */
async function watchRoom(): Promise<void> {
  if (Date.now() - lookedAtRoom < 5000) return
  lookedAtRoom = Date.now()
  const room = await roomLeft(pendingDir())
  if (room >= TOO_LITTLE || recorder.getStatus().state !== 'recording') return
  stoppedFor = `Your disk is almost full (${inWords(room)} left), so the recording was stopped and saved. Make some room before you record again.`
  await recorder.stop()
}

/** When Windows takes the screen away for a while, the camera waits together with the picture, and goes on at the same moment. */
const cameraAlongside = (clockAtLaunch: boolean): Alongside => ({
  pause: () => audio.pauseCamera(),
  works: async (a) => (await runFfmpeg(buildTryArgs(a), 4000)).ok,
  goOn: async (launched) => {
    if (clockAtLaunch) {
      // (as after a pause: the new piece's clock starts when FFmpeg connects to the sound)
      let failed = false
      const connected = audio.nextConnect(20000).then((yes) => (yes && !failed ? audio.resumeCamera() : undefined))
      await launched.then(() => connected, () => {
        failed = true
        return audio.pauseCamera()
      })
    } else await launched.then(() => audio.resumeCamera(), () => undefined)
  },
  finish: (file, ok) => finishCameraFor(file, ok)
})

/** Notices the clicks while recording; `clickArea` = the part of the desktop being recorded (null = clicks aren't wanted). */
const clicks = new ClickWatcher()
let clickArea: Rect | null = null

/** The number Windows has for a window ('0': there is none). */
function windowNumber(w: BrowserWindow | null): string {
  try {
    return process.platform === 'win32' && w && !w.isDestroyed() ? w.getNativeWindowHandle().readBigInt64LE().toString() : '0'
  } catch {
    return '0'
  }
}

/** The bar and the camera window aren't in the video, so a click on them isn't either. */
function onOwnControls(x: number, y: number): boolean {
  try {
    const p = process.platform === 'win32' ? screen.screenToDipPoint({ x, y }) : { x, y }
    return [bar, selfView].some((w) => {
      if (!w || w.isDestroyed() || !w.isVisible()) return false
      const b = w.getBounds()
      return p.x >= b.x && p.x < b.x + b.width && p.y >= b.y && p.y < b.y + b.height
    })
  } catch {
    return false
  }
}

/** Writes down where the person clicked, next to the recording. Without it the recording is just as good, so it never gets in the way. */
function keepClicks(file: string, info: RecordedInfo): void {
  const area = clickArea
  const raw = clicks.stop()
  clickArea = null
  if (!area || !info.ok) return
  try {
    const spots = videoClicks(clicks.spots(), info.stretches, area).map((k) => ({ ...k, zoom: true as const }))
    const list = [...videoClicks(raw, info.stretches, area), ...spots].sort((a, b) => a.t - b.t)
    if (list.length) writeSafely(clicksFileFor(file), JSON.stringify(list))
    const s = getSettings()
    const keys = videoKeys(clicks.keys(), info.stretches, [s.hotkeyRecord, s.hotkeyShot, s.hotkeyPause])
    if (keys.length) writeSafely(keysFileFor(file), JSON.stringify(keys))
  } catch {
    // no zooms then
  }
}

async function toggleRecording(): Promise<void> {
  const { state } = recorder.getStatus()
  if (state === 'recording' || state === 'paused') return recorder.stop()
  if (state === 'countdown') {
    startAborted = true // also covers the moment before the countdown window exists
    return cancelCountdown?.()
  }
  if (state === 'selecting') {
    startAborted = true // (also when the choice has been made, and the sound and the camera are being opened)
    return cancelSelection?.()
  }
  if (state !== 'idle') return
  try {
    await startRecording()
  } catch (err) {
    void audio.stop()
    closeBar()
    panelHiddenForRecording = false
    recorder.update({ state: 'idle', countdown: undefined, error: (err as Error).message })
    showMainWindow()
  }
}

/** Pauses a recording that is running, or carries on a paused one from the same point. */
async function togglePause(): Promise<void> {
  const { state, resuming } = recorder.getStatus()
  const cam = cameraSession
  if (state === 'recording') {
    await Promise.all([recorder.pause(), cam ? audio.pauseCamera() : undefined])
    return
  }
  if (state === 'paused' && !resuming) {
    if (cam?.clockAtLaunch) {
      // the new piece's clock starts when FFmpeg connects to the sound pipes (not when Resume is pressed: starting FFmpeg can take seconds)
      const connected = audio.nextConnect(20000)
      await Promise.all([recorder.resume(), connected.then(() => audio.resumeCamera())])
    }
    else {
      await recorder.resume()
      if (cam) await audio.resumeCamera()
    }
  }
}

/** Starts a screenshot, or cancels one that is still waiting (countdown / choosing the area). */
async function toggleScreenshot(): Promise<void> {
  if (snapper.busy) {
    cancelCountdown?.()
    cancelSelection?.()
    return
  }
  if (recorder.getStatus().state !== 'idle') return
  if (IS_MAC && systemPreferences.getMediaAccessStatus('screen') !== 'granted') {
    try {
      await ensureMacPermissions({ ...getSettings(), micEnabled: false })
    } catch (err) {
      recorder.update({ error: (err as Error).message })
      showMainWindow()
      return
    }
  }
  recorder.update({ error: undefined })
  await snapper.run()
}

/** Opens a folder of the person's; when it can't be (it is on a drive that isn't connected), that is said. */
async function openDir(dir: string): Promise<void> {
  let trouble = ''
  try {
    mkdirSync(dir, { recursive: true })
    trouble = await openPath(dir)
  } catch (err) {
    trouble = (err as Error).message
  }
  if (trouble) recorder.update({ error: fileTrouble(trouble, join(dir, 'x')).replace(/ Choose “Save as”.*$/, ' You can choose another folder in Settings.') })
}

function registerIpc(): void {
  howTo.register()
  const aiChanged = (): void => {
    for (const w of BrowserWindow.getAllWindows()) tell(w, 'ai:changed')
  }
  registerAiIpc(ipcMain, getSettings, aiChanged)
  registerBackgrounds(ipcMain, (page) => editor.folderOf(page))
  registerPerson(ipcMain)
  registerSharing(ipcMain, new Sharing(join(app.getPath('userData'), 'share-keys.json'), cipher), (page, path) => editor.maySend(page, path))
  ipcMain.handle('ai:open-settings', () => {
    showMainWindow()
    const page = mainWindow?.webContents
    if (page?.isLoading()) page.once('did-finish-load', () => page.send('ai:show-settings'))
    else page?.send('ai:show-settings')
  })
  ipcMain.handle('caps:get', (_e, refresh?: boolean) => getCapabilities(Boolean(refresh)))
  ipcMain.handle('settings:get', () => getSettings())
  ipcMain.handle('settings:set', async (_e, patch: Partial<Settings>) => {
    if (IS_MAC && patch.micEnabled && systemPreferences.getMediaAccessStatus('microphone') !== 'granted') {
      if (await systemPreferences.askForMediaAccess('microphone')) tell(mainWindow, 'caps:changed')
    }
    const updated = updateSettings(patch)
    if (patch.aiEnabled === false) stopAi()
    if (Object.keys(patch).some((k) => k.startsWith('ai'))) aiChanged()
    if (patch.autoUpdate === true) void updater.check()
    if ('hotkeyRecord' in patch || 'hotkeyShot' in patch || 'hotkeyPause' in patch) {
      applyHotkeys()
      tell(mainWindow, 'caps:changed')
    }
    return updated
  })
  ipcMain.handle('settings:chooseDir', async () => {
    const res = await dialog.showOpenDialog(mainWindow!, {
      defaultPath: getSettings().outputDir,
      properties: ['openDirectory', 'createDirectory']
    })
    return res.canceled ? getSettings() : updateSettings({ outputDir: res.filePaths[0] })
  })
  ipcMain.handle('settings:chooseShotDir', async () => {
    const res = await dialog.showOpenDialog(mainWindow!, { defaultPath: getSettings().shotDir, properties: ['openDirectory', 'createDirectory'] })
    return res.canceled ? null : res.filePaths[0]
  })
  ipcMain.handle('shell:openShotDir', () => openDir(getSettings().shotDir))
  ipcMain.handle('update:status', () => updater.getStatus())
  ipcMain.handle('update:check', () => updater.check())
  ipcMain.handle('update:download', () => updater.download())
  ipcMain.handle('update:install', () => updater.install())
  ipcMain.handle('rec:toggle', () => toggleRecording())
  ipcMain.handle('rec:pause', () => togglePause())
  ipcMain.handle('shot:take', () => toggleScreenshot())
  ipcMain.handle('rec:status', () => recorder.getStatus())
  ipcMain.handle('rec:review', () => openReview())
  ipcMain.handle('projects:list', () => listProjects())
  ipcMain.handle('projects:open', (_e, id: string) => openProject(id))
  ipcMain.handle('projects:delete', (_e, id: string) => deleteProject(id))
  ipcMain.handle('window:fit', (e, height: number) => {
    if (!mainWindow || e.sender !== mainWindow.webContents || !Number.isFinite(height)) return
    // Grow/shrink with the content (e.g. when Settings opens), but stay comfortably inside the screen (the panel scrolls when there is more).
    const area = screen.getDisplayMatching(mainWindow.getBounds()).workArea
    mainWindow.setContentSize(PANEL_WIDTH, Math.round(Math.min(Math.max(height, 320), Math.floor(area.height * 0.86))))
    // and if it grew past the bottom of the screen (or sits above the top), move it back into view
    const b = mainWindow.getBounds()
    const y = Math.min(Math.max(b.y, area.y), Math.max(area.y, area.y + area.height - b.height))
    if (y !== b.y) mainWindow.setPosition(b.x, y)
  })
  ipcMain.handle('camera:list', () => audio.listCameras())
  ipcMain.handle('audio:test', async (_e, on: boolean) => {
    if (recorder.getStatus().state !== 'idle') return []
    if (!on) {
      await audio.stop()
      return []
    }
    const res = await audio.start(await audioConfig(getSettings()), false)
    return res.errors
  })
  ipcMain.handle('shell:openDir', () => openDir(getSettings().outputDir))
  ipcMain.handle('shell:openLogs', () => openPath(logsDir()))
  ipcMain.handle('shell:showLast', () => {
    const f = recorder.getStatus().lastFile
    if (f) showInFolder(f)
  })
  ipcMain.handle('shell:showLastShot', () => {
    const f = recorder.getStatus().lastShot
    if (f) showInFolder(f)
  })
  ipcMain.handle('shell:openLastShot', async () => {
    const f = recorder.getStatus().lastShot
    if (f) await openPath(f)
  })
  ipcMain.handle('shell:playLast', async () => {
    const f = recorder.getStatus().lastFile
    if (f) await openPath(f)
  })
}

recorder.on('status', (status) => {
  keepOut('recording', status.state !== 'idle')
  stayAwake('recording', status.state === 'recording' || status.state === 'countdown' ? 'screen' : status.state === 'saving' || status.interrupted ? 'computer' : null)
  if (status.state === 'idle') tellOfUpdate()
  if (status.state === 'recording' || status.state === 'paused') clicks.pause(status.state === 'paused')
  if (status.state === 'recording') void watchRoom()
  if (status.state === 'saving') {
    const seen = clicks.stop()
    if (clickArea) recorder.addNote(`clicks noticed: ${seen.filter((k) => !k.up).length}; to zoom in on: ${clicks.spots().length}; sound connected at ${audio.firstConnectAt ? new Date(audio.connectAfter(recorder.firstSpawnAt)).toISOString() : '-'}`)
    closeSelfView()
  }
  if (status.state === 'saving' && cameraSession && !cameraSession.stopping) cameraSession.stopping = stopCameraAndConvert(cameraSession)
  tell(mainWindow, 'rec:status', status)
  tell(bar, 'rec:status', status)
  updateTray()
})

/** Stops the camera, and while the screen recording is still being finished, turns its picture into a normal video. */
async function stopCameraAndConvert(cam: CameraSession): Promise<boolean> {
  await audio.stopCamera()
  return convertCamera(cam.rawPath, cam.videoPath, getSettings().fps, (t) => recorder.addNote(t), sayHowFar(recorder.getStatus().elapsed))
}

/** Says how far the camera is, when it takes longer than a moment. */
function sayHowFar(length: number): (seconds: number) => void {
  const began = Date.now()
  let last = -1
  return (seconds) => {
    const percent = Math.min(99, Math.floor((seconds / Math.max(1, length)) * 100))
    if (percent <= last || Date.now() - began < 1500) return
    last = percent
    recorder.update({ finishing: `your camera ${percent}%` })
  }
}

/** Writes down when the camera and the screen began, so that they can still be put together when the computer goes off during the recording. */
function noteCameraStart(file: string): void {
  const cam = cameraSession
  if (!cam) return
  cam.screenStart = cam.clockAtLaunch ? audio.connectAfter(recorder.firstSpawnAt) || recorder.firstSpawnAt : recorder.firstFrameAt
  try {
    writeSafely(cameraStartFor(file), JSON.stringify({ cameraStart: cam.startedAt, screenStart: cam.screenStart, background: backgroundNow() } satisfies CameraStart))
  } catch {
    // (then it goes by the voice)
  }
}

const backgroundNow = (): Settings['cameraBackground'] => (getSettings().offerBackground ? getSettings().cameraBackground : AS_IT_IS)
const NO_CAMERA = 'The camera picture could not be put together, so the video has the screen only.'

/** Puts the camera's own recording aside, for by hand: whatever goes wrong with it, only the person throws it away. */
function cameraAside(raw: string, video: string): string {
  gone(video)
  setAside([raw])
  const kept = `${raw}.damaged`
  return existsSync(kept) ? `${NO_CAMERA} What the camera recorded has been kept: ${kept}` : NO_CAMERA
}

/** Once the screen recording is made: works out how the camera lines up with it and keeps a note of that next to it. */
async function finishCameraFor(file: string, ok: boolean): Promise<void> {
  const cam = cameraSession
  cameraSession = null
  if (!cam) return
  const start = readCameraStart(cameraStartFor(file)) ?? { cameraStart: cam.startedAt, screenStart: cam.screenStart || recorder.firstFrameAt, background: backgroundNow() }
  const converted = await (cam.stopping ?? stopCameraAndConvert(cam))
  recorder.update({ camera: false, finishing: undefined })
  if (!ok) {
    cameraAside(cam.rawPath, cam.videoPath)
    gone(cameraStartFor(file))
    return
  }
  if (!(await lineUpCamera(file, converted, start))) recorder.update({ warning: cameraAside(cam.rawPath, cam.videoPath) })
}

/** The camera's video is there: finds out how it fits the recording, and only then lets go of what the camera itself recorded. */
async function lineUpCamera(file: string, converted: boolean, start: CameraStart): Promise<boolean> {
  const raw = cameraRawFor(file)
  const result = converted ? await alignCamera({ raw, video: cameraFileFor(file), screen: file, cameraStart: start.cameraStart, screenStart: start.screenStart, note: (t) => recorder.addNote(t) }) : null
  if (!result) return false
  writeCameraInfo(cameraInfoFor(file), result, cleanBackground(start.background))
  gone(raw)
  gone(cameraStartFor(file))
  return true
}

/** The app was closed, or the computer went off, before the camera of a recording was put together with it: that is done now. */
async function recoverCameras(files: string[]): Promise<void> {
  for (const file of files) {
    // (without the recording it belongs to there is nothing to put it with)
    if (!existsSync(file) || !existsSync(cameraRawFor(file)) || existsSync(cameraInfoFor(file))) continue
    try {
      const raw = cameraRawFor(file)
      if (statSync(raw).size < 1024) {
        gone(raw)
        continue
      }
      const converted = await convertCamera(raw, cameraFileFor(file), getSettings().fps)
      const start = readCameraStart(cameraStartFor(file)) ?? { cameraStart: 0, screenStart: 0, background: AS_IT_IS }
      if (!(await lineUpCamera(file, converted, start))) cameraAside(raw, cameraFileFor(file))
    } catch (err) {
      keepLog('camera', err) // (a file that is still in use: at the next start then)
    }
  }
}

recorder.on('recorded', (file: string, info: RecordedInfo) => {
  try {
    afterRecording(file, info)
  } catch (err) {
    keepLog('after a recording', err)
    recorder.update({ pending: newestPending(), error: 'The recording was saved, but Screen Snap could not open it. Click “Review & save”.' })
    showMainWindow()
  }
})

function afterRecording(file: string, info: RecordedInfo): void {
  keepClicks(file, info)
  recorder.alongside = null
  cameraSession = null
  void audio.stop()
  closeBar()
  restorePanel()
  // Never open the review window on a recording that doesn't play — say what went wrong instead.
  if (info.unfinished) {
    recorder.update({ pending: newestPending(), error: `The recording could not be finished: ${info.reason ?? ''}\nNothing is lost: it is still there. Make some room on your disk if it is full, then close Screen Snap and open it again, and it is put together.\nFull details: ${info.log}` })
    showMainWindow()
    return
  }
  if (!info.ok) {
    setAside([file, ...segmentsOf(file)])
    const [kept] = damagedOf(file)
    const reason = lastLine(info.stderr)
    recorder.update({
      pending: newestPending(),
      error: `The recording failed: ${info.reason ?? 'no video was captured.'}${reason ? `\nFFmpeg said: ${reason}` : ''}${kept ? `\nWhat was captured has been kept: ${kept}` : ''}\nFull details: ${info.log}`
    })
    showMainWindow()
    return
  }
  const say = [stoppedFor, info.note, soundNote, cameraNote, recorder.getStatus().warning?.startsWith(NO_CAMERA) ? recorder.getStatus().warning : ''].filter(Boolean).join('\n')
  recorder.update({ pending: basename(file), ...(say ? { warning: say } : {}) })
  // Always open the editor for the new recording — the person just stopped recording and expects
  // to review it. If the editor was open with an older project, switch it to the new recording.
  editor.open(file)
}

/** What to say when the recording is done, about sound that was missing for a while. */
let soundNote = ''
/** And about the camera. */
let cameraNote = ''
const CAMERA_GONE = 'Your camera is gone: it was unplugged, or another program took it. The recording of your screen goes on without it.'
audio.on('silent', (seconds: number) => recorder.addNote(`sound: none came for ${seconds.toFixed(1)}s, so there is silence instead`))
audio.on('unlocked', () => recorder.addNote('sound: Windows didn’t let us close it to other people on this computer'))
audio.on('trouble', (t: SoundTrouble) => {
  const { state, elapsed } = recorder.getStatus()
  if (state !== 'recording' && state !== 'paused') return
  const at = `${Math.floor(elapsed / 60)}:${String(Math.floor(elapsed % 60)).padStart(2, '0')}`
  if (t.source === 'camera') {
    recorder.addNote(`camera gone at ${at}`)
    cameraNote = `Your camera was gone at ${at}, so the rest of this video has no picture of you.`
    recorder.update({ warning: CAMERA_GONE, soundTrouble: 'no camera' })
    return
  }
  const mic = t.source === 'mic'
  const said = {
    gone: mic ? 'Your microphone is gone: it was unplugged, or its battery is empty. The recording goes on without your voice until it is back.' : 'The sound of the computer can’t be recorded right now. The recording goes on without it until it is back.',
    instead: `Your microphone is gone: it was unplugged, or its battery is empty. The recording goes on with “${t.device || 'another microphone'}”.`,
    back: ''
  }[t.state]
  recorder.addNote(`sound at ${at}: ${t.source} ${t.state} ${t.device}`)
  if (t.state === 'gone') soundNote = `${mic ? 'Your microphone was' : 'The sound of the computer was'} gone at ${at}, so a part of this video has no ${mic ? 'voice' : 'computer sound'}.`
  if (t.state === 'instead') soundNote = `Your microphone was gone at ${at}. From there the video has the sound of “${t.device || 'another microphone'}”.`
  recorder.update({ warning: said || (cameraNote ? CAMERA_GONE : undefined), soundTrouble: { gone: mic ? 'no mic' : 'no sound', instead: 'other mic', back: cameraNote ? 'no camera' : undefined }[t.state] })
})

audio.on('levels', (levels) => tell(mainWindow, 'audio:levels', levels))

app.on('second-instance', openedAgain)
app.on('activate', showMainWindow)

app.on('before-quit', (e) => {
  quitting = true
  const { state } = recorder.getStatus()
  clicks.stop()
  if (state === 'recording' || state === 'paused' || state === 'saving') {
    e.preventDefault()
    void recorder.stop().then(() => app.quit())
  }
})

app.on('will-quit', () => globalShortcut.unregisterAll())

// A window that breaks down (no memory left, a driver) would stay there empty. It is loaded again: the editor has everything that was changed until a second before.
// (The hidden one with the sound sees to itself, see audio.ts.)
const broke: number[] = []
app.on('render-process-gone', (_e, page, why) => {
  if (why.reason === 'clean-exit' || page.isDestroyed()) return
  const url = page.getURL()
  keepLog('window', `${url.split('/').pop()?.split('?')[0]}: ${why.reason} (${why.exitCode})`)
  while (broke.length && broke[0] < Date.now() - 60_000) broke.shift()
  if (url.includes('audio.html') || broke.push(Date.now()) > 4) return
  setTimeout(() => !page.isDestroyed() && page.reload(), 300)
})

void app.whenReady().then(async () => {
  if (!isFirst) return
  if (process.platform === 'win32') app.setAppUserModelId('com.shaunownhouse.screensnap')
  guardSession() // (without this nothing may be shown at all)
  step('settings of the old name', migrateFromOldName)
  step('old pictures', clearShotTmp)
  step('leftovers', clearLeftovers)
  step('videos', handleMediaProtocol)
  registerIpc()
  step('shortcuts', applyHotkeys)
  const notifyDisplays = (): void => {
    invalidateDxgiOutputs()
    tell(mainWindow, 'caps:changed')
  }
  screen.on('display-added', notifyDisplays)
  screen.on('display-removed', notifyDisplays)
  screen.on('display-metrics-changed', notifyDisplays)

  // The window comes first. Looking through the recordings can take a while when there are many, and with nothing on screen people click again.
  let waiting: string[] = []
  let cameras: string[] = []
  const AGAIN = 'Your last recording was cut off. Nothing is lost: it is being put together again, and appears here in a moment.'
  step('recordings', () => {
    waiting = listPending()
    cameras = cameraLeft()
    if (cutOff()) recorder.update({ warning: AGAIN })
  })
  createMainWindow()
  step('tray', createTray)
  step('updates', () => updater.start())
  // (the internet takes a moment to be back)
  powerMonitor.on('resume', () => setTimeout(() => updater.checkIfStale(), 10_000))
  void detectFeatures()
  void dxgiOutputs(helperPath())
  const reopen = takeReopen()
  const reopenPath = reopen && resolvePending(reopen)
  if (reopenPath) editor.open(reopenPath)

  const size = (files: string[]): number => files.reduce((n, f) => n + statSync(f).size, 0)
  await recoverInterrupted(
    async (i, o) => (await runFfmpeg(buildRemuxArgs(i, o), patience(size([i])))).ok,
    async (inputs, o) => {
      const list = joinListFor(o)
      writeFileSync(list, concatList(inputs))
      if ((await runFfmpeg(buildConcatArgs(list, o), patience(size(inputs)))).ok && (await checkStructure(o)).ok) return true
      // (as when a recording is stopped: when they don't fit together as they are, they are made anew)
      const sound = (await probeMedia(inputs[0]))?.hasAudio ?? false
      return (await runFfmpeg(buildJoinReencodeArgs(inputs, o, sound, 'maximum'), 6 * 60 * 60 * 1000)).ok && (await checkStructure(o)).ok
    },
    async (f) => (await checkStructure(f)).meta?.duration ?? 0
  ).catch((err) => keepLog('recordings that were cut off', err))
  await recoverCameras(cameras).catch((err) => keepLog('cameras', err))
  if (recorder.getStatus().warning === AGAIN) recorder.update({ warning: undefined })
  // Recordings that can't be opened would only get in the way, so they are set aside: only when FFmpeg really looked and found no video, and
  // never deleted. (Only what was there when the app started: a recording made since then may still be being written.)
  for (const f of waiting) {
    if (!existsSync(f)) continue
    if (editor.currentFile === f) continue
    const verdict = await checkStructure(f)
    if (!verdict.ok && !verdict.unsure && editor.currentFile !== f) {
      setAside([f])
      if (recorder.getStatus().pending === basename(f)) recorder.update({ pending: newestPending() })
    }
  }
  if (!recorder.getStatus().pending) recorder.update({ pending: newestPending() })
})
