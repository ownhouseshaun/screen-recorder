import type { CameraBackground } from './cutout.ts'
import type { AiProvider, AiTier } from './ai-providers.ts'
import type { CleanSound, Click, Project } from './project.ts'
import type { Glide } from './upright.ts'
export type Quality = 'high' | 'veryhigh' | 'maximum' | 'studio' | 'lossless'
export type CaptureMode = 'fullscreen' | 'region' | 'window'
export type Backend = 'auto' | 'ddagrab' | 'gdigrab'
/** What a recording can be saved as. 'mp4' (H.264) is the default and the format that plays everywhere. */
export type VideoFormat = 'mp4' | 'hevc' | 'mkv' | 'mov' | 'webm' | 'gif'
/** What a screenshot can be saved as. 'png' is lossless and the default. */
export type ImageFormat = 'png' | 'webp' | 'jpeg'

export interface Settings {
  mode: CaptureMode
  /** Seconds of 3-2-1 countdown before recording starts; 0 = start immediately. */
  countdown: number
  /** null keeps the captured (native) resolution — no scaling at all. */
  outputHeight: number | null
  fps: 30 | 60 | 120
  quality: Quality
  encoder: string
  showCursor: boolean
  /** Zoom in where the person clicks and then presses Z while recording. Only then: the video never zooms in by itself. */
  autoZoom: boolean
  /** Show a ring at every click (can be changed in the editor). */
  clickRings: boolean
  /** Show shortcuts like Ctrl+C in the video. Off unless the person switches it on: only then is the keyboard listened to at all. */
  showKeys: boolean
  /** Note the names of the buttons that are clicked, for a written guide. */
  clickNames: boolean
  backend: Backend
  outputDir: string
  systemAudio: boolean
  systemVolume: number
  micEnabled: boolean
  /** A microphone deviceId, or 'default' for the Windows default microphone. */
  micDevice: string
  micLabel: string | null
  micVolume: number
  noiseSuppression: boolean
  /** Default format offered when saving a recording. */
  videoFormat: VideoFormat
  /** Screenshots: whole screen or a dragged area. */
  shotMode: CaptureMode
  /** Seconds to wait before a screenshot is taken (0 = none). */
  shotDelay: number
  shotFormat: ImageFormat
  shotDir: string
  /** Also copy the image to the clipboard as soon as it's captured. */
  shotClipboard: boolean
  shotCursor: boolean
  /** Global shortcuts (Electron accelerators); '' turns one off. */
  hotkeyRecord: string
  hotkeyShot: string
  hotkeyPause: string
  /** Record the webcam together with the screen (its picture is placed in the editor). */
  camera: boolean
  /** Which camera ('default' = the system's first). */
  cameraDevice: string
  /** Whether another background behind the person can be chosen (see OFFERED in shared/cutout.ts). */
  offerBackground: boolean
  /** What comes behind the person in new recordings, when that is offered (the camera itself is recorded as it is). */
  cameraBackground: CameraBackground
  /** The person's own colours and fonts for the editor. */
  brand: Brand
  /** Download and install new versions in the background (the app still asks before restarting). */
  autoUpdate: boolean
  /** Keep a recording (with its edit) after the video is saved, so it can be opened and changed again later. */
  keepProjects: boolean
  /** The optional "Ask AI" helper (off until the person turns it on and adds their own account key; the key itself is never in settings). */
  aiEnabled: boolean
  aiProvider: AiProvider
  /** Anthropic: which of its models to use. */
  aiTier: AiTier
  /** OpenAI, OpenRouter and Custom: the model's name as that service knows it, remembered for each. */
  aiModels: Partial<Record<AiProvider, string>>
  /** The model that makes new pictures, when it isn't to be found out by itself. */
  aiPictureModels: Partial<Record<AiProvider, string>>
  /** Custom: where the service is (an address that works like OpenAI's, which may be a program on this computer). */
  aiBaseUrl: string
}

export interface DisplayInfo {
  id: number
  label: string
  width: number
  height: number
  scaleFactor: number
  primary: boolean
}

export interface EncoderInfo {
  id: string
  label: string
  /** Supports the Studio (4:4:4) tier. */
  yuv444: boolean
  /** Accepts the extra top-tier tuning (multipass, temporal AQ…). */
  tuned: boolean
}

export interface MicInfo {
  id: string
  label: string
}

export interface CameraInfo {
  id: string
  label: string
}

export interface Capabilities {
  platformSupported: boolean
  ffmpegVersion: string
  ddagrab: boolean
  displays: DisplayInfo[]
  encoders: EncoderInfo[]
  microphones: MicInfo[]
  hotkey: string | null
  shotHotkey: string | null
  pauseHotkey: string | null
  /** Formats this computer's FFmpeg can actually write. */
  videoFormats: VideoFormat[]
  imageFormats: ImageFormat[]
}

/** 'snapping' = a screenshot is being taken (waiting, choosing the area, or capturing). */
export type RecordingState = 'idle' | 'selecting' | 'countdown' | 'recording' | 'paused' | 'saving' | 'snapping'

export interface RecordingStatus {
  state: RecordingState
  /** Seconds left while state is 'countdown'. */
  countdown?: number
  /** Paused, and picking up again (the capture is starting back up). */
  resuming?: boolean
  /** Together with `resuming`: Windows took the screen away; it goes on as soon as there is a picture again. */
  interrupted?: boolean
  /** The webcam is being recorded with the screen. */
  camera?: boolean
  /** How often Z was pressed after a click, to zoom in there, in this recording. */
  zooms?: number
  elapsed: number
  bytes: number
  droppedFrames: number
  speed: number | null
  encoder?: string
  backend?: string
  resolution?: string
  audio?: string
  /** Basename of a finished recording waiting for the user to save or discard it. */
  pending: string | null
  lastFile?: string
  lastShot?: string
  error?: string
  warning?: string
  /** What still has to be done before the recording is there, while state is 'saving' ("your camera 40%"), when that takes a while. */
  finishing?: string
  /** Something is wrong with the sound right now, in a word or two, for the bar. */
  soundTrouble?: string
}

export interface AudioLevels {
  system: number | null
  mic: number | null
}

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export type Segment = [number, number]

export interface RecordingMeta {
  width: number
  height: number
  fps: number
  duration: number
  yuv444: boolean
  hasAudio: boolean
}

export interface BrandFont {
  /** What it is called in the font menus. */
  name: string
  /** File name inside the app's fonts folder. */
  file: string
}

/** The person's own colours and fonts, offered everywhere something can be coloured or written. */
export interface Brand {
  colors: string[]
  fonts: BrandFont[]
}

/** A file added to the video (or the music file), as the editor sees it. */
export interface MediaInfo {
  id: string
  name: string
  kind: 'video' | 'image' | 'audio'
  duration: number
  width: number
  height: number
  hasAudio: boolean
  /** Where the editor's player can load it from. */
  url: string
}

export interface EditorSource {
  name: string
  url: string
  meta: RecordingMeta
  sizeBytes: number
  defaultName: string
  outputDir: string
  /** Formats this computer can write, and the one chosen as default in Settings. */
  formats: VideoFormat[]
  format: VideoFormat
  brand: Brand
  /** Whether another background behind the person can be chosen. */
  offerBackground: boolean
  /** The face camera recorded with this screen recording, if there was one. */
  camera: { info: MediaInfo; offset: number; background: CameraBackground } | null
  /** Which sounds the recording holds (computer sound, microphone). */
  tracks: { pc: boolean; mic: boolean }
  /** The computer sound and microphone taken out of the recording as files of their own (only when it holds both). */
  trackFiles: MediaInfo[]
  /** Where the person clicked while recording, where they pressed Z after it to zoom in, and whether clicks get a ring (only for a new recording). */
  clicks: { at: Click[]; spots: Click[]; ring: boolean }
  /** The shortcuts pressed while recording (only for a new recording, and only when that is switched on). */
  keys: Array<{ t: number; text: string }>
  /** The edit saved earlier (a recording that is opened again), with the files added to it. */
  saved?: { project: Project; media: MediaInfo[]; fileName: string; again?: Array<[string, CleanSound]> }
}

/** A recording kept as a project, as listed on the home panel. */
export interface ProjectEntry {
  id: string
  name: string
  savedAt: number
  /** Length of the edited video, seconds. */
  duration: number
  sizeBytes: number
  /** A small picture (data URL), or ''. */
  thumb: string
}

/** A picture the editor drew (a comment, an arrow, a title card…) for FFmpeg to lay over the video. */
export interface DrawnPicture {
  /** The overlay's id, or `card:<clip id>` for a title card. */
  key: string
  /** Where it goes, in pixels of the finished video. */
  x: number
  y: number
  width: number
  height: number
  png: Uint8Array
}

export interface SaveRequest {
  project: Project
  pictures: DrawnPicture[]
  fileName: string
  saveAs: boolean
  /** For 4:4:4 recordings: convert to 4:2:0 so Windows' player, phones and the web can play it. */
  compatible: boolean
  format: VideoFormat
  /** Save the upright version: where its window is all through the video (the project is one made for it, see shared/upright.ts). */
  upright?: Glide[]
}

/** What the editor sends to make a quick preview of the finished video. */
export interface PreviewRequest {
  project: Project
  pictures: DrawnPicture[]
  upright?: Glide[]
}

export interface ShotSource {
  width: number
  height: number
  defaultName: string
  outputDir: string
  format: ImageFormat
  formats: ImageFormat[]
}

export interface ShotSaveRequest {
  /** The edited (cropped / annotated) image as PNG bytes, or null to use the capture untouched. */
  png: Uint8Array | null
  fileName: string
  saveAs: boolean
  format: ImageFormat
}

export interface ShotCopyRequest {
  png: Uint8Array | null
}
