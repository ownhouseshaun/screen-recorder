import {
  applyVideoPlan, clockText, cutsEverything, doable, finishedLength, groupVideo, isMarking, lengthAfter, mergeSpans, OTHER_PICTURE, pictureTokens, resolveVideoPlan, sentSize,
  type ApplyContext, type Plan, type PlanStep, type VideoAction, type VideoContext
} from '../../shared/ai.ts'
import { boxFor, fileOf, isMore, placeAt, type MoreAction, type Ready } from '../../shared/ai-more.ts'
import type { AddedFile } from '../../shared/ai-names.ts'
import { chooseLooks, edgesOf, filesToWatch, hiddenAt, tighten, type Sample } from '../../shared/ai-look.ts'
import { aboutWhatIsThere, buildVideoDigest, JOBS, lookCaption, needsEyes, videoSystem, videoUserText } from '../../shared/ai-prompt.ts'
import { centsText, costCents, estimateTokens } from '../../shared/ai-providers.ts'
import type { AiAnswer, AiStatus, AiVideoAsk } from '../../shared/api.ts'
import { clipBoxHeight, isFloating, totalDuration, voiceMedia, type Project } from '../../shared/project.ts'
import type { MediaInfo } from '../../shared/types.ts'
import type { Actions } from './actions.ts'
import { SYSTEM_FONTS } from './defaults.ts'
import { spokenLines } from '../../shared/transcript.ts'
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
  private readonly input = h('textarea', { id: 'ai-request', rows: 3, maxlength: 1000, spellcheck: 'true', placeholder: 'For example: cut the long pauses, add a title that says “Quarterly demo” and put music under it', 'aria-label': 'What should be changed?' })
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
  private applied: { project: Project; steps: number; hid: boolean; /** Steps that turned out not to be possible, and why. */ lost: string[] } | null = null
  private chosen = new Set<string>()
  private focus = ''
  /** What is being got ready for a step ("s2"): a picture that is made, or a transcript; and what went wrong with it. */
  private getting: { id: string; text: string; turn: number } | null = null
  private failed = new Map<string, string>()
  /** Apply was pressed, and something has to be worked out first. */
  private preparing = ''

  constructor(
    private readonly store: Store,
    private readonly actions: Actions,
    private readonly ghost: HTMLElement,
    private readonly legend: HTMLElement,
    private readonly hint: HTMLElement,
    private readonly reveal: (t: number) => void,
    private readonly open: (what: 'upright' | 'guide') => void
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
    return {
      duration: s.duration, aspect: s.aspect, brand: s.brand, size: s.outputSize, seen: this.seen, files: this.files, fonts: [...SYSTEM_FONTS.map(([id]) => id), ...s.brand.fonts.map((f) => f.name)],
      ...(this.status?.maker ? {} : { noPictures: this.status?.noMaker || 'No service that makes pictures is set up.' })
    }
  }

  /** The files the person added to this video, or had made for it. */
  private get files(): AddedFile[] {
    return [...this.store.media.values()].filter((m) => /^m\d+$/.test(m.id) && !/^Frame at /.test(m.name)).map(({ id, name, kind, duration, width, height, hasAudio }) => ({ id, name, kind, duration, width, height, hasAudio }))
  }

  private digest(): string {
    const s = this.store
    return buildVideoDigest(s.project, { ...s.outputSize, brandFonts: s.brand.fonts.map((f) => f.name), files: this.files })
  }

  /** The plan can be applied only to the very video it was made for. */
  private get fresh(): boolean {
    return !!this.plan && !this.applied && this.base === this.store.project
  }

  // ---------- asking ----------

  private stop(): void {
    if (!this.busy && !this.getting && !this.preparing) return
    this.turn++
    this.busy = false
    if (this.getting && this.actions.job) this.actions.cancelTranscribe()
    if (this.preparing) this.actions.stopCleaning()
    this.getting = null
    this.preparing = ''
    void api.aiCancel()
    this.render()
  }

  // ---------- what a step still needs: a new picture, a file, or the transcript ----------

  private step(id: string): PlanStep | undefined {
    return this.plan?.steps.find((s) => s.id === id)
  }

  /** The step has what it needed: it can be ticked, and is. */
  private give(s: PlanStep, m: MediaInfo): void {
    this.actions.know([m])
    s.file = { id: m.id, name: m.name, kind: m.kind, duration: m.duration, width: m.width, height: m.height, hasAudio: m.hasAudio }
    delete s.needs
    this.failed.delete(s.id)
    this.chosen.add(s.id)
    this.focus = s.id
  }

  /** Has the picture of a step made. This is the only thing that costs money besides Ask, so it has a button of its own. */
  private async makePicture(id: string): Promise<void> {
    const s = this.step(id)
    if (!s || s.action.op !== 'picture' || this.getting || this.busy || !this.fresh) return
    const a = s.action
    const turn = ++this.turn
    this.failed.delete(id)
    this.getting = { id, text: `${this.status?.maker ?? 'The service'} is drawing… this can take a minute`, turn }
    this.render()
    const aspect = 'full' in a.size && a.shape !== 'square' ? this.store.aspect : a.shape === 'wide' ? 16 / 9 : a.shape === 'tall' ? 9 / 16 : 1
    const r = await api.makePicture({ prompt: a.prompt, aspect }).catch(() => ({ error: 'Something went wrong while the picture was made.' }))
    if (turn !== this.turn) return
    this.getting = null
    if ('error' in r) this.failed.set(id, r.error)
    else {
      this.give(s, r.info)
      this.paidFor.set(id, r.cost)
      this.show(s)
    }
    this.render()
  }

  /** What each picture cost, in words ('' when the service doesn't say). */
  private readonly paidFor = new Map<string, string>()

  private async pickFile(id: string, kind: 'music' | 'clip'): Promise<void> {
    const plan = this.plan
    const [m] = await api.pickMedia(kind)
    const s = this.step(id)
    if (!m || !s || this.plan !== plan) return
    if (kind === 'clip' && m.kind === 'audio') return
    this.give(s, m)
    this.render()
  }

  /** Writes down what is said (on this computer), and asks the same question again: now the AI can read the words. */
  private async makeTranscript(id: string): Promise<void> {
    if (this.getting || this.busy || this.actions.job) return
    const request = this.input.value
    const turn = ++this.turn
    const media = voiceMedia(this.store.project)
    this.getting = { id, text: 'Listening…', turn }
    this.render()
    const watch = window.setInterval(() => {
      const j = this.actions.job
      if (!j || !this.getting) return
      this.getting.text = j.phase === 'model' ? `Getting the speech model (once): ${Math.round(j.percent)}%` : `Writing down what is said: ${Math.round(j.percent)}%`
      const line = document.getElementById(`ai-getting-${id}`)
      if (line) line.textContent = this.getting.text
    }, 300)
    let said = ''
    const note = this.actions.onNote
    this.actions.onNote = (t) => {
      said = t
      note(t)
    }
    for (const m of media.length ? media : ['recording']) if (turn === this.turn) await this.actions.transcribe(m)
    this.actions.onNote = note
    window.clearInterval(watch)
    if (turn !== this.turn) return
    this.getting = null
    if (spokenLines(this.store.project).length) {
      this.input.value = request
      return this.ask()
    }
    this.failed.set(id, said || 'No speech was found in this video.')
    this.render()
  }

  /** Works out what the ticked steps need before they can be carried out: the stills of a freeze, and the sound without its noise. Null: stopped, or the video changed. */
  private async prepare(plan: Plan, chosen: PlanStep[]): Promise<Ready | null> {
    const project = this.store.project
    const turn = ++this.turn
    const ready: Ready = { stills: {}, clean: [] }
    const crop = chosen.map((s) => s.action).find((a): a is Extract<MoreAction, { op: 'crop' }> => a.op === 'crop')
    const tell = (text: string): void => {
      this.preparing = text
      this.render()
    }
    for (const s of chosen) {
      const a = s.action
      if (a.op === 'freeze') {
        tell('Taking the picture to hold…')
        const got = await api.grabFrame({ media: a.media, time: a.source, crop: a.media === 'recording' ? (crop ? crop.crop : project.crop) : null }).catch(() => ({ error: 'the picture could not be taken.' }))
        if ('error' in got) plan.notes.push(`${s.title}: ${got.error}`)
        else {
          this.actions.know([got])
          ready.stills[s.id] = { media: got.id, name: got.name, width: got.width, height: got.height }
        }
      } else if (a.op === 'noise' && a.how) {
        tell('Taking the noise out…')
        const watch = window.setInterval(() => {
          const c = this.actions.cleaning
          const line = document.getElementById('ai-preparing')
          if (c && line) line.textContent = `Taking the noise out… ${Math.round(c.percent)}%`
        }, 300)
        const got = await this.actions.cleanedCopies(a.media, a.how)
        window.clearInterval(watch)
        if (typeof got === 'string') plan.notes.push(`${s.title}: ${got}`)
        else ready.clean.push(...got)
      }
      if (turn !== this.turn) return null
    }
    this.preparing = ''
    return this.store.project === project && this.plan === plan ? ready : null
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
    if (!request || this.busy || this.getting || this.preparing || !this.status?.ready) return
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
    if (!mayLook || !needsEyes(request) || (this.store.project.overlays.length && aboutWhatIsThere(request))) {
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
    this.failed.clear()
    this.paidFor.clear()
  }

  private async apply(): Promise<void> {
    const plan = this.plan
    if (!plan || !this.fresh || this.preparing || this.getting || !this.chosen.size || cutsEverything(this.store.project, plan, this.chosen)) return
    const chosen = new Set(this.chosen)
    const list = plan.steps.filter((s) => chosen.has(s.id))
    this.store.setPlaying(false)
    // (almost always there is nothing to work out first, and it is done at once)
    const slow = list.some((s) => s.action.op === 'freeze' || (s.action.op === 'noise' && s.action.how))
    const ready: Ready | null = slow ? await this.prepare(plan, list) : { stills: {}, clean: [] }
    if (!ready) {
      this.preparing = ''
      return this.render()
    }
    const next = applyVideoPlan(this.store.project, plan, chosen, { ...this.ctx, ready })
    const lost = list.filter((s) => (s.action.op === 'freeze' && !ready.stills[s.id]) || (s.action.op === 'noise' && s.action.how && !ready.clean.length))
    const steps = groupVideo(plan.steps).filter((g) => chosen.has(g.steps[0].id)).length - lost.length
    const hid = list.some((s) => s.action.op === 'hide')
    this.store.edit(() => next, { select: null })
    this.applied = { project: this.store.project, steps, hid, lost: lost.map((s) => plan.notes.find((t) => t.startsWith(s.title)) ?? s.title) }
    this.render()
    const then = list.map((s) => s.action).find((a): a is Extract<MoreAction, { op: 'open' }> => a.op === 'open')
    if (then) this.open(then.what)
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
        tip('Type what you want, and it does the work: cutting, titles, zooms, music, backgrounds, even new pictures. You look at the plan before anything happens.'),
        tip('It is off. It is optional and needs an account key of your own. While it is off, nothing is sent anywhere.'),
        this.settingsButton('Turn it on in Settings')
      )
    } else if (!st.ready) kids.push(tip(`Almost there. ${st.problem}`), this.settingsButton('Finish setting it up'))
    // (once there is a plan, it needs the room more)
    else if (!this.plan) kids.push(tip('Ask for anything you could do by hand, and for new pictures. You see a plan first; nothing changes until you press Apply.'))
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
          id: 'ai-ask', disabled: !this.input.value.trim() || !!this.getting || !!this.preparing,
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
    this.jobs.replaceChildren(...JOBS.map((j) => button(j.label, () => fill(j.request), 'ghost small', { id: `ai-job-${j.id}`, disabled: j.id !== 'picture' && !this.mayLook })))
    const ideas = [
      'Cut out the long pauses',
      'Add a title at the start that says “My demo”',
      'Put the words on the video as captions',
      'Cut out the first 3 seconds',
      'Make a picture of a rocket taking off and show it for 3 seconds at the start',
      'Put music under it, and make it quieter when I speak',
      'Take the background noise out',
      'Put a blue background round it, with round corners',
      'Play it from 0:10 to 0:20 four times as fast',
      'Hold the last picture for 3 seconds and fade out',
      ...(this.store.project.overlays.some((o) => 'text' in o && !o.caption && !o.keys) ? ['Make all my comments blue'] : []),
      ...(this.mayLook ? ['Zoom in every time I click something small', 'Put an arrow at each button I press'] : []),
      ...(this.store.project.clips.some((c) => isFloating(c)) ? ['Put my face camera at the top left, a bit bigger', 'Show me over the whole picture for the first 5 seconds'] : []),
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
          ...this.applied.lost.map((t) => h('span', { class: 'needs', text: `Not done: ${t}` })),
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
      if (this.preparing) row.append(h('span', { class: 'ask-cost', id: 'ai-preparing', role: 'status', text: this.preparing }), button('Stop', () => this.stop(), 'ghost', { id: 'ai-prepare-stop' }))
      else row.append(button(`Apply ${n}`, () => void this.apply(), 'primary', { id: 'ai-apply', disabled: !n || gone || !!this.getting }), skip)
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
      s.needs && !(s.help === 'picture' && this.status?.maker) && h('span', { class: 'needs', text: s.needs }),
      ...this.helpFor(s, fresh))
    return h('div', { class: `plan-step${s.needs ? ' off' : ''}${this.focus === s.id ? ' focus' : ''}`, 'data-op': s.action.op }, tick, text)
  }

  /** What the person can do right here for a step that isn't ready: have the picture made, choose the file, or have the words written down. */
  private helpFor(s: PlanStep, fresh: boolean): HTMLElement[] {
    const a = s.action
    const failed = this.failed.get(s.id)
    const out: HTMLElement[] = failed ? [h('span', { class: 'needs', id: `ai-failed-${s.id}`, text: failed })] : []
    if (this.getting?.id === s.id) return [h('span', { class: 'plan-busy', id: `ai-getting-${s.id}`, role: 'status', text: this.getting.text }), button('Stop', () => this.stop(), 'ghost small', { id: `ai-getting-stop-${s.id}` })]
    const free = fresh && !this.getting && !this.preparing
    if (a.op === 'picture') {
      const m = s.file && this.store.media.get(s.file.id)
      const cost = this.paidFor.get(s.id)
      const who = this.status?.maker
      if (m) out.push(h('img', { class: 'plan-picture', src: m.url, alt: a.prompt, draggable: 'false' }))
      if (m && cost) out.push(h('span', { class: 'muted', text: `This picture cost ${cost}.` }))
      if (who) {
        out.push(button(m ? 'Make another one' : 'Make the picture', () => void this.makePicture(s.id), m ? 'ghost small' : 'primary small', { id: `ai-make-${s.id}`, disabled: !free }))
        if (!m) out.push(h('span', { class: 'muted', text: `${who[0].toUpperCase()}${who.slice(1)} gets this description, nothing else, and charges your account for each picture (usually a few cents).` }))
      } else if (s.needs) out.push(button('Open the AI settings', () => void api.aiOpenSettings(), 'ghost small'))
    } else if (s.help === 'music' || s.help === 'file') {
      out.push(button(s.file ? 'Choose another file…' : 'Choose the file…', () => void this.pickFile(s.id, s.help === 'music' ? 'music' : 'clip'), s.file ? 'ghost small' : 'primary small', { id: `ai-pick-${s.id}`, disabled: !free }))
      if (s.file) out.push(h('span', { class: 'muted', text: s.file.name }))
    } else if (s.help === 'transcript' && s.needs) {
      const sp = this.actions.speech
      if (!sp) void this.actions.refreshSpeech()
      if (sp && !sp.engine) out.push(button('Open the Transcript tool', () => this.store.setTool('transcript'), 'ghost small'))
      else out.push(button('Make the transcript now', () => void this.makeTranscript(s.id), 'primary small', { id: `ai-words-${s.id}`, disabled: !free || !!this.actions.job }),
        h('span', { class: 'muted', text: `On this computer; then your question is asked again.${sp && !sp.model ? ' The first time it gets a speech model (190 MB).' : ''}` }))
    }
    return out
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
    const D = totalDuration(this.store.project)
    if (a.op === 'title') {
      const from = a.at === 'end' ? D : a.at === 'start' ? 0 : a.at
      return { from, to: from + a.seconds }
    }
    if (isMore(a)) return s.spans?.length ? { from: s.spans[0][0], to: s.spans[0][1] } : this.whenMore(a, D)
    if (a.op === 'comment') return { from: a.at, to: Math.min(this.store.duration, a.at + a.seconds) }
    if (a.op === 'split') return { from: a.at, to: a.at }
    if (a.op === 'hide') return { from: a.windows[0][0], to: a.windows[0][1] }
    if (isMarking(a)) return { from: a.from, to: a.to }
    return s.spans?.length ? { from: s.spans[0][0], to: s.spans[0][1] } : null
  }

  private whenMore(a: MoreAction, D: number): { from: number; to: number } | null {
    const p = this.store.project
    if (a.op === 'picture' || a.op === 'add') return { from: a.at, to: a.at + (a.seconds ?? 3) }
    if (a.op === 'freeze') return { from: a.at, to: a.at + a.seconds }
    if (a.op === 'part_speed') return { from: a.from, to: a.to }
    if (a.op === 'music') return { from: a.from, to: a.to ?? D }
    if ((a.op === 'volume' || a.op === 'window') && a.from !== null && a.to !== null) return { from: a.from, to: a.to }
    if (a.op === 'move' || a.op === 'copy') return { from: a.to, to: a.to + 1 }
    const mark = 'marks' in a && a.marks.length ? p.overlays.find((o) => o.id === a.marks[0]) : undefined
    if (mark) return { from: mark.start, to: mark.end }
    return null
  }

  private show(s: PlanStep): void {
    this.focus = s.id
    const at = this.when(s)
    if (at) {
      this.store.setPlaying(false)
      // a moment in, where the thing itself is on screen
      this.store.seek(isMarking(s.action) || (isMore(s.action) && s.action.op !== 'freeze' && s.action.op !== 'picture' && s.action.op !== 'add') ? Math.min(at.from + 0.6, (at.from + at.to) / 2) : at.from)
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
        else if (a.op === 'picture' || a.op === 'add' || a.op === 'freeze' || a.op === 'music' || a.op === 'part_speed') marks.push({ kind: a.op === 'music' || a.op === 'part_speed' || ('push' in a && !a.push) ? 'comment' : 'title', ...this.when(s)!, label: s.tag ?? '' })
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
    if (this.showing && !this.store.playing && a && (a.op === 'picture' || a.op === 'add') && this.renderPicture(this.plan!.steps[i], i)) return
    if (!this.showing || this.store.playing || !a || (a.op !== 'title' && a.op !== 'comment')) return this.renderPlaces()
    this.ghost.hidden = false
    this.ghost.className = `ai-ghost ${a.op}`
    const box = h('div', { class: 'ghost-box' }, h('b', { text: a.text }), a.op === 'title' && a.subtitle && h('span', { text: a.subtitle }))
    if (a.op === 'comment' && a.as?.spot) {
      const at = placeAt(a.as.spot, 0.2, 0.1)
      Object.assign(box.style, { left: `${(at.x + 0.1) * 100}%`, top: `${(at.y + 0.05) * 100}%` })
    }
    this.ghost.replaceChildren(
      box,
      h('span', { class: 'ghost-note', text: `preview of step ${i + 1} · not applied yet` })
    )
  }

  /** A picture from the plan, where it would stand, while the time is there. */
  private renderPicture(s: PlanStep, i: number): boolean {
    const a = s.action
    if (a.op !== 'picture' && a.op !== 'add') return false
    const f = fileOf(s as Parameters<typeof fileOf>[0], { files: this.files })
    const m = f && this.store.media.get(f.id)
    const at = this.when(s)!
    const t = this.store.playhead
    if (!f || !m || m.kind !== 'image' || t < at.from - 0.02 || t > at.to) return false
    const { box } = boxFor(a.size, f, this.store.aspect)
    const pc = (n: number): string => `${n * 100}%`
    const img = h('img', { class: `ghost-picture${box.w >= 0.999 ? ' full' : ''}`, src: m.url, alt: '' })
    if (box.w < 0.999) Object.assign(img.style, { left: pc(box.x), top: pc(box.y), width: pc(box.w), height: pc(clipBoxHeight({ shape: 'rect', box, width: f.width, height: f.height } as Parameters<typeof clipBoxHeight>[0], this.store.aspect)) })
    this.ghost.hidden = false
    this.ghost.className = 'ai-ghost picture'
    this.ghost.replaceChildren(img, h('span', { class: 'ghost-note', text: `preview of step ${i + 1} · not applied yet` }))
    return true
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
