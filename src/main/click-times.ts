import type { Rect } from '../shared/types.ts'
import type { Click } from '../shared/auto-zoom.ts'
import { isOwnShortcut, shortcutLabel, type KeyPress } from '../shared/key-labels.ts'

/** A mouse button going down (or up) somewhere on the desktop: clock time in ms, place in physical pixels. */
export interface RawClick {
  at: number
  x: number
  y: number
  up?: true
  right?: true
  what?: { kind: string; name: string }
}

/** One line from the helper: "zoom 1766570000123 640 360", Z was pressed right after a click there. */
export function parseSpot(line: string): RawClick | null {
  const m = /^zoom (\d{10,16}) (-?\d+) (-?\d+)$/.exec(line.trim())
  return m ? { at: Number(m[1]), x: Number(m[2]), y: Number(m[3]) } : null
}

/** One stretch of a recording (there are several when it was paused). */
export interface Stretch {
  /** Clock time (ms) of its first picture. */
  clock: number
  /** Where it starts in the finished recording, and how long it is, in seconds. */
  offset: number
  length: number
}

/** A press let go further away than this (part of the picture's width) was a drag. */
const DRAG = 0.03
const MOST = 5000

/** One line from the helper: "down 1766570000123 640 360", with " r" behind it for the right button. */
export function parseClick(line: string): RawClick | null {
  const m = /^(down|up) (\d{10,16}) (-?\d+) (-?\d+)( r)?$/.exec(line.trim())
  return m ? { at: Number(m[2]), x: Number(m[3]), y: Number(m[4]), ...(m[1] === 'up' ? { up: true as const } : {}), ...(m[5] ? { right: true as const } : {}) } : null
}

/** One line from the helper: "what 1766570000123 button Save", about the click of that time. */
export function parseWhat(line: string): { at: number; what: { kind: string; name: string } } | null {
  const m = /^what (\d{10,16}) ([a-z]{1,20})(?: (.{1,80}))?$/u.exec(line.trim())
  return m ? { at: Number(m[1]), what: { kind: m[2], name: (m[3] ?? '').trim() } } : null
}

/** A shortcut that was pressed: clock time in ms, the key's Windows number, and which of Ctrl, Alt, Shift and Win were held. */
export interface RawKey {
  at: number
  vk: number
  mods: number
}

/** One line from the helper: "key 1766570000123 67 1" (Ctrl + C). */
export function parseKey(line: string): RawKey | null {
  const m = /^key (\d{10,16}) (\d{1,3}) (\d{1,2})$/.exec(line.trim())
  return m ? { at: Number(m[1]), vk: Number(m[2]), mods: Number(m[3]) } : null
}

/** Shortcuts → shortcuts in the video, at their time in it. The app's own (`own`) are left out. */
export function videoKeys(raw: RawKey[], stretches: Stretch[], own: string[]): KeyPress[] {
  return raw.flatMap((k) => {
    const s = stretches.find((q) => k.at >= q.clock && k.at <= q.clock + q.length * 1000)
    const text = shortcutLabel(k.vk, k.mods)
    return s && text && !isOwnShortcut(text, own) ? [{ t: Math.round((s.offset + (k.at - s.clock) / 1000) * 1000) / 1000, text }] : []
  })
}

/** Clicks on the desktop → clicks in the video: only what was recorded, at its time in the video and its place in the picture. */
export function videoClicks(raw: RawClick[], stretches: Stretch[], rect: Rect): Click[] {
  const out: Click[] = []
  let down: Click | null = null
  for (const k of raw) {
    const x = (k.x - rect.x) / rect.width
    const y = (k.y - rect.y) / rect.height
    const s = stretches.find((q) => k.at >= q.clock && k.at <= q.clock + q.length * 1000)
    if (!s || x < 0 || x > 1 || y < 0 || y > 1) {
      if (!k.up) down = null
      continue
    }
    const round = (n: number, d: number): number => Math.round(n * d) / d
    const click: Click = { t: round(s.offset + (k.at - s.clock) / 1000, 1000), x: round(x, 1e4), y: round(y, 1e4), ...(k.right ? { right: true as const } : {}), ...(k.what ? { what: k.what } : {}) }
    if (!k.up) out.push((down = click))
    else if (down && Math.hypot(click.x - down.x, (click.y - down.y) * (rect.height / rect.width)) > DRAG) out.push({ t: click.t, x: click.x, y: click.y, up: true })
    if (out.length >= MOST) break
  }
  return out
}

/** FFmpeg writes a line for some of the pictures as they come in. This reads them, works out when the first picture was taken, and hands on every other line. */
export class ClockLines {
  private rest = ''
  /** Clock time (ms) of the first picture; 0 = not known. The quickest line to arrive counts: the others were held up on the way. */
  clock = 0
  /** How far FFmpeg has got: the time in the video of the last picture it worked on (seconds), and when it said so. */
  last = 0
  saidAt = 0

  /** How many seconds behind the clock it is. */
  behind(now: number): number {
    return this.clock ? (now - this.clock) / 1000 - this.last : 0
  }

  private readonly heard: number[] = []

  /** How long each line took compared with the quickest, for the log. */
  delays(): string {
    return this.heard.slice(0, 24).map((at) => Math.round(at - this.clock)).join(' ')
  }

  push(chunk: string, now: number): string {
    const lines = (this.rest + chunk).split('\n')
    this.rest = lines.pop() ?? ''
    // a line that can't be one of ours needn't wait for its end
    if (this.rest && !/^\r?$|^(f|s)/.test(this.rest)) {
      lines.push(this.rest)
      this.rest = ''
      return this.read(lines, now)
    }
    return this.read(lines, now, '\n')
  }

  /** What is left over when FFmpeg has gone. */
  end(): string {
    const r = this.rest
    this.rest = ''
    return r
  }

  private read(lines: string[], now: number, tail = ''): string {
    const other = lines.filter((line) => {
      const m = /^frame:\d+\s+pts:\S+\s+pts_time:([\d.]+)/.exec(line)
      if (m) {
        const at = now - Number(m[1]) * 1000
        if (this.heard.length < 24) this.heard.push(at)
        this.last = Math.max(this.last, Number(m[1]))
        this.saidAt = now
        if (!this.clock || at < this.clock) this.clock = at
      }
      return !m && !/^snapclock=/.test(line)
    })
    return other.length ? other.join('\n') + tail : ''
  }
}
