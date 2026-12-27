import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ClockLines, parseClick, videoClicks, parseSpot } from '../src/main/click-times.ts'
import { buildRecordArgs } from '../src/main/args.ts'

const rect = { x: 100, y: 50, width: 1000, height: 500 }

test('a line from the helper is read, anything else is not', () => {
  assert.deepEqual(parseClick('down 1766570000123 640 -360\r'), { at: 1766570000123, x: 640, y: -360 })
  assert.deepEqual(parseClick('up 1766570000123 1 2'), { at: 1766570000123, x: 1, y: 2, up: true })
  for (const l of ['', 'ready', 'down 5 1 2', 'down 1766570000123 1', 'key 1766570000123 1 2']) assert.equal(parseClick(l), null)
})

test('a click and then Z: where to zoom in', () => {
  assert.deepEqual(parseSpot('zoom 1766570000123 640 -360\n'), { at: 1766570000123, x: 640, y: -360 })
  for (const x of ['down 1766570000123 1 2', 'zoom 12 1 2', 'zoom 1766570000123 1', '']) assert.equal(parseSpot(x), null)
})

test('clicks get their time in the video, also after a pause, and their place in the picture', () => {
  const T = 1766570000000
  const stretches = [{ clock: T, offset: 0, length: 10 }, { clock: T + 60000, offset: 10, length: 5 }]
  const k = (s: number, x: number, y: number, up?: true): { at: number; x: number; y: number; up?: true } => ({ at: T + s * 1000, x, y, ...(up ? { up } : {}) })
  assert.deepEqual(videoClicks([
    k(-1, 600, 300), // before the first picture
    k(2.5, 600, 300), k(2.6, 602, 300, true), // a plain click
    k(4, 50, 300), // beside the recorded part
    k(5, 200, 100), k(6, 900, 400, true), // a drag
    k(30, 600, 300), // while paused
    k(61, 1100, 550), k(66, 600, 300) // after the pause, and after the end
  ], stretches, rect), [{ t: 2.5, x: 0.5, y: 0.5 }, { t: 5, x: 0.1, y: 0.1 }, { t: 6, x: 0.8, y: 0.7, up: true }, { t: 11, x: 1, y: 1 }])
})

test('the clock lines are taken out of FFmpeg’s messages, and the quickest one says when the first picture was taken', () => {
  const c = new ClockLines()
  let text = c.push('[warn] something\nframe:0    pts:0       pts_time:0\nsnap', 1500)
  text += c.push('clock=1\nframe:30   pts:30      pts_time:0.5\nsnapclock=1\n', 1720)
  text += c.push('frame:60   pts:60      pts_time:1\nsnapclock=1\nError: could not', 2300)
  text += c.push(' write\nsome', 2400)
  text += c.end()
  assert.equal(c.clock, 1220)
  assert.equal(text, '[warn] something\nError: could not write\nsome')
})

test('the recording command only has the clock in it when asked', () => {
  const base = { backend: 'ddagrab' as const, dda: { adapter: 0, output: 0 }, rect: { x: 0, y: 0, width: 640, height: 360 }, fps: 60, outputHeight: null, quality: 'maximum' as const, encoder: 'libx264', audio: [], showCursor: true, outputPath: 'x.mp4' }
  const graph = (a: string[]): string => a[a.indexOf('-filter_complex') + 1]
  const without = graph(buildRecordArgs(base))
  const withIt = graph(buildRecordArgs({ ...base, clock: true }))
  assert.ok(!/metadata/.test(without))
  assert.match(withIt, /format=bgra,metadata=add:key=snapclock/)
  assert.equal(withIt.replace(/metadata=add[^,]*(?:,[^,]*)*?direct=1,/, ''), without, 'nothing else is different')
})
