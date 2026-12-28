import {
  activeClips, cleanLook, envAt, clipEnd, clipPlaysOwnSound, clipVoiceParts, DISSOLVE, isDrawn, isFloating, isFullBox, isNeutralLook, layerOf, lookMatrix,
  overlayAlpha, soundAt, soundMedia, soundOn, pixelGrid, zoomState, trackById, type BlurOverlay, type Clip, type Sound, type Click, type Project
} from '../../shared/project.ts'
import { clickAt, clipClicks } from '../../shared/auto-zoom.ts'
import { drawCard, drawOverlay, drawRing, frameFor, ringSide } from './draw.ts'
import { AHEAD, Delay, inStep, offBy, QUIET, type Place } from './in-step.ts'
import { clampNum, type Store } from './store.ts'
import type { CameraBackground } from '../../shared/cutout.ts'
import { LiveCutout } from '../cutout/live.ts'

interface Els {
  frame: HTMLElement
  layers: HTMLElement
  pips: HTMLElement
  canvas: HTMLCanvasElement
}

interface Node {
  clip: string
  media: string
  el: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement
  /** A flat colour laid over the piece while it fades from (or to) a colour. */
  tint: HTMLElement
  used: number
  /** The camera with another background: drawn over the video it is made from. */
  cut?: LiveCutout
}

const MAX_VIDEO_NODES = 8
/** What is decided holds until the next picture, and then takes one round of the sound to be done (seconds). */
const TICK = 1 / 60
/** With more sounds than this only the ones near the playhead are loaded (a voice that is cut in a hundred places). */
const MAX_SOUNDS = 16

const placeOf = (c: Clip, t: number): Place => ({ from: c.in, length: clipEnd(c) - c.start, speed: c.speed, rel: t - c.start })
const voiceId = (i: number, media: string): string => `track:${i}:${media}`

/**
 * Plays the project on the stage: the clips in order (with cross-fades), the zoom, blur and picture-in-picture, the
 * comments drawn on top, and the music. Time runs from a clock of its own and every picture or sound follows it; only for the
 * voice that is heard it is the other way round, so that nothing of it is missed (see in-step.ts).
 */
export class Player {
  private nodes = new Map<string, Node>()
  private blurNodes = new Map<string, HTMLElement>()
  private sounds = new Map<string, HTMLAudioElement>()
  private last = 0
  private dirty = true
  /** A video has arrived at its place: squares that hide a part of it are drawn again. */
  private repaint = false
  private tickCount = 0
  private readonly delay = new Delay()
  private wasPlaying = false
  /** Where the recording itself is loaded from (a smaller copy when the browser can't decode the original). */
  recordingUrl = ''
  onRecordingError: (() => void) | null = null
  private drawnKey = ''
  /** The colour filters (one per piece with a look), as SVG the pictures point at. */
  private lookDefs: SVGDefsElement | null = null
  private readonly lookNodes = new Map<string, SVGFEColorMatrixElement>()

  constructor(
    private readonly store: Store,
    private readonly els: Els
  ) {
    store.on(() => (this.dirty = true))
    requestAnimationFrame((t) => this.tick(t))
  }

  invalidate(): void {
    this.dirty = true
    this.drawnKey = ''
  }

  toggle(): void {
    const s = this.store
    if (s.playing) return s.setPlaying(false)
    if (s.playhead >= s.duration - 0.02) s.seek(0)
    s.setPlaying(true)
  }

  private urlFor(c: Clip): string {
    if (c.kind === 'recording') return this.recordingUrl
    return this.store.media.get(c.media)?.url ?? ''
  }

  private tick(now: number): void {
    const dt = this.last ? Math.min(0.25, (now - this.last) / 1000) : 0
    this.last = now
    const s = this.store
    if (s.playing !== this.wasPlaying) {
      this.wasPlaying = s.playing
      if (s.playing) this.delay.start()
      else this.delay.stop()
    }
    if (s.playing) {
      this.delay.look()
      if (!this.stalled()) {
        s.playhead = Math.min(s.duration, s.playhead + dt)
        s.playhead = Math.min(s.duration, s.playhead + clampNum(this.voiceOff(), -dt / 2, dt / 2))
        s.emit('playhead')
      }
      if (s.playhead >= s.duration - 1e-3) {
        s.playhead = s.duration
        s.setPlaying(false)
      }
    }
    if (s.playing || this.dirty) {
      this.sync()
      this.paint()
      this.dirty = false
    } else if (this.repaint && this.blurNodes.size) this.paint()
    this.repaint = false
    this.tickCount++
    requestAnimationFrame((t) => this.tick(t))
  }

  /** True while a picture that should be showing is still being loaded or found, so the clock waits for it. */
  private stalled(): boolean {
    const s = this.store
    for (const c of activeClips(s.project, s.playhead)) {
      if (trackById(s.project, c.track)?.hidden) continue
      const n = this.nodes.get(c.id)
      if (n && n.el instanceof HTMLVideoElement && !n.el.error && (n.el.seeking || n.el.readyState < 2)) return true
    }
    return false
  }

  private plain: { of: Project; is: Project } | null = null

  /** The project as it is to be heard: now and then without the noise taken out, to compare. */
  private heard(): Project {
    const p = this.store.project
    if (!this.store.bare || !p.clean) return p
    if (this.plain?.of !== p) this.plain = { of: p, is: { ...p, clean: undefined } }
    return this.plain!.is
  }

  /** How far the voice that is heard is ahead of the clock (negative: behind; it takes a moment to start). The clock goes along with it. */
  private voiceOff(): number {
    const p = this.heard()
    const t = this.store.playhead
    const off = (el: HTMLMediaElement | undefined, place: Place): number | null => {
      if (!el || el.paused || el.seeking || el.ended || el.readyState < 3) return null
      const by = offBy(el.currentTime, place)
      return Math.abs(by) < 0.35 ? by : null
    }
    for (const c of activeClips(p, t)) {
      const el = this.nodes.get(c.id)?.el
      if (!(el instanceof HTMLVideoElement) || !clipPlaysOwnSound(p, c) || !c.volume) continue
      const by = off(el, placeOf(c, t))
      if (by !== null) return by
    }
    for (const [i, v] of clipVoiceParts(p).entries()) {
      if (t < v.start || t >= v.start + v.length || !v.volume) continue
      const by = off(this.sounds.get(voiceId(i, v.media)), { from: v.from, length: v.length, speed: v.speed, rel: t - v.start })
      if (by !== null) return by
    }
    return 0
  }

  // ---------- pieces ----------

  private nodeFor(c: Clip): Node | null {
    let n = this.nodes.get(c.id)
    const url = this.urlFor(c)
    if (n && n.media !== (c.kind === 'recording' ? this.recordingUrl : c.media)) {
      this.dropNode(c.id)
      n = undefined
    }
    if (n) return n
    let el: Node['el']
    if (c.card) el = document.createElement('canvas')
    else if (c.kind === 'image') {
      if (!url) return null
      el = document.createElement('img')
      el.src = url
    } else {
      if (!url) return null
      const v = document.createElement('video')
      v.preload = 'auto'
      v.playsInline = true
      // (the picture of the camera is looked into, to find the person)
      if (c.media === 'camera') v.crossOrigin = 'anonymous'
      v.src = url
      for (const ev of ['seeked', 'loadeddata']) v.addEventListener(ev, () => (this.repaint = true))
      v.addEventListener('error', () => c.kind === 'recording' && this.onRecordingError?.())
      el = v
    }
    el.className = 'layer'
    el.dataset.layer = c.id
    const tint = document.createElement('div')
    tint.className = 'layer-tint'
    ;(isFloating(c) ? this.els.pips : this.els.layers).append(el, tint)
    n = { clip: c.id, media: c.kind === 'recording' ? this.recordingUrl : c.media, el, tint, used: 0 }
    this.nodes.set(c.id, n)
    return n
  }

  private dropNode(id: string): void {
    const n = this.nodes.get(id)
    if (!n) return
    if (n.el instanceof HTMLVideoElement) {
      n.el.pause()
      n.el.removeAttribute('src')
      n.el.load()
    }
    n.cut?.close()
    n.el.remove()
    n.tint.remove()
    this.nodes.delete(id)
  }

  /** Lets go of the videos that were needed longest ago, never of one that is needed now. */
  private trimNodes(now: number): void {
    const videos = [...this.nodes.values()].filter((n) => n.el instanceof HTMLVideoElement)
    const old = videos.filter((n) => n.used !== now).sort((a, b) => a.used - b.used)
    for (const n of old.slice(0, Math.max(0, videos.length - MAX_VIDEO_NODES))) this.dropNode(n.clip)
  }

  /** How visible a piece is at time t because of its fades (1 = not faded at all), and the colour it fades into. */
  private fadeAt(c: Clip, t: number): { amount: number; colour: string } {
    const len = clipEnd(c) - c.start
    let amount = 1
    let colour = c.fadeIn.color
    const din = Math.min(c.fadeIn.dur, len / 2)
    const dout = Math.min(c.fadeOut.dur, len / 2)
    if (din > 0.02 && t < c.start + din) amount = clampNum((t - c.start) / din, 0, 1)
    if (dout > 0.02 && t > clipEnd(c) - dout) {
      const a = clampNum((clipEnd(c) - t) / dout, 0, 1)
      if (a < amount) {
        amount = a
        colour = c.fadeOut.color
      }
    }
    return { amount, colour }
  }

  private sync(): void {
    const s = this.store
    const p = this.heard()
    const t = s.playhead
    const ids = new Set(p.clips.map((c) => c.id))
    for (const id of [...this.nodes.keys()]) if (!ids.has(id)) this.dropNode(id)
    for (const [id, m] of [...this.lookNodes]) if (!ids.has(id)) { m.parentElement?.remove(); this.lookNodes.delete(id) }

    const seq = ++this.tickCount
    const crop = s.cropMode ? null : p.crop
    const showing = new Set(activeClips(p, t).filter((c) => !trackById(p, c.track)?.hidden).map((c) => c.id))
    const next = !s.playing ? [] : p.clips.filter((c) => !showing.has(c.id) && c.start > t && c.start - t < AHEAD && !trackById(p, c.track)?.hidden)
    const coming = new Set(next.sort((a, b) => a.start - b.start).slice(0, MAX_VIDEO_NODES - 3).map((c) => c.id))
    for (const c of p.clips) {
      const live = showing.has(c.id)
      const ahead = coming.has(c.id)
      if (!live && !ahead) {
        const n = this.nodes.get(c.id)
        if (n) {
          n.el.style.display = 'none'
          if (n.cut) n.cut.canvas.style.display = 'none'
          n.tint.style.display = 'none'
          if (n.el instanceof HTMLVideoElement && !n.el.paused) n.el.pause()
        }
        continue
      }
      const n = this.nodeFor(c)
      if (!n) continue
      n.used = seq
      const el = n.el
      const home = isFloating(c) ? this.els.pips : this.els.layers
      if (el.parentElement !== home) home.append(el, n.tint)
      const z = String(layerOf(p, c.track) * 2 + 1)
      el.style.display = live ? '' : 'none'
      el.style.zIndex = z
      const f = this.fadeAt(c, t)
      const dissolve = f.colour === DISSOLVE
      el.style.opacity = String((live && dissolve ? f.amount : 1) * envAt(c.showEnv, t - c.start))
      this.placeNode(el, n.tint, c, crop)
      this.applyLook(el, c)
      this.cutOut(n, c)
      n.tint.style.zIndex = String(layerOf(p, c.track) * 2 + 2)
      n.tint.style.display = live && !dissolve && f.amount < 1 ? '' : 'none'
      if (!dissolve) {
        n.tint.style.background = f.colour
        n.tint.style.opacity = String(1 - f.amount)
      }
      if (el instanceof HTMLCanvasElement && c.card) this.drawCardNode(el, c)
      if (el instanceof HTMLVideoElement) {
        // sound from a track taken out of the recording, or from the camera, is played separately: this one is then off
        el.muted = !clipPlaysOwnSound(p, c) || !!trackById(p, c.track)?.muted
        const volume = clampNum(c.volume * f.amount * envAt(c.volEnv, t - c.start), 0, 1)
        if (s.playing) {
          const step = inStep(placeOf(c, t), { at: el.currentTime, still: el.paused, seeking: el.seeking, free: el.muted || !volume }, this.delay.value + TICK)
          if (step.seek !== null && el.readyState > 0) el.currentTime = clampNum(step.seek, 0, Number.isFinite(el.duration) ? Math.max(0, el.duration - 0.01) : 1e9)
          if (el.playbackRate !== step.rate) el.playbackRate = step.rate
          el.volume = step.heard ? volume : Math.min(volume, QUIET)
          if (step.run && el.paused && t < clipEnd(c) - 0.02) void el.play().catch(() => undefined)
          else if (!step.run && !el.paused) el.pause()
        } else {
          const want = clampNum(c.in + (t - c.start) * c.speed, 0, Number.isFinite(el.duration) ? Math.max(0, el.duration - 0.01) : 1e9)
          if (el.readyState > 0 && Math.abs(el.currentTime - want) > 0.5 / s.fps && !el.seeking) el.currentTime = want
          el.volume = volume
          if (!el.paused) el.pause()
        }
      }
    }
    this.trimNodes(seq)
    this.syncSounds(t)
  }

  /** Colour and brightness of a piece: the same colour matrix the export's filters amount to (see `lookMatrix`). */
  private applyLook(el: Node['el'], c: Clip): void {
    if (isNeutralLook(c.look)) {
      if (el.style.filter) el.style.filter = ''
      return
    }
    if (!this.lookDefs) {
      const NS = 'http://www.w3.org/2000/svg'
      const svg = document.createElementNS(NS, 'svg')
      svg.setAttribute('width', '0')
      svg.setAttribute('height', '0')
      svg.setAttribute('aria-hidden', 'true')
      svg.style.position = 'absolute'
      this.lookDefs = document.createElementNS(NS, 'defs')
      svg.append(this.lookDefs)
      this.els.frame.append(svg)
    }
    const id = `look-${c.id}`
    let m = this.lookNodes.get(c.id)
    if (!m) {
      const NS = 'http://www.w3.org/2000/svg'
      const f = document.createElementNS(NS, 'filter')
      f.id = id
      // the maths is done on the colours as stored (not converted to linear light first), like the export
      f.setAttribute('color-interpolation-filters', 'sRGB')
      f.setAttribute('x', '0')
      f.setAttribute('y', '0')
      f.setAttribute('width', '100%')
      f.setAttribute('height', '100%')
      m = document.createElementNS(NS, 'feColorMatrix')
      m.setAttribute('type', 'matrix')
      f.append(m)
      this.lookDefs.append(f)
      this.lookNodes.set(c.id, m)
    }
    const values = lookMatrix(cleanLook(c.look)).map((n) => n.toFixed(4)).join(' ')
    if (m.getAttribute('values') !== values) m.setAttribute('values', values)
    const want = `url(#${id})`
    if (el.style.filter !== want) el.style.filter = want
  }

  /** Where the picture for behind the camera is loaded from (it is only known after a moment). */
  backgroundUrl = ''
  /** While the slider is being moved: seen at once, and only kept when it is let go. */
  trying: CameraBackground | null = null
  onNoBackground: (() => void) | null = null
  private noBackground = false

  /** The camera with another background: a picture on top of the video, at the same place and in the same shape. The video under it goes on as always (its sound, its time). */
  private cutOut(n: Node, c: Clip): void {
    const look = c.media === 'camera' ? (this.trying ?? this.store.project.cameraBackground) : undefined
    if (!look || look.kind === 'none' || this.noBackground || !(n.el instanceof HTMLVideoElement)) {
      n.cut?.close()
      n.cut = undefined
      return
    }
    if (!n.cut) {
      n.cut = new LiveCutout(window.editor, n.el, { rest: 0.1 })
      n.cut.canvas.className = 'layer cutout'
      n.cut.onFirst = () => (this.dirty = true)
      n.cut.onFail = () => {
        this.noBackground = true
        this.invalidate()
        this.onNoBackground?.()
      }
    }
    const cv = n.cut.canvas
    if (cv.previousSibling !== n.el) n.el.after(cv)
    cv.style.cssText = n.el.style.cssText
    // (until the first one is there the video itself is shown)
    if (cv.dataset.ready) n.el.style.opacity = '0'
    else cv.style.opacity = '0'
    const key = `${look.kind}|${look.amount}|${look.picture}|${this.backgroundUrl}`
    if (cv.dataset.look !== key) {
      cv.dataset.look = key
      n.cut.set(look, this.backgroundUrl)
    }
  }

  private placeNode(el: Node['el'], tint: HTMLElement, c: Clip, crop: { x: number; y: number; width: number; height: number } | null): void {
    const st = el.style
    const full = isFullBox(c.box) || !!c.card
    let rect: { left: string; top: string; width: string; height: string }
    if (full && c.kind === 'recording' && crop) {
      // the cropped part fills the frame; the rest is pushed outside it
      rect = { left: `${(-crop.x / crop.width) * 100}%`, top: `${(-crop.y / crop.height) * 100}%`, width: `${100 / crop.width}%`, height: `${100 / crop.height}%` }
      st.objectFit = 'fill'
    } else if (full) {
      rect = { left: '0', top: '0', width: '100%', height: '100%' }
      st.objectFit = c.card ? 'fill' : 'contain'
    } else {
      // a small window: the picture's own shape, or (the face camera) a square showing its middle, round or rounded
      const square = isFloating(c)
      const aspect = square ? 1 : (c.width || 16) / (c.height || 9)
      rect = { left: `${c.box.x * 100}%`, top: `${c.box.y * 100}%`, width: `${c.box.w * 100}%`, height: 'auto' }
      st.aspectRatio = String(aspect)
      st.objectFit = 'cover'
    }
    Object.assign(st, rect)
    if (full) st.aspectRatio = ''
    const floating = !full && isFloating(c)
    const radius = floating ? (c.shape === 'circle' ? '50%' : c.shape === 'rounded' ? '22%' : '0') : ''
    st.borderRadius = radius
    st.boxSizing = 'border-box'
    // a frame round the window: a thin ring for the shaped ones, an outline for a plain rectangle
    st.border = floating && c.border ? '3px solid #fff' : ''
    st.outline = !full && !floating && c.border ? '4px solid #fff' : ''
    Object.assign(tint.style, { ...rect, aspectRatio: full ? '' : String(floating ? 1 : (c.width || 16) / (c.height || 9)), borderRadius: radius })
  }

  private drawCardNode(cv: HTMLCanvasElement, c: Clip): void {
    const key = JSON.stringify(c.card) + this.els.frame.clientWidth + 'x' + this.els.frame.clientHeight
    if (cv.dataset.key === key) return
    cv.dataset.key = key
    const dpr = window.devicePixelRatio || 1
    const w = Math.max(2, Math.round(this.els.frame.clientWidth * dpr))
    const h = Math.max(2, Math.round(this.els.frame.clientHeight * dpr))
    cv.width = w
    cv.height = h
    const f = frameFor(this.store.aspect)
    const ctx = cv.getContext('2d')!
    ctx.setTransform(w / f.W, 0, 0, h / f.H, 0, 0)
    drawCard(ctx, c.card!, f)
  }

  // ---------- sounds ----------

  private syncSounds(t: number): void {
    const s = this.store
    const p = this.heard()
    const parts = clipVoiceParts(p)
    const trackVoice = parts.some((v) => t >= v.start && t < v.start + v.length)
    const ownVoice = activeClips(p, t).some((c) => clipPlaysOwnSound(p, c) && c.volume > 0)
    const voice = trackVoice || ownVoice
    // the computer sound / microphone of the recording, played from their own files like any other sound
    const virtual: Sound[] = parts.map((v, i) => ({
      id: voiceId(i, v.media), track: '', origin: 'split', media: v.media, name: '', duration: 1e9, offset: v.from, start: v.start, length: v.length, speed: v.speed,
      volume: v.volume, fadeIn: v.fadeIn ?? 0, fadeOut: v.fadeOut ?? 0, loop: false, duck: false, volEnv: v.env
    }))
    const list: Sound[] = [...p.sounds, ...virtual]
    const ids = new Set(list.map((x) => x.id))
    for (const [id, a] of this.sounds) {
      if (!ids.has(id)) {
        a.pause()
        a.removeAttribute('src')
        this.sounds.delete(id)
      }
    }
    for (const m of list) {
      const info = s.media.get(m.track ? soundMedia(p, m.media) : m.media)
      let a = this.sounds.get(m.id)
      const rel = t - m.start
      const len = Math.max(0.1, m.length)
      const near = rel < len && rel > -AHEAD
      if (!info || (m.track && !soundOn(p, m.track)) || (!near && list.length > MAX_SOUNDS)) {
        if (a && !a.paused) a.pause()
        if (a && !near && list.length > MAX_SOUNDS) {
          a.removeAttribute('src')
          this.sounds.delete(m.id)
        }
        continue
      }
      if (!a) {
        a = new Audio()
        a.preload = 'auto'
        this.sounds.set(m.id, a)
      }
      if (a.dataset.src !== info.url) {
        a.dataset.src = info.url
        a.src = info.url
      }
      // (its file can be a little shorter than the video)
      const over = !m.loop && Number.isFinite(a.duration) && m.offset + rel * m.speed >= a.duration - 0.02
      if (!near || !s.playing || over) {
        if (!a.paused) a.pause()
        continue
      }
      const fi = m.fadeIn > 0 ? clampNum(rel / m.fadeIn, 0, 1) : 1
      const fo = m.fadeOut > 0 ? clampNum((len - rel) / m.fadeOut, 0, 1) : 1
      const volume = clampNum(m.volume * fi * fo * envAt(m.volEnv, rel) * (m.duck && voice ? 0.3 : 1), 0, 1)
      const place: Place = { from: m.offset, length: len, speed: m.speed, rel, ...(m.loop && rel >= 0 ? { pos: soundAt(m, rel * m.speed) } : {}) }
      const step = inStep(place, { at: a.currentTime, still: a.paused, seeking: a.seeking, free: !volume }, this.delay.value + TICK)
      if (step.seek !== null) a.currentTime = step.seek
      if (a.playbackRate !== step.rate) a.playbackRate = step.rate
      a.volume = step.heard ? volume : Math.min(volume, QUIET)
      if (step.run && a.paused) void a.play().catch(() => undefined)
      else if (!step.run && !a.paused) a.pause()
    }
  }

  // ---------- painting ----------

  private paint(): void {
    const s = this.store
    const t = s.playhead
    const { frame, canvas, layers } = this.els
    const w = frame.clientWidth
    const h = frame.clientHeight
    if (!w || !h) return
    const dpr = window.devicePixelRatio || 1
    const cw = Math.round(w * dpr)
    const ch = Math.round(h * dpr)
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw
      canvas.height = ch
    }
    const f = frameFor(s.aspect)
    const ctx = canvas.getContext('2d')!
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, cw, ch)
    ctx.setTransform(cw / f.W, 0, 0, ch / f.H, 0, 0)
    const picked = s.selectedOverlay
    // (what is being worked on is shown in full, also at the moment it only begins to fade in: a new comment starts exactly at the playhead)
    const inHand = (o: { id: string; start: number; end: number }): boolean => !s.playing && o.id === picked?.id && t >= o.start && t < o.end
    for (const o of s.project.overlays) if (isDrawn(o)) drawOverlay(ctx, o, f, inHand(o) ? 1 : overlayAlpha(o, t))

    // zoom: the pictures (and blur) move together; comments stay where they are
    const editingArea = !!picked && (picked.kind === 'zoom' || picked.kind === 'blur')
    const z = editingArea ? { z: 1, cx: 0.5, cy: 0.5 } : zoomState(s.project.overlays, t)
    layers.style.transformOrigin = '0 0'
    layers.style.transform = z.z > 1.0001 ? `scale(${z.z}) translate(${-(z.cx - 0.5 / z.z) * w}px, ${-(z.cy - 0.5 / z.z) * h}px)` : ''

    this.paintRing(t, h, dpr)

    // blur and pixelate boxes show a frosted version of what is behind them
    const blurs = s.project.overlays.filter((o): o is BlurOverlay => o.kind === 'blur')
    const live = new Set<string>()
    for (const o of blurs) {
      let d = this.blurNodes.get(o.id)
      if (!d) {
        d = document.createElement('div')
        d.className = 'blur-box'
        layers.append(d)
        this.blurNodes.set(o.id, d)
      }
      live.add(o.id)
      const on = t >= o.start && t < o.end
      const px = (h / 1080) * (o.mode === 'pixelate' ? 5 : 3) * o.strength
      Object.assign(d.style, {
        display: on ? '' : 'none', left: `${o.x * 100}%`, top: `${o.y * 100}%`, width: `${o.w * 100}%`, height: `${o.h * 100}%`,
        backdropFilter: o.mode === 'pixelate' ? '' : `blur(${px.toFixed(1)}px)`, zIndex: '999'
      })
      d.dataset.mode = o.mode
      if (o.mode !== 'pixelate') d.replaceChildren()
      else if (on) this.drawSquares(d, o)
    }
    for (const [id, d] of this.blurNodes) {
      if (live.has(id)) continue
      d.remove()
      this.blurNodes.delete(id)
    }
  }

  private ring: HTMLCanvasElement | null = null
  private taps: { project: Project; of: Map<string, Click[]> } | null = null

  /** The ring at a click: it lies on the recording's own picture, so it moves with the zoom (the same as in the saved file). */
  private paintRing(t: number, h: number, dpr: number): void {
    const p = this.store.project
    if (this.taps?.project !== p) this.taps = { project: p, of: new Map(p.clicks?.ring ? p.clips.map((c) => [c.id, clipClicks(p, c)]) : []) }
    let hit: { click: Click; p: number } | null = null
    let z = 0
    // (while the crop is drawn the whole recording shows, so the places would be wrong)
    if (!this.store.cropMode) {
      for (const c of activeClips(p, t)) {
        const got = clickAt(this.taps.of.get(c.id) ?? [], t - c.start)
        if (got) [hit, z] = [got, layerOf(p, c.track) * 2 + 2]
      }
    }
    if (!hit) {
      if (this.ring) this.ring.style.display = 'none'
      return
    }
    if (!this.ring) {
      this.ring = document.createElement('canvas')
      this.ring.className = 'click-ring'
      this.els.layers.append(this.ring)
    }
    const side = ringSide(h * dpr)
    if (this.ring.width !== side) this.ring.width = this.ring.height = side
    Object.assign(this.ring.style, {
      display: '', position: 'absolute', pointerEvents: 'none', zIndex: String(z), width: `${side / dpr}px`, height: `${side / dpr}px`,
      left: `calc(${hit.click.x * 100}% - ${side / dpr / 2}px)`, top: `calc(${hit.click.y * 100}% - ${side / dpr / 2}px)`
    })
    const ctx = this.ring.getContext('2d')!
    ctx.clearRect(0, 0, side, side)
    drawRing(ctx, side, hit.p, p.clicks!.color)
  }

  /** The part under a pixelated box, brought down to the same few squares as in the saved file. */
  private drawSquares(box: HTMLElement, o: BlurOverlay): void {
    const { layers } = this.els
    const out = this.store.outputSize
    const { cols, rows } = pixelGrid(o, o.w * out.width, o.h * out.height, out.width)
    let cv = box.querySelector('canvas')
    if (!cv) {
      cv = document.createElement('canvas')
      box.append(cv)
    }
    if (cv.width !== cols || cv.height !== rows) {
      cv.width = cols
      cv.height = rows
    }
    const ctx = cv.getContext('2d')!
    const [W, H] = [layers.clientWidth, layers.clientHeight]
    // from stage pixels to squares
    const [sx, sy] = [cols / (o.w * W), rows / (o.h * H)]
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.filter = 'none'
    ctx.globalAlpha = 1
    ctx.fillStyle = '#000'
    ctx.fillRect(0, 0, cols, rows)
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.setTransform(sx, 0, 0, sy, -o.x * W * sx, -o.y * H * sy)
    const shown = [...layers.children].filter((n): n is HTMLElement => n instanceof HTMLElement && n.style.display !== 'none' && !n.classList.contains('blur-box'))
    for (const n of shown.sort((a, b) => Number(a.style.zIndex) - Number(b.style.zIndex))) {
      const [x, y, w, h] = [n.offsetLeft, n.offsetTop, n.offsetWidth, n.offsetHeight]
      ctx.globalAlpha = n.style.opacity === '' ? 1 : Number(n.style.opacity)
      if (n.classList.contains('layer-tint')) {
        ctx.filter = 'none'
        ctx.fillStyle = n.style.background
        ctx.fillRect(x, y, w, h)
        continue
      }
      const [pw, ph] = n instanceof HTMLVideoElement ? [n.videoWidth, n.videoHeight] : n instanceof HTMLImageElement ? [n.naturalWidth, n.naturalHeight] : n instanceof HTMLCanvasElement ? [n.width, n.height] : [0, 0]
      if (!pw || !ph) continue
      const k = n.style.objectFit === 'contain' ? Math.min(w / pw, h / ph) : 0
      const [dw, dh] = k ? [pw * k, ph * k] : [w, h]
      ctx.filter = n.style.filter || 'none'
      ctx.drawImage(n as HTMLVideoElement, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh)
    }
  }

  /** The picture on the stage right now as a data URL, for the E2E tests and thumbnails. */
  get activeVideo(): HTMLVideoElement | null {
    const top = this.store.activeNow().filter((c) => c.kind !== 'image').pop()
    const n = top ? this.nodes.get(top.id) : null
    return n && n.el instanceof HTMLVideoElement ? n.el : null
  }
}
