import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cleanKeys, hasKeys, isOwnShortcut, keyName, keyOverlays, MOST_KEYS, shortcutLabel, withKeys, withoutKeys } from '../src/shared/key-labels.ts'
import { parseKey, videoKeys } from '../src/main/click-times.ts'
import { newProject, removeSpan, type Project } from '../src/shared/project.ts'

const project = (at: Array<[number, string]>, duration = 60): Project => ({ ...newProject({ duration, width: 1920, height: 1080, hasAudio: false }), keys: { at: at.map(([t, text]) => ({ t, text })) } })
const A = 16 / 9

test('shortcuts get the names people know them by; anything that could be typing is not a shortcut', () => {
  assert.equal(shortcutLabel(67, 1), 'Ctrl + C')
  assert.equal(shortcutLabel(84, 1 | 4), 'Ctrl + Shift + T')
  assert.equal(shortcutLabel(83, 8 | 4), 'Win + Shift + S')
  assert.equal(shortcutLabel(9, 2), 'Alt + Tab')
  assert.equal(shortcutLabel(116, 0), 'F5')
  assert.equal(shortcutLabel(187, 1), 'Ctrl + =')
  for (let vk = 0; vk < 256; vk++) for (const mods of [0, 4]) assert.ok(shortcutLabel(vk, mods) === null || (vk >= 112 && vk <= 135), `${vk} ${mods}`)
  assert.equal(keyName(255), null)
})

test('the app’s own shortcuts are recognised however they are written', () => {
  assert.ok(isOwnShortcut('Alt + Shift + R', ['Alt+Shift+R', '']))
  assert.ok(isOwnShortcut('Ctrl + Alt + ↑', ['Alt+Control+Up']))
  assert.ok(isOwnShortcut('Win + Print Screen', ['Super+PrintScreen']))
  assert.ok(!isOwnShortcut('Alt + R', ['Alt+Shift+R']))
})

test('a line from the helper is read, and gets its time in the video, also after a pause', () => {
  const T = 1766570000000
  assert.deepEqual(parseKey(`key ${T} 67 1\r`), { at: T, vk: 67, mods: 1 })
  for (const l of ['', 'key 5 67 1', `key ${T} 67`, `down ${T} 6 1`, `key ${T} 6777 1`]) assert.equal(parseKey(l), null)
  const stretches = [{ clock: T, offset: 0, length: 10 }, { clock: T + 60000, offset: 10, length: 5 }]
  const k = (s: number, vk: number, mods: number): { at: number; vk: number; mods: number } => ({ at: T + s * 1000, vk, mods })
  assert.deepEqual(videoKeys([k(-1, 67, 1), k(2, 67, 1), k(3, 65, 0), k(30, 86, 1), k(61.5, 86, 1), k(62, 82, 6)], stretches, ['Alt+Shift+R']), [{ t: 2, text: 'Ctrl + C' }, { t: 11.5, text: 'Ctrl + V' }])
})

test('they become pieces of text that never overlap, and the same one again is counted', () => {
  const o = keyOverlays(project([[5, 'Ctrl + C'], [5.6, 'Ctrl + V'], [20, 'Ctrl + Z'], [20.5, 'Ctrl + Z'], [21.4, 'Ctrl + Z'], [40, 'Ctrl + S']]), A)
  assert.deepEqual(o.map((x) => x.text), ['Ctrl + C', 'Ctrl + V', 'Ctrl + Z  ×3', 'Ctrl + S'])
  assert.deepEqual(o.map((x) => x.start), [5, 5.6, 20, 40])
  for (let i = 1; i < o.length; i++) assert.ok(o[i].start >= o[i - 1].end - 1e-9)
  for (const x of o) assert.ok(x.end > x.start && x.x >= 0 && x.x + x.w <= 1 && Math.abs(x.x + x.w / 2 - 0.5) < 1e-9)
})

test('they follow the cuts, can be put back and taken away, and leave everything else alone', () => {
  let p = project([[5, 'Ctrl + C'], [12, 'Ctrl + V'], [30, 'Ctrl + S']])
  p = removeSpan(p, 10, 20)
  p = withKeys(p, A)
  assert.deepEqual(p.overlays.map((o) => 'text' in o && [o.text, Math.round(o.start)]), [['Ctrl + C', 5], ['Ctrl + S', 20]])
  assert.equal(withKeys(p, A).overlays.length, 2)
  assert.ok(hasKeys(p) && !hasKeys(withoutKeys(p)))
  assert.ok(withKeys(p, A, 'top').overlays.every((o) => 'y' in o && o.y < 0.2))
})

test('a file that is broken or tampered with gives only sound shortcuts, and there is an end to how many', () => {
  assert.deepEqual(cleanKeys('x'), [])
  assert.deepEqual(cleanKeys([{ t: 2, text: 'Ctrl + C' }, { t: -1, text: 'x' }, { t: 1 }, null, { t: 3, text: 'a'.repeat(80) }, { t: 1, text: 'a\nb' }]), [{ t: 2, text: 'Ctrl + C' }])
  assert.equal(keyOverlays(project(Array.from({ length: 900 }, (_, i) => [i * 2, `Ctrl + ${i % 9}`]), 1900), A).length, MOST_KEYS)
})
