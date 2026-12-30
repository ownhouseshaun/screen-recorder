import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fill, FIRST, PAGE_OF_TOOL, pageOf, PAGES, search, showsOf, WANTS } from '../src/shared/howto.ts'
import { PICTURES, SOUNDS } from '../src/shared/howto-pictures.ts'

const keys = { record: 'Alt+Shift+R', shot: 'Alt+Shift+S', pause: 'Alt+Shift+P' }
const lessons = PAGES.flatMap((p) => p.lessons)
const read = (dir: string): string => readdirSync(dir, { withFileTypes: true }).map((e) => (e.isDirectory() ? read(join(dir, e.name)) : /\.(ts|html)$/.test(e.name) ? readFileSync(join(dir, e.name), 'utf8') : '')).join('\n')
/** Everything the app itself says: its windows, without the guide. */
const app = ['src/renderer', 'src/main'].map((d) => read(join(import.meta.dirname, '..', d))).join('\n').replace(/&amp;/g, '&').replace(/\s+/g, ' ')
const texts = PAGES.flatMap((p) => [p.lead, ...p.lessons.flatMap((l) => [l.won, l.tip ?? '', ...l.steps.flatMap((s) => [s.do, s.more ?? '', s.turn ?? ''])]), ...(p.lists ?? []).flatMap((l) => [l.tip ?? '', ...l.rows.flatMap((r) => [r[0], r[1]])])])

test('every step of the guide has its picture, and every picture a step', () => {
  assert.deepEqual(Object.keys(PICTURES).sort(), lessons.map((l) => l.id).sort())
  for (const l of lessons) {
    const pics = PICTURES[l.id]
    assert.equal(pics.length, l.steps.length, `${l.id}: ${l.steps.length} steps, ${pics.length} pictures`)
    l.steps.forEach((s, i) => {
      const at = `${l.id} step ${i + 1}`
      const last = i === l.steps.length - 1
      assert.ok(existsSync(join(import.meta.dirname, '../src/renderer/howto', `${pics[i].file}.webp`)), `${at}: ${pics[i].file}.webp`)
      if (last) assert.equal(s.turn, undefined, `${at}: the last step shows how it turned out`)
      if (s.turn) assert.ok(pics[i].at, `${at}: where to click`)
      const drag = s.act === 'move' || s.act === 'box' || s.act === 'sweep'
      assert.equal(!!pics[i].to, drag, `${at}: ${drag ? 'where to drag it' : 'nothing is dragged'}`)
      assert.equal(!!s.key, s.act === 'key', `${at}: the key`)
      for (const p of [pics[i].see, pics[i].at, pics[i].to]) if (p) assert.ok(p[0] >= -1 && p[1] >= -1 && p[0] + p[2] <= 101 && p[1] + p[3] <= 101, `${at}: inside the picture ${JSON.stringify(p)}`)
    })
  }
})

test('nothing lies about that is not used', () => {
  const used = new Set([...Object.values(PICTURES).flat().map((p) => `${p.file}.webp`), ...Object.keys(SOUNDS).flatMap((s) => [`${s}-before.mp3`, `${s}-after.mp3`])])
  assert.deepEqual(readdirSync(join(import.meta.dirname, '../src/renderer/howto')).sort(), [...used].sort())
})

test('the names of buttons in the guide are the ones in the app', () => {
  // what stands in quotes is a name on the screen; these are words people say, or that change with the video
  const said = /^(ums?|uh|z|12 min|3|more importantly|ums’|Take out 5 ‘ums’|Show me in the app)$/
  const names = new Set(texts.flatMap((t) => [...t.matchAll(/“([^”]+)”/g)].map((m) => m[1].replace(/[…,.]$/, ''))).filter((n) => !said.test(n)))
  assert.ok(names.size > 20)
  assert.deepEqual([...names].filter((n) => !app.includes(n)), [], 'these names are nowhere in the app')
  for (const n of ['Select region', 'One window', 'Microphone', 'Computer sound', 'Camera', 'Transcribe', 'Transcript', 'Shapes', 'Background', 'Titles', 'Ask AI', 'Saved projects', 'Shortcuts', 'Fix spelling', 'Gradient']) assert.ok(app.includes(n), n)
})

test('"Show me in the app" points at things that exist', () => {
  for (const p of PAGES) for (const to of showsOf(p)) {
    if (to.settings) assert.ok(app.includes(`id="${to.settings}"`) && app.includes(`data-target="${to.settings}"`), to.settings)
    if (to.tool) assert.ok(app.includes(`id: '${to.tool}'`), to.tool)
    for (const m of to.mark.split(',')) {
      const id = /^\s*#([\w-]+)/.exec(m)?.[1]
      const tool = id && /^tool-(\w+)$/.exec(id)?.[1]
      if (tool) assert.ok(app.includes(`id: '${tool}'`), m)
      else if (id) assert.ok(app.includes(`id="${id}"`) || app.includes(`id: '${id}'`) || app.includes(`'${id}'`) || (id === 'noise-on' && app.includes('`${id}-on`')), `${m} is nowhere in the app`)
    }
  }
})

test('all links in the guide lead somewhere', () => {
  for (const [, id, lesson] of WANTS) {
    assert.equal(pageOf(id).id, id)
    if (lesson) assert.ok(pageOf(id).lessons.some((l) => l.id === lesson), lesson)
  }
  for (const f of FIRST) assert.ok(pageOf(f.page).id === f.page && PICTURES[f.picture[0]][f.picture[1] - 1], f.page)
  for (const id of Object.values(PAGE_OF_TOOL)) assert.equal(pageOf(id).id, id)
  assert.equal(pageOf('no such page').id, 'start')
  assert.equal(new Set(PAGES.map((p) => p.id)).size, PAGES.length)
})

test('shortcuts are named as they are set, and one that is off is not promised', () => {
  assert.equal(fill('Or press {record} in any program.', keys), 'Or press Alt+Shift+R in any program.')
  assert.equal(fill('Or press {record} in any program.', { ...keys, record: '' }), 'Or press its shortcut in any program.')
  for (const t of texts) assert.ok(!/[{}]/.test(fill(t, keys)), t)
})

test('people find what they look for, in their own words', () => {
  const first = (q: string): string => search(q, keys)[0]?.page.id
  for (const [q, id] of [['um', 'ums'], ['uhm', 'ums'], ['tv', 'noise'], ['fan', 'noise'], ['zoom', 'zoom'], ['blur', 'hide'], ['password', 'hide'], ['tiktok', 'upright'], ['subtitles', 'captions'], ['arrow', 'comments'], ['webcam', 'sound'], ['shortcut', 'settings'], ['pdf', 'guide'], ['music', 'titles'], ['screenshot', 'shots'], ['can’t hear', 'trouble']] as const) {
    assert.ok(search(q, keys).slice(0, 3).some((f) => f.page.id === id), `${q}: ${search(q, keys).map((f) => f.page.id).join(', ')} (first ${first(q)})`)
  }
  // what can be asked of the AI touches everything: the page that is about it comes first
  for (const q of ['tiktok', 'music', 'blur', 'arrow', 'captions', 'zoom', 'background noise', 'screenshot', 'speed']) assert.notEqual(first(q), 'ai', q)
  for (const q of ['make a picture', 'new picture', 'openai', 'ask for anything']) assert.equal(first(q), 'ai', q)
  assert.equal(search('xyzzy', keys).length, 0)
  assert.equal(search('  ', keys).length, 0)
})

test('the sounds before and after belong together', () => {
  const { ums, noise } = SOUNDS
  assert.equal(ums.words!.filter((w) => w[3]).length, 5)
  const kept = ums.kept!.reduce((n, k) => n + k[1], 0)
  assert.ok(kept < ums.length - 3)
  for (const w of ums.words!.filter((x) => x[3])) {
    const mid = (w[1] + w[2]) / 2
    assert.ok(!ums.kept!.some(([from, len]) => mid >= from && mid < from + len), `“${w[0]}” at ${w[1]} is still in it`)
  }
  assert.equal(noise.before.length, noise.after!.length)
  // where nobody speaks it is loud before, and quiet after
  const quiet = noise.before.map((b, i) => [b, noise.after![i]]).filter(([, a]) => a < 0.02)
  assert.ok(quiet.length > 20 && quiet.reduce((n, [b]) => n + b, 0) / quiet.length > 0.08, `${quiet.length}`)
})
