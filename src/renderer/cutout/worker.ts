import * as ort from 'onnxruntime-web/wasm'
import modelUrl from './selfie.onnx?url'
import { EdgeFinder, SIDE, sharpMask, shrink, steady } from '../../shared/cutout.ts'
import type { Ask } from './team.ts'

/**
 * Finds the person in a picture, on a thread of its own so that the window never has to wait. The network is a small one that was made for exactly this (MediaPipe
 * Selfie Segmentation, Apache 2.0). It is on the computer and nothing is asked of the internet.
 */
ort.env.wasm.numThreads = 1
const N = SIDE * SIDE
let ready: Promise<ort.InferenceSession> | null = null
const network = (): Promise<ort.InferenceSession> =>
  (ready ??= fetch(modelUrl).then((r) => r.arrayBuffer()).then((b) => ort.InferenceSession.create(new Uint8Array(b), { executionProviders: ['wasm'] })))

async function sure(rgb: Float32Array): Promise<Float32Array> {
  const out = await (await network()).run({ pixel_values: new ort.Tensor('float32', rgb, [1, 3, SIDE, SIDE]) })
  return out.alphas.data as Float32Array
}
const apart = (rgb: Float32Array): Float32Array[] => [0, 1, 2].map((c) => rgb.subarray(c * N, (c + 1) * N))

const finder = new EdgeFinder()
const input = new Float32Array(N * 3)
let pen: OffscreenCanvasRenderingContext2D | null = null
/** The live picture: what the mask was a moment ago. */
let last = new Float32Array(N)

async function answer(m: Ask): Promise<{ result: unknown; hand: Transferable[] }> {
  if (m.what === 'live') {
    pen ??= new OffscreenCanvas(SIDE, SIDE).getContext('2d', { willReadFrequently: true })!
    pen.drawImage(m.picture, 0, 0, SIDE, SIDE)
    m.picture.close()
    const px = pen.getImageData(0, 0, SIDE, SIDE).data
    for (let i = 0; i < N; i++) for (let c = 0; c < 3; c++) input[c * N + i] = px[i * 4 + c] / 255
    const now = await sure(input)
    if (m.first) last = new Float32Array(N)
    const mix = finder.run(apart(input), steady(last, now, m.first)).slice()
    return { result: mix, hand: [mix.buffer] }
  }
  const size = m.w * m.h * 3
  if (m.what === 'sure') {
    // (how sure it is about each picture; from one to the next they are made steady by whoever has them all)
    const all = new Float32Array(N * m.count)
    for (let k = 0; k < m.count; k++) all.set(await sure(shrink(m.rgb.subarray(k * size, (k + 1) * size), m.w, m.h, 3, input)), k * N)
    return { result: { rgb: m.rgb, all }, hand: [m.rgb.buffer, all.buffer] }
  }
  const masks = new Uint8Array(m.w * m.h * m.count)
  for (let k = 0; k < m.count; k++) {
    const rgb = m.rgb.subarray(k * size, (k + 1) * size)
    const mix = finder.run(apart(shrink(rgb, m.w, m.h, 3, input)), m.all.subarray(k * N, (k + 1) * N))
    sharpMask(mix, { w: SIDE, h: SIDE }, rgb, m.w, m.h, 3, masks.subarray(k * m.w * m.h, (k + 1) * m.w * m.h))
  }
  return { result: masks, hand: [masks.buffer] }
}

let line = Promise.resolve()
self.onmessage = (e: MessageEvent<{ id: number; ask: Ask }>) => {
  // one after the other, in the order they were asked
  line = line.then(async () => {
    try {
      const { result, hand } = await answer(e.data.ask)
      self.postMessage({ id: e.data.id, result }, { transfer: hand })
    } catch (err) {
      self.postMessage({ id: e.data.id, error: String((err as Error)?.message ?? err) })
    }
  })
}
