// "Hear the difference": the same recording before and after, on one line, with the "ums" in yellow.
import { SOUNDS, type Sound } from '../../shared/howto-pictures.ts'
import { h } from '../editor/dom.ts'

type Which = 'before' | 'after'
const EDGE = 14
const icon = (playing: boolean): string => `<svg viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="20" fill="#dc2626"/>${playing ? '<path d="M14 12h4.5v16H14zM21.5 12H26v16h-4.5z" fill="#fff"/>' : '<path d="M15.5 11.5 29 20l-13.5 8.5z" fill="#fff"/>'}</svg>`

export function hearPart(what: 'ums' | 'noise', url: (file: string) => string): { root: HTMLElement; stop: () => void } {
  const s: Sound = SOUNDS[what]
  const ums = s.words?.filter((w) => w[3]) ?? []
  const kept = s.kept ?? [[0, s.length] as [number, number]]
  const short = kept.reduce((n, k) => n + k[1], 0)
  const audio: Record<Which, HTMLAudioElement> = { before: new Audio(url(`${what}-before.mp3`)), after: new Audio(url(`${what}-after.mp3`)) }
  let on: Which | null = null

  // the shortened one has a time of its own
  const toShort = (t: number): number => {
    let at = 0
    for (const [from, len] of kept) {
      if (t < from) return at
      if (t < from + len) return at + t - from
      at += len
    }
    return at
  }
  const toWhole = (t: number): number => {
    let at = 0
    for (const [from, len] of kept) {
      if (t < at + len) return from + t - at
      at += len
    }
    return s.length
  }

  const says: Record<Which, [string, string]> = what === 'ums'
    ? { before: ['Before', `${Math.round(s.length)} seconds, with ${ums.length} “ums”`], after: ['After', `${Math.round(short)} seconds, without them`] }
    : { before: ['Before', 'With a TV and a fan behind you'], after: ['After', 'Only your voice'] }
  const buttons = Object.fromEntries((['before', 'after'] as const).map((w) => [w, h('button', { type: 'button', id: `hear-${w}`, onClick: () => play(w) })])) as Record<Which, HTMLButtonElement>
  const wave = h('canvas', { class: 'wave', id: 'wave', role: 'img', 'aria-label': 'How loud the sound is, from the beginning to the end' })
  const words = (s.words ?? []).map(([w, , , um]) => h('i', { class: um ? 'um' : '', text: w }))
  const root = h('section', { class: 'hear', id: 'hear' },
    h('h3', { text: 'Hear the difference' }), h('p', { class: 'muted', text: 'The same recording, before and after. Switch while it plays.' }),
    h('div', { class: 'ab' }, buttons.before, buttons.after), wave, ...(words.length ? [h('p', { class: 'said' }, ...words.flatMap((w) => [w, ' ']))] : []))

  const face = (): void => {
    for (const w of ['before', 'after'] as const) {
      buttons[w].innerHTML = icon(on === w && !audio[w].paused)
      buttons[w].append(h('div', {}, h('b', { text: says[w][0] }), h('span', { text: says[w][1] })))
      buttons[w].setAttribute('aria-pressed', String(on === w))
    }
    root.classList.toggle('after', on === 'after')
  }
  const draw = (): void => {
    const [w, t] = [wave.clientWidth, wave.clientHeight]
    if (!w) return
    const r = window.devicePixelRatio || 1
    if (wave.width !== Math.round(w * r) || wave.height !== Math.round(t * r)) [wave.width, wave.height] = [Math.round(w * r), Math.round(t * r)]
    const c = wave.getContext('2d')!
    c.setTransform(r, 0, 0, r, 0, 0)
    c.clearRect(0, 0, w, t)
    const cut = on === 'after' && !!s.kept
    const peaks = on === 'after' && s.after ? s.after : s.before
    const n = peaks.length
    const x = (sec: number): number => EDGE + (sec / s.length) * (w - 2 * EDGE)
    for (let i = 0; i < n; i++) {
      const sec = ((i + 0.5) / n) * s.length
      if (cut && !kept.some(([from, len]) => sec >= from && sec < from + len)) continue
      const tall = Math.max(2, peaks[i] * (t - 26))
      c.fillStyle = ums.some((u) => sec >= u[1] && sec < u[2]) ? '#fbbf24' : '#7d8798'
      c.fillRect(x(cut ? toShort(sec) : sec), (t - tall) / 2, Math.max(1.5, (w - 2 * EDGE) / n - 1), tall)
    }
    if (!on) return
    const a = audio[on]
    c.fillStyle = '#ef4444'
    c.fillRect(x(a.currentTime) - 1, 8, 2.5, t - 16)
    const now = cut ? toWhole(a.currentTime) : a.currentTime
    words.forEach((e, i) => e.classList.toggle('now', !a.paused && now >= s.words![i][1] && now < s.words![i][2]))
  }
  const tick = (): void => {
    draw()
    if (on && !audio[on].paused && root.isConnected) requestAnimationFrame(tick)
  }
  const play = (w: Which): void => {
    const [a, other] = [audio[w], audio[w === 'before' ? 'after' : 'before']]
    if (on === w && !a.paused) {
      a.pause()
      face()
      return draw()
    }
    // the other one was playing: go on at the same words
    const t = on && on !== w ? (!s.kept ? other.currentTime : w === 'after' ? toShort(other.currentTime) : toWhole(other.currentTime)) : a.ended ? 0 : a.currentTime
    other.pause()
    on = w
    a.currentTime = t
    void a.play().catch(() => undefined).finally(() => { face(); tick() })
    face()
  }
  for (const a of Object.values(audio)) {
    a.preload = 'auto'
    a.addEventListener('ended', () => {
      a.currentTime = 0
      face()
      draw()
    })
  }
  wave.addEventListener('click', (e) => {
    if (!on) return play('before')
    const b = wave.getBoundingClientRect()
    audio[on].currentTime = Math.max(0, Math.min((on === 'after' ? short : s.length) - 0.1, ((e.clientX - b.left - EDGE) / (b.width - 2 * EDGE)) * s.length))
    draw()
  })
  new ResizeObserver(draw).observe(wave)
  face()
  return { root, stop: () => { audio.before.pause(); audio.after.pause() } }
}
