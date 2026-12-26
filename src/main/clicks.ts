import { spawn, type ChildProcess } from 'node:child_process'
import { app } from 'electron'
import { parseClick, parseKey, parseWhat, type RawClick, type RawKey } from './click-times.ts'
import { helperPath } from './helper.ts'

/**
 * Notices where the person clicks while a recording runs (Windows only for now). The helper listens to the mouse buttons and nothing else,
 * unless the person switched on "Show the shortcuts I press": then also to the keyboard, of which it passes on shortcuts like Ctrl+C and
 * nothing that is typed. If it can't, the recording simply has no clicks.
 */
export class ClickWatcher {
  private proc: ChildProcess | null = null
  private seen: RawClick[] = []
  private pressed: RawKey[] = []

  /** `skip`: is this place on one of the app's own controls (the bar with Stop)? */
  start(skip: (x: number, y: number) => boolean, note: (text: string) => void, { keys, names }: { keys: boolean; names: boolean }): void {
    this.stop()
    this.seen = []
    this.pressed = []
    // the tests on other systems bring a stand-in for the mouse
    const pretend = !app.isPackaged ? process.env.SCREEN_SNAP_MOUSE : undefined
    const helper = helperPath()
    if (!pretend && !helper) return
    try {
      const proc = pretend
        ? spawn(process.execPath, [pretend], { stdio: ['pipe', 'pipe', 'ignore'], env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } })
        : spawn(helper!, ['mouse', ...(keys ? ['keys'] : []), ...(names ? ['names'] : [])], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] })
      this.proc = proc
      let rest = ''
      let skipped = false
      proc.on('error', (e) => note(`clicks: ${e.message}`))
      proc.on('exit', (code) => {
        if (this.proc === proc) note(`clicks: the helper stopped by itself (${code})`)
      })
      proc.stdin!.on('error', () => undefined)
      proc.stdout!.setEncoding('utf8').on('data', (chunk: string) => {
        const lines = (rest + chunk).split('\n')
        rest = lines.pop() ?? ''
        for (const line of lines) {
          const key = keys ? parseKey(line) : null
          if (key) this.pressed.push(key)
          const about = names ? parseWhat(line) : null
          const its = about && [...this.seen.slice(-40)].reverse().find((s) => !s.up && s.at === about.at)
          if (its) its.what = about.what
          const k = parseClick(line)
          if (!k) continue
          if (!k.up) skipped = skip(k.x, k.y)
          if (!skipped) this.seen.push(k)
        }
      })
    } catch (e) {
      note(`clicks: ${(e as Error).message}`)
    }
  }

  /** Stops listening and says what was seen. */
  stop(): RawClick[] {
    const proc = this.proc
    this.proc = null
    if (proc) {
      proc.stdin?.end() // the helper goes when this closes…
      proc.kill() // …and is told to as well
    }
    return this.seen
  }

  /** The shortcuts that were pressed. */
  keys(): RawKey[] {
    return this.pressed
  }
}
