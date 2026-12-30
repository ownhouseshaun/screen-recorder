import type { AiProvider } from '../../shared/ai-providers.ts'
import { AiError, describe, errorText, listModels, withTimeout, type Backend } from './service.ts'

/**
 * Having a new picture made. OpenAI and OpenRouter can do that, and services of one's own that have the same address for it (images/generations); Anthropic's AI makes
 * none. Only the description of the picture is sent. Every picture costs the person money, so this is only called when they press the button for it.
 */

export interface MadePicture {
  data: Uint8Array
  ext: 'png' | 'jpg' | 'webp'
  mime: 'image/png' | 'image/jpeg' | 'image/webp'
  width: number
  height: number
  /** What it cost in US cents, when the service says so. */
  cents: number | null
  model: string
}

/** A picture takes a service a while. */
const MAKING_MS = 300_000
const MAX_BYTES = 40_000_000

/** Services that can be asked for a picture. */
export const MAKES_PICTURES: AiProvider[] = ['openai', 'openrouter', 'custom']

const FAMILY = /^(?:openai\/)?gpt-image-(\d+(?:\.\d+)?)(?:-(flare|sunburst))?$/
/** Used when a service doesn't say which models it has. */
const USUAL: Partial<Record<AiProvider, string>> = { openai: 'gpt-image-2.6-flare', openrouter: 'openai/gpt-image-2.6-flare' }

/** The model to use out of those the account has: the newest of OpenAI's, and of that the fast one, which costs least. '' when there is none. */
export function pictureModel(names: string[]): string {
  const known = names.flatMap((name) => {
    const m = FAMILY.exec(name)
    return m ? [{ name, version: Number(m[1]), rank: m[2] === 'flare' ? 2 : m[2] ? 1 : 0 }] : []
  })
  known.sort((a, b) => b.version - a.version || b.rank - a.rank)
  return known[0]?.name ?? names.find((n) => /image/i.test(n)) ?? ''
}

const chosen = new Map<string, string>()

async function modelOf(b: Backend, signal?: AbortSignal): Promise<string> {
  if (b.model) return b.model
  const key = `${b.provider}|${b.base}`
  const had = chosen.get(key)
  if (had) return had
  // (the list is free; without one the usual name is tried)
  const names = await listModels(b, signal, b.provider === 'openrouter' ? '?output_modalities=image' : '').catch((e) => {
    if (e instanceof AiError && (e.kind === 'key' || e.kind === 'network' || e.kind === 'timeout')) throw e
    return []
  })
  const model = pictureModel(names) || (names.length ? '' : (USUAL[b.provider] ?? ''))
  if (!model) throw new AiError('setup', 'This account has no model that makes pictures. If you know the name of one, type it in Settings, under AI helper.')
  chosen.set(key, model)
  return model
}

/** For the tests. */
export const forgetPictureModels = (): void => chosen.clear()

const sixteen = (n: number): number => Math.round(n / 16) * 16

/** The size to ask for: as wide or as high as the video is, in the steps of 16 pixels the models work in. */
export function sizeFor(aspect: number): { width: number; height: number } {
  const a = Math.min(2.5, Math.max(0.4, Number.isFinite(aspect) && aspect > 0 ? aspect : 1))
  if (Math.abs(a - 1) < 0.02) return { width: 1024, height: 1024 }
  return a > 1 ? { width: 1536, height: sixteen(1536 / a) } : { width: sixteen(1536 * a), height: 1536 }
}

const RATIOS: Array<[string, number]> = [['1:1', 1], ['16:9', 16 / 9], ['9:16', 9 / 16], ['3:2', 1.5], ['2:3', 2 / 3], ['4:3', 4 / 3], ['3:4', 0.75], ['21:9', 21 / 9]]
export const ratioFor = (aspect: number): string => [...RATIOS].sort((x, y) => Math.abs(Math.log(x[1] / aspect)) - Math.abs(Math.log(y[1] / aspect)))[0][0]

/** The ways to ask, the best one first: a service that doesn't know a size or a quality is asked without. */
function bodies(b: Backend, model: string, prompt: string, aspect: number): Array<Record<string, unknown>> {
  const plain = { model, prompt }
  if (b.provider === 'openrouter') return [{ ...plain, aspect_ratio: ratioFor(aspect) }, plain]
  const { width, height } = sizeFor(aspect)
  const standard = aspect > 1.2 ? '1536x1024' : aspect < 0.85 ? '1024x1536' : '1024x1024'
  const first = { ...plain, size: `${width}x${height}`, ...(b.provider === 'openai' ? { quality: 'medium' } : {}) }
  return [first, { ...plain, size: standard }, plain]
}

/** What kind of picture these bytes are, and how big it is; null when it is none that the app can use. */
export function readPicture(d: Uint8Array): Pick<MadePicture, 'ext' | 'mime' | 'width' | 'height'> | null {
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength)
  const text = (at: number, n: number): string => String.fromCharCode(...d.subarray(at, at + n))
  let out: Pick<MadePicture, 'ext' | 'mime' | 'width' | 'height'> | null = null
  if (d.length > 24 && v.getUint32(0) === 0x89504e47) out = { ext: 'png', mime: 'image/png', width: v.getUint32(16), height: v.getUint32(20) }
  else if (d.length > 30 && text(0, 4) === 'RIFF' && text(8, 4) === 'WEBP') {
    const kind = text(12, 4)
    const [width, height] = kind === 'VP8X' ? [1 + (v.getUint32(24, true) & 0xffffff), 1 + (v.getUint32(26, true) >>> 8)] : kind === 'VP8L' ? [1 + (v.getUint32(21, true) & 0x3fff), 1 + ((v.getUint32(21, true) >>> 14) & 0x3fff)] : [v.getUint16(26, true) & 0x3fff, v.getUint16(28, true) & 0x3fff]
    out = { ext: 'webp', mime: 'image/webp', width, height }
  } else if (d.length > 4 && v.getUint16(0) === 0xffd8) {
    for (let i = 2; i + 9 < d.length && d[i] === 0xff; ) {
      const m = d[i + 1]
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
        out = { ext: 'jpg', mime: 'image/jpeg', width: v.getUint16(i + 7), height: v.getUint16(i + 5) }
        break
      }
      i += 2 + v.getUint16(i + 2)
    }
  }
  return out && out.width >= 16 && out.height >= 16 && out.width <= 8192 && out.height <= 8192 ? out : null
}

/** OpenAI's prices for the pictures of its newest models (US dollars per million tokens, December 2026). */
const priceOf = (model: string): [number, number] | null => (/^gpt-image-2\.6/.test(model) ? [8, 30] : null)

function costOf(b: Backend, model: string, usage: any): number | null {
  if (typeof usage?.cost === 'number' && usage.cost >= 0) return usage.cost * 100
  const p = b.provider === 'openai' ? priceOf(model) : null
  return p && Number(usage?.output_tokens) > 0 ? ((Number(usage.input_tokens) || 0) * p[0] + Number(usage.output_tokens) * p[1]) / 1e4 : null
}

export async function makePicture(b: Backend, prompt: string, aspect: number, signal?: AbortSignal): Promise<MadePicture> {
  if (!MAKES_PICTURES.includes(b.provider)) throw new AiError('setup', 'This service makes no pictures.')
  if (b.provider !== 'custom' && !b.key) throw describe('key', b.provider)
  const model = await modelOf(b, signal)
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (b.key) headers.authorization = `Bearer ${b.key}`
  if (b.provider === 'openrouter') headers['x-title'] = 'Screen Snap'
  let last = ''
  for (const body of bodies(b, model, prompt, aspect)) {
    let res: Response
    let text: string
    try {
      res = await b.fetch(`${b.base}/images/generations`, { method: 'POST', headers, body: JSON.stringify(body), signal: withTimeout(MAKING_MS, signal) })
      text = await res.text()
    } catch (e) {
      if (signal?.aborted || (e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError'))) throw describe('timeout', b.provider)
      throw describe('network', b.provider, e instanceof Error ? e.message : '')
    }
    if (res.ok) {
      let j: any
      try {
        j = JSON.parse(text)
      } catch {
        throw describe('bad', b.provider, 'the answer was not JSON — is the address right?')
      }
      const one = j?.data?.[0]?.b64_json
      if (typeof one !== 'string' || !one) throw describe('bad', b.provider, 'there was no picture in the answer')
      const data = new Uint8Array(Buffer.from(one.replace(/^data:[^,]*,/, ''), 'base64'))
      const what = data.length <= MAX_BYTES ? readPicture(data) : null
      if (!what) throw describe('bad', b.provider, 'the picture is not one the app can use')
      return { data, ...what, cents: costOf(b, model, j.usage), model }
    }
    const detail = errorText(text)
    last = detail
    if (/verif/i.test(detail) && (res.status === 403 || res.status === 400)) {
      throw new AiError('setup', 'OpenAI first wants to know who you are before it makes pictures. On their website, open Settings → Organization → General and choose “Verify organization”. That takes a few minutes; then try again.')
    }
    if (/moderation|safety system|content.?policy|blocked/i.test(detail)) throw new AiError('refused', 'The service declined to make this picture. Describe it another way, for example without the names of people or brands.')
    if (res.status === 401) throw describe('key', b.provider)
    if (res.status === 402 || /credit|quota|billing|insufficient|balance/i.test(detail)) throw describe('credit', b.provider, detail)
    if (res.status === 429 || res.status >= 500) throw describe('busy', b.provider, res.status === 429 ? '' : detail)
    if ((res.status === 400 || res.status === 422) && /size|quality|aspect|parameter|argument|unsupported|unrecognized|extra/i.test(detail) && !/model/i.test(detail)) continue
    chosen.delete(`${b.provider}|${b.base}`)
    if (res.status === 403) throw describe('key', b.provider, detail)
    if (res.status === 404 || /model/i.test(detail)) throw new AiError('model', `This service does not know the model “${model}” for pictures (or this account can't use it). Another name can be typed in Settings, under AI helper.`)
    throw describe('bad', b.provider, detail)
  }
  throw describe('bad', b.provider, last)
}
