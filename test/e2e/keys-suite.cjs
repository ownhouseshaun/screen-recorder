'use strict'
// Shortcuts in the video: only when switched on, only shortcuts, at their moment. On Windows with a real keyboard, elsewhere a stand-in for the helper.
const fs = require('node:fs')
const path = require('node:path')
const { startable } = require('./names-helper.cjs')
const { spawn, spawnSync } = require('node:child_process')
const { says } = require('./window-suite.cjs')

async function keysSuite({ app, main, userData, outDir, isWin, check, log, sleep, shot, record, setSettings, finishSaved, FFMPEG }) {
  log('--- shortcuts in the video ---')
  const pend = () => fs.readdirSync(path.join(userData, 'pending')).filter((f) => !/^Recording 2020/.test(f))
  if (isWin) {
    const exe = startable(await app.evaluate(({ app: x }) => (x.isPackaged ? `${process.resourcesPath}\\bin\\snap-helper.exe` : `${x.getAppPath()}\\resources\\win\\snap-helper.exe`)))
    const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'key-helper.ps1'), exe], { encoding: 'utf8', windowsHide: true, timeout: 120000 })
    const line = (how) => new RegExp(`^${how}: ?(.*)$`, 'm').exec(r.stdout)?.[1].trim()
    check('Shortcuts: of a real keyboard the helper passes on the shortcuts and nothing that is typed', line('mouse keys') === '67/1 89/5 124/0 125/2', `${r.stdout}${r.stderr}`.trim().slice(0, 300))
    check('Shortcuts: without being asked to, it passes on no key at all', line('mouse') === '', `${line('mouse')}`)
  }
  let mouse = null
  if (isWin) {
    mouse = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'real-mouse.ps1')], { windowsHide: true })
    await says(mouse, 'real-mouse.ps1')
  }
  // a plain light screen, so the dark key can be seen on it
  const open = () => app.evaluate(async ({ BrowserWindow, screen }) => {
    const w = new BrowserWindow({ ...screen.getPrimaryDisplay().bounds, frame: false, skipTaskbar: true, alwaysOnTop: true })
    await w.loadURL('data:text/html,<title>light</title><body style="margin:0;background:%23ffffff">')
    w.setBounds(screen.getPrimaryDisplay().bounds)
    w.focus()
  })
  const close = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.webContents.getURL().startsWith('data:'))?.destroy())
  const press = async (...vks) => {
    if (isWin) {
      const done = says(mouse, `press ${vks.join(' ')}`)
      mouse.stdin.write(`press ${vks.join(' ')}\n`)
      const said = (await done).trim()
      if (said !== 'pressed') throw new Error(said)
      return
    }
    const key = vks[vks.length - 1]
    const mods = (vks.includes(17) ? 1 : 0) | (vks.includes(18) ? 2 : 0) | (vks.includes(16) ? 4 : 0)
    // (the stand-in passes on everything, so this also tries the app's own lock)
    fs.appendFileSync(process.env.SCREEN_SNAP_MOUSE_FILE, `key ${Date.now()} ${key} ${mods}\n`)
  }
  const during = async () => {
    if (isWin) {
      // a click on the light window puts it in front, so the keys go there
      const done = says(mouse, 'a click')
      mouse.stdin.write('500 300\n')
      await done
      await sleep(300)
    }
    await press(17, 67)
    await sleep(2600)
    for (const c of 'SECRET') await press(c.charCodeAt(0))
    for (let i = 0; i < 3; i++) { await press(17, 90); await sleep(250) }
    await sleep(2600)
  }

  await setSettings(main, { autoZoom: false, clickRings: false, showKeys: false, keepProjects: false, countdown: 1 })
  await open()
  const off = await record(app, main, 'keys-off', { seconds: 1, during })
  await close()
  check('Shortcuts: switched off (as it is to begin with), nothing is noticed', (await off.editor.evaluate(() => { const p = window.__editor.store.project; return !p.keys && !p.overlays.length })) && !pend().some((f) => /keys/.test(f)))
  await app.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: false }) })
  await off.editor.click('#discard', { noWaitAfter: true }).catch(() => undefined)
  await sleep(1500)

  await setSettings(main, { showKeys: true })
  await open()
  const { editor } = await record(app, main, 'keys', { seconds: 1, during })
  await close()
  const st = () => editor.evaluate(() => { const p = window.__editor.store.project; return { at: p.keys?.at, texts: p.overlays.filter((o) => o.keys).map((o) => ({ text: o.text, start: o.start, end: o.end, y: o.y })) } })
  let s = await st()
  check('Shortcuts: they are in the video when the editor opens, repeats counted, and nothing that was typed', JSON.stringify(s.texts.map((x) => x.text)) === '["Ctrl + C","Ctrl + Z  ×3"]', JSON.stringify(s))
  const kept = pend().find((f) => /\.keys\.json$/.test(f))
  check('Shortcuts: nothing that was typed is in the file either', !!kept && !/"[A-Z]"|SECRET/.test(fs.readFileSync(path.join(userData, 'pending', kept), 'utf8')), kept && fs.readFileSync(path.join(userData, 'pending', kept), 'utf8').slice(0, 200))
  await editor.evaluate((t) => window.__editor.store.seek(t), s.texts[0].start + 0.8)
  await sleep(500)
  await shot(editor, 'keys-editor')
  if (!(await editor.isVisible('#keys-on'))) await editor.click('#tool-comments')
  await editor.uncheck('#keys-on')
  check('Shortcuts: one switch takes them out', (await st()).texts.length === 0)
  await editor.check('#keys-on')
  await editor.selectOption('#keys-where', 'top')
  s = await st()
  check('Shortcuts: and back in, at the top if wanted', s.texts.length === 2 && s.texts.every((x) => x.y < 0.2))
  await editor.selectOption('#keys-where', 'bottom')
  await editor.fill('#name', 'With shortcuts')
  await editor.click('#save')
  await finishSaved(app, editor, 180000)
  const file = path.join(outDir, 'With shortcuts.mp4')
  const dark = (t) => spawnSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-ss', String(t), '-i', file, '-frames:v', '1', '-vf', 'crop=iw*0.06:ih*0.07:iw*0.47:ih*0.87,scale=1:1:flags=area,format=gray', '-f', 'rawvideo', '-'], { windowsHide: true }).stdout[0]
  const a = s.texts[0]
  const [before, on, after] = [dark(Math.max(0, a.start - 0.4)), dark(a.start + 0.8), dark(a.end + 0.3)]
  check('Shortcuts: the saved video shows them at their moment, and only then', before > 200 && on < 140 && after > 200, `${before}, ${on}, ${after}`)
  check('Shortcuts: the file with them goes with the recording', !pend().some((f) => /keys/.test(f)), pend().join(', '))
  fs.rmSync(file, { force: true })
  await setSettings(main, { showKeys: false, autoZoom: true, clickRings: true })
  mouse?.stdin.end()
}

module.exports = { keysSuite }
