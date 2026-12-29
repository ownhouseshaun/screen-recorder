import { statSync } from 'node:fs'
import { basename, extname } from 'node:path'
import { app, clipboard, net, shell, type IpcMain, type WebContents } from 'electron'
import { SHARE_NAMES, type SharedLink, type ShareResult, type ShareService, type ShareStatus } from '../../shared/share.ts'
import { KeyStore, type Cipher } from '../ai/keystore.ts'
import { deleteThere, makeLink, openUpload, safeUrl, SERVICES, ShareError, stopSharing, type Fetch, type Registration, type Service } from './services.ts'
import { renew, signIn, type Tokens } from './sign-in.ts'
import { sendFile } from './upload.ts'

/** What the owner registered the app as; put in when the app is built. Without it a service isn't offered. */
declare const __SHARE_APPS__: Partial<Record<ShareService, Registration>>

const KINDS: ShareService[] = ['google', 'microsoft']
const TYPES: Record<string, string> = { '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.mkv': 'video/x-matroska', '.webm': 'video/webm', '.gif': 'image/gif' }

/** Tests put pretend services on this very computer in place of the real ones (never in an installed app). */
function setup(): { apps: Partial<Record<ShareService, Registration>>; services: Record<ShareService, Service> } {
  const raw = !app.isPackaged && process.env.SCREEN_SNAP_SHARE_TEST
  if (!raw) return { apps: typeof __SHARE_APPS__ === 'undefined' ? {} : __SHARE_APPS__, services: SERVICES }
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(raw)) return { apps: {}, services: SERVICES }
  const local = (k: ShareService): Service => ({ ...SERVICES[k], signIn: `${raw}/${k}/auth`, token: `${raw}/${k}/token`, revoke: SERVICES[k].revoke && `${raw}/${k}/revoke`, api: `${raw}/${k}` })
  return { apps: { google: { id: 'test-google', secret: 'not-secret' }, microsoft: { id: 'test-microsoft' } }, services: { google: local('google'), microsoft: local('microsoft') } }
}

export class Sharing {
  private readonly keys: KeyStore
  private readonly live = new Map<ShareService, Tokens>()
  private readonly set = setup()
  private job: AbortController | null = null

  constructor(file: string, cipher: Cipher) {
    this.keys = new KeyStore(file, cipher)
  }

  /** (Not on to another address when a service says so: the sign-in would go along.) */
  private readonly call: Fetch = (url, init) => net.fetch(url, { ...(init as RequestInit), redirect: 'error', credentials: 'omit' })

  status(): ShareStatus {
    return { safe: this.keys.canProtect, services: KINDS.filter((k) => this.set.apps[k]?.id).map((id) => ({ id, name: SHARE_NAMES[id], connected: this.keys.has(id) })) }
  }

  private about(k: ShareService): { service: Service; app: Registration; name: string; call: Fetch } {
    const a = this.set.apps[k]
    if (!a?.id) throw new ShareError(`${SHARE_NAMES[k] ?? 'This service'} isn’t available in this version.`)
    return { service: this.set.services[k], app: a, name: SHARE_NAMES[k], call: this.call }
  }

  private keep(k: ShareService, t: Tokens): Tokens {
    if (!t.refresh || !this.keys.set(k, t.refresh)) throw new ShareError('This computer can’t keep the sign-in safe, so nothing was connected.')
    this.live.set(k, t)
    return t
  }

  /** Something to get in with: what is still good, a renewed one, or (when `ask`) a new sign-in. */
  private async access(k: ShareService, ask: AbortSignal | null): Promise<string> {
    const now = this.live.get(k)
    if (now && now.until > Date.now()) return now.access
    const o = this.about(k)
    const kept = this.keys.get(k)
    if (kept) {
      try {
        return this.keep(k, await renew(o, kept)).access
      } catch (e) {
        if (!(e instanceof ShareError) || !e.signedOut) throw e instanceof ShareError ? e : new ShareError('There is no internet connection right now. Try again.')
        this.forget(k)
        if (!ask) throw e
      }
    }
    if (!ask) throw new ShareError(`Connect ${o.name} first.`, true)
    return this.keep(k, await signIn({ ...o, open: (url) => void shell.openExternal(url), signal: ask })).access
  }

  private forget(k: ShareService): void {
    this.live.delete(k)
    this.keys.forget(k)
  }

  /** Sends a video that was saved to the person's storage, and makes a link to it. */
  async share(k: ShareService, path: string, page: WebContents): Promise<ShareResult> {
    if (this.job) return { ok: false, error: 'A video is being sent already.' }
    const job = (this.job = new AbortController())
    const tell = (phase: 'signin' | 'upload' | 'link', percent: number): void => {
      if (!page.isDestroyed()) page.send('share:progress', { phase, percent })
    }
    let to: string | null = null
    try {
      const o = this.about(k)
      if (!this.keys.canProtect) throw new ShareError('This computer can’t keep the sign-in safe, so sharing isn’t possible here.')
      tell('signin', 0)
      let token = await this.access(k, job.signal)
      const { size } = statSync(path)
      tell('upload', 0)
      const type = TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream'
      try {
        to = await openUpload(k, o.service, this.call, token, basename(path), size, type, job.signal)
      } catch (e) {
        // the person took the permission back on the service's own pages: ask again, once
        if (!(e instanceof ShareError) || !e.signedOut) throw e
        this.live.delete(k)
        token = await this.access(k, job.signal)
        to = await openUpload(k, o.service, this.call, token, basename(path), size, type, job.signal)
      }
      if (!safeUpload(to, o.service)) throw new ShareError(`${o.name} gave no address to send the video to.`)
      const file = await sendFile({ path, size, to, unit: o.service.unit, askWith: o.service.askWith, call: this.call, name: o.name, signal: job.signal, progress: (sent) => tell('upload', Math.floor((sent / size) * 100)) })
      to = null
      tell('link', 100)
      const link = await makeLink(k, o.service, this.call, await this.access(k, null), file)
      await clipboard.writeText(link.url).catch(() => undefined)
      return { ok: true, link }
    } catch (e) {
      const stopped = job.signal.aborted
      if (to) void this.call(to, { method: 'DELETE' }).catch(() => undefined) // nothing half sent stays there
      return { ok: false, cancelled: stopped, error: stopped ? 'Stopped.' : e instanceof ShareError ? e.message : 'There is no internet connection right now. Try again.' }
    } finally {
      this.job = null
    }
  }

  cancel(): void {
    this.job?.abort()
  }

  get busy(): boolean {
    return !!this.job
  }

  async undo(link: SharedLink, how: 'unshare' | 'delete'): Promise<{ ok: boolean; error?: string }> {
    try {
      const o = this.about(link.service)
      const token = await this.access(link.service, null)
      await (how === 'delete' ? deleteThere : stopSharing)(link.service, o.service, this.call, token, String(link.id))
      return { ok: true }
    } catch (e) {
      return { ok: false, error: e instanceof ShareError ? e.message : 'There is no internet connection right now. Try again.' }
    }
  }

  /** Forgets the sign-in here, and tells the service when it wants to know. */
  async disconnect(k: ShareService): Promise<void> {
    const kept = this.keys.get(k)
    const { revoke } = this.set.services[k] ?? {}
    this.forget(k)
    if (kept && revoke) await this.call(revoke, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: kept }).toString() }).catch(() => undefined)
  }
}

/** The pieces only go where the service itself lives (or, in tests, to this computer). */
function safeUpload(to: string, s: Service): boolean {
  const local = /^http:\/\/127\.0\.0\.1:\d+\//
  return local.test(s.api) ? local.test(to) : !!safeUrl(to)
}

const isKind = (k: unknown): k is ShareService => k === 'google' || k === 'microsoft'
const isLink = (l: unknown): l is SharedLink => !!l && isKind((l as SharedLink).service) && typeof (l as SharedLink).id === 'string' && (l as SharedLink).id.length < 300

/** `allowed`: may this page share that file? Only videos the editor saved itself. */
export function registerSharing(ipc: IpcMain, sharing: Sharing, allowed: (page: WebContents, path: string) => boolean): void {
  ipc.handle('share:status', () => sharing.status())
  ipc.handle('share:start', (e, k: unknown, path: unknown): Promise<ShareResult> | ShareResult =>
    isKind(k) && typeof path === 'string' && allowed(e.sender, path) ? sharing.share(k, path, e.sender) : { ok: false, error: 'This video can’t be shared.' })
  ipc.handle('share:cancel', () => sharing.cancel())
  ipc.handle('share:undo', (_e, link: unknown, how: unknown) => (isLink(link) && (how === 'unshare' || how === 'delete') ? sharing.undo(link, how) : { ok: false, error: 'Nothing to take back.' }))
  ipc.handle('share:disconnect', (_e, k: unknown) => (isKind(k) ? sharing.disconnect(k) : undefined))
  ipc.handle('share:open', (_e, url: unknown) => {
    const safe = safeUrl(url)
    // only the services' own pages
    if (safe && /(^|\.)(google\.com|1drv\.ms|live\.com|sharepoint\.com|onedrive\.com)$/.test(new URL(safe).hostname)) void shell.openExternal(safe)
  })
  ipc.handle('share:copy', (_e, url: unknown) => {
    const safe = safeUrl(url)
    if (safe) void clipboard.writeText(safe).catch(() => undefined)
  })
}
