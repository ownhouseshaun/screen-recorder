'use strict'
// The Microsoft Store version (Windows only): installs the package, opens it the way a person does, and uses what can be different in there: files that Windows keeps
// apart for Store apps, the helper, the speech engine, the lock for keys, updates, and what is left when it is taken off again.
//   node test/e2e/store.cjs <file.appx>        (made and signed by scripts/store-package.ps1 -Try)
const { _electron: electron } = require('playwright-core')
const { launch: launchApp } = require('./let-in.cjs')
const fs = require('node:fs')
const path = require('node:path')
const { spawn, spawnSync } = require('node:child_process')
if (process.platform !== 'win32') { console.log('The Store test needs Windows. Skipped.'); process.exit(0) }
const pkg = path.resolve(process.argv[2])
const results = []
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const log = (...a) => console.log(`[${new Date().toISOString().slice(11, 19)}]`, ...a)
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); log(ok ? 'PASS' : 'FAIL', name, detail ? `— ${detail}` : ''); return ok }
const ps = (cmd) => { const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$ProgressPreference='SilentlyContinue'; ${cmd}`], { encoding: 'utf8', windowsHide: true, timeout: 180000 }); return { out: r.stdout.trim(), err: r.stderr.trim() } }
const until = async (fn, ms, every = 250) => { const t0 = Date.now(); for (;;) { const v = await Promise.resolve().then(fn).catch(() => null); if (v) return v; if (Date.now() - t0 > ms) return null; await sleep(every) } }
const page = (app, name, ms = 60000) => until(() => app.windows().find((w) => !w.isClosed() && w.url().includes(name)), ms, 100)

async function main() {
  const added = ps(`Add-AppxPackage -Path '${pkg}'`)
  const about = JSON.parse(ps("Get-AppxPackage | Where-Object { $_.InstallLocation -and (Test-Path (Join-Path $_.InstallLocation 'app\\Screen Snap.exe')) } | Select-Object Name, PackageFullName, PackageFamilyName, InstallLocation, Version | ConvertTo-Json").out || 'null')
  if (!check('Store: the package can be installed', !!about, added.err.slice(0, 600))) return
  log(JSON.stringify(about))
  const exe = path.join(about.InstallLocation, 'app', 'Screen Snap.exe')
  const roaming = path.join(process.env.LOCALAPPDATA, 'Packages', about.PackageFamilyName, 'LocalCache', 'Roaming', 'Screen Snap')

  // from the Start menu (asked for the way Windows itself does it, which also says what went wrong)
  if (!ps('Get-Process explorer -ErrorAction SilentlyContinue').out) { spawn('explorer.exe', [], { detached: true, stdio: 'ignore' }).unref(); await sleep(6000) }
  const started = Date.now()
  const said = ps(`Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; [ComImport, Guid("2e941141-7f97-4756-ba1d-9decde894a3d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] public interface IAam { int ActivateApplication([MarshalAs(UnmanagedType.LPWStr)] string id, [MarshalAs(UnmanagedType.LPWStr)] string args, uint options, out uint pid); } [ComImport, Guid("45BA127D-10A8-46EA-8AB7-56EA9078943C")] public class Aam {} public static class Go { public static string Open(string id) { uint pid; int hr = ((IAam)new Aam()).ActivateApplication(id, "", 0, out pid); return "0x" + hr.ToString("X8") + " " + pid; } }'; [Go]::Open('${about.PackageFamilyName}!ScreenSnap')`)
  // every second for 15 seconds: does it come, and does it stay? (The picture is for whoever looks into it: the app keeps its own window out of pictures.)
  const now = (seconds, picture) => spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'screen-now.ps1'), '-seconds', String(seconds), ...(picture ? ['-picture'] : [])], { encoding: 'utf8', windowsHide: true, timeout: 120000 }).stdout.trim()
  const seconds = now(15, true).split(/\r?\n/)
  for (const l of seconds) log('   ', l)
  const there = seconds.filter((l) => /^[\d.,]+s/.test(l)).map((l) => /\|Screen Snap\|\d{3,}x\d{3,}\|seen\}/.test(l))
  const first = there.indexOf(true)
  check('Store: opened from the Start menu, its window comes and stays', first >= 0 && there.slice(first).every(Boolean), `${said.out} ${said.err.slice(0, 300)}: ${there.map((x) => (x ? 'x' : '.')).join('')}, asked ${((Date.now() - started) / 1000).toFixed(0)} s ago`)
  await sleep(2000)
  ps("Get-Process 'Screen Snap' -ErrorAction SilentlyContinue | Stop-Process -Force")
  await sleep(1500)

  // The package as people get it: only from the outside, as nothing can look into it. That is what is tried.
  if (process.env.STORE_AS_PEOPLE_GET_IT) {
    const answers = (port) => new Promise((ok) => { const s = require('node:net').connect(port, '127.0.0.1'); s.once('connect', () => { s.destroy(); ok(true) }); s.once('error', () => ok(false)); setTimeout(() => { s.destroy(); ok(false) }, 2000) })
    spawn(exe, ['--inspect=9331', '--remote-debugging-port=9332'], { detached: true, stdio: 'ignore' }).on('error', (e) => log(e.message)).unref()
    const came = await until(() => /\|Screen Snap\|\d{3,}x\d{3,}\|seen\}/.test(now(1, false)), 60000)
    await sleep(3000)
    const got = { window: !!came, node: await answers(9331), page: await answers(9332) }
    check('Store: another program that starts the app can’t look into it, nor press its buttons', got.window && !got.node && !got.page, JSON.stringify(got))
    ps("Get-Process 'Screen Snap' -ErrorAction SilentlyContinue | Stop-Process -Force")
    await sleep(1500)
    ps(`Remove-AppxPackage -Package '${about.PackageFullName}'`)
    check('Store: and it can be taken off again', !ps(`Get-AppxPackage -Name '${about.Name}'`).out)
    return
  }

  const app = await launchApp(electron, { executablePath: exe, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'], timeout: 120000, env: { ...process.env, ELECTRON_ENABLE_LOGGING: '1' } })
  try {
    const panel = await page(app, 'index.html')
    await panel.waitForFunction(() => document.documentElement.dataset.ready === '1', null, { timeout: 60000 })
    const inside = await app.evaluate(({ app: a, safeStorage }) => ({ store: !!process.windowsStore, userData: a.getPath('userData'), logs: a.getPath('logs'), videos: a.getPath('videos'), exe: process.execPath, res: process.resourcesPath, lock: safeStorage.isEncryptionAvailable(), version: a.getVersion() }))
    log(JSON.stringify(inside))
    check('Store: it knows that it is the Store version', inside.store)
    check('Store: Windows can lock keys for it', inside.lock)
    const up = await panel.evaluate(() => window.api.getUpdateStatus())
    check('Store: it leaves updating to the Store, and says so', up.state === 'unsupported' && /Microsoft Store/.test(up.detail ?? ''), JSON.stringify(up))
    const caps = await panel.evaluate(() => window.api.getCapabilities())
    check('Store: the shortcuts work, and there is a way to record', !!caps.hotkey && !!caps.ffmpegVersion && caps.encoders.length > 0, JSON.stringify({ hotkey: caps.hotkey, ff: caps.ffmpegVersion, enc: caps.encoders.map((e) => e.id) }))

    // what is handed to the Explorer has to be there for the Explorer too (Windows keeps the files of a Store app apart)
    await app.evaluate(({ shell }) => { global.__opened = []; shell.openPath = async (p) => { global.__opened.push(p); return '' }; shell.showItemInFolder = (p) => { global.__opened.push(p) } })
    await panel.evaluate(() => window.api.openLogs?.())

    // a recording, from the red button to the saved video
    await panel.evaluate(() => window.api.setSettings({ countdown: 0, micEnabled: false, systemAudio: true, mode: 'fullscreen', keepProjects: true, clickNames: true, autoZoom: true }))
    await panel.click('#record')
    const on = await until(async () => (await panel.evaluate(() => window.api.getStatus())).state === 'recording', 60000)
    check('Store: a recording starts', on, JSON.stringify(await panel.evaluate(() => window.api.getStatus())))
    await sleep(4000)
    await panel.evaluate(() => window.api.toggleRecording())
    const ed = await page(app, 'editor.html', 90000)
    check('Store: Stop opens the editor', !!ed)
    if (ed) {
      await ed.waitForFunction(() => (document.querySelector('#layers video')?.readyState ?? 0) >= 2, null, { timeout: 60000 }).catch(() => undefined)
      check('Store: the recording plays in the editor', await ed.evaluate(() => (document.querySelector('#layers video')?.readyState ?? 0) >= 2))
      await ed.fill('#name', 'Store test')
      await ed.click('#save')
      const saved = await until(() => ed.evaluate(() => !document.getElementById('saved').hidden), 120000, 500)
      const file = path.join(inside.videos, 'Screen Snap', 'Store test.mp4')
      check('Store: the saved video is in Videos, where every program finds it', !!saved && fs.existsSync(file) && fs.statSync(file).size > 10000, file)
      await ed.click('#saved-show')
      await ed.evaluate(() => window.api?.revealSource?.())
      await ed.click('#saved-finish', { noWaitAfter: true }).catch(() => undefined)
      await sleep(3000)
    }
    const opened = await app.evaluate(() => global.__opened)
    for (const p of opened) check('Store: what is shown in the Explorer is there for the Explorer', fs.existsSync(p), p)
    log('files as the app sees them:', inside.userData, fs.existsSync(inside.userData), '| kept apart:', roaming, fs.existsSync(roaming), fs.existsSync(roaming) ? fs.readdirSync(roaming).join(', ') : '')

    // the programs that come with it
    const run = (rel, args) => app.evaluate((_e, [r, a]) => { const cp = process.mainModule.require('node:child_process'), p = process.mainModule.require('node:path'); const x = cp.spawnSync(p.join(process.resourcesPath, r), a, { encoding: 'utf8', windowsHide: true, timeout: 20000, input: '' }); return `${x.error ?? ''} ${x.status} ${(x.stdout + x.stderr).slice(0, 200)}` }, [rel, args]).catch((e) => e.message)
    const speech = await run('whisper/whisper-cli.exe', ['-h'])
    check('Store: the speech engine starts', /usage/i.test(speech), speech)
    const helper = await run('bin/snap-helper.exe', ['windows'])
    check('Store: the helper answers', !/Error|ENOENT|EACCES/.test(helper), helper.slice(0, 200))

    await panel.click('#how-to')
    const guide = await page(app, 'howto.html', 20000)
    check('Store: the how-to guide opens, with its pictures', !!guide && (await guide.waitForFunction(() => [...document.querySelectorAll('.card img')].length === 3 && [...document.querySelectorAll('.card img')].every((i) => i.naturalWidth > 2000), null, { timeout: 15000 }).then(() => true, () => false)))
    if (process.env.STORE_KEEP) fs.writeFileSync(process.env.STORE_KEEP, exe)
  } finally {
    await app.close().catch(() => undefined)
  }

  if (!process.env.STORE_KEEP) {
    ps(`Remove-AppxPackage -Package '${about.PackageFullName}'`)
    check('Store: taken off again, nothing of the app stays behind', !fs.existsSync(path.dirname(path.dirname(roaming))) && !ps(`Get-AppxPackage -Name '${about.Name}'`).out, path.dirname(path.dirname(roaming)))
    check('Store: and the saved videos are still there', fs.existsSync(path.join(process.env.USERPROFILE, 'Videos', 'Screen Snap', 'Store test.mp4')))
  }
}

main().catch((e) => { check('Store: the test went through', false, String(e.stack ?? e).slice(0, 900)) }).finally(() => {
  const bad = results.filter((r) => !r.ok)
  console.log(`${results.length - bad.length}/${results.length} store checks passed`)
  for (const b of bad) console.log(`  FAILED: ${b.name} — ${b.detail}`)
  process.exit(bad.length ? 1 : 0)
})
