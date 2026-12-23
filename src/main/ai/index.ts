import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, net, safeStorage, shell, type IpcMain } from 'electron'
import { SHOT_SYSTEM, VIDEO_SYSTEM, shotUserText, videoUserText } from '../../shared/ai-prompt.ts'
import { cleanKey, centsText, costCents, KEY_PAGES, PROVIDER_INFO, AI_PROVIDERS, type AiProvider } from '../../shared/ai-providers.ts'
import type { AiAnswer, AiShotAsk, AiStatus, AiTestResult, AiVideoAsk } from '../../shared/api.ts'
import type { Settings } from '../../shared/types.ts'
import { KeyStore, type Cipher } from './keystore.ts'
import { AiError, askPlan, baseFor, modelFor, runTest, type Backend } from './service.ts'

/**
 * The AI helper's side of the app: keeps the account keys, answers the windows' questions and talks to the chosen service.
 * Pages never see a key. Nothing is sent anywhere unless the helper is turned on and the person presses Ask (or Test).
 */

const MAX_DIGEST = 200_000
const MAX_PICTURE = 4_500_000

/** Only when running from source for the automated tests: a stand-in lock, so tests can run where no real one exists (a bare Linux desktop). */
const testLock = (): boolean => !app.isPackaged && process.env.SCREEN_SNAP_AI_TESTLOCK === '1'

const cipher: Cipher = {
  available: () => {
    if (testLock()) return true
    if (!safeStorage.isEncryptionAvailable()) return false
    // On Linux without a keyring Electron falls back to a fixed password, which protects nothing: refuse.
    return !(process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')
  },
  encrypt: (t) => (testLock() ? Buffer.from(t, 'utf8').reverse() : safeStorage.encryptString(t)),
  decrypt: (b) => (testLock() ? Buffer.from(b).reverse().toString('utf8') : safeStorage.decryptString(b))
}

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

/** Everything needed to ask, or what is missing. */
function backend(s: Settings): { b: Backend } | { problem: string } {
  const info = PROVIDER_INFO[s.aiProvider]
  const model = modelFor(s.aiProvider, s.aiTier, s.aiModel)
  if ('problem' in model) return { problem: model.problem }
  const base = baseFor(s.aiProvider, s.aiBaseUrl)
  if ('problem' in base) return { problem: base.problem }
  const key = store().get(s.aiProvider)
  if (info.keyRequired && !key) return { problem: store().has(s.aiProvider) ? 'The saved key can no longer be read on this computer. Paste it again.' : 'Paste your account key.' }
  return {
    b: {
      provider: s.aiProvider, tier: s.aiTier, model: model.model, base: base.base, key,
      fetch: ((input: string | URL | Request, init?: RequestInit) => net.fetch(input as string, init as never)) as typeof fetch,
      anthropicBase: !app.isPackaged ? process.env.SCREEN_SNAP_AI_ANTHROPIC_URL : undefined
    }
  }
}

function status(s: Settings): AiStatus {
  const info = PROVIDER_INFO[s.aiProvider]
  const r = backend(s)
  const b = 'b' in r ? r.b : null
  const model = modelFor(s.aiProvider, s.aiTier, s.aiModel)
  const base = baseFor(s.aiProvider, s.aiBaseUrl)
  const saw = s.aiProvider === 'anthropic' ? true : 'model' in model && 'base' in base ? readCaps()[capsKey(s, base.base, model.model)] : undefined
  return {
    enabled: s.aiEnabled,
    provider: s.aiProvider,
    tier: s.aiTier,
    model: 'model' in model ? model.model : '',
    label: s.aiProvider === 'anthropic' ? `Anthropic · ${s.aiTier[0].toUpperCase()}${s.aiTier.slice(1)}` : info.label.replace('…', ''),
    keySaved: store().has(s.aiProvider),
    keyRequired: info.keyRequired,
    canProtectKey: store().canProtect,
    ready: s.aiEnabled && !!b,
    problem: s.aiEnabled && !b ? (r as { problem: string }).problem : '',
    pictures: saw === true ? 'yes' : saw === false ? 'no' : 'unknown'
  }
}

let running: AbortController | null = null

async function ask(s: Settings, system: string, user: string, image?: { mime: 'image/png'; data: Uint8Array }): Promise<AiAnswer> {
  if (!s.aiEnabled) return { ok: false, kind: 'setup', error: 'The AI helper is turned off in Settings.' }
  const r = backend(s)
  if ('problem' in r) return { ok: false, kind: 'setup', error: r.problem }
  running?.abort()
  const mine = (running = new AbortController())
  try {
    const { raw, reply } = await askPlan(r.b, system, user, image, mine.signal)
    return { ok: true, raw, cost: centsText(costCents(r.b.provider, r.b.tier, reply.inputTokens, reply.outputTokens)) }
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
    if (!store().set(provider, key)) return { ok: false, error: "This computer can't lock the key safely, so it is not saved." }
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

  ipc.handle('ai:test', async (): Promise<AiTestResult | { error: string }> => {
    const s = getSettings()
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
    return ask(getSettings(), VIDEO_SYSTEM, videoUserText(req.digest, req.request))
  })

  ipc.handle('ai:ask-shot', (_e, req: AiShotAsk): Promise<AiAnswer> | AiAnswer => {
    if (!req || !(req.png instanceof Uint8Array) || req.png.length > MAX_PICTURE || !(req.width > 0) || !(req.height > 0) || typeof req.request !== 'string') {
      return { ok: false, kind: 'bad', error: 'That picture could not be sent (it is too big or not valid).' }
    }
    const s = getSettings()
    if (status(s).pictures === 'no') return { ok: false, kind: 'pictures', error: "The chosen model can't read pictures, so Ask AI can't be used on screenshots. Pick another model in Settings and press Test." }
    const existing = Array.isArray(req.existing) ? req.existing.filter((x) => typeof x === 'string').slice(0, 30).map((x) => x.slice(0, 120)) : []
    return ask(s, SHOT_SYSTEM, shotUserText({ width: Math.round(req.width), height: Math.round(req.height) }, req.request, existing), { mime: 'image/png', data: req.png })
  })

  ipc.handle('ai:cancel', () => running?.abort())
}
