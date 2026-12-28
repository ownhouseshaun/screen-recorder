import { MOST_STEPS, hiddenInStep, makeGuide, moveStep, newStepId, stepView, type Guide, type GuideStep } from '../../shared/guide.ts'
import { RING_COLOR } from '../../shared/auto-zoom.ts'
import type { AiStatus, GuideSave } from '../../shared/api.ts'
import { clipEnd, type Project } from '../../shared/project.ts'
import { button, h } from './dom.ts'
import type { Store } from './store.ts'

const api = window.editor

/** Pictures in a saved guide are no wider than this: sharp on paper, and the file stays small enough to send. */
const WIDEST = 1500
/** The same for the AI helper. */
const AI_WIDEST = 900
const AI_MOST = { anthropic: 40, openai: 20, openrouter: 20, custom: 8 } as const

type Format = GuideSave['format']

/**
 * The written guide, over the editor: one card for each step with its picture and its words. Everything that is changed here is part of the
 * edit (so it is kept, and Undo works), and nothing here changes the video.
 */
export class GuideView {
  private readonly title = h('input', { id: 'guide-title', class: 'guide-title', maxlength: 200, 'aria-label': 'Title of the guide', placeholder: 'Title of the guide' })
  private readonly intro = h('textarea', { id: 'guide-intro', class: 'guide-text', rows: 2, maxlength: 2000, 'aria-label': 'Introduction', placeholder: 'What is this guide for? (optional)' })
  private readonly list = h('div', { class: 'guide-list', id: 'guide-list' })
  private readonly status = h('span', { class: 'guide-status', id: 'guide-status', role: 'status' })
  private readonly aiRow = h('div', { class: 'guide-ai', hidden: true })
  private readonly adder = button('', () => this.add(), 'ghost', { id: 'guide-add' })
  private readonly saves: HTMLButtonElement[]
  /** The guide as this view last wrote it: when the edit holds another one (Undo), everything is drawn anew. */
  private mine: Guide | null = null
  /** What the pictures on show were made from. */
  private shown: Partial<Pick<Project, 'crop' | 'clips'>> = {}
  private covers: string[] = []
  private pictures = new Map<string, Promise<ImageBitmap | null>>()
  private busy = false

  constructor(
    private readonly store: Store,
    private readonly root: HTMLElement,
    private readonly behind: HTMLElement,
    private readonly name: () => string
  ) {
    const save = (f: Format, label: string, cls: string): HTMLButtonElement => button(label, () => void this.save(f), cls, { id: `guide-${f}` })
    this.saves = [save('pdf', 'Save as PDF', 'primary'), save('docx', 'Word', 'ghost'), save('html', 'Web page', 'ghost')]
    root.replaceChildren(
      h('div', { class: 'guide-box' },
        h('header', { class: 'guide-head' },
          h('b', { text: 'Step-by-step guide' }), this.status, h('span', { class: 'spacer' }), ...this.saves,
          button('Back to the video', () => this.close(), 'ghost', { id: 'guide-close' })),
        h('div', { class: 'guide-page' },
          this.title, this.intro, this.aiRow, this.list,
          h('div', { class: 'guide-end' }, this.adder, button('Start again from the clicks', () => this.again(), 'ghost', { id: 'guide-again', title: 'Throws away the words and steps of this guide and makes it anew from the clicks (Undo brings them back)' }))))
    )
    this.title.addEventListener('input', () => this.change({ title: this.title.value }, 'title'))
    this.intro.addEventListener('input', () => {
      this.grow(this.intro)
      this.change({ intro: this.intro.value }, 'intro')
    })
    // (of the window: after saving, nothing in here has the focus)
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.isOpen && !this.busy) this.close()
    })
    store.on((what) => {
      if (what !== 'project' || root.hidden) return
      const { guide, overlays, crop, clips } = store.project
      if (guide !== this.mine || overlays.some((o, i) => o.kind === 'blur' && JSON.stringify(o) !== this.covers[i]) || overlays.length !== this.covers.length || crop !== this.shown.crop || clips !== this.shown.clips) this.render()
    })
    api.onAiChanged(() => void this.offerAi())
  }

  get isOpen(): boolean {
    return !this.root.hidden
  }

  open(): void {
    this.store.setPlaying(false)
    if (!this.store.project.guide) this.store.edit((p) => ({ ...p, guide: makeGuide(p, this.firstTitle()) }))
    this.root.hidden = false
    this.behind.inert = true
    this.say('')
    this.render()
    void this.offerAi()
    this.title.focus()
  }

  close(): void {
    this.root.hidden = true
    this.behind.inert = false
    document.getElementById('make-guide')?.focus()
  }

  /** The file name, when the person gave it one. */
  private firstTitle(): string {
    const n = this.name().trim()
    return !n || /^Recording \d{4}-\d\d-\d\d/.test(n) ? 'How to …' : n
  }

  private say(text: string, bad = false): void {
    this.status.textContent = text
    this.status.classList.toggle('bad', bad)
  }

  private get guide(): Guide {
    return this.store.project.guide!
  }

  /** Changes the guide as one undo step (typing in one box is one step). */
  private change(patch: Partial<Guide>, merge?: string): void {
    this.store.edit((p) => (p.guide ? { ...p, guide: (this.mine = { ...p.guide, ...patch }) } : null), { merge: merge && `guide-${merge}` })
  }

  private changeStep(id: string, patch: Partial<GuideStep>, merge?: string): void {
    this.change({ steps: this.guide.steps.map((s) => (s.id === id ? { ...s, ...patch } : s)) }, merge && `${merge}-${id}`)
  }

  private again(): void {
    this.store.edit((p) => ({ ...p, guide: makeGuide(p, p.guide?.title ?? this.firstTitle()) }))
  }

  // ---------- pictures ----------

  /** The recording at the moment of a step: cropped like the video, with what is hidden there painted black. */
  private picture(s: GuideStep): Promise<ImageBitmap | null> {
    const { width, height } = this.store.outputSize
    const p = this.store.project
    const hide = hiddenInStep(p, s.t)
    // (a moment before the click: the screen hasn't reacted to it yet)
    const spec = { media: 'recording', still: false, time: Math.max(0, s.t - 0.02), crop: p.crop, width: Math.min(4000, width), height: Math.min(4000, height), hide }
    const key = JSON.stringify(spec)
    let got = this.pictures.get(key)
    if (!got) {
      got = this.queue(async () => {
        const jpeg = await api.lookPicture(spec).catch(() => null)
        return jpeg ? createImageBitmap(new Blob([jpeg as BlobPart], { type: 'image/jpeg' })).catch(() => null) : null
      })
      this.pictures.set(key, got)
      void got.then((x) => {
        if (!x) this.pictures.delete(key) // (it may work the next time)
      })
    }
    return got
  }

  private waiting: Array<() => void> = []
  private running = 0
  /** Two at a time: each is a program that opens the recording. */
  private async queue<T>(job: () => Promise<T>): Promise<T> {
    if (this.running >= 2) await new Promise<void>((r) => this.waiting.push(r))
    this.running++
    try {
      return await job()
    } finally {
      this.running--
      this.waiting.shift()?.()
    }
  }

  /** A place in the recording → the same place in the cropped picture. */
  private inPicture(k: { x: number; y: number }): { x: number; y: number } {
    const c = this.store.project.crop
    return c ? { x: (k.x - c.x) / c.width, y: (k.y - c.y) / c.height } : k
  }

  private view(s: GuideStep, W: number, H: number): { rect: ReturnType<typeof stepView>; mark: GuideStep['mark'] } {
    const mark = s.mark && { ...this.inPicture(s.mark), ...(s.mark.to ? { to: this.inPicture(s.mark.to) } : {}) }
    return { rect: stepView(W, H, { mark, whole: s.whole }), mark }
  }

  /** Draws a step's picture with its mark, at most `widest` pixels wide. */
  private draw(canvas: HTMLCanvasElement, s: GuideStep, img: ImageBitmap, widest: number): void {
    const { rect, mark } = this.view(s, img.width, img.height)
    const k = Math.min(1, widest / rect.width)
    canvas.width = Math.round(rect.width * k)
    canvas.height = Math.round(rect.height * k)
    const ctx = canvas.getContext('2d')!
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(img, rect.x, rect.y, rect.width, rect.height, 0, 0, canvas.width, canvas.height)
    if (!mark) return
    const at = (p: { x: number; y: number }): [number, number] => [(p.x * img.width - rect.x) * k, (p.y * img.height - rect.y) * k]
    const [x, y] = at(mark)
    const r = Math.max(14, canvas.width * (s.whole ? 0.022 : 0.034))
    const line = Math.max(3, r * 0.2)
    ctx.lineCap = ctx.lineJoin = 'round'
    if (mark.to) {
      const [tx, ty] = at(mark.to)
      const angle = Math.atan2(ty - y, tx - x)
      const head = r * 1.1
      for (const [color, w] of [['rgba(255,255,255,0.95)', line * 2.2], [RING_COLOR, line * 1.2]] as const) {
        ctx.strokeStyle = color
        ctx.lineWidth = w
        ctx.beginPath()
        ctx.moveTo(x + Math.cos(angle) * r, y + Math.sin(angle) * r)
        ctx.lineTo(tx, ty)
        for (const d of [0.5, -0.5]) {
          ctx.moveTo(tx, ty)
          ctx.lineTo(tx - Math.cos(angle + d) * head, ty - Math.sin(angle + d) * head)
        }
        ctx.stroke()
      }
    }
    ctx.beginPath()
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.fillStyle = 'rgba(251,191,36,0.22)'
    ctx.fill()
    ctx.strokeStyle = 'rgba(255,255,255,0.95)'
    ctx.lineWidth = line * 1.9
    ctx.stroke()
    ctx.strokeStyle = RING_COLOR
    ctx.lineWidth = line
    ctx.stroke()
  }

  /** A step's finished picture as a file. */
  private async file(s: GuideStep, widest: number, quality: number): Promise<{ jpeg: Uint8Array; width: number; height: number } | null> {
    const img = await this.picture(s)
    if (!img) return null
    const canvas = document.createElement('canvas')
    this.draw(canvas, s, img, widest)
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', quality))
    return blob && { jpeg: new Uint8Array(await blob.arrayBuffer()), width: canvas.width, height: canvas.height }
  }

  // ---------- the page ----------

  private grow(t: HTMLTextAreaElement): void {
    t.style.height = 'auto'
    t.style.height = `${t.scrollHeight + 2}px`
  }

  private render(): void {
    const g = (this.mine = this.guide)
    if (!g) return this.close() // undone to before there was one
    const { overlays, crop, clips } = this.store.project
    this.shown = { crop, clips }
    this.covers = overlays.map((o) => JSON.stringify(o))
    if (document.activeElement !== this.title) this.title.value = g.title
    if (document.activeElement !== this.intro) this.intro.value = g.intro
    this.grow(this.intro)
    const top = this.root.querySelector('.guide-page')!.scrollTop
    this.list.replaceChildren(
      ...(g.steps.length ? g.steps.map((s, i) => this.card(s, i, g.steps.length)) : [
        h('p', { class: 'guide-none', id: 'guide-none', text: 'No clicks were noticed in this recording, so there are no steps yet. Go back to the video, stop it at a moment you want to show, and add its picture here.' })
      ])
    )
    for (const t of this.list.querySelectorAll('textarea')) this.grow(t)
    this.root.querySelector('.guide-page')!.scrollTop = top
    const here = this.here()
    this.adder.textContent = here === null ? '+ Add a picture (put the playhead on your recording first)' : `+ Add the picture at ${this.clock(this.store.playhead)}`
    this.adder.disabled = here === null || g.steps.length >= MOST_STEPS
    for (const b of this.saves) b.disabled = !g.steps.length
  }

  private clock(t: number): string {
    return `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`
  }

  private card(s: GuideStep, i: number, n: number): HTMLElement {
    const canvas = h('canvas', { class: 'guide-pic', title: 'Click in the picture to put the ring somewhere else' })
    const text = h('textarea', { class: 'guide-text', rows: 1, maxlength: 2000, 'aria-label': `What to do in step ${i + 1}`, value: s.text })
    text.addEventListener('input', () => {
      this.grow(text)
      this.changeStep(s.id, { text: text.value }, 'text')
    })
    const small = (label: string, title: string, onClick: () => void, off = false, cls = ''): HTMLButtonElement =>
      button(label, onClick, `ghost small ${cls}`.trim(), { title, 'aria-label': title, disabled: off })
    const wide = small(s.whole ? 'Close-up' : 'Whole picture', s.whole ? 'Show only the part round the ring' : 'Show the whole picture', () => {
      this.changeStep(s.id, { whole: !s.whole })
      this.render()
    }, !s.mark, 'guide-whole')
    const card = h('section', { class: 'guide-step', 'data-id': s.id },
      h('div', { class: 'guide-row' },
        h('span', { class: 'guide-n', text: String(i + 1) }), text,
        h('div', { class: 'guide-tools' },
          small('↑', 'Move this step up', () => this.move(s.id, -1), !i),
          small('↓', 'Move this step down', () => this.move(s.id, 1), i === n - 1),
          wide,
          small('Delete', 'Take this step out', () => {
            this.change({ steps: this.guide.steps.filter((x) => x.id !== s.id) })
            this.render()
          }, false, 'guide-del'))),
      h('div', { class: 'guide-pic-box' }, canvas))
    void this.picture(s).then((img) => {
      if (!card.isConnected) return
      if (!img) return canvas.replaceWith(h('p', { class: 'guide-none', text: 'This picture could not be made.' }))
      this.draw(canvas, s, img, WIDEST)
      card.dataset.ready = '1'
    })
    canvas.addEventListener('click', (e) => {
      void this.picture(s).then((img) => {
        if (!img) return
        const { rect } = this.view(s, img.width, img.height)
        const b = canvas.getBoundingClientRect()
        const inPic = { x: (rect.x + ((e.clientX - b.left) / b.width) * rect.width) / img.width, y: (rect.y + ((e.clientY - b.top) / b.height) * rect.height) / img.height }
        const c = this.store.project.crop
        this.changeStep(s.id, { mark: c ? { x: c.x + inPic.x * c.width, y: c.y + inPic.y * c.height } : inPic })
        this.render()
      })
    })
    return card
  }

  private move(id: string, by: -1 | 1): void {
    this.change({ steps: moveStep(this.guide, id, by).steps })
    this.render()
    this.list.querySelector(`[data-id="${id}"]`)?.scrollIntoView({ block: 'nearest' })
  }

  /** The moment of the recording at the playhead, or null when something else is there. */
  private here(): number | null {
    const c = this.store.activeNow().filter((x) => x.kind === 'recording').pop()
    return c ? Math.min(c.out - 0.05, c.in + (Math.min(this.store.playhead, clipEnd(c)) - c.start) * c.speed) : null
  }

  private add(): void {
    const t = this.here()
    if (t === null) return
    const g = this.guide
    const step: GuideStep = { id: newStepId(g), t, text: '' }
    const at = g.steps.findIndex((s) => s.t > t)
    this.change({ steps: at < 0 ? [...g.steps, step] : [...g.steps.slice(0, at), step, ...g.steps.slice(at)] })
    this.render()
    const card = this.list.querySelector(`[data-id="${step.id}"]`)
    card?.scrollIntoView({ block: 'center' })
    card?.querySelector('textarea')?.focus()
  }

  // ---------- saving ----------

  private working(on: boolean): void {
    this.busy = on
    for (const el of this.root.querySelectorAll<HTMLButtonElement | HTMLTextAreaElement | HTMLInputElement>('button, textarea, input')) el.disabled = on
    if (!on) this.render()
  }

  private async save(format: Format): Promise<void> {
    if (this.busy) return
    this.working(true)
    this.say('Putting the guide together…')
    const g = this.guide
    try {
      const steps: GuideSave['steps'] = []
      for (const s of g.steps) {
        const f = await this.file(s, WIDEST, 0.9)
        if (!f) throw new Error('One of the pictures could not be made. Try again, or take that step out.')
        steps.push({ text: s.text, ...f })
      }
      const res = await api.saveGuide({ format, title: g.title.trim() || 'Guide', intro: g.intro, steps })
      if (res.error) this.say(res.error, true)
      else if (res.path) {
        const { path } = res
        this.say(`Saved: ${path.split(/[\\/]/).pop()} `)
        this.status.append(button('Show in folder', () => void api.revealPath(path), 'link', { id: 'guide-show' }))
      } else this.say('')
    } catch (e) {
      this.say((e as Error).message || 'The guide could not be saved.', true)
    } finally {
      this.working(false)
    }
  }

  // ---------- the AI helper ----------

  private ai: AiStatus | null = null

  /** The offer to write the words is only there when the person has turned the AI helper on and set it up. */
  private async offerAi(): Promise<void> {
    this.ai = await api.aiStatus().catch(() => null)
    const ready = !!this.ai?.enabled && this.ai.ready
    this.aiRow.hidden = !ready
    if (!ready || this.busy) return
    const most = AI_MOST[this.ai!.provider]
    const n = Math.min(most, this.guide?.steps.length ?? 0)
    this.aiRow.replaceChildren(
      button('Let AI write the words', () => void this.write(), 'accent', { id: 'guide-write', disabled: !n }),
      h('span', { class: 'muted', id: 'guide-ai-note', text: this.ai!.pictures === 'no' ? `Sends the words of the steps to ${this.ai!.label.split(' · ')[0]} (this model can’t see pictures).` : `Sends the ${n === 1 ? 'picture' : `${n} pictures`} below, as you see ${n === 1 ? 'it' : 'them'}, to ${this.ai!.label.split(' · ')[0]}.` }),
      ...(this.ai!.report ? [button('Report an answer that is wrong or offensive', () => void api.aiReport(), 'ai-report', { id: 'guide-report' })] : []))
  }

  private async write(): Promise<void> {
    if (this.busy || !this.ai) return
    this.working(true)
    this.say('Writing… this can take a minute.')
    const g = this.guide
    try {
      const pictures: Array<{ jpeg: Uint8Array; caption: string }> = []
      if (this.ai.pictures !== 'no') for (const [i, s] of g.steps.slice(0, AI_MOST[this.ai.provider]).entries()) {
        const f = await this.file(s, AI_WIDEST, 0.8)
        if (f) pictures.push({ jpeg: f.jpeg, caption: `Step ${i + 1}` })
      }
      const a = await api.aiGuide({ title: g.title, steps: g.steps.map((s, i) => ({ n: i + 1, text: s.text })), pictures })
      if (!a.ok) return this.say(a.error, true)
      const words = new Map<number, string>()
      for (const s of a.raw.steps) if (Number.isInteger(Number(s.n)) && typeof s.text === 'string' && s.text.trim()) words.set(Number(s.n), s.text.trim().slice(0, 1000))
      if (!words.size) return this.say('The AI gave no text for these steps. Try again.', true)
      // one undo step brings the old words back
      this.change({ title: a.raw.summary || g.title, intro: words.get(0) ?? g.intro, steps: g.steps.map((s, i) => ({ ...s, text: words.get(i + 1) ?? s.text })) })
      this.title.value = this.guide.title
      this.intro.value = this.guide.intro
      this.say(`Written${a.cost ? ` (${a.cost})` : ''}. Read it through before you share it.`)
    } catch {
      this.say('Something went wrong talking to the AI service.', true)
    } finally {
      this.working(false)
    }
  }
}
