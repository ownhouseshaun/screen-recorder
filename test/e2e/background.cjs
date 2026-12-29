'use strict'
// The camera with another background, from choosing it to the finished video, with a person who doesn't exist as the camera. Above all: whoever hides their room must be
// able to rely on it. If it can't be done nothing is saved, and no still picture shows the room.
//   node test/e2e/background.cjs [<Screen Snap.exe>]
const { _electron: electron } = require('playwright-core')
const { launch: launchApp } = require('./let-in.cjs')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const ROOT = path.resolve(__dirname, '../..')
const target = process.argv[2] && path.resolve(process.argv[2])
const FFMPEG = require('../../scripts/ffmpeg.cjs')
const isWin = process.platform === 'win32'
const RESULTS = path.join(ROOT, 'test-results', 'background')
fs.rmSync(RESULTS, { recursive: true, force: true })
fs.mkdirSync(RESULTS, { recursive: true })
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'snap-back-'))
const results = []
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const log = (...a) => console.log(`[${new Date().toISOString().slice(11, 19)}]`, ...a)
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); log(ok ? 'PASS' : 'FAIL', name, detail ? `— ${detail}` : ''); return ok }
const until = async (fn, ms, every = 150) => { const t0 = Date.now(); for (;;) { const v = await Promise.resolve().then(fn).catch(() => null); if (v) return v; if (Date.now() - t0 > ms) return null; await sleep(every) } }
const ff = (args) => spawnSync(FFMPEG, args, { maxBuffer: 1e9, windowsHide: true })
const frames = (f) => Number([...ff(['-hide_banner', '-i', f, '-map', '0:v:0', '-c', 'copy', '-f', 'null', '-']).stderr.toString().matchAll(/frame=\s*(\d+)/g)].pop()?.[1] ?? 0)
/** A picture out of a video (or a picture), 320 × 180: how different two of them are in a part (0–255), and the colour of a part. */
const W = 320, H = 180
const shot = (f, at, vf = '') => ff(['-v', 'error', ...(at === null ? [] : ['-ss', String(at)]), '-i', f, '-frames:v', '1', '-vf', `${vf}scale=${W}:${H}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']).stdout
const part = (px, [x0, y0, x1, y1], fn) => { let s = 0, n = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) for (let c = 0; c < 3; c++, n++) s += fn((y * W + x) * 3 + c, c, px); return s / n }
const apart = (a, b, box) => part(a, box, (i) => Math.abs(a[i] - b[i]))
const colour = (a, box) => [0, 1, 2].map((k) => Math.round(part(a, box, (i, c) => (c === k ? a[i] * 3 : 0))))
/** Where the person's face is in the test video, and two places in the room that they never get to. */
const FACE = [185, 45, 225, 85], ROOM = [[4, 8, 70, 60], [270, 8, 316, 60]]
/** Where the bookshelf is: there is much to see there, so much to blur. */
const SHELF = [[75, 8, 160, 105], [270, 8, 316, 60]]
/** How much fine detail there is in a part. (Of the grey, and two points apart: a single point of a colour is rounded up or down on its way through a video.) */
const sharp = (px, [x0, y0, x1, y1]) => { const g = (x, y) => { const i = (y * W + x) * 3; return (px[i] + px[i + 1] + px[i + 2]) / 3 }; let s = 0, n = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++, n++) s += Math.abs(2 * g(x, y) - g(x - 2, y) - g(x + 2, y)); return s / n }
const softer = (a, b, by) => SHELF.every((r) => sharp(a, r) < sharp(b, r) * by)
const both = (a, b) => SHELF.map((r) => `${sharp(b, r).toFixed(1)}→${sharp(a, r).toFixed(1)}`).join(', ')

async function main() {
  const mjpeg = path.join(dir, 'camera.mjpeg')
  ff(['-v', 'error', '-y', '-i', path.join(ROOT, 'test', 'fixtures', 'person.mp4'), '-vf', 'scale=1280:720', '-pix_fmt', 'yuvj420p', '-f', 'mjpeg', '-q:v', '3', mjpeg])
  const own = path.join(dir, 'my wall.png')
  ff(['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=0xe07818:s=2600x1500', '-frames:v', '1', own])
  const net = path.join(dir, 'net.json')
  const flags = [`--user-data-dir=${path.join(dir, 'data')}`, `--log-net-log=${net}`, '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-video-capture=${mjpeg}`, '--enable-unsafe-swiftshader']
  const app = await launchApp(electron, { ...(target ? { executablePath: target, args: flags } : { executablePath: path.join(ROOT, 'node_modules/electron/dist/electron'), args: ['--no-sandbox', ROOT, ...flags] }), timeout: 120000, env: { ...process.env, SCREEN_SNAP_UPDATE_FEED: 'http://127.0.0.1:1/' } })
  const page = (name, ms = 60000) => until(() => app.windows().find((w) => !w.isClosed() && w.url().includes(name)), ms, 100)
  const shown = async (w, name) => w.screenshot({ path: path.join(RESULTS, `${name}.png`) }).catch(() => undefined)
  const out = path.join(dir, 'videos')
  const pend = path.join(dir, 'data', 'pending')
  /** What a canvas or a video shows, 320 × 180, as numbers (`mirror`: the way round it was recorded). */
  const seen = (w, sel, mirror) => w.evaluate(([s, m, wd, ht]) => { const c = document.createElement('canvas'); c.width = wd; c.height = ht; const x = c.getContext('2d'); if (m) { x.translate(wd, 0); x.scale(-1, 1) } x.drawImage(document.querySelector(s), 0, 0, wd, ht); const d = x.getImageData(0, 0, wd, ht).data; const o = []; for (let i = 0; i < d.length; i += 4) o.push(d[i], d[i + 1], d[i + 2]); return o }, [sel, !!mirror, W, H])
  try {
    const panel = await page('index.html')
    await panel.waitForFunction(() => document.documentElement.dataset.ready === '1', null, { timeout: 60000 })
    await panel.evaluate((o) => window.api.setSettings({ countdown: 0, micEnabled: false, systemAudio: false, mode: 'fullscreen', outputDir: o, keepProjects: true }), out)

    // ---- it isn't offered (docs/CAMERA-BACKGROUND.md) ----
    // Whoever had chosen one before: nothing of it is left in the way, and the camera is simply the camera.
    await panel.evaluate(() => window.api.setSettings({ cameraBackground: { kind: 'blur', amount: 60, picture: 'studio' } }))
    await panel.reload()
    await panel.waitForFunction(() => document.documentElement.dataset.ready === '1', null, { timeout: 60000 })
    await panel.click('#pill-camera')
    await until(() => panel.evaluate(() => (document.getElementById('cam-preview').videoWidth || 0) > 0), 20000)
    await sleep(1500)
    check('Background: it is not offered: no choice, and the camera as it is', !(await panel.isVisible('#cam-bg')) && !(await panel.isVisible('#cam-bg-label')) && (await panel.locator('#camera-row canvas').count()) === 0 && atWork() === 0, `${atWork()} programs`)
    await shown(panel, 'panel-without')
    await panel.click('#record')
    await until(async () => (await panel.evaluate(() => window.api.getStatus())).state === 'recording', 60000)
    const self0 = await page('selfview.html', 20000)
    await sleep(3000)
    const plain = !!self0 && (await self0.locator('canvas').count()) === 0
    await panel.evaluate(() => window.api.toggleRecording())
    const ed0 = await page('editor.html', 90000)
    await ed0.waitForFunction(() => window.__editor?.store?.project && window.__editor.store.duration > 1, null, { timeout: 60000 })
    await ed0.evaluate(() => { const s = window.__editor.store; s.seek(1); s.select({ kind: 'clip', id: s.project.clips.find((c) => c.media === 'camera').id }) })
    await sleep(1500)
    await shown(ed0, 'editor-without')
    check('Background: nor in the little window, nor in the editor, and nothing is worked out', plain && (await ed0.locator('#background-props').count()) === 0 && (await ed0.locator('#pips canvas.cutout').count()) === 0 && !(await ed0.evaluate(() => window.__editor.store.project.cameraBackground)) && atWork() === 0, `${atWork()} programs`)
    await app.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: false }) })
    await ed0.click('#discard', { noWaitAfter: true }).catch(() => undefined)
    await until(() => !app.windows().some((w) => !w.isClosed() && w.url().includes('editor.html')), 30000)
    await panel.click('#pill-camera')
    // from here on it is, for this computer (offerBackground)
    await panel.evaluate(() => window.api.setSettings({ offerBackground: true, cameraBackground: { kind: 'none', amount: 55, picture: 'studio' } }))
    await panel.reload()
    await panel.waitForFunction(() => document.documentElement.dataset.ready === '1', null, { timeout: 60000 })

    // ---- before recording ----
    await panel.click('#pill-camera')
    await until(() => panel.evaluate(() => (document.getElementById('cam-preview').videoWidth || 0) > 0), 20000)
    check('Background: the choice is there with the camera, and to begin with it is as it is', (await panel.getAttribute('#cam-bg [data-kind=none]', 'aria-pressed')) === 'true' && !(await panel.isVisible('#cam-bg input[type=range]')))
    await panel.click('#cam-bg [data-kind=blur]')
    const t0 = Date.now()
    check('Background: with Blur it is seen at once', !!(await panel.waitForSelector('#camera-row canvas[data-ready="1"]', { timeout: 30000 }).catch(() => null)), `${((Date.now() - t0) / 1000).toFixed(1)} s`)
    await sleep(1200)
    await shown(panel, 'panel-blur')
    const [raw, blurred] = [await seen(panel, '#cam-preview'), await seen(panel, '#camera-row canvas', true)]
    check('Background: the room is blurred and the person isn’t', softer(blurred, raw, 0.45) && sharp(blurred, FACE) > sharp(raw, FACE) * 0.7, `room ${both(blurred, raw)}; face ${sharp(raw, FACE).toFixed(1)}→${sharp(blurred, FACE).toFixed(1)}`)
    await panel.click('#cam-bg [data-kind=picture]')
    check('Background: with Picture there are six to choose from, and room for one of their own', (await panel.locator('#cam-bg [data-picture]').count()) === 6 && (await panel.locator('#cam-bg input[type=file]').count()) === 1)
    await panel.setInputFiles('#cam-bg input[type=file]', own)
    const mine = await until(async () => { const b = (await panel.evaluate(() => window.api.getSettings())).cameraBackground; return b.kind === 'picture' && /^own-/.test(b.picture) ? b : null }, 15000)
    await sleep(1500)
    await shown(panel, 'panel-own')
    const orange = (c) => c[0] > 190 && c[1] > 85 && c[1] < 155 && c[2] < 75
    const live = await seen(panel, '#camera-row canvas', true)
    check('Background: a picture of their own is used at once, and remembered', !!mine && ROOM.every((r) => orange(colour(live, r))) && !orange(colour(live, FACE)), `${JSON.stringify(mine)} ${ROOM.map((r) => colour(live, r)).join(' / ')} face ${colour(live, FACE)}`)
    const kept = fs.readdirSync(path.join(dir, 'data', 'backgrounds'))
    check('Background: it is kept on this computer, no bigger than a screen', kept.length === 1 && /1920x110\d/.test(ff(['-hide_banner', '-i', path.join(dir, 'data', 'backgrounds', kept[0])]).stderr.toString()), kept.join())

    // (it is a program of its own, and one that runs quietly: no window, and nothing left over)
    check('Background: one program finds the person for the one picture that is seen', atWork() === 1, `${atWork()}`)
    if (!isWin) spawnSync('pkill', ['-KILL', '-x', 'person'])
    else spawnSync('taskkill', ['/F', '/IM', 'person.exe'], { windowsHide: true })
    await sleep(2500)
    const after = await seen(panel, '#camera-row canvas', true)
    check('Background: when that program is stopped by something else it is started again, and the room stays hidden', atWork() === 1 && ROOM.every((r) => orange(colour(after, r))) && !(await panel.isVisible('#cam-bg .cbg-note')), `${atWork()}; ${ROOM.map((r) => colour(after, r)).join(' / ')}`)

    // ---- while recording ----
    await panel.click('#record')
    await until(async () => (await panel.evaluate(() => window.api.getStatus())).state === 'recording', 60000)
    const self = await page('selfview.html', 20000)
    check('Background: the little window while recording shows it too', !!self && !!(await self.waitForSelector('canvas[data-ready="1"]', { timeout: 30000 }).catch(() => null)))
    await sleep(3500)
    await panel.evaluate(() => window.api.toggleRecording())
    const ed = await page('editor.html', 90000)
    await ed.waitForFunction(() => window.__editor?.store?.project && window.__editor.store.duration > 1, null, { timeout: 60000 })
    const camera = path.join(pend, fs.readdirSync(pend).find((f) => /\.camera\.mp4$/.test(f)))
    const room = shot(camera, 1)
    check('Background: the camera itself is recorded as it is', ROOM.every((r) => !orange(colour(room, r))) && sharp(room, SHELF[0]) > 4, ROOM.map((r) => colour(room, r)).join(' / '))

    // ---- in the editor ----
    await ed.evaluate(() => { const s = window.__editor.store; s.seek(1.5); s.select({ kind: 'clip', id: s.project.clips.find((c) => c.media === 'camera').id }) })
    await ed.waitForSelector('#pips canvas.cutout[data-ready="1"]', { state: 'attached', timeout: 30000 }).catch(() => undefined)
    await sleep(800)
    await shown(ed, 'editor')
    const inEd = await seen(ed, '#pips canvas.cutout').catch(() => null)
    check('Background: the editor shows what was chosen, and the choice is with the camera', inEd && ROOM.every((r) => orange(colour(inEd, r))) && (await ed.getAttribute('#background-props [data-kind=picture]', 'aria-pressed')) === 'true', inEd && ROOM.map((r) => colour(inEd, r)).join(' / '))
    const mask = camera.replace(/\.camera\.mp4$/, '.camera.person.mkv')
    const quiet = await until(() => fs.existsSync(mask), 120000)
    check('Background: it is worked out quietly in the meantime, for every single picture', quiet && frames(mask) === frames(camera) && frames(camera) > 60, `${frames(mask)} of ${frames(camera)}`)

    // a still picture of the camera, and what an AI helper would be sent
    await app.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: false }) })
    const still = await ed.evaluate(() => window.editor.grabFrame({ media: 'camera', time: 1, crop: null }))
    const png = still?.id && fs.readdirSync(camera.replace(/\.camera\.mp4$/, '.media')).find((f) => f === `freeze-${still.id}.png`)
    const px = png && shot(path.join(camera.replace(/\.camera\.mp4$/, '.media'), png), null)
    check('Background: a still picture of the camera has it too', px && ROOM.every((r) => orange(colour(px, r))) && apart(px, room, FACE) < 25, px ? `${ROOM.map((r) => colour(px, r)).join(' / ')}; face differs ${apart(px, room, FACE).toFixed(1)}` : JSON.stringify(still))
    // (several at the same moment, as the helper does)
    const looks = await ed.evaluate(() => Promise.all([1, 0.4, 1.6, 2.2].map((time) => window.editor.lookPicture({ media: 'camera', still: false, time, crop: null, width: 320, height: 180, hide: [] }).then((j) => (j ? [...j] : null)))))
    const look = looks.every((j) => j) ? looks[0] : null
    const jpg = path.join(dir, 'look.jpg')
    if (look) fs.writeFileSync(jpg, Buffer.from(look))
    const lp = look && shot(jpg, null)
    check('Background: and so has a picture for the AI helper: the room is never sent', lp && ROOM.every((r) => orange(colour(lp, r))), lp ? ROOM.map((r) => colour(lp, r)).join(' / ') : 'no picture')

    // the camera's piece saved as a file of its own
    const piece = path.join(dir, 'piece.mp4')
    await app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }) }, piece)
    const alone = () => ed.evaluate(() => { const c = window.__editor.store.project.clips.find((x) => x.media === 'camera'); return window.editor.saveAsset({ media: 'camera', name: 'me', what: 'video', from: 0, to: c.out }) })
    const said1 = await alone()
    const p1 = fs.existsSync(piece) && shot(piece, 1)
    check('Background: the piece with the camera, saved as a file of its own, has it too', p1 && ROOM.every((r) => orange(colour(p1, r))) && !orange(colour(p1, FACE)), `${JSON.stringify(said1)} ${p1 && ROOM.map((r) => colour(p1, r)).join(' / ')}`)
    fs.rmSync(piece, { force: true })

    // ---- the finished video ----
    /** The camera fills the whole video, so that every corner of it can be looked at. */
    await ed.evaluate(() => { const s = window.__editor.store; const c = s.project.clips.find((x) => x.media === 'camera'); s.patchClip(c.id, { box: { x: 0, y: 0, w: 1, h: 1 }, shape: 'rect', border: false }, 'test') })
    const save = async (name) => {
      await ed.fill('#name', name)
      await ed.click('#save')
      const said = await until(async () => ((await ed.isVisible('#saved')) ? 'saved' : (await ed.isVisible('#busy')) && (await ed.textContent('#busy-title')) === 'Could not save' ? `not: ${await ed.textContent('#busy-detail')}` : null), 240000)
      const file = path.join(out, `${name}.mp4`)
      return { said, file: fs.existsSync(file) ? file : null }
    }
    const closeSaved = async () => { await ed.evaluate(() => { document.getElementById('saved').hidden = true; document.getElementById('busy').hidden = true }) }
    const a = await save('With my wall')
    const va = a.file && shot(a.file, 1.5, 'crop=iw:iw*9/16,')
    check('Background: the finished video has it, and the person', va && ROOM.every((r) => orange(colour(va, r))) && !orange(colour(va, FACE)), `${a.said}; ${va && ROOM.map((r) => colour(va, r)).join(' / ')}`)
    await closeSaved()
    await ed.click('#background-props [data-kind=blur]')
    await sleep(1000)
    const b = await save('Blurred')
    const vb = b.file && shot(b.file, 1.5, 'crop=iw:iw*9/16,')
    check('Background: changed in the editor, it is changed in the next video (blurred now)', vb && softer(vb, room, 0.45) && ROOM.every((r) => !orange(colour(vb, r))) && sharp(vb, FACE) > sharp(room, FACE) * 0.6, `${b.said}; ${vb && both(vb, room)}; face ${vb && sharp(vb, FACE).toFixed(1)}`)
    await closeSaved()

    // ---- it can't be done ----
    fs.rmSync(mask, { force: true })
    fs.rmSync(path.join(dir, 'data', 'cutout'), { recursive: true, force: true })
    await app.evaluate(() => {
      const cp = process.getBuiltinModule('node:child_process')
      const real = cp.spawn
      global.__spawn = () => { cp.spawn = real }
      cp.spawn = (cmd, args, o) => real(cmd, Array.isArray(args) && args.includes('gray') && args.includes('rawvideo') ? ['-this-does-not-exist'] : args, o)
    })
    const no = await save('Must not be there')
    check('Background: when it can’t be made it says so, and nothing is saved: the room is never shown instead', /background behind you could not be made/i.test(no.said ?? '') && !no.file, no.said)
    const noStill = await ed.evaluate(() => window.editor.grabFrame({ media: 'camera', time: 1, crop: null }))
    const noLook = await ed.evaluate(() => window.editor.lookPicture({ media: 'camera', still: false, time: 1, crop: null, width: 320, height: 180, hide: [] }))
    const noPiece = await alone()
    check('Background: and then there is no still picture, no piece of its own, and nothing for the AI helper either', !!noStill?.error && !noLook && !!noPiece?.error && !fs.existsSync(piece), JSON.stringify([noStill, noPiece]))
    await app.evaluate(() => global.__spawn())
    await closeSaved()

    // ---- as it is, and back ----
    await ed.click('#background-props [data-kind=none]')
    await sleep(500)
    const c = await save('My room')
    const vc = c.file && shot(c.file, 1.5, 'crop=iw:iw*9/16,')
    check('Background: “As it is” gives the room back', vc && SHELF.every((r) => sharp(vc, r) > sharp(room, r) * 0.6), `${c.said}; ${vc && both(vc, room)}`)
    await closeSaved()
    await ed.click('#background-props [data-kind=picture]')
    await ed.click('#background-props [data-picture=garden]')
    await sleep(1500)
    // taken off the list on the start screen: a project that uses it keeps it (see saveProject), and the list is one shorter
    await panel.evaluate((id) => window.api.removePicture(id), mine?.picture)
    check('Background: a picture can be taken off the list again', (await panel.evaluate(() => window.api.ownPictures())).length === 0)
    const d = await save('Garden')
    check('Background: a picture that comes with the app works in a finished video too', !!d.file, d.said)
    await ed.click('#saved-finish', { noWaitAfter: true }).catch(() => undefined)
    await until(() => !app.windows().some((w) => !w.isClosed() && w.url().includes('editor.html')), 30000)
    const list = await panel.evaluate(() => window.api.listProjects())
    // (as after an update to a version that doesn't offer it any more: a room that was hidden stays hidden)
    await panel.evaluate(() => window.api.setSettings({ offerBackground: false }))
    await panel.evaluate((id) => window.api.openProject(id), list[0]?.id)
    const again = await page('editor.html', 30000)
    await again.waitForFunction(() => window.__editor?.store?.project, null, { timeout: 30000 })
    const had = await again.evaluate(() => window.__editor.store.project.cameraBackground ?? null)
    check('Background: a project that is opened again still has it', had?.picture === 'garden' && had.kind === 'picture', `${JSON.stringify(had)}; ${JSON.stringify(list.map((p) => p.name))}`)
    // (it once got a second camera every time, as if it was a new recording)
    const cams = await again.evaluate(() => window.__editor.store.project.clips.filter((c) => c.media === 'camera').map((c) => [c.box.w, c.shape]))
    check('Background: and it has the one camera it had, where it was put', JSON.stringify(cams) === '[[1,"rect"]]', JSON.stringify(cams))
    await again.evaluate(() => { const s = window.__editor.store; s.seek(1.5); s.select({ kind: 'clip', id: s.project.clips.find((c) => c.media === 'camera').id }) })
    check('Background: and it is still seen, with the choice, though it is not offered any more', !!(await again.waitForSelector('canvas.cutout[data-ready="1"]', { state: 'attached', timeout: 30000 }).catch(() => null)) && (await again.locator('#background-props').count()) === 1)
    await panel.evaluate(() => window.api.setSettings({ offerBackground: true }))
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('editor.html'))?.close())
    await until(() => !app.windows().some((w) => !w.isClosed() && w.url().includes('editor.html')), 30000)
    await panel.evaluate((id) => window.api.deleteProject(id), list[0]?.id)
    await sleep(800)
    check('Background: a project can be deleted right after it was closed, and everything that was made for it goes', !fs.readdirSync(pend).some((f) => /person|mask|camera/.test(f)) && !(fs.existsSync(path.join(dir, 'data', 'cutout')) && fs.readdirSync(path.join(dir, 'data', 'cutout')).length), fs.readdirSync(pend).join(', '))

    // ---- thrown away at once ----
    // (Windows doesn't delete a file that a program has open, and right after recording several of them are busy with it)
    await panel.evaluate(() => window.api.setSettings({ cameraBackground: { kind: 'blur', amount: 55, picture: 'studio' } }))
    await panel.click('#record')
    await until(async () => (await panel.evaluate(() => window.api.getStatus())).state === 'recording', 60000)
    await sleep(6000)
    await panel.evaluate(() => window.api.toggleRecording())
    const ed2 = await page('editor.html', 90000)
    await ed2.waitForFunction(() => window.__editor?.store?.project, null, { timeout: 60000 })
    const busy = await until(() => fs.readdirSync(pend).some((f) => f.endsWith('.person.mkv.part')), 20000, 30)
    const t1 = Date.now()
    await ed2.evaluate(() => window.editor.discard()).catch(() => undefined)
    const gone = await until(() => fs.readdirSync(pend).length === 0, 15000, 50)
    check('Background: a recording can be thrown away while its background is still being worked out', busy && gone && Date.now() - t1 < 4000, `${busy ? '' : 'it was not busy; '}${Date.now() - t1} ms; left: ${fs.readdirSync(pend).join(', ') || 'nothing'}`)
    await sleep(1500)
    check('Background: and then nothing of it comes back', fs.readdirSync(pend).length === 0 && !app.windows().some((w) => !w.isClosed() && w.url().includes('editor.html')), fs.readdirSync(pend).join(', '))
  } finally {
    await app.close().catch(() => undefined)
  }
  check('Background: when the app has closed, the program that finds the person has ended too', await until(() => atWork() === 0, 8000), `${atWork()} left`)
  await sleep(600)
  const asked = [...new Set([...fs.readFileSync(net, 'utf8').matchAll(/"(?:url|original_url)":"([^"]+)"/g)].map((m) => m[1]))].filter((u) => /^(https?|wss?):/.test(u) && !/^http:\/\/127\.0\.0\.1[:/]/.test(u))
  check('Background: all of it without asking the internet for anything', !asked.length, asked.join(' '))
}

/** How many of the programs that find the person run on this computer. */
function atWork() {
  const said = isWin ? spawnSync('tasklist', ['/FI', 'IMAGENAME eq person.exe', '/NH', '/FO', 'CSV'], { encoding: 'utf8', windowsHide: true }).stdout : spawnSync('pgrep', ['-x', 'person'], { encoding: 'utf8' }).stdout
  return (said.match(isWin ? /person\.exe/gi : /\d+/g) ?? []).length
}

/** A computer whose graphics card can't draw it live: that is said, and the finished video has it all the same. */
async function withoutGraphics() {
  const flags = [`--user-data-dir=${path.join(dir, 'data2')}`, '--disable-gpu', '--disable-software-rasterizer', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-video-capture=${path.join(dir, 'camera.mjpeg')}`]
  const app = await launchApp(electron, { ...(target ? { executablePath: target, args: flags } : { executablePath: path.join(ROOT, 'node_modules/electron/dist/electron'), args: ['--no-sandbox', ROOT, ...flags] }), timeout: 120000, env: { ...process.env, SCREEN_SNAP_UPDATE_FEED: 'http://127.0.0.1:1/' } })
  const page = (name, ms = 60000) => until(() => app.windows().find((w) => !w.isClosed() && w.url().includes(name)), ms, 100)
  const out = path.join(dir, 'videos2')
  try {
    const panel = await page('index.html')
    await panel.waitForFunction(() => document.documentElement.dataset.ready === '1', null, { timeout: 60000 })
    await panel.evaluate((o) => window.api.setSettings({ countdown: 0, micEnabled: false, systemAudio: false, mode: 'fullscreen', outputDir: o, offerBackground: true }), out)
    await panel.reload()
    await panel.waitForFunction(() => document.documentElement.dataset.ready === '1', null, { timeout: 60000 })
    await panel.click('#pill-camera')
    await until(() => panel.evaluate(() => (document.getElementById('cam-preview').videoWidth || 0) > 0), 20000)
    await panel.click('#cam-bg [data-kind=blur]')
    const said = await until(() => panel.evaluate(() => { const n = document.querySelector('#cam-bg .cbg-note'); return !n.hidden && n.textContent }), 20000)
    check('Background: a computer that can’t show it live says so, and what was chosen stays', /finished video/.test(said ?? '') && (await panel.getAttribute('#cam-bg [data-kind=blur]', 'aria-pressed')) === 'true', said ?? 'nothing was said')
    await panel.click('#record')
    await until(async () => (await panel.evaluate(() => window.api.getStatus())).state === 'recording', 60000)
    await sleep(4500)
    await panel.evaluate(() => window.api.toggleRecording())
    const ed = await page('editor.html', 90000)
    await ed.waitForFunction(() => window.__editor?.store?.project && window.__editor.store.duration > 1, null, { timeout: 60000 })
    const pend = path.join(dir, 'data2', 'pending')
    const room = shot(path.join(pend, fs.readdirSync(pend).find((f) => /\.camera\.mp4$/.test(f))), 1)
    await ed.evaluate(() => { const s = window.__editor.store; const c = s.project.clips.find((x) => x.media === 'camera'); s.patchClip(c.id, { box: { x: 0, y: 0, w: 1, h: 1 }, shape: 'rect', border: false }, 'test') })
    await ed.fill('#name', 'No card')
    await ed.click('#save')
    await ed.waitForSelector('#saved:not([hidden])', { timeout: 240000 }).catch(() => undefined)
    const file = path.join(out, 'No card.mp4')
    const v = fs.existsSync(file) && shot(file, 1.5, 'crop=iw:iw*9/16,')
    check('Background: and the finished video has it there too', v && softer(v, room, 0.45), v ? both(v, room) : await ed.textContent('#busy-detail').catch(() => 'no video'))
  } finally {
    await app.close().catch(() => undefined)
  }
}

main().then(withoutGraphics).catch((e) => check('Background: the test went through', false, String(e.stack ?? e).slice(0, 900))).finally(() => {
  const bad = results.filter((r) => !r.ok)
  console.log(`${results.length - bad.length}/${results.length} background checks passed`)
  for (const b of bad) console.log(`  FAILED: ${b.name} — ${b.detail}`)
  process.exit(bad.length ? 1 : 0)
})
