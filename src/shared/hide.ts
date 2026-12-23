/**
 * Hiding part of a picture for good. The part is boiled down to a handful of average colours, each taken over a square as big as a line of
 * writing, and only those are painted back. Unlike an ordinary soft blur, there is nothing left in the saved picture to sharpen up again.
 */

export interface Mosaic {
  cols: number
  rows: number
  /** One solid colour per square, RGBA. */
  rgba: Uint8ClampedArray
}

/**
 * How big the squares are, in pixels of the picture. A box round one line (or a few) gets a single row of squares as high as the box, so each
 * colour covers a couple of letters from top to bottom. A big box gets at most six rows. `unit` grows with the picture (1 at 900 wide).
 */
export function squareSize(w: number, h: number, unit: number): number {
  const line = Math.max(16, unit * 12)
  const short = Math.min(w, h)
  return Math.max(1, short < line * 5 ? short : Math.max(line * 2, short / 6))
}

/** `data` is the RGBA of a w × h part. Squares are at least `square` in both directions; a thinner part is one square high (or wide). */
export function mosaic(data: ArrayLike<number>, w: number, h: number, square: number): Mosaic {
  const cols = Math.max(1, Math.floor(w / square))
  const rows = Math.max(1, Math.floor(h / square))
  const sum = new Float64Array(cols * rows * 3)
  const count = new Float64Array(cols * rows)
  for (let y = 0; y < h; y++) {
    const r = Math.min(rows - 1, Math.floor((y * rows) / h))
    for (let x = 0; x < w; x++) {
      const cell = r * cols + Math.min(cols - 1, Math.floor((x * cols) / w))
      const i = (y * w + x) * 4
      sum[cell * 3] += data[i]
      sum[cell * 3 + 1] += data[i + 1]
      sum[cell * 3 + 2] += data[i + 2]
      count[cell]++
    }
  }
  const rgba = new Uint8ClampedArray(cols * rows * 4)
  for (let c = 0; c < cols * rows; c++) {
    for (let k = 0; k < 3; k++) rgba[c * 4 + k] = Math.round(sum[c * 3 + k] / (count[c] || 1))
    rgba[c * 4 + 3] = 255
  }
  return { cols, rows, rgba }
}
