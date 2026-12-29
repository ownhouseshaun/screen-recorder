/**
 * Another background behind the person in front of the camera. A program of its own finds the person (see main/person.ts); here is what the app itself knows about it.
 */

/**
 * Whether it is offered. Not for now: hands and speed weren't good enough on an ordinary laptop (see docs/CAMERA-BACKGROUND.md). What was made with it goes on working: a
 * recording or a project that has another background keeps it, so that nobody's room is suddenly seen.
 */
export const OFFERED: boolean = false

/** How closely it looks: how wide the copy is on which the person is found. Their edges are then made as fine as the picture that was given. */
export const LOOK = { good: 384, quick: 256 }

/** (For a picture that is higher than it is wide the longer side counts.) */
export const lookOf = (size: { w: number; h: number }, look: number): number => Math.max(64, Math.round(size.w >= size.h ? look : (look * size.w) / size.h))

const even = (n: number): number => Math.max(32, Math.round(n / 2) * 2)
const within = (most: number, width: number, height: number): { w: number; h: number } => {
  const k = Math.min(1, most / Math.max(width, height))
  return { w: even(width * k), h: even(height * k) }
}
/** The size of a mask for the finished video, and of the picture that is looked at live. */
export const maskSize = (m: { width: number; height: number }): { w: number; h: number } => within(960, m.width, m.height)
export const liveSize = (m: { width: number; height: number }): { w: number; h: number } => within(480, m.width, m.height)

/** Whether it takes too long to be seen live with a close look (`took`: ms for each picture until now). */
export const tooSlow = (took: number[]): boolean => took.length >= 8 && [...took].sort((a, b) => a - b)[took.length >> 1] > 55 && took.length % 8 === 0

/** What comes behind the person instead of their room. The camera itself is always recorded as it is. */
export interface CameraBackground {
  kind: 'none' | 'blur' | 'picture'
  /** Blur: how much, 1–100. */
  amount: number
  /** Picture: one that comes with the app (see PICTURES), or one of their own ("own-….jpg"). */
  picture: string
}

/** The pictures that come with the app (resources/backgrounds). They were drawn for it. */
export const PICTURES = [
  { id: 'studio', name: 'Dark studio' }, { id: 'paper', name: 'Light grey' }, { id: 'window', name: 'Sunny wall' },
  { id: 'evening', name: 'Evening lights' }, { id: 'garden', name: 'Garden' }, { id: 'waves', name: 'Red waves' }
] as const
export const OWN_PICTURE = /^own-[0-9a-f]{16}\.jpg$/
export const AS_IT_IS: CameraBackground = { kind: 'none', amount: 55, picture: 'studio' }

/** From a file or a page: whatever isn't right becomes what it is to begin with. */
export function cleanBackground(raw: unknown): CameraBackground {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<CameraBackground>
  return {
    kind: r.kind === 'blur' || r.kind === 'picture' ? r.kind : 'none',
    amount: typeof r.amount === 'number' && Number.isFinite(r.amount) ? Math.min(100, Math.max(1, Math.round(r.amount))) : AS_IT_IS.amount,
    picture: typeof r.picture === 'string' && (PICTURES.some((p) => p.id === r.picture) || OWN_PICTURE.test(r.picture)) ? r.picture : AS_IT_IS.picture
  }
}

/** How far the blur reaches, as a part of the width of the picture. (It is laid over the picture twice: with this, and with a bit over half of it.) */
export const reachOf = (amount: number): number => 0.006 + (Math.min(100, Math.max(1, amount)) / 100) * 0.055
export const SECOND = 0.55
/** The same as FFmpeg counts it (sigma), as a part of the width: the two together. See the shader BLUR: exp(-3x²). */
export const sigmaOf = (amount: number): number => (reachOf(amount) * Math.hypot(1, SECOND)) / Math.sqrt(6)
/** The blurring is done on a copy this small: it is blurred anyway. */
export const SMALL = { w: 320, h: 180 }
