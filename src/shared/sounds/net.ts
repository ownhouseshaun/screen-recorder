import { blend } from './blend.ts'

/** The building blocks of the small networks: moments × channels, one after the other. */

export const clip = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v)

/** Every moment with `side` moments to both sides, all channels to all channels (every `stride`-th moment). */
export function spread(x: Float32Array, from: number, w: Float32Array, b: Float32Array, to: number, side: number, stride = 1): Float32Array {
  const n = x.length / from
  const wide = 2 * side + 1
  const m = Math.ceil(n / stride)
  const out = new Float32Array(m * to)
  for (let t = 0; t < m; t++) {
    for (let j = 0; j < to; j++) {
      let v = b[j]
      for (let k = 0; k < wide; k++) {
        const u = t * stride + k - side
        if (u < 0 || u >= n) continue
        const wi = j * from * wide + k
        const xi = u * from
        for (let i = 0; i < from; i++) v += w[wi + i * wide] * x[xi + i]
      }
      out[t * to + j] = v
    }
  }
  return out
}

/** Along the time each channel for itself: `taps` moments, `step` apart. */
function along(y: Float32Array, h: number, step: number, w: Float32Array, b: Float32Array, taps: number): Float32Array {
  const out = new Float32Array(y.length)
  const n = y.length / h
  const half = (taps - 1) / 2
  for (let t = 0; t < n; t++) {
    const o = t * h
    for (let c = 0; c < h; c++) out[o + c] = b[c]
    for (let k = 0; k < taps; k++) {
      const u = t + (k - half) * step
      if (u < 0 || u >= n) continue
      const i = u * h
      for (let c = 0; c < h; c++) out[o + c] += w[c * taps + k] * y[i + c]
    }
  }
  return out
}

export const mix = (y: Float32Array, h: number, step: number, one: [Float32Array, Float32Array], all: [Float32Array, Float32Array], taps = 7): Float32Array => blend(along(y, h, step, ...one, taps), h, ...all, h)

export function above(x: Float32Array): Float32Array {
  for (let i = 0; i < x.length; i++) if (!(x[i] > 0)) x[i] = 0
  return x
}
