import type { CameraBackground } from './cutout.ts'
import type { Keys, ShowMe } from './howto.ts'
import type { SharedLink, ShareProgress, ShareResult, ShareService, ShareStatus } from './share.ts'
import type { RawPlan } from './ai.ts'
import type { Sample } from './ai-look.ts'
import type { AiProvider, AiTier } from './ai-providers.ts'
import type { CleanSound, Project } from './project.ts'
import type { Segment } from './transcript.ts'
import type { UpdateStatus } from './updates.ts'
import type {
  AudioLevels, Brand, BrandFont, CameraInfo, Capabilities, EditorSource, MediaInfo, MicInfo, PreviewRequest, ProjectEntry, RecordingStatus, Rect, SaveRequest, Settings, ShotCopyRequest,
  ShotSaveRequest, ShotSource
} from './types.ts'

/** What a window may know about the AI helper: never the key itself, only whether one is saved. */
export interface AiStatus {
  enabled: boolean
  provider: AiProvider
  tier: AiTier
  /** The model that will be asked (its Anthropic name, or what was typed). */
  model: string
  /** 'Anthropic · Balanced' */
  label: string
  keySaved: boolean
  /** Custom: a key is saved, but for another address (so it is not used here). */
  keyElsewhere: boolean
  keyRequired: boolean
  /** Can this computer lock a key safely? (If not, no key is saved.) */
  canProtectKey: boolean
  /** Turned on, and everything needed is there. */
  ready: boolean
  /** What is missing, in plain words ('' when ready or turned off). */
  problem: string
  /** Can the model read pictures (known for Anthropic; for the others after pressing Test)? */
  pictures: 'yes' | 'no' | 'unknown'
  /** Can an answer be reported (see support.ts)? */
  report: boolean
  /** Who makes new pictures ('OpenAI'), or '' when nobody does; then `noMaker` says why. */
  maker: string
  noMaker: string
}

/** A new picture, described in words. */
export interface AiPictureAsk {
  prompt: string
  /** Width ÷ height. */
  aspect: number
}

export interface AiMade {
  data: Uint8Array
  ext: 'png' | 'jpg' | 'webp'
  mime: string
  width: number
  height: number
  /** 'about 3¢', or '' when the service doesn't say. */
  cost: string
}

export interface AiTestLine {
  label: string
  state: 'ok' | 'warn' | 'fail'
  note: string
}

export interface AiTestResult {
  lines: AiTestLine[]
  pictures: boolean | null
  works: boolean
}

/** The models a service offers, or why there is no list. */
export type AiModels = { models: string[] } | { error: string }

export type AiAnswer = { ok: true; raw: RawPlan; cost: string; /** The same in US cents (null: not known). */ cents: number | null } | { ok: false; error: string; kind: string }

export interface AiVideoAsk {
  /** The video as words (see buildVideoDigest). */
  digest: string
  request: string
  /** The person allows still pictures, but none are sent yet: the AI may answer that it has to see the video. */
  mayLook?: boolean
  /** Still pictures of the video as JPEG, with the words that go with each. */
  pictures?: Array<{ jpeg: Uint8Array; caption: string }>
}

/** The steps of a written guide, for the AI helper to put into words. */
export interface AiGuideAsk {
  title: string
  steps: Array<{ n: number; text: string }>
  pictures: Array<{ jpeg: Uint8Array; caption: string }>
}

/** A written guide to save: the pictures are finished (marked, and without what is private). */
export interface GuideSave {
  format: 'pdf' | 'docx' | 'html'
  title: string
  intro: string
  steps: Array<{ text: string; jpeg: Uint8Array; width: number; height: number }>
}

/** One still picture of a video, made small for the AI helper. */
export interface LookSpec {
  media: string
  still: boolean
  /** Seconds into the file. */
  time: number
  crop: Rect | null
  width: number
  height: number
  /** Parts the person has already hidden: painted black. */
  hide: Rect[]
}

export interface AiShotAsk {
  /** The picture to look at, already made smaller, as PNG bytes. */
  png: Uint8Array
  width: number
  height: number
  request: string
  /** What is already drawn on it, in words. */
  existing: string[]
}

/** A picture of the person's own for behind the camera. */
export interface OwnPicture {
  id: string
  url: string
}

export interface OwnPicturesApi {
  /** The newest first. `also`: one that is used, also when it was taken off the list. */
  ownPictures(also?: string): Promise<OwnPicture[]>
  /** Keeps a picture (a JPEG) on this computer; gives its name, or null when it isn't one. */
  addPicture(jpeg: Uint8Array): Promise<string | null>
  removePicture(id: string): Promise<void>
}

/** Another background behind the person, seen live (see main/person.ts). */
export interface PersonApi {
  /** Whether that is possible on this computer. */
  canFindPerson(): Promise<boolean>
  /**
   * How much of every point is the person (0–255), or null when it can't be done. `who`: a number for each camera that is seen. `rgb`: three bytes a point. `first`: this picture has nothing to do with the one before.
   * `careful`: a recording is running, and that comes first.
   */
  findPerson(who: number, rgb: Uint8Array, w: number, h: number, how: { first: boolean; careful: boolean }): Promise<Uint8Array | null>
  /** It isn't needed any more for now. */
  personDone(who: number): void
}

export interface Api extends OwnPicturesApi, PersonApi {
  getCapabilities(refresh?: boolean): Promise<Capabilities>
  getSettings(): Promise<Settings>
  setSettings(patch: Partial<Settings>): Promise<Settings>
  chooseOutputDir(): Promise<Settings>
  /** Opens the folder picker for screenshots; resolves with the chosen folder, or null if cancelled. */
  chooseShotDir(): Promise<string | null>
  openShotDir(): Promise<void>
  toggleRecording(): Promise<void>
  /** Pauses a recording, or picks it up again from the same point if it is paused. */
  togglePause(): Promise<void>
  /** Starts a screenshot (or cancels one that is waiting for you to pick an area). */
  takeScreenshot(): Promise<void>
  getStatus(): Promise<RecordingStatus>
  openOutputDir(): Promise<void>
  openLogs(): Promise<void>
  showLastRecording(): Promise<void>
  playLastRecording(): Promise<void>
  showLastShot(): Promise<void>
  openLastShot(): Promise<void>
  openReview(): Promise<void>
  /** Recordings kept as projects (newest first), to open again. */
  listProjects(): Promise<ProjectEntry[]>
  openProject(id: string): Promise<{ ok: boolean; reason?: string }>
  /** Asks first; false when the person said no. */
  deleteProject(id: string): Promise<boolean>
  onProjectsChanged(cb: () => void): () => void
  testAudio(on: boolean): Promise<string[]>
  /** The cameras on this computer (opens the camera for a moment so they can be named). */
  listCameras(): Promise<CameraInfo[]>
  fitHeight(height: number): Promise<void>
  getUpdateStatus(): Promise<UpdateStatus>
  checkForUpdates(): Promise<UpdateStatus>
  /** Downloads a found update (when automatic downloading is off) or, on a build that can't self-update, opens the download page. */
  downloadUpdate(): Promise<void>
  /** Restarts to finish an update that has been downloaded. ok=false with a reason when it isn't a good moment (recording, screenshot being edited). */
  installUpdate(): Promise<{ ok: boolean; reason?: string }>
  onUpdate(cb: (status: UpdateStatus) => void): () => void
  onStatus(cb: (status: RecordingStatus) => void): () => void
  onLevels(cb: (levels: AudioLevels) => void): () => void
  onCapsChanged(cb: () => void): () => void
  /** The AI helper's state (the key is never included). */
  aiStatus(): Promise<AiStatus>
  /** Saves an account key, locked with this computer's own secret. */
  aiSaveKey(provider: AiProvider, key: string): Promise<{ ok: boolean; error?: string }>
  aiClearKey(provider: AiProvider): Promise<void>
  /** Checks the chosen service and model (answers, follows the plan format, reads pictures). */
  aiTest(): Promise<AiTestResult | { error: string }>
  /** Asks the chosen service (not Anthropic) for the names of its models. */
  aiModels(): Promise<AiModels>
  /** Opens the page where a key is made, in the browser. */
  aiOpenKeyPage(provider: AiProvider): Promise<void>
  onAiChanged(cb: () => void): () => void
  /** An editor asked for the AI helper's settings to be shown. */
  /** Opens "How to use Screen Snap", on a page of it. */
  openHowTo(page?: string): Promise<void>
  /** Something has to be pointed out ("Show me in the app"). */
  onShowMe(cb: (to: ShowMe) => void): void
  onShowAiSettings(cb: () => void): () => void
}

export interface AssetSave {
  /** 'recording', 'camera' or the id of an added file. */
  media: string
  from: number
  to: number
  what: 'video' | 'audio'
  name: string
}

export type EditorLoad = { source: EditorSource } | { error: string }

export interface EditorApi extends OwnPicturesApi, PersonApi {
  /** What is behind the person now. */
  setBackground(look: CameraBackground): Promise<void>
  /** How far it is with finding the person in every picture of the camera, for the finished video (0–1; 1: nothing is being done any more). */
  onMasks(cb: (part: number) => void): void
  /** What is being done while a video is made ('': the usual). */
  onStage(cb: (text: string) => void): void
  load(): Promise<EditorLoad>
  reveal(): Promise<void>
  makeProxy(): Promise<string>
  /** Opens the file picker: videos and pictures ('clip'), audio files ('music'), or everything at once ('any'). Many files can be chosen. */
  pickMedia(kind: 'clip' | 'music' | 'any'): Promise<MediaInfo[]>
  /** Adds files that were dropped onto the window. */
  addMedia(paths: string[], kind: 'clip' | 'music' | 'any'): Promise<MediaInfo[]>
  /** Saves one piece (a stretch of a file: its picture alone or its sound alone) as a file of its own. */
  saveAsset(spec: AssetSave): Promise<{ path?: string; error?: string }>
  /** Saves the edit so far next to the recording (called as the person works), so the recording can be opened again later. */
  /** `of`: the recording it is the edit of (`EditorSource.name`). */
  saveProject(req: { project: Project; fileName: string; of?: string }): Promise<boolean>
  /** The app is about to restart: write down the latest changes. */
  onFlush(cb: () => Promise<void>): void
  /** Is speech recognition part of this build, and is its model on this computer? */
  transcribeStatus(): Promise<{ engine: boolean; model: boolean; former: boolean; modelBytes: number; modelName: string } | null>
  /** Makes a copy of a sound without the noise behind the voice (or finds the one that was made before). The sound itself stays as it is. */
  cleanSound(req: { media: string; how: CleanSound; /** Soft voices are only left out when it looks like a TV. */ auto?: boolean; words?: Array<[number, number]> }): Promise<{ ok: true; info: MediaInfo; how: CleanSound; /** Seconds of soft voices that were left out. */ others: number } | { ok: false; error: string }>
  /** 0–100. */
  onCleanProgress(cb: (percent: number) => void): () => void
  cancelClean(): Promise<void>
  /** Which of these words of a sound (from, to in seconds) went out of it with the noise. */
  silentWords(req: { media: string; how: CleanSound; words: Array<[number, number]> }): Promise<Array<[number, number]>>
  /** Writes down the speech in one sound file ('recording', 'recording-mic', 'camera', or an added file); downloads the model first when needed. */
  transcribe(spec: { media: string; language: string }): Promise<{ ok: true; language: string; segments: Segment[]; by?: string } | { ok: false; error: string }>
  cancelTranscribe(): Promise<void>
  aiStatus(): Promise<AiStatus>
  /** Asks the AI helper for a plan for the video (words, and still pictures when they are given). */
  aiAsk(req: AiVideoAsk): Promise<AiAnswer>
  /** Has a new picture made and keeps it with the recording, like one that was added. */
  makePicture(req: AiPictureAsk): Promise<{ info: MediaInfo; cost: string } | { error: string }>
  /** Also stops looking through the video. */
  aiCancel(): Promise<void>
  /** Goes through a video file (on this computer) for the moments where the screen changes. Null when that can't be done. */
  lookChanges(spec: { media: string; crop: Rect | null }): Promise<Sample[] | null>
  /** When exactly the screen changed between two moments of a file (seconds). Null when that can't be told. */
  lookEdge(spec: { media: string; crop: Rect | null; from: number; to: number }): Promise<{ first: number; last: number } | null>
  /** One small still picture as JPEG (nothing is sent by this). */
  lookPicture(spec: LookSpec): Promise<Uint8Array | null>
  /** Asks the AI helper to write the title and the lines of a guide. */
  aiGuide(req: AiGuideAsk): Promise<AiAnswer>
  shareStatus(): Promise<ShareStatus>
  /** Sends a video that was saved to the person's own storage and makes a link (which is copied too). */
  share(service: ShareService, path: string): Promise<ShareResult>
  cancelShare(): Promise<void>
  onShareProgress(cb: (p: ShareProgress) => void): () => void
  undoShare(link: SharedLink, how: 'unshare' | 'delete'): Promise<{ ok: boolean; error?: string }>
  disconnectShare(service: ShareService): Promise<void>
  openShared(url: string): Promise<void>
  copyLink(url: string): Promise<void>
  /** Opens "How to use Screen Snap", on a page of it. */
  openHowTo(page?: string): Promise<void>
  /** Something has to be pointed out ("Show me in the app"). */
  onShowMe(cb: (to: ShowMe) => void): void
  /** Saves a written guide, asking where. Nothing comes back when the person changed their mind. */
  saveGuide(req: GuideSave): Promise<{ path?: string; error?: string }>
  /** Brings up the main window with Settings open at the AI helper. */
  aiOpenSettings(): Promise<void>
  /** Tell the maker about an answer that should not have been given: opens a message in the mail program. */
  aiReport(): Promise<void>
  /** The AI helper was turned on or off, or set up differently. */
  onAiChanged(cb: () => void): () => void
  onTranscribeProgress(cb: (p: { phase: 'model' | 'audio' | 'speech'; percent: number }) => void): () => void
  /** Saves a transcript as text or subtitles, asking where. */
  saveText(spec: { name: string; ext: 'txt' | 'srt' | 'vtt'; content: string }): Promise<{ path?: string; error?: string }>
  /** A picture of one moment of a video (`time` seconds into the file; the recording's crop is applied), registered like an added picture. */
  grabFrame(spec: { media: string; time: number; crop: Rect | null }): Promise<MediaInfo | { error: string }>
  /** The real location of a dropped file. */
  pathFor(file: File): string
  /** Loudness along an audio (or video) file, 0–1 per bucket, for drawing a waveform. */
  waveform(id: string, buckets: number): Promise<number[]>
  /** A row of small pictures across a video, as a data URL ('' if it has none). */
  strip(id: string, count: number): Promise<string>
  saveBrand(brand: Brand): Promise<Brand>
  pickFont(): Promise<BrandFont | null>
  fontData(file: string): Promise<Uint8Array>
  save(req: SaveRequest): Promise<{ ok: boolean; path?: string; error?: string }>
  cancelExport(): Promise<void>
  discard(): Promise<boolean>
  /** Makes a small, quick version of the finished video (speed, music, everything) so it can be watched before saving. */
  previewFinal(req: PreviewRequest): Promise<{ ok: boolean; url?: string; duration?: number; error?: string }>
  /** Done with this recording: the videos saved from it stay, the recording itself is removed. */
  finish(): Promise<boolean>
  /** Shows a video saved from this recording in its folder. */
  revealPath(path: string): Promise<void>
  /** How many pixels of the window are below the usable screen (under the taskbar), so the page can keep everything in view. */
  onBelowScreen(cb: (px: number) => void): () => void
  onProgress(cb: (fraction: number) => void): () => void
}

export type ShotLoad = { source: ShotSource } | { error: string }

export interface ShotApi {
  load(): Promise<ShotLoad>
  aiStatus(): Promise<AiStatus>
  /** Asks the AI helper for a plan for the picture. */
  aiAsk(req: AiShotAsk): Promise<AiAnswer>
  /** Has a new picture made. */
  makePicture(req: AiPictureAsk): Promise<{ ok: true; made: AiMade } | { ok: false; error: string; kind: string }>
  aiCancel(): Promise<void>
  /** Shows the main window with Settings open at the AI helper. */
  aiOpenSettings(): Promise<void>
  /** Tell the maker about an answer that should not have been given: opens a message in the mail program. */
  aiReport(): Promise<void>
  onAiChanged(cb: () => void): () => void
  /** The captured picture as PNG bytes. */
  bytes(): Promise<Uint8Array>
  save(req: ShotSaveRequest): Promise<{ ok: boolean; path?: string; error?: string }>
  copy(req: ShotCopyRequest): Promise<boolean>
  discard(edited: boolean): Promise<boolean>
  setDirty(dirty: boolean): void
}

/** What the user picked on one screen's overlay: an area (region mode), the whole screen, a window (its place in the list it was given), or nothing. */
export type OverlayResult = { rect: Rect } | { screen: true } | { window: number } | null

export interface OverlayApi {
  done(result: OverlayResult): void
}

export interface AudioConfigPayload {
  system: boolean
  systemVolume: number
  mic: string | null
  micVolume: number
  noiseSuppression: boolean
}

export interface CameraOpenPayload {
  /** 'default' for the system's first camera. */
  device: string
  /** Also record this microphone with the camera (used to line the camera up with the screen), or null. */
  mic: string | null
}

export interface CameraOpenResult {
  ok: boolean
  error?: string
  width?: number
  height?: number
  hasAudio?: boolean
}

export interface AudioBridgeApi {
  onCameraDevices(fn: () => Promise<CameraInfo[]>): void
  onCameraOpen(fn: (p: CameraOpenPayload) => Promise<CameraOpenResult>): void
  onCameraStart(fn: () => Promise<{ startedAt: number }>): void
  onCameraPause(fn: () => Promise<void>): void
  onCameraResume(fn: () => Promise<void>): void
  onCameraStop(fn: () => Promise<void>): void
  cameraChunk(chunk: Uint8Array): void
  onStart(fn: (cfg: AudioConfigPayload) => Promise<{ started: string[]; errors: string[] }>): void
  onStop(fn: () => Promise<void>): void
  onListDevices(fn: (opts?: { prime?: boolean }) => Promise<MicInfo[]>): void
  pcm(source: 'system' | 'mic', chunk: Float32Array): void
  levels(levels: AudioLevels): void
  trouble(t: SoundTrouble): void
}

/** A microphone, the sound of the computer, or the camera, that went away while it was recorded. */
export interface SoundTrouble {
  source: 'system' | 'mic' | 'camera'
  /** gone: silence for now; instead: it goes on with another device; back: it is all right again. */
  state: 'gone' | 'instead' | 'back'
  device: string
}

/** For the window "How to use Screen Snap". */
export interface HowToApi {
  load(): Promise<{ page: string; keys: Keys } | null>
  /** "Show me in the app": number `n` of the things a page can show (showsOf). What to say when that can’t be done now, or ''. */
  show(page: string, n: number): Promise<string>
  onPage(cb: (page: string) => void): void
}
