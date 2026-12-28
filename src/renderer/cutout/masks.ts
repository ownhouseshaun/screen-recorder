import { SIDE, steady } from '../../shared/cutout.ts'
import type { EditorApi, MaskJob } from '../../shared/api.ts'
import { Helper } from './team.ts'

const N = SIDE * SIDE

/**
 * Finds the person in every picture of the camera, for the finished video. It is begun as soon as another background is chosen, quietly, while the person goes on with
 * their work; when they save before it is ready it goes as fast as the computer can.
 */
export function maskWork(api: EditorApi, progress: (part: number) => void): void {
  let hurry = false
  let current = 0
  api.onHurry(() => (hurry = true))
  api.onMakeMasks((job) => {
    const mine = ++current
    hurry = false
    void make(job, () => mine === current, () => hurry, api, progress).then((ok) => (mine === current ? api.masksEnd(job.id, ok) : undefined)).finally(() => progress(1))
  })
}

async function make(job: MaskJob, wanted: () => boolean, hurry: () => boolean, api: EditorApi, progress: (part: number) => void): Promise<boolean> {
  const helpers = Array.from({ length: Math.max(1, Math.min(4, Math.floor((navigator.hardwareConcurrency || 2) / 2))) }, () => new Helper())
  const [one, bunch] = [job.w * job.h * 3, helpers.length * 4]
  const last = new Float32Array(N)
  let done = 0
  try {
    let coming = api.masksNext(job.id, bunch)
    while (wanted()) {
      const rgb = await coming
      if (!rgb.length) return done > 0
      coming = api.masksNext(job.id, bunch)
      const t = performance.now()
      const count = rgb.length / one
      const each = Math.ceil(count / helpers.length)
      const parts = helpers.map((h, i) => ({ h, from: i * each, n: Math.min(each, count - i * each) })).filter((p) => p.n > 0)
      const sure = await Promise.all(parts.map(({ h, from, n }) => {
        const mine = rgb.slice(from * one, (from + n) * one)
        return h.ask<{ rgb: Uint8Array; all: Float32Array }>({ what: 'sure', rgb: mine, w: job.w, h: job.h, count: n }, [mine.buffer])
      }))
      // from one picture to the next: that can only be done in their own order
      for (const s of sure) for (let k = 0; k < s.all.length / N; k++) {
        const now = s.all.subarray(k * N, (k + 1) * N)
        now.set(steady(last, now, done++ === 0))
      }
      const masks = await Promise.all(parts.map(({ h, n }, i) => h.ask<Uint8Array>({ what: 'mask', rgb: sure[i].rgb, all: sure[i].all, w: job.w, h: job.h, count: n }, [sure[i].rgb.buffer, sure[i].all.buffer])))
      for (const m of masks) await api.masksPut(job.id, m)
      progress(Math.min(0.99, done / job.frames))
      // nobody waits for it: the computer is for the person first
      if (!hurry()) await new Promise((r) => setTimeout(r, performance.now() - t))
    }
    return false
  } catch (e) {
    console.warn('camera background:', (e as Error).message)
    return false
  } finally {
    for (const h of helpers) h.close()
  }
}
