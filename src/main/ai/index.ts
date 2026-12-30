import { reportMail, SUPPORT_EMAIL } from '../../shared/support.ts'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, net, safeStorage, shell, type IpcMain } from 'electron'
import { GUIDE_SYSTEM, guideUserText, SHOT_SYSTEM, shotUserText, videoSystem, videoUserText } from '../../shared/ai-prompt.ts'
import { MAX_SENT_BYTES } from '../../shared/ai.ts'
import { cleanKey, centsText, costCents, KEY_PAGES, PROVIDER_INFO, AI_PROVIDERS, type AiProvider } from '../../shared/ai-providers.ts'
import type { AiAnswer, AiGuideAsk, AiMade, AiModels, AiPictureAsk, AiShotAsk, AiStatus, AiTestResult, AiVideoAsk } from '../../shared/api.ts'
import type { Settings } from '../../shared/types.ts'
import { KeyStore, keySlot, type Cipher } from './keystore.ts'
import { makePicture } from './pictures.ts'
import { AiError, askPlan, baseFor, listModels, modelFor, runTest, type Backend, type Picture, type Turn } from './service.ts'

/**
 * The AI helper's side of the app: keeps the account keys, answers the windows' questions and talks to the chosen service.
 * Pages never see a key. Nothing is sent anywhere unless the helper is turned on and the person presses Ask, Test or Get the list.
 */

const MAX_DIGEST = 200_000
const MAX_STILLS = 40
/** All pictures of one question together (services take about 30 MB, and pictures grow by a third on the way). */
const MAX_STILL_BYTES = 20_000_000

/** Only when running from source for the automated tests: a stand-in lock, so tests can run where no real one exists (a bare Linux desktop). */
const testLock = (): boolean => !app.isPackaged && process.env.SCREEN_SNAP_AI_TESTLOCK === '1'

export const cipher: Cipher = {
  available: () => {
    if (testLock()) return true
    if (!safeStorage.isEncryptionAvailable()) return false
    // On Linux without a keyring Electron falls back to a fixed password, which protects nothing: refuse.
    return !(process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')
  },
  encrypt: (t) => (testLock() ? Buffer.from(t, 'utf8').reverse() : safeStorage.encryptString(t)),
  decrypt: (b) => (testLock() ? Buffer.from(b).reverse().toString('utf8') : safeStorage.decryptString(b))
}

/**
 * A question to the service that was chosen, and to nobody else: when that sends the app on to another address, it stops there. (Electron would take the
 * account key along to that other address, and the question with its pictures too.)
 */
const straight = (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
  try {
    return await net.fetch(input as string, { ...init, redirect: 'error', credentials: 'omit' } as never)
  } catch (e) {
    throw /redirect/i.test(String((e as Error)?.message)) ? new Error('it sends the app on to another address, and your key does not go there') : e
  }
}) as typeof fetch

let keys: KeyStore | null = null
const store = (): KeyStore => (keys ??= new KeyStore(join(app.getPath('userData'), 'ai-keys.json'), cipher))

// What each model has been found to do (from the Test button), kept between runs.
const capsFile = (): string => join(app.getPath('userData'), 'ai-caps.json')
const capsKey = (s: Settings, base: string, model: string): string => `${s.aiProvider}|${base}|${model}`
function readCaps(): Record<string, boolean> {
  try {
    return JSON.parse(readFileSync(capsFile(), 'utf8'))
  } catch {
    return {}
  }
}
function writeCap(k: string, v: boolean | null): void {
  const all = readCaps()
  if (v === null) delete all[k]
  else all[k] = v
  try {
    writeFileSync(capsFile(), JSON.stringify(all))
  } catch {
    /* not important */
  }
}

const typedModel = (s: Settings): string => s.aiModels[s.aiProvider] ?? ''

/** The service and the key for it, or what is missing (the model may not be chosen yet). */
function connection(s: Settings): { b: Backend } | { problem: string } {
  const info = PROVIDER_INFO[s.aiProvider]
  const base = baseFor(s.aiProvider, s.aiBaseUrl)
  if ('problem' in base) return { problem: base.problem }
  const slot = keySlot(s.aiProvider, base.base)
  const key = store().get(slot)
  if (info.keyRequired && !key) return { problem: store().has(slot) ? 'The saved key can no longer be read on this computer. Paste it again.' : 'Paste your account key.' }
  return {
    b: {
      provider: s.aiProvider, tier: s.aiTier, model: '', base: base.base, key,
      fetch: straight,
      anthropicBase: (!app.isPackaged && process.env.SCREEN_SNAP_AI_ANTHROPIC_URL) || undefined
    }
  }
}

/** Everything needed to ask, or what is missing. */
function backend(s: Settings): { b: Backend } | { problem: string } {
  const r = connection(s)
  if ('problem' in r) return r
  const model = modelFor(s.aiProvider, s.aiTier, typedModel(s))
  return 'problem' in model ? model : { b: { ...r.b, model: model.model } }
}

const OFF = 'The AI helper is turned off in Settings.'

/**
 * The service that makes new pictures: the one that was chosen, when it can. Anthropic's AI makes none, and a service of one's own only with the name of a model for it: then a
 * key that was saved for OpenAI or OpenRouter is used.
 */
function pictureMaker(s: Settings): { b: Backend } | { problem: string } {
  const typed = (p: AiProvider): string => (s.aiPictureModels[p] ?? '').trim()
  const own = s.aiProvider
  if (own === 'custom' && typed(own)) {
    const r = connection(s)
    return 'problem' in r ? r : { b: { ...r.b, model: typed(own) } }
  }
  for (const p of own === 'openrouter' ? (['openrouter', 'openai'] as const) : (['openai', 'openrouter'] as const)) {
    const key = store().get(p)
    if (key) return { b: { provider: p, tier: s.aiTier, model: typed(p), base: PROVIDER_INFO[p].base, key, fetch: straight } }
  }
  if (own === 'openai' || own === 'openrouter') return { problem: 'Paste your account key first.' }
  return {
    problem: own === 'anthropic'
      ? 'Anthropic’s AI can’t make pictures. OpenAI’s can: save a key for OpenAI as well (Settings → AI helper: choose OpenAI, paste the key, and choose Anthropic again).'
      : 'This service is not set up to make pictures. Type the name of a model that makes them in Settings, or save a key for OpenAI as well.'
  }
}

let making: AbortController | null = null

/** Has a picture made, for the person who pressed the button. */
export async function makeNewPicture(s: Settings, req: AiPictureAsk): Promise<{ ok: true; made: AiMade } | { ok: false; error: string; kind: string }> {
  if (!s.aiEnabled) return { ok: false, kind: 'setup', error: OFF }
  const prompt = typeof req?.prompt === 'string' ? req.prompt.trim().slice(0, 4000) : ''
  if (!prompt || !Number.isFinite(req.aspect)) return { ok: false, kind: 'bad', error: 'That picture could not be asked for.' }
  const r = pictureMaker(s)
  if ('problem' in r) return { ok: false, kind: 'setup', error: r.problem }
  making?.abort()
  const mine = (making = new AbortController())
  try {
    const { cents, data, ext, mime, width, height } = await makePicture(r.b, prompt, req.aspect, mine.signal)
    return { ok: true, made: { data, ext, mime, width, height, cost: cents === null ? '' : centsText(cents) } }
  } catch (e) {
    return { ok: false, kind: e instanceof AiError ? e.kind : 'bad', error: e instanceof AiError ? e.message : 'Something went wrong while the picture was made.' }
  } finally {
    if (making === mine) making = null
  }
}

/** Who makes pictures, or why nobody does. */
function whoMakes(s: Settings): Pick<AiStatus, 'maker' | 'noMaker'> {
  const r = pictureMaker(s)
  return 'problem' in r ? { maker: '', noMaker: r.problem } : { maker: r.b.provider === 'custom' ? 'your service' : PROVIDER_INFO[r.b.provider].label, noMaker: '' }
}

function status(s: Settings): AiStatus {
  const info = PROVIDER_INFO[s.aiProvider]
  const r = backend(s)
  const b = 'b' in r ? r.b : null
  const model = modelFor(s.aiProvider, s.aiTier, typedModel(s))
  const base = baseFor(s.aiProvider, s.aiBaseUrl)
  const keySaved = 'base' in base && store().has(keySlot(s.aiProvider, base.base))
  const saw = s.aiProvider === 'anthropic' ? true : 'model' in model && 'base' in base ? readCaps()[capsKey(s, base.base, model.model)] : undefined
  return {
    enabled: s.aiEnabled,
    report: !!SUPPORT_EMAIL,
    provider: s.aiProvider,
    tier: s.aiTier,
    model: 'model' in model ? model.model : '',
    label: s.aiProvider === 'anthropic' ? `Anthropic · ${s.aiTier[0].toUpperCase()}${s.aiTier.slice(1)}` : info.label.replace('…', ''),
    keySaved,
    keyElsewhere: !keySaved && store().hasAny(s.aiProvider),
    keyRequired: info.keyRequired,
    canProtectKey: store().canProtect,
    ready: s.aiEnabled && !!b,
    problem: s.aiEnabled && !b ? (r as { problem: string }).problem : '',
    pictures: saw === true ? 'yes' : saw === false ? 'no' : 'unknown',
    ...(s.aiEnabled ? whoMakes(s) : { maker: '', noMaker: '' })
  }
}

let running: AbortController | null = null

/** Stops whatever is being asked (the helper was turned off). */
export const stopAi = (): void => {
  running?.abort()
  making?.abort()
}

async function ask(s: Settings, system: string, user: string, image?: Picture | Turn['stills']): Promise<AiAnswer> {
  if (!s.aiEnabled) return { ok: false, kind: 'setup', error: OFF }
  const r = backend(s)
  if ('problem' in r) return { ok: false, kind: 'setup', error: r.problem }
  running?.abort()
  const mine = (running = new AbortController())
  try {
    const { raw, reply } = await askPlan(r.b, system, user, image, mine.signal)
    const cents = costCents(r.b.provider, r.b.tier, reply.inputTokens, reply.outputTokens)
    return { ok: true, raw, cost: centsText(cents), cents }
  } catch (e) {
    return { ok: false, kind: e instanceof AiError ? e.kind : 'bad', error: e instanceof AiError ? e.message : 'Something went wrong talking to the AI service.' }
  } finally {
    if (running === mine) running = null
  }
}

export function registerAiIpc(ipc: IpcMain, getSettings: () => Settings, changed: () => void): void {
  ipc.handle('ai:status', () => status(getSettings()))

  ipc.handle('ai:save-key', (_e, provider: AiProvider, raw: string): { ok: boolean; error?: string } => {
    if (!AI_PROVIDERS.includes(provider) || typeof raw !== 'string') return { ok: false, error: 'Unknown service.' }
    const key = cleanKey(raw)
    if (!key) return { ok: false, error: 'That does not look like a key. Paste it whole, with nothing else.' }
    const base = baseFor(provider, getSettings().aiBaseUrl)
    if ('problem' in base) return { ok: false, error: base.problem }
    if (!store().set(keySlot(provider, base.base), key)) return { ok: false, error: "This computer can't lock the key safely, so it is not saved." }
    changed()
    return { ok: true }
  })

  ipc.handle('ai:clear-key', (_e, provider: AiProvider) => {
    if (!AI_PROVIDERS.includes(provider)) return
    store().clear(provider)
    changed()
  })

  ipc.handle('ai:key-page', async (_e, provider: AiProvider) => {
    const page = AI_PROVIDERS.includes(provider) ? PROVIDER_INFO[provider].keyPage : ''
    if (page && KEY_PAGES.has(page)) await shell.openExternal(page)
  })

  ipc.handle('ai:report', async () => {
    const mail = reportMail(app.getVersion())
    if (mail) await shell.openExternal(mail)
  })

  ipc.handle('ai:models', async (): Promise<AiModels> => {
    const s = getSettings()
    if (!s.aiEnabled) return { error: OFF }
    const r = connection(s)
    if ('problem' in r) return { error: r.problem }
    try {
      return { models: await listModels(r.b) }
    } catch (e) {
      return { error: e instanceof AiError ? e.message : 'Could not get the list of models. You can still type a name.' }
    }
  })

  ipc.handle('ai:test', async (): Promise<AiTestResult | { error: string }> => {
    const s = getSettings()
    if (!s.aiEnabled) return { error: OFF }
    const r = backend(s)
    if ('problem' in r) return { error: r.problem }
    running?.abort()
    const mine = (running = new AbortController())
    try {
      const result = await runTest(r.b, mine.signal)
      const base = baseFor(s.aiProvider, s.aiBaseUrl)
      if ('base' in base) writeCap(capsKey(s, base.base, r.b.model), result.pictures)
      changed()
      return result
    } finally {
      if (running === mine) running = null
    }
  })

  ipc.handle('ai:ask-video', (_e, req: AiVideoAsk): Promise<AiAnswer> | AiAnswer => {
    if (!req || typeof req.digest !== 'string' || typeof req.request !== 'string' || req.digest.length > MAX_DIGEST) return { ok: false, kind: 'bad', error: 'That request was not valid.' }
    const s = getSettings()
    if (!req.pictures?.length) return ask(s, videoSystem(req.mayLook ? 'ask' : 'words'), videoUserText(req.digest, req.request))
    const fine = Array.isArray(req.pictures) && req.pictures.length <= MAX_STILLS && req.pictures.every((x) => x?.jpeg instanceof Uint8Array && typeof x.caption === 'string' && x.caption.length < 400)
    if (!fine || req.pictures.reduce((n, x) => n + x.jpeg.length, 0) > MAX_STILL_BYTES) return { ok: false, kind: 'bad', error: 'The pictures of this video could not be sent (they are too big or not valid).' }
    if (status(s).pictures === 'no') return { ok: false, kind: 'pictures', error: "The chosen model can't read pictures, so it can't look at your video. Pick another model in Settings and press Test." }
    return ask(s, videoSystem('seen'), videoUserText(req.digest, req.request), req.pictures.map((x) => ({ caption: x.caption, picture: { mime: 'image/jpeg', data: x.jpeg } })))
  })

  ipc.handle('ai:ask-guide', (_e, req: AiGuideAsk): Promise<AiAnswer> | AiAnswer => {
    const fine =
      !!req && typeof req.title === 'string' && Array.isArray(req.steps) && req.steps.length > 0 && req.steps.length <= 200 && req.steps.every((x) => Number.isInteger(x?.n) && typeof x.text === 'string') &&
      Array.isArray(req.pictures) && req.pictures.length <= MAX_STILLS && req.pictures.every((x) => x?.jpeg instanceof Uint8Array && typeof x.caption === 'string' && x.caption.length < 400) &&
      req.pictures.reduce((n, x) => n + x.jpeg.length, 0) <= MAX_STILL_BYTES
    if (!fine) return { ok: false, kind: 'bad', error: 'This guide could not be sent (its pictures are too big or not valid).' }
    const s = getSettings()
    // a model that can't see gets the words only
    const pictures = status(s).pictures === 'no' ? [] : req.pictures
    return ask(s, GUIDE_SYSTEM, guideUserText(req.title, req.steps), pictures.length ? pictures.map((x) => ({ caption: x.caption, picture: { mime: 'image/jpeg', data: x.jpeg } })) : undefined)
  })

  ipc.handle('ai:ask-shot', (_e, req: AiShotAsk): Promise<AiAnswer> | AiAnswer => {
    if (!req || !(req.png instanceof Uint8Array) || req.png.length > MAX_SENT_BYTES || !(req.width > 0) || !(req.height > 0) || typeof req.request !== 'string') {
      return { ok: false, kind: 'bad', error: 'That picture could not be sent (it is too big or not valid).' }
    }
    const s = getSettings()
    if (status(s).pictures === 'no') return { ok: false, kind: 'pictures', error: "The chosen model can't read pictures, so Ask AI can't be used on screenshots. Pick another model in Settings and press Test." }
    const existing = Array.isArray(req.existing) ? req.existing.filter((x) => typeof x === 'string').slice(0, 30).map((x) => x.slice(0, 120)) : []
    return ask(s, SHOT_SYSTEM, shotUserText({ width: Math.round(req.width), height: Math.round(req.height) }, req.request, existing), { mime: 'image/png', data: req.png })
  })

  // (for a screenshot; the video editor keeps its pictures with the recording and asks through its own door)
  ipc.handle('ai:make-picture', (_e, req: AiPictureAsk) => makeNewPicture(getSettings(), req))

  ipc.handle('ai:cancel', () => stopAi())
}
