import type { Store } from './store.ts'

/** The bars that let the person drag to give the picture, the timeline or the side panels more room. */

const KEY = 'screen-snap-editor-layout'

interface Saved {
  /** The timeline / the file-name area is folded away (both are open by default). */
  tlClosed?: boolean
  saveClosed?: boolean
  /** The timeline's share of the window height (a pixel height is converted when it is first read). */
  tlFrac?: number
  tl?: number
  drawer?: number
  props?: number
  noDrawer?: boolean
}

function load(): Saved {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Saved
  } catch {
    return {}
  }
}

function save(s: Saved): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s))
  } catch {
    // a remembered layout is only a convenience
  }
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))

function drag(grip: HTMLElement, onMove: (e: PointerEvent, start: { x: number; y: number }) => void, onEnd: () => void, onStart: () => void): void {
  grip.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return
    e.preventDefault()
    grip.setPointerCapture(e.pointerId)
    grip.classList.add('drag')
    const start = { x: e.clientX, y: e.clientY }
    onStart()
    const move = (ev: PointerEvent): void => onMove(ev, start)
    const up = (): void => {
      grip.classList.remove('drag')
      grip.removeEventListener('pointermove', move)
      grip.removeEventListener('pointerup', up)
      grip.removeEventListener('pointercancel', up)
      onEnd()
    }
    grip.addEventListener('pointermove', move)
    grip.addEventListener('pointerup', up)
    grip.addEventListener('pointercancel', up)
  })
}

export function initLayout(onChange: () => void, store: Store): () => void {
  let refit: () => void = () => undefined
  const root = document.querySelector<HTMLElement>('.editor')!
  const work = document.querySelector<HTMLElement>('.work')!
  const saved = load()
  const set = (name: string, px: number): void => root.style.setProperty(name, `${Math.round(px)}px`)
  // the timeline starts with room for every row (it is taller on a tall window); the person can drag it anyway. It keeps its
  // share of the window, so a window that is maximised or moved to another screen gets a timeline that suits it.
  const share = (): number => saved.tlFrac ?? (saved.tl ? saved.tl / Math.max(400, window.innerHeight) : 0)
  const tlTools = document.querySelector<HTMLElement>('.tl-tools')!
  const tlLabels = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('#timeline .tl-label')]
  /** The height the timeline needs to show every row (and nothing more). */
  const natural = (): number => tlTools.offsetHeight + 6 + tlLabels().reduce((a, l) => a + l.offsetHeight, 0) + 2 + 16
  const cap = (): number => Math.max(150, Math.min(window.innerHeight * 0.46, window.innerHeight - 300))
  let applied = 0
  const fitTimeline = (): boolean => {
    if (root.classList.contains('tl-closed')) return false
    // Until the person drags the bar themselves, the timeline is just tall enough for its rows, so the picture gets the rest.
    const h = share() ? window.innerHeight * share() : tlLabels().length ? natural() : clamp(window.innerHeight * 0.36, 220, 420)
    const next = Math.round(clamp(h, 150, cap()))
    if (Math.abs(next - applied) < 2) return false
    applied = next
    set('--tl-h', next)
    return true
  }
  fitTimeline()
  window.addEventListener('resize', () => {
    if (fitTimeline()) onChange()
  })
  refit = () => {
    if (!share() && fitTimeline()) onChange()
  }
  if (saved.drawer) set('--drawer-w', saved.drawer)
  if (saved.props) set('--props-w', saved.props)
  store.on((what) => {
    const closed = !store.drawerOpen
    if (what !== 'tool' || closed === work.classList.contains('no-drawer')) return
    work.classList.toggle('no-drawer', closed)
    saved.noDrawer = closed
    save(saved)
    onChange()
  })
  if (saved.noDrawer) store.setDrawer(false)

  // picture ↔ timeline
  const gt = document.getElementById('grip-timeline')!
  let tl0 = 0
  drag(
    gt,
    (e, s) => {
      const h = clamp(tl0 - (e.clientY - s.y), 140, window.innerHeight - 260)
      set('--tl-h', h)
      applied = Math.round(h)
      saved.tlFrac = h / Math.max(400, window.innerHeight)
      delete saved.tl
      onChange()
    },
    () => save(saved),
    () => (tl0 = document.querySelector<HTMLElement>('.tl-wrap')!.getBoundingClientRect().height)
  )
  gt.addEventListener('dblclick', () => {
    delete saved.tl
    delete saved.tlFrac
    fitTimeline()
    save(saved)
    onChange()
  })

  // left panel
  const gd = document.getElementById('grip-drawer')!
  let d0 = 0
  drag(
    gd,
    (e, s) => {
      const w = clamp(d0 + (e.clientX - s.x), 200, 520)
      store.setDrawer(true)
      set('--drawer-w', w)
      saved.drawer = w
      onChange()
    },
    () => save(saved),
    () => (d0 = document.getElementById('drawer')!.getBoundingClientRect().width || 228)
  )
  gd.addEventListener('dblclick', () => {
    store.setDrawer(!store.drawerOpen)
  })

  // right panel
  const gp = document.getElementById('grip-props')!
  let p0 = 0
  drag(
    gp,
    (e, s) => {
      const w = clamp(p0 - (e.clientX - s.x), 180, 520)
      set('--props-w', w)
      saved.props = w
      onChange()
    },
    () => save(saved),
    () => (p0 = document.getElementById('props')!.getBoundingClientRect().width || 252)
  )
  gp.addEventListener('dblclick', () => {
    root.style.removeProperty('--props-w')
    delete saved.props
    save(saved)
    onChange()
  })
  // the timeline and the file-name area can be folded away (▾ / ▸) to give the picture the room; both start open
  const nameEl = document.getElementById('name') as HTMLInputElement
  const extEl = document.getElementById('ext')!
  const summary = document.getElementById('save-summary')!
  const writeSummary = (): void => {
    summary.textContent = root.classList.contains('save-closed') ? `${nameEl.value}${extEl.textContent ?? ''}` : ''
  }
  const fold = (btnId: string, cls: string, key: 'tlClosed' | 'saveClosed', after: () => void): void => {
    const btn = document.getElementById(btnId)!
    const apply = (closed: boolean): void => {
      root.classList.toggle(cls, closed)
      btn.setAttribute('aria-expanded', String(!closed))
    }
    apply(!!saved[key])
    btn.addEventListener('click', () => {
      const closed = !root.classList.contains(cls)
      apply(closed)
      saved[key] = closed
      save(saved)
      after()
      onChange()
    })
  }
  fold('tl-fold', 'tl-closed', 'tlClosed', () => {
    if (!root.classList.contains('tl-closed')) {
      applied = 0
      fitTimeline()
    }
  })
  fold('save-fold', 'save-closed', 'saveClosed', writeSummary)
  nameEl.addEventListener('input', writeSummary)
  document.getElementById('format')?.addEventListener('change', () => setTimeout(writeSummary, 0))
  writeSummary()
  return () => refit()
}
