import { test } from 'node:test'
import assert from 'node:assert/strict'
import { backdropLayout, BACKDROPS, cleanBackdrop, NEW_BACKDROP, type Backdrop } from '../src/shared/backdrop.ts'
import { isPlain, newProject } from '../src/shared/project.ts'

const b = (more: Partial<Backdrop> = {}): Backdrop => ({ colors: ['#112233', '#445566'], ...NEW_BACKDROP, ...more })

test('the recording keeps every pixel: the video gets bigger, in the same shape', () => {
  const l = backdropLayout(1920, 1080, b({ pad: 0.06 }))
  assert.deepEqual([l.w, l.h], [1920, 1080])
  assert.deepEqual([l.x, l.y], [116, 64])
  assert.deepEqual([l.width, l.height], [2152, 1208])
  assert.ok(Math.abs(l.width / l.height - 16 / 9) < 0.01)
})

test('a very big recording is made smaller instead, so the usual encoders can still save it', () => {
  for (const [W, H] of [[3840, 2160], [5120, 1440], [2160, 3840]]) {
    const l = backdropLayout(W, H, b({ pad: 0.1 }))
    assert.deepEqual([l.width, l.height], [W, H])
    assert.ok(l.w < W && l.h < H && Math.abs(l.w / l.h - W / H) < 0.01)
  }
})

test('everything falls on even pixels and inside the video, whatever the size', () => {
  for (const [W, H] of [[1872, 1002], [640, 360], [98, 1700], [16, 16], [1366, 768], [4000, 1200]]) for (const pad of [0.02, 0.05, 0.16]) for (const radius of [0, 60]) {
    const l = backdropLayout(W, H, b({ pad, radius }))
    for (const n of [l.width, l.height, l.x, l.y, l.w, l.h]) assert.equal(n % 2, 0, `${W}×${H} ${pad}: ${JSON.stringify(l)}`)
    assert.equal(l.x * 2 + l.w, l.width)
    assert.equal(l.y * 2 + l.h, l.height)
    assert.ok(l.x > 0 && l.y > 0 && l.radius <= l.h / 2)
  }
})

test('a background that is broken or out of range is made right or left out', () => {
  assert.equal(cleanBackdrop(null), null)
  assert.equal(cleanBackdrop({ colors: ['#112233'] }), null)
  assert.equal(cleanBackdrop({ colors: ['red', 'url(x)'] }), null)
  assert.deepEqual(cleanBackdrop({ colors: ['#112233', '#445566'], pad: 9, radius: -3, shadow: 'x' }), { colors: ['#112233', '#445566'], pad: 0.16, radius: 0, shadow: true })
  for (const p of BACKDROPS) assert.ok(cleanBackdrop({ colors: p.colors }))
})

test('a recording with a background is not untouched', () => {
  const p = newProject({ duration: 10, width: 1920, height: 1080, hasAudio: true })
  assert.equal(isPlain(p, 10), true)
  assert.equal(isPlain({ ...p, backdrop: b() }, 10), false)
})
