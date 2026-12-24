import { execFile } from 'node:child_process'
import { app, screen, type Display } from 'electron'
import { helperPath } from './helper.ts'
import { onDisplay, parseWindows, type OpenWindow } from './window-list.ts'
import type { Rect } from '../shared/types.ts'

/** The windows of other programs that are open now, front-most first. */
export function openWindows(): Promise<OpenWindow[]> {
  // (the tests on other systems say which windows there are)
  if (!app.isPackaged && process.env.SCREEN_SNAP_WINDOWS) return Promise.resolve(parseWindows(process.env.SCREEN_SNAP_WINDOWS))
  const helper = helperPath()
  if (!helper) return Promise.resolve([])
  return new Promise((resolve) => {
    execFile(helper, ['windows', String(process.pid)], { windowsHide: true, timeout: 8000, encoding: 'utf8' }, (err, stdout) => resolve(err ? [] : parseWindows(stdout)))
  })
}

/** Brings a window to the front, so that nothing lies over it while it is recorded. */
export function bringToFront(id: string): Promise<void> {
  const helper = helperPath()
  if (!helper || !/^\d+$/.test(id)) return Promise.resolve()
  return new Promise((resolve) => execFile(helper, ['front', id], { windowsHide: true, timeout: 4000 }, () => resolve()))
}

/** A window's place on one display, in the display's own pixels (what the overlay draws), whole pixels and inside the display. */
export function placeOn(w: OpenWindow, d: Display): Rect | null {
  const r = process.platform === 'win32' ? screen.screenToDipRect(null, w.rect) : w.rect
  const on = onDisplay(r, d.bounds)
  if (!on) return null
  const x = Math.ceil(on.x - d.bounds.x)
  const y = Math.ceil(on.y - d.bounds.y)
  return { x, y, width: Math.floor(on.x + on.width - d.bounds.x) - x, height: Math.floor(on.y + on.height - d.bounds.y) - y }
}
