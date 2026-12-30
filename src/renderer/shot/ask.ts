import {
  ANTHROPIC_PICTURE, doable, groupShot, MAX_SENT_BYTES, OTHER_PICTURE, pictureTokens, resolveShotPlan, sentSize, shotActions, type Plan, type PlanStep, type SentPicture, type ShotAction, type ShotGroup
} from '../../shared/ai.ts'
import { SHOT_SYSTEM } from '../../shared/ai-prompt.ts'
import { centsText, costCents, estimateTokens } from '../../shared/ai-providers.ts'
import type { AiStatus } from '../../shared/api.ts'
import { button, h } from '../editor/dom.ts'

const api = window.shot

/** An answer is short; this many tokens is on the generous side (only for the "about 1¢" next to Ask). */
const ANSWER_TOKENS = 600

/** The picture at one moment: the pixels, and what is drawn on them. */
export interface ShotState {
  base: HTMLCanvasElement
  ops: unknown[]
}

const same = (a: ShotState, b: ShotState): boolean => a.base === b.base && a.ops.length === b.ops.length && a.ops.every((o, i) => o === b.ops[i])

export interface ShotHost {
  state(): ShotState
  /** The picture with everything drawn on it. */
  picture(): HTMLCanvasElement
  /** What is drawn on it, in words. */
  drawn(): string[]
  /** Finishes a text being typed and puts the drawing tool away. */
  settle(): void
  /** Draws what a plan would add, on screen only. */
  preview(actions: ShotAction[]): void
  apply(actions: ShotAction[]): void
  undo(): void
  /** The new pictures, by the step they were made for. */
  made: Map<string, ImageBitmap>
}

/**
 * The "Ask AI" bar. The person says what they want, a copy of the picture goes to the service chosen in Settings, and the plan that comes back
 * is shown as ticks here and as markers on the picture. Nothing changes until Apply, which is one undo step.
 */
export class ShotAsk {
  private open = false
  private status: AiStatus | null = null
  private readonly input = h('input', { id: 'ai-request', type: 'text', maxlength: 1000, placeholder: 'For example: blur the email addresses, circle the total and point an arrow at the Save button', 'aria-label': 'What should be changed?' })
  private readonly asking = h('div', { class: 'ask-line' })
  private readonly out = h('div', { class: 'ask-out', id: 'ai-out', 'aria-live': 'polite' })
  /** Counts the questions, so an answer to one that was stopped is ignored. */
  private turn = 0
  private busy = false
  private error: { text: string; setup: boolean } | null = null
  private plan: Plan | null = null
  private groups: ShotGroup[] = []
  private cost = ''
  /** The picture the plan was made for, and the one it led to. */
  private made: ShotState | null = null
  private applied: { state: ShotState; count: number; hid: boolean } | null = null
  private chosen = new Set<string>()
  /** The step a picture is being made for, and what went wrong with others. */
  private drawing = ''
  private failed = new Map<string, string>()
  private thumbs = new Map<string, string>()

  constructor(
    private readonly root: HTMLElement,
    private readonly marks: HTMLElement,
    private readonly host: ShotHost
  ) {
    root.append(this.asking, this.out)
    this.input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing) void this.ask()
    })
    this.input.addEventListener('input', () => this.renderButton())
    api.onAiChanged(() => void this.refresh())
    window.addEventListener('pagehide', () => this.stop())
  }

  /** Opens or closes the bar; says which it is now. */
  toggle(): boolean {
    this.open = !this.open
    this.root.hidden = !this.open
    if (this.open) void this.refresh().then(() => this.input.isConnected && this.input.focus())
    else this.stop()
    this.render()
    return this.open
  }

  /** The picture was changed, or a change was undone. */
  changed(): void {
    if (this.applied && !same(this.applied.state, this.host.state())) {
      // undone: the plan can be applied again. Changed further: that plan is history.
      if (this.made && same(this.made, this.host.state())) this.applied = null
      else this.forget()
    }
    if (this.open) this.render()
  }

  private async refresh(): Promise<void> {
    this.status = await api.aiStatus()
    if (!this.status.enabled) {
      this.stop()
      this.forget()
    }
    this.render()
  }

  private get fresh(): boolean {
    return !!this.plan && !this.applied && !!this.made && same(this.made, this.host.state())
  }

  private get steps(): PlanStep[] {
    return this.plan?.steps.filter((s) => this.chosen.has(s.id)) ?? []
  }

  // ---------- asking ----------

  private stop(): void {
    if (!this.busy && !this.drawing) return
    this.turn++
    this.busy = false
    this.drawing = ''
    void api.aiCancel()
    this.render()
  }

  private get limit(): typeof OTHER_PICTURE {
    return this.status?.provider === 'anthropic' ? ANTHROPIC_PICTURE : OTHER_PICTURE
  }

  /** A copy of the picture, small enough for the service to look at as it is. */
  private async copy(): Promise<{ png: Uint8Array; size: SentPicture } | null> {
    const full = this.host.picture()
    let size = sentSize(full.width, full.height, this.limit)
    for (let i = 0; i < 6; i++) {
      const c = document.createElement('canvas')
      c.width = size.width
      c.height = size.height
      const ctx = c.getContext('2d')!
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(full, 0, 0, size.width, size.height)
      const blob = await new Promise<Blob | null>((resolve) => c.toBlob(resolve, 'image/png'))
      if (!blob) return null
      if (blob.size <= MAX_SENT_BYTES) return { png: new Uint8Array(await blob.arrayBuffer()), size }
      size = { width: Math.max(1, Math.round(size.width * 0.8)), height: Math.max(1, Math.round(size.height * 0.8)) }
    }
    return null
  }

  private async ask(): Promise<void> {
    const request = this.input.value.trim()
    if (!request || this.busy || this.drawing || !this.status?.ready) return
    this.host.settle()
    const turn = ++this.turn
    const made = this.host.state()
    const drawn = this.host.drawn()
    this.busy = true
    this.error = null
    this.forget()
    this.render()
    const sent = await this.copy()
    if (turn !== this.turn) return
    const answer = sent
      ? await api.aiAsk({ png: sent.png, ...sent.size, request, existing: drawn }).catch(() => ({ ok: false as const, kind: 'bad', error: 'Something went wrong talking to the AI service.' }))
      : { ok: false as const, kind: 'bad', error: 'A copy of this picture could not be made.' }
    if (turn !== this.turn) return
    this.busy = false
    if (!answer.ok) this.error = { text: answer.error, setup: ['setup', 'key', 'model', 'pictures'].includes(answer.kind) }
    else {
      this.plan = resolveShotPlan(answer.raw, sent!.size, this.status.maker ? undefined : this.status.noMaker)
      this.groups = groupShot(this.plan.steps)
      this.made = made
      this.cost = answer.cost
      this.chosen = new Set(doable(this.plan).map((s) => s.id))
    }
    this.render()
  }

  /** Has the picture of a step made. It costs money, so it has a button of its own. */
  private async draw(s: PlanStep): Promise<void> {
    const a = s.action
    if (a.op !== 'drawing' || this.drawing || this.busy || !this.fresh) return
    const plan = this.plan
    const turn = ++this.turn
    this.drawing = s.id
    this.failed.delete(s.id)
    this.render()
    const r = await api.makePicture({ prompt: a.prompt, aspect: a.aspect }).catch(() => ({ ok: false as const, error: 'Something went wrong while the picture was made.', kind: 'bad' }))
    if (turn !== this.turn || this.plan !== plan) return
    this.drawing = ''
    const blob = r.ok ? new Blob([r.made.data as BlobPart], { type: r.made.mime }) : null
    const image = blob ? await createImageBitmap(blob).catch(() => null) : null
    if (!r.ok || !blob || !image) this.failed.set(s.id, r.ok ? 'The picture that came back can’t be shown.' : r.error)
    else {
      this.host.made.set(s.id, image)
      URL.revokeObjectURL(this.thumbs.get(s.id) ?? '')
      this.thumbs.set(s.id, URL.createObjectURL(blob))
      s.detail = r.made.cost ? `This picture cost ${r.made.cost}.` : ''
      delete s.needs
      this.chosen.add(s.id)
    }
    this.groups = groupShot(this.plan?.steps ?? [])
    this.render()
  }

  private forget(): void {
    for (const url of this.thumbs.values()) URL.revokeObjectURL(url)
    this.thumbs.clear()
    this.failed.clear()
    this.host.made.clear()
    this.plan = null
    this.groups = []
    this.made = null
    this.applied = null
    this.chosen = new Set()
  }

  private apply(): void {
    if (!this.fresh || !this.chosen.size) return
    const actions = shotActions(this.steps)
    const count = this.groups.filter((g) => this.chosen.has(g.ids[0])).length
    this.host.settle()
    // a text that was still being typed has just become part of the picture: the plan no longer fits it
    if (!this.fresh) return this.render()
    this.host.apply(actions)
    this.applied = { state: this.host.state(), count, hid: actions.some((a) => a.op === 'blur') }
    this.render()
  }

  // ---------- drawing ----------

  private render(): void {
    this.renderAsking()
    this.renderOut()
    this.renderMarks()
  }

  private settingsButton(text: string): HTMLElement {
    return button(text, () => void api.aiOpenSettings(), 'primary small', { id: 'ai-setup' })
  }

  private renderAsking(): void {
    const st = this.status
    const say = (t: string): HTMLElement => h('span', { class: 'ask-say', text: t })
    if (!st) this.asking.replaceChildren(say('Checking…'))
    else if (!st.enabled) {
      this.asking.replaceChildren(say('Type what you want changed, for example “blur the email addresses”, and see a plan before anything happens. It is off: it is optional and needs an account key of your own. While it is off, nothing is sent anywhere.'), this.settingsButton('Turn it on in Settings'))
    } else if (!st.ready) this.asking.replaceChildren(say(`Almost there. ${st.problem}`), this.settingsButton('Finish setting it up'))
    else if (st.pictures === 'no') this.asking.replaceChildren(say('The model you chose can’t read pictures, so it can only help with videos. Choose another one, then press Test.'), this.settingsButton('Open the AI settings'))
    else {
      // left in place while it is being typed in, so the cursor never jumps
      if (this.input.parentElement !== this.asking) this.asking.replaceChildren(this.input)
      this.renderButton()
    }
  }

  private renderButton(): void {
    const st = this.status
    if (!st || this.input.parentElement !== this.asking) return
    const { base } = this.host.state()
    const size = sentSize(base.width, base.height, this.limit)
    const cents = costCents(st.provider, st.tier, estimateTokens(SHOT_SYSTEM.length + this.input.value.length) + pictureTokens(size.width, size.height), ANSWER_TOKENS)
    const who = st.label.split(' · ')[0].replace('…', '')
    const go = this.busy
      ? button('Stop', () => this.stop(), 'ghost', { id: 'ai-stop' })
      : button('Ask', () => void this.ask(), 'primary', { id: 'ai-ask', disabled: !this.input.value.trim(), title: `Sends your request and a copy of this picture to ${who}.` })
    const note = h('span', { class: 'ask-cost', id: 'ai-cost', text: this.busy ? 'Looking at the picture…' : `${who}${cents === null ? '' : ` · ${centsText(cents)}`} · sends this picture` })
    while (this.input.nextSibling) this.input.nextSibling.remove()
    this.asking.append(go, note)
  }

  private renderOut(): void {
    const held = this.out.contains(document.activeElement) ? document.activeElement?.id : ''
    const kids: HTMLElement[] = []
    if (this.status?.ready) {
      if (this.error) kids.push(h('div', { class: 'ask-card error', id: 'ai-error' }, h('span', { text: this.error.text }), this.error.setup && button('Open the AI settings', () => void api.aiOpenSettings(), 'ghost small')))
      if (this.applied) {
        const { count, hid } = this.applied
        kids.push(h('div', { class: 'ask-card done', id: 'ai-done' },
          h('span', { text: `✓ Done: ${count} change${count === 1 ? '' : 's'} made.${hid ? ' Look the picture over before you share it: the AI can miss something private.' : ''}` }),
          button('Undo all of it', () => this.host.undo(), 'ghost small', { id: 'ai-undo' })))
      } else if (this.plan) kids.push(...this.planParts(this.plan))
      if (this.status.report && (this.applied || this.plan)) kids.push(button('Report an answer that is wrong or offensive', () => void api.aiReport(), 'ai-report', { id: 'ai-report' }))
    }
    this.out.replaceChildren(...kids)
    if (held) document.getElementById(held)?.focus()
  }

  private planParts(plan: Plan): HTMLElement[] {
    const fresh = this.fresh
    const { base } = this.host.state()
    const ticked = this.groups.filter((g) => this.chosen.has(g.ids[0])).length
    const cards = this.groups.map((g) => {
      const on = this.chosen.has(g.ids[0])
      const s = plan.steps.find((x) => x.id === g.ids[0])!
      const a = s.action as ShotAction
      const detail = a.op === 'crop' ? `${base.width}×${base.height} → ${Math.round(a.w * base.width)}×${Math.round(a.h * base.height)}` : g.detail
      const tick = h('input', { type: 'checkbox', id: `ai-${g.ids[0]}`, checked: on, disabled: !fresh || !!s.needs })
      tick.addEventListener('change', () => {
        for (const id of g.ids) tick.checked ? this.chosen.add(id) : this.chosen.delete(id)
        this.render()
      })
      return h('label', { class: `shot-step${on ? ' on' : ''}`, 'data-op': a.op }, tick, h('span', { class: 'plan-text' }, h('b', { text: g.title }), detail && h('span', { class: 'muted', text: detail }), ...this.pictureParts(s, fresh)))
    })
    const close = button(plan.steps.length ? 'Skip' : 'Close', () => {
      this.forget()
      this.render()
    }, 'ghost', { id: 'ai-skip' })
    const act = !fresh
      ? [button('Ask again', () => void this.ask(), 'primary', { id: 'ai-again', disabled: !this.input.value.trim() }), close]
      : plan.steps.length ? [button(`Apply ${ticked}`, () => this.apply(), 'primary', { id: 'ai-apply', disabled: !ticked }), close] : [close]
    const words = [
      !fresh ? h('p', { class: 'tip warn', id: 'ai-stale', text: 'The picture has changed since this plan was made, so it no longer fits.' }) : null,
      fresh && plan.steps.length ? h('p', { class: 'tip', id: 'ai-pending', text: 'Not done yet: Save and Copy leave these out until you press Apply.' }) : null,
      !plan.steps.length ? h('p', { class: 'tip', id: 'ai-nothing', text: plan.summary || 'There is nothing to change.' }) : null,
      plan.notes.length ? h('p', { class: 'tip', id: 'ai-notes' }, h('b', { text: 'Not in the plan: ' }), plan.notes.join(' ')) : null,
      this.cost.includes('¢') || this.cost.includes('$') ? h('p', { class: 'tip', id: 'ai-paid', text: `This question cost ${this.cost}.` }) : null
    ].filter((x) => x !== null)
    return [h('div', { class: 'shot-plan', id: 'ai-plan' }, h('div', { class: 'shot-steps' }, ...cards, ...words), h('div', { class: 'ask-row' }, ...act))]
  }

  /** For a new picture: the button that has it made, and then the picture itself. */
  private pictureParts(s: PlanStep, fresh: boolean): HTMLElement[] {
    if (s.action.op !== 'drawing') return []
    const who = this.status?.maker ?? ''
    if (this.drawing === s.id) return [h('span', { class: 'plan-busy', id: `ai-getting-${s.id}`, role: 'status', text: `${who} is drawing… this can take a minute` }), button('Stop', () => this.stop(), 'ghost small', { id: `ai-getting-stop-${s.id}` })]
    const thumb = this.thumbs.get(s.id)
    const failed = this.failed.get(s.id)
    return [
      ...(failed ? [h('span', { class: 'needs', id: `ai-failed-${s.id}`, text: failed })] : []),
      ...(who
        ? [h('span', { class: 'picture-row' }, thumb && h('img', { class: 'plan-picture', src: thumb, alt: '', draggable: 'false' }), button(thumb ? 'Make another one' : 'Make the picture', () => void this.draw(s), thumb ? 'ghost small' : 'primary small', { id: `ai-make-${s.id}`, disabled: !fresh || !!this.drawing })), ...(thumb ? [] : [h('span', { class: 'muted', text: `${who[0].toUpperCase()}${who.slice(1)} charges your account for each picture (usually a few cents).` })])]
        : [h('span', { class: 'needs', text: s.needs ?? '' })])
    ]
  }

  /** What the ticked steps would do, on the picture: dashed boxes with a name, and arrows, boxes and words as they will look. */
  private renderMarks(): void {
    const steps = this.open && this.fresh && this.status?.ready ? this.steps : []
    this.host.preview(shotActions(steps))
    this.marks.hidden = !steps.length
    const pc = (n: number): string => `${n * 100}%`
    this.marks.replaceChildren(...steps.flatMap((s) => {
      const a = s.action as ShotAction
      if (a.op === 'text' || a.op === 'drawing') return []
      const m = h('div', { class: `ai-mark ${a.op}` })
      // the name goes where there is room: left of the thing, else right of it, else above
      if (a.op === 'arrow') Object.assign(m.style, { left: pc(a.x1), top: pc(a.y1) })
      else Object.assign(m.style, { left: pc(a.x), top: pc(a.y), width: pc(a.w), height: pc(a.h) })
      if (a.op === 'blur' || a.op === 'box' || a.op === 'circle' || a.op === 'mark') m.classList.add(a.x > 0.22 ? 'left' : a.x + a.w < 0.78 ? 'right' : 'above')
      m.append(h('span', { text: s.tag ?? '' }))
      return [m]
    }))
  }
}
