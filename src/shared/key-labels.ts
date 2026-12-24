import { clipEnd, newId, trackById, type Overlay, type Project, type TextOverlay } from './project.ts'

/** A shortcut that was pressed while recording: when (seconds in the recording), and what it is called. */
export interface KeyPress {
  t: number
  text: string
}

/** Modifiers as the helper says them. */
export const MOD = { ctrl: 1, alt: 2, shift: 4, win: 8 } as const

const NAMES: Record<number, string> = {
  8: 'Backspace', 9: 'Tab', 13: 'Enter', 19: 'Pause', 27: 'Esc', 32: 'Space', 33: 'Page Up', 34: 'Page Down', 35: 'End', 36: 'Home', 37: '←', 38: '↑', 39: '→', 40: '↓',
  44: 'Print Screen', 45: 'Insert', 46: 'Delete', 106: 'Num *', 107: 'Num +', 109: 'Num -', 110: 'Num .', 111: 'Num /',
  186: ';', 187: '=', 188: ',', 189: '-', 190: '.', 191: '/', 192: '`', 219: '[', 220: '\\', 221: ']', 222: "'"
}

/** The name of a key by its Windows number, or null for one that has no name worth showing. */
export function keyName(vk: number): string | null {
  if ((vk >= 65 && vk <= 90) || (vk >= 48 && vk <= 57)) return String.fromCharCode(vk)
  if (vk >= 112 && vk <= 135) return `F${vk - 111}`
  if (vk >= 96 && vk <= 105) return `Num ${vk - 96}`
  return NAMES[vk] ?? null
}

/** "Ctrl + Shift + T", or null when it isn't a shortcut. (The helper never passes on anything else; this is the second lock on that door.) */
export function shortcutLabel(vk: number, mods: number): string | null {
  const key = keyName(vk)
  if (!key) return null
  if (!(mods & (MOD.ctrl | MOD.alt | MOD.win)) && !/^F\d+$/.test(key)) return null
  return [mods & MOD.win && 'Win', mods & MOD.ctrl && 'Ctrl', mods & MOD.alt && 'Alt', mods & MOD.shift && 'Shift', key].filter(Boolean).join(' + ')
}

/** Is this one of the app's own shortcuts ("Alt+Shift+R")? Those start and stop the recording and aren't part of it. */
export function isOwnShortcut(label: string, accelerators: string[]): boolean {
  const same = (s: string): string =>
    s.split('+').map((x) => x.trim().toLowerCase().replace(/ /g, '')).map((x) => ({ control: 'ctrl', commandorcontrol: 'ctrl', super: 'win', escape: 'esc', left: '←', up: '↑', right: '→', down: '↓' })[x] ?? x).sort().join('+')
  return accelerators.some((a) => a && same(a) === same(label))
}

/** The presses from a file, in order, without anything that can't be right. */
export function cleanKeys(raw: unknown): KeyPress[] {
  if (!Array.isArray(raw)) return []
  return raw
    .filter((k): k is KeyPress => !!k && typeof k === 'object' && Number.isFinite((k as KeyPress).t) && (k as KeyPress).t >= 0 && typeof (k as KeyPress).text === 'string' && /^[^\n\r]{1,40}$/.test((k as KeyPress).text))
    .map((k) => ({ t: k.t, text: k.text }))
    .sort((a, b) => a.t - b.t)
    .slice(0, 5000)
}

/** Seconds a shortcut stays on the picture. */
const SHOWN = 1.8
/** Every one is a picture of its own in the saved video, so there is an end to it. */
export const MOST_KEYS = 150
const SIZE = 38

/** The shortcuts as text on the picture: ordinary pieces, that can be moved, changed and deleted. The same one again soon after is counted. */
export function keyOverlays(p: Project, aspect: number, where: 'bottom' | 'top' = 'bottom'): TextOverlay[] {
  const at: KeyPress[] = []
  for (const c of p.clips) {
    if (c.kind !== 'recording' || trackById(p, c.track)?.hidden) continue
    for (const k of p.keys?.at ?? []) if (k.t >= c.in && k.t < c.out) at.push({ t: Math.min(clipEnd(c), c.start + (k.t - c.in) / c.speed), text: k.text })
  }
  at.sort((a, b) => a.t - b.t)
  const shown: Array<{ start: number; end: number; text: string; times: number }> = []
  for (const k of at) {
    const last = shown[shown.length - 1]
    if (last && k.t < last.end && last.text === k.text) {
      last.times++
      last.end = k.t + SHOWN
      continue
    }
    if (last && k.t < last.end) last.end = Math.max(last.start + 0.1, k.t)
    shown.push({ start: Math.max(0, last ? Math.max(k.t, last.end) : k.t), end: k.t + SHOWN, text: k.text, times: 1 })
  }
  return shown.slice(0, MOST_KEYS).map((s) => {
    const text = s.times > 1 ? `${s.text}  ×${s.times}` : s.text
    const w = Math.min(0.8, (text.length * SIZE * 0.6 + SIZE * 2.4) / (1080 * aspect))
    return {
      id: newId('o'), kind: 'note', keys: true, start: s.start, end: s.end, fade: true, x: (1 - w) / 2, y: where === 'top' ? 0.05 : 0.86, w,
      text, size: SIZE, color: '#ffffff', bg: '#1b1e25', font: 'sans', align: 'center', tx: 0.5, ty: 0.5
    }
  })
}

export const hasKeys = (p: Project): boolean => p.overlays.some((o) => o.keys)
export const withoutKeys = (p: Project): Project => ({ ...p, overlays: p.overlays.filter((o) => !o.keys) })
/** Puts the shortcuts on the picture (any that were there are made anew; everything else stays). */
export const withKeys = (p: Project, aspect: number, where: 'bottom' | 'top' = 'bottom'): Project => {
  const kept: Overlay[] = p.overlays.filter((o) => !o.keys)
  return { ...p, overlays: [...kept, ...keyOverlays(p, aspect, where)] }
}
