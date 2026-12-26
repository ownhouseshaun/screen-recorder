import { clipEnd, soundEnd, wraps, type Clip, type Sound } from './project.ts'

/**
 * Pieces that follow each other and play the same file onwards, with only a bit of it left out in between (a word, a pause), can be made as one
 * stream. Without that every piece is a file of its own to open and a layer of its own to draw: with a hundred cuts that takes more memory
 * than a computer has.
 */

/** What is left out between two pieces still has to be read, so it can't be too long (seconds of the file). */
const MOST_SKIPPED = 10
const NEAR = 1e-4

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
const onwards = (a: { out: number; end: number }, b: { from: number; start: number }): boolean =>
  Math.abs(b.start - a.end) < NEAR && b.from > a.out - NEAR && b.from - a.out <= MOST_SKIPPED

export function goesOn(a: Clip, b: Clip): boolean {
  return (
    a.kind !== 'image' && a.kind === b.kind && !a.card && !b.card && a.media === b.media && a.track === b.track && a.speed === b.speed &&
    onwards({ out: a.out, end: clipEnd(a) }, { from: b.in, start: b.start }) && a.fadeOut.dur <= 0.02 && b.fadeIn.dur <= 0.02 &&
    a.hasAudio === b.hasAudio && a.audioSource === b.audioSource && a.shape === b.shape && a.border === b.border && same(a.box, b.box) && same(a.look, b.look)
  )
}

export const soundGoesOn = (a: Sound, b: Sound): boolean =>
  a.media === b.media && a.track === b.track && a.speed === b.speed && a.volume === b.volume && a.loop === b.loop && !wraps(a) && !wraps(b) && a.duck === b.duck && a.fadeOut <= 0.02 && b.fadeIn <= 0.02 &&
  onwards({ out: a.offset + a.length * a.speed, end: soundEnd(a) }, { from: b.offset, start: b.start })

/** Puts a list (in order of time) into runs. */
export function inRuns<T>(list: T[], on: (a: T, b: T) => boolean): T[][] {
  const out: T[][] = []
  for (const x of list) {
    const run = out[out.length - 1]
    if (run && on(run[run.length - 1], x)) run.push(x)
    else out.push([x])
  }
  return out
}
