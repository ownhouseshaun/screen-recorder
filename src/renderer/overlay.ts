// One of these covers each connected screen while the user picks what to record (or to screenshot).
const params = new URLSearchParams(location.search)
const shot = params.get('kind') === 'shot'
const mode = params.get('mode') === 'screen' ? 'screen' : params.get('mode') === 'window' ? 'window' : 'region'
const label = params.get('label') ?? 'This screen'
const size = params.get('size') ?? ''

const shade = document.getElementById('shade')!
const box = document.getElementById('box')!
const sizeEl = document.getElementById('size')!
const help = document.getElementById('help')!

document.body.classList.add(mode)
if (shot) {
  document.body.classList.add('shot')
  const name = params.get('shot')
  if (name) (document.getElementById('frozen') as HTMLImageElement).src = `media://shot/${encodeURIComponent(name)}`
}
help.innerHTML =
  mode === 'window'
    ? 'Click the window you want to record · <kbd>Esc</kbd> to cancel'
    : mode === 'screen'
    ? `Click the screen you want to ${shot ? 'capture' : 'record'} · <kbd>Esc</kbd> to cancel`
    : `Drag to select the area to ${shot ? 'capture' : 'record'} · <kbd>Esc</kbd> to cancel`
document.getElementById('card-title')!.textContent = `${shot ? 'Capture' : 'Record'} ${label}`
document.getElementById('card-detail')!.textContent = `${size} · Click to ${shot ? 'capture' : 'start'}`

const cancel = (): void => window.overlay.done(null)
window.addEventListener('keydown', (e) => e.key === 'Escape' && cancel())
window.addEventListener('contextmenu', (e) => {
  e.preventDefault()
  cancel()
})

if (mode === 'screen') {
  const setHover = (on: boolean): void => {
    document.body.classList.toggle('hover', on)
  }
  document.addEventListener('mouseenter', () => setHover(true))
  document.addEventListener('mouseleave', () => setHover(false))
  document.addEventListener('mousemove', () => setHover(true), { once: true })
  if (params.get('active') === '1') setHover(true)
  window.addEventListener('mousedown', (e) => {
    if (e.button === 0) window.overlay.done({ screen: true })
  })
} else if (mode === 'window') {
  // front-most first: the first one under the mouse is the one that is seen there
  const list = JSON.parse(params.get('windows') ?? '[]') as Array<{ n: number; title: string; rect: { x: number; y: number; width: number; height: number } }>
  let on: (typeof list)[number] | null = null
  const look = (e: MouseEvent): void => {
    on = list.find((w) => e.clientX >= w.rect.x && e.clientX < w.rect.x + w.rect.width && e.clientY >= w.rect.y && e.clientY < w.rect.y + w.rect.height) ?? null
    shade.classList.toggle('dragging', !!on)
    box.hidden = !on
    if (!on) return
    Object.assign(box.style, { left: `${on.rect.x}px`, top: `${on.rect.y}px`, width: `${on.rect.width}px`, height: `${on.rect.height}px` })
    sizeEl.textContent = on.title
    sizeEl.style.top = on.rect.y < 30 ? '4px' : '-26px'
  }
  if (!list.length) help.innerHTML = 'No window to record on this screen · <kbd>Esc</kbd> to cancel'
  document.addEventListener('mousemove', look)
  document.addEventListener('mouseleave', () => {
    on = null
    box.hidden = true
    shade.classList.remove('dragging')
  })
  window.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return
    look(e)
    if (on) window.overlay.done({ window: on.n })
  })
} else {
  let start: { x: number; y: number } | null = null
  let rect = { x: 0, y: 0, width: 0, height: 0 }
  const physical = (n: number): number => Math.round(n * window.devicePixelRatio)

  window.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return
    start = { x: e.clientX, y: e.clientY }
    rect = { x: e.clientX, y: e.clientY, width: 0, height: 0 }
    shade.classList.add('dragging')
    help.hidden = true
  })

  window.addEventListener('mousemove', (e) => {
    if (!start) return
    // Clamp to this screen: a recording can only cover one monitor.
    const x = Math.min(Math.max(e.clientX, 0), window.innerWidth)
    const y = Math.min(Math.max(e.clientY, 0), window.innerHeight)
    rect = { x: Math.min(start.x, x), y: Math.min(start.y, y), width: Math.abs(x - start.x), height: Math.abs(y - start.y) }
    Object.assign(box.style, { left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.width}px`, height: `${rect.height}px` })
    box.hidden = false
    sizeEl.textContent = `${physical(rect.width)} × ${physical(rect.height)}`
    sizeEl.style.top = rect.y < 30 ? '4px' : '-26px'
  })

  window.addEventListener('mouseup', () => {
    if (!start) return
    start = null
    if (rect.width < 16 || rect.height < 16) {
      shade.classList.remove('dragging')
      box.hidden = true
      help.hidden = false
      return
    }
    window.overlay.done({ rect })
  })
}
