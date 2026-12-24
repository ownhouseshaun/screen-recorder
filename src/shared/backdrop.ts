/** A coloured background round the finished picture. Everything about its size is worked out here, for the preview and the saved video alike. */
export interface Backdrop {
  /** From the top left corner to the bottom right one. */
  colors: [string, string]
  /** How wide it is on every side: part of the picture's width at the sides, and of its height above and below. So the video keeps its shape. */
  pad: number
  /** How round the corners of the picture are, in "1080p pixels". */
  radius: number
  shadow: boolean
}

export const BACKDROPS: Array<{ id: string; name: string; colors: [string, string] }> = [
  { id: 'ocean', name: 'Ocean', colors: ['#2193b0', '#6dd5ed'] },
  { id: 'violet', name: 'Violet', colors: ['#5b2be0', '#b06ab3'] },
  { id: 'sunset', name: 'Sunset', colors: ['#ff7e5f', '#feb47b'] },
  { id: 'rose', name: 'Rose', colors: ['#d4266e', '#ff9a9e'] },
  { id: 'forest', name: 'Forest', colors: ['#11695b', '#56ab7f'] },
  { id: 'night', name: 'Night', colors: ['#141e30', '#35577d'] },
  { id: 'slate', name: 'Slate', colors: ['#3a4252', '#8a94a6'] },
  { id: 'sand', name: 'Sand', colors: ['#d9c7a8', '#f4ebdc'] },
  { id: 'white', name: 'White', colors: ['#ffffff', '#ffffff'] },
  { id: 'black', name: 'Black', colors: ['#0b0c0f', '#0b0c0f'] }
]

export const PAD_RANGE = [0.02, 0.16] as const
export const RADIUS_RANGE = [0, 60] as const
export const NEW_BACKDROP: Omit<Backdrop, 'colors'> = { pad: 0.06, radius: 22, shadow: true }

/** The key of the drawn background among the pictures sent to be laid over the video. */
export const BACKDROP_PICTURE = 'backdrop'

/** The usual encoders can't make an H.264 video wider or higher than this. */
const MOST = 4096

/** A background from a saved edit (or from what this computer remembers), with everything held inside its range; null when it can't be one. */
export function cleanBackdrop(raw: unknown): Backdrop | null {
  const b = raw as Partial<Backdrop> | null | undefined
  if (!b || typeof b !== 'object' || !Array.isArray(b.colors) || b.colors.length !== 2) return null
  if (!b.colors.every((c) => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c))) return null
  const within = (v: unknown, [lo, hi]: readonly [number, number], d: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d)
  return { colors: [b.colors[0], b.colors[1]], pad: within(b.pad, PAD_RANGE, NEW_BACKDROP.pad), radius: within(b.radius, RADIUS_RANGE, NEW_BACKDROP.radius), shadow: b.shadow !== false }
}

export interface BackdropLayout {
  /** Size of the whole video, in pixels. */
  width: number
  height: number
  /** Where the picture sits in it, and how big it is there. */
  x: number
  y: number
  w: number
  h: number
  /** The round corners, in pixels. */
  radius: number
}

/**
 * How a picture of W × H pixels (both even) sits in its background. The picture keeps its size and the video gets bigger; only when that would be
 * too big for the encoders the video keeps the picture's size, and the picture is made smaller. Everything falls on even pixels, as video needs.
 */
export function backdropLayout(W: number, H: number, b: Backdrop): BackdropLayout {
  const even = (n: number): number => Math.max(2, Math.round(n / 2) * 2)
  let x = even(W * b.pad)
  let y = even(H * b.pad)
  let [width, height, w, h] = [W + 2 * x, H + 2 * y, W, H]
  if (width > MOST || height > MOST) {
    ;[width, height] = [W, H]
    x = even((W * b.pad) / (1 + 2 * b.pad))
    y = even((H * b.pad) / (1 + 2 * b.pad))
    ;[w, h] = [W - 2 * x, H - 2 * y]
  }
  return { width, height, x, y, w, h, radius: Math.min((b.radius / 1080) * h, w / 2, h / 2) }
}
