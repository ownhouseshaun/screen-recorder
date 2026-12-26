import type { SharedLink, ShareService } from '../../shared/share.ts'

/** What the app is registered as with a service. For a desktop app none of this is a secret (Google calls one part so; it can't be one in a program people have). */
export interface Registration {
  id: string
  secret?: string
}

/** Where a service is and how it wants things. The addresses can be changed by tests only. */
export interface Service {
  signIn: string
  token: string
  revoke: string | null
  api: string
  scope: string
  /** Extra words for the sign-in page. */
  ask: Record<string, string>
  /** The host in the address the answer comes back to (Microsoft only takes "localhost" with any port, Google rather has the number). */
  host: '127.0.0.1' | 'localhost'
  /** An upload goes in pieces of a multiple of this. */
  unit: number
  /** How the upload address is asked how far the file got. */
  askWith: 'PUT' | 'GET'
}

export const SERVICES: Record<ShareService, Service> = {
  google: {
    signIn: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    revoke: 'https://oauth2.googleapis.com/revoke',
    api: 'https://www.googleapis.com',
    scope: 'https://www.googleapis.com/auth/drive.file',
    ask: { access_type: 'offline', prompt: 'consent' },
    host: '127.0.0.1',
    unit: 256 * 1024,
    askWith: 'PUT'
  },
  microsoft: {
    signIn: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
    token: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    revoke: null,
    api: 'https://graph.microsoft.com/v1.0',
    scope: 'Files.ReadWrite offline_access',
    ask: { prompt: 'select_account' },
    host: 'localhost',
    unit: 320 * 1024,
    askWith: 'GET'
  }
}

export const FOLDER = 'Screen Snap'
export type Fetch = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string | Uint8Array; signal?: AbortSignal }) => Promise<Response>

/** An answer that means something to the person. */
export class ShareError extends Error {
  /** The sign-in is no longer good: it has to be done again. */
  readonly signedOut: boolean
  constructor(message: string, signedOut = false) {
    super(message)
    this.signedOut = signedOut
  }
}

export async function explain(res: Response, name: string): Promise<ShareError> {
  const text = await res.text().catch(() => '')
  if (res.status === 401) return new ShareError(`Your sign-in to ${name} is no longer valid. Connect it again.`, true)
  if (/storageQuotaExceeded|quotaLimitReached|insufficientStorage/i.test(text) || res.status === 507) return new ShareError(`Your ${name} is full. Make some room there and try again.`)
  if (res.status === 403 && /rateLimit|userRateLimit/i.test(text)) return new ShareError(`${name} is busy. Try again in a minute.`)
  if (res.status === 403) return new ShareError(`${name} didn’t allow it. If this is a work or school account, its administrator may have to allow it.`)
  if (res.status === 429 || res.status >= 500) return new ShareError(`${name} is busy. Try again in a minute.`)
  return new ShareError(`${name} didn’t accept the video (${res.status}).`)
}

const json = async (res: Response): Promise<Record<string, unknown>> => (await res.json().catch(() => ({}))) as Record<string, unknown>
const headers = (token: string, more: Record<string, string> = {}): Record<string, string> => ({ authorization: `Bearer ${token}`, ...more })
const JSON_BODY = { 'content-type': 'application/json; charset=UTF-8' }

/** Opens an upload: the address the pieces go to. */
export async function openUpload(kind: ShareService, s: Service, call: Fetch, token: string, name: string, size: number, type: string, signal: AbortSignal): Promise<string> {
  const label = kind === 'google' ? 'Google Drive' : 'OneDrive'
  if (kind === 'google') {
    const folder = await googleFolder(s, call, token, signal)
    const res = await call(`${s.api}/upload/drive/v3/files?uploadType=resumable&fields=id,webViewLink`, {
      method: 'POST', signal, headers: headers(token, { ...JSON_BODY, 'x-upload-content-type': type, 'x-upload-content-length': String(size) }), body: JSON.stringify({ name, ...(folder ? { parents: [folder] } : {}) })
    })
    const to = res.headers.get('location')
    if (!res.ok || !to) throw await explain(res, label)
    return to
  }
  const res = await call(`${s.api}/me/drive/root:/${encodeURIComponent(FOLDER)}/${encodeURIComponent(name)}:/createUploadSession`, {
    method: 'POST', signal, headers: headers(token, JSON_BODY), body: JSON.stringify({ item: { '@microsoft.graph.conflictBehavior': 'rename' } })
  })
  const to = res.ok ? (await json(res)).uploadUrl : null
  if (typeof to !== 'string') throw await explain(res, label)
  return to
}

/** The app's own folder in Google Drive (it only sees files it made itself, so this finds no other one). No folder is no reason to stop. */
async function googleFolder(s: Service, call: Fetch, token: string, signal: AbortSignal): Promise<string | null> {
  const q = encodeURIComponent(`name = '${FOLDER}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`)
  const found = await call(`${s.api}/drive/v3/files?q=${q}&fields=files(id)&pageSize=1`, { signal, headers: headers(token) })
  if (found.status === 401) throw await explain(found, 'Google Drive')
  const list = (await json(found)).files as Array<{ id?: string }> | undefined
  if (list?.[0]?.id) return list[0].id
  const made = await call(`${s.api}/drive/v3/files?fields=id`, { method: 'POST', signal, headers: headers(token, JSON_BODY), body: JSON.stringify({ name: FOLDER, mimeType: 'application/vnd.google-apps.folder' }) })
  const id = made.ok ? (await json(made)).id : null
  return typeof id === 'string' ? id : null
}

/** Makes the link to a file that was uploaded. */
export async function makeLink(kind: ShareService, s: Service, call: Fetch, token: string, file: Record<string, unknown>, signal?: AbortSignal): Promise<SharedLink> {
  const id = String(file.id ?? '')
  if (!id) throw new ShareError('The video arrived, but no link came back. It is in your storage, in the folder “Screen Snap”.')
  if (kind === 'google') {
    const give = (body: object): Promise<Response> => call(`${s.api}/drive/v3/files/${encodeURIComponent(id)}/permissions?fields=id`, { method: 'POST', signal, headers: headers(token, JSON_BODY), body: JSON.stringify(body) })
    const res = await give({ role: 'reader', type: 'anyone' })
    if (!res.ok) throw await explain(res, 'Google Drive')
    return { service: kind, id, url: safeUrl(file.webViewLink) ?? `https://drive.google.com/file/d/${encodeURIComponent(id)}/view`, reach: 'anyone' }
  }
  for (const scope of ['anonymous', 'organization'] as const) {
    const res = await call(`${s.api}/me/drive/items/${encodeURIComponent(id)}/createLink`, { method: 'POST', signal, headers: headers(token, JSON_BODY), body: JSON.stringify({ type: 'view', scope }) })
    const url = res.ok ? safeUrl(((await json(res)).link as { webUrl?: unknown } | undefined)?.webUrl) : null
    if (url) return { service: kind, id, url, reach: scope === 'anonymous' ? 'anyone' : 'company' }
    if (scope === 'organization' || res.status === 401) throw await explain(res, 'OneDrive')
  }
  throw new ShareError('OneDrive gave no link.')
}

/** Only a web address is ever shown, copied or opened. */
export function safeUrl(u: unknown): string | null {
  try {
    const url = new URL(String(u))
    return url.protocol === 'https:' ? url.href : null
  } catch {
    return null
  }
}

/** Takes the link back: nobody but the owner can open the file any more. */
export async function stopSharing(kind: ShareService, s: Service, call: Fetch, token: string, id: string): Promise<void> {
  const label = kind === 'google' ? 'Google Drive' : 'OneDrive'
  const base = kind === 'google' ? `${s.api}/drive/v3/files/${encodeURIComponent(id)}` : `${s.api}/me/drive/items/${encodeURIComponent(id)}`
  const res = await call(`${base}/permissions${kind === 'google' ? '?fields=permissions(id,type)' : ''}`, { headers: headers(token) })
  if (!res.ok) throw await explain(res, label)
  const body = await json(res)
  const all = (kind === 'google' ? body.permissions : body.value) as Array<{ id?: string; type?: string; link?: unknown }> | undefined
  for (const p of all ?? []) {
    if (!p.id || !(kind === 'google' ? p.type === 'anyone' : p.link)) continue
    const gone = await call(`${base}/permissions/${encodeURIComponent(p.id)}`, { method: 'DELETE', headers: headers(token) })
    if (!gone.ok && gone.status !== 404) throw await explain(gone, label)
  }
}

export async function deleteThere(kind: ShareService, s: Service, call: Fetch, token: string, id: string): Promise<void> {
  const res = await call(kind === 'google' ? `${s.api}/drive/v3/files/${encodeURIComponent(id)}` : `${s.api}/me/drive/items/${encodeURIComponent(id)}`, { method: 'DELETE', headers: headers(token) })
  if (!res.ok && res.status !== 404) throw await explain(res, kind === 'google' ? 'Google Drive' : 'OneDrive')
}
