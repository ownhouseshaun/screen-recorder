import cp from 'node:child_process'
import { syncBuiltinESMExports } from 'node:module'

/**
 * On Windows a console program started from an app without a console gets a terminal window of its own unless it is told not to. Every
 * place in this app says so, but one forgotten place (or a library that starts something itself) is enough for a terminal to flash up.
 * So it is made the rule here, for everything this process ever starts; only an explicit `windowsHide: false` is left alone.
 * Imported first by index.ts.
 */
type Any = (...args: unknown[]) => unknown

export function hiddenArgs(args: unknown[]): unknown[] {
  const at = args.findIndex((a, i) => i > 0 && a !== null && typeof a === 'object' && !Array.isArray(a))
  if (at > 0) return args.map((a, i) => (i === at ? { windowsHide: true, ...(a as object) } : a))
  const cb = args.findIndex((a, i) => i > 0 && typeof a === 'function')
  const end = cb > 0 ? cb : args.length
  return [...args.slice(0, end), { windowsHide: true }, ...args.slice(end)]
}

export function hideConsoles(target: Record<string, unknown>): void {
  for (const name of ['spawn', 'spawnSync', 'execFile', 'execFileSync', 'exec', 'execSync']) {
    const real = target[name] as Any
    target[name] = Object.assign((...args: unknown[]) => real(...hiddenArgs(args)), real)
  }
}

if (process.platform === 'win32') {
  hideConsoles(cp as unknown as Record<string, unknown>)
  syncBuiltinESMExports()
}
