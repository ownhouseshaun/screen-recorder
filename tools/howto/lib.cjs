'use strict'
// What the lanes share: the example video, the app opened on it, a desktop to put windows on, and the camera that keeps each picture with the place to click.
const { _electron: electron, chromium } = require('playwright-core')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const http = require('node:http')
const { spawnSync } = require('node:child_process')
const ROOT = path.resolve(__dirname, '../..')
const FFMPEG = require('../../scripts/ffmpeg.cjs')
const OUT = path.resolve(process.argv[2] || path.join(ROOT, 'tools/howto/out'))
fs.mkdirSync(OUT, { recursive: true })
const W = 1360, H = 920, BAR = 44
const ff = (...a) => { const r = spawnSync(FFMPEG, ['-v', 'error', '-y', ...a], { encoding: 'utf8' }); if (r.status) throw new Error(r.stderr) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const url = (buf) => `data:image/png;base64,${buf.toString('base64')}`

let browser
const chrome = async () => (browser ??= await chromium.launch({ args: ['--allow-file-access-from-files'], ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}) }))

/** The two pictures of the example page: the photo of the house, and the map. `tall`: with what is below it, for a desktop. */
async function filmPictures(dir, tall = false) {
  const p = await (await chrome()).newPage({ viewport: { width: 1600, height: tall ? 1032 : 900 }, deviceScaleFactor: tall ? 1.7 : 1 })
  await p.goto(`file://${path.join(__dirname, 'film.html')}`)
  await p.screenshot({ path: path.join(dir, 'a.png') })
  const at = await p.locator('.b').boundingBox()
  await p.evaluate(() => { document.body.classList.add('show-map'); document.querySelector('.a').classList.remove('on'); document.querySelector('.b').classList.add('on') })
  await p.screenshot({ path: path.join(dir, 'b.png') })
  await p.close()
  return { a: path.join(dir, 'a.png'), b: path.join(dir, 'b.png'), map: at }
}

/** The example recording: 7 s of the photo, 9 s of the map, and the photo again, with `sound` (a file) as its voice. */
async function film(dir, sound = path.join(ROOT, 'test/fixtures/ums.flac')) {
  const { a, b } = await filmPictures(dir)
  const file = path.join(dir, 'film.mp4')
  ff('-loop', '1', '-t', '7', '-i', a, '-loop', '1', '-t', '9', '-i', b, '-loop', '1', '-t', '12.7', '-i', a, '-i', sound,
    '-filter_complex', '[0:v][1:v][2:v]concat=n=3:v=1:a=0,fps=30,format=yuv420p[v];[3:a]aresample=48000,loudnorm=I=-18[a]', '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-crf', '14', '-c:a', 'aac', '-b:a', '160k', '-shortest', file)
  return file
}

/** Somebody made up, for the camera: the picture of a face. */
async function face(dir) {
  const p = await (await chrome()).newPage({ viewport: { width: 640, height: 360 } })
  await p.setContent(`<body style="margin:0"><svg width="640" height="360" viewBox="0 0 640 360"><rect width="640" height="360" fill="#dfe7ea"/><rect x="60" y="40" width="130" height="150" rx="6" fill="#b9d6e6"/><rect x="455" y="190" width="130" height="14" fill="#a98a66"/><rect x="470" y="130" width="18" height="60" fill="#b5523f"/><rect x="492" y="120" width="16" height="70" fill="#1d6f5c"/><rect x="512" y="138" width="20" height="52" fill="#ffd45e"/>
    <path d="M170 360c8-84 70-112 150-112s142 28 150 112z" fill="#1d6f5c"/><rect x="288" y="205" width="64" height="66" rx="26" fill="#d9a07a"/><ellipse cx="320" cy="150" rx="74" ry="88" fill="#e8b58f"/><path d="M240 150c-10-92 40-116 84-114 60 2 86 44 76 116-10-44-34-66-62-70-40 22-76 16-98 68z" fill="#4a2f22"/><circle cx="294" cy="152" r="7" fill="#2a2320"/><circle cx="348" cy="152" r="7" fill="#2a2320"/><path d="M292 190q29 26 58 0" stroke="#8d4638" stroke-width="6" fill="none" stroke-linecap="round"/></svg>`)
  const png = path.join(dir, 'face.png')
  await p.screenshot({ path: png })
  await p.close()
  return png
}

/** Opens the app. `recording`: the example video waits for review (with `clicks` next to it, and a face when `camera`). */
async function open({ recording = true, sound, clicks, camera = false, settings = {}, env = {}, flags = [] } = {}) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'snap-howto-'))
  const userData = path.join(work, 'data')
  const videos = path.join(work, 'Videos', 'Screen Snap')
  fs.mkdirSync(path.join(userData, 'pending'), { recursive: true })
  fs.mkdirSync(videos, { recursive: true })
  fs.writeFileSync(path.join(userData, 'settings.json'), JSON.stringify({ outputDir: videos, micEnabled: false, systemAudio: false, autoUpdate: false, keepProjects: true, aiEnabled: false, countdown: 0, ...settings }))
  const example = recording ? await film(work, sound) : null
  const pending = path.join(userData, 'pending', 'House tour.mp4')
  if (example) fs.copyFileSync(example, pending)
  if (clicks) fs.writeFileSync(pending.replace('.mp4', '.clicks.json'), JSON.stringify(clicks))
  if (camera) {
    ff('-loop', '1', '-t', '28', '-i', await face(work), '-r', '30', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-crf', '16', pending.replace('.mp4', '.camera.mp4'))
    fs.writeFileSync(pending.replace('.mp4', '.camera.json'), JSON.stringify({ offset: 0, width: 640, height: 360, duration: 28, hasAudio: false, method: 'clock' }))
  }
  const model = process.env.E2E_MODEL ? http.createServer((_q, res) => { res.writeHead(200, { 'Content-Length': fs.statSync(process.env.E2E_MODEL).size }); fs.createReadStream(process.env.E2E_MODEL).pipe(res) }) : null
  if (model) { await new Promise((r) => model.listen(0, '127.0.0.1', r)); model.unref() }
  const app = await electron.launch({
    executablePath: path.join(ROOT, 'node_modules/electron/dist/electron'),
    args: ['--no-sandbox', ROOT, '--force-device-scale-factor=2', '--force-color-profile=srgb', `--user-data-dir=${userData}`, ...flags],
    env: { ...process.env, SCREEN_SNAP_AI_TESTLOCK: '1', ...(process.env.E2E_WHISPER ? { SCREEN_SNAP_WHISPER: process.env.E2E_WHISPER } : {}), ...(model ? { SCREEN_SNAP_MODEL_URL: `http://127.0.0.1:${model.address().port}/m.bin` } : {}), ...env }
  })
  const page = async (name) => { for (let i = 0; i < 200; i++) { const w = app.windows().find((x) => !x.isClosed() && x.url().includes(name)); if (w) return w; await sleep(100) } throw new Error(`no ${name}`) }
  const panel = await page('index.html')
  await panel.waitForFunction(() => document.documentElement.dataset.ready === '1', null, { timeout: 60000 })
  const editor = async () => {
    await panel.click('#review')
    const ed = await page('editor.html')
    await app.evaluate(({ BrowserWindow }, s) => { const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('editor.html')); w.setContentSize(s.w, s.h); w.center() }, { w: W, h: H })
    await ed.waitForFunction(() => !!window.__editor?.store?.project && !!document.querySelector('.blk.clip'), null, { timeout: 60000 })
    await sleep(3500)
    return ed
  }
  const close = async () => {
    app.process().kill()
    await sleep(700)
    fs.rmSync(work, { recursive: true, force: true, maxRetries: 6, retryDelay: 300 })
  }
  return { app, panel, page, editor, close, work, userData, videos }
}

const box = async (win, where) => {
  if (Array.isArray(where)) return where
  const b = await win.locator(where).first().boundingBox()
  if (!b) throw new Error(`not there: ${where}`)
  return [b.x, b.y, b.width, b.height]
}
const pc = (r, w, h) => [r[0] / w, r[1] / h, r[2] / w, r[3] / h].map((v) => Math.round(v * 1e4) / 100)

/** One task. `at`: where to click; `to`: where to drag it; `see`: what has to be in sight. Selectors, or [x, y, w, h] in the window. */
function lesson(name) {
  const scenes = []
  const keep = (png, size, { at, to, see }) => {
    const n = scenes.length + 1
    const file = path.join(OUT, `${name}-${n}`)
    fs.writeFileSync(`${file}.png`, png)
    ff('-i', `${file}.png`, '-c:v', 'libwebp', '-quality', '74', '-compression_level', '6', `${file}.webp`)
    scenes.push({ file: `${name}-${n}`, ...(at ? { at: pc(at, ...size) } : {}), ...(to ? { to: pc(to, ...size) } : {}), see: see.map((r) => pc(r, ...size)) })
    fs.writeFileSync(path.join(OUT, `${name}.json`), JSON.stringify(scenes))
    console.log(`${name}-${n}`)
  }
  return {
    /** The editor (or the screenshot window) as it is now. */
    async shot(win, { at, to, see = [], wait = 450, still = false } = {}) {
      if (!still) {
        await win.evaluate(() => { document.activeElement?.blur?.(); for (const id of ['stage-msg', 'toast']) { const e = document.getElementById(id); if (e) e.hidden = true } })
        await win.mouse.move(700, 3)
      }
      await win.evaluate(() => { const d = document.getElementById('dest'); if (d) d.textContent = 'Saves to Videos\\Screen Snap' })
      await sleep(wait)
      const size = await win.evaluate(() => [innerWidth, innerHeight])
      const put = async (x) => (x ? await box(win, x) : null)
      const [a, t] = [await put(at), await put(to)]
      const s = []
      for (const x of see) s.push(await box(win, x))
      keep(await win.screenshot({ scale: 'device' }), size, { at: a, to: t, see: s })
    },
    /** A picture that was made elsewhere (the desktop). */
    put: (png, o) => keep(png, [W, H], { see: [], ...o })
  }
}

/** A desktop with the example page on it and windows in front: layers of { png, x, y, w, h, title }. */
async function desktop() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'snap-desk-'))
  const films = await filmPictures(dir, true)
  const p = await (await chrome()).newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 2 })
  const css = `body{margin:0;width:${W}px;height:${H}px;overflow:hidden;background:#f4f1ea;font:12.5px 'Segoe UI',Inter,sans-serif}.d{position:absolute;left:0;top:0;width:100%}.t{position:absolute;left:0;right:0;bottom:0;height:${BAR}px;background:#e9edf3;border-top:1px solid #cfd6e0;display:flex;align-items:center;justify-content:center;gap:12px}.t i{width:24px;height:24px;border-radius:6px;background:#8fb7ea}.t i:nth-child(2){background:#f2b84b}.t i:nth-child(3){background:#7fc28b}.t i:nth-child(4){background:#ef4444}.w{position:absolute;box-shadow:0 26px 70px rgba(0,0,0,.45);border-radius:9px;overflow:hidden;background:#101216;color:#e8eaee}.b{height:31px;display:flex;align-items:center;padding:0 12px;background:#1b1e24}.b span{margin-left:auto;letter-spacing:15px;color:#b9c0cc}img{display:block}`
  return {
    /** Where the "Map" button of the example page is on this desktop. */
    map: [films.map.x, films.map.y, films.map.width, films.map.height].map((v) => v * (W / 1600)),
    async draw(which, layers = []) {
      const html = layers.map((l) => l.title
        ? `<div class="w" style="left:${l.x}px;top:${l.y}px;width:${l.w}px"><div class="b">${l.title}<span>–✕</span></div><img src="${url(l.png)}" style="width:${l.w}px"></div>`
        : `<img src="${url(l.png)}" style="position:absolute;left:${l.x}px;top:${l.y}px;width:${l.w}px;height:${l.h}px;${l.full ? '' : 'box-shadow:0 10px 34px rgba(0,0,0,.45);border-radius:8px'}">`)
      const over = layers.some((l) => l.full)
      await p.setContent(`<style>${css}</style><img class="d" src="${url(fs.readFileSync(films[which]))}">${over ? '' : html.join('')}<div class="t"><i></i><i></i><i></i><i></i></div>${over ? html.join('') : ''}`)
      await sleep(250)
      return p.screenshot()
    }
  }
}

/** The start window as it is now, and where to put it on the desktop. */
async function snapPanel(panel) {
  await panel.evaluate(() => document.activeElement?.blur?.())
  await panel.mouse.move(2, 2)
  await sleep(400)
  const [w, h] = await panel.evaluate(() => [innerWidth, innerHeight])
  const x = (W - w) / 2, y = Math.max(16, Math.round((H - BAR - h - 31) / 2))
  return { layer: { png: await panel.screenshot({ scale: 'device' }), x, y, w, h, title: 'Screen Snap' }, on: (r) => [x + r[0], y + 31 + r[1], r[2], r[3]], all: [x, y, w, h + 31] }
}

/** A window that is always on top does not let itself be photographed the ordinary way. */
async function snapSmall(app, name) {
  const png = await app.evaluate(async ({ BrowserWindow }, n) => { const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes(n)); w.showInactive(); await new Promise((r) => setTimeout(r, 900)); return (await w.webContents.capturePage()).toPNG().toString('base64') }, name)
  return Buffer.from(png, 'base64')
}

const run = (fn) => fn().then(() => browser?.close()).then(() => { console.log('done'); process.exit(0) }, (e) => { console.error(e); process.exit(1) })

module.exports = { ROOT, OUT, W, H, BAR, ff, sleep, open, box, lesson, desktop, snapPanel, snapSmall, chrome, face, film, run }
