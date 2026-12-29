import { appendFileSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { app } from 'electron'

/**
 * Something unexpected went wrong inside the app: it is written down in the folder with the logs (on this computer only, nothing is sent), and the app goes on.
 * Without this Electron shows a box full of technical words and stops everything until somebody clicks it away: also a recording that is going on.
 */
export function keepLog(where: string, err: unknown): void {
  const text = err instanceof Error ? (err.stack ?? err.message) : String(err)
  if (!app.isPackaged) console.error(`[${where}]`, text)
  try {
    const dir = app.getPath('logs')
    mkdirSync(dir, { recursive: true })
    const file = join(dir, 'trouble.log')
    try {
      if (statSync(file).size > 300_000) rmSync(file, { force: true })
    } catch {
      // there is none yet
    }
    appendFileSync(file, `${new Date().toISOString()} ${app.getVersion()} [${where}] ${text}\n`)
  } catch {
    // no room for it either
  }
}

export function goOnWhenSomethingFails(): void {
  // (Started from another program that has ended since, there is nobody to write to. That is no trouble, and must not make more of itself.)
  for (const out of [process.stdout, process.stderr]) out?.on?.('error', () => undefined)
  process.on('uncaughtException', (err) => {
    if ((err as NodeJS.ErrnoException)?.code !== 'EPIPE') keepLog('unexpected', err)
  })
  process.on('unhandledRejection', (err) => keepLog('unexpected (promise)', err))
}

/** Does one step of starting up; when it fails, the others are still done: the window has to come, whatever happens. */
export function step(name: string, run: () => void): void {
  try {
    run()
  } catch (err) {
    keepLog(`start: ${name}`, err)
  }
}

/** Half-made things of a time when the app was cut off: pictures from a video, a small copy to watch, somebody's voice. They are of no use to anybody any more. */
export function clearLeftovers(): void {
  const data = app.getPath('userData')
  const away = (dir: string, mine: RegExp): void => {
    for (const n of readdirSync(dir)) {
      if (!mine.test(n)) continue
      try {
        rmSync(join(dir, n), { recursive: true, force: true })
      } catch {
        // in use: next time
      }
    }
  }
  away(data, /^(export-\w{6}|preview|cutout|\.updaterId)$/)
  away(tmpdir(), /^snap-clean-\w{6}$/)
}
