import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AHEAD, inStep, offBy, QUIET, ROLL, type Place } from '../src/renderer/editor/in-step.ts'

/** A player as they are: it takes `slow` seconds to start or to be moved, and what it is told to sound like is heard `delay` later. */
class Pretend {
  at = 0
  still = true
  seeking = false
  rate = 1
  heard = false
  busy = 0
  slow: number
  constructor(slow: number) {
    this.slow = slow
  }
  step(dt: number): void {
    if (this.busy > 0) {
      this.busy -= dt
      if (this.busy <= 0) this.seeking = false
      return
    }
    if (!this.still) this.at += dt * this.rate
  }
  do(p: Place, delay: number, free = false): void {
    const s = inStep(p, { at: this.at, still: this.still, seeking: this.seeking, free }, delay)
    if (s.seek !== null) [this.at, this.seeking, this.busy] = [s.seek, true, this.slow]
    this.rate = s.rate
    this.heard = s.heard && s.run
    if (s.run && this.still) [this.still, this.busy] = [false, Math.max(this.busy, this.slow)]
    else if (!s.run) this.still = true
  }
}

test('the next piece is in time when its turn comes: nothing before its start is heard, and it doesn’t come late', () => {
  for (const slow of [0.02, 0.06, 0.12]) for (const from of [8, 0.7]) for (const speed of [1, 1.5]) for (const dt of [1 / 60, 1 / 25]) {
    const p = new Pretend(slow)
    let first: number | null = null
    let startedAt = 0
    for (let rel = -AHEAD; rel < 1; rel += dt) {
      p.step(dt)
      p.do({ from, length: 5, speed, rel }, 0)
      if (p.heard && first === null) [first, startedAt] = [p.at, rel]
    }
    const what = `slow ${slow}, from ${from}, speed ${speed}, ${Math.round(1 / dt)} a second: heard from ${first} at ${startedAt.toFixed(3)}`
    assert.ok(first !== null && first >= from - 0.004 && first < from + 0.06 * speed, what)
    assert.ok(startedAt < 0.06, what)
  }
})

test('a piece that starts where its file starts waits there, as there is nothing to run up on', () => {
  const p = new Pretend(0.05)
  for (let rel = -1.4; rel < 0; rel += 1 / 60) {
    p.step(1 / 60)
    p.do({ from: 0, length: 5, speed: 1, rel }, 0)
    assert.ok(p.still && !p.heard && p.at === 0)
  }
  p.do({ from: 0, length: 5, speed: 1, rel: 0 }, 0)
  assert.ok(!p.still)
})

test('a piece is turned down at its end, a little earlier when the loudspeaker is slow', () => {
  const at = (x: number, delay: number): boolean => inStep({ from: 10, length: 2, speed: 1, rel: x - 10 }, { at: x, still: false, seeking: false, free: false }, delay).heard
  assert.ok(at(11.98, 0) && !at(12.001, 0))
  assert.ok(at(11.78, 0.2) && !at(11.81, 0.2))
  // …and turned up that much earlier
  assert.ok(!at(9.79, 0.2) && at(9.81, 0.2))
})

test('what is heard is never speeded up or slowed down, and only moved when it is far off', () => {
  const p: Place = { from: 10, length: 5, speed: 1, rel: 2 }
  for (const off of [-0.3, -0.05, 0.05, 0.3]) assert.deepEqual(inStep(p, { at: 12 + off, still: false, seeking: false, free: false }), { seek: null, run: true, rate: 1, heard: true })
  assert.equal(inStep(p, { at: 12.4, still: false, seeking: false, free: false }).seek, 12)
  // one that nobody hears is brought in time by its speed
  assert.ok(inStep(p, { at: 11.8, still: false, seeking: false, free: true }).rate > 1.1)
  assert.ok(inStep(p, { at: 12.2, still: false, seeking: false, free: true }).rate < 0.9)
  assert.equal(inStep(p, { at: 12.01, still: false, seeking: false, free: true }).rate, 1)
  // and one that isn't running yet starts exactly where it should
  assert.equal(inStep(p, { at: 12.1, still: true, seeking: false, free: false }).seek, 12)
})

test('a sound that repeats goes by the clock', () => {
  const s = inStep({ from: 3, length: 60, speed: 1, rel: 30, pos: 1.5 }, { at: 1.52, still: false, seeking: false, free: false })
  assert.deepEqual(s, { seek: null, run: true, rate: 1, heard: true })
  assert.equal(inStep({ from: 3, length: 60, speed: 1, rel: 30, pos: 1.5 }, { at: 8, still: false, seeking: false, free: false }).seek, 1.5)
  assert.ok(Math.abs(offBy(1.52, { from: 3, length: 60, speed: 1, rel: 30, pos: 1.5 }) - 0.02) < 1e-9)
})

test('unheard is not off, and there is time enough to get in step', () => {
  assert.ok(QUIET > 0 && QUIET <= 0.001)
  assert.ok(AHEAD > ROLL + 0.5)
})
