import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mosaic, squareSize } from '../src/shared/hide.ts'

/** A grey picture from a function of x and y. */
const picture = (w: number, h: number, at: (x: number, y: number) => number): Uint8ClampedArray => {
  const d = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d.set([at(x, y), at(x, y), at(x, y), 255], (y * w + x) * 4)
  return d
}

test('hiding: a line of writing becomes one row of average colours, so its letters are gone', () => {
  const [w, h] = [240, 28]
  const square = squareSize(w, h, 2)
  assert.equal(square, 28)
  const m = mosaic(picture(w, h, (x, y) => ((x >> 1) + (y >> 1)) % 2 ? 0 : 255), w, h, square)
  assert.deepEqual([m.cols, m.rows], [8, 1])
  for (let i = 0; i < m.cols; i++) {
    assert.ok(Math.abs(m.rgba[i * 4] - 127.5) < 3, 'a fine pattern comes out as plain grey')
    assert.equal(m.rgba[i * 4 + 3], 255, 'and fully covers what was there')
  }
})

test('hiding: a big part gets at most six rows, and every pixel counts once', () => {
  const [w, h] = [900, 600]
  const m = mosaic(picture(w, h, (_x, y) => (y < h / 2 ? 0 : 200)), w, h, squareSize(w, h, 1))
  assert.deepEqual([m.cols, m.rows], [9, 6])
  assert.equal(m.rgba[0], 0)
  assert.equal(m.rgba[(m.cols * m.rows - 1) * 4], 200)
})

test('hiding: a part of one pixel, and a tall thin one, still work', () => {
  assert.deepEqual([...mosaic(picture(1, 1, () => 77), 1, 1, squareSize(1, 1, 1)).rgba], [77, 77, 77, 255])
  const m = mosaic(picture(5, 100, () => 10), 5, 100, squareSize(5, 100, 1))
  assert.deepEqual([m.cols, m.rows], [1, 20])
})
