'use strict'
// The bar with the time, Pause and Stop is there during every recording, whatever happens to it: the computer is too busy to look whether it stays out of the video, its page
// isn't painted yet, something hides it, its page crashes, its screen is gone. Somebody once had to look for the app to stop a recording.
//   node test/e2e/bar.cjs [<Screen Snap.exe>]
const { _electron: electron } = require('playwright-core')
const { launch: launchApp } = require('./let-in.cjs')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const ROOT = path.resolve(__dirname, '../..')
const target = process.argv[2] && path.resolve(process.argv[2])
const isWin = process.platform === 'win32'
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'snap-bar-'))
const results = []
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const log = (...a) => console.log(`[${new Date().toISOString().slice(11, 19)}]`, ...a)
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); log(ok ? 'PASS' : 'FAIL', name, detail ? `— ${detail}` : ''); return ok }
const until = async (fn, ms, every = 100) => { const t0 = Date.now(); for (;;) { const v = await Promise.resolve().then(fn).catch(() => null); if (v) return v; if (Date.now() - t0 > ms) return null; await sleep(every) } }

async function main() {
  const film = path.join(dir, 'camera.mjpeg')
  spawnSync(require('../../scripts/ffmpeg.cjs'), ['-v', 'error', '-y', '-i', path.join(ROOT, 'test', 'fixtures', 'person.mp4'), '-vf', 'scale=1280:720', '-pix_fmt', 'yuvj420p', '-f', 'mjpeg', '-q:v', '4', film])
  const flags = [`--user-data-dir=${path.join(dir, 'data')}`, '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-video-capture=${film}`, '--enable-unsafe-swiftshader']
  const app = await launchApp(electron, { ...(target ? { executablePath: target, args: flags } : { executablePath: path.join(ROOT, 'node_modules/electron/dist/electron'), args: ['--no-sandbox', ROOT, ...flags] }), timeout: 120000, env: { ...process.env, SCREEN_SNAP_UPDATE_FEED: 'http://127.0.0.1:1/' } })
  const page = (name, ms = 60000) => until(() => app.windows().find((w) => !w.isClosed() && w.url().includes(name)), ms)
  const status = () => panel.evaluate(() => window.api.getStatus())
  /** The bar as Windows has it: there, visible, on a screen. */
  const bar = () => app.evaluate(({ BrowserWindow, screen }) => {
    const all = BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed() && w.webContents.getURL().includes('bar.html'))
    const w = all[0]
    if (!w) return { n: 0, there: false }
    const b = w.getBounds()
    const on = screen.getAllDisplays().some(({ bounds: d }) => b.x < d.x + d.width - 40 && b.x + b.width > d.x + 40 && b.y >= d.y - 4 && b.y + b.height <= d.y + d.height + 4)
    return { n: all.length, there: w.isVisible() && !w.isMinimized() && !w.webContents.isCrashed() && on && w.isAlwaysOnTop(), b }
  })
  const start = async () => {
    await panel.evaluate(() => window.api.toggleRecording())
    return until(async () => (await status()).state === 'recording', 60000)
  }
  /** Is it there all the time, for so long? */
  const stays = async (ms) => { let [seen, missed] = [0, 0]; const t0 = Date.now(); while (Date.now() - t0 < ms) { if ((await bar()).there) seen++; else missed++; await sleep(150) } return { seen, missed } }
  const stop = async () => {
    await panel.evaluate(() => window.api.toggleRecording())
    const ed = await page('editor.html', 60000)
    await until(() => ed.evaluate(() => !!window.__editor?.store?.project), 30000)
    await app.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: false }) })
    await ed.evaluate(() => window.editor.discard()).catch(() => undefined)
    await until(async () => (await status()).state === 'idle' && !app.windows().some((w) => !w.isClosed() && w.url().includes('editor.html')), 20000)
    await sleep(500)
  }
  const panel = await page('index.html')
  try {
    await panel.waitForFunction(() => document.documentElement.dataset.ready === '1', null, { timeout: 60000 })
    await panel.evaluate(() => window.api.setSettings({ countdown: 3, micEnabled: false, systemAudio: false, mode: 'fullscreen', camera: true, cameraBackground: { kind: 'blur', amount: 55, picture: 'studio' } }))

    if (isWin) {
      // the way it is used: with the camera and another background
      await start()
      const s = await stays(5000)
      check('Bar: it is there during a recording with the camera and another background', s.seen > 10 && !s.missed, JSON.stringify(s))
      await stop()
    }

    if (isWin) {
      // the app's own windows: for other programs they are there, and what the app itself records is without them
      await panel.evaluate(() => document.getElementById('how-to').click())
      const guide = await page('howto.html')
      await guide.waitForSelector('#nav button')
      await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('howto.html')); w.setBounds({ x: 40, y: 120, width: 700, height: 460 }); w.setAlwaysOnTop(true) })
      await sleep(1200)
      /** How much of the guide is seen in a picture of the screen, the way another program takes it (0–1). */
      const seen = async () => {
        const { x, y, w, h, bits } = await app.evaluate(async ({ BrowserWindow, screen }) => { const win = BrowserWindow.getAllWindows().find((v) => v.webContents.getURL().includes('howto.html')); const b = screen.dipToScreenRect(win, win.getContentBounds()); const i = await win.webContents.capturePage(); const s = i.getSize(); return { x: b.x, y: b.y, w: s.width, h: s.height, bits: i.toBitmap().toString('base64') } })
        const page_ = Buffer.from(bits, 'base64')
        const grab = spawnSync(require('../../scripts/ffmpeg.cjs'), ['-v', 'error', '-f', 'gdigrab', '-draw_mouse', '0', '-offset_x', String(x), '-offset_y', String(y), '-video_size', `${w}x${h}`, '-i', 'desktop', '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'bgra', '-'], { maxBuffer: 1e9, windowsHide: true }).stdout
        let [same, all] = [0, 0]
        for (let i = 0; i + 3 < Math.min(page_.length, grab.length); i += 4 * 7) { all++; if (Math.abs(page_[i] - grab[i]) < 16 && Math.abs(page_[i + 1] - grab[i + 1]) < 16 && Math.abs(page_[i + 2] - grab[i + 2]) < 16) same++ }
        return all ? same / all : -1
      }
      const [idle] = [await seen()]
      check('Own windows: another program can record them', idle > 0.9, idle.toFixed(2))
      await start()
      await sleep(1500)
      const during = await seen()
      check('Own windows: while the app records they are kept out', during >= 0 && during < 0.6, during.toFixed(2))
      await stop()
      const after = await seen()
      check('Own windows: and afterwards they are there again', after > 0.9, after.toFixed(2))
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('howto.html')).close())
    }

    // ---- too busy to look: no picture of the screen comes back in time ----
    await app.evaluate(() => {
      const cp = process.getBuiltinModule('node:child_process')
      const real = cp.execFile
      global.__back = () => { cp.execFile = real }
      cp.execFile = (cmd, args, ...rest) => (Array.isArray(args) && args.includes('rgb24') && args.includes('rawvideo') && args.includes('-frames:v') ? real(cmd, ['-this-does-not-exist'], ...rest) : real(cmd, args, ...rest))
    })
    await start()
    let s = await stays(3500)
    check('Bar: when the computer is too busy to look whether it is in the picture, it stays', s.seen > 8 && !s.missed, JSON.stringify(s))

    // ---- something takes it away in the middle of the recording ----
    const find = `BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.webContents.getURL().includes('bar.html'))`
    for (const [what, how] of [['hidden by something', 'w.hide()'], ['minimised', 'w.minimize()'], ['on a screen that is gone', 'w.setPosition(-9000, -9000)'], ['closed by something', 'w.destroy()'], ['crashed', 'w.webContents.forcefullyCrashRenderer()']]) {
      await app.evaluate(({ BrowserWindow }, [f, h]) => { const w = new Function('BrowserWindow', `return ${f}`)(BrowserWindow); new Function('w', h)(w) }, [find, how])
      const t0 = Date.now()
      await sleep(200)
      const back = await until(async () => { const b = await bar(); return b.there && b.n === 1 && b }, 6000)
      check(`Bar: ${what}, it is back within a few seconds`, back, back ? `${((Date.now() - t0) / 1000).toFixed(1)} s` : JSON.stringify(await bar()))
      await sleep(1700)
    }
    const w = await page('bar.html', 5000)
    const text = await until(() => w.evaluate(() => (/\d\d:\d\d/.test(document.getElementById('text').textContent) && !document.getElementById('stop').hidden ? document.getElementById('text').textContent : null)), 5000)
    const elapsed = (await status()).elapsed
    check('Bar: the new one tells the time of this recording, and has Stop', text && Math.abs(Number(text.slice(0, 2)) * 60 + Number(text.slice(3, 5)) - elapsed) < 3, `${text}; the recording is ${elapsed.toFixed(1)} s`)
    await w.click('#stop')
    const ed = await page('editor.html', 60000)
    check('Bar: and its Stop stops the recording', !!ed)
    await until(() => ed.evaluate(() => !!window.__editor?.store?.project), 30000)
    await sleep(1500)
    check('Bar: afterwards it is gone, and stays gone', !(await bar()).n)
    await app.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: false }); global.__back() })
    await ed.evaluate(() => window.editor.discard()).catch(() => undefined)
    await until(() => !app.windows().some((x) => !x.isClosed() && x.url().includes('editor.html')), 20000)

    // ---- its page isn't painted yet when it is looked at ----
    await app.evaluate(({ app: a, nativeImage }) => {
      const blank = (img) => { const { width, height } = img.getSize(); const b = Buffer.alloc(width * height * 4); for (let i = 0; i < b.length; i += 4) b.set([33, 27, 24, 255], i); return nativeImage.createFromBitmap(b, { width, height }) }
      const onNew = (_e, w) => { const real = w.webContents.capturePage.bind(w.webContents); w.webContents.capturePage = async (...x) => { const i = await real(...x); return w.webContents.getURL().includes('bar.html') ? blank(i) : i } }
      global.__off = () => a.off('browser-window-created', onNew)
      a.on('browser-window-created', onNew)
    })
    await start()
    s = await stays(3500)
    check('Bar: when its page isn’t painted yet at that moment, it stays', s.seen > 8 && !s.missed, JSON.stringify(s))
    await stop()
    await app.evaluate(() => global.__off())
    const logs = path.join(dir, 'data', 'logs')
    const notes = fs.existsSync(logs) ? fs.readdirSync(logs).map((f) => fs.readFileSync(path.join(logs, f), 'utf8')).join('\n').split('\n').filter((l) => /the bar|bar check/.test(l)) : []
    log(`what the app wrote down: ${[...new Set(notes)].slice(0, 14).join(' | ')}`)
  } finally {
    await app.close().catch(() => undefined)
  }
}

main().catch((e) => check('Bar: the test went through', false, String(e.stack ?? e).slice(0, 900))).finally(() => {
  const bad = results.filter((r) => !r.ok)
  console.log(`${results.length - bad.length}/${results.length} bar checks passed`)
  for (const b of bad) console.log(`  FAILED: ${b.name} — ${b.detail}`)
  process.exit(bad.length ? 1 : 0)
})
