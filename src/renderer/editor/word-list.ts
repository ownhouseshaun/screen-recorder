import { clock, correctWords, setSegmentText, transcriptLines, type Line, type LineWord } from '../../shared/transcript.ts'
import { lengthOf, pauseCuts, removeSpans, spansOf, umsIn, type Span } from '../../shared/word-cuts.ts'
import { takenOut } from '../../shared/words.ts'
import { button, h } from './dom.ts'
import type { Store } from './store.ts'

type Mode = 'cut' | 'correct'

const seconds = (n: number): string => (n >= 60 ? clock(n) : `${n.toFixed(1)} s`)

/**
 * The words of the video in the Transcript tool. In "Cut words" they are marked with the mouse and deleted, and that part of the video goes with
 * them; in "Fix spelling" what is written is changed. The rule in both: a word that is no longer in the transcript is no longer in the video.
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
    private readonly note: (text: string) => void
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
      button('Cut from the video', () => this.cut(spans), 'primary small', { id: 'cut-words', title: 'Take these words out of the video (Delete)' })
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

  private onKey(e: KeyboardEvent): void {
    if (this.mode !== 'cut') return
    if ((e.key === 'Delete' || e.key === 'Backspace') && this.marked.length) this.cut(spansOf(this.store.project, this.marked))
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
      // a word that is taken out of the text is taken out of the video too; one that is only written another way is not
      const gone = l.words ? takenOut(l.words, now) : []
      if (gone.length) return this.takeOut(l, now, gone)
      this.store.edit((p) => (l.words ? correctWords(p, l.media, l.segment, l.words.map((w) => w.i), now) : setSegmentText(p, l.media, l.segment, now)), { merge: `tx:${l.segment}` })
    })
    return text
  }

  /** Words were deleted from the text of a line: the rest is corrected, and they go from the video, all as one step. */
  private takeOut(l: Line, now: string, gone: number[]): void {
    const s = this.store
    const words = l.words!
    const spans = spansOf(s.project, gone.map((i) => ({ line: l, word: words[i] })))
    if (lengthOf(spans) > s.duration - 0.3) {
      this.note('That is the whole video. Leave something in it.')
      return this.redraw()
    }
    s.setPlaying(false)
    const some = new Set(gone)
    const kept = words.filter((_, i) => !some.has(i))
    s.edit((p) => removeSpans(kept.length ? correctWords(p, l.media, l.segment, kept.map((w) => w.i), now) : p, spans, this.media()))
    s.seek(Math.min(spans[0][0], s.duration))
    this.note(`${gone.length} word${gone.length === 1 ? '' : 's'} taken out of the video too. Undo brings ${gone.length === 1 ? 'it' : 'them'} back.`)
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
    if (!this.lines.length) return [h('p', { class: 'tip', text: 'Nothing yet: press Transcribe on a sound above and the words appear here.' })]
    const timed = this.lines.some((l) => l.words)
    const cutting = timed && this.mode === 'cut'
    const list = h('div', { class: `tr-lines${cutting ? ' cutting' : ''}`, id: 'tr-lines', tabindex: 0 })
    list.addEventListener('keydown', (e) => this.onKey(e))
    for (const l of this.lines) {
      const shown = cutting ? (l.words ? this.words(l) : h('span', { class: 'ln-words old', text: l.text })) : l.text ? this.correct(l) : null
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
      out.push(h('div', { class: 'segs' }, tab('cut', 'Cut words', 'Mark words and delete them: that part of the video goes too'), tab('correct', 'Fix spelling', 'Change how the words are written. A word you delete is taken out of the video too')))
      if (cutting && this.media().some((m) => !p.transcripts?.[m]?.by)) out.push(h('p', { class: 'tip warn', id: 'tr-redo', text: 'This transcript was made by an earlier version, which often had the words at the wrong moment. Press Redo above before you cut.' }))
      if (cutting) out.push(this.tidying())
    } else out.push(h('p', { class: 'tip', id: 'tr-old', text: 'This transcript was made before words could be cut. Press Redo above to cut the video by its words.' }))
    out.push(list, this.bar)
    out.push(h('p', { class: 'tip', text: cutting ? 'Click a word, or drag over several, and press Delete. That part of the video goes with them; Undo brings it back.' : timed ? 'Click the words to change how they are written (Enter to keep, Esc to undo). A word you delete here is taken out of the video too.' : 'Click a time to jump there. Click the words to correct them (Enter to keep, Esc to undo).' }))
    return out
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
