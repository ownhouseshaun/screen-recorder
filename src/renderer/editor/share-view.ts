import { SHARE_NAMES, type SharedLink, type ShareService, type ShareStatus } from '../../shared/share.ts'
import { button, h } from './dom.ts'

const api = window.editor

/** "Get a link": puts a saved video in the person's own Google Drive or OneDrive and gives the link to it. */
export class ShareView {
  private path = ''
  private status: ShareStatus | null = null
  /** What was shared since the editor was opened, by file: opening this again shows the link and doesn't send the video a second time. */
  private readonly done = new Map<string, SharedLink>()
  private busy = false
  private readonly body = h('div', { class: 'share-body' })

  constructor(
    private readonly root: HTMLElement,
    private readonly behind: () => HTMLElement
  ) {
    root.replaceChildren(h('div', { class: 'share-box' }, this.body))
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.isOpen && !this.busy) this.close()
    })
    api.onShareProgress((p) => {
      const label = this.body.querySelector('#share-step')
      const bar = this.body.querySelector<HTMLElement>('#share-bar i')
      if (label) label.textContent = p.phase === 'signin' ? 'Waiting for you to sign in, in your browser…' : p.phase === 'upload' ? `Sending the video… ${p.percent}%` : 'Making the link…'
      if (bar) bar.style.width = `${p.phase === 'signin' ? 0 : p.percent}%`
    })
  }

  get isOpen(): boolean {
    return !this.root.hidden
  }

  /** Is there any service this copy of the app can use? */
  async offered(): Promise<boolean> {
    this.status = await api.shareStatus().catch(() => null)
    return !!this.status?.services.length
  }

  async open(path: string): Promise<void> {
    this.path = path
    if (!(await this.offered())) return
    this.root.hidden = false
    this.behind().inert = true
    const link = this.done.get(path)
    if (link) this.showLink(link)
    else this.choose()
  }

  close(): void {
    this.root.hidden = true
    this.behind().inert = false
  }

  private show(title: string, ...rest: Array<HTMLElement | string | false>): void {
    this.body.replaceChildren(h('b', { class: 'share-title', text: title }), h('p', { class: 'share-file', text: this.path.split(/[\\/]/).pop() ?? '' }), ...rest.filter((x) => x !== false))
  }

  private choose(problem = ''): void {
    const st = this.status!
    this.show('Get a link',
      problem ? h('p', { class: 'share-bad', id: 'share-error', role: 'alert', text: problem }) : false,
      h('p', { class: 'muted', text: 'The video goes from this computer to your own storage, and anyone you send the link to can watch it. Nothing passes through us.' }),
      ...(st.safe ? st.services.map(({ id, name, connected }) =>
        h('div', { class: 'share-row' },
          button(connected ? `Put it in ${name}` : `Connect ${name}`, () => void this.send(id), 'primary', { id: `share-${id}` }),
          ...(connected ? [button('Disconnect', () => void this.disconnect(id), 'ghost', { id: `share-off-${id}`, title: `Forget the sign-in to ${name} on this computer` })] : []))
      ) : [h('p', { class: 'share-bad', text: 'This computer can’t keep a sign-in safe, so sharing isn’t possible here.' })]),
      st.services.some((s) => !s.connected) && h('p', { class: 'muted small-note', text: 'Connecting opens your browser. You sign in there, once; Screen Snap never sees your password.' }),
      h('div', { class: 'share-end' }, button('Close', () => this.close(), 'ghost', { id: 'share-close' })))
  }

  private async send(service: ShareService): Promise<void> {
    if (this.busy) return
    this.busy = true
    const { path } = this
    this.show(`Putting it in your ${SHARE_NAMES[service]}`,
      h('p', { id: 'share-step', role: 'status', text: 'One moment…' }), h('div', { class: 'tr-progress', id: 'share-bar' }, h('i')),
      h('div', { class: 'share-end' }, button('Cancel', () => void api.cancelShare(), 'ghost', { id: 'share-cancel' })))
    const res = await api.share(service, path).catch(() => ({ ok: false as const, error: 'Something went wrong. Try again.', cancelled: false }))
    this.busy = false
    await this.offered()
    if (res.ok) {
      this.done.set(path, res.link)
      this.showLink(res.link)
    } else this.choose(res.cancelled ? '' : res.error)
  }

  private showLink(link: SharedLink, said = ''): void {
    const where = SHARE_NAMES[link.service]
    const box = h('input', { id: 'share-url', type: 'text', readonly: true, value: link.url, 'aria-label': 'The link' })
    box.addEventListener('focus', () => box.select())
    const note = h('p', { class: 'muted', id: 'share-note', role: 'status', text: said || `The link is copied: paste it in a message. ${link.reach === 'anyone' ? 'Anyone who has it can watch the video.' : 'Your company only allows links for people who work there, so others can’t open it.'}` })
    const undo = async (how: 'unshare' | 'delete', done: string, forget: boolean): Promise<void> => {
      note.textContent = 'One moment…'
      const r = await api.undoShare(link, how)
      if (!r.ok) return void (note.textContent = r.error ?? 'That didn’t work. Try again.')
      if (!forget) return
      this.done.delete(this.path)
      this.show('Link taken back', h('p', { id: 'share-note', role: 'status', text: done }), h('div', { class: 'share-end' }, button('Close', () => this.close(), 'primary', { id: 'share-close' })))
    }
    this.show('Your link is ready',
      h('div', { class: 'share-row' }, box, button('Copy', () => { void api.copyLink(link.url); note.textContent = 'Copied.' }, 'primary', { id: 'share-copy' })),
      note,
      link.service === 'google' && h('p', { class: 'muted small-note', text: 'Google first prepares a new video for watching. For the first few minutes it may only offer to download it.' }),
      h('div', { class: 'share-end' },
        button('Open it', () => void api.openShared(link.url), 'ghost', { id: 'share-open' }),
        button('Stop sharing', () => void undo('unshare', `Nobody can open the link any more. The video is still in your ${where}, in the folder “Screen Snap”.`, true), 'ghost', { id: 'share-stop', title: 'The link stops working; the video stays in your storage' }),
        button('Delete it there', () => void undo('delete', `The video is gone from your ${where}. The one on this computer is still there.`, true), 'ghost', { id: 'share-delete' }),
        h('span', { class: 'spacer' }),
        button('Done', () => this.close(), 'ghost', { id: 'share-close' })))
  }

  private async disconnect(service: ShareService): Promise<void> {
    await api.disconnectShare(service)
    await this.offered()
    this.choose()
  }
}
