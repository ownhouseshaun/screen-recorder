/**
 * Nearly all the time in a network goes into one thing: numbers times a table. This does sixteen of them at a time (WebAssembly, 460 bytes; the source is
 * tools/one-voice/blend.wat), which is about eight times as fast. Where that isn't possible it is done the ordinary way, with the same result.
 */
const CORE =
  'AGFzbQEAAAABCwFgB39/f39/f38AAwIBAAUDAQABBxICBm1lbW9yeQIABWJsZW5kAAAKlwMBlAMCBn8EeyABQQJ0IQwCQANAIABFDQFBACEHIAQhCQNAIAMhCCADIAxqIQogAyAMQUBxaiEL/QwAAA' +
  'AAAAAAAAAAAAAAAAAAIAUgB0ECdGoqAgD9IAAhDf0MAAAAAAAAAAAAAAAAAAAAACEO/QwAAAAAAAAAAAAAAAAAAAAAIQ/9DAAAAAAAAAAAAAAAAAAAAAAhEAJAA0AgCCALTw0BIA0gCP0ABAAgCf0A' +
  'BAD95gH95AEhDSAOIAj9AAQQIAn9AAQQ/eYB/eQBIQ4gDyAI/QAEICAJ/QAEIP3mAf3kASEPIBAgCP0ABDAgCf0ABDD95gH95AEhECAIQcAAaiEIIAlBwABqIQkMAAsLAkADQCAIIApPDQEgDSAI/Q' +
  'AEACAJ/QAEAP3mAf3kASENIAhBEGohCCAJQRBqIQkMAAsLIA0gDv3kASAPIBD95AH95AEhDSAGIA39HwAgDf0fAZIgDf0fAiAN/R8DkpI4AgAgBkEEaiEGIAdBAWohByAHIAJJDQALIAMgDGohAyAA' +
  'QQFrIQAMAAsLCw=='

interface Core {
  memory: WebAssembly.Memory
  blend: (n: number, from: number, to: number, x: number, w: number, b: number, out: number) => void
}
let core: Core | null | undefined

function load(): Core | null {
  try {
    return new WebAssembly.Instance(new WebAssembly.Module(Uint8Array.from(atob(CORE), (c) => c.charCodeAt(0)))).exports as unknown as Core
  } catch {
    return null
  }
}

/** All channels together, moment by moment (or tone by tone): `x` has `from` numbers for each and gets `to`: `b` + `w` (to × from) times those. */
export function blend(x: Float32Array, from: number, w: Float32Array, b: Float32Array, to: number, slowly = false): Float32Array {
  const n = x.length / from
  if (core === undefined) core = load()
  if (!core || slowly || from % 4 || n * to < 64) return plain(x, from, w, b, to)
  // (an address that is a multiple of sixteen is quickest)
  const size = (v: number): number => Math.ceil(v / 4) * 16
  const [atW, atB] = [0, size(w.length)]
  const atX = atB + size(b.length)
  const atOut = atX + size(x.length)
  const need = atOut + size(n * to) - core.memory.buffer.byteLength
  if (need > 0) core.memory.grow(Math.ceil(need / 65536))
  const all = new Float32Array(core.memory.buffer)
  all.set(w, atW / 4)
  all.set(b, atB / 4)
  all.set(x, atX / 4)
  core.blend(n, from, to, atX, atW, atB, atOut)
  return all.slice(atOut / 4, atOut / 4 + n * to)
}

function plain(x: Float32Array, from: number, w: Float32Array, b: Float32Array, to: number): Float32Array {
  const n = x.length / from
  const out = new Float32Array(n * to)
  const four = from - (from % 4)
  for (let t = 0; t < n; t++) {
    const xi = t * from
    for (let j = 0; j < to; j++) {
      const o = j * from
      let v0 = b[j]
      let v1 = 0
      let v2 = 0
      let v3 = 0
      let c = 0
      for (; c < four; c += 4) {
        v0 += w[o + c] * x[xi + c]
        v1 += w[o + c + 1] * x[xi + c + 1]
        v2 += w[o + c + 2] * x[xi + c + 2]
        v3 += w[o + c + 3] * x[xi + c + 3]
      }
      for (; c < from; c++) v0 += w[o + c] * x[xi + c]
      out[t * to + j] = v0 + v1 + v2 + v3
    }
  }
  return out
}
