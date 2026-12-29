'use strict'
// The real installer, used the way people use it (Windows only): installed, opened from the desktop, a recording made with the keyboard, and updated while somebody keeps
// clicking the shortcut. All of it from the outside, because nothing can look into the program (scripts/after-pack.cjs). The other tests look into a twin of it that was
// made with that lock open; here it is seen that the two are the same but for that lock.
//   node test/e2e/as-people-get-it.cjs <Screen-Snap-Setup-<version>.exe> <its twin> <folder with a newer real one>
const fs = require('node:fs')
const net = require('node:net')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { spawn, spawnSync } = require('node:child_process')
if (process.platform !== 'win32') { console.log('This test needs Windows. Skipped.'); process.exit(0) }
const ROOT = path.resolve(__dirname, '../..')
const RESULTS = path.join(ROOT, 'test-results', 'as-people-get-it')
fs.rmSync(RESULTS, { recursive: true, force: true })
fs.mkdirSync(RESULTS, { recursive: true })
const [setup, twin, newer] = process.argv.slice(2, 5).map((p) => path.resolve(p))
const versionOf = (f) => /Setup-(\d+\.\d+\.\d+)\.exe$/.exec(f)[1]
const next = path.join(newer, fs.readdirSync(newer).find((f) => /^Screen-Snap-Setup-[\d.]+\.exe$/.test(f)))
const [NOW, NEXT] = [versionOf(setup), versionOf(next)]
const DIR = 'C:\\Snap As People Get It'
const EXE = path.join(DIR, 'Screen Snap.exe')
const DATA = path.join(process.env.APPDATA, 'Screen Snap')
const WORK = path.join(DATA, 'updating')
const SHORTCUT = path.join(process.env.USERPROFILE, 'Desktop', 'Screen Snap.lnk')
const FFMPEG = require('../../scripts/ffmpeg.cjs')

const results = []
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const log = (...a) => console.log(`[${new Date().toISOString().slice(11, 23)}]`, ...a)
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); log(ok ? 'PASS' : 'FAIL', name, detail ? `— ${detail}` : ''); return ok }
const until = async (fn, ms, every = 300) => { const t0 = Date.now(); for (;;) { const v = await Promise.resolve().then(fn).catch(() => null); if (v) return v; if (Date.now() - t0 > ms) return null; await sleep(every) } }
const ps = (code) => String(spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', code], { encoding: 'utf8', windowsHide: true, timeout: 60000 }).stdout ?? '').trim()
const kill = async () => { for (const n of ['Screen Snap.exe', 'snap-helper.exe']) spawnSync('taskkill', ['/F', '/T', '/IM', n], { windowsHide: true }); await sleep(1500) }
const install = (file) => spawnSync(file, ['/S', '/currentuser', `/D=${DIR}`], { windowsHide: true, timeout: 300000 }).status
const version = () => { const asar = require('@electron/asar'); asar.uncacheAll(); return JSON.parse(asar.extractFile(path.join(DIR, 'resources', 'app.asar'), 'package.json').toString()).version }
/** The windows with this title that can be seen, of the app. */
const windows = () => ps("Get-Process 'Screen Snap' -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle } | ForEach-Object { $_.MainWindowTitle }").split(/\r?\n/).filter(Boolean)
const locked = () => { const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts/check-locked.cjs'), EXE], { encoding: 'utf8' }); return r.stdout.trim() }
const answers = (port) => new Promise((ok) => { const s = net.connect(port, '127.0.0.1'); s.once('connect', () => { s.destroy(); ok(true) }); s.once('error', () => ok(false)); setTimeout(() => { s.destroy(); ok(false) }, 2000) })
const click = () => spawn('explorer.exe', [SHORTCUT], { stdio: 'ignore' })
const press = (keys) => ps(`Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait('${keys}')`)
const all = (d) => fs.readdirSync(d, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.relative(d, path.join(e.parentPath ?? e.path, e.name))).sort()
const sum = (f) => createHash('sha256').update(fs.readFileSync(f)).digest('hex')

async function main() {
  await kill()
  // (what the tests before this one left; somebody who installs it for the first time has none of that)
  if (fs.existsSync(DATA)) fs.renameSync(DATA, `${DATA} before ${Date.now()}`)

  // ---- the twin the other tests looked into ----
  install(twin)
  await until(() => fs.existsSync(EXE) && version() === NOW, 60000)
  // (the compiler of Windows puts another number in the helper each time, so of that only the size can be the same)
  const seen = (f) => (/snap-helper\.exe$/.test(f) ? `${fs.statSync(path.join(DIR, f)).size} bytes` : sum(path.join(DIR, f)))
  const looked = { exe: fs.readFileSync(EXE), files: Object.fromEntries(all(DIR).map((f) => [f, seen(f)])), lock: locked() }
  await kill()

  // ---- the real one ----
  const code = install(setup)
  await until(() => fs.existsSync(EXE) && locked() === 'locked', 60000, 1000)
  check('As people get it: it is installed, and nothing can look into it', code === 0 && version() === NOW && locked() === 'locked', `${version()}, ${locked()}`)
  const exe = fs.readFileSync(EXE)
  let differs = 0
  for (let i = 0; i < Math.max(exe.length, looked.exe.length); i++) if (exe[i] !== looked.exe[i]) differs++
  const files = Object.fromEntries(all(DIR).map((f) => [f, seen(f)]))
  const other = [...new Set([...Object.keys(files), ...Object.keys(looked.files)])].filter((f) => files[f] !== looked.files[f] && !/^(Screen Snap|Uninstall Screen Snap)\.exe$/i.test(f))
  check('As people get it: what the other tests looked into is the same, but for the lock (one byte)', /NOT LOCKED/.test(looked.lock) && differs === 1 && !other.length, `${differs} byte of ${exe.length}; other files: ${other.join(', ') || 'all the same'}`)

  // ---- opened, and used, from the outside ----
  click()
  const open = await until(() => windows().includes('Screen Snap'), 60000)
  await sleep(5000)
  check('As people get it: a click on the desktop opens it, and it stays', open && windows().includes('Screen Snap'), windows().join(', '))
  await until(() => fs.existsSync(path.join(DATA, 'pending')), 20000)
  press('%+r') // Alt+Shift+R: it finds out what this computer can do, and counts down from 3
  await sleep(17000)
  press('%+r')
  const video = await until(() => { const f = fs.readdirSync(path.join(DATA, 'pending')).find((n) => /^Recording [^.]+\.mp4$/.test(n)); return f && windows().length && path.join(DATA, 'pending', f) }, 60000)
  const said = video ? spawnSync(FFMPEG, ['-hide_banner', '-i', video], { encoding: 'utf8', windowsHide: true }).stderr : ''
  const m = /Duration: (\d+):(\d+):([\d.]+)/.exec(said)
  const seconds = m ? +m[1] * 3600 + +m[2] * 60 + +m[3] : 0
  check('As people get it: a recording with the keyboard alone, from the first press to the second', seconds > 3 && seconds < 16 && /Video: h264/.test(said), `${seconds} s; ${fs.existsSync(path.join(DATA, 'pending')) ? fs.readdirSync(path.join(DATA, 'pending')).join(', ') : 'nothing'}`)
  check('As people get it: and the editor opens with it', await until(() => /Review/.test(ps("Add-Type -TypeDefinition 'using System; using System.Text; using System.Runtime.InteropServices; public class W { delegate bool E(IntPtr h, IntPtr p); [DllImport(\"user32.dll\")] static extern bool EnumWindows(E f, IntPtr p); [DllImport(\"user32.dll\")] static extern bool IsWindowVisible(IntPtr h); [DllImport(\"user32.dll\", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n); public static string All() { var r = new StringBuilder(); EnumWindows((h, p) => { if (IsWindowVisible(h)) { var s = new StringBuilder(200); GetWindowText(h, s, 200); r.Append(s).Append(\"|\"); } return true; }, IntPtr.Zero); return r.ToString(); } }'; [W]::All()")), 60000, 1000))
  await kill()

  // ---- another program tries to look in ----
  spawn(EXE, ['--inspect=9331', '--remote-debugging-port=9332'], { detached: true, stdio: 'ignore' }).unref()
  const up = await until(() => windows().includes('Screen Snap'), 60000)
  await sleep(3000)
  const got = { up: !!up, node: await answers(9331), page: await answers(9332) }
  check('As people get it: started by another program it lets nobody in', got.up && !got.node && !got.page, JSON.stringify(got))
  await kill()

  // ---- updated, while somebody keeps clicking ----
  const watch = path.join(RESULTS, 'window-watch.exe')
  spawnSync(path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', '/target:winexe', `/out:${watch}`, path.join(__dirname, 'window-watch.cs')], { windowsHide: true })
  const rounds = Number(process.env.ROUNDS) || 3
  for (let round = 1; round <= rounds; round++) {
    if (round > 1) { await kill(); install(setup); await until(() => version() === NOW, 60000) }
    click()
    await until(() => windows().includes('Screen Snap'), 60000)
    await sleep(3000)
    const [gapLog, gapStop] = [path.join(RESULTS, `gap-${round}.log`), path.join(RESULTS, `gap-${round}-stop`)]
    spawn(watch, ['gap', EXE, gapLog, gapStop], { stdio: 'ignore' })
    fs.mkdirSync(WORK, { recursive: true })
    const helper = path.join(WORK, 'snap-helper.exe')
    fs.copyFileSync(path.join(DIR, 'resources', 'bin', 'snap-helper.exe'), helper)
    const before = fs.existsSync(path.join(WORK, 'update.log')) ? fs.readFileSync(path.join(WORK, 'update.log'), 'utf8').length : 0
    // (as the app does it when "Restart to update" is pressed: it hands over to the helper, and closes)
    const p = spawn(helper, ['update', '--installer', next, '--app', EXE, '--pid', '0', '--version', NEXT, '--work', WORK, '--open', '1'], { cwd: WORK, stdio: 'ignore' })
    const ended = new Promise((r) => p.once('exit', r))
    spawnSync('taskkill', ['/IM', 'Screen Snap.exe'], { windowsHide: true })
    let over = null
    void ended.then((c) => { over = c })
    let clicks = 0
    for (const t = Date.now(); over === null && Date.now() - t < 120000; clicks++) { click(); await sleep(400) }
    await sleep(4000)
    fs.writeFileSync(gapStop, '')
    const wrote = fs.readFileSync(path.join(WORK, 'update.log'), 'utf8').slice(before)
    const gaps = fs.readFileSync(gapLog, 'utf8').trim().split(/\r?\n/).filter((l) => /missing/.test(l)).length
    log(wrote.trim())
    check(`As people get it: updated (${round}), with ${clicks} clicks on the shortcut meanwhile: there is something to open all the time`, over === 0 && version() === NEXT && !gaps, `ended with ${over}; ${version()}; ${gaps} gaps${/not in one step/.test(wrote) ? '; the stand-in came in two steps' : ''}`)
    check(`As people get it: and the new version is open, and as closed to others as this one (${round})`, windows().includes('Screen Snap') && locked() === 'locked', `${windows().join(', ')}; ${locked()}`)
  }
  await kill()
}

const late = sleep(25 * 60_000).then(() => { throw new Error('it took more than 25 minutes') })
Promise.race([main(), late]).catch((e) => check('As people get it: the test went through', false, String(e.stack ?? e).slice(0, 900))).finally(() => {
  const bad = results.filter((r) => !r.ok)
  console.log(`${results.length - bad.length}/${results.length} as-people-get-it checks passed`)
  for (const b of bad) console.log(`  FAILED: ${b.name} — ${b.detail}`)
  process.exit(bad.length || !results.length ? 1 : 0)
})
