'use strict'
// Makes the pictures for "How to use Screen Snap" with the app itself: it opens the editor with an example video and takes a picture of every step, with the place
// where to click. Run it again when the app looks different: E2E_WHISPER=… E2E_MODEL=… xvfb-run -a -s "-screen 0 3400x2200x24" node tools/howto/pictures.cjs <folder>
const { _electron: electron, chromium } = require('playwright-core')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const http = require('node:http')
const { spawnSync } = require('node:child_process')
const ROOT = path.resolve(__dirname, '../..')
const FFMPEG = require('ffmpeg-static')
const OUT = path.resolve(process.argv[2] || path.join(ROOT, 'tools/howto/out'))
fs.mkdirSync(OUT, { recursive: true })
const ff = (...a) => { const r = spawnSync(FFMPEG, ['-v', 'error', '-y', ...a], { encoding: 'utf8' }); if (r.status) throw new Error(r.stderr) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const SIZE = { width: 1360, height: 920 }

async function film(dir) {
  const b = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {})
  const p = await b.newPage({ viewport: { width: 1600, height: 900 } })
  await p.goto(`file://${path.join(__dirname, 'film.html')}`)
  await p.screenshot({ path: path.join(dir, 'a.png') })
  await p.evaluate(() => { document.body.classList.add('show-map'); document.querySelector('.a').classList.remove('on'); document.querySelector('.b').classList.add('on') })
  await p.screenshot({ path: path.join(dir, 'b.png') })
  await b.close()
  const file = path.join(dir, 'film.mp4')
  ff('-loop', '1', '-t', '7', '-i', path.join(dir, 'a.png'), '-loop', '1', '-t', '9', '-i', path.join(dir, 'b.png'), '-loop', '1', '-t', '12.7', '-i', path.join(dir, 'a.png'), '-i', path.join(ROOT, 'test/fixtures/ums.flac'),
    '-filter_complex', '[0:v][1:v][2:v]concat=n=3:v=1:a=0,fps=30,format=yuv420p[v];[3:a]aresample=48000,loudnorm=I=-18[a]', '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-crf', '14', '-c:a', 'aac', '-b:a', '160k', '-shortest', file)
  return file
}

/** Opens the app on the example video. */
async function open(work, { recording = true, settings = {} } = {}) {
  const userData = path.join(work, 'data')
  fs.mkdirSync(path.join(userData, 'pending'), { recursive: true })
  fs.mkdirSync(path.join(work, 'Videos', 'Screen Snap'), { recursive: true })
  fs.writeFileSync(path.join(userData, 'settings.json'), JSON.stringify({ outputDir: path.join(work, 'Videos', 'Screen Snap'), micEnabled: true, systemAudio: true, autoUpdate: false, keepProjects: true, aiEnabled: false, ...settings }))
  const example = await film(work)
  if (recording) fs.copyFileSync(example, path.join(userData, 'pending', 'House tour.mp4'))
  const model = http.createServer((_q, res) => { res.writeHead(200, { 'Content-Length': fs.statSync(process.env.E2E_MODEL).size }); fs.createReadStream(process.env.E2E_MODEL).pipe(res) })
  await new Promise((r) => model.listen(0, '127.0.0.1', r))
  model.unref()
  const app = await electron.launch({ executablePath: path.join(ROOT, 'node_modules/electron/dist/electron'), args: ['--no-sandbox', ROOT, '--force-device-scale-factor=2', '--force-color-profile=srgb', `--user-data-dir=${userData}`], env: { ...process.env, SCREEN_SNAP_WHISPER: process.env.E2E_WHISPER, SCREEN_SNAP_MODEL_URL: `http://127.0.0.1:${model.address().port}/m.bin` } })
  const page = async (name) => { for (let i = 0; i < 200; i++) { const w = app.windows().find((x) => x.url().includes(name)); if (w) return w; await sleep(100) } throw new Error(`no ${name}`) }
  const panel = await page('index.html')
  await panel.waitForFunction(() => document.documentElement.dataset.ready === '1', null, { timeout: 60000 })
  return { app, panel, page, userData }
}

module.exports = { open, ff, sleep, OUT, SIZE, ROOT }
if (require.main === module) require(process.argv[3] === 'panel' ? './scenes-panel.cjs' : './scenes.cjs')
