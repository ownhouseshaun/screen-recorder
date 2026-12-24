import type { Rect } from '../shared/types.ts'

/** A program's window that can be picked to record: its number in Windows, its title, and where it is on the desktop (in physical pixels). */
export interface OpenWindow {
  id: string
  title: string
  rect: Rect
}

/** Lines from the helper, front-most window first: "<number> <x> <y> <width> <height> <title>". */
export function parseWindows(stdout: string): OpenWindow[] {
  return stdout.split(/\r?\n/).flatMap((line) => {
    const m = /^(\d{1,20}) (-?\d{1,6}) (-?\d{1,6}) (\d{1,6}) (\d{1,6}) (.+)$/.exec(line)
    if (!m) return []
    const [x, y, width, height] = m.slice(2, 6).map(Number)
    return width >= 80 && height >= 60 ? [{ id: m[1], title: m[6].slice(0, 200), rect: { x, y, width, height } }] : []
  })
}

/** The part of `r` that is on a display, or null when (almost) none of it is. All in the same kind of pixels. */
export function onDisplay(r: Rect, bounds: Rect): Rect | null {
  const x = Math.max(r.x, bounds.x)
  const y = Math.max(r.y, bounds.y)
  const width = Math.min(r.x + r.width, bounds.x + bounds.width) - x
  const height = Math.min(r.y + r.height, bounds.y + bounds.height) - y
  return width >= 60 && height >= 40 ? { x, y, width, height } : null
}
