/** Sharing a saved video through the person's own storage. What pages know about it: never a key or an address to upload to. */
export type ShareService = 'google' | 'microsoft'

export const SHARE_NAMES: Record<ShareService, string> = { google: 'Google Drive', microsoft: 'OneDrive' }

export interface ShareStatus {
  /** The services this build can use (none: sharing isn't offered at all). */
  services: Array<{ id: ShareService; name: string; connected: boolean }>
  /** Can this computer keep the sign-in safe? */
  safe: boolean
}

export interface SharedLink {
  service: ShareService
  /** The file in their storage. */
  id: string
  url: string
  /** Who can open it: everyone with the link, or only people in the same company (when the company doesn't allow more). */
  reach: 'anyone' | 'company'
}

export type ShareResult = { ok: true; link: SharedLink } | { ok: false; error: string; cancelled?: boolean }

export interface ShareProgress {
  phase: 'signin' | 'upload' | 'link'
  /** 0–100 */
  percent: number
}
