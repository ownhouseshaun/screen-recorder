import Anthropic from '@anthropic-ai/sdk'
import { readRawPlan, resolveVideoPlan, type RawPlan } from '../../shared/ai.ts'
import { TEST_DIGEST, TEST_REQUEST, VIDEO_SYSTEM, videoUserText } from '../../shared/ai-prompt.ts'
import { ANTHROPIC_TIERS, PROVIDER_INFO, safeServiceUrl, type AiProvider, type AiTier } from '../../shared/ai-providers.ts'
import { newProject } from '../../shared/project.ts'
import { testPicture } from './png.ts'

/**
 * Talking to the AI service. Two ways in: Anthropic's own library, and one "OpenAI-style" way that OpenAI, OpenRouter and programs on
 * the person's own computer (Ollama, LM Studio) all understand. Everything here runs in the app's main process: the key never reaches a page.
 */

export interface Picture {
  mime: 'image/png' | 'image/jpeg'
  data: Uint8Array
}

export interface Turn {
  role: 'user' | 'assistant'
  text: string
  image?: Picture
  /** Several pictures, each with the words that go before it; they come before `text`. */
  stills?: Array<{ caption: string; picture: Picture }>
}

export interface Reply {
  text: string
  inputTokens: number
  outputTokens: number
}

export type AiErrorKind = 'key' | 'credit' | 'model' | 'busy' | 'network' | 'timeout' | 'refused' | 'pictures' | 'bad' | 'setup'

/** A failure, worded for the person (never contains the key). */
export class AiError extends Error {
  readonly kind: AiErrorKind
  constructor(kind: AiErrorKind, message: string) {
    super(message)
    this.kind = kind
  }
}

export interface Backend {
  provider: AiProvider
  tier: AiTier
  /** The model to ask for. */
  model: string
  /** Address of an OpenAI-style service (no trailing slash). */
  base: string
  key: string | null
  fetch: typeof fetch
  /** Only for tests: where Anthropic's library should call instead of Anthropic. */
  anthropicBase?: string
}

const ANTHROPIC = 'https://api.anthropic.com'
const TIMEOUT_MS = 120_000
/** Looking at many pictures takes a service longer. */
const LOOKING_MS = 300_000
const patience = (turns: Turn[]): number => (turns.some((t) => t.stills?.length) ? LOOKING_MS : TIMEOUT_MS)

export function withTimeout(ms: number, signal?: AbortSignal): AbortSignal {
  const t = AbortSignal.timeout(ms)
  return signal ? AbortSignal.any([signal, t]) : t
}

const b64 = (d: Uint8Array): string => Buffer.from(d).toString('base64')

/** The words the person sees for a failed call. */
export function describe(kind: AiErrorKind, provider: AiProvider, detail = ''): AiError {
  const who = PROVIDER_INFO[provider].label.replace('…', '')
  const tail = detail ? ` (${detail.slice(0, 160)})` : ''
  switch (kind) {
    case 'key':
      return new AiError('key', `${who} did not accept the key. Check that it was pasted whole, or make a new one.${tail}`)
    case 'credit':
      return new AiError('credit', `${who} says the account has no credit left or the limit is reached. Add credit on their site, then try again.${tail}`)
    case 'model':
      return new AiError('model', `${who} does not know that model name (or this account can't use it). Check the name in Settings.${tail}`)
    case 'busy':
      return new AiError('busy', `${who} is busy or you are asking too fast. Wait a minute and try again.${tail}`)
    case 'network':
      return new AiError('network', `Could not reach ${who}. Check the internet connection${provider === 'custom' ? ' and the service address' : ''}.${tail}`)
    case 'timeout':
      return new AiError('timeout', `${who} took too long to answer. Try again, or pick a faster model.`)
    case 'refused':
      return new AiError('refused', `${who} declined to help with this request.${tail}`)
    case 'pictures':
      return new AiError('pictures', `This model can't read pictures, so it can't look at screenshots or at your video. Pick a model that can see images (Settings → AI helper → Test).${tail}`)
    default:
      return new AiError('bad', `${who} sent back something the app could not use.${tail}`)
  }
}

// ---------- Anthropic ----------

async function askAnthropic(b: Backend, system: string, turns: Turn[], signal?: AbortSignal): Promise<Reply> {
  if (!b.key) throw describe('key', 'anthropic')
  // The library also goes by settings of the computer (ANTHROPIC_BASE_URL and others). Another program's setting could send the key elsewhere: this app has none.
  for (const k of Object.keys(process.env)) if (/^ANTHROPIC_/i.test(k)) delete process.env[k]
  const client = new Anthropic({ apiKey: b.key, authToken: null, fetch: b.fetch as never, baseURL: b.anthropicBase ?? ANTHROPIC, maxRetries: 1, timeout: patience(turns) })
  const messages: Anthropic.MessageParam[] = turns.map((t) => ({
    role: t.role,
    content: t.stills?.length
      ? [
          ...t.stills.flatMap((s): Anthropic.ContentBlockParam[] => [
            { type: 'text', text: s.caption },
            { type: 'image', source: { type: 'base64', media_type: s.picture.mime, data: b64(s.picture.data) } }
          ]),
          { type: 'text', text: t.text }
        ]
      : t.image
        ? [{ type: 'image', source: { type: 'base64', media_type: t.image.mime, data: b64(t.image.data) } }, { type: 'text', text: t.text }]
        : t.text
  }))
  try {
    const msg = await client.messages.create({ model: b.model, max_tokens: 16000, system, messages }, { signal: withTimeout(patience(turns), signal) })
    if (msg.stop_reason === 'refusal') throw describe('refused', 'anthropic', msg.stop_details?.explanation ?? '')
    const text = msg.content.map((c) => (c.type === 'text' ? c.text : '')).join('')
    return { text, inputTokens: msg.usage.input_tokens + (msg.usage.cache_read_input_tokens ?? 0) + (msg.usage.cache_creation_input_tokens ?? 0), outputTokens: msg.usage.output_tokens }
  } catch (e) {
    if (e instanceof AiError) throw e
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) throw describe('key', 'anthropic')
    if (e instanceof Anthropic.NotFoundError) throw describe('model', 'anthropic')
    if (e instanceof Anthropic.RateLimitError) throw describe('busy', 'anthropic')
    if (e instanceof Anthropic.APIConnectionTimeoutError) throw describe('timeout', 'anthropic')
    if (e instanceof Anthropic.APIConnectionError) throw describe(signal?.aborted ? 'timeout' : 'network', 'anthropic')
    if (e instanceof Anthropic.APIError) {
      const m = String(e.message)
      if (/credit|balance|billing|spend limit/i.test(m)) throw describe('credit', 'anthropic')
      if (e.status === 529 || (e.status ?? 0) >= 500) throw describe('busy', 'anthropic')
      throw describe('bad', 'anthropic', m)
    }
    if (signal?.aborted) throw describe('timeout', 'anthropic')
    throw describe('network', 'anthropic', e instanceof Error ? e.message : '')
  }
}

// ---------- OpenAI-style (OpenAI, OpenRouter, Ollama, LM Studio…) ----------

interface ChatPart {
  type: string
  text?: string
  image_url?: { url: string }
}

function openAiMessages(system: string, turns: Turn[]): Array<{ role: string; content: string | ChatPart[] }> {
  return [
    { role: 'system', content: system },
    ...turns.map((t) => ({
      role: t.role,
      content: t.stills?.length
        ? [...t.stills.flatMap((s): ChatPart[] => [{ type: 'text', text: s.caption }, { type: 'image_url', image_url: { url: `data:${s.picture.mime};base64,${b64(s.picture.data)}` } }]), { type: 'text', text: t.text }]
        : t.image
        ? ([{ type: 'text', text: t.text }, { type: 'image_url', image_url: { url: `data:${t.image.mime};base64,${b64(t.image.data)}` } }] as ChatPart[])
        : t.text
    }))
  ]
}

/** Which name this service wants for "the most to write": OpenAI's newer models want max_completion_tokens, the others max_tokens. */
const capNames = (provider: AiProvider): Array<string | null> => (provider === 'openai' ? ['max_completion_tokens', 'max_tokens', null] : ['max_tokens', 'max_completion_tokens', null])

export function errorText(body: string): string {
  try {
    const j = JSON.parse(body)
    const m = j?.error?.message ?? j?.error ?? j?.message
    return typeof m === 'string' ? m : body
  } catch {
    return body
  }
}

async function askOpenAiStyle(b: Backend, system: string, turns: Turn[], signal?: AbortSignal): Promise<Reply> {
  const info = PROVIDER_INFO[b.provider]
  if (info.keyRequired && !b.key) throw describe('key', b.provider)
  const hasPicture = turns.some((t) => t.image || t.stills?.length)
  const cap = b.provider === 'custom' ? 4096 : 16000
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (b.key) headers.authorization = `Bearer ${b.key}`
  if (b.provider === 'openrouter') headers['x-title'] = 'Screen Snap'
  let lastDetail = ''
  for (const name of capNames(b.provider)) {
    const body: Record<string, unknown> = { model: b.model, messages: openAiMessages(system, turns) }
    if (name) body[name] = cap
    let res: Response
    try {
      res = await b.fetch(`${b.base}/chat/completions`, { method: 'POST', headers, body: JSON.stringify(body), signal: withTimeout(patience(turns), signal) })
    } catch (e) {
      if (signal?.aborted || (e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError'))) throw describe('timeout', b.provider)
      throw describe('network', b.provider, e instanceof Error ? e.message : '')
    }
    const text = await res.text()
    if (res.ok) {
      let j: any
      try {
        j = JSON.parse(text)
      } catch {
        throw describe('bad', b.provider, 'the answer was not JSON — is the address right?')
      }
      const choice = j?.choices?.[0]
      if (choice?.finish_reason === 'content_filter') throw describe('refused', b.provider)
      const content = choice?.message?.content
      const out = typeof content === 'string' ? content : Array.isArray(content) ? content.map((c: ChatPart) => c.text ?? '').join('') : ''
      if (!out) throw describe('bad', b.provider, 'the answer was empty')
      return { text: out, inputTokens: Number(j?.usage?.prompt_tokens) || 0, outputTokens: Number(j?.usage?.completion_tokens) || 0 }
    }
    const detail = errorText(text)
    lastDetail = detail
    if (res.status === 400 && name && new RegExp(`\\b${name}\\b|max_(completion_)?tokens`, 'i').test(detail)) continue // try the other spelling, then none
    if (res.status === 401) throw describe('key', b.provider)
    if (res.status === 403 && /key|auth|permission/i.test(detail)) throw describe('key', b.provider)
    if (res.status === 402 || /credit|quota|billing|insufficient|balance/i.test(detail)) throw describe('credit', b.provider, detail)
    if (res.status === 404) throw describe('model', b.provider, detail)
    if (res.status === 429 || res.status >= 500) throw describe('busy', b.provider, res.status === 429 ? '' : detail)
    if (hasPicture && /image|vision|multimodal|modalit/i.test(detail)) throw describe('pictures', b.provider)
    if (/model/i.test(detail) && /(not found|does not exist|unknown|invalid|not support)/i.test(detail)) throw describe('model', b.provider, detail)
    throw describe('bad', b.provider, detail)
  }
  throw describe('bad', b.provider, lastDetail)
}

/** The names of the models an OpenAI-style service offers. */
export async function listModels(b: Backend, signal?: AbortSignal, only = ''): Promise<string[]> {
  if (b.provider === 'anthropic') return []
  let res: Response
  let text: string
  try {
    res = await b.fetch(`${b.base}/models${only}`, { headers: b.key ? { authorization: `Bearer ${b.key}` } : {}, signal: withTimeout(TIMEOUT_MS, signal) })
    text = await res.text()
  } catch (e) {
    if (e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError')) throw describe('timeout', b.provider)
    throw describe('network', b.provider)
  }
  if (res.status === 401 || res.status === 403) throw describe('key', b.provider)
  if (res.status === 429 || res.status >= 500) throw describe('busy', b.provider)
  let list: unknown
  try {
    list = res.ok ? JSON.parse(text)?.data : null
  } catch {
    list = null
  }
  if (!Array.isArray(list)) throw new AiError('bad', 'This service does not give a list of its models. Type the name instead.')
  const names = list.map((m) => m?.id).filter((id): id is string => typeof id === 'string' && id.length > 0 && id.length <= 120)
  return [...new Set(names)].sort().slice(0, 1000)
}

export function chat(b: Backend, system: string, turns: Turn[], signal?: AbortSignal): Promise<Reply> {
  return b.provider === 'anthropic' ? askAnthropic(b, system, turns, signal) : askOpenAiStyle(b, system, turns, signal)
}

// ---------- asking for a plan ----------

const AGAIN = 'That answer could not be read. Answer again with ONLY the one JSON object described in your instructions: no other words, no code fence.'

/** Asks for a plan; when the answer isn't the right shape, asks once more. Usage of both asks is added up. */
export async function askPlan(b: Backend, system: string, user: string, image?: Picture | Turn['stills'], signal?: AbortSignal): Promise<{ raw: RawPlan; reply: Reply }> {
  const turns: Turn[] = [Array.isArray(image) ? { role: 'user', text: user, stills: image } : { role: 'user', text: user, image }]
  const first = await chat(b, system, turns, signal)
  const raw = readRawPlan(first.text)
  if (raw) return { raw, reply: first }
  const second = await chat(b, system, [...turns, { role: 'assistant', text: first.text.slice(0, 4000) || '(empty)' }, { role: 'user', text: AGAIN }], signal)
  const again = readRawPlan(second.text)
  if (!again) throw new AiError('bad', 'The AI answered in a way the app could not read, twice. Try again, or choose a stronger model in Settings.')
  return { raw: again, reply: { text: second.text, inputTokens: first.inputTokens + second.inputTokens, outputTokens: first.outputTokens + second.outputTokens } }
}

// ---------- the Test button ----------

export interface TestLine {
  label: string
  state: 'ok' | 'warn' | 'fail'
  note: string
}

export interface TestResult {
  lines: TestLine[]
  /** Can the model read pictures? null when that could not be found out. */
  pictures: boolean | null
  /** Did the first check pass (so Ask AI will work for videos)? */
  works: boolean
}

export async function runTest(b: Backend, signal?: AbortSignal): Promise<TestResult> {
  const lines: TestLine[] = []
  let works = false
  // 1. does it answer, and in the plan format?
  try {
    const demo = newProject({ duration: 20, width: 1920, height: 1080, hasAudio: true })
    const { raw } = await askPlan(b, VIDEO_SYSTEM, videoUserText(TEST_DIGEST, TEST_REQUEST), undefined, signal)
    lines.push({ label: 'Connected', state: 'ok', note: `${PROVIDER_INFO[b.provider].label.replace('…', '')} answered.` })
    const plan = resolveVideoPlan(raw, demo, { duration: 20, aspect: 16 / 9, brand: { colors: [], fonts: [] } })
    const cut = plan.steps.find((s) => s.action.op === 'cut')
    const [from, to] = cut?.spans?.[0] ?? [0, 0]
    if (cut && Math.abs(from - 2) <= 1 && Math.abs(to - 4) <= 1) {
      works = true
      lines.push({ label: 'Can follow the plan format', state: 'ok', note: 'It answered with a plan the app understands.' })
    } else {
      lines.push({ label: 'Can follow the plan format', state: 'warn', note: 'It answered, but not with the plan that was asked for. Edits may be unreliable; try a stronger model.' })
    }
  } catch (e) {
    const err = e instanceof AiError ? e : describe('bad', b.provider)
    lines.push({ label: err.kind === 'network' || err.kind === 'key' || err.kind === 'timeout' ? 'Connected' : 'Can follow the plan format', state: 'fail', note: err.message })
    return { lines, pictures: null, works: false }
  }
  // 2. can it read pictures?
  let pictures: boolean | null = null
  try {
    const r = await chat(b, 'Answer with one word.', [{ role: 'user', text: 'What colour is the large square in the middle of this picture? Answer with one word.', image: { mime: 'image/png', data: testPicture() } }], signal)
    pictures = /red/i.test(r.text)
    lines.push(
      pictures
        ? { label: 'Can read pictures', state: 'ok', note: 'It can look at your video and your screenshots.' }
        : { label: 'Can read pictures', state: 'warn', note: 'It did not describe the test picture correctly. It can still make simple edits to videos; anything that needs seeing may go wrong.' }
    )
  } catch (e) {
    const err = e instanceof AiError ? e : null
    pictures = err?.kind === 'pictures' ? false : null
    lines.push({ label: 'Can read pictures', state: 'warn', note: err?.kind === 'pictures' ? "This model can't read pictures: simple edits to videos work, but not for screenshots or anything that needs seeing the video." : (err?.message ?? 'Could not find out.') })
  }
  return { lines, pictures, works }
}

/** The model to ask for, or an explanation of why there isn't one yet. */
export function modelFor(provider: AiProvider, tier: AiTier, typed: string): { model: string } | { problem: string } {
  if (provider === 'anthropic') return { model: ANTHROPIC_TIERS[tier].model }
  const m = typed.trim()
  return m ? { model: m } : { problem: 'Type the name of the model to use.' }
}

/** The address to call for an OpenAI-style service. */
export function baseFor(provider: AiProvider, typed: string): { base: string } | { problem: string } {
  if (provider === 'anthropic') return { base: '' }
  if (provider !== 'custom') return { base: PROVIDER_INFO[provider].base }
  if (!typed.trim()) return { problem: 'Type the service address.' }
  const u = safeServiceUrl(typed)
  return u.ok ? { base: u.url } : { problem: u.reason }
}
