'use strict'
// Recording one window: the windows light up under the mouse, a click picks one, it comes to the front, and exactly that part of the screen is
// recorded. On Windows with real windows of another program; elsewhere the list of windows is made up and the app draws them itself.
const fs = require('node:fs')
const path = require('node:path')
const { spawn, spawnSync } = require('node:child_process')

const FAKE = [{ id: 1001, title: 'Snap test, in front', color: '#00ff00', r: [380, 260, 560, 420] }, { id: 1002, title: 'Snap test, behind', color: '#ff0000', r: [60, 60, 640, 460] }]
const WINDOWS = FAKE.map((w) => `${w.id} ${w.r.join(' ')} ${w.title}`).join('\n')

/** The next thing a helper program says; when it says nothing, what went wrong. */
const says = (proc, what) => new Promise((resolve, reject) => {
  let err = ''
  const onErr = (d) => { err += d }
  proc.stderr.on('data', onErr)
  const t = setTimeout(() => reject(new Error(`${what} did not answer: ${err.slice(0, 400)}`)), 60000)
  proc.stdout.once('data', (d) => { clearTimeout(t); proc.stderr.off('data', onErr); resolve(String(d)) })
})

async function windowSuite({ app, main, userData, isWin, check, log, sleep, shot, setSettings, waitForWindow, waitGone, FFMPEG }) {
  log('--- one window ---')
  await setSettings(main, { autoZoom: false, clickRings: false, countdown: 1, keepProjects: false })
  await main.click('#tab-record')
  await main.click('[data-key="mode"] [data-value="window"]')
  await sleep(300)
  check('One window: it is one of the three choices, and says what to do', (await main.getAttribute('[data-key="mode"] [data-value="window"]', 'aria-checked')) === 'true' && /click the window/i.test(await main.textContent('#mode-hint')), await main.textContent('#mode-hint'))
  await shot(main, 'window-panel')
  let other = null
  const fake = async (list) => {
    for (const w of list) await app.evaluate(async ({ BrowserWindow }, x) => {
      const b = new BrowserWindow({ x: x.r[0], y: x.r[1], width: x.r[2], height: x.r[3], frame: false, skipTaskbar: true })
      await b.loadURL(`data:text/html,<title>${x.id}</title><body style="margin:0;background:${encodeURIComponent(x.color)}">`)
      b.setBounds({ x: x.r[0], y: x.r[1], width: x.r[2], height: x.r[3] })
    }, w)
  }
  if (isWin) {
    other = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'two-windows.ps1')], { windowsHide: true })
    await says(other, 'two-windows.ps1')
    await sleep(500)
  } else await fake([FAKE[1], FAKE[0]])

  const pend = () => fs.readdirSync(path.join(userData, 'pending')).filter((f) => /^Recording .*\.mp4$/.test(f) && !/^Recording 2020/.test(f) && !/\.(camera|proxy|recording\d*)\.mp4$/.test(f))
  await main.click('#record')
  const overlay = await waitForWindow(app, 'overlay.html')
  await overlay.waitForLoadState('domcontentloaded')
  await sleep(700)
  const f = await app.evaluate(({ screen }) => screen.getPrimaryDisplay().scaleFactor)
  const lit = async (x, y) => {
    await overlay.mouse.move(x / f, y / f)
    await sleep(80)
    return overlay.evaluate(() => { const b = document.getElementById('box'); return b.hidden ? null : { title: document.getElementById('size').textContent, x: b.offsetLeft, y: b.offsetTop, w: b.offsetWidth, h: b.offsetHeight } })
  }
  const both = await lit(500, 400) // where they lie over each other
  await shot(overlay, 'window-overlay')
  const behind = await lit(120, 150)
  check('One window: the one that is seen under the mouse lights up, with its name', both?.title === 'Snap test, in front' && behind?.title === 'Snap test, behind', JSON.stringify({ both, behind }))
  const had = new Set(pend())
  await overlay.mouse.down().catch((e) => { if (!/closed/i.test(String(e))) throw e })
  if (!isWin) await fake([FAKE[1]]) // (here the test itself brings it to the front)
  const bar = await waitForWindow(app, 'bar.html')
  for (let i = 0; i < 400 && !/^\d\d:\d\d$/.test((await bar.textContent('#text').catch(() => '')) ?? ''); i++) await sleep(50)
  await sleep(1800)
  await main.evaluate(() => window.api.toggleRecording())
  const editor = await waitForWindow(app, 'editor.html', 60000)
  await editor.waitForFunction(() => window.__editor?.store?.project, null, { timeout: 30000 })
  const size = await editor.evaluate(() => window.__editor.store.outputSize)
  const even = (n) => Math.floor(n / 2) * 2
  check('One window: exactly that window is recorded', Math.abs(size.width - even(behind.w * f)) <= 2 && Math.abs(size.height - even(behind.h * f)) <= 2, JSON.stringify({ size, behind }))
  const file = path.join(userData, 'pending', pend().find((x) => !had.has(x)))
  // red everywhere below the title bar, also where the other window lay over it
  const px = spawnSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-ss', '1', '-i', file, '-frames:v', '1', '-vf', 'crop=iw*0.94:ih*0.8:iw*0.03:ih*0.16,scale=24:16:flags=area,format=rgb24', '-f', 'rawvideo', '-'], { windowsHide: true }).stdout
  let red = 0
  for (let i = 0; i < px.length; i += 3) if (px[i] > 200 && px[i + 1] < 70 && px[i + 2] < 70) red++
  check('One window: it came to the front, nothing lies over it', px.length === 24 * 16 * 3 && red > 24 * 16 * 0.97, `${red} of ${px.length / 3}`)
  await app.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: false }) })
  await editor.click('#discard', { noWaitAfter: true }).catch(() => undefined)
  await waitGone(app, 'editor.html', 30000)

  // changing one's mind
  await main.click('#record')
  const again = await waitForWindow(app, 'overlay.html')
  await again.waitForLoadState('domcontentloaded')
  await sleep(400)
  await again.keyboard.press('Escape').catch(() => undefined)
  await waitGone(app, 'overlay.html', 10000)
  check('One window: Esc cancels', (await main.evaluate(() => window.api.getStatus().then((s) => s.state))) === 'idle')
  other?.stdin.end('\n')
  if (!isWin) await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed() && w.webContents.getURL().startsWith('data:')).forEach((w) => w.destroy()))
  await setSettings(main, { mode: 'fullscreen', autoZoom: true, clickRings: true })
}

module.exports = { windowSuite, WINDOWS, says }
