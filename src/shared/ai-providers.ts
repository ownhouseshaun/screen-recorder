/**
 * The AI services the helper can talk to, and what they cost. The person brings their own account key; nothing here is a secret.
 */

export type AiProvider = 'anthropic' | 'openai' | 'openrouter' | 'custom'
export type AiTier = 'fast' | 'balanced' | 'best'

export const AI_PROVIDERS: AiProvider[] = ['anthropic', 'openai', 'openrouter', 'custom']
export const AI_TIERS: AiTier[] = ['fast', 'balanced', 'best']

export interface ProviderInfo {
  id: AiProvider
  /** What the person sees. */
  label: string
  /** The address calls go to (OpenAI-style services); '' for Anthropic (its own library) and for Custom (typed in). */
  base: string
  /** The page where a key is made, opened in the browser. */
  keyPage: string
  /** Name of the site, for the "Open …" button. */
  siteName: string
  /** Does a missing key stop it working? (A program on this computer, such as Ollama, needs none.) */
  keyRequired: boolean
  /** Model names to suggest when typing one (examples only: the service's own list is the truth). */
  modelExamples: string[]
}

export const PROVIDER_INFO: Record<AiProvider, ProviderInfo> = {
  anthropic: { id: 'anthropic', label: 'Anthropic', base: '', keyPage: 'https://platform.claude.com/settings/keys', siteName: 'the Anthropic Console', keyRequired: true, modelExamples: [] },
  openai: { id: 'openai', label: 'OpenAI', base: 'https://api.openai.com/v1', keyPage: 'https://platform.openai.com/api-keys', siteName: 'OpenAI', keyRequired: true, modelExamples: ['gpt-5', 'gpt-5-mini', 'gpt-4o'] },
  openrouter: { id: 'openrouter', label: 'OpenRouter', base: 'https://openrouter.ai/api/v1', keyPage: 'https://openrouter.ai/keys', siteName: 'OpenRouter', keyRequired: true, modelExamples: ['anthropic/claude-sonnet-4.5', 'openai/gpt-5', 'google/gemini-2.5-pro'] },
  custom: { id: 'custom', label: 'Custom…', base: '', keyPage: '', siteName: '', keyRequired: false, modelExamples: ['llama3.1', 'qwen2.5vl'] }
}

/** The pages the app may open in the browser for "get a key" (nothing else is ever opened from the AI settings). */
export const KEY_PAGES: ReadonlySet<string> = new Set(AI_PROVIDERS.map((p) => PROVIDER_INFO[p].keyPage).filter(Boolean))

export interface TierInfo {
  label: string
  note: string
  /** Anthropic model for this tier. */
  model: string
  /** US dollars per million tokens (input, output). */
  price: [number, number]
}

/** Anthropic's models by tier, with their list prices (from Anthropic's published model list, December 2026). */
export const ANTHROPIC_TIERS: Record<AiTier, TierInfo> = {
  fast: { label: 'Fast', note: 'cheapest, simple edits', model: 'claude-haiku-5-5', price: [0.1, 0.5] },
  balanced: { label: 'Balanced', note: 'good for most edits', model: 'claude-sonnet-5-6', price: [2, 10] },
  best: { label: 'Best', note: 'hardest requests, costs more', model: 'claude-opus-5-6', price: [4, 20] }
}

/** Text is about 4 characters a token. */
export const estimateTokens = (chars: number): number => Math.ceil(chars / 4)

/** Pictures cost about (width × height) ÷ 750 tokens on Anthropic's models. */
export const pictureTokens = (width: number, height: number): number => Math.ceil((width * height) / 750)

/** Cost of one request in US cents, or null when the price isn't known (anything but Anthropic's own models). */
export function costCents(provider: AiProvider, tier: AiTier, inputTokens: number, outputTokens: number): number | null {
  if (provider !== 'anthropic') return null
  const [pin, pout] = ANTHROPIC_TIERS[tier].price
  return ((inputTokens * pin + outputTokens * pout) / 1e6) * 100
}

/** "about 1¢", "about 12¢", "under 1¢": never more exact than the estimate is. */
export function centsText(cents: number | null): string {
  if (cents === null) return 'price set by your service'
  if (cents < 0.5) return 'under 1¢'
  if (cents < 100) return `about ${Math.round(cents)}¢`
  return `about $${(cents / 100).toFixed(2)}`
}

/** A web address that may be used as a service address: https anywhere, or http only on this computer or the home network. */
export function safeServiceUrl(raw: string): { ok: true; url: string } | { ok: false; reason: string } {
  let u: URL
  try {
    u = new URL(raw.trim())
  } catch {
    return { ok: false, reason: 'That is not a web address (it should start with https://).' }
  }
  const tidy = (): string => u.toString().replace(/\/+$/, '')
  if (u.protocol === 'https:') return { ok: true, url: tidy() }
  if (u.protocol !== 'http:') return { ok: false, reason: 'The address must start with https:// (or http:// for a program on this computer).' }
  const h = u.hostname.toLowerCase()
  // Only a real IPv4 address counts as a home-network one: "10.example.com" is a name on the internet.
  const homeIp = /^\d+\.\d+\.\d+\.\d+$/.test(h) && (/^10\./.test(h) || /^192\.168\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h))
  const local = h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h.endsWith('.local') || homeIp
  if (!local) return { ok: false, reason: 'A plain http:// address is only allowed for a program on this computer or home network. Use https:// for anything on the internet.' }
  return { ok: true, url: tidy() }
}

/** A key as pasted: stray spaces and line breaks removed; null when it can't be a key. */
export function cleanKey(raw: string): string | null {
  const k = raw.replace(/\s+/g, '')
  return k.length >= 8 && k.length <= 400 && /^[\x21-\x7e]+$/.test(k) ? k : null
}
