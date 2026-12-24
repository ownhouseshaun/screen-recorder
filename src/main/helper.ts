import { spawn } from 'node:child_process'
import { closeSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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

/** Hands the downloaded installer to the helper, which works on when this app has closed. False when that isn't possible here. */
export function startUpdate(installer: string, version: string, open: boolean): boolean {
  const from = helperPath()
  if (!from || !existsSync(installer)) return false
  try {
    const dir = workDir()
    mkdirSync(dir, { recursive: true })
    // it runs from a copy, because the installer replaces everything in the program's folder
    const exe = join(dir, 'snap-helper.exe')
    copyFileSync(from, exe)
    const args = ['update', '--installer', installer, '--app', app.getPath('exe'), '--pid', String(process.pid), '--version', version, '--work', dir, '--open', open ? '1' : '0']
    // windowsHide would hide the window it is there to show; it is not a console program, so there is no terminal to hide
    const child = spawn(exe, args, { detached: true, stdio: 'ignore', windowsHide: false, cwd: dir })
    child.on('error', () => undefined)
    child.unref()
    return child.pid !== undefined
  } catch {
    return false
  }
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
