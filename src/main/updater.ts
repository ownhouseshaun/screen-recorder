import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, net, shell } from 'electron'
import { autoUpdater, type ProgressInfo, type UpdateDownloadedEvent, type UpdateInfo } from 'electron-updater'
import { friendlyUpdateError, GLANCE_EVERY, GLANCE_REST, isNewer, LOOK_EVERY, lookAgainIn, STALE_AFTER, updateWaiting, versionIn, type UpdateStatus } from '../shared/updates.ts'
import { startUpdate } from './helper.ts'

const LOCAL_FEED = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/
/** The tests can also read the "newer build" from one fixed GitHub release (to try GitHub's real download links). */
const TEST_FEED = /^https:\/\/github\.com\/ownhouseshaun\/screen-recorder\/releases\/download\/update-test\/?$/
const FIRST_CHECK_MS = 5_000

interface Deps {
  /** Is "download and install updates automatically" switched on? */
  auto: () => boolean
  /** A reason NOT to restart right now (recording, a screenshot being edited…), or null when it's fine. */
  busy: () => string | null
  /** Called just before the restart: put away what is open so that it can be opened again afterwards. */
  prepare: () => Promise<void>
}

/** The file that names the newest version (electron-updater's own names). */
const FEED_FILE = process.platform === 'darwin' ? 'latest-mac.yml' : process.platform === 'linux' ? 'latest-linux.yml' : 'latest.yml'
/** Where this copy gets its updates, as it was packaged. */
function feedOf(): string {
  try {
    return /^url:\s*(https:\/\/\S+)\s*$/m.exec(readFileSync(join(process.resourcesPath, 'app-update.yml'), 'utf8'))?.[1] ?? ''
  } catch {
    return ''
  }
}

/** Build-time facts stamped into the packaged package.json by CI. */
function appMeta(): { signedBuild: boolean; releasePage: string } {
  try {
    const j = JSON.parse(readFileSync(join(app.getAppPath(), 'package.json'), 'utf8'))
    return { signedBuild: j.signedBuild === true, releasePage: typeof j.releasePage === 'string' ? j.releasePage : '' }
  } catch {
    return { signedBuild: false, releasePage: '' }
  }
}

/**
 * The installed app updates itself: it looks for a newer version in the background, downloads only what changed, and installs
 * it the next time the app is closed (or when the person clicks "Restart to update"). Settings and unsaved recordings are kept
 * because they live outside the program folder.
 * On Windows the installing is done by the helper (helper.ts): it shows a small window, checks the result and opens the app again.
 */
export class Updater extends EventEmitter {
  private status: UpdateStatus
  private readonly meta = appMeta()
  private readonly notifyOnly: boolean
  private readonly unsupported: string | null
  private timer: NodeJS.Timeout | null = null
  private checking = false
  /** How often in a row the update server could not be reached, and the next try. */
  private failed = 0
  private again: NodeJS.Timeout | null = null
  private lastCheck = 0
  private readonly staleAfter: number
  private readonly every: number
  /** Where the newest version is named. */
  private readonly feed: string
  private glancing = false
  /** Not before this moment again. */
  private restUntil = 0
  /** The downloaded installer. */
  private installer = ''
  private restarting = false
  /** The app was asked for again while it was closing. */
  private reopenWanted = false
  private sessionEnding = false

  constructor(private readonly deps: Deps) {
    super()
    const feed = process.env.SCREEN_SNAP_UPDATE_FEED
    const override = feed && (LOCAL_FEED.test(feed) || TEST_FEED.test(feed)) ? feed : null // for tests only: a feed on this very computer, or the fixed test release
    // macOS only lets signed apps replace themselves; until the app is signed an update is announced and installed by hand.
    // tests can shorten "a while" (only together with their own feed)
    const staleTest = Number(process.env.SCREEN_SNAP_UPDATE_STALE_MS)
    this.staleAfter = override && staleTest > 0 ? staleTest : STALE_AFTER
    const everyTest = Number(process.env.SCREEN_SNAP_UPDATE_EVERY_MS)
    this.every = override && everyTest > 0 ? everyTest : GLANCE_EVERY
    this.feed = override ?? feedOf()
    this.notifyOnly = process.platform === 'darwin' && !this.meta.signedBuild
    this.unsupported = override
      ? null
      : !app.isPackaged
        ? 'This is a development copy, so it doesn’t update itself.'
        : (process as NodeJS.Process & { windowsStore?: boolean }).windowsStore
          ? 'This copy comes from the Microsoft Store, which updates it for you.'
          : process.env.PORTABLE_EXECUTABLE_FILE
          ? 'The portable version can’t update itself — install Screen Snap with the Setup file to get automatic updates.'
          : process.platform === 'linux'
            ? 'Automatic updates aren’t available on Linux yet.'
            : null
    this.status = this.unsupported
      ? { state: 'unsupported', current: app.getVersion(), detail: this.unsupported }
      : { state: 'idle', current: app.getVersion(), notifyOnly: this.notifyOnly }

    if (this.unsupported) return
    if (override) {
      autoUpdater.forceDevUpdateConfig = true
      autoUpdater.setFeedURL({ provider: 'generic', url: override })
    }
    // The library makes up a number for every computer and sends it along with each question, so that one computer can be told from another. This app has no use for
    // that, and nobody else should have it: everybody sends the same.
    Object.assign(autoUpdater, { stagingUserIdPromise: { value: Promise.resolve('00000000-0000-0000-0000-000000000000') } })
    autoUpdater.autoInstallOnAppQuit = true
    autoUpdater.allowDowngrade = false
    autoUpdater.logger = null
    autoUpdater.on('checking-for-update', () => {
      // (what is already known stays in sight while it looks again)
      if (!updateWaiting(this.status)) this.set({ state: 'checking', detail: undefined })
    })
    autoUpdater.on('update-available', (info: UpdateInfo) =>
      this.set({ state: 'available', latest: info.version, notifyOnly: this.notifyOnly, manualDownload: !this.deps.auto() && !this.notifyOnly })
    )
    autoUpdater.on('update-not-available', () => this.set({ state: 'none', latest: undefined, percent: undefined }))
    autoUpdater.on('download-progress', (p: ProgressInfo) => this.set({ state: 'downloading', percent: p.percent }))
    autoUpdater.on('update-downloaded', (info: UpdateDownloadedEvent) => {
      this.installer = info.downloadedFile
      this.set({ state: 'ready', latest: info.version, percent: 100 })
    })
    // Closed with an update waiting: it is installed now (this comes before the library's own way of doing that, which shows nothing).
    app.on('quit', (_e, code) => {
      if (this.restarting || code !== 0 || !this.waitsForQuit()) return
      if (this.sessionEnding || startUpdate(this.installer, this.status.latest!, this.reopenWanted)) autoUpdater.autoInstallOnAppQuit = false
    })
    // Windows is shutting down or signing out: an installer started now would be cut off half way and leave no app at all.
    app.on('browser-window-created', (_e, win) => win.on('session-end', () => (this.sessionEnding = true)))
    autoUpdater.on('error', (err: Error) => this.set({ state: 'error', detail: friendlyUpdateError(String(err?.message ?? err)) }))
  }

  private waitsForQuit(): boolean {
    return process.platform === 'win32' && this.status.state === 'ready' && !!this.installer && !!this.status.latest
  }

  get isRestarting(): boolean {
    return this.restarting
  }

  /** The app is closing and is asked for again: true when the update that is about to start will open it. */
  reopenAfterQuit(): boolean {
    if (this.restarting) return true
    this.reopenWanted = true
    return this.waitsForQuit()
  }

  getStatus(): UpdateStatus {
    return this.status
  }

  private set(patch: Partial<UpdateStatus>): void {
    this.status = { ...this.status, ...patch }
    this.emit('status', this.status)
  }

  /** Checks shortly after start-up; from then on a new version is noticed within seconds. */
  start(): void {
    if (this.unsupported) return
    this.lastCheck = Date.now() // the first look is booked below, so coming to the window during start-up doesn't add another
    this.timer = setTimeout(() => {
      void this.check()
      this.timer = setInterval(() => void this.glance(), this.every)
    }, FIRST_CHECK_MS)
  }

  /** Quietly: is there something new? Then the real check begins. */
  private async glance(): Promise<void> {
    if (this.glancing || this.checking || this.status.state === 'downloading' || this.status.state === 'ready') return
    if (Date.now() - this.lastCheck > LOOK_EVERY) return void this.check()
    if (!this.feed || Date.now() < this.restUntil || !net.isOnline()) return
    this.glancing = true
    try {
      const r = await net.fetch(`${this.feed.replace(/\/$/, '')}/${FEED_FILE}?noCache=${Date.now().toString(36)}`, { cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(15_000) })
      const newest = r.ok ? versionIn(await r.text()) : ''
      if (!newest) this.restUntil = Date.now() + GLANCE_REST
      // (one that has been found already, and waits for a click, isn't looked for again)
      else if (isNewer(newest, updateWaiting(this.status) ? (this.status.latest ?? '') : this.status.current)) {
        await this.check()
        // (it went wrong: it is tried again, but not at once)
        if (this.getStatus().state === 'error') this.restUntil = Date.now() + GLANCE_REST
      }
    } catch {
      this.restUntil = Date.now() + GLANCE_REST
    } finally {
      this.glancing = false
    }
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer)
    if (this.again) clearTimeout(this.again)
    this.timer = this.again = null
  }

  async check(): Promise<UpdateStatus> {
    if (this.unsupported || this.checking) return this.status
    // Don't look again while a download is under way or already finished.
    if (this.status.state === 'downloading' || this.status.state === 'ready') return this.status
    this.checking = true
    this.lastCheck = Date.now()
    try {
      autoUpdater.autoDownload = this.deps.auto() && !this.notifyOnly
      await autoUpdater.checkForUpdates()
    } catch (err) {
      this.set({ state: 'error', detail: friendlyUpdateError(String((err as Error)?.message ?? err)) })
    } finally {
      this.checking = false
    }
    if (this.again) clearTimeout(this.again)
    const wait = lookAgainIn(this.status, this.failed)
    this.failed = wait === null ? 0 : this.failed + 1
    this.again = wait === null ? null : setTimeout(() => void this.check(), wait)
    return this.status
  }

  /** Called when the person opens or returns to the window: looks again if it has been a while (the app may have been open for days). */
  checkIfStale(): void {
    if (this.unsupported || this.timer === null) return // not started yet: the first check is already booked
    if (Date.now() - this.lastCheck < this.staleAfter) return
    void this.check()
  }

  /** Starts the download of a found update — or, where the app can't install it itself, opens the download page. */
  async download(): Promise<void> {
    if (this.notifyOnly) {
      if (this.meta.releasePage) await shell.openExternal(this.meta.releasePage)
      return
    }
    if (this.status.state !== 'available') return
    try {
      await autoUpdater.downloadUpdate()
    } catch (err) {
      this.set({ state: 'error', detail: friendlyUpdateError(String((err as Error)?.message ?? err)) })
    }
  }

  /** Closes the app, installs the downloaded update and starts the new version. */
  async install(): Promise<{ ok: boolean; reason?: string }> {
    if (this.restarting) return { ok: true }
    if (this.status.state !== 'ready') return { ok: false, reason: 'No update is ready yet.' }
    const busy = this.deps.busy()
    if (busy) return { ok: false, reason: busy }
    this.restarting = true
    await this.deps.prepare().catch(() => undefined)
    if (startUpdate(this.installer, this.status.latest!, true)) {
      autoUpdater.autoInstallOnAppQuit = false // the helper does it
      app.quit()
      // Whatever might hold up the closing: everything is saved by now, so go.
      setTimeout(() => app.exit(0), 8000)
    } else setImmediate(() => autoUpdater.quitAndInstall(true, true))
    return { ok: true }
  }
}
