import type { BrowserWindow } from 'electron'

/**
 * Tells a window something, if it is still there. While a window closes its page is gone a moment before the window itself is; whoever talks to it in that moment gets an
 * error, and that must never get in the way of what is really going on (a recording that is being finished).
 */
export function tell(win: BrowserWindow | null | undefined, channel: string, ...what: unknown[]): void {
  try {
    if (win && !win.isDestroyed()) win.webContents.send(channel, ...what)
  } catch {
    // it has just closed
  }
}

/**
 * The app's own windows are kept out of what the app itself records, and out of its screenshots. For other programs they are windows like any other: somebody who wants to
 * show what they see, to get help or in a video about Screen Snap, has to be able to. (The bar, the countdown and the small camera window are only there during a recording,
 * and always kept out: see index.ts.)
 */
const windows = new Set<BrowserWindow>()
const reasons = new Set<'recording' | 'picture'>()

const apply = (win: BrowserWindow): void => {
  if (!win.isDestroyed()) win.setContentProtection(reasons.size > 0)
}

export function ownWindow(win: BrowserWindow): void {
  windows.add(win)
  win.once('closed', () => windows.delete(win))
  // (Windows was seen to forget it when it is set before a window is really on the screen)
  win.on('show', () => apply(win))
  apply(win)
}

export function keepOut(why: 'recording' | 'picture', on: boolean): void {
  const before = reasons.size > 0
  if (on) reasons.add(why)
  else reasons.delete(why)
  if (before !== reasons.size > 0) for (const w of windows) apply(w)
}
