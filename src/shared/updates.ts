export type UpdateState = 'unsupported' | 'idle' | 'checking' | 'none' | 'available' | 'downloading' | 'ready' | 'error'

export interface UpdateStatus {
  state: UpdateState
  /** The version that is running now. */
  current: string
  /** The newer version, once one has been found. */
  latest?: string
  /** 0–100 while downloading. */
  percent?: number
  /** Why updates are unavailable ('unsupported') or what went wrong ('error'). */
  detail?: string
  /** True when updates are only announced and the person installs them by hand (e.g. an unsigned Mac build). */
  notifyOnly?: boolean
  /** True when found updates are downloaded only after a click (automatic updates are switched off). */
  manualDownload?: boolean
}

/**
 * A new version is to show up by itself as soon as it is there, without anybody clicking "Check now". So while the app is open it glances this often (ms) at the one tiny file
 * that names the newest version. Nothing of that is seen, also when it fails; only when there is something new does the real check begin.
 */
export const GLANCE_EVERY = 15 * 1000
/** When a glance fails (no internet, or the server is busy) it leaves it alone for this long (ms). */
export const GLANCE_REST = 3 * 60 * 1000
/** And this often it does the whole check anyway (ms). */
export const LOOK_EVERY = 60 * 60 * 1000

/** The version that a feed file (latest.yml) names, or '' when it isn't one. */
export const versionIn = (feed: string): string => /^version:\s*['"]?(\d+\.\d+\.\d+)['"]?\s*$/m.exec(feed)?.[1] ?? ''
/** Is `a` newer than `b`? */
export const isNewer = (a: string, b: string): boolean => {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number))
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0)
  return false
}
/** Coming back to the window looks again if the last look was longer ago than this (ms). */
export const STALE_AFTER = 60 * 1000

/** The one-line status shown in Settings → Updates. */
export function updateLine(s: UpdateStatus): string {
  switch (s.state) {
    case 'unsupported':
      return s.detail ?? 'Updates are not available for this copy.'
    case 'idle':
      return 'Not checked yet.'
    case 'checking':
      return 'Checking for updates…'
    case 'none':
      return 'You’re up to date.'
    case 'available':
      return s.notifyOnly || s.manualDownload ? `Version ${s.latest} is available.` : `Version ${s.latest} found — downloading…`
    case 'downloading':
      return `Downloading version ${s.latest}… ${Math.round(s.percent ?? 0)}%`
    case 'ready':
      return `Version ${s.latest} is ready to install.`
    case 'error':
      return `Couldn’t check for updates — ${s.detail ?? 'unknown problem'}.`
  }
}

/** The one button Settings → Updates shows when there is something to do (instead of "Check now"). */
export interface UpdateButton {
  action: 'restart' | 'download' | 'open'
  label: string
}

/** Is there an update the person can do something about (found, downloading or ready)? Marks the Settings section. */
export const updateWaiting = (s: UpdateStatus): boolean => s.state === 'available' || s.state === 'downloading' || s.state === 'ready'

/** What the button in Settings → Updates does, or null when there is nothing to click (the progress is in the status line). */
export function updateButton(s: UpdateStatus): UpdateButton | null {
  if (s.state === 'ready') return { action: 'restart', label: 'Restart to update' }
  if (s.state === 'available' && s.notifyOnly) return { action: 'open', label: 'Get the update' }
  if (s.state === 'available' && s.manualDownload) return { action: 'download', label: 'Update now' }
  return null
}

/** No internet for a moment (the computer has only just woken up, say): it looks again after this long, each time a little later (ms). */
export const LOOK_AGAIN = [20_000, 90_000, 600_000]
const UNREACHABLE = 'couldn’t reach the update server (check your internet connection)'
/** When to look again by itself after a check: ms from now, or null (it went well, it is something else, or it was tried often enough). */
export const lookAgainIn = (s: UpdateStatus, failed: number): number | null => (s.state === 'error' && s.detail === UNREACHABLE ? (LOOK_AGAIN[failed] ?? null) : null)

/** A readable reason for a failed check. */
export function friendlyUpdateError(message: string): string {
  const m = message.toLowerCase()
  if (/enotfound|econnrefused|etimedout|econnreset|network|socket|getaddrinfo|err_internet|err_name_not_resolved/.test(m)) return UNREACHABLE
  if (/404|not found|cannot find latest|no published versions/.test(m)) return 'no update has been published yet'
  if (/403|401|unauthor|forbidden/.test(m)) return 'the update server refused the request'
  const first = message.split('\n')[0].replace(/^Error:\s*/i, '').trim()
  return first.length > 120 ? `${first.slice(0, 117)}…` : first || 'unknown problem'
}
