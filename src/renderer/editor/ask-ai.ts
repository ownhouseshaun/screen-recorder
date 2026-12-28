import {
  applyVideoPlan, clockText, cutsEverything, doable, finishedLength, groupVideo, isMarking, lengthAfter, mergeSpans, OTHER_PICTURE, pictureTokens, resolveVideoPlan, sentSize,
  type ApplyContext, type Plan, type PlanStep, type VideoAction, type VideoContext
} from '../../shared/ai.ts'
import { chooseLooks, edgesOf, filesToWatch, hiddenAt, tighten, type Sample } from '../../shared/ai-look.ts'
import { buildVideoDigest, JOBS, lookCaption, needsEyes, videoSystem, videoUserText } from '../../shared/ai-prompt.ts'
import { centsText, costCents, estimateTokens } from '../../shared/ai-providers.ts'
import type { AiAnswer, AiStatus, AiVideoAsk } from '../../shared/api.ts'
import { isFloating, totalDuration, type Project } from '../../shared/project.ts'
import { button, h } from './dom.ts'
import { drawerHead } from './panels.ts'
import type { PlanMark, Store } from './store.ts'

const api = window.editor

/** An answer is short; this many tokens is on the generous side (only for the "about 1¢" next to Ask). */
const ANSWER_TOKENS = 600
/** The same for a plan made from pictures, which has many more steps. */
const SEEN_ANSWER_TOKENS = 4000
/** The most still pictures sent with one question. A program on the person's own computer can't take many. */
const MOST = { anthropic: 40, openai: 20, openrouter: 20, custom: 8 } as const
const LOOK_KEY = 'ai-may-look'

/**
 * The "Ask AI" tool. The person says what they want, the app sends the words of the project to the service chosen in Settings, and still
 * pictures of the video when the request needs them and the person allows it (never the video itself or its sound), and shows the plan. Nothing changes until Apply, which is one undo step.
 */
export class AskAi {
  readonly root: HTMLElement
  private status: AiStatus | null = null
  private readonly input = h('textarea', { id: 'ai-request', rows: 3, maxlength: 1000, spellcheck: 'true', placeholder: 'For example: cut the long pauses and add a title that says “Quarterly demo”', 'aria-label': 'What should be changed?' })
  private readonly head: HTMLElement
  private readonly top = h('div', { class: 'ask-part' })
  private readonly asking = h('div', { class: 'ask-row' })
  private readonly examples = h('div', { class: 'wide-list', id: 'ai-examples', hidden: true })
  private readonly jobs = h('div', { class: 'ask-jobs', id: 'ai-jobs' })
  private readonly lookTick = h('input', { type: 'checkbox', id: 'ai-may-look', checked: localStorage.getItem(LOOK_KEY) !== 'no' })
  private readonly lookNote = h('span', { id: 'ai-look-note' })
  private readonly look = h('label', { class: 'ask-look' }, this.lookTick, this.lookNote)
  /** What it is doing right now, while it is busy. */
  private doing = ''
  /** The pictures the plan on show was made from. */
  private seen: VideoContext['seen']
  private readonly out = h('div', { class: 'ask-part', id: 'ai-out', 'aria-live': 'polite' })
  private readonly foot = h('div', { class: 'ask-part' })
  /** Counts the questions, so an answer to one that was stopped is ignored. */
  private turn = 0
  private busy = false
  private error: { text: string; setup: boolean } | null = null
  private plan: Plan | null = null
  private cost = ''
  /** The project the plan was made for, and the one it led to. */
  private base: Project | null = null
  private applied: { project: Project; steps: number; hid: boolean } | null = null
  private chosen = new Set<string>()
  private focus = ''

  constructor(
    private readonly store: Store,
    private readonly ghost: HTMLElement,
    private readonly legend: HTMLElement,
    private readonly hint: HTMLElement,
    private readonly reveal: (t: number) => void
  ) {
    this.head = drawerHead('Ask AI', store)
    this.root = h('div', { class: 'ask', id: 'ask-ai' }, this.top, this.jobs, this.input, this.asking, this.look, this.examples, this.out, this.foot)
    this.input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault()
        void this.ask()
      }
    })
    this.input.addEventListener('input', () => this.renderAsking())
    // while there is a plan the question is folded up; it opens again to change it, and stays open (or the buttons would move while being clicked)
    this.input.addEventListener('focus', () => this.root.classList.remove('answered'))
    this.lookTick.addEventListener('change', () => {
      localStorage.setItem(LOOK_KEY, this.lookTick.checked ? 'yes' : 'no')
      this.renderAsking()
    })
    api.onAiChanged(() => void this.refresh())
    store.on((what) => {
      if (what === 'tool' && store.tool === 'ai' && store.drawerOpen) {
        void this.refresh()
        // opened again with a plan waiting: back to its steps
        if (this.plan) requestAnimationFrame(() => this.bringUp())
      }
      if (what === 'project' || what === 'tool') this.render()
      if (what === 'play' || what === 'media' || what === 'playhead') this.renderGhost()
    })
    void this.refresh()
  }

  private async refresh(): Promise<void> {
    this.status = await api.aiStatus()
    if (!this.status.enabled) this.stop()
    this.render()
  }

  private get ctx(): ApplyContext {
    const s = this.store
    return { duration: s.duration, aspect: s.aspect, brand: s.brand, size: s.outputSize, seen: this.seen }
  }

  private digest(): string {
    const s = this.store
    return buildVideoDigest(s.project, { ...s.outputSize, brandFonts: s.brand.fonts.map((f) => f.name) })
  }

  /** The plan can be applied only to the very video it was made for. */
  private get fresh(): boolean {
    return !!this.plan && !this.applied && this.base === this.store.project
  }

  // ---------- asking ----------

  private stop(): void {
    if (!this.busy) return
    this.turn++
    this.busy = false
    void api.aiCancel()
    this.render()
  }

  private get mayLook(): boolean {
    return this.lookTick.checked && this.status?.pictures !== 'no'
  }

  private say(what: string): void {
    this.doing = what
    this.renderAsking()
  }

  /** Finds the moments worth seeing and takes a picture of each (all on this computer). Null when it was stopped. */
  private async gather(turn: number, project: Project): Promise<{ seen: NonNullable<VideoContext['seen']>; jpegs: Uint8Array[]; missed: number } | null> {
    this.say('Looking through the video…')
    const samples: Record<string, Sample[] | undefined> = {}
    for (const media of filesToWatch(project)) {
      samples[media] = (await api.lookChanges({ media, crop: media === 'recording' ? project.crop : null })) ?? undefined
      if (turn !== this.turn) return null
    }
    const out = this.store.outputSize
    const size = sentSize(out.width, out.height, OTHER_PICTURE)
    const { looks, missed } = chooseLooks(project, samples, MOST[this.status?.provider ?? 'custom'])
    const got: Array<Uint8Array | null> = new Array(looks.length).fill(null)
    // what is hidden already is painted black in the pictures by the longer times, to be sure
    const hide = looks.map((l) => hiddenAt(project, l))
    const edges = edgesOf(looks)
    let edge = 0
    const measure = async (): Promise<void> => {
      while (edge < edges.length && turn === this.turn) {
        const { index, clip, from, to } = edges[edge++]
        const recording = clip.kind === 'recording'
        const found = await api.lookEdge({ media: recording ? 'recording' : clip.media, crop: recording ? project.crop : null, from, to })
        tighten(looks, index, found ?? { first: from, last: to })
      }
    }
    await Promise.all([measure(), measure(), measure()])
    if (turn !== this.turn) return null
    let next = 0
    let done = 0
    const work = async (): Promise<void> => {
      while (next < looks.length && turn === this.turn) {
        const i = next++
        const l = looks[i]
        const recording = l.clip.kind === 'recording'
        got[i] = await api.lookPicture({ media: recording ? 'recording' : l.clip.media, still: l.clip.kind === 'image', time: l.source, crop: recording ? project.crop : null, ...size, hide: hide[i] })
        done++
        if (turn === this.turn) this.say(`Taking pictures: ${done} of ${looks.length}`)
      }
    }
    await Promise.all([work(), work(), work()])
    if (turn !== this.turn) return null
    const good = looks.map((_, i) => i).filter((i) => got[i])
    return { seen: { looks: good.map((i) => looks[i]), size }, jpegs: good.map((i) => got[i]!), missed: missed + looks.length - good.length }
  }

  private async ask(): Promise<void> {
    const request = this.input.value.trim()
    if (!request || this.busy || !this.status?.ready) return
    const turn = ++this.turn
    const project = this.store.project
    this.busy = true
    this.doing = 'Thinking…'
    this.error = null
    this.forget()
    this.render()
    const words = { digest: this.digest(), request }
    const send = (more: Pick<AiVideoAsk, 'mayLook' | 'pictures'>): Promise<AiAnswer> =>
      api.aiAsk({ ...words, ...more }).catch(() => ({ ok: false as const, kind: 'bad', error: 'Something went wrong talking to the AI service.' }))
    const mayLook = this.mayLook
    let paid: number | null = 0
    let missed = 0
    let answer: AiAnswer | null = null
    if (!mayLook || !needsEyes(request)) {
      answer = await send({ mayLook })
      if (turn !== this.turn) return
      if (answer.ok) paid = answer.cents
    }
    if (mayLook && (!answer || (answer.ok && answer.raw.look))) {
      const got = await this.gather(turn, project).catch(() => ({ seen: { looks: [], size: { width: 0, height: 0 } }, jpegs: [], missed: 0 }))
      if (!got || turn !== this.turn) return
      if (!got.jpegs.length) answer = { ok: false, kind: 'bad', error: 'No pictures could be taken of this video, so the AI can’t look at it.' }
      else {
        this.seen = got.seen
        missed = got.missed
        this.say(`Looking at ${got.jpegs.length} picture${got.jpegs.length === 1 ? '' : 's'}… this can take a minute or two`)
        answer = await send({ pictures: got.jpegs.map((jpeg, i) => ({ jpeg, caption: lookCaption(i + 1, got.seen.looks[i], got.seen.size) })) })
        if (turn !== this.turn) return
        if (answer.ok) paid = paid === null || answer.cents === null ? null : paid + answer.cents
      }
    }
    this.busy = false
    if (!answer) return
    if (!answer.ok) this.error = { text: answer.error, setup: ['setup', 'key', 'model', 'pictures'].includes(answer.kind) }
    else {
      this.plan = resolveVideoPlan(answer.raw, project, this.ctx)
      if (missed) this.plan.notes.push(`The screen changes so often that ${missed} short moment${missed === 1 ? ' was' : 's were'} not looked at. Watch those parts yourself.`)
      this.base = project
      this.cost = centsText(paid)
      this.root.classList.add('answered')
      const can = doable(this.plan)
      this.chosen = new Set(can.map((s) => s.id))
      this.focus = can.find((s) => s.action.op === 'title' || s.action.op === 'comment')?.id ?? ''
    }
    this.render()
    this.bringUp()
  }

  /** In a short window the answer starts below the edge of the panel: scroll to it, so its steps and Apply are in view. */
  private bringUp(): void {
    const panel = this.root.parentElement
    if (!panel || this.store.tool !== 'ai') return
    const edge = panel.getBoundingClientRect()
    // with hardly any room above the foot, the steps matter more than the plan's heading
    const foot = this.out.querySelector('.plan-foot')?.getBoundingClientRect().height ?? 0
    const from = (panel.clientHeight - foot < 110 && this.out.querySelector('.plan-step')) || this.out
    const act = document.getElementById('ai-apply') ?? document.getElementById('ai-skip') ?? this.out
    // Apply sticks to the bottom, so it is always in view; the steps above it may still be behind it
    const last = [...this.out.querySelectorAll('.plan-step')].pop()
    const hidden = !!last && last.getBoundingClientRect().bottom > edge.bottom - foot
    if (hidden || act.getBoundingClientRect().bottom > edge.bottom) panel.scrollTop += from.getBoundingClientRect().top - edge.top - 4
  }

  private forget(): void {
    this.root.classList.remove('answered')
    this.plan = null
    this.seen = undefined
    this.base = null
    this.applied = null
    this.chosen = new Set()
    this.focus = ''
  }

  private apply(): void {
    if (!this.plan || !this.fresh || !this.chosen.size || cutsEverything(this.store.project, this.plan, this.chosen)) return
    const next = applyVideoPlan(this.store.project, this.plan, this.chosen, this.ctx)
    const steps = groupVideo(this.plan.steps).filter((g) => this.chosen.has(g.steps[0].id)).length
    const hid = this.plan.steps.some((s) => this.chosen.has(s.id) && s.action.op === 'hide')
    this.store.setPlaying(false)
    this.store.edit(() => next, { select: null })
    this.applied = { project: this.store.project, steps, hid }
    this.render()
  }

  // ---------- drawing ----------

  render(): void {
    // applied, and then the video was changed further: that plan is history. Undone: it can be applied again.
    if (this.applied && this.store.project !== this.applied.project) {
      if (this.store.project === this.base) this.applied = null
      else this.forget()
    }
    if (this.store.tool === 'ai') {
      const ready = !!this.status?.ready
      this.input.hidden = !ready
      this.renderTop()
      this.renderAsking()
      this.renderOut()
      this.renderFoot()
    }
    this.renderMarks()
    this.renderGhost()
  }

  private settingsButton(text: string): HTMLElement {
    return button(text, () => void api.aiOpenSettings(), 'primary small', { id: 'ai-setup' })
  }

  private renderTop(): void {
    const st = this.status
    const tip = (t: string): HTMLElement => h('p', { class: 'tip', text: t })
    const kids: HTMLElement[] = [this.head]
    if (!st) kids.push(tip('Checking…'))
    else if (!st.enabled) {
      kids.push(
        tip('Type what you want changed, and get a plan you can look at before anything happens. For example: “cut the long pauses and add a title”.'),
        tip('It is off. It is optional and needs an account key of your own. While it is off, nothing is sent anywhere.'),
        this.settingsButton('Turn it on in Settings')
      )
    } else if (!st.ready) kids.push(tip(`Almost there. ${st.problem}`), this.settingsButton('Finish setting it up'))
    // (once there is a plan, it needs the room more)
    else if (!this.plan) kids.push(tip('Say what you want. You see a plan first; nothing changes until you press Apply.'))
    this.top.replaceChildren(...kids)
  }

  private renderAsking(): void {
    const st = this.status
    this.asking.hidden = !st?.ready
    this.look.hidden = !st?.ready || !!this.plan
    this.jobs.hidden = !st?.ready || !!this.plan || this.busy
    if (!st?.ready) {
      this.examples.hidden = true
      return
    }
    const words = estimateTokens(videoUserText(this.digest(), this.input.value).length)
    const out = this.store.outputSize
    const size = sentSize(out.width, out.height, OTHER_PICTURE)
    const most = MOST[st.provider]
    const plain = costCents(st.provider, st.tier, estimateTokens(videoSystem('ask').length) + words, ANSWER_TOKENS)
    const seeing = costCents(st.provider, st.tier, estimateTokens(videoSystem('seen').length) + words + most * (pictureTokens(size.width, size.height) + 40), SEEN_ANSWER_TOKENS)
    const who = st.label.split(' · ')[0]
    const eyes = this.mayLook && needsEyes(this.input.value)
    this.lookTick.disabled = this.busy || st.pictures === 'no'
    this.lookNote.textContent = st.pictures === 'no'
      ? 'The model you chose can’t see pictures, so it can’t look at your video.'
      : !this.lookTick.checked
        ? 'Let it look at the video. Off: only words are sent, so it can’t hide, zoom in on or point at things.'
        : `Let it look at the video when it needs to. It then sends up to ${most} still pictures to ${who}${seeing === null ? '' : ` (at most ${centsText(seeing).replace('about ', '')} or so)`}.`
    const ask = this.busy
      ? button('Stop', () => this.stop(), 'ghost', { id: 'ai-stop' })
      : button('Ask', () => void this.ask(), 'primary', {
          id: 'ai-ask', disabled: !this.input.value.trim(),
          title: `Sends your request, a description of the project in words and its transcript to ${who}${this.mayLook ? ', and still pictures of the video if it needs to see it' : ''}. Never the video itself or its sound.`
        })
    const more = button('Examples ▾', () => {
      this.examples.hidden = !this.examples.hidden
      more.setAttribute('aria-expanded', String(!this.examples.hidden))
    }, 'ghost', { id: 'ai-examples-fold', 'aria-expanded': String(!this.examples.hidden) })
    this.asking.replaceChildren(ask, more, h('span', { class: 'ask-cost', id: 'ai-cost', text: this.busy ? this.doing : eyes ? `${who}${seeing === null ? '' : ` · up to ${centsText(seeing).replace('about ', '')}`} · sends still pictures` : plain === null ? who : `${who} · ${centsText(plain)}` }))
    const fill = (t: string): void => {
      this.input.value = t
      this.examples.hidden = true
      this.renderAsking()
      this.input.focus()
    }
    this.jobs.replaceChildren(...JOBS.map((j) => button(j.label, () => fill(j.request), 'ghost small', { id: `ai-job-${j.id}`, disabled: !this.mayLook })))
    const ideas = [
      'Cut out the long pauses',
      'Add a title at the start that says “My demo”',
      'Put the words on the video as captions',
      'Cut out the first 3 seconds',
      ...(this.mayLook ? ['Zoom in every time I click something small', 'Put an arrow at each button I press'] : []),
      ...(this.store.project.clips.some((c) => isFloating(c)) ? ['Move my face camera to the top left'] : []),
      'Make the colours a bit warmer'
    ]
    this.examples.replaceChildren(
      ...ideas.map((t) => button(t, () => fill(t), 'ghost wide small'))
    )
  }

  private renderOut(): void {
    const held = this.root.contains(document.activeElement) ? document.activeElement?.id : ''
    const kids: HTMLElement[] = []
    if (this.status?.ready) {
      if (this.error) {
        kids.push(h('div', { class: 'ask-card error', id: 'ai-error' }, h('span', { text: this.error.text }), this.error.setup && button('Open the AI settings', () => void api.aiOpenSettings(), 'ghost small')))
      }
      if (this.applied) {
        kids.push(h('div', { class: 'ask-card done', id: 'ai-done' },
          h('span', { text: `✓ Done: ${this.applied.steps} change${this.applied.steps === 1 ? '' : 's'} made. They are normal pieces now, so you can still move, trim or delete each one.${this.applied.hid ? ' Watch it through before you share it: the AI can miss something private.' : ''}` }),
          button('Undo all of it', () => this.store.undo(), 'ghost small', { id: 'ai-undo' })))
      } else if (this.plan) kids.push(this.planCard(this.plan))
    }
    this.out.replaceChildren(...kids)
    if (held) document.getElementById(held)?.focus()
  }

  private planCard(plan: Plan): HTMLElement {
    const fresh = this.fresh
    const groups = groupVideo(plan.steps)
    const n = groups.filter((g) => this.chosen.has(g.steps[0].id)).length
    const card = h('div', { class: 'ask-card plan', id: 'ai-plan' },
      h('div', { class: 'plan-head' }, h('b', { text: 'Plan' }), h('span', { class: 'muted', text: `${groups.length} step${groups.length === 1 ? '' : 's'}` })))
    // the steps come first: they are what is being agreed to
    for (const g of groups) card.append(this.stepRow(g.steps, g.title, fresh))
    if (plan.summary) card.append(h('p', { class: 'tip', id: 'ai-summary', text: plan.summary }))
    if (plan.steps.some((s) => s.action.op === 'hide')) card.append(h('p', { class: 'tip', id: 'ai-check', text: 'Watch the video before you share it: the AI can miss something private.' }))
    if (plan.notes.length) card.append(h('div', { class: 'plan-notes', id: 'ai-notes' }, h('b', { text: 'Not in the plan' }), ...plan.notes.map((t) => h('span', { text: t }))))

    const row = h('div', { class: 'ask-row' })
    const foot = h('div', { class: 'plan-foot' })
    const skip = button(plan.steps.length ? 'Skip' : 'Close', () => {
      this.forget()
      this.render()
    }, 'ghost', { id: 'ai-skip' })
    if (!fresh) {
      foot.append(h('p', { class: 'tip warn', id: 'ai-stale', text: 'The video has changed since this plan was made, so it no longer fits.' }))
      row.append(button('Ask again', () => void this.ask(), 'primary', { id: 'ai-again', disabled: !this.input.value.trim() }), skip)
    } else if (!plan.steps.length) {
      foot.append(h('p', { class: 'tip', text: 'There is nothing to change.' }))
      row.append(skip)
    } else {
      const gone = cutsEverything(this.store.project, plan, this.chosen)
      const now = clockText(finishedLength(this.store.project))
      const { speed } = this.store.project
      const then = gone ? '0:00' : clockText(lengthAfter(this.store.project, plan, this.chosen, this.ctx))
      foot.append(
        gone
          ? h('p', { class: 'tip warn', id: 'ai-length', text: 'Together these cuts would remove the whole video. Untick one of them.' })
          : h('p', { class: 'tip plan-length', id: 'ai-length' }, 'Length ', h('b', { text: now === then ? `stays ${now}` : `${now} → ${then}` }), speed === 1 ? '' : ` at ${speed}× speed`, h('span', { class: 'undo-note', text: ' · Undo brings it all back' }))
      )
      row.append(button(`Apply ${n}`, () => this.apply(), 'primary', { id: 'ai-apply', disabled: !n || gone }), skip)
    }
    if (this.cost.includes('¢') || this.cost.includes('$')) card.append(h('span', { class: 'ask-cost', id: 'ai-paid', text: `This question cost ${this.cost}.` }))
    foot.append(row)
    card.append(foot)
    return card
  }

  private stepRow(all: PlanStep[], title: string, fresh: boolean): HTMLElement {
    const s = all.find((x) => x.id === this.focus) ?? all[0]
    const id = all[0].id
    const on = this.chosen.has(s.id)
    const tick = h('input', { type: 'checkbox', id: `ai-${id}`, checked: on, disabled: !!s.needs || !fresh, 'aria-label': title })
    tick.addEventListener('change', () => {
      for (const x of all) tick.checked ? this.chosen.add(x.id) : this.chosen.delete(x.id)
      this.render()
    })
    const text = h('div', { class: 'plan-text' },
      h('button', { type: 'button', class: 'plan-title', id: `ai-see-${id}`, title: all.length > 1 ? 'Show me where (click again for the next one)' : 'Show me where', disabled: !fresh || !!s.needs, onClick: () => this.show(all.length > 1 ? all[(all.findIndex((x) => x.id === this.focus) + 1) % all.length] : s) }, title),
      s.detail && h('span', { class: 'muted', text: s.detail }),
      s.needs && h('span', { class: 'needs', text: s.needs }),
      s.needs && (s.action.op === 'captions' || s.action.op === 'cut_pauses' || s.action.op === 'cut_ums') && button('Open the Transcript tool', () => this.store.setTool('transcript'), 'ghost small'))
    return h('div', { class: `plan-step${s.needs ? ' off' : ''}${this.focus === s.id ? ' focus' : ''}`, 'data-op': s.action.op }, tick, text)
  }

  private renderFoot(): void {
    const st = this.status
    if (!st?.enabled) return this.foot.replaceChildren()
    this.foot.replaceChildren(
      h('button', { type: 'button', class: 'fold-head', id: 'ai-settings', title: 'Opens Settings in the main window', onClick: () => void api.aiOpenSettings() },
        h('span', { class: 'fold-title', text: 'AI settings' }), h('span', { class: 'fold-sum', text: `${st.label.split(' · ')[0]} ↗` })),
      ...(st.report ? [button('Report an answer that is wrong or offensive', () => void api.aiReport(), 'ai-report', { id: 'ai-report' })] : [])
    )
  }

  // ---------- showing what a plan would do ----------

  /** When a step happens, in the video as it is now. */
  private when(s: PlanStep): { from: number; to: number } | null {
    const a = s.action as VideoAction
    if (a.op === 'title') {
      const from = a.at === 'end' ? totalDuration(this.store.project) : 0
      return { from, to: from + a.seconds }
    }
    if (a.op === 'comment') return { from: a.at, to: Math.min(this.store.duration, a.at + a.seconds) }
    if (a.op === 'split') return { from: a.at, to: a.at }
    if (a.op === 'hide') return { from: a.windows[0][0], to: a.windows[0][1] }
    if (isMarking(a)) return { from: a.from, to: a.to }
    return s.spans?.length ? { from: s.spans[0][0], to: s.spans[0][1] } : null
  }

  private show(s: PlanStep): void {
    this.focus = s.id
    const at = this.when(s)
    if (at) {
      this.store.setPlaying(false)
      // a moment in, where the thing itself is on screen
      this.store.seek(isMarking(s.action) ? Math.min(at.from + 0.6, (at.from + at.to) / 2) : at.from)
      this.reveal(this.store.playhead)
    }
    this.render()
  }

  private get showing(): boolean {
    return this.store.tool === 'ai' && this.store.drawerOpen && this.fresh && !!this.status?.ready
  }

  private renderMarks(): void {
    const marks: PlanMark[] = []
    if (this.plan && this.showing) {
      const steps = this.plan.steps.filter((s) => this.chosen.has(s.id))
      for (const [from, to] of mergeSpans(steps.flatMap((s) => s.spans ?? []))) marks.push({ kind: 'cut', from, to, label: '' })
      for (const s of steps) {
        const a = s.action as VideoAction
        if (a.op === 'title' || a.op === 'comment') marks.push({ kind: a.op, ...this.when(s)!, label: a.text })
        else if (a.op === 'hide') for (const [from, to] of a.windows) marks.push({ kind: 'comment', from, to, label: s.tag ?? '' })
        else if (isMarking(a)) marks.push({ kind: 'comment', from: a.from, to: a.to, label: s.tag ?? '' })
      }
    }
    if (JSON.stringify(marks) !== JSON.stringify(this.store.marks)) this.store.setMarks(marks)
    const cut = marks.some((m) => m.kind === 'cut')
    const added = marks.some((m) => m.kind !== 'cut')
    this.legend.hidden = !marks.length
    this.hint.hidden = !!marks.length
    this.legend.replaceChildren(...(cut ? [h('i', { class: 'key cut' }), 'cut by the plan'] : []), ...(added ? [h('i', { class: 'key new' }), 'added by the plan'] : []))
  }

  /** A title or comment from the plan, drawn over the picture with a dashed edge until it is applied. */
  private renderGhost(): void {
    const i = this.plan?.steps.findIndex((s) => s.id === this.focus && this.chosen.has(s.id)) ?? -1
    const a = i >= 0 ? (this.plan!.steps[i].action as VideoAction) : null
    if (!this.showing || this.store.playing || !a || (a.op !== 'title' && a.op !== 'comment')) return this.renderPlaces()
    this.ghost.hidden = false
    this.ghost.className = `ai-ghost ${a.op}`
    this.ghost.replaceChildren(
      h('div', { class: 'ghost-box' }, h('b', { text: a.text }), a.op === 'title' && a.subtitle && h('span', { text: a.subtitle })),
      h('span', { class: 'ghost-note', text: `preview of step ${i + 1} · not applied yet` })
    )
  }

  /** What the ticked steps would put on the picture at this moment, as dashed markers. */
  private renderPlaces(): void {
    const t = this.store.playhead
    const now = !this.showing || this.store.playing ? [] : (this.plan?.steps ?? []).filter((s) => {
      const a = s.action
      if (!this.chosen.has(s.id) || !isMarking(a)) return false
      return a.op === 'hide' ? a.windows.some(([x, y]) => t >= x && t < y) : t >= a.from && t < a.to
    })
    this.ghost.hidden = !now.length
    if (!now.length) return
    this.ghost.className = 'ai-ghost marks'
    const pc = (n: number): string => `${n * 100}%`
    this.ghost.replaceChildren(...now.flatMap((s): Element[] => {
      const a = s.action
      if (!isMarking(a)) return []
      const m = h('div', { class: `ai-mark ${a.op === 'hide' ? 'blur' : a.op === 'point' ? 'arrow' : a.op}` }, h('span', { text: s.tag ?? '' }))
      if (a.op === 'step') Object.assign(m.style, { left: pc(a.x), top: pc(a.y) })
      else if (a.op === 'point') {
        Object.assign(m.style, { left: pc(a.x1), top: pc(a.y1) })
        const NS = 'http://www.w3.org/2000/svg'
        const svg = document.createElementNS(NS, 'svg')
        svg.setAttribute('viewBox', '0 0 100 100')
        svg.setAttribute('preserveAspectRatio', 'none')
        const line = document.createElementNS(NS, 'line')
        for (const [k, v] of Object.entries({ x1: a.x1 * 100, y1: a.y1 * 100, x2: a.x2 * 100, y2: a.y2 * 100, stroke: '#ef4444', 'stroke-width': 3, 'vector-effect': 'non-scaling-stroke' })) line.setAttribute(k, String(v))
        svg.append(line)
        return [svg, m]
      } else {
        Object.assign(m.style, { left: pc(a.x), top: pc(a.y), width: pc(a.w), height: pc(a.h) })
        if (a.op === 'hide') m.classList.add(a.x > 0.22 ? 'left' : a.x + a.w < 0.78 ? 'right' : 'above')
      }
      return [m]
    }))
  }
}
