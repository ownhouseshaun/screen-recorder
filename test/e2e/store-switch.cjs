'use strict'
// From the version with an installer to the Microsoft Store version, the way a person does it (Windows only): somebody has used the old one for a while, and an update
// has been over it. They install the Store version, use both for a bit, take the old one off, and get an update from the Store. Nothing may get lost on the way.
//   node test/e2e/store-switch.cjs <Screen-Snap-Setup.exe> <package.appx> <newer package.appx>
const { _electron: electron } = require('playwright-core')
const { launch: launchApp } = require('./let-in.cjs')
const fs = require('node:fs')
const path = require('node:path')
const { spawn, spawnSync } = require('node:child_process')
if (process.platform !== 'win32') { console.log('The switch test needs Windows. Skipped.'); process.exit(0) }
const [setup, pkg, newer] = process.argv.slice(2, 5).map((p) => path.resolve(p))
const ROOT = path.resolve(__dirname, '../..')
const DATA = path.join(process.env.APPDATA, 'Screen Snap')
const KEY = 'sk-ant-not-a-real-key-for-the-switch-test'
const results = []
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const log = (...a) => console.log(`[${new Date().toISOString().slice(11, 19)}]`, ...a)
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); log(ok ? 'PASS' : 'FAIL', name, detail ? `— ${detail}` : ''); return ok }
const ps = (cmd) => { const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$ProgressPreference='SilentlyContinue'; ${cmd}`], { encoding: 'utf8', windowsHide: true, timeout: 240000 }); return { out: (r.stdout ?? '').trim(), err: (r.stderr ?? '').trim() } }
const until = async (fn, ms, every = 250) => { const t0 = Date.now(); for (;;) { const v = await Promise.resolve().then(fn).catch(() => null); if (v) return v; if (Date.now() - t0 > ms) return null; await sleep(every) } }
const page = (app, name, ms = 60000) => until(() => app.windows().find((w) => !w.isClosed() && w.url().includes(name)), ms, 100)
const gone = (app, name, ms = 60000) => until(() => !app.windows().some((w) => !w.isClosed() && w.url().includes(name)), ms, 100)
/** Every file under a folder with its size (without what the browser part keeps for itself). */
const tree = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => { const p = path.join(e.parentPath ?? e.path, e.name); return `${path.relative(dir, p)} ${fs.statSync(p).size}` }).filter((l) => !/Cache|blob_storage|Network\\|Crashpad|Dictionaries|DawnW/i.test(l)).sort() : [])
/** The copies of the app that are open: where each comes from. */
const open = () => ps("Get-Process 'Screen Snap' -ErrorAction SilentlyContinue | ForEach-Object { $_.Path }").out.split(/\r?\n/).filter(Boolean)
const from = () => { const all = open(); return { store: all.filter((p) => /WindowsApps/i.test(p)).length, old: all.filter((p) => !/WindowsApps/i.test(p)).length } }
const closeAll = async () => { ps("Get-Process 'Screen Snap' -ErrorAction SilentlyContinue | Stop-Process -Force"); await sleep(2000) }
const seen = () => /\|Screen Snap\|\d{3,}x\d{3,}\|seen\}/.test(spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'screen-now.ps1')], { encoding: 'utf8', windowsHide: true, timeout: 60000 }).stdout)

const launch = async (exe) => {
  const app = await launchApp(electron, { executablePath: exe, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'], timeout: 120000, env: { ...process.env, SCREEN_SNAP_UPDATE_FEED: 'http://127.0.0.1:1' } })
  const panel = await page(app, 'index.html')
  await panel.waitForFunction(() => document.documentElement.dataset.ready === '1', null, { timeout: 60000 })
  return { app, panel }
}
const settings = (panel, patch) => panel.evaluate((p) => (p ? window.api.setSettings(p) : window.api.getSettings()), patch ?? null)
/** Records for a few seconds and gives the editor that opens. */
async function record(app, panel) {
  await panel.click('#tab-record')
  await panel.click('#record')
  if (!(await until(async () => (await panel.evaluate(() => window.api.getStatus())).state === 'recording', 60000))) throw new Error(`no recording: ${JSON.stringify(await panel.evaluate(() => window.api.getStatus()))}`)
  await sleep(4000)
  await panel.evaluate(() => window.api.toggleRecording())
  return editor(app)
}
async function editor(app) {
  const ed = await page(app, 'editor.html', 90000)
  if (!ed) throw new Error('the editor did not open')
  await ed.waitForFunction(() => window.__editor?.store?.project && (document.querySelector('#layers video')?.readyState ?? 0) >= 2, null, { timeout: 60000 })
  return ed
}
async function save(app, ed, name) {
  await ed.fill('#name', name)
  await ed.click('#save')
  await ed.waitForSelector('#saved:not([hidden])', { timeout: 180000 })
  await ed.click('#saved-finish', { noWaitAfter: true }).catch(() => undefined)
  await until(() => ed.isClosed(), 60000, 100)
  // (when another recording is waiting, the editor goes on to that one by itself: seen, and closed again)
  await sleep(1500)
  if (app.windows().some((w) => !w.isClosed() && w.url().includes('editor.html'))) { await editor(app); await closeEditor(app) }
}
const closeEditor = async (app) => { await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('editor.html'))?.close()); await gone(app, 'editor.html') }
const projects = (panel) => panel.evaluate(async () => (await window.api.listProjects()).map((p) => ({ id: p.id, name: p.name })))
const names = async (panel) => (await projects(panel)).map((p) => p.name).sort().join(', ')
const openNamed = async (app, panel, name) => { const p = (await projects(panel)).find((x) => x.name === name); const r = await panel.evaluate((id) => window.api.openProject(id), p?.id ?? ''); if (!r.ok) throw new Error(`${name}: ${r.reason}`); return editor(app) }
const inEditor = (ed) => ed.evaluate(() => ({ name: document.getElementById('name').value, notes: window.__editor.store.project.overlays.map((o) => o.text).filter(Boolean).sort(), sounds: window.__editor.store.project.sounds.length, words: Object.values(window.__editor.store.project.transcripts ?? {}).flatMap((t) => t.segments.map((s) => s.text)).join(' '), length: +window.__editor.store.duration.toFixed(2) }))
const note = async (ed, text) => { await ed.evaluate(() => { if (!document.getElementById('add-comment')?.offsetParent) document.getElementById('tool-comments')?.click() }); await ed.click('#add-comment'); await ed.fill('#prop-text', text); await sleep(1800) }
/** The key as the app itself would use it. */
const key = (app) => app.evaluate(({ app: a, safeStorage }) => { const m = (n) => process.getBuiltinModule(n), r = m('node:fs').readFileSync(m('node:path').join(a.getPath('userData'), 'ai-keys.json'), 'utf8'); return safeStorage.decryptString(Buffer.from(JSON.parse(r).anthropic, 'base64')) }).catch((e) => `can't be read: ${String(e.message).slice(0, 200)}`)
const transcribe = async (ed) => {
  const media = await ed.evaluate(() => window.__editor.store.project.sounds[0].media)
  const words = () => ed.evaluate((m) => window.__editor.store.project.transcripts?.[m]?.segments.map((x) => x.text).join(' ') ?? '', media)
  await ed.evaluate((m) => { const p = window.__editor.store.project; if (p.transcripts) delete p.transcripts[m] }, media)
  if (!(await ed.isVisible('#tr-sources-section'))) await ed.click('#tool-transcript')
  const button = `#tr-src-${media} [data-act="transcribe"]`
  await ed.waitForSelector(`${button}:not([disabled])`, { timeout: 15000 })
  const t0 = Date.now()
  await ed.click(button)
  const job = await ed.waitForSelector('#tr-stop', { timeout: 20000 }).then(() => ed.textContent('#tr-job'), () => '')
  await until(words, 480000)
  await sleep(600)
  return { ok: /fellow Americans/i.test(await words()), downloads: /Downloading/.test(job), said: `${job.trim().slice(0, 60)} | ${(await words()).slice(0, 110)}`, seconds: ((Date.now() - t0) / 1000).toFixed(0) }
}

async function main() {
  // ---------- a person who has used the version with the installer for a while ----------
  if (!ps('Get-Process explorer -ErrorAction SilentlyContinue').out) { spawn('explorer.exe', [], { detached: true, stdio: 'ignore' }).unref(); await sleep(6000) }
  spawnSync(setup, ['/S', '/currentuser'], { windowsHide: true, timeout: 300000 })
  const installed = () => JSON.parse(ps("Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*' -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like 'Screen Snap*' } | Select-Object -First 1 DisplayName, DisplayIcon, UninstallString | ConvertTo-Json").out || 'null')
  const old = await until(installed, 60000, 1000)
  const oldExe = old.DisplayIcon.replace(/^"|"?,\d+$|"$/g, '')
  if (!check('Switch: the version with the installer is there', fs.existsSync(oldExe), JSON.stringify(old))) return
  let { app, panel } = await launch(oldExe)
  await settings(panel, { countdown: 0, micEnabled: false, systemAudio: true, mode: 'fullscreen', keepProjects: true })
  // a project with a comment, a sound of their own and a transcript (which gets the speech model)
  let ed = await record(app, panel)
  await note(ed, 'Written in the old version')
  await app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] }) }, path.join(ROOT, 'test', 'fixtures', 'jfk.wav'))
  await ed.click('#tool-music')
  await ed.click('#add-music')
  await ed.waitForFunction(() => window.__editor.store.project.sounds.length === 1, null, { timeout: 15000 })
  const first = await transcribe(ed)
  check('Switch: (the old version writes down what is said, with its speech model)', first.ok, `${first.seconds} s, with the download; ${first.said}`)
  await ed.evaluate(() => localStorage.setItem('screen-snap-switch-test', 'from the old version'))
  await save(app, ed, 'Old project')
  await save(app, await record(app, panel), 'To throw away')
  // and a recording they haven't got round to
  await record(app, panel)
  await closeEditor(app)
  check('Switch: (the key is saved)', (await panel.evaluate((k) => window.api.aiSaveKey('anthropic', k), KEY)).ok)
  const mine = path.join(process.env.USERPROFILE, 'Videos', 'My own folder')
  fs.mkdirSync(mine, { recursive: true })
  const wanted = await settings(panel, { countdown: 5, fps: 30, quality: 'veryhigh', outputDir: mine, hotkeyRecord: 'Alt+Shift+Y', clickRings: true, systemVolume: 0.7, shotFormat: 'webp', aiEnabled: true, aiTier: 'balanced', brand: { colors: ['#102030', '#a0b0c0'], fonts: [] } })
  const waiting = (await panel.evaluate(() => window.api.getStatus())).pending
  const hadProjects = await names(panel)
  check('Switch: (two projects, a recording to look at, settings of their own)', hadProjects === 'Old project, To throw away' && !!waiting, `${hadProjects}; ${waiting}`)
  await app.close().catch(() => undefined)
  await closeAll()
  // what an update leaves behind: every computer that was ever updated has these
  fs.mkdirSync(path.join(DATA, 'updating'), { recursive: true })
  fs.writeFileSync(path.join(DATA, 'updating', 'lock'), '')
  fs.writeFileSync(path.join(DATA, 'updating', 'update.log'), 'start: to 1.1.259\r\ndone: updated\r\n')
  const before = tree(DATA)
  log(`the folder of the old version (${before.length} files):\n    ${before.join('\n    ')}`)

  // ---------- the Store version is installed next to it ----------
  const added = ps(`Add-AppxPackage -Path '${pkg}'`)
  const find = () => JSON.parse(ps("Get-AppxPackage | Where-Object { $_.InstallLocation -and (Test-Path (Join-Path $_.InstallLocation 'app\\Screen Snap.exe')) } | Select-Object -First 1 Name, PackageFullName, PackageFamilyName, InstallLocation | ConvertTo-Json").out || 'null')
  let about = find()
  if (!check('Switch: the Store version can be installed next to it', !!about, added.err.slice(0, 500))) return
  const storeExe = () => path.join(about.InstallLocation, 'app', 'Screen Snap.exe')
  const apart = path.join(process.env.LOCALAPPDATA, 'Packages', about.PackageFamilyName, 'LocalCache', 'Roaming', 'Screen Snap')
  const openStore = () => ps(`Start-Process 'shell:AppsFolder\\${about.PackageFamilyName}!ScreenSnap'`)

  // the very first time, from the Start menu, with what the update left behind
  openStore()
  const came = await until(() => from().store > 0 && seen(), 45000, 1000)
  await sleep(4000)
  check('Switch: the Store version opens and stays open, also after updates of the old one', came && from().store > 0 && seen(), JSON.stringify(from()))
  spawn(oldExe, [], { detached: true, stdio: 'ignore' }).unref()
  await sleep(8000)
  check('Switch: with the Store version open, the old shortcut brings that one up, and there are never two', from().store > 0 && from().old === 0 && seen(), JSON.stringify(from()))
  await closeAll()
  spawn(oldExe, [], { detached: true, stdio: 'ignore' }).unref()
  await until(() => from().old > 0 && seen(), 45000, 1000)
  openStore()
  await sleep(8000)
  const both = from()
  check('Switch: with the old version open, there are never two either, and a window is on screen', both.old + both.store > 0 && !(both.old && both.store) && seen(), JSON.stringify(both))
  await closeAll()

  // ---------- everything is there ----------
  ;({ app, panel } = await launch(storeExe()))
  check('Switch: (this is the Store version)', await app.evaluate(() => !!process.windowsStore))
  const now = await settings(panel)
  const other = Object.keys(wanted).filter((k) => JSON.stringify(now[k]) !== JSON.stringify(wanted[k]))
  check('Switch: every setting came along', !other.length, other.map((k) => `${k}: ${JSON.stringify(wanted[k])} -> ${JSON.stringify(now[k])}`).join('; ') || `${Object.keys(wanted).length} settings`)
  check('Switch: the shortcut they chose works', (await panel.evaluate(() => window.api.getCapabilities())).hotkey === 'Alt+Shift+Y')
  check('Switch: the saved key can be used', (await key(app)) === KEY && (await panel.evaluate(() => window.api.aiStatus())).keySaved, String(await key(app)).slice(0, 220).replace(KEY, '(the key)'))
  check('Switch: both projects are listed', (await names(panel)) === hadProjects, await names(panel))
  check('Switch: the recording they had not got round to is still waiting', (await panel.evaluate(() => window.api.getStatus())).pending === waiting)
  await settings(panel, { countdown: 0 })
  ed = await openNamed(app, panel, 'Old project')
  const was = await inEditor(ed)
  check('Switch: a project opens with everything in it', was.name === 'Old project' && was.notes.includes('Written in the old version') && was.sounds === 1, JSON.stringify(was))
  check('Switch: what the editor remembers came along', (await ed.evaluate(() => localStorage.getItem('screen-snap-switch-test'))) === 'from the old version')
  const speech = await ed.evaluate(() => window.editor.transcribeStatus())
  check('Switch: the speech model is there: no second download', speech?.model === true, JSON.stringify(speech))
  const second = await transcribe(ed)
  check('Switch: and it writes down what is said, without downloading anything', second.ok && !second.downloads, `${second.seconds} s; ${second.said}`)

  // ---------- and can be worked with ----------
  await note(ed, 'Written in the Store version')
  await save(app, ed, 'Old project 2')
  check('Switch: the changed project is saved as a video, in their own folder', fs.existsSync(path.join(mine, 'Old project 2.mp4')) && fs.statSync(path.join(mine, 'Old project 2.mp4')).size > 10000)
  await app.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: false }) })
  const away = (await projects(panel)).find((p) => p.name === 'To throw away')
  await panel.evaluate((id) => window.api.deleteProject(id), away.id)
  check('Switch: a project of the old version can be deleted', (await names(panel)) === 'Old project 2', await names(panel))
  await panel.evaluate(() => window.api.openReview())
  ed = await editor(app)
  await save(app, ed, 'The waiting one')
  await save(app, await record(app, panel), 'New in the Store version')
  await settings(panel, { countdown: 3 })
  const all = 'New in the Store version, Old project 2, The waiting one'
  check('Switch: the waiting recording and a new one become projects', (await names(panel)) === all, await names(panel))
  await app.close().catch(() => undefined)
  await closeAll()
  const same = async (when) => {
    const s = await settings(panel)
    const wrong = Object.keys(wanted).filter((k) => JSON.stringify(s[k]) !== JSON.stringify(k === 'countdown' ? 3 : wanted[k]))
    check(`${when}: the settings are as they were left`, !wrong.length, wrong.join(', '))
    check(`${when}: the projects too (and what was deleted stays away)`, (await names(panel)) === all, await names(panel))
    check(`${when}: the key too`, (await key(app)) === KEY)
    const e = await openNamed(app, panel, 'Old project 2')
    const has = await inEditor(e)
    check(`${when}: the changed project has the old and the new comment, its sound, and plays`, has.notes.join('|') === 'Written in the Store version|Written in the old version' && has.sounds === 1, JSON.stringify(has))
    check(`${when}: the speech model too`, (await e.evaluate(() => window.editor.transcribeStatus()))?.model === true)
    await closeEditor(app)
    await app.close().catch(() => undefined)
    await closeAll()
  }
  ;({ app, panel } = await launch(storeExe()))
  await same('Switch: opened again')
  log(`the folder of the old version:\n    ${tree(DATA).join('\n    ')}`)
  log(`what Windows keeps apart for the Store version:\n    ${tree(apart).join('\n    ')}`)

  // ---------- they go back to the old one for a moment ----------
  ;({ app, panel } = await launch(oldExe))
  const back = await names(panel)
  check('Switch: the old version still opens, with its projects', /Old project/.test(back), back)
  ed = await openNamed(app, panel, back.split(', ').find((n) => /Old project/.test(n)))
  check('Switch: and opens one', (await inEditor(ed)).sounds === 1, JSON.stringify(await inEditor(ed)))
  await closeEditor(app)
  await app.close().catch(() => undefined)
  await closeAll()
  ;({ app, panel } = await launch(storeExe()))
  await same('Switch: after a look at the old version')

  // ---------- the old version is taken off, with the Store version open ----------
  openStore()
  await until(() => from().store > 0 && seen(), 45000, 1000)
  const off = /"([^"]+)"/.exec(old.UninstallString)?.[1] ?? old.UninstallString.replace(/ \/.*$/, '')
  spawnSync(off, ['/S', '/currentuser'], { windowsHide: true, timeout: 180000 })
  await until(() => !fs.existsSync(oldExe), 60000, 1000)
  await sleep(3000)
  check('Switch: the old version is gone', !fs.existsSync(oldExe) && !installed(), oldExe)
  log(`NOTE the Store version that was open while the old one was taken off: ${from().store > 0 ? 'still open' : 'was closed'}`)
  await closeAll()
  ;({ app, panel } = await launch(storeExe()))
  await same('Switch: with the old version taken off')

  // ---------- an update from the Store ----------
  const up = ps(`Add-AppxPackage -Path '${newer}'`)
  const was2 = about.PackageFullName
  about = find()
  check('Switch: an update from the Store goes over it', about.PackageFullName !== was2, `${was2} -> ${about.PackageFullName} ${up.err.slice(0, 300)}`)
  ;({ app, panel } = await launch(storeExe()))
  await same('Switch: after an update from the Store')

  ps(`Remove-AppxPackage -Package '${about.PackageFullName}'`)
  await sleep(2000)
  log(`with the Store version taken off too, the folder of the old one:\n    ${tree(DATA).join('\n    ')}`)
  check('Switch: with everything taken off, the saved videos are still there', ['Old project 2.mp4', 'The waiting one.mp4', 'New in the Store version.mp4'].every((f) => fs.existsSync(path.join(mine, f))), fs.readdirSync(mine).join(', '))
}

main().catch((e) => { check('Switch: the test went through', false, String(e.stack ?? e).slice(0, 900)) }).finally(async () => {
  await closeAll()
  const bad = results.filter((r) => !r.ok)
  console.log(`${results.length - bad.length}/${results.length} switch checks passed`)
  for (const b of bad) console.log(`  FAILED: ${b.name} — ${b.detail}`)
  process.exit(bad.length ? 1 : 0)
})
