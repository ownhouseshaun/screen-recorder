/** What a worker can be asked (see worker.ts). */
export type Ask =
  | { what: 'live'; picture: ImageBitmap; first: boolean }
  | { what: 'sure'; rgb: Uint8Array; w: number; h: number; count: number }
  | { what: 'mask'; rgb: Uint8Array; all: Float32Array; w: number; h: number; count: number }

export class Helper {
  private readonly worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
  private readonly waiting = new Map<number, { ok: (v: unknown) => void; no: (e: Error) => void }>()
  private n = 0

  constructor() {
    this.worker.onmessage = (e: MessageEvent<{ id: number; result?: unknown; error?: string }>) => {
      const w = this.waiting.get(e.data.id)
      this.waiting.delete(e.data.id)
      if (e.data.error !== undefined) w?.no(new Error(e.data.error))
      else w?.ok(e.data.result)
    }
    this.worker.onerror = (e) => this.fail(new Error(e.message || 'the worker stopped'))
  }

  private fail(e: Error): void {
    for (const w of this.waiting.values()) w.no(e)
    this.waiting.clear()
  }

  ask<T>(ask: Ask, hand: Transferable[] = []): Promise<T> {
    return new Promise<T>((ok, no) => {
      const id = ++this.n
      this.waiting.set(id, { ok: ok as (v: unknown) => void, no })
      this.worker.postMessage({ id, ask }, hand)
    })
  }

  close(): void {
    this.worker.terminate()
    this.fail(new Error('Stopped.'))
  }
}
