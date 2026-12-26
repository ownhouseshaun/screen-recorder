import { spawn } from 'node:child_process'
import { appendFileSync, closeSync, copyFileSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'

/**
 * The Windows helper (native/win/SnapHelper.cs): a small program without a console, so it can never show a terminal. It finds the
 * monitors for FFmpeg, and sees an update through while this app is closed.
 */
export function helperPath(): string | null {
  if (process.platform !== 'win32') return null
  const p = app.isPackaged ? join(process.resourcesPath, 'bin', 'snap-helper.exe') : join(__dirname, '../../resources/win/snap-helper.exe')
  return existsSync(p) ? p : null
}

const workDir = (): string => join(app.getPath('userData'), 'updating')

/** Is an update replacing the program's files right now? The helper keeps this file open for itself for as long as it does. */
export function updateAtWork(): boolean {
  if (process.platform !== 'win32') return false
  try {
    closeSync(openSync(join(workDir(), 'lock'), 'r+'))
    return false
  } catch (err) {
    return (err as NodeJS.ErrnoException).code !== 'ENOENT'
  }
}

/** Asks the update that is at work to open the app when it is done. */
export function openAfterUpdate(): void {
  try {
    writeFileSync(join(workDir(), 'open-after'), '')
  } catch {
    // the update's own window is on screen; the person can open the app once it has gone
  }
}

/** Writes a line in the update's own log: when something goes another way than it should, it has to say so somewhere. */
export function noteUpdate(text: string): void {
  try {
    const t = new Date()
    const local = new Date(t.getTime() - t.getTimezoneOffset() * 60000).toISOString().replace('T', ' ').replace('Z', '')
    mkdirSync(workDir(), { recursive: true })
    appendFileSync(join(workDir(), 'update.log'), `${local} ${text}\r\n`)
  } catch {
    // nowhere to write
  }
}

/** Hands the downloaded installer to the helper, which works on when this app has closed. False when that isn't possible here. */
export function startUpdate(installer: string, version: string, open: boolean): boolean {
  const from = helperPath()
  if (!from || !existsSync(installer)) return false
  const dir = workDir()
  const args = ['update', '--installer', installer, '--app', app.getPath('exe'), '--pid', String(process.pid), '--version', version, '--work', dir, '--open', open ? '1' : '0']
  // It runs from a copy, because the installer replaces everything in the program's folder. The copy of the last time can still be held by another
  // program (a virus scanner looks at every new one), and so can the new one for a moment: then it gets a folder of its own, and another try.
  const own = `run-${process.pid}-`
  try {
    mkdirSync(dir, { recursive: true })
    for (const old of readdirSync(dir)) if (old.startsWith('run-')) rmSync(join(dir, old), { recursive: true, force: true })
  } catch {
    // still in use: next time
  }
  const why: string[] = []
  for (let round = 0; round < 4; round++) {
    if (round > 1) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 400)
    try {
      const at = round ? join(dir, `${own}${round}`) : dir
      mkdirSync(at, { recursive: true })
      const exe = join(at, 'snap-helper.exe')
      copyFileSync(from, exe)
      // windowsHide would hide the window it is there to show; it is not a console program, so there is no terminal to hide
      const child = spawn(exe, args, { detached: true, stdio: 'ignore', windowsHide: false, cwd: dir })
      child.on('error', () => undefined)
      child.unref()
      if (child.pid !== undefined) {
        if (why.length) noteUpdate(`the helper started at try ${round + 1} (${why.join(', ')})`)
        return true
      }
      why.push('it did not start')
    } catch (err) {
      why.push((err as NodeJS.ErrnoException).code ?? String(err).slice(0, 60))
    }
  }
  noteUpdate(`the helper could not be started (${why.join(', ')}): the installer goes on by itself`)
  return false
}

const reopenFile = (): string => join(workDir(), 'reopen.json')

/** Remembers which recording was open in the editor, so that it is opened again after the restart. */
export function rememberOpen(name: string): void {
  mkdirSync(workDir(), { recursive: true })
  writeFileSync(reopenFile(), JSON.stringify({ name }))
}

/** The recording to open again after a restart, if there is one (it is told only once). */
export function takeReopen(): string | null {
  try {
    const { name } = JSON.parse(readFileSync(reopenFile(), 'utf8')) as { name?: unknown }
    return typeof name === 'string' ? name : null
  } catch {
    return null
  } finally {
    rmSync(reopenFile(), { force: true })
  }
}
