import * as ort from 'onnxruntime-web/wasm'
import modelUrl from './person.onnx?url'
import { Calm, even, LIVE, shrink } from '../../shared/cutout.ts'
import type { Ask } from './team.ts'

/**
 * Finds the person in a picture, on a thread of its own so that the window never has to wait. The network is a small one of our own (tools/person-finder). It is on the
 * computer and nothing is asked of the internet.
 */
ort.env.wasm.numThreads = 1
let ready: Promise<ort.InferenceSession> | null = null
const network = (): Promise<ort.InferenceSession> =>
  (ready ??= fetch(modelUrl).then((r) => r.arrayBuffer()).then((b) => ort.InferenceSession.create(new Uint8Array(b), { executionProviders: ['wasm'] })))

/** How much of every point is the person, 0–1. `rgb`: red, green and blue after each other, 0–1. */
async function person(seen: Float32Array, { w, h }: { w: number; h: number }): Promise<Float32Array> {
  const rgb = even(seen, { w, h })
  const out = await (await network()).run({ rgb: new ort.Tensor('float32', rgb, [1, 3, h, w]) })
  return out.person.data as Float32Array
}

let pen: OffscreenCanvasRenderingContext2D | null = null
const input = new Float32Array(LIVE.w * LIVE.h * 3)
const calm = new Calm(LIVE)

async function answer(m: Ask): Promise<{ result: unknown; hand: Transferable[] }> {
  if (m.what === 'live') {
    pen ??= new OffscreenCanvas(LIVE.w, LIVE.h).getContext('2d', { willReadFrequently: true })!
    pen.drawImage(m.picture, 0, 0, LIVE.w, LIVE.h)
    m.picture.close()
    shrink(pen.getImageData(0, 0, LIVE.w, LIVE.h).data, LIVE.w, LIVE.h, 4, LIVE, input)
    if (m.first) calm.forget()
    const mask = calm.next(input, await person(input, LIVE))
    return { result: mask, hand: [mask.buffer] }
  }
  // (for the finished video: from one picture to the next they are made steady by whoever has them all)
  const n = m.w * m.h
  const all = new Float32Array(n * m.count)
  for (let k = 0; k < m.count; k++) all.set(await person(shrink(m.rgb.subarray(k * n * 3, (k + 1) * n * 3), m.w, m.h, 3, m), m), k * n)
  return { result: { rgb: m.rgb, all }, hand: [m.rgb.buffer, all.buffer] }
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
