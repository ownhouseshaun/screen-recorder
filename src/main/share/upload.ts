import { open } from 'node:fs/promises'
import { explain, ShareError, type Fetch } from './services.ts'

/** How big the pieces are (they have to be a multiple of what the service asks for). */
const PIECE = 10 * 1024 * 1024
/** Seconds before each new try when the internet or the service has a hiccup. */
const TRIES = [1, 2, 4, 8, 15, 30]

/** How far the service has it, from what it answers: a Google "Range: bytes=0-99", or a Microsoft "nextExpectedRanges": ["100-"]. */
function arrived(res: Response, body: Record<string, unknown>): number | null {
  const next = Array.isArray(body.nextExpectedRanges) ? /^(\d+)-/.exec(String(body.nextExpectedRanges[0] ?? '')) : null
  if (next) return Number(next[1])
  const range = /bytes=0-(\d+)/.exec(res.headers.get('range') ?? '')
  return range ? Number(range[1]) + 1 : null
}

/**
 * Sends a file in pieces to an upload address. After a hiccup it asks how far the file got and goes on from there. What comes back is what the
 * service says about the file.
 */
export async function sendFile(o: {
  path: string; size: number; to: string; unit: number; askWith: 'PUT' | 'GET'; call: Fetch; name: string; signal: AbortSignal
  progress: (sent: number) => void; piece?: number; wait?: (seconds: number) => Promise<void>
}): Promise<Record<string, unknown>> {
  const wait = o.wait ?? ((s: number) => new Promise<void>((r) => setTimeout(r, s * 1000)))
  const step = Math.max(o.unit, Math.floor((o.piece ?? PIECE) / o.unit) * o.unit)
  const file = await open(o.path, 'r')
  let at = 0
  /** How often in a row nothing got further. */
  let stuck = 0
  /** After a hiccup: first ask how far the file got. */
  let asking = false
  try {
    for (;;) {
      let res: Response | null = null
      try {
        if (o.signal.aborted) throw new ShareError('Stopped.')
        if (asking) res = await o.call(o.to, o.askWith === 'PUT' ? { method: 'PUT', signal: o.signal, headers: { 'content-range': `bytes */${o.size}` } } : { signal: o.signal })
        else {
          const n = Math.min(step, o.size - at)
          const data = new Uint8Array(n)
          const { bytesRead } = await file.read(data, 0, n, at)
          if (bytesRead < n) throw new ShareError('The video changed while it was being sent. Try again.')
          res = await o.call(o.to, { method: 'PUT', signal: o.signal, headers: { 'content-range': `bytes ${at}-${at + n - 1}/${o.size}` }, body: data })
        }
      } catch (e) {
        if (e instanceof ShareError) throw e
        if (o.signal.aborted) throw new ShareError('Stopped.')
        res = null // no internet for a moment
      }
      const body = res ? ((await res.json().catch(() => ({}))) as Record<string, unknown>) : {}
      if (res && (res.status === 200 || res.status === 201) && body.id) {
        o.progress(o.size)
        return body
      }
      const far = res && (res.status === 308 || res.ok) ? (arrived(res, body) ?? (res.status === 308 ? 0 : null)) : null
      if (far !== null && far < o.size) {
        if (far > at) stuck = 0
        else if (!asking) stuck++
        at = far
        asking = false
        o.progress(at)
        if (stuck <= TRIES.length) continue
      } else if (res && res.status < 500 && res.status !== 408 && res.status !== 429 && !res.ok && res.status !== 308) throw await explain(new Response(JSON.stringify(body), { status: res.status }), o.name)
      if (stuck >= TRIES.length) throw new ShareError(res ? `${o.name} is busy. Try again in a minute.` : 'The internet connection was lost while the video was being sent. Try again.')
      await wait(TRIES[stuck++])
      asking = true
    }
  } finally {
    await file.close()
  }
}
