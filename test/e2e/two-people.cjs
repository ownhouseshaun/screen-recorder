'use strict'
// Two people use the same Windows computer, each signed in under their own name. What one of them records, saves or sets must be out of reach for the other: in the
// folders, and in the app. The first one really records, saves a video and a screenshot, all in the usual places; the second one then tries to get at every file of it,
// and opens the app too. (Windows only; it makes that second person, and removes them again.)
//   node test/e2e/two-people.cjs <Screen Snap.exe>
const { _electron: electron, chromium } = require('playwright-core')
const { launch: launchApp, letIn } = require('./let-in.cjs')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const target = process.argv[2] && path.resolve(process.argv[2])
if (process.platform !== 'win32' || !target) { console.log('only for the packaged app on Windows'); process.exit(2) }
const NAME = 'snapsecond'
const PORT = 9347
const results = []
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const log = (...a) => console.log(`[${new Date().toISOString().slice(11, 19)}]`, ...a)
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); log(ok ? 'PASS' : 'FAIL', name, detail ? `— ${detail}` : ''); return ok }
const until = async (fn, ms, every = 250) => { const t0 = Date.now(); for (;;) { const v = await Promise.resolve().then(fn).catch(() => null); if (v) return v; if (Date.now() - t0 > ms) return null; await sleep(every) } }
const all = (d) => (fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? all(path.join(d, e.name)) : [path.join(d, e.name)])) : [])
const ps = (code, ms = 120000) => spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', code], { windowsHide: true, timeout: ms, stdio: 'ignore' }) // (nothing to read from it: whatever it starts would hold on to that, and this would wait for it)

async function main() {
  // ---- the first person ----
  const app = await launchApp(electron, { executablePath: target, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'], timeout: 120000 })
  const page = (name, ms = 90000) => until(() => app.windows().find((w) => !w.isClosed() && w.url().includes(name)), ms, 100)
  let mine
  let folders
  const out = path.join(process.env.PUBLIC, 'snap-two.txt')
  const script = path.join(process.env.PUBLIC, 'snap-two.ps1')
  try {
    const panel = await page('index.html')
    await panel.waitForFunction(() => document.documentElement.dataset.ready === '1', null, { timeout: 60000 })
    folders = await app.evaluate(({ app: a }) => ({ data: a.getPath('userData'), logs: a.getPath('logs'), videos: a.getPath('videos'), pictures: a.getPath('pictures'), temp: a.getPath('temp') }))
    const s = await panel.evaluate(() => window.api.setSettings({ countdown: 0, micEnabled: true, systemAudio: false, mode: 'fullscreen', keepProjects: true, shotMode: 'fullscreen' }))
    check('Two people: (the videos and screenshots go into this person’s own folders)', s.outputDir.startsWith(folders.videos) && s.shotDir.startsWith(folders.pictures) && folders.data.startsWith(process.env.APPDATA), `${s.outputDir}; ${s.shotDir}; ${folders.data}`)
    const record = async () => { await panel.evaluate(() => void window.api.toggleRecording()); return until(async () => (await panel.evaluate(() => window.api.getStatus())).state === 'recording', 60000) }
    await record()
    await sleep(3000)
    await panel.evaluate(() => window.api.toggleRecording())
    const ed = await page('editor.html')
    await ed.waitForFunction(() => window.__editor?.store?.project && (document.querySelector('#layers video')?.readyState ?? 0) >= 2, null, { timeout: 60000 })
    await ed.fill('#name', 'Private')
    await ed.click('#save')
    await ed.waitForSelector('#saved:not([hidden])', { timeout: 120000 })
    await ed.click('#saved-finish', { noWaitAfter: true })
    await until(async () => (await panel.evaluate(() => window.api.listProjects())).length > 0, 30000)
    await panel.evaluate(() => void window.api.takeScreenshot())
    const shot = await page('shot.html', 40000)
    if (shot) { await shot.waitForSelector('#save', { timeout: 20000 }); await shot.fill('#name', 'Private shot').catch(() => undefined); await shot.click('#save', { noWaitAfter: true }); await until(() => all(s.shotDir).length, 20000) }
    // …and one that is going on right now
    await record()
    await sleep(1500)
    mine = [...all(folders.data).filter((f) => /pending|settings\.json|logs|\.log$/.test(f)), ...all(s.outputDir), ...all(s.shotDir)]
    check('Two people: (there is something to look for: a recording that is going on, a project, a video, a screenshot and the settings)', mine.some((f) => /recording\.mp4$/.test(f)) && mine.some((f) => /kept\.json$/.test(f)) && mine.some((f) => /Private\.mp4$/.test(f)) && mine.some((f) => /Private shot\.png$/.test(f)) && mine.some((f) => /settings\.json$/.test(f)), mine.map((f) => path.basename(f)).join(', '))

    // ---- the second person, at the same time ----
    const quote = (l) => l.map((f) => `'${f.replace(/'/g, "''")}'`).join(',')
    const program = path.join(process.env.PUBLIC, 'snap-two-app')
    fs.cpSync(path.dirname(target), program, { recursive: true })
    await letIn(path.join(program, path.basename(target)))
    fs.rmSync(out, { force: true })
    fs.writeFileSync(script, '\uFEFF' + [
      "$r = @(\"who $env:USERNAME\")",
      `foreach ($d in @(${quote([folders.data, s.outputDir, s.shotDir, folders.logs, folders.temp, path.dirname(folders.videos)])})) { try { $n = [IO.Directory]::GetFileSystemEntries($d).Count; $r += "SAW $n in $d" } catch { $r += "refused $d" } }`,
      `foreach ($f in @(${quote(mine)})) { try { $h = [IO.File]::Open($f, 'Open', 'Read', 'ReadWrite'); $r += "READ $f"; $h.Dispose() } catch { $r += "refused $f" } }`,
      // (and may the second one at least use the computer: a file of their own)
      "$own = Join-Path $env:APPDATA 'own.txt'; 'x' | Out-File $own; if (Test-Path $own) { $r += 'own fine' }",
      `$r | Out-File -Encoding utf8 '${out}'`,
      `$p = Start-Process '${path.join(program, path.basename(target))}' -PassThru -ArgumentList '--inspect=0','--remote-debugging-port=${PORT}'`,
      `for ($i = 0; $i -lt 90 -and -not (Test-Path '${out}.stop'); $i++) { Start-Sleep 1 }`,
      "Get-Process -Name 'Screen Snap' -ErrorAction SilentlyContinue | Where-Object { $_.SessionId -ge 0 } | ForEach-Object { try { $_.Kill() } catch { } }"
    ].join('\r\n'))
    fs.rmSync(`${out}.stop`, { force: true })
    fs.rmSync(`${out}.why`, { force: true })
    ps(`try { $pw = ConvertTo-SecureString 'Snap-Test-9!x' -AsPlainText -Force; New-LocalUser -Name ${NAME} -Password $pw | Out-Null; Add-LocalGroupMember -SID S-1-5-32-545 -Member ${NAME} -ErrorAction SilentlyContinue; $c = New-Object PSCredential '${NAME}', $pw; Start-Process powershell.exe -Credential $c -LoadUserProfile -WorkingDirectory $env:PUBLIC -WindowStyle Hidden -ArgumentList '-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File','${script}' -ErrorAction Stop } catch { "$_" | Out-File -Encoding utf8 '${out}.why' }`)
    const said = await until(() => { const t = fs.existsSync(out) && fs.readFileSync(out, 'utf8').replace(/^\uFEFF/, '').trim(); return t && t.split(/\r?\n/) }, 60000)
    check('Two people: (the second person is signed in, and can use the computer)', said?.[0] === `who ${NAME}` && said.includes('own fine'), said ? said[0] : `nothing came back: ${fs.existsSync(`${out}.why`) ? fs.readFileSync(`${out}.why`, 'utf8').slice(0, 400) : ''}`)
    const got = (said ?? ['?']).filter((l) => /^(SAW|READ|\?)/.test(l))
    check('Two people: the second one can’t look into a single folder of the first, nor open one of the files', !got.length && said?.filter((l) => l.startsWith('refused')).length === mine.length + 6, got.join(' | ').slice(0, 500) || `${said?.filter((l) => l.startsWith('refused')).length} times refused`)

    // the second one opens the app too
    const browser = await until(() => chromium.connectOverCDP(`http://127.0.0.1:${PORT}`), 60000, 1000)
    const theirs = browser && (await until(() => browser.contexts().flatMap((c) => c.pages()).find((w) => w.url().includes('index.html')), 30000))
    if (theirs) await until(() => theirs.evaluate(() => document.documentElement.dataset.ready === '1'), 30000)
    const seen = theirs && (await theirs.evaluate(async () => ({ projects: await window.api.listProjects(), status: await window.api.getStatus(), settings: await window.api.getSettings() })))
    check('Two people: in the app of the second one there is nothing of the first: no recordings, no projects, and settings of their own', seen && !seen.projects.length && !seen.status.pending && seen.status.state === 'idle' && seen.settings.outputDir.includes(`\\${NAME}`) && seen.settings.shotDir.includes(`\\${NAME}`) && seen.settings.micEnabled === false && seen.settings.countdown === 3, seen ? JSON.stringify([seen.projects.length, seen.status.pending, seen.status.state, seen.settings.outputDir, seen.settings.shotDir, seen.settings.countdown]) : 'the app didn’t open for them')
    const opened = theirs && (await theirs.evaluate((id) => window.api.openProject(id), path.basename(mine.find((f) => /kept\.json$/.test(f))).replace(/\.kept\.json$/, '.mp4')))
    check('Two people: and asking for it by its name brings nothing', opened && opened.ok === false, JSON.stringify(opened))
    check('Two people: the recording of the first one goes on undisturbed', (await panel.evaluate(() => window.api.getStatus())).state === 'recording')
    await browser?.close().catch(() => undefined)
    fs.writeFileSync(`${out}.stop`, 'x')
    await panel.evaluate(() => window.api.toggleRecording())
    await page('editor.html')
    await sleep(2500)
  } finally {
    fs.writeFileSync(`${out}.stop`, 'x')
    await Promise.race([app.evaluate(({ app: a }) => a.exit(0)).catch(() => undefined), sleep(5000)])
    await sleep(3000)
    ps(`Get-CimInstance Win32_Process -Filter "Name='Screen Snap.exe'" | Where-Object { $_.CommandLine -like '*snap-two-app*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }; Remove-LocalUser ${NAME} -ErrorAction SilentlyContinue`)
    for (const f of [out, `${out}.stop`, `${out}.why`, script, path.join(process.env.PUBLIC, 'snap-two-app')]) try { fs.rmSync(f, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }) } catch { /* (a computer that is thrown away afterwards) */ }
  }
}

const late = sleep(420_000).then(() => { throw new Error('it took more than seven minutes') })
Promise.race([main(), late]).catch((e) => check('Two people: the test went through', false, String(e.stack ?? e).slice(0, 900))).finally(() => {
  const bad = results.filter((r) => !r.ok)
  console.log(`${results.length - bad.length}/${results.length} checks about two people passed`)
  for (const b of bad) console.log(`  FAILED: ${b.name} — ${b.detail}`)
  process.exit(bad.length || !results.length ? 1 : 0)
})
