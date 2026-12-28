import { test } from 'node:test'
import assert from 'node:assert/strict'
import { autoZooms, clicksOnTimeline, clickAt, cleanClicks, clipClicks, remakeAutoZooms, removeAutoZooms, RING_SECONDS, whenZoomed, ZOOM_LEVELS, type Click } from '../src/shared/auto-zoom.ts'
import { isPlain, newProject, removeSpan, setClipSpeed, zoomState, type Project, type ZoomOverlay } from '../src/shared/project.ts'

const project = (at: Click[], duration = 60): Project => ({
  ...newProject({ duration, width: 1920, height: 1080, hasAudio: false }), clicks: { at, ring: true, color: '#fbbf24', every: true }
})
const c = (t: number, x = 0.5, y = 0.5): Click => ({ t, x, y })
const zooms = (p: Project, level: 'gentle' | 'normal' | 'close' = 'normal'): ZoomOverlay[] => autoZooms(p, level)
/** Where a point of the recording is in the zoomed picture (0–1 = in view). */
const seen = (z: ZoomOverlay[], t: number, x: number, y: number): { x: number; y: number; z: number } => {
  const s = zoomState(z, t)
  return { x: (x - s.cx) * s.z + 0.5, y: (y - s.cy) * s.z + 0.5, z: s.z }
}

/** A recording in which Z was pressed after a click at `spots`. */
const pressed = (spots: Click[], at: Click[] = []): Project => ({ ...project(at), clicks: { at, spots, ring: true, color: '#fbbf24' } })

test('the video zooms in where Z was pressed after a click, and never because of a click alone', () => {
  // clicking about to get somewhere: nothing
  assert.equal(autoZooms(pressed([], [c(5, 0.2, 0.2), c(10, 0.8, 0.7), c(20, 0.5, 0.5)])).length, 0)
  assert.equal(remakeAutoZooms(pressed([], [c(5)])).overlays.length, 0)
  // with Z: right there, also with clicks before and after it
  const z = autoZooms(pressed([c(12, 0.3, 0.7)], [c(5, 0.2, 0.2), c(16, 0.9, 0.1)]))
  assert.equal(z.length, 1)
  const s = seen(z, 12, 0.3, 0.7)
  assert.ok(Math.abs(s.z - ZOOM_LEVELS.normal) < 0.001 && Math.abs(s.x - 0.5) < 0.005 && Math.abs(s.y - 0.5) < 0.005, JSON.stringify(s))
  assert.ok(Math.abs(seen(z, 14.4, 0.3, 0.7).z - ZOOM_LEVELS.normal) < 0.001, 'time enough to look at it')
  assert.equal(zoomState(z, 16.5).z, 1)
})

test('a click and then Z: the picture is there for the click already', () => {
  const z = autoZooms(pressed([c(12, 0.3, 0.7)], [c(10.6, 0.3, 0.7), c(11, 0.9, 0.9)]))
  assert.equal(z.length, 1)
  const s = seen(z, 10.6, 0.3, 0.7)
  assert.ok(Math.abs(s.z - ZOOM_LEVELS.normal) < 0.001 && Math.abs(s.x - 0.5) < 0.005, JSON.stringify(s))
  // a click somewhere else, or long ago, has nothing to do with it
  for (const k of [c(11.5, 0.8, 0.2), c(8, 0.3, 0.7)]) assert.ok(Math.abs(autoZooms(pressed([c(12, 0.3, 0.7)], [k]))[0].start - (12 - 0.95)) < 1e-6)
})

test('pressing it again: on the same spot the picture stays there, on another it moves on, also right before Stop', () => {
  assert.equal(autoZooms(pressed([c(10, 0.3, 0.3), c(13, 0.3, 0.3)])).length, 1)
  const two = autoZooms(pressed([c(10, 0.2, 0.2), c(14, 0.8, 0.8)]))
  assert.equal(two.length, 2)
  for (let t = 10; t <= 14; t += 0.1) assert.ok(Math.abs(zoomState(two, t).z - ZOOM_LEVELS.normal) < 0.01, `at ${t}`)
  assert.equal(autoZooms(pressed([c(59.5, 0.5, 0.5)])).length, 1)
})

test('who wants a zoom at every click can still ask for that', () => {
  const p = pressed([c(30, 0.5, 0.5)], [c(10, 0.2, 0.2), c(20, 0.8, 0.8)])
  assert.equal(autoZooms(p).length, 1)
  assert.equal(autoZooms({ ...p, clicks: { ...p.clicks!, every: true } }).length, 2)
})

test('one click: the picture has zoomed in on it by the time it happens, stays a moment, and goes back', () => {
  const p = project([c(10, 0.3, 0.7)])
  const z = zooms(p)
  assert.equal(z.length, 1)
  assert.equal(z[0].auto, 'made')
  const f = ZOOM_LEVELS.normal
  const at = seen(z, 10, 0.3, 0.7)
  assert.ok(Math.abs(at.z - f) < 0.001 && Math.abs(at.x - 0.5) < 0.01 && Math.abs(at.y - 0.5) < 0.01, JSON.stringify(at))
  assert.ok(Math.abs(seen(z, 11.4, 0.3, 0.7).z - f) < 0.001, 'still there more than a second later')
  assert.equal(zoomState(z, 8).z, 1)
  assert.equal(zoomState(z, 14).z, 1)
})

test('every click is in the exact middle of the picture when it happens, also with others near it', () => {
  // (it once took the middle between clicks that were not far apart, and then none of them was)
  const at = [c(10, 0.3, 0.3), c(12, 0.4, 0.35), c(14.5, 0.35, 0.45), c(16, 0.6, 0.6), c(17.2, 0.55, 0.52), c(30, 0.7, 0.4)]
  for (const level of ['normal', 'close'] as const) {
    const z = zooms(project(at), level)
    for (const k of at) {
      const s = seen(z, k.t, k.x, k.y)
      assert.ok(Math.abs(s.x - 0.5) < 0.005 && Math.abs(s.y - 0.5) < 0.005 && Math.abs(s.z - ZOOM_LEVELS[level]) < 0.01, `${JSON.stringify(k)}: ${JSON.stringify(s)}`)
    }
  }
})

test('a double click, or a few clicks on the same spot, is one zoom', () => {
  assert.equal(zooms(project([c(10, 0.3, 0.3), c(10.2, 0.301, 0.3), c(12, 0.31, 0.31)])).length, 1)
})

test('near the edge of the screen the spot is as near to the middle as the screen allows, and always in view', () => {
  for (const [x, y] of [[0.02, 0.5], [0.99, 0.01], [0.5, 0.97], [0, 0]]) {
    const z = zooms(project([c(10, x, y)]))
    const s = seen(z, 10, x, y)
    const half = 0.5 / ZOOM_LEVELS.normal
    assert.ok(Math.abs(s.x - (x < half ? x / half / 2 : x > 1 - half ? 1 - (1 - x) / half / 2 : 0.5)) < 0.005, `${x}: ${s.x}`)
    assert.ok(Math.abs(s.y - (y < half ? y / half / 2 : y > 1 - half ? 1 - (1 - y) / half / 2 : 0.5)) < 0.005, `${y}: ${s.y}`)
  }
})

test('the next spot soon after is a pan: the picture never goes out and in again, and never closer than asked', () => {
  const at = [c(10, 0.2, 0.2), c(13, 0.85, 0.8)]
  const z = zooms(project(at))
  assert.equal(z.length, 2)
  for (let t = 10; t <= 13; t += 0.05) {
    const s = zoomState(z, t)
    assert.ok(Math.abs(s.z - ZOOM_LEVELS.normal) < 0.01, `at ${t.toFixed(2)} s it is ${s.z.toFixed(3)}`)
  }
  for (const k of at) {
    const s = seen(z, k.t, k.x, k.y)
    assert.ok(s.x >= 0 && s.x <= 1 && s.y >= 0 && s.y <= 1, JSON.stringify(s))
  }
})

test('spots far apart in time are zooms of their own with the whole screen in between', () => {
  const z = zooms(project([c(10, 0.2, 0.2), c(20, 0.8, 0.8)]))
  assert.equal(z.length, 2)
  assert.equal(zoomState(z, 15).z, 1)
})

test('quick clicking all over the screen gives no zoom: it would only make people seasick', () => {
  const at = Array.from({ length: 12 }, (_, i) => c(10 + i * 0.5, i % 2 ? 0.05 : 0.95, i % 3 ? 0.1 : 0.9))
  assert.equal(zooms(project(at)).length, 0)
})

test('two quick clicks a little apart are both kept in view with a wider zoom', () => {
  const at = [c(10, 0.3, 0.5), c(10.5, 0.78, 0.5)]
  const z = zooms(project(at))
  assert.equal(z.length, 1)
  for (const k of at) {
    const s = seen(z, k.t, k.x, k.y)
    assert.ok(s.x > 0.02 && s.x < 0.98 && s.z > 1.2, JSON.stringify(s))
  }
})

test('zooms stay inside the video, whatever the clicks', () => {
  let seed = 7
  const rnd = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647
  for (let round = 0; round < 300; round++) {
    const total = 5 + rnd() * 60
    const at = Array.from({ length: Math.floor(rnd() * 40) }, () => c(rnd() * total, rnd(), rnd())).sort((a, b) => a.t - b.t)
    const z = zooms(project(at, total))
    z.forEach((o, i) => {
      assert.ok(o.start >= 0 && o.end <= total + 1e-6 && o.end - o.start >= 1, `${o.start}-${o.end} of ${total}`)
      assert.ok(o.x >= -1e-9 && o.y >= -1e-9 && o.x + o.w <= 1 + 1e-9 && o.y + o.h <= 1 + 1e-9)
      if (i > 1) assert.ok(z[i - 2].end <= o.start + 1e-6, 'never three at once')
      if (i > 0 && z[i - 1].end > o.start) assert.ok(Math.abs(z[i - 1].end - o.start - o.ease) < 1e-6, 'a pan overlaps by exactly the glide')
    })
    for (let t = 0; t < total; t += 0.1) assert.ok(zoomState(z, t).z <= ZOOM_LEVELS.normal + 0.001)
    // a click made while the picture is still is in view
    for (const k of at) {
      if (k.t > total - 0.8) continue // on the way to Stop
      const s = seen(z, k.t, k.x, k.y)
      const holding = z.some((o) => k.t >= o.start + o.ease && k.t <= o.end - o.ease)
      if (holding && s.z > 1) assert.ok(s.x > -0.001 && s.x < 1.001 && s.y > -0.001 && s.y < 1.001, JSON.stringify({ k, s }))
    }
  }
})

test('a drag is followed from where it starts to where it ends, but only presses get a ring', () => {
  const p = project([c(10, 0.35, 0.5), { ...c(11.5, 0.6, 0.55), up: true }])
  const z = zooms(p)
  for (const [t, x, y] of [[10, 0.35, 0.5], [11.5, 0.6, 0.55]]) {
    const s = seen(z, t, x, y)
    assert.ok(Math.abs(s.x - 0.5) < 0.005 && Math.abs(s.y - 0.5) < 0.005, JSON.stringify(s))
  }
  assert.equal(clipClicks(p, p.clips[0]).length, 1)
})

test('cuts, speed and crop: the zooms land where the clicks are in the edited video', () => {
  let p = project([c(10, 0.3, 0.3), c(30, 0.6, 0.6)])
  p = removeSpan(p, 0, 5)
  assert.deepEqual(clicksOnTimeline(p).map((k) => +k.t.toFixed(3)), [5, 25])
  p = setClipSpeed(p, p.clips[0].id, 2)!
  assert.deepEqual(clicksOnTimeline(p).map((k) => +k.t.toFixed(3)), [2.5, 12.5])
  p = { ...p, crop: { x: 0.5, y: 0.5, width: 0.5, height: 0.5 } }
  const k = clicksOnTimeline(p)
  assert.equal(k.length, 1, 'the click outside the crop is gone')
  assert.ok(Math.abs(k[0].x - 0.2) < 1e-9 && Math.abs(k[0].y - 0.2) < 1e-9)
})

test('making them again replaces the untouched ones and works round the ones the person changed or made', () => {
  let p = project([c(10, 0.3, 0.3), c(30, 0.6, 0.6)])
  p = remakeAutoZooms(p, 'normal')
  assert.equal(p.overlays.length, 2)
  const changed = { ...(p.overlays[0] as ZoomOverlay), auto: 'changed' as const, x: 0.1 }
  const own: ZoomOverlay = { ...(p.overlays[0] as ZoomOverlay), id: 'own', auto: undefined, start: 40, end: 44 }
  p = { ...p, overlays: [changed, p.overlays[1], own] }
  const again = remakeAutoZooms(p, 'close')
  assert.equal(again.overlays.length, 3)
  assert.ok(again.overlays.includes(changed) && again.overlays.includes(own))
  assert.ok(Math.abs(1 / (again.overlays[2] as ZoomOverlay).w - ZOOM_LEVELS.close) < 0.01)
  assert.deepEqual(removeAutoZooms(again).overlays, [own], 'removing takes the changed one too, never the person’s own')
})

test('a changed zoom keeps its neighbour: the pan from one to the other is made again too', () => {
  let p = remakeAutoZooms(project([c(10, 0.2, 0.2), c(12.5, 0.8, 0.8)]))
  assert.equal(p.overlays.length, 2)
  p = { ...p, overlays: [{ ...(p.overlays[0] as ZoomOverlay), auto: 'changed', ease: 0.5 }, p.overlays[1]] }
  assert.deepEqual(remakeAutoZooms(p).overlays.map((o) => [o.start, o.end]), p.overlays.map((o) => [o.start, o.end]))
})

test('the ring: the latest press within its half second, at its place', () => {
  const list = [c(1, 0.1, 0.1), c(1.2, 0.2, 0.2), c(5, 0.5, 0.5)]
  assert.equal(clickAt(list, 0.99), null)
  const r = clickAt(list, 1.1)!
  assert.ok(r.click === list[0] && Math.abs(r.p - 0.1 / RING_SECONDS) < 1e-9)
  assert.equal(clickAt(list, 1.25)!.click, list[1])
  assert.equal(clickAt(list, 1.2 + RING_SECONDS + 0.01), null)
})

test('a recording with rings to show is not untouched; without clicks, or with the ring off, it is', () => {
  const p = project([c(10)])
  assert.ok(!isPlain(p, 60))
  assert.ok(isPlain({ ...p, clicks: { ...p.clicks!, ring: false } }, 60))
  assert.ok(isPlain(project([]), 60))
})

test('a clicks file that is broken or tampered with gives only sound clicks', () => {
  assert.deepEqual(cleanClicks(null), [])
  assert.deepEqual(cleanClicks([{ t: 2, x: 0.5, y: 0.5 }, { t: 'a', x: 1, y: 1 }, { t: 1, x: 0.1, y: 0.2, up: true }, { t: 3, x: 7, y: 0 }, null]), [{ t: 1, x: 0.1, y: 0.2, up: true }, { t: 2, x: 0.5, y: 0.5 }])
  assert.deepEqual(cleanClicks([{ t: 1, x: 0.5, y: 0.5, zoom: true }, { t: 2, x: 0.5, y: 0.5, zoom: 'yes' }]), [{ t: 1, x: 0.5, y: 0.5, zoom: true }, { t: 2, x: 0.5, y: 0.5 }])
})

test('it says when it zooms in', () => {
  const at = (...t: number[]): string => whenZoomed(remakeAutoZooms(pressed(t.map((x) => c(x, 0.2, 0.2)))))
  assert.equal(at(), '')
  assert.match(at(25), /^at 0:2[45]$/)
  assert.match(at(10, 25, 40), /^at 0:(09|10), 0:2[45] and 0:(39|40)$/)
  assert.match(at(5, 15, 25, 35, 45, 55), /^6 times, first at 0:0[45]$/)
})
