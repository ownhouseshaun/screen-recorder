import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cleanGuide, guideSteps, hiddenInStep, makeGuide, moveStep, newStepId, stepText, stepView } from '../src/shared/guide.ts'
import { cleanClicks } from '../src/shared/auto-zoom.ts'
import { parseClick, parseWhat, videoClicks } from '../src/main/click-times.ts'
import { isPlain, newProject, removeSpan, type Click, type Overlay, type Project } from '../src/shared/project.ts'

const project = (at: Click[], keys: Array<{ t: number; text: string }> = [], duration = 60): Project => ({
  ...newProject({ duration, width: 1920, height: 1080, hasAudio: false }), clicks: { at, ring: false, color: '#fbbf24' }, ...(keys.length ? { keys: { at: keys } } : {})
})
const c = (t: number, x: number, y: number, kind?: string, name = '', more: Partial<Click> = {}): Click => ({ t, x, y, ...(kind ? { what: { kind, name } } : {}), ...more })

test('what was clicked becomes a sentence', () => {
  const say = (kind: string, name: string, more: Partial<Click> = {}, how: 'click' | 'double' | 'drag' = 'click'): string => stepText(c(1, 0, 0, kind, name, more), how)
  assert.equal(say('button', 'Save'), 'Click “Save”.')
  assert.equal(say('hyperlink', 'Pricing'), 'Click the link “Pricing”.')
  assert.equal(say('menuitem', 'Save as... Ctrl+Shift+S'), 'Choose “Save as…”.')
  assert.equal(say('tabitem', 'Settings'), 'Open the “Settings” tab.')
  assert.equal(say('edit', 'Search'), 'Click in the “Search” box.')
  assert.equal(say('edit', ''), 'Click in this box.')
  assert.equal(say('password', ''), 'Click in the password box.')
  assert.equal(say('button', 'Report', { right: true }), 'Right-click “Report”.')
  assert.equal(say('listitem', 'Report.docx', {}, 'double'), 'Double-click “Report.docx”.')
  assert.equal(stepText(c(1, 0, 0), 'click'), 'Click here.')
  assert.equal(stepText(c(1, 0, 0), 'drag'), 'Drag from here to where the arrow points.')
})

test('the helper’s words about a click go with that click, all the way into the edit', () => {
  const T = 1766570000000
  assert.deepEqual(parseClick(`down ${T} 5 6 r\r`), { at: T, x: 5, y: 6, right: true })
  assert.deepEqual(parseClick(`down ${T} 5 6`), { at: T, x: 5, y: 6 })
  assert.deepEqual(parseWhat(`what ${T} button Save “as” now\r`), { at: T, what: { kind: 'button', name: 'Save “as” now' } })
  assert.deepEqual(parseWhat(`what ${T} password`), { at: T, what: { kind: 'password', name: '' } })
  for (const l of ['what 5 button x', `what ${T}`, `what ${T} BUTTON x`, `down ${T} 5 6`]) assert.equal(parseWhat(l), null)
  const list = videoClicks([{ at: T + 1000, x: 960, y: 540, right: true, what: { kind: 'button', name: 'Save' } }], [{ clock: T, offset: 0, length: 10 }], { x: 0, y: 0, width: 1920, height: 1080 })
  assert.deepEqual(list, [{ t: 1, x: 0.5, y: 0.5, right: true, what: { kind: 'button', name: 'Save' } }])
  assert.deepEqual(cleanClicks(JSON.parse(JSON.stringify(list))), list)
  assert.deepEqual(cleanClicks([{ t: 1, x: 0, y: 0, what: { kind: '<b>', name: 4 } }]), [{ t: 1, x: 0, y: 0 }])
})

test('steps: presses, double clicks, drags and shortcuts, in order, and only what is still in the video', () => {
  const p = project([
    c(2, 0.2, 0.2, 'button', 'New'), c(5, 0.4, 0.4, 'listitem', 'Report'), c(5.3, 0.401, 0.4, 'listitem', 'Report'), c(9, 0.1, 0.5), c(10, 0.6, 0.5, undefined, '', { up: true }), c(20, 0.9, 0.9, 'button', 'Oops')
  ], [{ t: 12, text: 'Ctrl + C' }, { t: 13, text: 'Ctrl + V' }, { t: 14, text: 'Ctrl + V' }])
  const steps = guideSteps(p)
  assert.deepEqual(steps.map((s) => s.text), ['Click “New”.', 'Double-click “Report”.', 'Drag from here to where the arrow points.', 'Press Ctrl + C.', 'Press Ctrl + V 2 times.', 'Click “Oops”.'])
  assert.deepEqual(steps[2].mark, { x: 0.1, y: 0.5, to: { x: 0.6, y: 0.5 } })
  assert.equal(steps[3].mark, undefined)
  assert.deepEqual(guideSteps(removeSpan(p, 18, 25)).map((s) => s.text).includes('Click “Oops”.'), false)
  assert.equal(guideSteps({ ...p, crop: { x: 0, y: 0, width: 0.5, height: 0.5 } }).filter((s) => s.mark).length, 3)
})

test('a guide is part of the edit but not of the video', () => {
  const p = project([c(2, 0.2, 0.2)])
  assert.equal(isPlain({ ...p, guide: makeGuide(p, 'How to') }, 60), true)
})

test('steps can be moved, and a new one gets a number of its own', () => {
  const g = makeGuide(project([c(2, 0.2, 0.2), c(6, 0.5, 0.2), c(9, 0.7, 0.2)]), 'x')
  assert.deepEqual(moveStep(g, 'g3', -1).steps.map((s) => s.id), ['g1', 'g3', 'g2'])
  assert.equal(moveStep(g, 'g1', -1), g)
  assert.equal(newStepId({ ...g, steps: g.steps.slice(1) }), 'g4')
})

test('the picture: close to the click, never outside the recording; both ends of a drag are in it', () => {
  for (const [W, H] of [[1920, 1080], [1904, 948], [3840, 2160], [640, 360], [400, 900]]) for (const [x, y] of [[0.5, 0.5], [0, 0], [1, 1], [0.02, 0.97]]) {
    const v = stepView(W, H, { mark: { x, y } })
    assert.ok(v.x >= 0 && v.y >= 0 && v.x + v.width <= W && v.y + v.height <= H && Number.isInteger(v.width + v.height + v.x + v.y), JSON.stringify([W, H, v]))
    assert.ok(x * W >= v.x && x * W <= v.x + v.width && y * H >= v.y && y * H <= v.y + v.height)
  }
  assert.deepEqual(stepView(1920, 1080, { mark: { x: 0.5, y: 0.5 }, whole: true }), { x: 0, y: 0, width: 1920, height: 1080 })
  const d = stepView(1920, 1080, { mark: { x: 0.05, y: 0.5, to: { x: 0.9, y: 0.6 } } })
  assert.ok(d.x <= 0.05 * 1920 && d.x + d.width >= 0.9 * 1920)
})

test('what is hidden in the video is hidden in the pictures of the guide, also a moment before and after', () => {
  const blur = (start: number, end: number): Overlay => ({ id: 'b', kind: 'blur', start, end, fade: false, x: 0.1, y: 0.2, w: 0.3, h: 0.1, mode: 'blur', strength: 5 }) as Overlay
  const p = { ...project([]), overlays: [blur(10, 20)] }
  assert.deepEqual(hiddenInStep(p, 15), [{ x: 0.1, y: 0.2, width: 0.3, height: 0.1 }])
  assert.equal(hiddenInStep(p, 9.8).length, 1)
  assert.equal(hiddenInStep(p, 20.2).length, 1)
  assert.equal(hiddenInStep(p, 5).length, 0)
  // cut away in the video since: then in doubt it is hidden
  const cut = removeSpan({ ...p, overlays: [] }, 14, 16)
  assert.equal(hiddenInStep({ ...cut, overlays: [blur(0, 3)] }, 15).length, 1)
})

test('a guide that is broken or tampered with is made right or left out', () => {
  assert.equal(cleanGuide(null), null)
  assert.equal(cleanGuide({ title: 'x' }), null)
  assert.deepEqual(cleanGuide({ title: 5, steps: [{ id: 'g1', t: 1, text: 'a', mark: { x: 4, y: 0 } }, { id: 'g2', t: -1, text: 'b' }, null] }), { title: '', intro: '', steps: [{ id: 'g1', t: 1, text: 'a' }] })
})
