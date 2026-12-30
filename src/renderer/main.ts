import { BackgroundChoice } from './cutout/choice.ts'
import { LiveCutout } from './cutout/live.ts'
import { AS_IT_IS } from '../shared/cutout.ts'
import { showMe } from './show-me.ts'
import { IMAGE_FORMATS, VIDEO_FORMATS } from '../shared/formats.ts'
import { acceleratorFromKey, acceleratorLabel } from '../shared/hotkeys.ts'
import { aiSummary, renderAi, setupAi } from './ai-settings.ts'
import { updateButton, updateLine, updateWaiting, type UpdateStatus } from '../shared/updates.ts'
import type { AudioLevels, Capabilities, RecordingStatus, Settings } from '../shared/types.ts'

const api = window.api
const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T

const el = {
  app: $('app'),
  chip: $('chip'),
  banner: $('banner'),
  bannerWrap: $('banner-wrap'),
  warning: $('warning'),
  pending: $('pending'),
  pendingName: $('pending-name'),
  projects: $('projects'),
  projectList: $('project-list'),
  projectsFold: $('projects-fold'),
  projectsBody: $('projects-body'),
  projectsCount: $('projects-count'),
  keepProjects: $<HTMLInputElement>('keep-projects'),
  keepHint: $('keep-hint'),
  idleView: $('idle-view'),
  recView: $('rec-view'),
  quick: $('quick'),
  record: $<HTMLButtonElement>('record'),
  recordLabel: $('record-label'),
  hotkeyHint: $('hotkey-hint'),
  timer: $('timer'),
  recMeta: $('rec-meta'),
  recMeters: $('rec-meters'),
  recWarn: $('rec-warn'),
  last: $('last'),
  lastName: $('last-name'),
  settingsToggle: $<HTMLButtonElement>('settings-toggle'),
  settingsBody: $('settings-body'),
  settingsSummary: $('settings-summary'),
  modeHint: $('mode-hint'),
  countdown: $<HTMLSelectElement>('countdown'),
  pillSystem: $<HTMLButtonElement>('pill-system'),
  pillMic: $<HTMLButtonElement>('pill-mic'),
  pillCamera: $<HTMLButtonElement>('pill-camera'),
  cameraRow: $('camera-row'),
  camPreview: $<HTMLVideoElement>('cam-preview'),
  camLive: $('cam-live'),
  camNone: $('cam-none'),
  cameraSelect: $<HTMLSelectElement>('camera-select'),
  cameraHint: $('camera-hint'),
  resolution: $<HTMLSelectElement>('resolution'),
  resHint: $('res-hint'),
  quality: $<HTMLSelectElement>('quality'),
  qualityHint: $('quality-hint'),
  fpsHint: $('fps-hint'),
  encoder: $<HTMLSelectElement>('encoder'),
  cursor: $<HTMLInputElement>('cursor'),
  autoZoom: $<HTMLInputElement>('auto-zoom'),
  clickRings: $<HTMLInputElement>('click-rings'),
  showKeys: $<HTMLInputElement>('show-keys'),
  clickNames: $<HTMLInputElement>('click-names'),
  outdir: $('outdir'),
  systemSource: $('system-source'),
  systemState: $('system-state'),
  systemVolume: $<HTMLInputElement>('system-volume'),
  systemVolumeLabel: $('system-volume-label'),
  micSource: $('mic-source'),
  micState: $('mic-state'),
  mic: $<HTMLSelectElement>('mic'),
  micVolume: $<HTMLInputElement>('mic-volume'),
  micVolumeLabel: $('mic-volume-label'),
  noise: $<HTMLInputElement>('noise'),
  testAudio: $<HTMLButtonElement>('test-audio'),
  audioHint: $('audio-hint'),
  tabs: $('tabs'),
  tabRecord: $<HTMLButtonElement>('tab-record'),
  tabShot: $<HTMLButtonElement>('tab-shot'),
  heroRecord: $('hero-record'),
  heroShot: $('hero-shot'),
  shoot: $<HTMLButtonElement>('shoot'),
  shotLabel: $('shot-label'),
  shotHotkeyHint: $('shot-hotkey-hint'),
  shotModeHint: $('shot-mode-hint'),
  lastShot: $('last-shot'),
  lastShotName: $('last-shot-name'),
  settingsWrap: $('settings-wrap'),
  fade: $('fade'),
  jump: $('jump'),
  videoFormat: $<HTMLSelectElement>('video-format'),
  videoFormatHint: $('video-format-hint'),
  shotFormat: $<HTMLSelectElement>('shot-format'),
  shotFormatHint: $('shot-format-hint'),
  shotdir: $('shotdir'),
  shotClipboard: $<HTMLInputElement>('shot-clipboard'),
  shotCursor: $<HTMLInputElement>('shot-cursor'),
  keyRecord: $<HTMLButtonElement>('key-record'),
  keyShot: $<HTMLButtonElement>('key-shot'),
  keyPause: $<HTMLButtonElement>('key-pause'),
  pauseBtn: $<HTMLButtonElement>('pause'),
  pauseText: $('pause-text'),
  pauseIcon: $('pause-icon'),
  keyHint: $('key-hint'),
  updateAction: $<HTMLButtonElement>('update-action'),
  updateLine: $('update-line'),
  updateCheck: $<HTMLButtonElement>('update-check'),
  updateNow: $<HTMLButtonElement>('update-now'),
  updateHint: $('update-hint'),
  updateAuto: $<HTMLInputElement>('update-auto'),
  appVersion: $('app-version')
}

const IS_MAC = /Mac/i.test(navigator.platform)

const QUALITY_SHORT: Record<Settings['quality'], string> = {
  maximum: 'Maximum',
  veryhigh: 'Very high',
  high: 'High',
  studio: 'Studio 4:4:4',
  lossless: 'Lossless'
}

let settings: Settings
let caps: Capabilities | null = null
let status: RecordingStatus | null = null
let testing = false
let update: UpdateStatus | null = null
let tab: 'record' | 'shot' = 'record'

function prefGet(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function prefSet(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    // Preference only; nothing to do.
  }
}

function option(value: string, label: string): HTMLOptionElement {
  const o = document.createElement('option')
  o.value = value
  o.textContent = label
  return o
}

function formatTime(seconds: number): string {
  const s = Math.floor(seconds)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${pad(m)}:${pad(s % 60)}`
}

function formatBytes(b: number): string {
  if (b < 1024 ** 2) return `${(b / 1024).toFixed(0)} KB`
  if (b < 1024 ** 3) return `${(b / 1024 ** 2).toFixed(1)} MB`
  return `${(b / 1024 ** 3).toFixed(2)} GB`
}

const AUDIO_KEYS: (keyof Settings)[] = ['systemAudio', 'micEnabled', 'micDevice', 'noiseSuppression', 'systemVolume', 'micVolume']

async function save(patch: Partial<Settings>): Promise<void> {
  settings = await api.setSettings(patch)
  renderSettings()
  if (testing && AUDIO_KEYS.some((k) => k in patch)) void runAudioTest(true)
}

/** Settings, or the saved projects, has the window to itself while it is open (.in-settings and .in-projects in styles.css); null: the start window. */
function inFront(what: 'settings' | 'projects' | null): void {
  if (what !== 'settings' && listening) stopListening()
  el.settingsWrap.hidden = what !== 'settings'
  el.settingsToggle.setAttribute('aria-expanded', String(what === 'settings'))
  el.projectsBody.hidden = what !== 'projects'
  el.projectsFold.setAttribute('aria-expanded', String(what === 'projects'))
  el.projectsFold.title = what === 'projects' ? 'Back to the start window' : 'Open a video you saved, to change it'
  el.app.classList.toggle('in-settings', what === 'settings')
  el.app.classList.toggle('in-projects', what === 'projects')
  if (what === 'settings') requestAnimationFrame(updateScrollState)
}

/** As high as Settings or the list of projects gets, on a screen with room enough. */
const MOST_ROOM = 520

/** Shows one section of Settings: everything from its heading to the next one. */
function showSection(id: string): void {
  const buttons = [...el.jump.querySelectorAll<HTMLButtonElement>('button')]
  const ids = buttons.map((b) => b.dataset.target)
  if (!ids.includes(id)) return
  let now = ''
  for (const part of el.settingsBody.children) {
    if (part === el.jump) continue
    if (ids.includes(part.id)) now = part.id
    part.classList.toggle('away', now !== id)
  }
  for (const b of buttons) {
    b.classList.toggle('on', b.dataset.target === id)
    b.setAttribute('aria-selected', String(b.dataset.target === id))
  }
  el.settingsBody.scrollTop = 0
  updateScrollState()
}

const openSettings = (section: string): void => {
  inFront('settings')
  showSection(section)
}

function setTab(next: 'record' | 'shot'): void {
  tab = next
  prefSet('tab', next)
  renderTabs()
}

function renderTabs(): void {
  const shot = tab === 'shot'
  el.tabRecord.setAttribute('aria-selected', String(!shot))
  el.tabShot.setAttribute('aria-selected', String(shot))
  el.heroRecord.hidden = shot
  el.heroShot.hidden = !shot
  el.last.hidden = shot || !status?.lastFile
  el.lastShot.hidden = !shot || !status?.lastShot
}

/** "scroll for more", as long as there is more of this section below. */
function updateScrollState(): void {
  const body = el.settingsBody
  el.fade.classList.toggle('hide', body.scrollTop + body.clientHeight >= body.scrollHeight - 6)
}

function setupSections(): void {
  el.settingsBody.addEventListener('scroll', updateScrollState, { passive: true })
  // (also when a part of the section opens or closes)
  const grown = new ResizeObserver(updateScrollState)
  for (const part of [el.settingsBody, ...el.settingsBody.children]) grown.observe(part)
  el.jump.querySelectorAll<HTMLButtonElement>('button').forEach((b) => b.addEventListener('click', () => showSection(b.dataset.target ?? '')))
  showSection('g-rec')
}

// ---------- camera ----------

let previewStream: MediaStream | null = null
let previewKey = ''
let cameras: { id: string; label: string }[] | null = null

/** What comes behind the person, seen live in the picture of the camera. */
let cutout: LiveCutout | null = null
let noLive = false
const camBackground = new BackgroundChoice(api, (v, url, done) => {
  if (settings) settings.cameraBackground = v
  void showBackground()
  if (done) void save({ cameraBackground: v })
}, { none: '' })
$('cam-bg').append(camBackground.el)

async function showBackground(): Promise<void> {
  const offered = settings.offerBackground
  $('cam-bg').hidden = $('cam-bg-label').hidden = !offered
  const v = offered ? settings.cameraBackground : AS_IT_IS
  const url = await camBackground.set(v)
  if (v.kind === 'none' && !cutout) return
  if (!cutout && previewStream && !noLive) {
    cutout = new LiveCutout(api, el.camPreview, { mirror: true, rest: 0.1 })
    cutout.onFail = () => {
      cutout = null
      noLive = true
      camBackground.cannotShow()
    }
    el.camPreview.after(cutout.canvas)
  }
  if (cutout) cutout.canvas.hidden = v.kind === 'none'
  cutout?.set(v, url)
}

function stopCameraPreview(): void {
  cutout?.close()
  cutout = null
  previewStream?.getTracks().forEach((t) => t.stop())
  previewStream = null
  previewKey = ''
  el.camPreview.srcObject = null
  el.camLive.hidden = true
}

/** Shows the camera in the small preview while the camera is switched on and nothing is being recorded; lists the cameras once. */
async function syncCameraPreview(): Promise<void> {
  const idle = !status || status.state === 'idle'
  if (!settings?.camera || !idle) {
    stopCameraPreview()
    return
  }
  if (!cameras) {
    cameras = []
    el.camNone.hidden = false
    el.camNone.textContent = 'Starting the camera…'
    cameras = await api.listCameras()
    el.cameraSelect.replaceChildren(option('default', 'Default camera'), ...cameras.map((c) => option(c.id, c.label)))
    el.cameraSelect.value = cameras.some((c) => c.id === settings.cameraDevice) ? settings.cameraDevice : 'default'
    if (!cameras.length) {
      el.camNone.textContent = 'No camera found'
      el.cameraHint.textContent = 'Plug in a camera, or check Windows Settings › Privacy › Camera.'
    }
  }
  const key = settings.cameraDevice
  if (previewStream && previewKey === key) return
  stopCameraPreview()
  previewKey = key
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { deviceId: key && key !== 'default' ? { exact: key } : undefined, width: { ideal: 640 }, height: { ideal: 360 } },
      audio: false
    })
    if (!settings.camera || (status && status.state !== 'idle') || previewKey !== key) {
      stream.getTracks().forEach((t) => t.stop())
      return
    }
    previewStream = stream
    el.camPreview.srcObject = stream
    void el.camPreview.play().catch(() => undefined)
    el.camNone.hidden = true
    el.camLive.hidden = false
    void showBackground()
  } catch (err) {
    el.camNone.hidden = false
    el.camNone.textContent = (err as DOMException)?.name === 'NotAllowedError' ? 'Camera access is blocked' : 'Camera unavailable'
  }
}

// ---------- shortcuts ----------

type KeyAction = 'record' | 'shot' | 'pause'
const KEY_FIELD = { record: 'hotkeyRecord', shot: 'hotkeyShot', pause: 'hotkeyPause' } as const
let listening: KeyAction | null = null

function stopListening(): void {
  listening = null
  window.removeEventListener('keydown', onShortcutKey, true)
  el.keyRecord.classList.remove('listening')
  el.keyShot.classList.remove('listening')
  el.keyPause.classList.remove('listening')
  if (settings) renderHotkeys()
}

function listenFor(which: KeyAction): void {
  if (listening) stopListening()
  listening = which
  const btn = which === 'record' ? el.keyRecord : which === 'shot' ? el.keyShot : el.keyPause
  btn.classList.add('listening')
  btn.textContent = 'Press the new keys…  (Esc to cancel, Backspace to turn off)'
  window.addEventListener('keydown', onShortcutKey, true)
}

function onShortcutKey(e: KeyboardEvent): void {
  if (!listening) return
  e.preventDefault()
  e.stopPropagation()
  if (['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) return
  if (e.key === 'Escape') return stopListening()
  const which = listening
  if (e.key === 'Backspace' || e.key === 'Delete') {
    stopListening()
    void save({ [KEY_FIELD[which]]: '' })
    return
  }
  const accelerator = acceleratorFromKey(e, IS_MAC)
  if (!accelerator) {
    el.keyHint.textContent = 'Use Ctrl, Alt or Shift together with a letter, number or F-key (F-keys and Print Screen also work alone).'
    return
  }
  const taken = (Object.keys(KEY_FIELD) as KeyAction[]).some((k) => k !== which && accelerator === settings[KEY_FIELD[k]])
  if (taken) {
    el.keyHint.textContent = 'That shortcut is already used for another action.'
    return
  }
  stopListening()
  void save({ [KEY_FIELD[which]]: accelerator })
}

function renderUpdate(s: UpdateStatus): void {
  update = s
  el.appVersion.textContent = `${s.current}`
  el.updateLine.textContent = updateLine(s)
  el.updateLine.title = updateLine(s)
  el.updateCheck.disabled = s.state === 'unsupported' || s.state === 'checking' || s.state === 'downloading'
  el.updateHint.textContent =
    s.state === 'unsupported'
      ? ''
      : s.notifyOnly
        ? 'This Mac build is not code-signed yet, so updates are announced here and installed by hand.'
        : 'Updates download in the background. Your settings and recordings are kept.'
  // The status line (with the download's progress) says what is going on; when there is something to click it becomes a button.
  const button = updateButton(s)
  el.updateAction.hidden = !button
  el.updateAction.disabled = false
  el.updateHint.classList.remove('warn')
  el.updateAction.textContent = button?.label ?? ''
  el.updateAction.dataset.action = button?.action ?? ''
  el.updateCheck.hidden = !!button
  // the same at the top of the window, where it is seen without looking for it
  el.updateNow.hidden = !button
  el.updateNow.disabled = false
  el.updateNow.textContent = 'Update now'
  el.updateNow.title = button ? `Version ${s.latest} is here. ${button.action === 'restart' ? 'Screen Snap closes for a moment and opens again; your settings and recordings are kept.' : ''}`.trim() : ''
  // a green dot on the Settings header and on its Updates button while there is something to do, so it is seen without opening anything
  const waiting = updateWaiting(s)
  document.querySelector('button[data-target="g-updates"]')?.classList.toggle('has-update', waiting)
  document.getElementById('settings-toggle')?.classList.toggle('has-update', waiting)
}

/** False when it isn't possible now: then it says why, under the button in the settings. */
async function runUpdateAction(): Promise<boolean> {
  const action = el.updateAction.dataset.action
  if (action === 'restart') {
    // answer the click at once: closing and saving what is open can take a moment
    el.updateAction.disabled = true
    el.updateAction.textContent = 'Restarting…'
    el.updateNow.disabled = true
    el.updateNow.textContent = 'Restarting…'
    const res = await api.installUpdate().catch(() => ({ ok: false, reason: 'Can’t restart right now. Close Screen Snap and open it again to update.' }))
    if (res.ok) return true
    if (update) renderUpdate(update)
    // right under the button, where the person is looking
    el.updateHint.textContent = res.reason ?? 'Can’t restart right now.'
    el.updateHint.classList.add('warn')
    return false
  } else if (action === 'download' || action === 'open') await api.downloadUpdate()
  return true
}

function renderHotkeys(): void {
  const describe = (accelerator: string, registered: string | null | undefined): { button: string; hint: string } => {
    if (!accelerator) return { button: 'Off', hint: 'Shortcut is off — turn it on in Settings › Shortcuts.' }
    const name = acceleratorLabel(accelerator, IS_MAC)
    if (!caps) return { button: name, hint: '' }
    return registered
      ? { button: name, hint: `or press ${registered} anywhere` }
      : { button: `${name}  — unavailable`, hint: 'Shortcut unavailable — another app is using it. Pick another in Settings › Shortcuts.' }
  }
  const rec = describe(settings.hotkeyRecord, caps?.hotkey)
  const snap = describe(settings.hotkeyShot, caps?.shotHotkey)
  const pause = describe(settings.hotkeyPause, caps?.pauseHotkey)
  if (listening !== 'record') el.keyRecord.textContent = rec.button
  if (listening !== 'shot') el.keyShot.textContent = snap.button
  if (listening !== 'pause') el.keyPause.textContent = pause.button
  el.pauseBtn.title = pause.hint.startsWith('or press') ? `Pause or resume (${caps?.pauseHotkey})` : 'Pause or resume'
  el.hotkeyHint.textContent = rec.hint
  el.shotHotkeyHint.textContent = snap.hint
  const clash =
    (settings.hotkeyRecord && !caps?.hotkey && caps) || (settings.hotkeyShot && !caps?.shotHotkey && caps) || (settings.hotkeyPause && !caps?.pauseHotkey && caps)
  el.keyHint.textContent = clash
    ? 'A shortcut shows “unavailable” when another app already uses those keys. Pick different ones.'
    : 'Shortcuts work in any app, so avoid keys your other apps use — browsers use Ctrl+Shift+R (refresh) and Ctrl+Shift+I (developer tools).'
}

/** Tallest connected screen, for the "upscaling adds no detail" hint. */
function largestDisplayHeight(): number | null {
  return caps?.displays.length ? Math.max(...caps.displays.map((d) => d.height)) : null
}

function renderSummary(): void {
  const res = settings.outputHeight ? `${settings.outputHeight}p` : 'Native'
  el.settingsSummary.textContent = [res, `${settings.fps} fps`, QUALITY_SHORT[settings.quality], aiSummary(settings)].filter(Boolean).join(' · ')
  el.settingsSummary.title = el.settingsSummary.textContent
}

function renderSettings(): void {
  document.querySelectorAll<HTMLElement>('.seg').forEach((seg) => {
    const current = String(settings[seg.dataset.key as keyof Settings])
    seg.querySelectorAll<HTMLButtonElement>('button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.value === current)))
  })
  el.resolution.value = settings.outputHeight ? String(settings.outputHeight) : 'native'
  el.quality.value = settings.quality
  el.countdown.value = String(settings.countdown)
  el.cursor.checked = settings.showCursor
  el.autoZoom.checked = settings.autoZoom
  // (clicks can't be noticed on a Mac yet)
  if (IS_MAC) for (const x of document.querySelectorAll<HTMLElement>('.clicks-only')) x.hidden = true
  el.clickRings.checked = settings.clickRings
  el.showKeys.checked = settings.showKeys
  el.clickNames.checked = settings.clickNames
  el.outdir.textContent = settings.outputDir
  el.outdir.title = settings.outputDir
  el.shotdir.textContent = settings.shotDir
  el.shotdir.title = settings.shotDir
  el.shotClipboard.checked = settings.shotClipboard
  el.shotCursor.checked = settings.shotCursor

  el.pillSystem.setAttribute('aria-pressed', String(settings.systemAudio))
  el.pillMic.setAttribute('aria-pressed', String(settings.micEnabled))
  el.pillCamera.setAttribute('aria-pressed', String(settings.camera))
  el.cameraRow.hidden = !settings.camera
  syncCameraPreview()
  el.systemSource.classList.toggle('off', !settings.systemAudio)
  el.micSource.classList.toggle('off', !settings.micEnabled)
  el.systemState.textContent = settings.systemAudio ? '' : '(off)'
  el.micState.textContent = settings.micEnabled ? '' : '(off)'
  el.systemVolume.value = String(Math.round(settings.systemVolume * 100))
  el.systemVolumeLabel.textContent = `${Math.round(settings.systemVolume * 100)}%`
  el.micVolume.value = String(Math.round(settings.micVolume * 100))
  el.micVolumeLabel.textContent = `${Math.round(settings.micVolume * 100)}%`
  el.noise.checked = settings.noiseSuppression
  el.updateAuto.checked = settings.autoUpdate
  el.keepProjects.checked = settings.keepProjects

  if (caps) {
    el.encoder.replaceChildren(
      option('auto', 'Auto — best available'),
      ...caps.encoders.map((e) => option(e.id, settings.quality === 'studio' && !e.yuv444 ? `${e.label} (no 4:4:4)` : e.label))
    )
    el.encoder.value = caps.encoders.some((e) => e.id === settings.encoder) ? settings.encoder : 'auto'

    el.videoFormat.replaceChildren(...VIDEO_FORMATS.filter((f) => caps!.videoFormats.includes(f.id)).map((f) => option(f.id, f.label)))
    el.videoFormat.value = settings.videoFormat
    el.shotFormat.replaceChildren(...IMAGE_FORMATS.filter((f) => caps!.imageFormats.includes(f.id)).map((f) => option(f.id, f.label)))
    el.shotFormat.value = settings.shotFormat

    const mics = caps.microphones
    el.mic.replaceChildren(option('default', 'System default microphone'), ...mics.map((m) => option(m.id, m.label)))
    const byLabel = mics.find((m) => m.label === settings.micLabel)
    el.mic.value = mics.some((m) => m.id === settings.micDevice) ? settings.micDevice : byLabel ? byLabel.id : 'default'
  }
  renderHints()
  renderHotkeys()
  renderSummary()
  renderAi()
}

function renderHints(): void {
  const multi = (caps?.displays.length ?? 1) > 1
  el.modeHint.textContent =
    settings.mode === 'region'
      ? 'You’ll drag the area to record — on any screen.'
      : settings.mode === 'window'
        ? 'You’ll click the window to record. Leave it where it is until you stop.'
      : multi
        ? 'You’ll click the screen to record when you start.'
        : 'Records your whole screen.'

  el.shotModeHint.textContent =
    settings.shotMode === 'region'
      ? 'The screen freezes the moment you start, so menus and tooltips can be captured. Drag an area on any screen.'
      : multi
        ? 'The screen freezes when you start. Click the screen you want to capture.'
        : 'Captures your whole screen, frozen at the moment you press the button.'
  const vn = VIDEO_FORMATS.find((f) => f.id === settings.videoFormat)?.notice
  el.videoFormatHint.classList.toggle('warn', !!vn)
  el.videoFormatHint.textContent = vn ? `${vn.title} ${vn.text}` : 'You can still pick a different format for each recording when you save it.'
  const sn = IMAGE_FORMATS.find((f) => f.id === settings.shotFormat)?.notice
  el.shotFormatHint.classList.toggle('warn', !!sn)
  el.shotFormatHint.textContent = sn ? `${sn.title} ${sn.text}` : 'PNG keeps every pixel exactly as it was on your screen.'

  const tallest = largestDisplayHeight()
  el.resHint.classList.remove('warn')
  if (!settings.outputHeight) {
    el.resHint.textContent = 'Records the exact pixels of the screen or area you pick.'
  } else if (tallest && settings.outputHeight > tallest) {
    el.resHint.textContent = `Your screens are ${tallest}p — upscaling adds pixels, not detail. Native is sharper per byte.`
    el.resHint.classList.add('warn')
  } else {
    el.resHint.textContent = `Scaled to ${settings.outputHeight}p with high-quality Lanczos filtering.`
  }

  const hints: Record<Settings['quality'], string> = {
    maximum:
      'Near-lossless H.264 with the encoder’s slowest, best settings. Plays in Windows Media Player, on phones, WhatsApp and the web.',
    veryhigh: 'Indistinguishable from the screen for most content, at about two-thirds the size of Maximum. Plays everywhere.',
    high: 'Great quality at roughly half the size of Very high. Plays everywhere.',
    studio:
      'Full 4:4:4 colour for colour-critical work. Won’t play in Windows Media Player, phones or most websites — use VLC or a video editor.',
    lossless: 'Bit-for-bit identical to the screen. Very large files; VLC or editors only.'
  }
  el.qualityHint.textContent = hints[settings.quality]
  el.fpsHint.textContent =
    settings.fps === 120 ? 'Smoothest motion — only worth it on a 120 Hz+ screen; files are about twice as big as 60 fps.' : ''

  el.audioHint.textContent =
    !settings.systemAudio && !settings.micEnabled
      ? 'No audio will be recorded. Turn sources on with the buttons under the record button.'
      : 'Computer sound and microphone are mixed into one track.'
}

function meter(name: string, level: number | null): HTMLElement {
  const wrap = document.createElement('div')
  wrap.className = 'rec-meter'
  const label = document.createElement('span')
  label.textContent = name
  const bar = document.createElement('div')
  bar.className = 'meter'
  const fill = document.createElement('span')
  fill.style.transform = `scaleX(${level ?? 0})`
  bar.append(fill)
  wrap.append(label, bar)
  return wrap
}

function renderLevels(levels: AudioLevels): void {
  for (const key of ['system', 'mic'] as const) {
    const fill = document.querySelector<HTMLElement>(`.audio-source [data-meter="${key}"] span`)
    if (fill) fill.style.transform = `scaleX(${levels[key] ?? 0})`
  }
  if (status?.state === 'recording') {
    const parts = []
    if (levels.system !== null) parts.push(meter('PC', levels.system))
    if (levels.mic !== null) parts.push(meter('Mic', levels.mic))
    el.recMeters.replaceChildren(...parts)
  }
}

function renderStatus(s: RecordingStatus): void {
  // something begins (also by its shortcut): the start window is what is needed then, and afterwards
  if (s.state !== 'idle' && (!status || status.state === 'idle')) inFront(null)
  status = s
  void syncCameraPreview()
  const recording = s.state === 'recording' || s.state === 'paused'
  const paused = s.state === 'paused'
  el.idleView.hidden = recording
  el.recView.hidden = !recording
  el.quick.hidden = recording
  el.quick.classList.toggle('locked', s.state !== 'idle')
  el.heroShot.querySelector('.quick')?.classList.toggle('locked', s.state !== 'idle')
  el.tabs.classList.toggle('locked', s.state !== 'idle')
  el.settingsBody.classList.toggle('locked', s.state !== 'idle')
  el.record.disabled = s.state !== 'idle' || !caps?.platformSupported
  el.shoot.disabled = s.state !== 'idle' || !caps?.platformSupported

  el.chip.className = `chip ${s.state === 'selecting' || s.state === 'snapping' ? 'saving' : s.state}`
  el.chip.textContent = {
    idle: 'Ready', selecting: 'Choose what to record…', countdown: 'Starting…', recording: 'Recording', paused: 'Paused', saving: 'Finishing…',
    snapping: 'Taking screenshot…'
  }[s.state]
  if (s.interrupted) el.chip.textContent = 'Waiting…'
  el.recordLabel.textContent =
    s.state === 'saving' ? (s.finishing ? `Finishing ${s.finishing}` : 'Finishing recording…') : s.state === 'selecting' ? 'Choose what to record' : 'Start recording'

  el.recView.classList.toggle('paused', paused)
  el.pauseBtn.disabled = Boolean(s.resuming)
  el.pauseText.textContent = paused ? (s.interrupted ? 'Waiting…' : s.resuming ? 'Resuming…' : 'Resume') : 'Pause'
  el.pauseIcon.className = `ico ${paused ? 'play' : 'bars'}`
  if (recording) {
    el.timer.textContent = formatTime(s.elapsed)
    el.recMeta.textContent = [s.resolution, s.encoder, s.audio ?? 'No audio', s.camera ? 'Camera on' : null, formatBytes(s.bytes)].filter(Boolean).join(' · ')
    const slow = s.speed !== null && s.elapsed > 5 && s.speed < 0.95
    el.recWarn.hidden = !(slow || s.droppedFrames > 0)
    el.recWarn.textContent = slow
      ? `Your computer is encoding slower than real time (${s.speed!.toFixed(2)}×). Try a GPU encoder, a lower frame rate, or "Very high" quality.`
      : `${s.droppedFrames} frames dropped.`
    if (paused) el.recMeters.replaceChildren()
  } else {
    el.recMeters.replaceChildren()
  }

  el.bannerWrap.hidden = !s.error
  el.banner.textContent = s.error ?? ''
  el.warning.hidden = !s.warning
  el.warning.textContent = s.warning ?? ''

  el.pending.hidden = !s.pending
  el.pendingName.textContent = s.pending?.replace(/\.mp4$/i, '') ?? ''

  el.lastName.textContent = s.lastFile?.split(/[\\/]/).pop() ?? ''
  el.lastShotName.textContent = s.lastShot?.split(/[\\/]/).pop() ?? ''
  renderTabs()

  if (s.state !== 'idle' && testing) {
    testing = false
    el.testAudio.textContent = 'Test'
  }
}

function renderCaps(): void {
  if (!caps) return
  document.documentElement.dataset.ready = '1' // (screens and encoders are known; the tests wait for this)
  renderHotkeys()
  if (!caps.platformSupported) {
    el.bannerWrap.hidden = false
    el.banner.textContent = 'Recording is supported on Windows and macOS only.'
  }
}

async function runAudioTest(on: boolean): Promise<void> {
  testing = on
  el.testAudio.textContent = on ? 'Stop test' : 'Test'
  const errors = await api.testAudio(on)
  el.warning.hidden = !errors.length
  el.warning.textContent = errors.length ? errors.join(' · ') : ''
  if (!on) renderLevels({ system: 0, mic: 0 })
}

async function loadCapabilities(refresh: boolean): Promise<void> {
  caps = await api.getCapabilities(refresh)
  renderSettings()
  renderCaps()
  if (status) renderStatus(status)
}

function bind(): void {
  document.querySelectorAll<HTMLElement>('.seg').forEach((seg) => {
    seg.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest('button')
      if (!b) return
      const key = seg.dataset.key as 'mode' | 'fps' | 'shotMode' | 'shotDelay'
      const value = b.dataset.value ?? ''
      void save(
        key === 'fps'
          ? { fps: Number(value) as Settings['fps'] }
          : key === 'shotDelay'
            ? { shotDelay: Number(value) }
            : key === 'shotMode'
              ? { shotMode: value as Settings['shotMode'] }
              : { mode: value as Settings['mode'] }
      )
    })
  })
  el.settingsToggle.addEventListener('click', () => inFront(el.settingsWrap.hidden ? 'settings' : null))
  el.tabRecord.addEventListener('click', () => setTab('record'))
  el.tabShot.addEventListener('click', () => setTab('shot'))
  el.pillSystem.addEventListener('click', () => void save({ systemAudio: !settings.systemAudio }))
  el.pillCamera.addEventListener('click', () => void save({ camera: !settings.camera }))
  el.pillMic.addEventListener('click', () => void save({ micEnabled: !settings.micEnabled }))
  el.cameraSelect.addEventListener('change', () => void save({ cameraDevice: el.cameraSelect.value }))
  el.resolution.addEventListener('change', () =>
    void save({ outputHeight: el.resolution.value === 'native' ? null : Number(el.resolution.value) })
  )
  el.quality.addEventListener('change', () => void save({ quality: el.quality.value as Settings['quality'] }))
  el.encoder.addEventListener('change', () => void save({ encoder: el.encoder.value }))
  el.cursor.addEventListener('change', () => void save({ showCursor: el.cursor.checked }))
  el.autoZoom.addEventListener('change', () => void save({ autoZoom: el.autoZoom.checked }))
  el.clickRings.addEventListener('change', () => void save({ clickRings: el.clickRings.checked }))
  el.showKeys.addEventListener('change', () => void save({ showKeys: el.showKeys.checked }))
  el.clickNames.addEventListener('change', () => void save({ clickNames: el.clickNames.checked }))
  el.systemVolume.addEventListener('input', () => (el.systemVolumeLabel.textContent = `${el.systemVolume.value}%`))
  el.systemVolume.addEventListener('change', () => void save({ systemVolume: Number(el.systemVolume.value) / 100 }))
  el.micVolume.addEventListener('input', () => (el.micVolumeLabel.textContent = `${el.micVolume.value}%`))
  el.micVolume.addEventListener('change', () => void save({ micVolume: Number(el.micVolume.value) / 100 }))
  el.noise.addEventListener('change', () => void save({ noiseSuppression: el.noise.checked }))
  el.mic.addEventListener('change', () => {
    const id = el.mic.value
    const label = caps?.microphones.find((m) => m.id === id)?.label ?? null
    void save({ micDevice: id, micLabel: label, micEnabled: true })
  })
  el.testAudio.addEventListener('click', () => void runAudioTest(!testing))
  el.updateCheck.addEventListener('click', async () => renderUpdate(await api.checkForUpdates()))
  el.updateAction.addEventListener('click', () => void runUpdateAction())
  el.updateNow.addEventListener('click', async () => {
    if (await runUpdateAction()) return
    // it can't be done now: to where it says why
    openSettings('g-updates')
  })
  el.updateAuto.addEventListener('change', () => void save({ autoUpdate: el.updateAuto.checked }))
  el.keepProjects.addEventListener('change', () => void save({ keepProjects: el.keepProjects.checked }))
  el.videoFormat.addEventListener('change', () => void save({ videoFormat: el.videoFormat.value as Settings['videoFormat'] }))
  el.shotFormat.addEventListener('change', () => void save({ shotFormat: el.shotFormat.value as Settings['shotFormat'] }))
  el.shotClipboard.addEventListener('change', () => void save({ shotClipboard: el.shotClipboard.checked }))
  el.shotCursor.addEventListener('change', () => void save({ shotCursor: el.shotCursor.checked }))
  el.keyRecord.addEventListener('click', () => listenFor('record'))
  el.keyShot.addEventListener('click', () => listenFor('shot'))
  $('key-record-off').addEventListener('click', () => void save({ hotkeyRecord: '' }))
  $('key-shot-off').addEventListener('click', () => void save({ hotkeyShot: '' }))
  el.keyPause.addEventListener('click', () => listenFor('pause'))
  $('key-pause-off').addEventListener('click', () => void save({ hotkeyPause: '' }))
  el.pauseBtn.addEventListener('click', () => void api.togglePause())
  window.addEventListener('blur', () => listening && stopListening())
  el.shoot.addEventListener('click', () => void api.takeScreenshot())
  $('open-shot').addEventListener('click', () => void api.openLastShot())
  $('reveal-shot').addEventListener('click', () => void api.showLastShot())
  $('choose-shot-dir').addEventListener('click', async () => {
    const dir = await api.chooseShotDir()
    if (dir) await save({ shotDir: dir })
  })
  $('open-shot-dir').addEventListener('click', () => void api.openShotDir())
  setupSections()
  $('how-to').addEventListener('click', () => void api.openHowTo(tab === 'shot' ? 'shots' : undefined))
  api.onShowMe((to) => {
    if (to.tab) setTab(to.tab)
    if (to.settings) openSettings(to.settings)
    else inFront(null)
    // (the window takes a moment to get its new size)
    setTimeout(() => void showMe(to.mark), 300)
  })
  api.onShowAiSettings(() => openSettings('g-ai'))
  el.countdown.addEventListener('change', () => void save({ countdown: Number(el.countdown.value) }))
  $('choose-dir').addEventListener('click', async () => {
    settings = await api.chooseOutputDir()
    renderSettings()
  })
  $('open-dir').addEventListener('click', () => void api.openOutputDir())
  $('open-logs').addEventListener('click', () => void api.openLogs())
  $('play').addEventListener('click', () => void api.playLastRecording())
  $('reveal').addEventListener('click', () => void api.showLastRecording())
  $('review').addEventListener('click', () => void api.openReview())
  el.record.addEventListener('click', () => void api.toggleRecording())
  $('stop').addEventListener('click', () => void api.toggleRecording())

  // Size the window to its content, so it's compact with Settings closed and grows when opened.
  let last = 0
  new ResizeObserver(() => {
    // Settings takes the room there is, but the window stays comfortably inside the screen. It is as high for a short section as for a long one: the window keeps still.
    const list = el.app.classList.contains('in-projects') ? el.projectList : el.settingsBody
    const room = Math.floor(window.screen.availHeight * 0.86) - (el.app.getBoundingClientRect().height - list.getBoundingClientRect().height)
    const want = `${Math.max(120, Math.min(MOST_ROOM, Math.floor(room)))}px`
    // (a few projects need less)
    const side = list === el.projectList ? 'maxHeight' : 'height'
    if (list.style[side] !== want) list.style[side] = want
    const h = Math.ceil(el.app.getBoundingClientRect().height)
    if (h === last) return
    const bigger = last > 0 && h > last
    last = h
    if (bigger) grow()
    else void api.fitHeight(h)
  }).observe(el.app)

  // A window that gets bigger can take half a second to show anything new, with an empty strip below what was there: so first what was asked for is drawn in the window
  // as it is, and then it grows. No scrollbar comes and goes meanwhile.
  let turn = 0
  const grow = (): void => {
    const mine = ++turn
    const room = Math.min(last, Math.floor(window.screen.availHeight * 0.86))
    document.documentElement.classList.toggle('growing', window.innerHeight < room - 2)
    const there = (): void => {
      if (mine === turn) document.documentElement.classList.remove('growing')
    }
    // (drawn is not yet on the screen: a moment more for that)
    requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => {
      if (mine !== turn) return
      window.addEventListener('resize', () => requestAnimationFrame(there), { once: true })
      setTimeout(there, 1500)
      void api.fitHeight(last)
    }, 50)))
  }
}

// ---------- saved projects ----------

const fmtSize = (bytes: number): string => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`)
const fmtLength = (sec: number): string => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`

/** The recordings kept to edit again: a row each, with Open and delete. */
async function loadProjects(): Promise<void> {
  const list = await api.listProjects()
  el.projects.hidden = list.length === 0
  if (!list.length && el.app.classList.contains('in-projects')) inFront(null)
  el.projectList.replaceChildren(
    ...list.map((p) => {
      const row = document.createElement('div')
      row.className = 'prow'
      row.dataset.id = p.id
      const thumb = document.createElement(p.thumb ? 'img' : 'div')
      thumb.className = 'thumb'
      if (p.thumb) (thumb as HTMLImageElement).src = p.thumb
      const meta = document.createElement('div')
      meta.className = 'meta'
      const name = document.createElement('b')
      name.textContent = p.name
      name.title = p.name
      const info = document.createElement('span')
      info.textContent = `${new Date(p.savedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} · ${fmtLength(p.duration)} · ${fmtSize(p.sizeBytes)}`
      meta.append(name, info)
      const open = document.createElement('button')
      open.type = 'button'
      open.className = 'open'
      open.textContent = 'Open'
      open.addEventListener('click', async () => {
        const r = await api.openProject(p.id)
        if (!r.ok) showHint(r.reason ?? 'Couldn’t open that project.')
        else inFront(null) // (what is there when the editor closes again)
      })
      const del = document.createElement('button')
      del.type = 'button'
      del.className = 'del'
      del.title = 'Delete this project'
      del.setAttribute('aria-label', `Delete ${p.name}`)
      del.textContent = '🗑'
      del.addEventListener('click', async () => {
        if (await api.deleteProject(p.id)) void loadProjects()
      })
      row.append(thumb, meta, open, del)
      return row
    })
  )
  el.projectsCount.textContent = String(list.length)
  const total = list.reduce((n, p) => n + p.sizeBytes, 0)
  el.keepHint.textContent = list.length ? `${fmtSize(total)} of disk for ${list.length} project${list.length === 1 ? '' : 's'}` : 'Uses disk space: a recording can be large. Delete any time from the list.'
}

/** A short note in the panel's warning strip. */
function showHint(text: string): void {
  el.warning.hidden = false
  el.warning.textContent = text
  window.setTimeout(() => {
    if (el.warning.textContent === text) el.warning.hidden = true
  }, 6000)
}

async function init(): Promise<void> {
  bind()
  inFront(null)
  el.projectsFold.addEventListener('click', () => inFront(el.projectsBody.hidden ? 'projects' : null))
  tab = prefGet('tab') === 'shot' ? 'shot' : 'record'
  settings = await api.getSettings()
  setupAi({ get: () => settings, save })
  renderSettings()
  api.onStatus(renderStatus)
  api.onUpdate(renderUpdate)
  renderUpdate(await api.getUpdateStatus())
  api.onLevels(renderLevels)
  api.onCapsChanged(() => void loadCapabilities(false))
  api.onProjectsChanged(() => void loadProjects())
  void loadProjects()
  renderStatus(await api.getStatus())

  await loadCapabilities(false)
}

void init()
