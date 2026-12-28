import type { PersonApi } from '../../shared/api.ts'
import { liveSize, type CameraBackground } from '../../shared/cutout.ts'
import { Painter } from './paint.ts'

/**
 * Shows a video of a person in front of another background, while it plays. The canvas always shows a picture together with its own mask; when the computer can't do
 * them all it leaves some out, and never falls behind.
 */
export class LiveCutout {
  private static last = 0
  private readonly who = ++LiveCutout.last
  readonly canvas = document.createElement('canvas')
  private painter: Painter | null = null
  /** The small copy of the picture in which the person is looked for. */
  private pen: OffscreenCanvasRenderingContext2D | null = null
  private look: CameraBackground = { kind: 'none', amount: 55, picture: '' }
  private shown = ''
  private busy = false
  private again = false
  private first = true
  private closed = false
  private ticket = 0
  /** How many pictures were shown, and how long the last one took (ms), for the tests. */
  count = 0
  took = 0
  /** The first picture is there. */
  onFirst: (() => void) | null = null
  /** It can't be done on this computer. */
  onFail: ((why: string) => void) | null = null

  /**
   * `rest`: after a picture it does nothing for this many times as long as that took. `careful`: a recording is running; that comes first, and this only gets what is left over.
   */
  constructor(private readonly api: PersonApi, private readonly video: HTMLVideoElement, private readonly opts: { mirror?: boolean; rest?: number; careful?: boolean } = {}) {
    this.canvas.width = 640
    this.canvas.height = 360
    for (const ev of ['seeked', 'loadeddata', 'playing'] as const) video.addEventListener(ev, this.wake)
    for (const ev of ['seeking', 'emptied'] as const) video.addEventListener(ev, this.jump)
  }

  /** The next picture is from another moment: what was seen until now says nothing about it. */
  private readonly jump = (): void => {
    this.first = true
  }

  private readonly wake = (): void => {
    if (this.look.kind === 'none' || this.closed) return
    this.follow()
    void this.next()
  }

  /** `pictureUrl`: where the picture is loaded from. */
  set(look: CameraBackground, pictureUrl = ''): void {
    const was = this.look.kind
    this.look = look
    if (this.closed || look.kind === 'none') return
    if (look.kind === 'picture' && pictureUrl && pictureUrl !== this.shown) {
      this.shown = pictureUrl
      const image = new Image()
      image.onload = () => {
        if (this.shown !== pictureUrl || !this.start()) return
        this.painter!.setPicture(image, image.naturalWidth, image.naturalHeight)
        void this.next()
      }
      image.src = pictureUrl
    }
    if (was === 'none') this.first = true
    this.wake()
  }

  private start(): boolean {
    try {
      this.painter ??= new Painter(this.canvas, false, !!this.opts.mirror)
      return true
    } catch (e) {
      this.fail(e as Error)
      return false
    }
  }

  private fail(e: Error): void {
    if (this.closed) return
    console.warn('camera background:', e.name, e.message)
    this.close()
    this.onFail?.(e.message)
  }

  /** Every new picture of the video, for as long as it is wanted. */
  private follow(): void {
    const mine = ++this.ticket
    const each = (): void => {
      if (mine !== this.ticket || this.closed || this.look.kind === 'none') return
      void this.next()
      this.video.requestVideoFrameCallback(each)
    }
    this.video.requestVideoFrameCallback(each)
  }

  private async next(): Promise<void> {
    if (this.busy) {
      this.again = true
      return
    }
    if (this.closed || this.look.kind === 'none' || this.video.readyState < 2 || !this.video.videoWidth || !this.start()) return
    this.busy = true
    const t = performance.now()
    let full: ImageBitmap | null = null
    try {
      full = await createImageBitmap(this.video)
      const size = liveSize(full)
      const small = await createImageBitmap(full, { resizeWidth: size.w, resizeHeight: size.h, resizeQuality: 'medium' })
      const first = this.first
      this.first = false
      const mask = await this.api.findPerson(this.who, this.pointsOf(small), size.w, size.h, { first, careful: !!this.opts.careful })
      if (!this.closed) {
        if (!mask) throw new Error('The person can’t be found on this computer.')
        if (this.canvas.width !== full.width || this.canvas.height !== full.height) Object.assign(this.canvas, { width: full.width, height: full.height })
        this.painter!.setMask(mask, size)
        this.painter!.draw(full, this.look)
        this.count++
        this.took = performance.now() - t
        if (!this.canvas.dataset.ready) {
          this.canvas.dataset.ready = '1'
          this.onFirst?.()
        }
      }
    } catch (e) {
      // (a video that is just being changed for another one has no picture for a moment)
      if (!/InvalidState|closed|Stopped/i.test(`${(e as Error).name} ${(e as Error).message}`)) this.fail(e as Error)
    } finally {
      full?.close()
      if (this.opts.rest) await new Promise((r) => setTimeout(r, this.opts.rest! * (performance.now() - t)))
      this.busy = false
    }
    if (this.again) {
      this.again = false
      void this.next()
    }
  }

  /** Its red, green and blue, a byte each. */
  private pointsOf(small: ImageBitmap): Uint8Array {
    const { width: w, height: h } = small
    if (!this.pen || this.pen.canvas.width !== w || this.pen.canvas.height !== h) this.pen = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true })!
    this.pen.drawImage(small, 0, 0)
    small.close()
    const all = this.pen.getImageData(0, 0, w, h).data
    const rgb = new Uint8Array(w * h * 3)
    for (let from = 0, to = 0; from < all.length; from += 4) {
      rgb[to++] = all[from]
      rgb[to++] = all[from + 1]
      rgb[to++] = all[from + 2]
    }
    return rgb
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    this.ticket++
    for (const ev of ['seeked', 'loadeddata', 'playing'] as const) this.video.removeEventListener(ev, this.wake)
    for (const ev of ['seeking', 'emptied'] as const) this.video.removeEventListener(ev, this.jump)
    this.api.personDone(this.who)
    this.painter?.close()
    this.canvas.remove()
  }
}
