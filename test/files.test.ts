import assert from 'node:assert/strict'
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { sanitizeFileName } from '../src/main/filenames.ts'
import { fileTrouble, gone, patience, unfinishedFor, writeSafely } from '../src/main/files.ts'

const dir = mkdtempSync(join(tmpdir(), 'snap-files-'))
after(() => rmSync(dir, { recursive: true, force: true }))

test('a small file is written all at once: when it can’t be, the old one stays, and nothing half-made is left', () => {
  const f = join(dir, 'settings.json')
  writeSafely(f, '{"a":1}')
  assert.equal(readFileSync(f, 'utf8'), '{"a":1}')
  writeSafely(f, new Uint8Array([123, 125]))
  assert.equal(readFileSync(f, 'utf8'), '{}')
  writeSafely(f, 'é日'.repeat(50_000))
  assert.equal(readFileSync(f, 'utf8'), 'é日'.repeat(50_000))
  // (a folder is in the way of the new one)
  mkdirSync(`${f}.tmp`)
  assert.throws(() => writeSafely(f, 'new'))
  assert.equal(readFileSync(f, 'utf8').length, 100_000)
  rmSync(`${f}.tmp`, { recursive: true })
  const there = join(dir, 'folder')
  mkdirSync(join(there, 'x'), { recursive: true })
  assert.throws(() => writeSafely(there, 'new'))
  assert.deepEqual(readdirSync(dir).sort(), ['folder', 'settings.json'])
})

test('deleting says whether it worked, and is no error', () => {
  const f = join(dir, 'x.mp4')
  writeFileSync(f, 'x')
  const held = openSync(f, 'r')
  gone(f, 1)
  closeSync(held)
  assert.ok(gone(f) && !existsSync(f))
  assert.ok(gone(join(dir, 'was never there')))
})

test('a video is made next to the one it replaces, with the same ending', () => {
  assert.equal(unfinishedFor(join('v', 'My film.mp4')), join('v', 'My film.unfinished.mp4'))
  assert.equal(unfinishedFor(join('a.b', 'x.pc.m4a')), join('a.b', 'x.pc.unfinished.m4a'))
})

test('what goes wrong with a file is said in words that help', () => {
  const at = join('E:', 'Videos', 'x.mp4')
  assert.match(fileTrouble("ENOENT: no such file or directory, mkdir 'E:\\Videos'", at), /can’t be found. Is it on a drive that is not connected/)
  assert.match(fileTrouble('Error writing trailer: No space left on device', at), /not enough room/)
  assert.match(fileTrouble('EPERM: operation not permitted, open', at), /doesn’t let Screen Snap write/)
  assert.match(fileTrouble('EBUSY: resource busy or locked, rename', at), /open in another program/)
  assert.equal(fileTrouble('something else', at), 'something else')
})

test('a big recording gets the time that copying it takes on a slow disk', () => {
  assert.equal(patience(1e6), 10 * 60_000)
  assert.ok(patience(100e9) > 6 * 3600_000)
})

test('a name that is no file for Windows is changed a little, and a very long one is shortened', () => {
  assert.equal(sanitizeFileName('nul', 'x'), '_nul.mp4')
  assert.equal(sanitizeFileName('CON.mp4', 'x'), '_CON.mp4')
  assert.equal(sanitizeFileName('com1.first', 'x', 'png'), '_com1.first.png')
  assert.equal(sanitizeFileName('Console', 'x'), 'Console.mp4')
  assert.equal(sanitizeFileName('a'.repeat(400), 'x').length, 154)
  assert.equal(sanitizeFileName('My video', 'x'), 'My video.mp4')
})
