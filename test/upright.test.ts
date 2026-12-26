import { test } from 'node:test'
import assert from 'node:assert/strict'
import { onWindow, uprightBox, uprightPath, uprightProject, windowAt, windowShare } from '../src/shared/upright.ts'
import { withKeys } from '../src/shared/key-labels.ts'
import { newProject, removeSpan, totalDuration, type Click, type Overlay, type Project } from '../src/shared/project.ts'

const project = (at: Click[], duration = 40): Project => ({ ...newProject({ duration, width: 1920, height: 1080, hasAudio: false }), clicks: { at, ring: true, color: '#fbbf24' } })
const c = (t: number, x: number, y = 0.5): Click => ({ t, x, y })
const S = windowShare(1920, 1080)
const path = (p: Project, follow = true): ReturnType<typeof uprightPath> => uprightPath(p, totalDuration(p), S, follow)
const sound = (g: ReturnType<typeof uprightPath>, total: number): void => {
  assert.equal(g[0].from, 0)
  assert.ok(Math.abs(g[g.length - 1].to - total) < 1e-6)
  for (let i = 0; i < g.length; i++) {
    assert.ok(g[i].to > g[i].from)
    if (i) assert.ok(Math.abs(g[i].from - g[i - 1].to) < 1e-6)
    for (const v of [g[i].a, g[i].b]) assert.ok(v >= S / 2 - 1e-9 && v <= 1 - S / 2 + 1e-9)
  }
}

test('every click is in the upright picture when it happens, and the picture is calm in between', () => {
  const at = [c(3, 0.1), c(8, 0.9), c(12, 0.85), c(16, 0.5), c(16.6, 0.05), c(30, 0.99)]
  const g = path(project(at))
  sound(g, 40)
  for (const k of at) assert.ok(Math.abs(windowAt(g, k.t) - k.x) <= S / 2 + 1e-9, `${k.t}: ${windowAt(g, k.t)}`)
  // a click near the one before doesn't move it
  assert.equal(windowAt(g, 9), windowAt(g, 13))
  // it starts where the first thing happens
  assert.ok(Math.abs(windowAt(g, 0) - S / 2) < 1e-9)
  // never faster than it can be followed, but for clicks that follow each other at once
  assert.equal(g.filter((x) => x.a !== x.b).length, 4)
})

test('without clicks it looks where the person zoomed in; without those, or when it shouldn’t follow, at the middle', () => {
  const zoom = { id: 'z', kind: 'zoom', start: 5, end: 9, fade: false, x: 0.7, y: 0.2, w: 0.3, h: 0.3, ease: 0.6 } as Overlay
  const p = { ...project([]), overlays: [zoom] }
  assert.ok(Math.abs(windowAt(path(p), 7) - (1 - S / 2)) < 0.02)
  assert.deepEqual(path(project([])).map((x) => [x.a, x.b]), [[0.5, 0.5]])
  assert.deepEqual(path(project([c(3, 0.1)]), false), [{ from: 0, to: 40, a: 0.5, b: 0.5 }])
})

test('it follows the cuts, and jumps with them instead of gliding', () => {
  const p = removeSpan(project([c(3, 0.1), c(20, 0.9), c(35, 0.2)]), 10, 18)
  const g = path(p)
  sound(g, 32)
  assert.ok(Math.abs(windowAt(g, 9.99) - S / 2) < 1e-6 && Math.abs(windowAt(g, 10.01) - (1 - S / 2)) < 1e-6)
})

test('a word that is cut out makes no jump', () => {
  const p = removeSpan(removeSpan(project([c(3, 0.1), c(20, 0.9)]), 12, 12.4), 8, 8.3)
  const g = path(p)
  sound(g, 39.3)
  assert.equal(g.filter((x) => x.a !== x.b).length, 1) // one glide, on the way to the second click
  assert.ok(Math.abs(windowAt(g, 13) - S / 2) < 1e-6)
})

test('a picture that is upright already is shown whole', () => {
  assert.ok(windowShare(500, 1000) < 1 === false)
  assert.deepEqual(uprightPath(project([c(3, 0.1)]), 40, 1.2, true), [{ from: 0, to: 40, a: 0.5, b: 0.5 }])
})

test('what lies on the upright picture is made for it, zooms go, the rest stays; the edit itself is not touched', () => {
  const p = withKeys({ ...newProject({ duration: 40, width: 1920, height: 1080, hasAudio: true }), clicks: { at: [c(3, 0.1)], ring: true, color: '#fbbf24' }, keys: { at: [{ t: 4, text: 'Ctrl + C' }] }, transcripts: { recording: { media: 'recording', made: 0, language: 'en', segments: [{ id: 's1', start: 1, end: 6, text: 'This is a rather long sentence that would never fit next to itself on a telephone' }] } } }, 16 / 9)
  const before = JSON.stringify(p)
  const zoomed = { ...p, overlays: [...p.overlays, { id: 'z', kind: 'zoom', start: 5, end: 9, fade: false, x: 0.7, y: 0.2, w: 0.3, h: 0.3, ease: 0.6 } as Overlay, { id: 'b', kind: 'blur', start: 0, end: 9, fade: false, x: 0, y: 0, w: 0.2, h: 0.2, mode: 'blur', strength: 5 } as Overlay] }
  const u = uprightProject(zoomed, { follow: true, captions: true })
  assert.ok(!u.overlays.some((o) => o.kind === 'zoom') && u.overlays.some((o) => o.kind === 'blur'))
  const on = u.overlays.filter(onWindow) as Array<Extract<Overlay, { kind: 'text' | 'note' | 'bubble' }>>
  assert.ok(on.some((o) => o.keys) && on.filter((o) => o.caption).length >= 2 && on.every((o) => o.x >= 0 && o.x + o.w <= 1.0001 && o.y >= 0 && o.y < 0.8))
  assert.equal(JSON.stringify(p), before)
  assert.ok(!uprightProject(zoomed, { follow: true, captions: false }).overlays.some((o) => o.caption))
})

test('the face camera keeps its corner, bigger, and clear of the captions', () => {
  for (const [x, y] of [[0.03, 0.05], [0.77, 0.05], [0.03, 0.6], [0.77, 0.6]]) {
    const b = uprightBox({ x, y, w: 0.2 }, 16 / 9)
    assert.ok(b.x >= 0.04 && b.x + b.w <= 0.96 && b.y >= 0.05 && b.y + b.w * (9 / 16) <= 0.7, JSON.stringify(b))
    assert.equal(b.x < 0.3, x < 0.3)
    assert.equal(b.y < 0.3, y < 0.3)
  }
})
