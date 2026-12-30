'use strict'
// Everyday test (Windows only): what a person sees when they open, close, reopen and update the installed app.
//   node test/e2e/everyday.cjs "<Screen-Snap-Setup-<version>.exe>" "<folder with the newer build and its latest.yml>" [--report]
// A watcher (window-watch.cs) notes every window that appears on the screen, however briefly, and every program that starts. So this
// proves: no terminal is ever seen, no PowerShell is ever started, the app opens on the first click whatever state it is in, and
// "Restart to update" always ends with the new version on screen. --report only reports (to try it on an older version).
const { _electron: electron } = require('playwright-core')
const { launch: launchApp } = require('./let-in.cjs')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const { spawn, spawnSync } = require('node:child_process')

if (process.platform !== 'win32') {
  console.log('The everyday test needs Windows. Skipped.')
  process.exit(0)
}
const ROOT = path.resolve(__dirname, '../..')
const RESULTS = path.join(ROOT, 'test-results', 'everyday')
fs.rmSync(RESULTS, { recursive: true, force: true })
fs.mkdirSync(RESULTS, { recursive: true })
const REPORT = process.argv.includes('--report')
const SETUP = path.resolve(process.argv[2])
const NEWER = path.resolve(process.argv[3])
const OLD = /Setup-(\d+\.\d+\.\d+)\.exe$/.exec(SETUP)[1]
const NEW = /version:\s*(\S+)/.exec(fs.readFileSync(path.join(NEWER, 'latest.yml'), 'utf8'))[1]
const DIR = 'C:\\Snap Everyday Test' // with spaces, like a real folder
const EXE = path.join(DIR, 'Screen Snap.exe')
const SHORTCUT = path.join(process.env.USERPROFILE, 'Desktop', 'Screen Snap.lnk')
const DATA = path.join(process.env.APPDATA, 'Screen Snap')
const PENDING = path.join(DATA, 'pending')
const FFMPEG = require('../../scripts/ffmpeg.cjs')

const results = []
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const log = (...a) => console.log(`[${new Date().toISOString().slice(11, 23)}]`, ...a)
function check(name, ok, detail = '') {
  results.push({ name, ok: !!ok, detail })
  log(ok ? 'PASS' : 'FAIL', name, detail ? `— ${detail}` : '')
  return ok
}
async function until(fn, ms, every = 100) {
  const t0 = Date.now()
  for (;;) {
    let v = null
    try {
      v = await fn()
    } catch {
      /* not yet */
    }
    if (v) return v
    if (Date.now() - t0 > ms) return null
    await sleep(every)
  }
}

// ---------- the watcher ----------
const WATCH_LOG = path.join(RESULTS, 'windows.log')
const STOP = path.join(RESULTS, 'stop')
const CSC = path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe')
const events = () =>
  (fs.existsSync(WATCH_LOG) ? fs.readFileSync(WATCH_LOG, 'utf8') : '').split(/\r?\n/).filter(Boolean).map((l) => {
    const [at, kind, ...r] = l.split('\t')
    if (kind === 'start') return { at: +at, kind, pid: +r[0], exe: r[1], parent: `${r[3]} (${r[2]})` }
    return { at: +at, kind, h: r[0], cls: r[1], title: r[2], pid: +r[3], exe: r[4] }
  })
const TERMINAL = /^(ConsoleWindowClass|CASCADIA_HOSTING_WINDOW_CLASS|PseudoConsoleWindow|VirtualConsoleClass)$/
const isApp = (e) => /^Screen Snap\.exe$/i.test(e.exe || '')
const shown = (since, title) => events().filter((e) => e.kind === 'show' && e.at >= since && isApp(e) && e.title === title)
const hidden = (e) => events().find((x) => x.kind === 'hide' && x.h === e.h && x.at >= e.at)
const UPDATING = 'Updating Screen Snap'
const updatingWindows = (since) => events().filter((e) => e.kind === 'show' && e.at >= since && e.title === UPDATING)
const dialogs = (since) => events().filter((e) => e.kind === 'show' && e.at >= since && e.cls === '#32770')

// ---------- the app ----------
let feedUrl = ''
/** Only the update parts know of the newer version; in the others an update must not come in between. */
let updates = false
const env = () => ({ ...process.env, ...(updates ? { SCREEN_SNAP_UPDATE_FEED: feedUrl } : {}) })
/** One click on the shortcut. */
const click = () => {
  try {
    spawn(EXE, [], { detached: true, stdio: 'ignore', env: env() }).on('error', (e) => log('click failed:', e.code)).unref()
  } catch (e) {
    log('click failed:', e.code)
  }
}
const kill = async () => {
  spawnSync('taskkill', ['/F', '/T', '/IM', 'Screen Snap.exe'], { windowsHide: true })
  spawnSync('taskkill', ['/F', '/IM', 'snap-helper.exe'], { windowsHide: true })
  await sleep(1200)
}
const version = () => JSON.parse(require('@electron/asar').extractFile(path.join(DIR, 'resources', 'app.asar'), 'package.json').toString()).version
const freshVersion = () => {
  require('@electron/asar').uncacheAll()
  return version()
}
const freshVersionOr = (other) => {
  try {
    return freshVersion()
  } catch {
    return other
  }
}
/** Twelve recordings waiting for review, each a day newer than the one before (Windows gives a copy the time of the original). */
const seed = (clip) => {
  for (let i = 10; i < 22; i++) {
    const f = path.join(PENDING, `Recording 2026-01-${i} 10-00-00.mp4`)
    const at = new Date(2026, 0, i, 10)
    fs.copyFileSync(clip, f)
    fs.utimesSync(f, at, at)
  }
}
const install = async () => {
  await kill()
  const r = spawnSync(SETUP, ['/S', '/currentuser', `/D=${DIR}`], { windowsHide: true, timeout: 300000 })
  await until(() => freshVersion() === OLD, 60000)
  return r.status
}
const launch = () => launchApp(electron, { executablePath: EXE, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'], env: env(), timeout: 120000 })
const page = (app, name) => until(() => app.windows().find((p) => p.url().includes(name)), 60000)
/** Opens the app and waits until the newer version has been downloaded. */
async function launchReady() {
  const app = await launch()
  const main = await page(app, 'index.html')
  await until(() => main.evaluate(() => !!window.api), 30000)
  await main.evaluate(() => window.api.checkForUpdates())
  const s = await until(async () => {
    const x = await main.evaluate(() => window.api.getUpdateStatus())
    return x.state === 'ready' || x.state === 'error' ? x : null
  }, 240000, 400)
  if (!s || s.state !== 'ready') throw new Error(`the update was not downloaded: ${JSON.stringify(s)}`)
  if ((await main.getAttribute('#settings-toggle', 'aria-expanded').catch(() => '')) !== 'true') await main.click('#settings-toggle').catch(() => {})
  await main.click('#jump button[data-target=g-updates]').catch(() => {})
  await main.waitForSelector('#update-action', { state: 'attached', timeout: 10000 })
  return { app, main }
}
/** What the update wrote down since a moment. */
const updateLog = (since) => {
  try {
    return fs.readFileSync(path.join(DATA, 'updating', 'update.log'), 'utf8').split(/\r?\n/).filter((l) => l && new Date(l.slice(0, 23).replace(' ', 'T')).getTime() >= since - 50).map((l) => l.slice(11)).join(' | ')
  } catch {
    return ''
  }
}
/** After a restart: the new version's window is up, the notice is gone, and what happened in between. */
async function restarted(since, tag, { window = true } = {}) {
  const up = await until(() => freshVersion() === NEW && shown(since + 500, 'Screen Snap')[0], 150000, 250)
  check(`${tag}: the new version is on screen by itself`, up && freshVersion() === NEW, up ? `${((up.at - since) / 1000).toFixed(1)} s after the click` : 'never appeared')
  if (window) {
    const w = updatingWindows(since)
    const gone = await until(() => updatingWindows(since).length && updatingWindows(since).every(hidden), 30000, 300)
    check(`${tag}: a small window says that it is updating, and closes`, w.length === 1 && gone, w.map((x) => `${((x.at - since) / 1000).toFixed(1)}–${hidden(x) ? ((hidden(x).at - since) / 1000).toFixed(1) : 'still there'} s`).join(', ') || 'no such window')
  }
  check(`${tag}: no error message on the way`, !dialogs(since).length, dialogs(since).map((d) => `${d.exe}: ${d.title} (${((d.at - since) / 1000).toFixed(2)} s after the click)`).join(', '))
}

process.on('unhandledRejection', (e) => log('a promise failed on the side:', String(e && e.message).slice(0, 200)))
process.on('uncaughtException', (e) => log('an error on the side:', String(e && e.message).slice(0, 200)))

async function part(name, fn) {
  log(`--- ${name} ---`)
  const at = Date.now()
  try {
    await fn()
  } catch (e) {
    check(`${name}: ran to the end`, false, String(e.message).slice(0, 300))
  }
  const seen = events().filter((e) => e.at >= at && e.kind === 'show' && TERMINAL.test(e.cls))
  check(`${name}: no terminal window was seen, not even for an instant`, !seen.length, seen.map((e) => `${e.exe} "${e.title}" for ${hidden(e) ? hidden(e).at - e.at : '?'} ms`).join(' | '))
  const shells = events().filter((e) => e.at >= at && e.kind === 'start' && /^(powershell|pwsh|wscript|cscript|mshta)\.exe$/i.test(e.exe))
  check(`${name}: no PowerShell or other script program was started`, !shells.length, shells.map((e) => `${e.exe} by ${e.parent}`).join(' | '))
}

;(async () => {
  await kill()
  const made = spawnSync(CSC, ['/nologo', '/target:winexe', `/out:${path.join(RESULTS, 'window-watch.exe')}`, path.join(__dirname, 'window-watch.cs')], { encoding: 'utf8', windowsHide: true })
  if (made.status !== 0) throw new Error(`the watcher did not compile: ${made.stdout}`)
  const server = http.createServer((req, res) => {
    const f = path.join(NEWER, path.basename(decodeURIComponent(req.url.split('?')[0])))
    if (!fs.existsSync(f)) return res.writeHead(404).end()
    res.writeHead(200, { 'Content-Length': fs.statSync(f).size })
    fs.createReadStream(f).pipe(res)
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  feedUrl = `http://127.0.0.1:${server.address().port}`

  spawn(path.join(RESULTS, 'window-watch.exe'), [WATCH_LOG, STOP], { stdio: 'ignore' })
  await until(() => events().some((e) => e.kind === 'ready'), 15000)

  // the watcher must be able to see what it is looking for
  const proof = Date.now()
  spawnSync(path.join(RESULTS, 'window-watch.exe'), ['terminal'], { timeout: 20000 })
  await sleep(1500)
  check('The watcher notices a terminal that is up for only an instant', events().some((e) => e.at >= proof && e.kind === 'show' && TERMINAL.test(e.cls)))

  await part('Installing', async () => check(`Version ${OLD} installs`, (await install()) === 0 && freshVersion() === OLD))

  // twelve recordings waiting for review, as someone who uses it every day has
  fs.mkdirSync(PENDING, { recursive: true })
  const clip = path.join(RESULTS, 'clip.mp4')
  spawnSync(FFMPEG, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=s=1280x720:r=30:d=3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', clip], { windowsHide: true })
  seed(clip)

  await part('Opening', async () => {
    let t = Date.now()
    click()
    await until(() => shown(t, 'Screen Snap')[0], 60000)
    await sleep(6000)
    await kill()
    const times = []
    for (let i = 0; i < 3; i++) {
      t = Date.now()
      click()
      const w = await until(() => shown(t, 'Screen Snap')[0], 40000, 30)
      times.push(w ? w.at - t : 99999)
      await sleep(1500)
      await kill()
    }
    check('Opening: one click and the window is there within 4 seconds, with 12 recordings waiting', Math.max(...times) < 4000, `${times.join(', ')} ms`)
    t = Date.now()
    click()
    await sleep(250)
    click()
    await sleep(400)
    click()
    await sleep(9000)
    const up = shown(t, 'Screen Snap').filter((e) => !hidden(e))
    check('Opening: three impatient clicks open it once', up.length === 1, `${up.length} windows`)
    check('Opening: every recording that was waiting is still there', fs.readdirSync(PENDING).filter((f) => /^Recording 2026-01-\d+ 10-00-00\.mp4$/.test(f)).length === 12)
    await kill()
  })

  // Something stops or blocks FFmpeg while the app looks through the recordings (a virus scanner, Windows closing, an installer): that says
  // nothing about the recordings, so every one of them must still be there.
  await part('Recordings are never lost', async () => {
    const good = () => fs.readdirSync(PENDING).filter((f) => /^Recording 2026-01-\d+ 10-00-00\.mp4$/.test(f)).length
    const broken = path.join(PENDING, 'Recording 2025-01-01 10-00-00.mp4')
    fs.writeFileSync(broken, Buffer.alloc(5000, 7))
    click()
    const t = Date.now()
    while (Date.now() - t < 12000) {
      spawnSync('taskkill', ['/F', '/IM', 'ffmpeg.exe'], { windowsHide: true })
      await sleep(20)
    }
    check('Recordings are never lost: all are still there after the look at them was stopped again and again', good() === 12, `${good()} of 12`)
    await kill()
    click()
    const aside = await until(() => !fs.existsSync(broken) && fs.existsSync(`${broken}.damaged`), 30000)
    check('Recordings are never lost: one that cannot be opened is set aside, not deleted', aside)
    await sleep(3000)
    await kill()
    check('Recordings are never lost: all are still there after that', good() === 12, `${good()} of 12`)
    seed(clip)
  })

  await part('Opening it again', async () => {
    const app = await launch()
    const main = await page(app, 'index.html')
    await until(() => main.evaluate(() => !!window.api), 30000)
    const seen = Date.now()
    const waitingOne = await until(() => main.evaluate(() => window.api.getStatus().then((x) => x.pending)), 30000, 30)
    check('Opening it again: the newest waiting recording is offered within 5 seconds of the window', /2026-01-21/.test(waitingOne) && Date.now() - seen < 5000, `${waitingOne} after ${Date.now() - seen} ms`)
    await sleep(3000)
    const state = () => app.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('index.html'))
      return w ? { visible: w.isVisible(), minimized: w.isMinimized(), focused: w.isFocused() } : null
    })
    const ready = async () => {
      const s = await state()
      return s && s.visible && !s.minimized ? s : null
    }
    const panel = (what) => app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('index.html'))[w](), what)
    for (const [what, how] of [['minimised', 'minimize'], ['hidden', 'hide'], ['minimised again', 'minimize']]) {
      await panel(how)
      await sleep(700)
      click()
      const ok = await until(ready, 5000, 60)
      check(`Opening it again: one click brings it back when it is ${what}`, !!ok, JSON.stringify(await state()))
    }
    await app.close().catch(() => {})
    await kill()
    // closed and clicked again straight away
    const slow = []
    for (const gap of [0, 40, 120, 300, 700, 1500]) {
      const a = await launch()
      await page(a, 'index.html')
      await sleep(1500)
      const t = Date.now()
      await a.evaluate(({ BrowserWindow }) => setTimeout(() => BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('index.html')).close(), 0)).catch(() => {})
      await sleep(gap)
      click()
      const w = await until(() => shown(t, 'Screen Snap').find((e) => !hidden(e)), 9000, 60)
      if (w) await sleep(1200)
      const stays = w && !hidden(w)
      slow.push(`${gap} ms: ${stays ? `${w.at - t} ms` : 'NOT OPEN'}`)
      await kill()
    }
    check('Opening it again: this was all the version being tested', freshVersion() === OLD, freshVersion())
    check('Opening it again: closed and clicked again at once, it opens every time', !slow.some((x) => /NOT/.test(x)), slow.join(', '))
  })

  updates = true
  await part('Restart to update', async () => {
    await install()
    const { main } = await launchReady()
    const t = Date.now()
    // (the green button at the top; a version from before that has only the one in the settings)
    const top = (await main.locator('#update-now').count()) > 0
    if (top) check('Updating: a green “Update now” is at the top of the window by itself', (await main.isVisible('#update-now')) && /Update now/.test(await main.textContent('#update-now')))
    await main.click(top ? '#update-now' : '#update-action', { noWaitAfter: true }).catch(() => {})
    await restarted(t, 'Restart to update')
    await kill()
  })

  await part('Restart to update with a video open', async () => {
    await install()
    const { app, main } = await launchReady()
    // "Review & save" is there once the recording has been looked at (the window opens before that)
    const offered = await until(() => main.evaluate(() => window.api.getStatus().then((s) => s.pending)), 30000)
    check('With a video open: the waiting recording is offered', !!offered, String(offered))
    await main.evaluate(() => window.api.openReview())
    const ed = await page(app, 'editor.html')
    if (!ed) throw new Error(`the video did not open: ${JSON.stringify(await main.evaluate(() => window.api.getStatus()))} | ${fs.readdirSync(PENDING).join(', ')}`)
    await until(() => ed.evaluate(() => !!window.__editor?.store?.project), 30000)
    await ed.fill('#name', 'Edited before the update')
    const t = Date.now()
    await main.click('#update-action', { noWaitAfter: true }).catch(() => {})
    await restarted(t, 'With a video open')
    const back = await until(() => shown(t + 500, 'Review recording')[0], 15000)
    check('With a video open: the video opens again after the update', !!back)
    check('With a video open: the last thing typed was kept', fs.readdirSync(PENDING).some((f) => /\.project\.json$/.test(f) && fs.readFileSync(path.join(PENDING, f), 'utf8').includes('Edited before the update')))
    await kill()
  })

  // Every update has a few seconds in which the program itself is not there. Windows then calls the shortcut broken and offers to delete it.
  await part('Clicking the shortcut all through an update', async () => {
    await install()
    const { main } = await launchReady()
    check('The shortcut: there is one on the desktop', fs.existsSync(SHORTCUT), SHORTCUT)
    const gapLog = path.join(RESULTS, 'gap.log')
    const gapStop = path.join(RESULTS, 'gap-stop')
    spawn(path.join(RESULTS, 'window-watch.exe'), ['gap', EXE, gapLog, gapStop], { stdio: 'ignore' })
    const t = Date.now()
    await main.click('#update-action', { noWaitAfter: true }).catch(() => {})
    let clicks = 0
    while (Date.now() - t < 90000 && !(shown(t + 500, 'Screen Snap').length && freshVersionOr('') === NEW)) {
      spawn('explorer.exe', [SHORTCUT], { stdio: 'ignore' })
      clicks++
      await sleep(400)
    }
    await restarted(t, 'The shortcut')
    await sleep(3000)
    fs.writeFileSync(gapStop, '')
    const states = fs.readFileSync(gapLog, 'utf8').trim().split(/\r?\n/).map((l) => l.split('\t'))
    const gaps = states.map(([at, what], i) => ({ what, ms: (states[i + 1] ? +states[i + 1][0] : Date.now()) - at })).filter((g) => g.what !== 'there')
    log(`clicked ${clicks} times; the program: ${gaps.map((g) => `${g.what} ${g.ms} ms`).join(', ')}`)
    // (a version from before this was made has a few short gaps, when it is the one that is updated)
    const allowed = process.env.EVERYDAY_OLD_HELPER === '1' ? 250 : -1
    check('The shortcut: has something to open all the time, without a gap', !gaps.some((g) => g.what === 'missing' && g.ms > allowed), gaps.map((g) => `${g.what} ${g.ms} ms`).join(', '))
    check('The shortcut: is still there afterwards', fs.existsSync(SHORTCUT))
    const up = shown(t + 500, 'Screen Snap').filter((e) => !hidden(e))
    check('The shortcut: the app is open once', up.length === 1, `${up.length} windows`)
    await kill()
  })

  // The update's helper runs from a copy. A virus scanner can be looking at the last one at that very moment.
  await part('Another program holds the update helper', async () => {
    await install()
    const { main } = await launchReady()
    const copy = path.join(DATA, 'updating', 'snap-helper.exe')
    const stop = path.join(RESULTS, 'hold-stop')
    fs.rmSync(stop, { force: true })
    spawn(path.join(RESULTS, 'window-watch.exe'), ['hold', copy, stop], { stdio: 'ignore' })
    const held = await until(() => {
      try {
        fs.closeSync(fs.openSync(copy, 'r+'))
        return false
      } catch (e) {
        return e.code !== 'ENOENT'
      }
    }, 10000)
    const t = Date.now()
    await main.click('#update-action', { noWaitAfter: true }).catch(() => {})
    if (process.env.EVERYDAY_OLD_HELPER === '1') {
      const up = await until(() => freshVersion() === NEW && shown(t + 500, 'Screen Snap')[0], 90000, 250)
      log(`the version before, with its helper held (${held}): updated ${!!up}, "updating" windows: ${updatingWindows(t).length}, its log: ${updateLog(t) || 'nothing'}`)
    } else {
      check('With the update helper held: it really is', held)
      await restarted(t, 'With the update helper held')
    }
    fs.writeFileSync(stop, '')
    await kill()
  })

  if (fs.existsSync(path.join(DIR, 'resources', 'bin', 'snap-helper.exe'))) await part('The computer goes off in the middle of an update', async () => {
    await install()
    const { main } = await launchReady()
    const pressed = Date.now()
    await main.click('#update-action', { noWaitAfter: true }).catch((e) => log('the button could not be pressed:', String(e.message).slice(0, 200)))
    // the moment in which the old version is gone and the new one not there yet
    const standIn = await until(() => fs.statSync(EXE).size < 5000000 && !fs.existsSync(path.join(DIR, 'resources', 'app.asar')), 60000, 20)
    // Everything stops at the same moment, as when the power goes: with one command, and the installer first. (With the helper stopped a while
    // before it, the installer went on by itself and took away what only the helper would have put back.)
    const busy = [...new Set(spawnSync('tasklist', ['/FO', 'CSV', '/NH'], { encoding: 'utf8', windowsHide: true }).stdout.match(/"[^"]*(?:Setup|uninstaller|Un_)[^"]*\.exe"/gi) || [])].map((n) => n.replace(/"/g, ''))
    spawnSync('taskkill', ['/F', ...[...busy, 'snap-helper.exe'].flatMap((n) => ['/IM', n])], { windowsHide: true })
    await sleep(1500)
    check('Cut off in the middle: that is a moment without the program', standIn && fs.statSync(EXE).size < 5000000, `version ${freshVersionOr('gone')}, the update's log: ${updateLog(pressed) || 'nothing'}, ${fs.readdirSync(DIR).length} files`)
    const t = Date.now()
    spawn('explorer.exe', [SHORTCUT], { stdio: 'ignore' })
    await restarted(t, 'Cut off in the middle, then the shortcut')
    await kill()
  })

  await part('Closing it with an update waiting', async () => {
    await install()
    const { app } = await launchReady()
    const t = Date.now()
    await app.evaluate(({ app: a }) => setTimeout(() => a.quit(), 0)).catch(() => {})
    // the person changes their mind and wants it open again: they click, and click again every few seconds until it is there
    let clicks = 0
    await sleep(300)
    while (Date.now() - t < 90000 && !(shown(t + 500, 'Screen Snap').length && freshVersionOr('') === NEW)) {
      click()
      clicks++
      await sleep(3000)
    }
    await restarted(t, 'Closed and opened again during the update')
    log(`clicks it took: ${clicks}`)
    await sleep(3000)
    const up = shown(t + 500, 'Screen Snap').filter((e) => !hidden(e))
    check('Closed and opened again during the update: it is open once, and stays open', up.length === 1, `${up.length} windows`)
    await kill()
  })

  const helper = path.join(DIR, 'resources', 'bin', 'snap-helper.exe')
  if (fs.existsSync(helper)) await part('An update that goes wrong', async () => {
    const work = path.join(DATA, 'updating test')
    fs.mkdirSync(work, { recursive: true })
    const run = async (installer, limit) => {
      const t = Date.now()
      const p = spawn(helper, ['update', '--installer', installer, '--app', EXE, '--pid', '0', '--version', '9.9.9', '--work', work, '--open', '1', '--limit', String(limit)], { stdio: 'ignore', env: env() })
      const code = await Promise.race([new Promise((r) => p.once('exit', r)), sleep(90000).then(() => 'stuck')])
      const w = shown(t, 'Screen Snap')[0]
      const seconds = Math.round((Date.now() - t) / 1000)
      await kill()
      return { code, seconds, opened: !!w }
    }
    const broken = await run(path.join(process.env.SystemRoot, 'System32', 'where.exe'), 20)
    check('An installer that fails: it says so, the version you had opens again, and the window goes away', broken.code === 1 && broken.opened, JSON.stringify(broken))
    const hung = await run(hangingProgram(), 5)
    check('After that the version you had is whole', freshVersion() === NEW && fs.statSync(EXE).size > 50000000)
    check('An installer that hangs: it is stopped, the version you had opens again, and the window goes away', hung.code === 1 && hung.opened, JSON.stringify(hung))
  })

  fs.writeFileSync(STOP, '')
  await kill()
  server.close()
})()
  .catch((e) => check('The test ran to the end', false, e.stack))
  .finally(() => {
    fs.writeFileSync(STOP, '')
    for (const d of ['updating', 'updating test']) if (fs.existsSync(path.join(DATA, d, 'update.log'))) console.log(`--- ${d}/update.log ---\n${fs.readFileSync(path.join(DATA, d, 'update.log'), 'utf8')}`)
    fs.writeFileSync(path.join(RESULTS, 'results.json'), JSON.stringify(results, null, 2))
    const bad = results.filter((r) => !r.ok)
    console.log(`\n${results.length - bad.length}/${results.length} everyday checks passed`)
    bad.forEach((r) => console.log(`  FAILED: ${r.name} — ${r.detail}`))
    process.exit(bad.length && !REPORT ? 1 : 0)
  })

/** A program that never ends by itself, standing in for an installer that hangs. */
function hangingProgram() {
  const src = path.join(RESULTS, 'hang.cs')
  const exe = path.join(RESULTS, 'hang.exe')
  fs.writeFileSync(src, 'static class H { static void Main() { System.Threading.Thread.Sleep(600000); } }')
  spawnSync(CSC, ['/nologo', '/target:winexe', `/out:${exe}`, src], { windowsHide: true })
  return exe
}
