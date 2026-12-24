import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { hiddenArgs, hideConsoles } from '../src/main/hide-consoles.ts'

const require = createRequire(import.meta.url)

test('the Windows helper compiles, has no console, and lists the monitors', { skip: process.platform !== 'win32', timeout: 60000 }, () => {
  const exe = require('../scripts/build-helper.cjs')(join(mkdtempSync(join(tmpdir(), 'helper-')), 'snap-helper.exe'))
  assert.ok(Array.isArray(JSON.parse(execFileSync(exe, ['displays'], { encoding: 'utf8', windowsHide: true }))))
  const file = readFileSync(exe)
  const pe = file.readUInt32LE(0x3c)
  assert.equal(file.readUInt16LE(pe + 24 + 68), 2) // 2 = a program with windows, 3 = a console program
})

test('whatever this app starts on Windows, its console stays hidden', () => {
  const cb = (): void => undefined
  assert.deepEqual(hiddenArgs(['a']), ['a', { windowsHide: true }])
  assert.deepEqual(hiddenArgs(['a', ['x']]), ['a', ['x'], { windowsHide: true }])
  assert.deepEqual(hiddenArgs(['a', ['x'], cb]), ['a', ['x'], { windowsHide: true }, cb])
  assert.deepEqual(hiddenArgs(['a', ['x'], { shell: true }, cb]), ['a', ['x'], { windowsHide: true, shell: true }, cb])
  assert.deepEqual(hiddenArgs(['a', [], { windowsHide: false }]), ['a', [], { windowsHide: false }])
  assert.deepEqual(hiddenArgs(['a', cb]), ['a', { windowsHide: true }, cb])
  const calls: unknown[][] = []
  const fake: Record<string, unknown> = {}
  for (const n of ['spawn', 'spawnSync', 'execFile', 'execFileSync', 'exec', 'execSync']) fake[n] = (...a: unknown[]) => calls.push(a)
  hideConsoles(fake)
  for (const n of Object.keys(fake)) (fake[n] as (...a: unknown[]) => void)('program')
  assert.equal(calls.length, 6)
  assert.ok(calls.every((c) => (c[1] as { windowsHide: boolean }).windowsHide))
})

test('no part of the app uses PowerShell, a command prompt or a script', () => {
  const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.ts$/.test(e.name) ? [join(dir, e.name)] : []))
  const root = new URL('../src/main', import.meta.url)
  for (const f of files(process.platform === 'win32' ? root.pathname.slice(1) : root.pathname)) {
    const code = readFileSync(f, 'utf8')
    assert.ok(!/powershell|pwsh|cmd\.exe|\.ps1|\.bat\b|wscript|shell:\s*true/i.test(code), f)
    // the helper is the one program that is there to show a window
    if (!/helper\.ts$|hide-consoles\.ts$/.test(f)) assert.ok(!/windowsHide:\s*false/.test(code), f)
  }
  assert.match(readFileSync(join(process.platform === 'win32' ? root.pathname.slice(1) : root.pathname, 'index.ts'), 'utf8'), /^import '\.\/hide-consoles\.ts'/)
})
