// Plays a lesson: real pictures of the app in which a mouse shows what to do ("Watch"), or in which people do it themselves ("Try it").
import type { Lesson, Step } from '../../shared/howto.ts'
import { SIZE, type Picture, type Place } from '../../shared/howto-pictures.ts'
import { h } from '../editor/dom.ts'

export type Mode = 'watch' | 'try'

interface Hooks {
  /** The address of a picture. */
  url: (file: string) => string
  /** The words of a step, with the shortcuts filled in. */
  say: (text: string) => string
  /** The step that is shown, and whether it is the person's turn. */
  step: (i: number, turn: boolean) => void
  /** Another way of playing, stopped or going on, or at the end. */
  state: (s: { mode: Mode; paused: boolean; ended: boolean }) => void
  /** What stands over the picture at the end. */
  end: (tried: boolean) => HTMLElement[]
}

const CURSOR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 2l15 11.2-6.7.9 3.9 7.3-3 1.6-3.9-7.4L4 20.4z" fill="#fff" stroke="#111" stroke-width="1.3" stroke-linejoin="round"/></svg>'
const calm = matchMedia('(prefers-reduced-motion: reduce)')
const STOPPED = Symbol('stopped')
/** At this size the words in a picture can be read easily (1 = as in the app). */
const READ = 1.05
/** Closer than this it is only blown up. */
const MOST = 1.5
type Point = [number, number]
interface Rect { x: number; y: number; w: number; h: number }
const middle = (r: Rect): Point => [r.x + r.w / 2, r.y + r.h / 2]
/** Where the mouse clicks: on it, but not over its name. */
const beside = (r: Rect): Point => [r.x + r.w * 0.68, r.y + r.h * 0.66]

export class Player {
  readonly root = h('div', { class: 'stage' })
  private readonly cam = h('div', { class: 'cam' })
  private readonly hot = h('button', { type: 'button', class: 'hot', hidden: true })
  private readonly goal = h('div', { class: 'goal', hidden: true })
  private readonly ghost = h('div', { class: 'ghost', hidden: true })
  private readonly ring = h('span', { class: 'ring' })
  private readonly cursor = h('span', { class: 'cursor' })
  private readonly cap = h('button', { type: 'button', class: 'keycap', hidden: true })
  private readonly note = h('div', { class: 'hey', role: 'status' })
  private readonly busy = h('div', { class: 'busy', hidden: true })
  private readonly over = h('div', { class: 'end', hidden: true })
  private readonly hooks: Hooks
  private lesson: Lesson | null = null
  private pics: Picture[] = []
  private images: HTMLImageElement[] = []
  private now = 0
  private mode: Mode = 'watch'
  /** Goes up whenever something else begins: what was running then stops. */
  private run = 0
  private paused = false
  private ended = false
  private zoom = 1
  /** Where the left top corner of the picture is on the stage. */
  private from: Point = [0, 0]
  /** The tests don't need the time people need. */
  pace = 1
  private hint = 0
  private quiet = 0

  constructor(hooks: Hooks) {
    this.hooks = hooks
    this.cursor.innerHTML = CURSOR
    this.root.append(this.cam, this.goal, this.ghost, this.hot, this.ring, this.cap, this.cursor, this.note, this.busy, this.over)
    new ResizeObserver(() => {
      if (!this.pics.length || !this.root.clientWidth) return
      this.look(true)
      this.place()
    }).observe(this.root)
    this.root.addEventListener('click', (e) => this.click(e))
    this.hot.addEventListener('pointerdown', (e) => this.grab(e))
    this.cap.addEventListener('click', (e) => {
      e.stopPropagation()
      this.pressed()
    })
    window.addEventListener('keydown', (e) => {
      const s = this.step
      if (this.mode !== 'try' || s?.act !== 'key' || this.ended || !this.root.isConnected || e.ctrlKey || e.metaKey || e.altKey) return
      if (e.key.toLowerCase() !== s.key!.toLowerCase() || (e.target as HTMLElement).tagName === 'INPUT') return
      e.preventDefault()
      this.pressed()
    })
  }

  private get step(): Step | undefined {
    return this.lesson?.steps[this.now]
  }

  async load(lesson: Lesson, pics: Picture[]): Promise<void> {
    const id = ++this.run
    this.lesson = lesson
    this.pics = pics
    this.images = pics.map((p) => h('img', { src: this.hooks.url(p.file), alt: '', draggable: 'false' }))
    this.cam.replaceChildren(...this.images)
    this.begin('watch')
    this.show(0, true)
    this.hooks.step(0, false)
    await Promise.all(this.images.map((i) => i.decode().catch(() => undefined)))
    // (somebody may have pressed Pause already)
    if (id === this.run) this.watch(0, this.paused)
  }

  /** Nothing moves any more (another page is shown). */
  stop(): void {
    this.run++
    clearTimeout(this.hint)
  }

  watch(from = 0, paused = false): void {
    void this.play(from, paused).catch((e) => {
      if (e !== STOPPED) throw e
    })
  }

  tryIt(): void {
    this.run++
    this.begin('try')
    this.ask(0)
  }

  pause(on = !this.paused): void {
    if (this.mode !== 'watch' || this.ended) return
    this.paused = on
    this.tell()
  }

  // ---------- the picture ----------

  /**
   * Puts the camera. Everything a step is about is in sight if that can be read; otherwise it goes closer, to the place where something is done. The picture always
   * fills the stage.
   */
  private look(still = false): void {
    const [W, H] = [this.root.clientWidth, this.root.clientHeight]
    const pic = this.pics[this.now]
    const real = (p: Place): Rect => ({ x: (p[0] / 100) * SIZE.width, y: (p[1] / 100) * SIZE.height, w: (p[2] / 100) * SIZE.width, h: (p[3] / 100) * SIZE.height })
    const see = real(pic.see)
    const fit = (r: Rect, room: number): number => Math.min(W / (r.w * room), H / (r.h * room))
    let to = see
    let z = fit(see, 1.05)
    if (pic.at) {
      const [a, b] = [real(pic.at), real(pic.to ?? pic.at)]
      const [x, y] = [Math.min(a.x, b.x), Math.min(a.y, b.y)]
      const need = { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y }
      if (z < READ) {
        to = need
        z = Math.min(READ, fit(need, 1.2))
      }
    }
    this.zoom = z = Math.max(W / SIZE.width, H / SIZE.height, Math.min(MOST, z))
    const side = (have: number, whole: number, from: number, len: number, first: number, all: number): number => {
      if (whole <= have) return (have - whole) / 2
      // (close to the edge of what it is about, rather than showing what lies beyond it)
      const room = have / z
      const start = all > room ? Math.min(Math.max(from + len / 2 - room / 2, first - 8), first + all + 8 - room) : first + all / 2 - room / 2
      return Math.min(0, Math.max(have - whole, -start * z))
    }
    this.from = [side(W, SIZE.width * z, to.x, to.w, see.x, see.w), side(H, SIZE.height * z, to.y, to.h, see.y, see.h)]
    this.cam.classList.toggle('still', still || calm.matches)
    this.cam.style.transform = `translate(${this.from[0]}px,${this.from[1]}px) scale(${z})`
  }

  /** Where a place in the picture is on the stage. */
  private spot(p: Place): Rect {
    const [w, k] = [SIZE.width * this.zoom, SIZE.height * this.zoom]
    return { x: this.from[0] + (p[0] / 100) * w, y: this.from[1] + (p[1] / 100) * k, w: (p[2] / 100) * w, h: (p[3] / 100) * k }
  }

  private show(i: number, still = false): void {
    this.now = i
    this.images.forEach((m, k) => m.classList.toggle('on', k === i))
    this.goal.hidden = this.ghost.hidden = this.cap.hidden = true
    this.look(still)
  }

  private point(p: Point, still = false): void {
    this.cursor.classList.toggle('still', still || calm.matches)
    this.cursor.style.transform = `translate(${p[0] - 5}px,${p[1] - 3}px)`
  }

  private ripple([x, y]: Point): void {
    this.ring.style.left = `${x}px`
    this.ring.style.top = `${y}px`
    this.ring.animate([{ opacity: 1, transform: 'scale(.6)' }, { opacity: 0, transform: 'scale(3.4)' }], { duration: 620, easing: 'ease-out' })
  }

  /** What is seen while something is dragged: the thing itself, or the frame that is being drawn. */
  private dragged(start: Point, to: Point): void {
    const act = this.step?.act
    const pic = this.pics[this.now]
    if (!pic.at || (act !== 'box' && act !== 'move')) return
    const g = this.ghost
    g.hidden = false
    g.className = `ghost ${act}`
    if (act === 'box') {
      Object.assign(g.style, { left: `${Math.min(start[0], to[0])}px`, top: `${Math.min(start[1], to[1])}px`, width: `${Math.abs(to[0] - start[0])}px`, height: `${Math.abs(to[1] - start[1])}px`, backgroundImage: 'none' })
      return
    }
    const r = this.spot(pic.at)
    Object.assign(g.style, {
      left: `${r.x + to[0] - start[0]}px`, top: `${r.y + to[1] - start[1]}px`, width: `${r.w}px`, height: `${r.h}px`,
      backgroundImage: `url("${this.hooks.url(pic.file)}")`, backgroundSize: `${SIZE.width * this.zoom}px ${SIZE.height * this.zoom}px`,
      backgroundPosition: `${this.from[0] - r.x}px ${this.from[1] - r.y}px`
    })
  }

  private press(): Promise<unknown> {
    this.cap.hidden = false
    this.cap.textContent = this.step!.key!
    return this.cap.animate([{ transform: 'translate(-50%,0)' }, { transform: 'translate(-50%,7px)' }, { transform: 'translate(-50%,0)' }], { duration: 420, easing: 'ease-in-out' }).finished.catch(() => undefined)
  }

  /** The app is doing something: 3-2-1, or a sentence with a bar. */
  private async working(kind: string, id: number): Promise<void> {
    const count = kind === '3-2-1'
    const big = h('u', { text: '3' })
    this.busy.replaceChildren(...(count ? [big] : [h('span', { text: kind }), h('i', {})]))
    this.busy.hidden = false
    try {
      if (!count) return await this.rest(1500, id)
      for (const n of ['3', '2', '1']) {
        big.textContent = n
        await this.rest(600, id)
      }
    } finally {
      if (id === this.run) this.busy.hidden = true
    }
  }

  private begin(mode: Mode): void {
    this.mode = mode
    this.paused = this.ended = false
    this.over.hidden = this.busy.hidden = this.hot.hidden = true
    this.note.classList.remove('on')
    this.root.classList.toggle('trying', mode === 'try')
    this.hot.classList.remove('hint')
    this.cursor.hidden = mode === 'try'
    clearTimeout(this.hint)
    this.tell()
  }

  private tell(): void {
    this.hooks.state({ mode: this.mode, paused: this.paused, ended: this.ended })
  }

  private finish(): void {
    this.ended = true
    this.cursor.hidden = this.hot.hidden = true
    this.over.replaceChildren(...this.hooks.end(this.mode === 'try'))
    this.over.hidden = false
    this.tell()
  }

  // ---------- watching ----------

  /** Waits; stands still while it is paused or the window cannot be seen; stops when something else has begun. */
  private async rest(ms: number, id: number): Promise<void> {
    for (let t = 0; t < ms;) {
      await new Promise((r) => setTimeout(r, 40))
      if (id !== this.run) throw STOPPED
      if (!this.paused && !document.hidden) t += 40 * this.pace
    }
  }

  private async play(from: number, paused: boolean): Promise<void> {
    const id = ++this.run
    this.begin('watch')
    if (paused) this.pause(true)
    const { steps } = this.lesson!
    for (let i = from; i < steps.length; i++) {
      const s = steps[i]
      const pic = this.pics[i]
      this.show(i, i === from)
      this.hooks.step(i, false)
      if (i === from) this.point([this.root.clientWidth * 0.72, this.root.clientHeight * 0.72], true)
      if (!pic.at || !s.turn) {
        await this.rest(i === steps.length - 1 ? 3000 : 2400, id)
        continue
      }
      // (time to read what it says, and for the camera to get there)
      await this.rest(1100, id)
      const a = (pic.to ? middle : beside)(this.spot(pic.at))
      this.point(a)
      if (s.act === 'key') {
        await this.rest(300, id)
        await this.press()
        await this.rest(700, id)
      } else {
        await this.rest(1250, id)
        this.ripple(a)
        this.cursor.animate([{ scale: 1 }, { scale: 0.8 }, { scale: 1 }], 220)
        if (pic.to) {
          await this.rest(350, id)
          const b = middle(this.spot(pic.to))
          const n = calm.matches ? 1 : 30
          for (let k = 1; k <= n; k++) {
            const e = k / n
            const f = e < 0.5 ? 2 * e * e : 1 - (2 - 2 * e) ** 2 / 2
            const p: Point = [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]
            this.point(p, true)
            this.dragged(a, p)
            await this.rest(40, id)
          }
          this.ripple(b)
        }
        await this.rest(420, id)
      }
      if (s.wait) await this.working(s.wait, id)
    }
    this.finish()
  }

  // ---------- trying ----------

  private ask(i: number): void {
    const { steps } = this.lesson!
    const [s, pic, id] = [steps[i], this.pics[i], this.run]
    this.show(i)
    clearTimeout(this.hint)
    this.hot.classList.remove('hint')
    const nothing = !pic.at || !s.turn
    this.hot.hidden = nothing || s.act === 'key'
    this.hooks.step(i, !nothing)
    if (nothing) {
      const last = i === steps.length - 1
      void this.rest(last ? 2600 : 2200, id).then(() => (last ? this.finish() : this.ask(i + 1)), () => undefined)
      return
    }
    this.hot.setAttribute('aria-label', this.hooks.say(s.turn!))
    if (s.act === 'key') {
      this.cap.textContent = s.key!
      this.cap.setAttribute('aria-label', s.turn!)
      this.cap.hidden = false
      return
    }
    this.place()
    this.hint = window.setTimeout(() => this.hot.classList.add('hint'), pic.to ? 1200 : 6000)
  }

  /** The place to click lies over the picture, and moves along when the window is made bigger or smaller. */
  private place(): void {
    const pic = this.pics[this.now]
    if (!pic?.at || this.mode !== 'try' || this.hot.hidden) return
    const put = (e: HTMLElement, r: Rect, m: number): void => void Object.assign(e.style, { left: `${r.x - m}px`, top: `${r.y - m}px`, width: `${r.w + 2 * m}px`, height: `${r.h + 2 * m}px` })
    put(this.hot, this.spot(pic.at), 4)
    if (!pic.to) return
    this.goal.hidden = false
    put(this.goal, this.spot(pic.to), 2)
  }

  private wrong(text: string): void {
    this.hot.classList.add('hint')
    this.note.textContent = text
    this.note.classList.add('on')
    clearTimeout(this.quiet)
    this.quiet = window.setTimeout(() => this.note.classList.remove('on'), 2600)
  }

  private click(e: MouseEvent): void {
    const s = this.step
    const pic = this.pics[this.now]
    if (this.mode !== 'try' || this.ended || !this.busy.hidden || !s?.turn || !pic?.at) return
    if (s.act === 'key') return this.wrong(`Press the ${s.key} key.`)
    const on = this.hot.contains(e.target as Node)
    // (with the keyboard a drag is one press as well; with the mouse it is finished when the button is let go)
    if (pic.to && e.detail !== 0) return on || Date.now() - this.let < 400 ? undefined : this.wrong('Not quite. Start inside the red frame, and hold the mouse button down.')
    if (!on) return this.wrong('Not quite. Click inside the red frame.')
    const b = this.root.getBoundingClientRect()
    this.ripple(e.detail ? [e.clientX - b.left, e.clientY - b.top] : middle(this.spot(pic.at)))
    this.done()
  }

  private pressed(): void {
    if (this.mode !== 'try' || this.step?.act !== 'key' || this.ended) return
    const id = this.run
    const at = this.now
    void this.press().then(() => {
      if (id === this.run && at === this.now) this.done()
    })
  }

  /** When something that was dragged was last let go (the browser sends a click after it). */
  private let = 0

  private grab(e: PointerEvent): void {
    if (this.mode !== 'try' || !this.pics[this.now]?.to || e.button !== 0) return
    e.preventDefault()
    const b = this.root.getBoundingClientRect()
    const here = (m: PointerEvent): Point => [m.clientX - b.left, m.clientY - b.top]
    const [start, id, run, at] = [here(e), e.pointerId, this.run, this.now]
    const mine = (m: PointerEvent): boolean => m.pointerId === id && run === this.run && at === this.now
    const move = (m: PointerEvent): void => {
      if (mine(m)) this.dragged(start, here(m))
    }
    const up = (m: PointerEvent): void => {
      if (m.pointerId !== id) return
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      this.let = Date.now()
      if (mine(m)) this.dropped(start, here(m))
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
  }

  /** Let go: near enough to where it should be? */
  private dropped(start: Point, end: Point): void {
    const pic = this.pics[this.now]
    const [a, b] = [middle(this.spot(pic.at!)), middle(this.spot(pic.to!))]
    const [want, went] = [[b[0] - a[0], b[1] - a[1]], [end[0] - start[0], end[1] - start[1]]]
    if (Math.hypot(went[0] - want[0], went[1] - want[1]) <= Math.max(30, Math.hypot(...want) * 0.3)) {
      this.ripple(end)
      return this.done()
    }
    this.ghost.hidden = true
    this.wrong(Math.hypot(...went) < 8 ? 'Hold the mouse button down, and drag it to the dashed frame.' : 'Almost. Drag it to the dashed frame.')
  }

  private done(): void {
    clearTimeout(this.hint)
    this.note.classList.remove('on')
    const [s, id, next] = [this.step!, this.run, this.now + 1]
    const go = (): void => {
      if (id === this.run) this.ask(next)
    }
    this.hot.hidden = this.goal.hidden = true
    if (s.wait) void this.working(s.wait, id).then(go, () => undefined)
    else go()
  }
}
