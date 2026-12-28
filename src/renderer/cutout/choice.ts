import './choice.css'
import { cleanBackground, OWN_PICTURE, PICTURES, type CameraBackground } from '../../shared/cutout.ts'
import type { OwnPicture, OwnPicturesApi, PersonApi } from '../../shared/api.ts'

const FILES = import.meta.glob('../../../resources/backgrounds/*.webp', { eager: true, query: '?url', import: 'default' }) as Record<string, string>
const fileOf = (id: string): string => FILES[`../../../resources/backgrounds/${id}.webp`] ?? ''

/** A picture somebody chose, as a JPEG no bigger than a screen (the way it is meant to be seen: phones write down which side is up). */
async function toJpeg(file: File): Promise<Uint8Array> {
  const image = await createImageBitmap(file)
  const k = Math.min(1, 1920 / image.width, 1920 / image.height)
  const c = new OffscreenCanvas(Math.max(1, Math.round(image.width * k)), Math.max(1, Math.round(image.height * k)))
  const x = c.getContext('2d')!
  x.fillStyle = '#fff'
  x.fillRect(0, 0, c.width, c.height)
  x.drawImage(image, 0, 0, c.width, c.height)
  image.close()
  return new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg', quality: 0.88 })).arrayBuffer())
}

const node = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag)
  if (className) e.className = className
  if (text) e.textContent = text
  return e
}

const KINDS = [['none', 'As it is'], ['blur', 'Blur'], ['picture', 'Picture']] as const

/** "As it is · Blur · Picture", with what belongs to it. The same on the start screen and in the editor. */
export class BackgroundChoice {
  readonly el = node('div', 'cbg')
  private value: CameraBackground = cleanBackground(null)
  private own: OwnPicture[] = []
  private unseen = false
  private readonly kinds = node('div', 'cbg-kinds')
  private readonly amount = node('div', 'cbg-amount')
  private readonly slider = node('input')
  private readonly pictures = node('div', 'cbg-pictures')
  private readonly note = node('p', 'cbg-note')

  /** `url`: where the chosen picture is loaded from ('' when there is none). */
  constructor(private readonly api: OwnPicturesApi & Pick<PersonApi, 'canFindPerson'>, private readonly change: (v: CameraBackground, url: string, done: boolean) => void, private readonly words: { none: string }) {
    // (what finds the person is a program that isn't there for every computer)
    void api.canFindPerson().then((ok) => {
      if (!ok) this.el.replaceChildren(node('p', 'cbg-note', 'Another background behind you isn’t possible on this computer yet.'))
    })
    this.kinds.setAttribute('role', 'group')
    this.kinds.setAttribute('aria-label', 'Background')
    for (const [kind, name] of KINDS) {
      const b = node('button', '', name)
      b.type = 'button'
      b.dataset.kind = kind
      b.onclick = () => this.pick({ kind })
      this.kinds.append(b)
    }
    Object.assign(this.slider, { type: 'range', min: '1', max: '100', step: '1' })
    this.slider.setAttribute('aria-label', 'How much blur')
    this.slider.oninput = () => this.pick({ amount: Number(this.slider.value) }, false)
    this.slider.onchange = () => this.pick({ amount: Number(this.slider.value) })
    this.amount.append(node('span', '', 'A little'), this.slider, node('span', '', 'A lot'))
    this.el.append(this.kinds, this.amount, this.pictures, this.note)
    this.show()
  }

  /** What is chosen now, from outside. Gives the place of its picture as soon as that is known. */
  async set(raw: unknown): Promise<string> {
    this.value = cleanBackground(raw)
    this.show()
    if (OWN_PICTURE.test(this.value.picture) && !this.own.some((p) => p.id === this.value.picture)) await this.load()
    return this.url()
  }

  async load(): Promise<void> {
    this.own = await this.api.ownPictures(this.value.picture).catch(() => [])
    this.tiles()
    this.show()
  }

  url(): string {
    return this.value.kind !== 'picture' ? '' : fileOf(this.value.picture) || this.own.find((p) => p.id === this.value.picture)?.url || fileOf(PICTURES[0].id)
  }

  private pick(patch: Partial<CameraBackground>, done = true): void {
    this.value = cleanBackground({ ...this.value, ...patch })
    this.show()
    this.change(this.value, this.url(), done)
  }

  private tile(id: string, name: string, url: string, mine: boolean): HTMLElement {
    const t = node('div', 'cbg-tile')
    const b = node('button')
    b.type = 'button'
    b.dataset.picture = id
    b.title = name
    b.setAttribute('aria-label', name)
    b.style.backgroundImage = `url("${url}")`
    b.onclick = () => this.pick({ kind: 'picture', picture: id })
    t.append(b)
    if (mine) {
      const x = node('button', 'cbg-gone', '×')
      x.type = 'button'
      x.title = 'Take this picture off the list'
      x.setAttribute('aria-label', x.title)
      x.onclick = async () => {
        await this.api.removePicture(id)
        this.own = this.own.filter((p) => p.id !== id)
        this.tiles()
        if (this.value.picture === id) this.pick({ picture: PICTURES[0].id })
        else this.show()
      }
      t.append(x)
    }
    return t
  }

  private tiles(): void {
    const add = node('label', 'cbg-add', 'Your own picture')
    const file = node('input')
    file.type = 'file'
    file.accept = 'image/*'
    file.setAttribute('aria-label', 'Choose a picture of your own')
    file.onchange = async () => {
      const f = file.files?.[0]
      if (!f) return
      const id = await toJpeg(f).then((j) => this.api.addPicture(j)).catch(() => null)
      if (!id) {
        this.note.hidden = false
        this.note.textContent = 'That picture can’t be used. Try a JPG or a PNG.'
        file.value = ''
        return
      }
      this.value = { ...this.value, picture: id }
      await this.load()
      this.pick({ kind: 'picture', picture: id })
    }
    add.append(file)
    this.pictures.replaceChildren(...PICTURES.map((p) => this.tile(p.id, p.name, fileOf(p.id), false)), ...this.own.map((p) => this.tile(p.id, 'Your own picture', p.url, true)), add)
  }

  private show(): void {
    const { kind, amount, picture } = this.value
    if (kind === 'picture' && !this.pictures.childElementCount) {
      this.tiles()
      void this.load()
    }
    for (const b of this.kinds.querySelectorAll<HTMLElement>('button')) b.setAttribute('aria-pressed', String(b.dataset.kind === kind))
    this.amount.hidden = kind !== 'blur'
    this.amount.style.display = kind === 'blur' ? '' : 'none'
    if (document.activeElement !== this.slider || Number(this.slider.value) !== amount) this.slider.value = String(amount)
    this.pictures.hidden = kind !== 'picture'
    this.pictures.style.display = kind === 'picture' ? '' : 'none'
    for (const b of this.pictures.querySelectorAll<HTMLElement>('[data-picture]')) b.setAttribute('aria-pressed', String(b.dataset.picture === picture))
    this.note.textContent = kind === 'none' ? this.words.none : this.unseen ? 'This computer can’t show it live. It will be in your finished video.' : ''
    this.note.hidden = !this.note.textContent
  }

  /** The graphics card can't draw it live. For the finished video none is needed, so what was chosen stays. */
  cannotShow(): void {
    this.unseen = true
    this.show()
  }
}
