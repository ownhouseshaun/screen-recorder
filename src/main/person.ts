import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { availableParallelism, constants, setPriority } from 'node:os'
import { join } from 'node:path'
import { app, type IpcMain, type WebContents } from 'electron'
import { LOOK, lookOf, tooSlow } from '../shared/cutout.ts'

/**
 * Finds the person in the pictures of a camera. That is done by a program of its own next to the app (tools/person, with Robust Video Matting, under the GPL): it is given
 * pictures and answers with outlines, and nothing of it is part of the app itself.
 */
export function personPath(): string {
  const name = process.platform === 'win32' ? 'person.exe' : 'person'
  return app.isPackaged ? join(process.resourcesPath, 'person', name) : join(app.getAppPath(), 'vendor', 'person', name)
}

/**
 * How many processors it gets. For a finished video as good as all of them: it goes last (see `rank`), so whatever else is done on the computer doesn't notice, and with half of
 * them a long video took half as long again. Seen live no more than two, because then a recording may be running.
 */
const threads = (live: boolean, all = availableParallelism()): number => (live ? Math.max(1, Math.min(2, Math.floor(all / 4))) : Math.max(1, Math.min(8, all <= 4 ? all : Math.round(all * 0.75))))

const RANKS = { usual: constants.priority.PRIORITY_NORMAL, behind: constants.priority.PRIORITY_BELOW_NORMAL, last: constants.priority.PRIORITY_LOW }

/** What goes first on this computer: a recording ("usual"), then what is seen live ("behind"), and what nobody waits for ("last") gets what is left. */
export function rank(p: ChildProcess, as: keyof typeof RANKS): void {
  try {
    if (p.pid) setPriority(p.pid, RANKS[as])
  } catch {
    // (not allowed here, or it has ended already)
  }
}

export function startPerson(size: { w: number; h: number }, how: { live: boolean; look?: number; threads?: number }): ChildProcess {
  const p = spawn(personPath(), [size.w, size.h, lookOf(size, how.look ?? LOOK.good), how.threads ?? threads(how.live), ...(how.live ? ['live'] : [])].map(String), { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] })
  // (it can end at any moment; whoever started it hears that from "close")
  p.stdin!.on('error', () => undefined)
  p.on('error', () => undefined)
  return p
}

/** No answer after this long (ms): it hangs. (The first one is slower, the program has to be read from the disk.) */
const PATIENCE = 20_000
/** Nobody asked for this long (ms): it ends, and is started again when it is needed. */
const IDLE = 20_000

interface Size {
  w: number
  h: number
}

/** One picture of a camera that is seen live. It is asked for one outline at a time. */
class Live {
  private p: ChildProcess | null = null
  private size: Size = { w: 0, h: 0 }
  private look: number
  private got: Buffer[] = []
  private n = 0
  private answer: ((mask: Uint8Array | null) => void) | null = null
  private took: number[] = []
  private idle: NodeJS.Timeout | undefined
  private over = false

  /** `careful`: a recording is running, and that comes first. */
  constructor(private readonly careful: boolean) {
    this.look = careful ? LOOK.quick : LOOK.good
  }

  private start(size: Size): ChildProcess {
    this.halt()
    this.size = size
    this.took = []
    const p = (this.p = startPerson(size, { live: true, look: this.look, ...(this.careful ? { threads: 1 } : {}) }))
    rank(p, 'behind')
    const gone = (): void => {
      if (this.p !== p) return
      this.p = null
      this.settle(null)
    }
    p.once('error', gone)
    p.once('close', gone)
    p.stdout!.on('data', (b: Buffer) => {
      if (this.p !== p) return
      this.got.push(b)
      this.n += b.length
      if (this.n >= size.w * size.h) this.settle(Buffer.concat(this.got, this.n))
    })
    return p
  }

  private settle(mask: Uint8Array | null): void {
    const tell = this.answer
    this.answer = null
    this.got = []
    this.n = 0
    tell?.(mask)
  }

  private halt(): void {
    const p = this.p
    this.p = null
    clearTimeout(this.idle)
    this.settle(null)
    p?.kill('SIGKILL')
  }

  async ask(rgb: Uint8Array, size: Size, first: boolean): Promise<Uint8Array | null> {
    if (this.answer || this.over) return null
    // (when it stopped by itself it gets one more chance)
    return (await this.once(rgb, size, first)) ?? (this.over ? null : this.once(rgb, size, true))
  }

  private async once(rgb: Uint8Array, size: Size, first: boolean): Promise<Uint8Array | null> {
    clearTimeout(this.idle)
    const fresh = !this.p || this.size.w !== size.w || this.size.h !== size.h
    const p = fresh ? this.start(size) : this.p!
    const t = performance.now()
    const mask = await new Promise<Uint8Array | null>((resolve) => {
      const late = setTimeout(() => p.kill('SIGKILL'), PATIENCE)
      this.answer = (m) => {
        clearTimeout(late)
        resolve(m)
      }
      p.stdin!.write(Buffer.from([first || fresh ? 1 : 0]))
      p.stdin!.write(Buffer.from(rgb.buffer, rgb.byteOffset, rgb.byteLength))
    })
    if (!mask || this.over) return mask
    if (!first && !fresh && this.look === LOOK.good) this.took.push(performance.now() - t)
    // (on a slow computer it looks less closely, or it would stutter)
    if (this.look === LOOK.good && tooSlow(this.took)) {
      this.look = LOOK.quick
      this.halt()
    } else this.idle = setTimeout(() => this.halt(), IDLE)
    return mask
  }

  end(): void {
    this.over = true
    this.halt()
  }
}

/** Pictures of cameras in one window at the same time: more than this there never are. */
const MOST = 8

export function registerPerson(ipc: IpcMain): void {
  const pages = new Map<number, Map<number, Live>>()
  const of = (page: WebContents): Map<number, Live> => {
    let all = pages.get(page.id)
    if (!all) {
      pages.set(page.id, (all = new Map()))
      const { id } = page
      const endAll = (): void => {
        for (const l of all!.values()) l.end()
        all!.clear()
      }
      page.once('destroyed', () => {
        endAll()
        pages.delete(id)
      })
      // (a window that loads its page again has forgotten about them)
      page.on('did-navigate', endAll)
      page.on('render-process-gone', endAll)
    }
    return all
  }
  const whole = (n: unknown, least: number, most: number): n is number => Number.isInteger(n) && (n as number) >= least && (n as number) <= most
  ipc.handle('person:there', () => existsSync(personPath()))
  ipc.handle('person:find', (e, who: unknown, rgb: unknown, w: unknown, h: unknown, first: unknown, careful: unknown) => {
    if (!whole(who, 1, 1e9) || !whole(w, 32, 1280) || !whole(h, 32, 1280) || !(rgb instanceof Uint8Array) || rgb.length !== w * h * 3 || !existsSync(personPath())) return null
    const all = of(e.sender)
    let live = all.get(who)
    if (!live) {
      if (all.size >= MOST) return null
      all.set(who, (live = new Live(careful === true)))
    }
    return live.ask(rgb, { w, h }, first === true)
  })
  ipc.on('person:done', (e, who: unknown) => {
    const all = pages.get(e.sender.id)
    all?.get(who as number)?.end()
    all?.delete(who as number)
  })
}
