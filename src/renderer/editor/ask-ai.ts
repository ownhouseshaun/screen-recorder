import {
  applyVideoPlan, clockText, cutsEverything, doable, finishedLength, lengthAfter, mergeSpans, resolveVideoPlan, type ApplyContext, type Plan, type PlanStep, type VideoAction
} from '../../shared/ai.ts'
import { buildVideoDigest, VIDEO_SYSTEM, videoUserText } from '../../shared/ai-prompt.ts'
import { centsText, costCents, estimateTokens } from '../../shared/ai-providers.ts'
import type { AiStatus } from '../../shared/api.ts'
import { isFloating, totalDuration, type Project } from '../../shared/project.ts'
import { button, h } from './dom.ts'
import type { PlanMark, Store } from './store.ts'

const api = window.editor

/** An answer is short; this many tokens is on the generous side (only for the "about 1¢" next to Ask). */
const ANSWER_TOKENS = 600

/**
 * The "Ask AI" tool. The person says what they want, the app sends the words of the project (never the video) to the service chosen in
 * Settings, and shows the plan that comes back. Nothing changes until Apply, which is one undo step.
 */
export class AskAi {
  readonly root: HTMLElement
  private status: AiStatus | null = null
  private readonly input = h('textarea', { id: 'ai-request', rows: 3, maxlength: 1000, spellcheck: 'true', placeholder: 'For example: cut the long pauses and add a title that says “Quarterly demo”', 'aria-label': 'What should be changed?' })
  private readonly top = h('div', { class: 'ask-part' })
  private readonly asking = h('div', { class: 'ask-row' })
  private readonly examples = h('div', { class: 'wide-list', id: 'ai-examples', hidden: true })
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
  private applied: { project: Project; steps: number } | null = null
  private chosen = new Set<string>()
  private focus = ''

  constructor(
    private readonly store: Store,
    private readonly ghost: HTMLElement,
    private readonly legend: HTMLElement,
    private readonly hint: HTMLElement,
    private readonly reveal: (t: number) => void
  ) {
    this.root = h('div', { class: 'ask', id: 'ask-ai' }, this.top, this.input, this.asking, this.examples, this.out, this.foot)
    this.input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault()
        void this.ask()
      }
    })
    this.input.addEventListener('input', () => this.renderAsking())
    api.onAiChanged(() => void this.refresh())
    store.on((what) => {
      if (what === 'tool' && store.tool === 'ai') void this.refresh()
      if (what === 'project' || what === 'tool') this.render()
      if (what === 'play' || what === 'media') this.renderGhost()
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
    return { duration: s.duration, aspect: s.aspect, brand: s.brand, size: s.outputSize }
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

  private async ask(): Promise<void> {
    const request = this.input.value.trim()
    if (!request || this.busy || !this.status?.ready) return
    const turn = ++this.turn
    const project = this.store.project
    const ctx = this.ctx
    this.busy = true
    this.error = null
    this.forget()
    this.render()
    const answer = await api.aiAsk({ digest: this.digest(), request }).catch(() => ({ ok: false as const, kind: 'bad', error: 'Something went wrong talking to the AI service.' }))
    if (turn !== this.turn) return
    this.busy = false
    if (!answer.ok) this.error = { text: answer.error, setup: ['setup', 'key', 'model'].includes(answer.kind) }
    else {
      this.plan = resolveVideoPlan(answer.raw, project, ctx)
      this.base = project
      this.cost = answer.cost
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
    if (act.getBoundingClientRect().bottom > edge.bottom) panel.scrollTop += from.getBoundingClientRect().top - edge.top - 4
  }

  private forget(): void {
    this.plan = null
    this.base = null
    this.applied = null
    this.chosen = new Set()
    this.focus = ''
  }

  private apply(): void {
    if (!this.plan || !this.fresh || !this.chosen.size || cutsEverything(this.store.project, this.plan, this.chosen)) return
    const next = applyVideoPlan(this.store.project, this.plan, this.chosen, this.ctx)
    const steps = this.chosen.size
    this.store.setPlaying(false)
    this.store.edit(() => next, { select: null })
    this.applied = { project: this.store.project, steps }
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
    const kids: HTMLElement[] = [h('h2', { class: 'drawer-title', text: 'Ask AI' })]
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
    if (!st?.ready) {
      this.examples.hidden = true
      return
    }
    const words = VIDEO_SYSTEM.length + videoUserText(this.digest(), this.input.value).length
    const cents = costCents(st.provider, st.tier, estimateTokens(words), ANSWER_TOKENS)
    const who = st.label.split(' · ')[0]
    const ask = this.busy
      ? button('Stop', () => this.stop(), 'ghost', { id: 'ai-stop' })
      : button('Ask', () => void this.ask(), 'primary', {
          id: 'ai-ask', disabled: !this.input.value.trim(),
          title: `Sends your request, a description of the project in words and its transcript to ${who}. Never the video or its sound.`
        })
    const more = button('Examples ▾', () => {
      this.examples.hidden = !this.examples.hidden
      more.setAttribute('aria-expanded', String(!this.examples.hidden))
    }, 'ghost', { id: 'ai-examples-fold', 'aria-expanded': String(!this.examples.hidden) })
    this.asking.replaceChildren(ask, more, h('span', { class: 'ask-cost', id: 'ai-cost', text: this.busy ? 'Thinking…' : cents === null ? who : `${who} · ${centsText(cents)}` }))
    const ideas = [
      'Cut out the long pauses',
      'Add a title at the start that says “My demo”',
      'Put the words on the video as captions',
      'Cut out the first 3 seconds',
      ...(this.store.project.clips.some((c) => isFloating(c)) ? ['Move my face camera to the top left'] : []),
      'Make the colours a bit warmer'
    ]
    this.examples.replaceChildren(
      ...ideas.map((t) => button(t, () => {
        this.input.value = t
        this.examples.hidden = true
        this.renderAsking()
        this.input.focus()
      }, 'ghost wide small'))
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
          h('span', { text: `✓ Done: ${this.applied.steps} change${this.applied.steps === 1 ? '' : 's'} made. They are normal pieces now, so you can still move, trim or delete each one.` }),
          button('Undo all of it', () => this.store.undo(), 'ghost small', { id: 'ai-undo' })))
      } else if (this.plan) kids.push(this.planCard(this.plan))
    }
    this.out.replaceChildren(...kids)
    if (held) document.getElementById(held)?.focus()
  }

  private planCard(plan: Plan): HTMLElement {
    const fresh = this.fresh
    const n = this.chosen.size
    const card = h('div', { class: 'ask-card plan', id: 'ai-plan' },
      h('div', { class: 'plan-head' }, h('b', { text: 'Plan' }), h('span', { class: 'muted', text: `${plan.steps.length} step${plan.steps.length === 1 ? '' : 's'}` })))
    if (plan.summary) card.append(h('p', { class: 'tip', id: 'ai-summary', text: plan.summary }))
    for (const s of plan.steps) card.append(this.stepRow(s, fresh))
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
      const then = gone ? '0:00' : clockText(lengthAfter(this.store.project, plan, this.chosen, this.ctx))
      foot.append(
        gone
          ? h('p', { class: 'tip warn', id: 'ai-length', text: 'Together these cuts would remove the whole video. Untick one of them.' })
          : h('p', { class: 'tip plan-length', id: 'ai-length' }, 'Length ', h('b', { text: now === then ? `stays ${now}` : `${now} → ${then}` }), h('span', { class: 'undo-note', text: ' · Undo brings it all back' }))
      )
      row.append(button(`Apply ${n}`, () => this.apply(), 'primary', { id: 'ai-apply', disabled: !n || gone }), skip)
    }
    if (this.cost.includes('¢') || this.cost.includes('$')) card.append(h('span', { class: 'ask-cost', id: 'ai-paid', text: `This question cost ${this.cost}.` }))
    foot.append(row)
    card.append(foot)
    return card
  }

  private stepRow(s: PlanStep, fresh: boolean): HTMLElement {
    const on = this.chosen.has(s.id)
    const tick = h('input', { type: 'checkbox', id: `ai-${s.id}`, checked: on, disabled: !!s.needs || !fresh, 'aria-label': s.title })
    tick.addEventListener('change', () => {
      if (tick.checked) this.chosen.add(s.id)
      else this.chosen.delete(s.id)
      this.render()
    })
    const text = h('div', { class: 'plan-text' },
      h('button', { type: 'button', class: 'plan-title', id: `ai-see-${s.id}`, title: 'Show me where', disabled: !fresh || !!s.needs, onClick: () => this.show(s) }, s.title),
      s.detail && h('span', { class: 'muted', text: s.detail }),
      s.needs && h('span', { class: 'needs', text: s.needs }),
      s.needs && (s.action.op === 'captions' || s.action.op === 'cut_pauses') && button('Open the Transcript tool', () => this.store.setTool('transcript'), 'ghost small'))
    return h('div', { class: `plan-step${s.needs ? ' off' : ''}${this.focus === s.id ? ' focus' : ''}`, 'data-op': s.action.op }, tick, text)
  }

  private renderFoot(): void {
    const st = this.status
    if (!st?.enabled) return this.foot.replaceChildren()
    this.foot.replaceChildren(
      h('button', { type: 'button', class: 'fold-head', id: 'ai-settings', title: 'Opens Settings in the main window', onClick: () => void api.aiOpenSettings() },
        h('span', { class: 'fold-title', text: 'AI settings' }), h('span', { class: 'fold-sum', text: `${st.label.split(' · ')[0]}${st.keySaved ? ' · key saved' : ''} ↗` }))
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
    return s.spans?.length ? { from: s.spans[0][0], to: s.spans[0][1] } : null
  }

  private show(s: PlanStep): void {
    this.focus = s.id
    const at = this.when(s)
    if (at) {
      this.store.setPlaying(false)
      this.store.seek(at.from)
      this.reveal(this.store.playhead)
    }
    this.render()
  }

  private get showing(): boolean {
    return this.store.tool === 'ai' && this.fresh && !!this.status?.ready
  }

  private renderMarks(): void {
    const marks: PlanMark[] = []
    if (this.plan && this.showing) {
      const steps = this.plan.steps.filter((s) => this.chosen.has(s.id))
      for (const [from, to] of mergeSpans(steps.flatMap((s) => s.spans ?? []))) marks.push({ kind: 'cut', from, to, label: '' })
      for (const s of steps) {
        const a = s.action as VideoAction
        if (a.op === 'title' || a.op === 'comment') marks.push({ kind: a.op, ...this.when(s)!, label: a.text })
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
    if (!this.showing || this.store.playing || !a || (a.op !== 'title' && a.op !== 'comment')) {
      this.ghost.hidden = true
      return
    }
    this.ghost.hidden = false
    this.ghost.className = `ai-ghost ${a.op}`
    this.ghost.replaceChildren(
      h('div', { class: 'ghost-box' }, h('b', { text: a.text }), a.op === 'title' && a.subtitle && h('span', { text: a.subtitle })),
      h('span', { class: 'ghost-note', text: `preview of step ${i + 1} · not applied yet` })
    )
  }
}
