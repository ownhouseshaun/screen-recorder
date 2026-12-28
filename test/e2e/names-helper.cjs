'use strict'
// Does the Windows helper say what was clicked, also right after it was started and on a busy computer? (names-helper.ps1; on a small program of its own.)
const path = require('node:path')
const { spawn, spawnSync } = require('node:child_process')
const { says } = require('./window-suite.cjs')

/** `helpers`: the programs to try, `times`: how often. Returns what the script prints, a line for each program, first on a calm computer and then on a busy one. */
async function namesHelper(helpers, times) {
  const ps = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File']
  const form = spawn('powershell.exe', [...ps, path.join(__dirname, 'guide-form.ps1')], { windowsHide: true })
  try {
    const [x, y] = (await says(form, 'guide-form.ps1')).trim().split(' ')[2].split(',')
    const r = spawnSync('powershell.exe', [...ps, path.join(__dirname, 'names-helper.ps1'), helpers.join(';'), x, y, String(times)], { encoding: 'utf8', windowsHide: true, timeout: 240000 })
    return `${r.stdout}${r.stderr}`.trim()
  } finally {
    form.stdin.end('\n')
  }
}

/** A program inside a Store package can't be started from outside it: a copy of it can. */
function startable(exe) {
  if (!/\\WindowsApps\\/i.test(exe)) return exe
  const to = path.join(require('node:os').tmpdir(), 'outside-the-store', path.basename(exe))
  require('node:fs').mkdirSync(path.dirname(to), { recursive: true })
  require('node:fs').copyFileSync(exe, to)
  return to
}

module.exports = { namesHelper, startable }
if (require.main === module) namesHelper(process.argv.slice(3), Number(process.argv[2])).then((t) => console.log(t))
