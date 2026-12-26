import { spokenLines } from '../../shared/transcript.ts'
import { UPRIGHT, uprightPath, uprightProject, windowShare, type UprightChoice } from '../../shared/upright.ts'
import type { DrawnPicture, PreviewRequest, SaveRequest } from '../../shared/types.ts'
import type { Project } from '../../shared/project.ts'
import { button, h, toggle } from './dom.ts'
import type { Store } from './store.ts'

const api = window.editor

export interface UprightHelp {
  /** The pictures the video maker needs, drawn for the upright picture. */
  draw(p: Project): Promise<DrawnPicture[]>
  /** Runs a job with the "busy" card over everything (with its Cancel). False when something else is going on. */
  busy<T>(title: string, detail: string, job: () => Promise<T>): Promise<T | null>
  name(): string
  /** Opens "Get a link" for a saved video. */
  share(path: string): void
}

/**
 * The upright version for TikTok, Reels and Shorts: two choices, watch it, save it. The edit itself is never changed, and saving this copy
 * doesn't count as having saved the recording.
 */
export class UprightView {
  private readonly video = h('video', { id: 'up-video', controls: true, playsinline: true, hidden: true })
  private readonly blank = h('div', { class: 'up-blank', id: 'up-blank' })
  private readonly status = h('p', { class: 'up-status', id: 'up-status', role: 'status' })
  private readonly choices = h('div', { class: 'up-choices' })
  private readonly watch = button('▶ Watch it first', () => void this.preview(), 'accent', { id: 'up-watch' })
  canShare = false
  private choice: UprightChoice = { follow: true, captions: true }

  constructor(
    private readonly store: Store,
    private readonly root: HTMLElement,
    private readonly behind: HTMLElement,
    private readonly help: UprightHelp
  ) {
    root.replaceChildren(
      h('div', { class: 'up-box' },
        h('div', { class: 'up-screen' }, this.video, this.blank),
        h('div', { class: 'up-side' },
          h('b', { class: 'up-title', text: 'Upright version' }),
          h('p', { class: 'muted', text: 'A tall copy for TikTok, Reels and Shorts. Your edit stays as it is.' }),
          this.choices, this.watch,
          button('Save the upright video', () => void this.save(), 'primary', { id: 'up-save' }),
          this.status,
          h('span', { class: 'spacer' }),
          button('Back to editing', () => this.close(), 'ghost', { id: 'up-close' }))))
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.isOpen && document.getElementById('busy')!.hidden && document.getElementById('share')!.hidden) this.close()
    })
  }

  get isOpen(): boolean {
    return !this.root.hidden
  }

  open(): void {
    this.store.setPlaying(false)
    this.root.hidden = false
    this.behind.inert = true
    this.say('')
    this.forget()
    const p = this.store.project
    const { width, height } = this.store.outputSize
    const wide = windowShare(width, height) < 1
    const words = spokenLines(p).length > 0
    const clicks = uprightPath(p, this.store.duration, windowShare(width, height), true).some((g) => g.a !== 0.5 || g.b !== 0.5)
    const pick = (label: string, key: keyof UprightChoice, can: boolean, why: string): HTMLElement => {
      const row = toggle(label, can && this.choice[key], (on) => {
        this.choice = { ...this.choice, [key]: on }
        this.forget()
      }, `up-${key}`)
      row.querySelector('input')!.disabled = !can
      return h('div', {}, row, ...(can ? [] : [h('p', { class: 'muted small-note', text: why })]))
    }
    this.choices.replaceChildren(
      pick('Follow my clicks', 'follow', wide && clicks, wide ? 'No clicks or zooms in this video, so it shows the middle.' : 'This video is narrow enough to show all of it.'),
      pick('Captions', 'captions', words, 'Make a transcript first (Transcript, on the left), then captions can be added.'))
    this.watch.focus()
  }

  close(): void {
    this.forget()
    this.root.hidden = true
    this.behind.inert = false
    document.getElementById('make-upright')?.focus()
  }

  private say(text: string, bad = false): void {
    this.status.textContent = text
    this.status.classList.toggle('bad', bad)
  }

  /** The copy that was watched no longer is what would be saved. */
  private forget(): void {
    this.video.pause()
    this.video.removeAttribute('src')
    this.video.load()
    this.video.hidden = true
    this.blank.hidden = false
    this.blank.textContent = 'Press “Watch it first” to see it here'
  }

  private async request(): Promise<PreviewRequest> {
    const { width, height } = this.store.outputSize
    const project = uprightProject(this.store.project, this.choice)
    return { project, pictures: await this.help.draw(project), upright: uprightPath(this.store.project, this.store.duration, windowShare(width, height), this.choice.follow) }
  }

  private async preview(): Promise<void> {
    this.say('')
    const res = await this.help.busy('Making the upright version…', 'A small, quick copy to watch.', async () => api.previewFinal(await this.request()))
    if (!res) return
    if (!res.ok || !res.url) return this.say(res.error ?? '', true)
    this.blank.hidden = true
    this.video.hidden = false
    this.video.src = res.url
    void this.video.play().catch(() => undefined)
  }

  private async save(): Promise<void> {
    this.say('')
    this.video.pause()
    const res = await this.help.busy('Making the upright video…', `${UPRIGHT.width} × ${UPRIGHT.height}, ready to post.`, async () => {
      // an ordinary MP4 that every phone plays, whatever the recording is
      const req: SaveRequest = { ...(await this.request()), fileName: `${this.help.name().trim() || 'Recording'} (upright)`, saveAs: false, compatible: true, format: 'mp4' }
      return api.save(req)
    })
    if (!res) return
    if (!res.ok || !res.path) return this.say(res.error ?? '', true)
    const { path } = res
    this.say(`Saved: ${path.split(/[\\/]/).pop()} `)
    this.status.append(button('Show in folder', () => void api.revealPath(path), 'link', { id: 'up-show' }))
    if (this.canShare) this.status.append(button('Get a link', () => this.help.share(path), 'link', { id: 'up-link' }))
  }
}
