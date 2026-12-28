import { fill, pageOf, PAGES, search, WANTS, type Keys, type Page, type Part } from '../shared/howto.ts'
import { PICTURES } from '../shared/howto-pictures.ts'
import { h } from './editor/dom.ts'

const api = window.howto
const files = import.meta.glob<string>('./howto/*.webp', { eager: true, query: '?url', import: 'default' })
const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T
const [nav, view, box] = [$('nav'), $('page'), $<HTMLInputElement>('search')]

let keys: Keys = { record: '', shot: '', pause: '' }
let shown: Page = PAGES[0]
const say = (text: string): string => fill(text, keys)
const dot = (n: number): HTMLElement => h('span', { class: 'dot', text: String(n) })

function drawNav(): void {
  const out: HTMLElement[] = []
  let group = ''
  for (const p of PAGES) {
    if (p.group !== group) out.push(h('h2', { text: (group = p.group) }))
    const b = h('button', { type: 'button', id: `go-${p.id}`, text: p.name, onClick: () => open(p) })
    if (p === shown && !box.value) b.setAttribute('aria-current', 'page')
    out.push(b)
  }
  nav.replaceChildren(...out)
}

/** A picture of the app, with the numbers of the steps on it. */
function picture(name: string, steps: number): { el: HTMLElement; wide: boolean } | null {
  const p = PICTURES[name]
  const src = files[`./howto/${name}.webp`]
  if (!p || !src) return null
  const wide = p.w > p.h * 1.15
  const el = h('figure', { class: 'pic' }, h('img', { src, width: p.w, height: p.h, alt: '' }))
  if (wide) el.style.maxWidth = `${p.w}px`
  p.marks.slice(0, steps).forEach((m, i) => {
    if (!m) return
    const d = dot(i + 1)
    d.style.left = `${m[0]}%`
    d.style.top = `${m[1]}%`
    el.append(d)
  })
  return { el, wide }
}

function draw(part: Part, i: number, page: Page): HTMLElement {
  const steps = part.steps && h('ol', { class: 'steps' }, ...part.steps.map((s, k) => h('li', {}, dot(k + 1), h('div', {}, h('b', { text: say(s.do) }), ...(s.more ? [h('span', { text: say(s.more) })] : [])))))
  const list = part.list && h('dl', { class: 'list' }, ...part.list.flatMap(([a, b]) => [h('dt', { text: say(a) }), h('dd', { text: say(b) })]))
  const rest: HTMLElement[] = [...(steps ? [steps] : []), ...(list ? [list] : [])]
  if (part.show) {
    const note = h('span', { class: 'note', role: 'status' })
    rest.push(h('div', { class: 'do' }, h('button', { type: 'button', class: 'show', text: 'Show me in the app', onClick: () => void api.show(page.id, i).then((ok) => (note.textContent = ok ? '' : 'This is in the editor. Open a recording first, then press this again.')) }), note))
  }
  if (part.tip) rest.push(h('p', { class: 'tip', text: say(part.tip) }))
  const pic = part.picture ? picture(part.picture, part.steps?.length ?? 0) : null
  return h('section', { class: 'part', id: `part-${i}` }, ...(part.title ? [h('h3', { text: part.title })] : []),
    pic ? h('div', { class: `with ${pic.wide ? 'wide' : 'tall'}` }, pic.el, h('div', {}, ...rest)) : h('div', {}, ...rest))
}

const go = (text: string, page: Page, part = 0, under = ''): HTMLElement =>
  h('button', { type: 'button', class: 'go', onClick: () => open(page, part) }, h('div', {}, text, ...(under ? [h('span', { text: under })] : [])), h('i', { 'aria-hidden': 'true', text: '→' }))

function start(page: Page): HTMLElement[] {
  return [
    h('ol', { class: 'cards' }, ...page.parts[0].steps!.map((s, i) => h('li', {}, dot(i + 1), h('b', { text: s.do }), h('span', { text: say(s.more ?? '') })))),
    h('h3', { text: 'What do you want to do?' }),
    h('div', { class: 'wants' }, ...WANTS.map(([text, id, part]) => go(text, pageOf(id), part)))
  ]
}

function open(page: Page, part = 0): void {
  shown = page
  box.value = ''
  drawNav()
  view.replaceChildren(h('h2', { text: page.title }), h('p', { class: 'lead', text: page.lead }), ...(page.id === 'start' ? start(page) : page.parts.map((p, i) => draw(p, i, page))))
  view.scrollTop = 0
  if (part) document.getElementById(`part-${part}`)?.scrollIntoView({ block: 'start' })
  view.focus({ preventScroll: true })
}

box.addEventListener('input', () => {
  if (!box.value.trim()) return open(shown)
  drawNav()
  const found = search(box.value, keys)
  view.scrollTop = 0
  view.replaceChildren(
    h('h2', { text: found.length ? 'Found' : 'Nothing found' }),
    h('p', { class: 'lead', text: found.length ? `${found.length === 1 ? 'One page' : `${found.length} pages`} about “${box.value.trim()}”.` : 'Try another word, or choose a page on the left.' }),
    h('div', { class: 'found' }, ...found.map((f) => go(f.page.name, f.page, f.part, f.text)))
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
