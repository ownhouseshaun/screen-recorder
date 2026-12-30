import { AS_IT_IS, cleanBackground, OFFERED } from '../shared/cutout.ts'
import { readFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { app } from 'electron'
import { AI_PROVIDERS, AI_TIERS } from '../shared/ai-providers.ts'
import { IMAGE_FORMATS, VIDEO_FORMATS } from '../shared/formats.ts'
import { DEFAULT_PAUSE_HOTKEY, DEFAULT_RECORD_HOTKEY, DEFAULT_SHOT_HOTKEY } from '../shared/hotkeys.ts'
import { basename } from 'node:path'
import { carryOver } from './old-settings.ts'
import { writeSafely } from './files.ts'
import { keepLog } from './tidy.ts'
import type { Brand, Settings } from '../shared/types.ts'

const file = (): string => join(app.getPath('userData'), 'settings.json')

const DEFAULT_BRAND_COLORS = ['#ef4444', '#f59e0b', '#22c55e', '#3b82f6', '#8b5cf6', '#ffffff', '#111827']

/** Keeps only well-formed colours and fonts from a settings file. */
function cleanBrand(b: unknown, fallback: Brand): Brand {
  const raw = (b ?? {}) as Partial<Brand>
  const colors = Array.isArray(raw.colors) ? raw.colors.filter((c) => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c)).slice(0, 24) : fallback.colors
  const fonts = Array.isArray(raw.fonts)
    ? raw.fonts.filter((f) => f && typeof f.name === 'string' && typeof f.file === 'string' && f.file === basename(f.file)).slice(0, 24)
    : []
  return { colors, fonts }
}

function defaults(): Settings {
  return {
    mode: 'fullscreen',
    countdown: 3,
    outputHeight: null,
    fps: 60,
    quality: 'maximum',
    encoder: 'auto',
    showCursor: true,
    autoZoom: true,
    clickRings: true,
    showKeys: false,
    clickNames: true,
    backend: 'auto',
    outputDir: join(app.getPath('videos'), 'Screen Snap'),
    systemAudio: true,
    systemVolume: 1,
    micEnabled: false,
    micDevice: 'default',
    micLabel: null,
    micVolume: 1,
    noiseSuppression: true,
    videoFormat: 'mp4',
    shotMode: 'region',
    shotDelay: 0,
    shotFormat: 'png',
    shotDir: join(app.getPath('pictures'), 'Screen Snap'),
    shotClipboard: false,
    shotCursor: false,
    hotkeyRecord: process.platform === 'darwin' ? DEFAULT_RECORD_HOTKEY.mac : DEFAULT_RECORD_HOTKEY.win,
    hotkeyShot: process.platform === 'darwin' ? DEFAULT_SHOT_HOTKEY.mac : DEFAULT_SHOT_HOTKEY.win,
    hotkeyPause: process.platform === 'darwin' ? DEFAULT_PAUSE_HOTKEY.mac : DEFAULT_PAUSE_HOTKEY.win,
    camera: false,
    cameraDevice: 'default',
    offerBackground: OFFERED,
    cameraBackground: { ...AS_IT_IS },
    autoUpdate: true,
    keepProjects: true,
    aiEnabled: false,
    aiProvider: 'anthropic',
    aiTier: 'balanced',
    aiModels: {},
    aiPictureModels: {},
    aiBaseUrl: '',
    brand: { colors: [...DEFAULT_BRAND_COLORS], fonts: [] }
  }
}

/** Replaces anything that isn't a known value (an old or hand-edited settings file) with the default. */
function cleanModels(raw: unknown): Settings['aiModels'] {
  const from = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  return Object.fromEntries(AI_PROVIDERS.flatMap((p) => (typeof from[p] === 'string' ? [[p, (from[p] as string).trim().slice(0, 120)]] : [])))
}

function sanitize(s: Settings): Settings {
  const d = defaults()
  const yes = (v: unknown, or: boolean): boolean => (typeof v === 'boolean' ? v : or)
  const oneOf = <T>(v: T, all: readonly T[], or: T): T => (all.includes(v) ? v : or)
  const volume = (v: unknown): number => (typeof v === 'number' && v >= 0 && v <= 4 ? v : 1)
  const folder = (v: unknown, or: string): string => (typeof v === 'string' && isAbsolute(v) ? v : or)
  return {
    ...s,
    countdown: Number.isInteger(s.countdown) && s.countdown >= 0 && s.countdown <= 10 ? s.countdown : d.countdown,
    outputHeight: s.outputHeight === null || (Number.isInteger(s.outputHeight) && s.outputHeight >= 144 && s.outputHeight <= 8640) ? s.outputHeight : d.outputHeight,
    fps: Number.isInteger(s.fps) && s.fps >= 1 && s.fps <= 240 ? s.fps : d.fps,
    quality: oneOf(s.quality, ['maximum', 'veryhigh', 'high', 'studio', 'lossless'], d.quality),
    encoder: typeof s.encoder === 'string' && /^[\w-]{1,40}$/.test(s.encoder) ? s.encoder : d.encoder,
    backend: oneOf(s.backend, ['auto', 'ddagrab', 'gdigrab'], d.backend),
    showCursor: yes(s.showCursor, d.showCursor),
    outputDir: folder(s.outputDir, d.outputDir),
    shotDir: folder(s.shotDir, d.shotDir),
    systemAudio: yes(s.systemAudio, d.systemAudio),
    systemVolume: volume(s.systemVolume),
    micEnabled: yes(s.micEnabled, d.micEnabled),
    micDevice: typeof s.micDevice === 'string' && s.micDevice ? s.micDevice : d.micDevice,
    micLabel: typeof s.micLabel === 'string' ? s.micLabel : null,
    micVolume: volume(s.micVolume),
    noiseSuppression: yes(s.noiseSuppression, d.noiseSuppression),
    shotClipboard: yes(s.shotClipboard, d.shotClipboard),
    shotCursor: yes(s.shotCursor, d.shotCursor),
    videoFormat: VIDEO_FORMATS.some((f) => f.id === s.videoFormat) ? s.videoFormat : d.videoFormat,
    shotFormat: IMAGE_FORMATS.some((f) => f.id === s.shotFormat) ? s.shotFormat : d.shotFormat,
    shotMode: s.shotMode === 'fullscreen' || s.shotMode === 'region' ? s.shotMode : d.shotMode,
    shotDelay: [0, 3, 5].includes(s.shotDelay) ? s.shotDelay : d.shotDelay,
    hotkeyRecord: typeof s.hotkeyRecord === 'string' ? s.hotkeyRecord : d.hotkeyRecord,
    hotkeyShot: typeof s.hotkeyShot === 'string' ? s.hotkeyShot : d.hotkeyShot,
    hotkeyPause: typeof s.hotkeyPause === 'string' ? s.hotkeyPause : d.hotkeyPause,
    autoZoom: typeof s.autoZoom === 'boolean' ? s.autoZoom : d.autoZoom,
    clickRings: typeof s.clickRings === 'boolean' ? s.clickRings : d.clickRings,
    showKeys: s.showKeys === true,
    clickNames: s.clickNames !== false,
    // (a single window can only be picked on Windows, for now)
    mode: s.mode === 'fullscreen' || s.mode === 'region' || (s.mode === 'window' && process.platform !== 'darwin') ? s.mode : d.mode,
    camera: typeof s.camera === 'boolean' ? s.camera : d.camera,
    cameraDevice: typeof s.cameraDevice === 'string' && s.cameraDevice ? s.cameraDevice : d.cameraDevice,
    offerBackground: OFFERED || s.offerBackground === true,
    cameraBackground: cleanBackground(s.cameraBackground),
    autoUpdate: typeof s.autoUpdate === 'boolean' ? s.autoUpdate : d.autoUpdate,
    keepProjects: typeof s.keepProjects === 'boolean' ? s.keepProjects : d.keepProjects,
    aiEnabled: s.aiEnabled === true,
    aiProvider: AI_PROVIDERS.includes(s.aiProvider) ? s.aiProvider : d.aiProvider,
    aiTier: AI_TIERS.includes(s.aiTier) ? s.aiTier : d.aiTier,
    aiModels: cleanModels(s.aiModels),
    aiPictureModels: cleanModels(s.aiPictureModels),
    aiBaseUrl: typeof s.aiBaseUrl === 'string' ? s.aiBaseUrl.trim().slice(0, 300) : d.aiBaseUrl,
    brand: cleanBrand(s.brand, d.brand)
  }
}

let current: Settings | null = null

export function getSettings(): Settings {
  if (!current) {
    try {
      const saved = carryOver(JSON.parse(readFileSync(file(), 'utf8')))
      current = sanitize({ ...defaults(), ...saved })
    } catch {
      current = defaults()
    }
  }
  return current!
}

export function updateSettings(patch: Partial<Settings>): Settings {
  current = sanitize({ ...getSettings(), ...patch })
  try {
    writeSafely(file(), JSON.stringify(current, null, 2))
  } catch (err) {
    keepLog('settings', err) // (a full disk: they hold until the app is closed)
  }
  return current
}
