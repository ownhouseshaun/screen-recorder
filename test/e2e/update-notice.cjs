'use strict'
// Somebody has the app open, and a new version comes out. Nobody clicks "Check now": the app has to notice, and has to say so where it is seen. But never in somebody's recording.
//   node test/e2e/update-notice.cjs [<Screen Snap.exe>]
const { _electron: electron } = require('playwright-core')
const { launch: launchApp } = require('./let-in.cjs')
const crypto = require('node:crypto')
const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const ROOT = path.resolve(__dirname, '../..')
const target = process.argv[2] && path.resolve(process.argv[2])
const RESULTS = path.join(ROOT, 'test-results', 'update-notice')
fs.mkdirSync(RESULTS, { recursive: true })
const results = []
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); console.log(`[${new Date().toISOString().slice(11, 19)}]`, ok ? 'PASS' : 'FAIL', name, detail ? `— ${detail}` : '') }
const until = async (fn, ms, every = 100) => { const t = Date.now(); for (;;) { const v = await Promise.resolve().then(fn).catch(() => null); if (v) return v; if (Date.now() - t > ms) return null; await sleep(every) } }

;(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'snap-notice-'))
  // (never installed here: it only has to arrive whole)
  const file = crypto.randomBytes(4096), sha512 = crypto.createHash('sha512').update(file).digest('base64')
  let version = ''
  const asked = []
  const feed = http.createServer((req, res) => {
    const what = req.url.split('?')[0]
    asked.push(req.headers)
    if (/\/latest[\w-]*\.yml$/.test(what)) {
      const name = `Screen-Snap-Setup-${version}.${process.platform === 'win32' ? 'exe' : 'AppImage'}`
      res.end(`version: ${version}\nfiles:\n  - url: ${name}\n    sha512: ${sha512}\n    size: ${file.length}\npath: ${name}\nsha512: ${sha512}\nreleaseDate: '2026-01-01T00:00:00.000Z'\n`)
    } else if (/\.(exe|AppImage)$/.test(what)) res.end(file)
    else res.writeHead(404).end()
  })
  await new Promise((r) => feed.listen(0, '127.0.0.1', r))
  // (every installed app has this file; from source, and in a folder that was never made into an installer, it is only there for this)
  const place = target ? path.join(path.dirname(target), 'resources', 'app-update.yml') : path.join(ROOT, 'dev-app-update.yml')
  const own = !fs.existsSync(place) && place
  if (own) fs.writeFileSync(own, 'provider: generic\nurl: http://127.0.0.1\nupdaterCacheDirName: snap-notice-test\n')
  const args = [`--user-data-dir=${path.join(dir, 'data')}`, '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']
  const env = { ...process.env, SCREEN_SNAP_UPDATE_FEED: `http://127.0.0.1:${feed.address().port}`, SCREEN_SNAP_UPDATE_EVERY_MS: '2000', ...(process.platform === 'linux' ? { APPIMAGE: path.join(dir, 'Screen Snap.AppImage') } : {}) }
  version = target ? '0.0.1' : require(path.join(ROOT, 'package.json')).version
  const app = await launchApp(electron, { ...(target ? { executablePath: target, args } : { executablePath: path.join(ROOT, 'node_modules/electron/dist/electron'), args: ['--no-sandbox', ROOT, ...args] }), env, timeout: 120000 })
  try {
    version = await app.evaluate(({ app: a }) => a.getVersion())
    await app.evaluate(({ Notification }) => {
      global.__said = []
      const show = Notification.prototype.show
      Notification.prototype.show = function () { global.__said.push({ title: this.title, body: this.body }); global.__last = this; return process.platform === 'win32' ? show.call(this) : undefined }
      // (a computer without a desktop has nothing to show it with)
      if (process.platform !== 'win32') Notification.isSupported = () => true
    })
    const said = () => app.evaluate(() => global.__said.filter((n) => /new version/i.test(n.title)))
    const main = await until(() => app.windows().find((w) => w.url().includes('index.html')), 60000)
    await main.waitForFunction(() => document.documentElement.dataset.ready === '1', null, { timeout: 60000 })
    await main.evaluate((o) => window.api.setSettings({ countdown: 0, micEnabled: false, systemAudio: false, mode: 'fullscreen', outputDir: o }), dir)
    const state = () => main.evaluate(() => window.api.getUpdateStatus())
    check('Notice: with the newest version there is nothing to see', !!(await until(async () => (await state()).state === 'none', 20000)) && (await main.isHidden('#update-now')) && !(await said()).length, JSON.stringify(await state()))

    // a new version comes out while a recording runs
    await main.click('#record')
    await until(async () => (await main.evaluate(() => window.api.getStatus())).state === 'recording', 60000)
    version = '99.0.0'
    const t = Date.now()
    const ready = await until(async () => (await state()).state === 'ready', 20000)
    check('Notice: a new version is noticed and fetched by itself, without a click', ready, `${((Date.now() - t) / 1000).toFixed(1)} s, glancing every 2 s here; ${JSON.stringify(await state())}`)
    await sleep(1500)
    check('Notice: nothing is said while a recording runs: it would be in the video', !(await said()).length, JSON.stringify(await said()))
    await main.evaluate(() => window.api.toggleRecording())
    const told = await until(async () => (await said()).length, 60000)
    check('Notice: as soon as that is over it is said, in plain words', told && /Update now/.test((await said())[0].body), JSON.stringify(await said()))
    check('Notice: a green “Update now” is at the top of the window, and the green dot on Settings', !!(await until(() => main.evaluate(() => !document.getElementById('update-now').hidden && document.getElementById('settings-toggle').classList.contains('has-update')), 5000)))
    // it stays there, and isn't said again and again
    await main.evaluate(() => { window.__flicker = 0; new MutationObserver(() => window.__flicker++).observe(document.getElementById('update-now'), { attributes: true, attributeFilter: ['hidden'] }) })
    await sleep(6500)
    check('Notice: it is said once, and the button stays', (await said()).length === 1 && (await main.evaluate(() => window.__flicker === 0 && !document.getElementById('update-now').hidden)), `${(await said()).length} notices`)
    // a click on the notice opens the app, wherever it was
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('index.html')).minimize())
    await sleep(500)
    await app.evaluate(() => global.__last.emit('click'))
    check('Notice: a click on it opens Screen Snap', !!(await until(() => app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('index.html')); return w.isVisible() && !w.isMinimized() }), 5000)))
    await main.screenshot({ path: path.join(RESULTS, 'window.png') })
    const box = await main.evaluate(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(); const h = r('header.top'); return { fits: ['#update-now', '#how-to', '#chip', '.brand h1'].every((s) => { const b = r(s); return b.left >= h.left - 1 && b.right <= h.right + 1 && b.height < 34 }), wide: document.documentElement.scrollWidth <= innerWidth } })
    const marks = [...new Set(asked.flatMap((h) => Object.entries(h).filter(([k, v]) => k === 'cookie' || /[0-9a-f]{8}-[0-9a-f]{4}-/.test(v)).map(([k, v]) => `${k}: ${v}`)))]
    check('Notice: whoever looks for a new version can’t be told from anybody else', asked.length > 2 && marks.every((m) => /: 00000000-0000-0000-0000-000000000000$/.test(m)) && !fs.existsSync(path.join(dir, 'data', '.updaterId')), marks.join(' | ') || 'no number at all')
    check('Notice: there is room for it at the top', box.fits && box.wide, JSON.stringify(box))
  } finally {
    await app.evaluate(({ app: a }) => a.exit(0)).catch(() => undefined)
    await app.close().catch(() => undefined)
    if (own) fs.rmSync(own, { force: true })
    feed.close()
    feed.closeAllConnections()
    await sleep(500)
    try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* (still in use) */ }
  }
})().catch((e) => check('Notice: the test went through', false, String(e.stack ?? e).slice(0, 700))).finally(() => {
  const bad = results.filter((r) => !r.ok)
  console.log(`${results.length - bad.length}/${results.length} notice checks passed`)
  for (const b of bad) console.log(`  FAILED: ${b.name} — ${b.detail}`)
  process.exit(bad.length ? 1 : 0)
})
