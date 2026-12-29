import { mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { writeSafely } from '../files.ts'
import type { AiProvider } from '../../shared/ai-providers.ts'

/** What can lock and unlock a key (Windows and macOS keep their own secret for the signed-in person). */
export interface Cipher {
  /** Can it really protect the key? (On Linux without a keyring it can't, and then no key is saved at all.) */
  available(): boolean
  encrypt(text: string): Buffer
  decrypt(data: Buffer): string
}

/**
 * The name a key is filed under. A Custom key belongs to the address it was saved for, so typing another address can never send it there.
 */
export function keySlot(provider: AiProvider, base: string): string {
  return provider === 'custom' ? `custom|${new URL(base).origin}` : provider
}

const providerOf = (slot: string): string => slot.split('|')[0]

/**
 * The account keys, one per service, kept in a file of their own in the app's data folder, locked with the computer's own secret.
 * The file never holds a key in plain text, and the keys are never handed to a page: pages only learn whether one is saved.
 */
export class KeyStore {
  private readonly file: string
  private readonly cipher: Cipher

  constructor(file: string, cipher: Cipher) {
    this.file = file
    this.cipher = cipher
  }

  private read(): Record<string, string> {
    try {
      const raw = JSON.parse(readFileSync(this.file, 'utf8'))
      return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
    } catch {
      return {}
    }
  }

  private write(all: Record<string, string>): void {
    mkdirSync(dirname(this.file), { recursive: true })
    writeSafely(this.file, JSON.stringify(all), 0o600)
  }

  get canProtect(): boolean {
    return this.cipher.available()
  }

  has(slot: string): boolean {
    return typeof this.read()[slot] === 'string'
  }

  /** Is there a key for this service, whatever address it was saved for? */
  hasAny(p: AiProvider): boolean {
    return Object.keys(this.read()).some((slot) => providerOf(slot) === p)
  }

  /** False (and nothing saved) when the computer can't lock it. */
  set(slot: string, key: string): boolean {
    if (!this.cipher.available()) return false
    const all = this.read()
    for (const old of Object.keys(all)) if (providerOf(old) === providerOf(slot)) delete all[old]
    all[slot] = this.cipher.encrypt(key).toString('base64')
    this.write(all)
    return true
  }

  /** The key, or null when none is saved or it can't be unlocked (a file from another account or computer). */
  get(slot: string): string | null {
    const b = this.read()[slot]
    if (typeof b !== 'string' || !this.cipher.available()) return null
    try {
      return this.cipher.decrypt(Buffer.from(b, 'base64'))
    } catch {
      return null
    }
  }

  /** Forgets one key by the name it is filed under. */
  forget(slot: string): void {
    const all = this.read()
    if (!(slot in all)) return
    delete all[slot]
    this.write(all)
  }

  clear(p: AiProvider): void {
    const all = this.read()
    const slots = Object.keys(all).filter((slot) => providerOf(slot) === p)
    if (!slots.length) return
    for (const slot of slots) delete all[slot]
    this.write(all)
  }
}
