import { spawn, type ChildProcess } from 'node:child_process'
import { app } from 'electron'
import { parseClick, parseKey, parseSpot, parseWhat, type RawClick, type RawKey } from './click-times.ts'
import { helperPath } from './helper.ts'

/**
 * Notices where the person clicks while a recording runs (Windows only for now). The helper listens to the mouse buttons. The Z key is its own for two seconds
 * after a click, unless another key is pressed first: click and Z is "zoom in there", and no "z" is typed. Only when the person switched on "Show the shortcuts
 * I press" it listens to the keyboard all the time, and passes on shortcuts like Ctrl+C and nothing that is typed. If it can't, the recording simply has no clicks.
 */
export class ClickWatcher {
  private proc: ChildProcess | null = null
  private seen: RawClick[] = []
  private pressed: RawKey[] = []
  private zooms: RawClick[] = []

  /** `skip`: is this place on one of the app's own controls (the bar with Stop)? `bar`: the number Windows has for that bar. */
  start(skip: (x: number, y: number) => boolean, note: (text: string) => void, { keys, names, zoom, bar }: { keys: boolean; names: boolean; zoom: boolean; bar: string }, zoomed: (count: number) => void): void {
    this.stop()
    this.paused = false
    this.seen = []
    this.pressed = []
    this.zooms = []
    // the tests on other systems bring a stand-in for the mouse
    const pretend = !app.isPackaged ? process.env.SCREEN_SNAP_MOUSE : undefined
    const helper = helperPath()
    if (!pretend && !helper) return
    try {
      const proc = pretend
        ? spawn(process.execPath, [pretend], { stdio: ['pipe', 'pipe', 'ignore'], env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } })
        : spawn(helper!, ['mouse', ...(keys ? ['keys'] : []), ...(names ? ['names'] : []), ...(zoom ? ['zoom', bar] : [])], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] })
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
          const spot = zoom ? parseSpot(line) : null
          if (spot && !this.paused && !skip(spot.x, spot.y)) zoomed(this.zooms.push(spot))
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

  private paused = false

  /** While the recording is paused a Z after a click is just a Z. */
  pause(on: boolean): void {
    if (on === this.paused) return
    this.paused = on
    this.proc?.stdin?.write(on ? '0' : '1')
  }

  /** Where Z was pressed after a click, to zoom in there. */
  spots(): RawClick[] {
    return this.zooms
  }

  /** The shortcuts that were pressed. */
  keys(): RawKey[] {
    return this.pressed
  }
}
