import { clock, correctWords, hideWords, isOutdated, setSegmentText, transcriptLines, type Line, type LineWord } from '../../shared/transcript.ts'
import { lengthOf, pauseCuts, removeSpans, spansOf, umsIn, type Span } from '../../shared/word-cuts.ts'
import type { Project } from '../../shared/project.ts'
import { isListed, takenOut } from '../../shared/words.ts'
import { button, h } from './dom.ts'
import type { Store } from './store.ts'

type Mode = 'cut' | 'correct'

const seconds = (n: number): string => (n >= 60 ? clock(n) : `${n.toFixed(1)} s`)

/**
 * The words of the video in the Transcript tool. In "Cut words" they are marked with the mouse and deleted; in "Fix spelling" what is written is changed.
 * The owner's rule for both: when words leave the transcript, the person is asked whether they go from the audio too. Only the buttons for all the "ums"
 * and for the pauses do it at once.
 */
export class WordList {
  mode: Mode = 'cut'
  /** What is shown, for marking the line that is heard. */
  lines: Line[] = []
  readonly rows = new Map<string, HTMLElement>()
  private flat: Array<{ line: Line; word: LineWord; el: HTMLElement }> = []
  /** The marked words: from where the person began to where they are now (numbers in `flat`). */
  private from = -1
  private to = -1
  private dragging = false
  private stopAt: (() => void) | null = null
  private readonly bar = h('div', { class: 'cutbar', id: 'cut-bar', hidden: true })
  private list: HTMLElement | null = null
  /** The project the marks belong to: after a change the numbers mean other words. */
  private of: unknown = null

  constructor(
    private readonly store: Store,
    private readonly note: (text: string) => void,
    private readonly again: (media: string) => void
  ) {
    window.addEventListener('pointerup', () => {
      if (this.dragging) this.dragging = false
    })
  }

  private get marked(): Array<{ line: Line; word: LineWord }> {
    if (this.from < 0) return []
    return this.flat.slice(Math.min(this.from, this.to), Math.max(this.from, this.to) + 1)
  }

  private mark(from: number, to: number): void {
    this.from = from
    this.to = to
    const [a, b] = [Math.min(from, to), Math.max(from, to)]
    this.flat.forEach(({ el }, i) => el.classList.toggle('on', from >= 0 && i >= a && i <= b))
    this.paintBar()
  }

  private paintBar(): void {
    const n = this.marked.length
    this.bar.hidden = !n
    if (!n) return
    const spans = spansOf(this.store.project, this.marked)
    this.bar.replaceChildren(
      h('span', { class: 'muted', text: `${n} word${n === 1 ? '' : 's'} · ${seconds(lengthOf(spans))}` }),
      button('▶ Hear', () => this.hear(spans), 'ghost small', { id: 'cut-hear', title: 'Play what would be cut' }),
      button('Delete', () => void this.remove(), 'primary small', { id: 'cut-words', title: 'Delete these words (Del). You are asked about the audio' })
    )
  }

  private hear(spans: Span[]): void {
    const s = this.store
    this.stopAt?.()
    s.seek(spans[0][0])
    s.setPlaying(true)
    const end = spans[spans.length - 1][1]
    const off = s.on((what) => {
      if (what !== 'playhead' || (s.playing && s.playhead < end && s.playhead > spans[0][0] - 1)) return
      this.stopAt?.()
      s.setPlaying(false)
    })
    this.stopAt = () => {
      off()
      this.stopAt = null
    }
  }

  private media(): string[] {
    return [...new Set(this.lines.map((l) => l.media))]
  }

  /** Takes parts out of the video as one step (Undo brings it all back). */
  private cut(spans: Span[], said = ''): void {
    if (!spans.length) return
    const s = this.store
    if (lengthOf(spans) > s.duration - 0.3) return this.note('That is the whole video. Leave something in it.')
    this.stopAt?.()
    s.setPlaying(false)
    const at = spans.reduce((t, [a, b]) => (s.playhead > a ? t - (Math.min(b, s.playhead) - a) : t), s.playhead)
    this.mark(-1, -1)
    s.edit((p) => removeSpans(p, spans, this.media()))
    s.seek(said ? Math.max(0, at) : spans[0][0])
    if (said) this.note(said)
    this.list?.focus({ preventScroll: true })
  }

  private asking: ((answer: 'audio' | 'text' | null) => void) | null = null

  /** Words are about to leave the transcript: out of the audio too? */
  private ask(words: string[], spans: Span[]): Promise<'audio' | 'text' | null> {
    this.asking?.(null)
    const before = document.activeElement as HTMLElement | null
    const what = words.length > 6 ? `${words.slice(0, 5).join(' ')} … ${words[words.length - 1]}` : words.join(' ')
    return new Promise((resolve) => {
      const done = (answer: 'audio' | 'text' | null): void => {
        this.asking = null
        back.remove()
        window.removeEventListener('keydown', keys, true)
        before?.focus?.({ preventScroll: true })
        resolve(answer)
      }
      const yes = button('Yes, from the audio too', () => done('audio'), 'primary', { id: 'ask-audio' })
      const keys = (e: KeyboardEvent): void => {
        // (nothing behind it may hear the keys while it is asked)
        e.stopPropagation()
        if (e.key === 'Escape') {
          e.preventDefault()
          done(null)
        } else if (e.key === 'Delete' || e.key === 'Backspace') e.preventDefault()
      }
      const back = h('div', { class: 'modal', id: 'ask-words', role: 'dialog', 'aria-label': 'Remove from the audio too?' },
        h('div', { class: 'modal-card words-question' },
          h('h2', { text: words.length === 1 ? 'Remove this word from the audio too?' : `Remove these ${words.length} words from the audio too?` }),
          h('p', { class: 'words-asked', text: `“${what}”` }),
          h('p', { class: 'muted', text: `If you say yes, ${seconds(lengthOf(spans))} of the video goes with ${words.length === 1 ? 'it' : 'them'}, so sound and picture stay together. Undo brings it back.` }),
          h('div', { class: 'modal-actions' },
            button('Cancel', () => done(null), 'ghost', { id: 'ask-cancel' }), button('Only from the transcript', () => done('text'), 'ghost', { id: 'ask-text' }), yes)))
      this.asking = done
      window.addEventListener('keydown', keys, true)
      document.querySelector('.editor')!.append(back)
      yes.focus()
    })
  }

  /** Deletes the marked words, from the transcript, and from the video when the person says so. */
  private async remove(): Promise<void> {
    const picked = this.marked
    if (!picked.length) return
    const spans = spansOf(this.store.project, picked)
    const project = this.store.project
    const answer = await this.ask(picked.map((x) => x.word.w), spans)
    if (!answer || this.store.project !== project) return
    if (answer === 'audio') return this.cut(spans)
    this.mark(-1, -1)
    this.store.edit((p) => picked.reduce((q, { line, word }) => hideWords(q, line.media, line.segment, [word.i]), p))
    this.note(`Taken out of the transcript. ${picked.length === 1 ? 'It is' : 'They are'} still in the audio.`)
  }

  private onKey(e: KeyboardEvent): void {
    if (this.mode !== 'cut') return
    if ((e.key === 'Delete' || e.key === 'Backspace') && this.marked.length) void this.remove()
    else if (e.key === 'Escape' && this.marked.length) this.mark(-1, -1)
    else if (e.shiftKey && (e.key === 'ArrowRight' || e.key === 'ArrowLeft') && this.from >= 0) this.mark(this.from, Math.min(this.flat.length - 1, Math.max(0, this.to + (e.key === 'ArrowRight' ? 1 : -1))))
    else if (!((e.key === 'Delete' || e.key === 'Backspace') && this.mode === 'cut')) return
    // (these keys mean something else in the rest of the editor: never delete a piece of the video by them here)
    e.preventDefault()
    e.stopPropagation()
  }

  private words(l: Line): HTMLElement {
    const text = h('span', { class: 'ln-words' })
    for (const word of l.words ?? []) {
      if (!isListed(word)) continue
      const i = this.flat.length
      const el = h('span', { class: `w${word.um ? ' um' : ''}`, text: word.w })
      el.addEventListener('pointerdown', (e) => {
        if (e.button) return
        e.preventDefault()
        this.list?.focus({ preventScroll: true })
        if (e.shiftKey && this.from >= 0) return this.mark(this.from, i)
        // a click on the only marked word takes the mark away again
        if (this.from === i && this.to === i) return this.mark(-1, -1)
        this.dragging = true
        this.mark(i, i)
        this.store.setPlaying(false)
        this.store.seek(word.start)
      })
      el.addEventListener('pointerenter', (e) => {
        if (this.dragging && e.buttons & 1) this.mark(this.from, i)
      })
      this.flat.push({ line: l, word, el })
      text.append(el, ' ')
    }
    return text
  }

  private correct(l: Line): HTMLElement {
    const text = h('span', { class: 'ln-text', contenteditable: 'plaintext-only', spellcheck: 'false', text: l.text })
    let before = l.text
    text.addEventListener('focus', () => { before = text.textContent ?? l.text })
    text.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); text.blur() }
      if (e.key === 'Escape') { text.textContent = before; text.blur() }
      e.stopPropagation()
    })
    text.addEventListener('blur', () => {
      const now = (text.textContent ?? '').replace(/\s+/g, ' ').trim()
      if (now === l.text) return
      // a word that is taken out of the text: from the audio too? (one that is only written another way is just that)
      const gone = l.words ? takenOut(l.words, now) : []
      if (gone.length) return void this.takeOut(l, now, gone)
      this.store.edit((p) => (l.words ? correctWords(p, l.media, l.segment, l.words.map((w) => w.i), now) : setSegmentText(p, l.media, l.segment, now)), { merge: `tx:${l.segment}` })
    })
    return text
  }

  /** Words were deleted from the text of a line. What else was changed there is kept in any case, unless the person thinks better of it. */
  private async takeOut(l: Line, now: string, gone: number[]): Promise<void> {
    const s = this.store
    const words = l.words!
    const spans = spansOf(s.project, gone.map((i) => ({ line: l, word: words[i] })))
    const project = s.project
    const answer = await this.ask(gone.map((i) => words[i].w), spans)
    if (!answer || s.project !== project) return this.redraw()
    const correct = (p: Project): Project => correctWords(p, l.media, l.segment, words.map((w) => w.i), now)
    if (answer === 'text') {
      s.edit(correct)
      return this.note(`Taken out of the transcript. ${gone.length === 1 ? 'It is' : 'They are'} still in the audio.`)
    }
    if (lengthOf(spans) > s.duration - 0.3) {
      this.note('That is the whole video. Leave something in it.')
      return this.redraw()
    }
    s.setPlaying(false)
    s.edit((p) => removeSpans(correct(p), spans, this.media()))
    s.seek(Math.min(spans[0][0], s.duration))
    this.note(`Taken out of the audio and the video too. Undo brings ${gone.length === 1 ? 'it' : 'them'} back.`)
  }

  private redraw: () => void = () => undefined

  /** Draws the list and what goes with it. */
  render(redraw: () => void): HTMLElement[] {
    this.redraw = redraw
    const s = this.store
    const p = s.project
    const top = this.list?.scrollTop ?? 0
    const kept = this.of === p.transcripts && this.from >= 0 && this.lines.length ? [this.from, this.to] : null
    const same = kept && JSON.stringify(this.lines.map((l) => [l.id, l.words?.length])) === JSON.stringify(transcriptLines(p).map((l) => [l.id, l.words?.length]))
    this.of = p.transcripts
    this.lines = transcriptLines(p)
    this.rows.clear()
    this.flat = []
    this.from = this.to = -1
    if (!this.lines.length) return []
    const timed = this.lines.some((l) => l.words)
    const cutting = timed && this.mode === 'cut'
    const list = h('div', { class: `tr-lines${cutting ? ' cutting' : ''}`, id: 'tr-lines', tabindex: 0 })
    list.addEventListener('keydown', (e) => this.onKey(e))
    for (const l of this.lines) {
      const shown = cutting ? (l.words ? (l.words.some(isListed) ? this.words(l) : null) : h('span', { class: 'ln-words old', text: l.text })) : l.text ? this.correct(l) : null
      if (!shown) continue
      const row = h('div', { class: 'ln', 'data-id': l.id }, h('time', { text: clock(l.start), title: 'Jump here', onClick: () => { s.setPlaying(false); s.seek(l.start) } }), shown)
      this.rows.set(l.id, row)
      list.append(row)
    }
    this.list = list
    if (same && kept) this.mark(kept[0], Math.min(kept[1], this.flat.length - 1))
    else this.paintBar()
    requestAnimationFrame(() => (list.scrollTop = top))

    const tab = (mode: Mode, label: string, title: string): HTMLElement =>
      button(label, () => {
        this.mode = mode
        redraw()
      }, `seg${this.mode === mode ? ' on' : ''}`, { id: `tr-mode-${mode}`, title, 'aria-pressed': String(this.mode === mode) })
    const out: HTMLElement[] = []
    if (timed) {
      out.push(h('div', { class: 'segs' }, tab('cut', 'Cut words', 'Mark words and delete them'), tab('correct', 'Fix spelling', 'Change how the words are written')))
      const old = cutting ? this.media().find((m) => isOutdated(p.transcripts?.[m])) : undefined
      if (old) out.push(...this.outdated('tr-redo', 'This transcript was made by an earlier version. Transcribe it again before you cut words: the cuts are much more exact now.', old))
      if (cutting) out.push(this.tidying())
    } else out.push(...this.outdated('tr-old', 'This transcript was made before words could be cut.', this.lines[0].media))
    out.push(list, this.bar)
    out.push(h('p', { class: 'tip', text: cutting ? 'Click a word, or drag over several, and press Delete. You are asked whether they go from the audio too.' : timed ? 'Click the words to change how they are written (Enter to keep, Esc to undo). When you delete a word, you are asked whether it goes from the audio too.' : 'Click a time to jump there. Click the words to correct them (Enter to keep, Esc to undo).' }))
    return out
  }

  /** A transcript that has to be made again first, with the button to do it. */
  private outdated(id: string, why: string, media: string): HTMLElement[] {
    return [h('p', { class: 'tip warn', id, text: why }), button('Transcribe it again', () => this.again(media), 'primary small', { id: `${id}-now` })]
  }

  /** The two buttons for the whole video. */
  private tidying(): HTMLElement {
    const p = this.store.project
    const ums = umsIn(this.lines)
    const umCuts = spansOf(p, ums)
    const pauses = pauseCuts(p, this.lines)
    const label = (what: string, spans: Span[]): string => `${what} · ${seconds(lengthOf(spans))}`
    return h('div', { class: 'tr-tidy' },
      button(ums.length ? label(`Take out ${ums.length === 1 ? 'the “um”' : `${ums.length} “ums”`}`, umCuts) : 'No “ums” found', () => this.cut(umCuts, `${ums.length} “um${ums.length === 1 ? '' : 's'}” taken out. Undo brings ${ums.length === 1 ? 'it' : 'them'} back.`), 'ghost small', {
        id: 'cut-ums', disabled: !ums.length, title: 'Takes every “um” and “uh” out of the video. They are marked in the list, so you can look at them first.'
      }),
      button(pauses.length ? label(`Shorten ${pauses.length === 1 ? 'the long pause' : `${pauses.length} long pauses`}`, pauses) : 'No long pauses', () => this.cut(pauses, `${pauses.length} pause${pauses.length === 1 ? '' : 's'} shortened. Undo brings ${pauses.length === 1 ? 'it' : 'them'} back.`), 'ghost small', {
        id: 'cut-pauses', disabled: !pauses.length, title: 'Shortens every pause of more than a second between words. A pause in which you click on something stays.'
      }))
  }
}
