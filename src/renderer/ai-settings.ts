import type { AiStatus, AiTestResult } from '../shared/api.ts'
import { AI_PROVIDERS, AI_TIERS, ANTHROPIC_TIERS, PROVIDER_INFO, safeServiceUrl, type AiProvider, type AiTier } from '../shared/ai-providers.ts'
import type { Settings } from '../shared/types.ts'

/** Settings › AI helper. The key goes one way only: it is handed to the app to lock away and never comes back to this page. */

const api = window.api
const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T
const KEPT_BY = /Mac/i.test(navigator.platform) ? 'macOS' : 'Windows'

const el = {
  on: $<HTMLInputElement>('ai-on'),
  offHint: $('ai-off-hint'),
  more: $('ai-more'),
  providers: $('ai-providers'),
  address: $('ai-address'),
  url: $<HTMLInputElement>('ai-url'),
  urlNote: $('ai-url-note'),
  urlHint: $('ai-url-hint'),
  key: $<HTMLInputElement>('ai-key'),
  keySaved: $('ai-key-saved'),
  keyRemove: $<HTMLButtonElement>('ai-key-remove'),
  test: $<HTMLButtonElement>('ai-test'),
  state: $('ai-state'),
  how: $<HTMLDetailsElement>('ai-how'),
  howSite: $('ai-how-site'),
  howOpen: $<HTMLButtonElement>('ai-how-open'),
  tierField: $('ai-tier-field'),
  tier: $<HTMLSelectElement>('ai-tier'),
  modelField: $('ai-model-field'),
  model: $<HTMLInputElement>('ai-model'),
  modelList: $('ai-model-list'),
  modelGet: $<HTMLButtonElement>('ai-model-get'),
  modelHint: $('ai-model-hint'),
  drawField: $('ai-draw-field'),
  draw: $<HTMLInputElement>('ai-draw'),
  drawHint: $('ai-draw-hint'),
  result: $('ai-result'),
  leaves: $('ai-leaves'),
  keyNote: $('ai-key-note')
}

interface Host {
  get(): Settings
  save(patch: Partial<Settings>): Promise<void>
}

let host: Host
let status: AiStatus | null = null
let testing = false
let keyError = ''
let shownFor = ''
let modelNote = ''

/** Changes are carried out one after another, so a key that was just typed is saved before a Test uses it. */
let work: Promise<void> = Promise.resolve()
const queue = (job: () => Promise<void>): Promise<void> => (work = work.then(job).catch(() => undefined))

const chosenModel = (s: Settings): string => s.aiModels[s.aiProvider] ?? ''

function setValue(input: HTMLInputElement, value: string): void {
  if (document.activeElement !== input) input.value = value
}

function hint(node: HTMLElement, text: string, warn = false): void {
  node.textContent = text
  node.hidden = !text
  node.classList.toggle('warn', warn)
}

function onThisComputer(address: string): boolean {
  const u = safeServiceUrl(address)
  return u.ok && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(u.url).hostname)
}

function leavesText(s: Settings): string {
  const what = 'only when you press Ask, your request and, for a video, a text description of the project (its names, comments and transcript). If the request needs the AI to see the video, up to 40 still pictures of it are sent too; the Ask panel has a tick to stop that. Never the video itself or its sound. For a screenshot, a copy of that screenshot is sent. For a new picture, only its description is sent, and only when you press the button that has it made. Test sends a small made-up example.'
  if (s.aiProvider === 'anthropic') return `${what} The provider bills your account directly.`
  if (s.aiProvider === 'custom' && onThisComputer(s.aiBaseUrl)) return `${what} They go to the program at the address above, on this computer.`
  const who = s.aiProvider === 'custom' ? 'the service at the address above' : PROVIDER_INFO[s.aiProvider].label
  return `${what} They go to ${who} and the model behind it, under that service’s privacy rules.`
}

function clearResult(): void {
  el.result.hidden = true
  el.result.replaceChildren()
}

function showResult(r: AiTestResult | { error: string }): void {
  const title = document.createElement('b')
  title.textContent = 'Test result'
  const lines = 'error' in r ? [{ state: 'fail' as const, label: 'Not tested', note: r.error }] : r.lines
  const mark = { ok: '✓', warn: '⚠', fail: '✕' }
  el.result.replaceChildren(
    title,
    ...lines.map((l) => {
      const row = document.createElement('div')
      row.className = `ai-line ${l.state}`
      const m = document.createElement('span')
      m.className = 'mark'
      m.textContent = mark[l.state]
      const text = document.createElement('span')
      text.textContent = l.state === 'ok' ? l.label : l.note
      row.append(m, text)
      return row
    })
  )
  el.result.hidden = false
}

export function aiSummary(s: Settings): string {
  return s.aiEnabled ? `AI helper on · ${PROVIDER_INFO[s.aiProvider].label.replace('…', '')}` : ''
}

export function renderAi(): void {
  const s = host.get()
  const info = PROVIDER_INFO[s.aiProvider]
  const anthropic = s.aiProvider === 'anthropic'
  const custom = s.aiProvider === 'custom'

  const now = [s.aiEnabled, s.aiProvider, s.aiTier, chosenModel(s), custom ? s.aiBaseUrl : ''].join('|')
  if (now !== shownFor) {
    shownFor = now
    clearResult()
  }

  el.on.checked = s.aiEnabled
  el.offHint.hidden = s.aiEnabled
  el.more.hidden = !s.aiEnabled
  el.providers.querySelectorAll<HTMLButtonElement>('button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.value === s.aiProvider)))

  el.address.hidden = anthropic
  el.url.readOnly = !custom
  el.urlNote.hidden = custom
  setValue(el.url, custom ? s.aiBaseUrl : info.base)
  const address = custom && s.aiBaseUrl ? safeServiceUrl(s.aiBaseUrl) : null
  if (address && !address.ok) hint(el.urlHint, address.reason, true)
  else hint(el.urlHint, custom ? 'Any address that works like OpenAI’s, including a program on this computer such as Ollama (http://localhost:11434/v1) or LM Studio (http://localhost:1234/v1).' : '')

  const saved = !!status?.keySaved
  const canSave = status?.canProtectKey !== false
  el.key.disabled = !canSave
  el.key.placeholder = saved ? '••••••••••••••••' : custom ? 'Only if the service needs one' : 'Paste your key here'
  el.keySaved.hidden = !saved
  el.keyRemove.hidden = !saved
  el.test.disabled = testing
  el.test.textContent = testing ? 'Testing…' : 'Test'
  if (keyError) hint(el.state, keyError, true)
  else if (!canSave) hint(el.state, 'This computer can’t lock a key safely, so none can be saved.', true)
  else if (status?.keyElsewhere) hint(el.state, 'Your saved key belongs to another address, so it is not sent to this one. Paste the key for this address if it needs one.', true)
  else hint(el.state, status?.problem ?? '')

  el.how.hidden = custom
  el.howSite.textContent = info.siteName
  el.howOpen.textContent = `Open ${info.siteName} ↗`

  el.tierField.hidden = !anthropic
  el.tier.value = s.aiTier
  el.modelField.hidden = anthropic
  setValue(el.model, chosenModel(s))
  el.model.placeholder = info.modelShape
  hint(el.modelHint, modelNote || 'Press Get the list to pick from what the service offers, or type a name.')

  // who makes new pictures: found out by itself for OpenAI and OpenRouter, a name is needed for a service of one's own, and Anthropic's AI makes none
  setValue(el.draw, s.aiPictureModels[s.aiProvider] ?? '')
  el.draw.hidden = anthropic
  el.draw.parentElement!.hidden = anthropic
  el.draw.placeholder = custom ? 'Name of a model that makes pictures' : 'Chosen by itself: the newest one'
  hint(el.drawHint, status?.maker
    ? `“Make a picture of…” works${anthropic || (custom && !s.aiPictureModels.custom) ? `, with your key for ${status.maker}` : ''}. ${status.maker[0].toUpperCase()}${status.maker.slice(1)} charges your account for each picture.`
    : (status?.noMaker ?? ''))

  el.leaves.textContent = leavesText(s)
  el.keyNote.textContent = `Your key is kept on this computer, encrypted by ${KEPT_BY}. Recording, editing and transcription still work offline without it.`
}

async function refresh(): Promise<void> {
  status = await api.aiStatus()
  renderAi()
}

async function change(patch: Partial<Settings>): Promise<void> {
  await host.save(patch)
  await refresh()
}

function fillModels(names: string[]): void {
  el.modelList.replaceChildren(
    ...names.map((n) => {
      const o = document.createElement('option')
      o.value = n
      return o
    })
  )
}

async function commitKey(): Promise<void> {
  const typed = el.key.value
  if (!typed.trim()) return
  const r = await api.aiSaveKey(host.get().aiProvider, typed)
  keyError = r.ok ? '' : (r.error ?? 'The key could not be saved.')
  if (r.ok) {
    el.key.value = ''
    clearResult()
  }
  await refresh()
}

async function commitUrl(): Promise<void> {
  const s = host.get()
  const typed = el.url.value.trim()
  if (s.aiProvider !== 'custom' || typed === s.aiBaseUrl) return
  keyError = ''
  modelNote = ''
  fillModels([])
  await change({ aiBaseUrl: typed })
}

async function commitModel(): Promise<void> {
  const s = host.get()
  const typed = el.model.value.trim()
  if (s.aiProvider === 'anthropic' || typed === chosenModel(s)) return
  await change({ aiModels: { ...s.aiModels, [s.aiProvider]: typed } })
}

async function commitDraw(): Promise<void> {
  const s = host.get()
  const typed = el.draw.value.trim()
  if (s.aiProvider === 'anthropic' || typed === (s.aiPictureModels[s.aiProvider] ?? '')) return
  await change({ aiPictureModels: { ...s.aiPictureModels, [s.aiProvider]: typed } })
}

const commitAll = (): Promise<void> =>
  queue(async () => {
    await commitUrl()
    await commitKey()
    await commitModel()
    await commitDraw()
  })

async function pickProvider(provider: AiProvider): Promise<void> {
  if (provider === host.get().aiProvider) return
  el.key.value = ''
  keyError = ''
  modelNote = ''
  fillModels([])
  await change({ aiProvider: provider })
}

async function test(): Promise<void> {
  if (testing) return
  testing = true
  clearResult()
  renderAi()
  try {
    await commitAll()
    const asked = shownFor
    const r = await api.aiTest()
    if (asked === shownFor) showResult(r)
  } finally {
    testing = false
    await refresh()
  }
}

async function getModels(): Promise<void> {
  el.modelGet.disabled = true
  modelNote = 'Asking the service…'
  renderAi()
  try {
    await commitAll()
    const asked = shownFor
    const r = await api.aiModels()
    if (asked !== shownFor) modelNote = ''
    else if ('error' in r) modelNote = r.error
    else {
      fillModels(r.models)
      modelNote = r.models.length ? `${r.models.length} to choose from: click the box, or type part of a name.` : 'The service has no models to offer. Type a name.'
    }
  } finally {
    el.modelGet.disabled = false
    renderAi()
  }
}

export function setupAi(h: Host): void {
  host = h
  el.providers.replaceChildren(
    ...AI_PROVIDERS.map((p) => {
      const b = document.createElement('button')
      b.type = 'button'
      b.dataset.value = p
      b.setAttribute('role', 'radio')
      b.textContent = PROVIDER_INFO[p].label
      b.addEventListener('click', () => void queue(() => pickProvider(p)))
      return b
    })
  )
  el.tier.replaceChildren(
    ...AI_TIERS.map((t) => {
      const o = document.createElement('option')
      o.value = t
      o.textContent = `${ANTHROPIC_TIERS[t].label} — ${ANTHROPIC_TIERS[t].note}`
      return o
    })
  )
  el.on.addEventListener('change', () => void queue(() => change({ aiEnabled: el.on.checked })))
  el.url.addEventListener('change', () => void queue(commitUrl))
  el.key.addEventListener('change', () => void queue(commitKey))
  el.key.addEventListener('paste', () => setTimeout(() => void queue(commitKey)))
  el.key.addEventListener('input', () => {
    if (keyError) {
      keyError = ''
      renderAi()
    }
  })
  el.keyRemove.addEventListener('click', () =>
    void queue(async () => {
      await api.aiClearKey(host.get().aiProvider)
      clearResult()
      await refresh()
    })
  )
  el.model.addEventListener('change', () => void queue(commitModel))
  el.draw.addEventListener('change', () => void queue(commitDraw))
  el.tier.addEventListener('change', () => void queue(() => change({ aiTier: el.tier.value as AiTier })))
  el.test.addEventListener('click', () => void test())
  el.modelGet.addEventListener('click', () => void getModels())
  el.howOpen.addEventListener('click', () => void api.aiOpenKeyPage(host.get().aiProvider))
  void refresh()
}
