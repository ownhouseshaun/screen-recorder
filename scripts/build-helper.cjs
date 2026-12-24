'use strict'
// Compiles the Windows helper (native/win/SnapHelper.cs) with the C# compiler that every Windows has. Runs while packaging, and in the tests.
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.join(__dirname, '..')
const OUT = path.join(ROOT, 'resources', 'win', 'snap-helper.exe')

module.exports = function buildHelper(out = OUT) {
  if (process.platform !== 'win32') throw new Error('The Windows helper can only be built on Windows.')
  const csc = path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe')
  const src = path.join(ROOT, 'native', 'win')
  fs.mkdirSync(path.dirname(out), { recursive: true })
  try {
    // winexe: a program without a console
    execFileSync(csc, ['/nologo', '/target:winexe', '/optimize+', '/codepage:65001', `/win32manifest:${path.join(src, 'snap-helper.manifest')}`, '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll',
      `/out:${out}`, path.join(src, 'SnapHelper.cs')], { windowsHide: true, encoding: 'utf8' })
  } catch (e) {
    throw new Error(`The Windows helper did not compile:\n${e.stdout || e.message}`)
  }
  return out
}
