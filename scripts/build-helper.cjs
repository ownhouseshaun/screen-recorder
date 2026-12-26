'use strict'
// Compiles the Windows helper (native/win/SnapHelper.cs) with the C# compiler that every Windows has. Runs while packaging, and in the tests.
const { execFileSync, spawnSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.join(__dirname, '..')
const OUT = path.join(ROOT, 'resources', 'win', 'snap-helper.exe')

module.exports = function buildHelper(out = OUT) {
  if (process.platform !== 'win32') throw new Error('The Windows helper can only be built on Windows.')
  const csc = path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe')
  const src = path.join(ROOT, 'native', 'win')
  fs.mkdirSync(path.dirname(out), { recursive: true })
  // the app's own icon, because this program stands in for the app during an update
  const icon = path.join(path.dirname(out), 'icon.ico')
  const sizes = [16, 32, 48, 256]
  const made = spawnSync(require('ffmpeg-static'), ['-v', 'error', '-y', '-i', path.join(ROOT, 'resources', 'icon.png'),
    '-filter_complex', `split=${sizes.length}${sizes.map((n) => `[a${n}]`).join('')};${sizes.map((n) => `[a${n}]scale=${n}:${n}:flags=lanczos,format=${n === 256 ? 'rgba' : 'bgra'}[b${n}]`).join(';')}`,
    ...sizes.flatMap((n, i) => ['-map', `[b${n}]`, `-c:v:${i}`, n === 256 ? 'png' : 'bmp']), icon], { windowsHide: true, encoding: 'utf8' })
  if (made.status !== 0) throw new Error(`The icon could not be made: ${made.stderr}`)
  try {
    // winexe: a program without a console
    execFileSync(csc, ['/nologo', '/target:winexe', '/optimize+', '/codepage:65001', `/win32icon:${icon}`, `/win32manifest:${path.join(src, 'snap-helper.manifest')}`, '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll',
      `/lib:${path.join(path.dirname(csc), 'WPF')}`, '/r:UIAutomationClient.dll', '/r:UIAutomationTypes.dll', '/r:WindowsBase.dll',
      `/out:${out}`, path.join(src, 'SnapHelper.cs')], { windowsHide: true, encoding: 'utf8' })
  } catch (e) {
    throw new Error(`The Windows helper did not compile:\n${e.stdout || e.message}`)
  }
  return out
}
