import { fill, FIRST, pageOf, PAGES, search, WANTS, type Keys, type Lesson, type List, type Page } from '../shared/howto.ts'
import { PICTURES, SIZE } from '../shared/howto-pictures.ts'
import { h } from './editor/dom.ts'
import { Player } from './howto-ui/player.ts'
import { hearPart } from './howto-ui/sound.ts'
import { drawText } from './howto-ui/text.ts'
import privacy from '../../store/privacy-policy.md?raw'
import licences from '../../THIRD_PARTY_NOTICES.md?raw'
import gpl from '../../resources/licences/GPL-3.txt?raw'

const api = window.howto
const files = import.meta.glob<string>('./howto/*.{webp,mp3}', { eager: true, query: '?url', import: 'default' })
const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T
const [nav, view, box] = [$('nav'), $('page'), $<HTMLInputElement>('search')]

let keys: Keys = { record: '', shot: '', pause: '' }
let shown: Page = PAGES[0]
let lesson: Lesson | null = null
/** What makes a sound on this page. */
let quiet: (() => void) | null = null

const say = (text: string): string => fill(text, keys)
const picture = (file: string): string => files[`./howto/${file}.webp`]
const button = (text: string, cls: string, onClick: () => void, extra: Record<string, unknown> = {}): HTMLButtonElement => h('button', { type: 'button', class: cls, text, onClick, ...extra })

// ---------- the list on the left ----------

function drawNav(): void {
  const out: HTMLElement[] = []
  let group = ''
  for (const p of PAGES) {
    if (p.group !== group) out.push(h('h2', { text: (group = p.group) }))
    const b = button(p.name, '', () => open(p), { id: `go-${p.id}` })
    if (p === shown && !box.value) b.setAttribute('aria-current', 'page')
    out.push(b)
  }
  nav.replaceChildren(...out)
}

// ---------- a lesson ----------

const number = h('span', { class: 'n' })
const line = h('b', { id: 'do' })
const more = h('span', { id: 'more' })
const dots = h('div', { class: 'dots' })
const note = h('span', { class: 'note', role: 'status', id: 'note' })
const watchTab = button('Watch how it’s done', '', () => player.watch(), { id: 'mode-watch' })
const tryTab = button('Try it yourself', '', () => player.tryIt(), { id: 'mode-try' })
const pauseButton = button('Pause', 'quiet', () => (again ? (tried ? player.tryIt() : player.watch()) : player.pause()), { id: 'pause' })
let again = false
let tried = false

async function showInApp(n: number): Promise<void> {
  note.textContent = ''
  note.textContent = await api.show(shown.id, n)
}

/** What comes after this lesson: the next one on the page, or the first of the next page that has any. */
function after(): [Page, Lesson] | null {
  const here = shown.lessons.indexOf(lesson!)
  if (shown.lessons[here + 1]) return [shown, shown.lessons[here + 1]]
  const next = PAGES.slice(PAGES.indexOf(shown) + 1).find((p) => p.lessons.length)
  return next ? [next, next.lessons[0]] : null
}

const player = new Player({
  url: picture,
  say,
  step: (i, turn) => {
    const s = lesson!.steps[i]
    number.textContent = String(i + 1)
    line.textContent = turn ? `Your turn: ${s.turn![0].toLowerCase()}${s.turn!.slice(1)}` : say(s.do)
    more.textContent = turn ? (s.act === 'key' ? 'On your keyboard, or click it in the picture.' : s.act === 'move' || s.act === 'box' || s.act === 'sweep' ? 'Hold the mouse button down while you drag.' : 'If you don’t see it, a red frame will show you.') : say(s.more ?? '')
    dots.replaceChildren(...lesson!.steps.map((x, k) => h('button', { type: 'button', class: `d${k < i ? ' done' : k === i ? ' now' : ''}`, 'aria-label': `Step ${k + 1}: ${say(x.do)}`, title: say(x.do), onClick: () => player.watch(k) }, h('i', {}))))
  },
  state: ({ mode, paused, ended }) => {
    watchTab.setAttribute('aria-pressed', String(mode === 'watch'))
    tryTab.setAttribute('aria-pressed', String(mode === 'try'))
    tried = mode === 'try'
    again = tried || ended
    pauseButton.textContent = tried ? 'Start over' : ended ? 'Watch again' : paused ? 'Go on' : 'Pause'
  },
  end: (did) => {
    const next = after()
    const kids = did
      ? [
          button('Show me in the app', 'big', () => void showInApp(shown.lessons.indexOf(lesson!)), { id: 'end-show' }),
          ...(lesson!.hear ? [button('Hear the difference', 'big quiet', () => $('hear').scrollIntoView({ behavior: 'smooth', block: 'start' }))] : []),
          ...(next ? [button(`Next: ${next[0] === shown ? next[1].title : next[0].name}`, 'big quiet', () => open(next[0], next[1].id), { id: 'end-next' })] : [])
        ]
      : [button('Try it yourself', 'big', () => player.tryIt(), { id: 'end-try' }), button('Watch again', 'big quiet', () => player.watch())]
    return [h('b', { text: did ? 'Well done, you can do it.' : 'That’s all there is to it.' }), h('p', { text: did ? lesson!.won : `${lesson!.won} Now try it yourself: nothing can go wrong here.` }), h('div', {}, ...kids)]
  }
})

function drawLesson(l: Lesson): HTMLElement[] {
  const n = shown.lessons.indexOf(l)
  return [
    h('div', { class: 'bar' },
      h('div', { class: 'modes', role: 'group', 'aria-label': 'Watch or try' }, watchTab, tryTab),
      ...(shown.lessons.length > 1
        ? [h('div', { class: 'tabs', role: 'group', 'aria-label': 'What to see' }, ...shown.lessons.map((x) => button(x.title, '', () => open(shown, x.id), { id: `lesson-${x.id}`, 'aria-pressed': String(x === l) })))]
        : [])),
    player.root,
    h('div', { class: 'say', 'aria-live': 'polite' }, number, h('div', {}, line, more)),
    h('div', { class: 'under' }, pauseButton, dots, button('Show me in the app', 'quiet', () => void showInApp(n), { id: 'show' })),
    note,
    ...(l.tip ? [h('p', { class: 'tip', text: say(l.tip) })] : [])
  ]
}

// ---------- the lists, and the first page ----------

/** A shortcut as keys to look at: "Alt+Shift+R" or "Click, then Z". */
function keyCaps(text: string): HTMLElement {
  if (/^\{/.test(text) && !fill(text, keys).replace('its shortcut', '')) return h('div', { class: 'keys', text: 'Not set' })
  return h('div', { class: 'keys' }, ...say(text).split(/( \+ |\+(?=\w)|, then | and )/).map((k, i) => (i % 2 ? h('span', { text: k.includes('+') ? '+' : k.trim().replace(/^, /, '') }) : h('kbd', { text: k }))))
}

const askId = (name: string): string => `ask-${name.toLowerCase().replace(/[^a-z]+/g, '-')}`

/** The names of everything that can be asked, at the top of the page: a click goes to how somebody would say it. */
function drawAsks(list: List): HTMLElement {
  return h('div', { class: 'asks', role: 'group', 'aria-label': list.title ?? '' }, ...list.rows.map(([name]) => button(name, '', () => {
    const row = $(askId(name))
    row.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' })
    row.classList.remove('here')
    void row.offsetWidth
    row.classList.add('here')
  })))
}

function drawList(list: List, first: number): HTMLElement {
  let n = first
  const rows = list.rows.map(([a, b, show]) => {
    const at = show ? n++ : -1
    return h('div', { class: 'row', ...(list.asks ? { id: askId(a) } : {}) }, list.keys ? keyCaps(a) : h('b', { text: a }),
      h('p', { text: list.asks ? `“${b}”` : say(b) }), ...(show ? [button('Show me', 'quiet small', () => void showInApp(at), { 'aria-label': `Show me in the app: ${a}` })] : []))
  })
  return h('section', { class: 'list' }, ...(list.title ? [h('h3', { text: list.title })] : []), ...rows, ...(list.tip ? [h('p', { class: 'tip', text: list.tip })] : []))
}

/** A part of a picture, round the place where something is done. */
function cutOut([name, step]: [string, number]): HTMLElement {
  const p = PICTURES[name][step - 1]
  const [x, y, w, k] = p.at ?? p.see
  const img = h('img', { src: picture(p.file), alt: '', draggable: 'false' })
  const box = h('div', { class: 'cut' }, img)
  new ResizeObserver(() => {
    const z = 0.95
    const at = (have: number, whole: number, mid: number): number => Math.min(0, Math.max(have - whole, have / 2 - mid))
    const [W, H] = [SIZE.width * z, SIZE.height * z]
    Object.assign(img.style, { width: `${W}px`, left: `${at(box.clientWidth, W, ((x + w / 2) / 100) * W)}px`, top: `${at(box.clientHeight, H, ((y + k / 2) / 100) * H)}px` })
  }).observe(box)
  return box
}

const go = (text: string, page: Page, id?: string, under = ''): HTMLElement =>
  h('button', { type: 'button', class: 'go', onClick: () => open(page, id) }, h('div', {}, text, ...(under ? [h('span', { text: under })] : [])), h('i', { 'aria-hidden': 'true', text: '→' }))

function drawStart(): HTMLElement[] {
  return [
    h('div', { class: 'cards' }, ...FIRST.map((f, i) => h('button', { type: 'button', class: 'card', id: `first-${f.page}`, onClick: () => open(pageOf(f.page)) },
      cutOut(f.picture), h('div', { class: 'words' }, h('span', { class: 'n', text: String(i + 1) }), h('div', {}, h('b', { text: f.do }), h('span', { text: say(f.more) })))))),
    h('h3', { text: 'What do you want to do?' }),
    h('div', { class: 'wants' }, ...WANTS.map(([text, id, l]) => go(text, pageOf(id), l)))
  ]
}

// ---------- opening a page ----------

function leave(): void {
  player.stop()
  quiet?.()
  quiet = null
  note.textContent = ''
}

function open(page: Page, id?: string): void {
  leave()
  const same = page === shown && !box.value
  shown = page
  lesson = page.lessons.find((l) => l.id === id) ?? page.lessons[0] ?? null
  box.value = ''
  drawNav()
  const parts: HTMLElement[] = [h('h1', { id: 'title', text: page.name }), h('p', { class: 'lead', text: page.lead })]
  if (page.id === 'start') parts.push(...drawStart())
  for (const list of page.lists ?? []) if (list.asks) parts.push(drawAsks(list))
  if (lesson) parts.push(...drawLesson(lesson))
  if (lesson?.hear) {
    const hear = hearPart(lesson.hear, (f) => files[`./howto/${f}`])
    quiet = hear.stop
    parts.push(hear.root)
  }
  let n = page.lessons.length
  for (const list of page.lists ?? []) {
    parts.push(drawList(list, n))
    n += list.rows.filter((r) => r[2]).length
  }
  for (const t of page.texts ?? []) parts.push(h('details', { class: 'text', id: `text-${t.id}` }, h('summary', { text: t.title }), t.id === 'gpl' ? h('pre', { text: gpl }) : drawText(t.id === 'privacy' ? privacy : licences)))
  view.replaceChildren(...parts)
  if (!same) view.scrollTop = 0
  view.focus({ preventScroll: true })
  if (lesson) void player.load(lesson, PICTURES[lesson.id])
}

// (for the tests)
Object.assign(window, { __howto: { player } })

// ---------- searching, and the keyboard ----------

box.addEventListener('input', () => {
  if (!box.value.trim()) return open(shown)
  leave()
  drawNav()
  const found = search(box.value, keys)
  view.scrollTop = 0
  view.replaceChildren(
    h('h1', { id: 'title', text: found.length ? 'Found' : 'Nothing found' }),
    h('p', { class: 'lead', text: found.length ? `${found.length === 1 ? 'One page' : `${found.length} pages`} about “${box.value.trim()}”.` : 'Try another word, or choose a page on the left.' }),
    h('div', { class: 'found' }, ...found.map((f) => go(f.page.name, f.page, f.lesson, f.text)))
  )
})
box.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') view.querySelector<HTMLButtonElement>('.found .go')?.click()
})
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (box.value) open(shown)
    else window.close()
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
    e.preventDefault()
    box.focus()
    box.select()
  }
})

void api.load().then((from) => {
  if (from) keys = from.keys
  open(pageOf(from?.page))
  api.onPage((id) => open(pageOf(id)))
  document.documentElement.dataset.ready = '1'
})
