'use strict'
// Safe? (1) Everything the app asks of the internet while somebody uses it is written down by Chromium itself, and there must be nothing the person doesn't know of.
// (2) A page that has been taken over tries to get out: another page, another window, more rights. (3) A false video. (4) On Windows: another program that wants to
// use the app's name, and another person on the same computer who wants to listen to the sound.
//   node test/e2e/security.cjs [<Screen Snap.exe>]
const { _electron: electron } = require('playwright-core')
const { launch: launchApp, letIn } = require('./let-in.cjs')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const net = require('node:net')
const { spawn, spawnSync } = require('node:child_process')
const ROOT = path.resolve(__dirname, '../..')
const target = process.argv[2] && path.resolve(process.argv[2])
const isWin = process.platform === 'win32'
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'snap-safe-'))
const results = []
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const log = (...a) => console.log(`[${new Date().toISOString().slice(11, 19)}]`, ...a)
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); log(ok ? 'PASS' : 'FAIL', name, detail ? `— ${detail}` : ''); return ok }
const until = async (fn, ms, every = 200) => { const t0 = Date.now(); for (;;) { const v = await Promise.resolve().then(fn).catch(() => null); if (v) return v; if (Date.now() - t0 > ms) return null; await sleep(every) } }

/** Another person on this computer tries to listen in on the sound of a recording. Gives how many bytes they got. (Windows; makes that person, and removes them again.) */
function listenIn() {
  const out = path.join(process.env.PUBLIC, 'snap-listen.txt')
  const script = path.join(process.env.PUBLIC, 'snap-listen.ps1')
  fs.rmSync(out, { force: true })
  fs.writeFileSync(script, `$r = @(); foreach ($p in [IO.Directory]::GetFiles('\\\\.\\pipe\\') | Where-Object { $_ -like '*screen-snap*' }) { $n = [IO.Path]::GetFileName($p); try { $c = New-Object IO.Pipes.NamedPipeClientStream('.', $n, [IO.Pipes.PipeDirection]::In); $c.Connect(2000); $b = New-Object byte[] 65536; $k = $c.Read($b, 0, $b.Length); $r += "$n GOT $k" ; $c.Dispose() } catch { $r += "$n refused: $($_.Exception.InnerException.Message) $($_.Exception.Message)" } }; "$env:USERNAME | " + ($r -join ' | ') + ' | end' | Out-File -Encoding utf8 '${out}'`)
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', `$pw = ConvertTo-SecureString 'Snap-Test-9!x' -AsPlainText -Force; New-LocalUser -Name snaptest -Password $pw -ErrorAction SilentlyContinue | Out-Null; Add-LocalGroupMember -SID S-1-5-32-545 -Member snaptest -ErrorAction SilentlyContinue; $c = New-Object PSCredential 'snaptest', $pw; Start-Process powershell.exe -Credential $c -LoadUserProfile -WorkingDirectory $env:PUBLIC -WindowStyle Hidden -Wait -ArgumentList '-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File','${script}'; Remove-LocalUser snaptest`], { encoding: 'utf8', windowsHide: true, timeout: 90000 })
  const said = fs.existsSync(out) ? fs.readFileSync(out, 'utf8').replace(/^\uFEFF/, '').trim() : `nothing came back: ${(r.stderr || '').slice(0, 300)}`
  fs.rmSync(out, { force: true })
  fs.rmSync(script, { force: true })
  return said
}

const answers = (port) => new Promise((ok) => { const s = net.connect(port, '127.0.0.1'); s.once('connect', () => { s.destroy(); ok(true) }); s.once('error', () => ok(false)); setTimeout(() => { s.destroy(); ok(false) }, 2000) })
/** Another program starts the app and asks to be let in, in both ways there are. Which of them answers? */
async function letsIn(name) {
  const data = path.join(dir, name)
  const [node, page] = [9331, 9332]
  const p = spawn(target, [...(isWin ? [] : ['--no-sandbox']), `--inspect=${node}`, `--remote-debugging-port=${page}`, `--user-data-dir=${data}`], { stdio: 'ignore', windowsHide: true })
  // (this folder is made when it starts up, just before its window comes)
  const up = await until(() => fs.existsSync(path.join(data, 'pending')), 60000)
  await sleep(4000)
  const got = { up: !!up && p.exitCode === null, node: await answers(node), page: await answers(page) }
  if (isWin) spawnSync('taskkill', ['/F', '/T', '/PID', String(p.pid)], { windowsHide: true })
  else p.kill('SIGKILL')
  await sleep(1500)
  return got
}

async function main() {
  if (target) {
    // the program as people get it, before the tests open the lock in their copy
    const before = await letsIn('locked')
    check('Safe: another program that starts the app can’t look into it, nor press its buttons', before.up && !before.node && !before.page, JSON.stringify(before))
    const opened = await letIn(target)
    const after = await letsIn('open')
    check('Safe: (with the lock open, for the tests, both ways are there: so the check before this one means something)', opened && after.up && after.node && after.page, JSON.stringify({ opened, ...after }))
  }
  const netLog = path.join(dir, 'net.json')
  const flags = [`--user-data-dir=${path.join(dir, 'data')}`, `--log-net-log=${netLog}`, '--net-log-capture-mode=IncludeSensitive', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']
  const app = await launchApp(electron, { ...(target ? { executablePath: target, args: flags } : { executablePath: path.join(ROOT, 'node_modules/electron/dist/electron'), args: ['--no-sandbox', ROOT, ...flags] }), timeout: 120000, env: { ...process.env, SCREEN_SNAP_UPDATE_FEED: 'http://127.0.0.1:1/' } })
  const page = (name, ms = 60000) => until(() => app.windows().find((w) => !w.isClosed() && w.url().includes(name)), ms, 100)
  try {
    const panel = await page('index.html')
    await panel.waitForFunction(() => document.documentElement.dataset.ready === '1', null, { timeout: 60000 })
    log('versions', await app.evaluate(() => JSON.stringify({ electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node })))
    const chrome = Number((await app.evaluate(() => process.versions.chrome)).split('.')[0])
    check('Safe: the browser inside the app is not years old', chrome >= 150, String(chrome))

    // ---- somebody uses it ----
    const out = path.join(dir, 'videos')
    await panel.evaluate((o) => window.api.setSettings({ countdown: 0, micEnabled: false, systemAudio: true, mode: 'fullscreen', outputDir: o, shotDir: o }), out)
    await panel.click('#record')
    check('Safe: (it records)', await until(async () => (await panel.evaluate(() => window.api.getStatus())).state === 'recording', 60000))
    await sleep(2000)
    if (isWin) {
      const said = listenIn()
      check('Safe: another person on the same computer can’t listen to the sound of a recording', /snaptest \|.*screen-snap.*refused/.test(said) && !/GOT [1-9]/.test(said), said)
    } else await sleep(2000)
    await panel.evaluate(() => window.api.toggleRecording())
    const ed = await page('editor.html', 90000)
    await ed.waitForFunction(() => window.__editor?.store?.project && (document.querySelector('#layers video')?.readyState ?? 0) >= 2, null, { timeout: 60000 })
    await ed.click('#add-comment')
    await ed.fill('#prop-text', 'Teh wrod is wrnog')

    // ---- a video that is really a list of other files ----
    const secret = path.join(dir, 'secret.mp4')
    const ffmpeg = target ? path.join(path.dirname(target), 'resources', 'ffmpeg', isWin ? 'ffmpeg.exe' : 'ffmpeg') : require('../../scripts/ffmpeg.cjs')
    spawnSync(ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=d=1:s=320x240:r=10', '-pix_fmt', 'yuv420p', secret], { windowsHide: true })
    const lists = { 'holiday.mp4': `#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXT-X-MEDIA-SEQUENCE:0\n#EXTINF:1.0,\nfile:${secret.replace(/\\/g, '/')}\n#EXT-X-ENDLIST\n`, 'party.mp4': 'ffconcat version 1.0\nfile secret.mp4\n' }
    for (const [n, t] of Object.entries(lists)) fs.writeFileSync(path.join(dir, n), t)
    // (and one in a way of writing down pictures that hardly anybody uses, except to misuse a mistake in how it is read)
    spawnSync(ffmpeg, ['-v', 'error', '-y', '-i', secret, '-c:v', 'cfhd', '-pix_fmt', 'yuv422p10le', path.join(dir, 'rare.mov')], { windowsHide: true })
    await app.evaluate(({ dialog }) => { global.__said = []; dialog.showMessageBox = async (_w, o) => { global.__said.push(`${o.message} ${o.detail}`); return { response: 0 } } })
    const took = await ed.evaluate((files) => window.editor.addMedia(files, 'any').then((l) => l.map((m) => m.name)), [secret, path.join(dir, 'rare.mov'), ...Object.keys(lists).map((n) => path.join(dir, n))])
    check('Safe: a list that calls itself a video is not taken in (a real video is)', took.join() === 'secret.mp4', took.join())
    const told = (await app.evaluate(() => global.__said)).join()
    check('Safe: and the person is told which files can’t be added, and what to do', fs.existsSync(path.join(dir, 'rare.mov')) && /3 files can’t be added/.test(told) && /rare\.mov, holiday\.mp4, party\.mp4/.test(told) && /MP4/.test(told), told)
    await ed.fill('#name', 'Safe')
    await ed.click('#save')
    check('Safe: (it saves)', await ed.waitForSelector('#saved:not([hidden])', { timeout: 120000 }).then(() => true, () => false))
    await panel.click('#how-to')
    const guide = await page('howto.html')

    // ---- a page that has been taken over ----
    for (const [name, w] of [['the start screen', panel], ['the editor', ed], ['the guide', guide]]) {
      const at = w.url()
      const count = app.windows().length
      const got = await w.evaluate(async () => {
        const r = {}
        r.window = !!window.open('https://example.com/')
        r.script = await new Promise((ok) => { const s = document.createElement('script'); s.textContent = 'window.__in = 1'; document.body.append(s); setTimeout(() => ok(!!window.__in), 50) })
        r.fetch = await fetch('https://example.com/').then(() => true, () => false)
        r.place = await new Promise((ok) => navigator.geolocation.getCurrentPosition(() => ok(true), (e) => ok(e.code !== 1), { timeout: 3000 }))
        r.notice = await Notification.requestPermission().then((p) => p === 'granted', () => false)
        r.node = typeof require !== 'undefined' || typeof process !== 'undefined'
        const a = document.createElement('a'); a.href = 'file:///'; document.body.append(a); a.click()
        return r
      })
      await sleep(700)
      await w.evaluate(() => { location.href = 'https://example.com/' }).catch(() => undefined)
      await sleep(700)
      const open = Object.entries(got).filter(([, v]) => v).map(([k]) => k)
      check(`Safe: ${name}, taken over, gets no window, no script, nothing from the internet, no place, no notices and no way into the computer`, !open.length && app.windows().length === count, open.join(', '))
      check(`Safe: ${name} stays where it is`, w.url() === at, w.url())
    }
    check('Safe: the spelling checker (which would fetch its list from Google) is off', await app.evaluate(({ session }) => !session.defaultSession.isSpellCheckerEnabled()))
    await sleep(8000)
  } finally {
    await app.close().catch(() => undefined)
  }
  await sleep(800)
  const text = fs.readFileSync(netLog, 'utf8')
  const asked = [...new Set([...text.matchAll(/"(?:url|original_url)":"([^"]+)"/g)].map((m) => m[1]))].filter((u) => /^(https?|wss?):/.test(u) && !/^http:\/\/127\.0\.0\.1[:/]/.test(u))
  check('Safe: (what is asked of the internet was written down)', text.length > 1000 && /127\.0\.0\.1|"events"/.test(text), `${text.length} letters`)
  check('Safe: while it is used it asks the internet for nothing (the look for an update went to this computer)', !asked.length, asked.join(' '))

  if (target) {
    // another program on this computer that wants to do things under the app's name
    const mark = path.join(dir, 'ran.txt')
    const code = `require('fs').writeFileSync(${JSON.stringify(mark)}, 'x')`
    const js = path.join(dir, 'x.js')
    fs.writeFileSync(js, code)
    const args = [`--user-data-dir=${path.join(dir, 'other')}`]
    spawnSync(target, ['-e', code], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, windowsHide: true, timeout: 12000 })
    if (isWin) spawnSync('taskkill', ['/F', '/T', '/IM', path.basename(target)], { windowsHide: true })
    spawnSync(target, args, { env: { ...process.env, NODE_OPTIONS: `--require ${js.replace(/\\/g, '/')}` }, windowsHide: true, timeout: 12000 })
    if (isWin) spawnSync('taskkill', ['/F', '/T', '/IM', path.basename(target)], { windowsHide: true })
    check('Safe: the app can’t be used to run another program’s code', !fs.existsSync(mark))
  }
}

main().catch((e) => check('Safe: the test went through', false, String(e.stack ?? e).slice(0, 900))).finally(() => {
  const bad = results.filter((r) => !r.ok)
  console.log(`${results.length - bad.length}/${results.length} safety checks passed`)
  for (const b of bad) console.log(`  FAILED: ${b.name} — ${b.detail}`)
  process.exit(bad.length ? 1 : 0)
})
