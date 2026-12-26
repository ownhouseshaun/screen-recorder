/**
 * Keeping the sounds and videos of the preview in step with the clock.
 *
 * Every piece on the timeline has a player of its own, and starting or moving one takes a moment. So the piece that comes next waits a little before its
 * place in the file, runs the last half second unheard and unseen (a bit faster or slower, until it is exactly in time), and is turned up at the moment the
 * one before it ends. What was cut out is not heard, and nothing of what is left is missing.
 */

/** A piece is loaded this long before its turn (seconds). */
export const AHEAD = 1.5
/** …and runs along, unheard, for the last part of that. */
export const ROLL = 0.5
/** Unheard, but not off: a player that is really silent lets go of the loudspeaker, and takes a moment to get it back. */
export const QUIET = 0.0001

export interface Place {
  /** Where in the file it starts, how long it is on the timeline, and how fast it goes. */
  from: number
  length: number
  speed: number
  /** How far the clock is past its start (negative: it is still to come). */
  rel: number
  /** Where in the file it has to be now, for a sound that repeats (else it simply goes on from its start). */
  pos?: number
}

export interface Step {
  /** Go there first. */
  seek: number | null
  run: boolean
  rate: number
  heard: boolean
}

const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v))

/** How much too early (or, negative, too late) a player is, in seconds of the timeline. */
export const offBy = (at: number, p: Place): number => (at - (p.pos ?? p.from + p.rel * p.speed)) / p.speed

export interface Running {
  /** Where in the file it is. */
  at: number
  still: boolean
  seeking: boolean
  /** Nobody hears it, so its speed may be changed to bring it in time. */
  free: boolean
}

/** What a player has to do now. `delay`: how long it takes until what a player is told is heard. */
export function inStep(p: Place, { at, still, seeking, free }: Running, delay = 0): Step {
  const rate = clamp(p.speed, 0.25, 4)
  const run = Math.min(ROLL, p.from / p.speed)
  const early = run >= 0.05
  // (it is told to go a little before, as that takes as long to be noticed as everything else)
  if (p.rel < 0 && (!early || -p.rel > run + delay)) {
    const wait = early ? p.from - run * p.speed : p.from
    return { seek: !seeking && Math.abs(at - wait) > 0.02 ? wait : null, run: false, rate, heard: false }
  }
  if (-p.rel > run) return { seek: null, run: true, rate, heard: false }
  const off = offBy(at, p)
  const next = at + delay * p.speed
  const heard = p.pos === undefined ? next >= p.from - 0.003 && next < p.from + p.length * p.speed : p.rel + delay >= 0 && p.rel + delay < p.length
  // (one that is running and heard is only moved when it is far off: that is a gap in the sound)
  if (!seeking && Math.abs(off) * p.speed > (still ? 0.04 : 0.35) * Math.max(1, p.speed)) return { seek: p.pos ?? p.from + p.rel * p.speed, run: true, rate, heard }
  const steer = (free || p.rel < 0) && !seeking && Math.abs(off) > (p.rel < 0 ? 0.006 : 0.03)
  return { seek: null, run: true, rate: steer ? rate * clamp(1 - off * 6, 0.5, 1.5) : rate, heard }
}

const middle = (a: number[]): number => [...a].sort((x, y) => x - y)[a.length >> 1]

/**
 * How long it takes until the sound a player is told to make comes out of the loudspeaker: 30 to 60 ms for most, but with some it is a fifth of a second. The
 * computer is asked each time playing starts, as a loudspeaker can be changed.
 */
export class Delay {
  /** In seconds. */
  value = 0.05
  private line: AudioContext | null = null
  private got: number[] = []

  start(): void {
    this.got = []
    try {
      this.line ??= new AudioContext({ latencyHint: 'interactive' })
      void this.line.resume().catch(() => undefined)
    } catch {
      this.line = null // (no loudspeaker at all)
    }
  }

  /** To be called now and then while it plays, until it is known. */
  look(): void {
    const l = this.line
    if (!l || l.state !== 'running' || this.got.length >= 90) return
    const now = l.baseLatency + l.outputLatency
    if (l.outputLatency > 0 && now < 0.6) this.got.push(now)
    if (this.got.length >= 10) this.value = middle(this.got)
    if (this.got.length >= 90) this.stop()
  }

  stop(): void {
    if (this.line?.state === 'running') void this.line.suspend().catch(() => undefined)
  }
}
