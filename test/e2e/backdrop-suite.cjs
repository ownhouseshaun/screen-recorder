'use strict'
// The coloured background: in the preview as in the saved video, with the recording as sharp as it was.
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

async function backdropSuite({ app, main, outDir, check, log, sleep, shot, record, setSettings, finishSaved, waitForWindow, FFMPEG }) {
  log('--- background ---')
  await setSettings(main, { autoZoom: false, clickRings: false, keepProjects: false, countdown: 1 })
  // something light on the screen, so the round corners can be told from a black edge
  await app.evaluate(async ({ BrowserWindow, screen }) => {
    const w = new BrowserWindow({ ...screen.getPrimaryDisplay().bounds, frame: false, skipTaskbar: true })
    await w.loadURL('data:text/html,<title>light</title><body style="margin:0;background:%2300ff00">')
    w.setBounds(screen.getPrimaryDisplay().bounds)
  })
  const { editor } = await record(app, main, 'backdrop', { seconds: 2 })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.webContents.getURL().startsWith('data:'))?.destroy())
  const st = () => editor.evaluate(() => { const s = window.__editor.store; return { b: s.project.backdrop, size: s.outputSize, undo: s.canUndo } })
  const place = () => editor.evaluate(() => {
    const f = document.getElementById('frame').getBoundingClientRect(), b = document.getElementById('backdrop').getBoundingClientRect(), s = document.getElementById('stage').getBoundingClientRect()
    return { shown: !document.getElementById('backdrop').hidden, x: (f.x - b.x) / b.width, y: (f.y - b.y) / b.height, w: f.width / b.width, h: f.height / b.height, inside: b.x >= s.x && b.right <= s.right && b.y >= s.y && b.bottom <= s.bottom, radius: parseFloat(getComputedStyle(document.getElementById('frame')).borderTopLeftRadius) / f.height }
  })
  check('Background: a new recording has none', !(await st()).b && !(await place()).shown)
  await editor.click('#tool-background')
  await editor.click('#backdrop-violet')
  let s = await st()
  const { width: W, height: H } = s.size
  let at = await place()
  check('Background: one click puts it round the video', s.b?.colors[0] === '#5b2be0' && at.shown && at.inside && Math.abs(at.x - 0.06 / 1.12) < 0.004 && Math.abs(at.y - 0.06 / 1.12) < 0.004, JSON.stringify(at))
  // dragging a slider with the mouse: the panel must not be drawn anew under it
  const drag = async (id, from, to) => {
    const r = await editor.locator(`#${id}`).boundingBox()
    await editor.mouse.move(r.x + r.width * from, r.y + r.height / 2)
    await editor.mouse.down()
    for (let i = 1; i <= 8; i++) await editor.mouse.move(r.x + r.width * (from + ((to - from) * i) / 8), r.y + r.height / 2)
    await editor.mouse.up()
  }
  await editor.locator('#backdrop-pad').scrollIntoViewIfNeeded()
  await drag('backdrop-pad', 0.29, 0.6)
  await editor.locator('#backdrop-radius').scrollIntoViewIfNeeded()
  await drag('backdrop-radius', 0.37, 0.8)
  s = await st()
  at = await place()
  check('Background: the space and the round corners follow their sliders', s.b.pad > 0.09 && s.b.pad < 0.12 && s.b.radius > 40 && s.b.radius < 55 && Math.abs(at.x - s.b.pad / (1 + 2 * s.b.pad)) < 0.004 && Math.abs(at.radius - s.b.radius / 1080) < 0.003, JSON.stringify({ b: s.b, at }))
  await shot(editor, 'backdrop-editor')
  await editor.click('#tool-crop')
  check('Background: it steps aside while the crop is drawn', !(await place()).shown)
  await editor.click('#tool-background')
  await editor.evaluate(() => window.__editor.store.edit((p) => ({ ...p, crop: null })))
  check('Background: and comes back afterwards', (await place()).shown)

  // the saved video
  await editor.fill('#name', 'With background')
  await editor.click('#save')
  await finishSaved(app, editor, 180000)
  const file = path.join(outDir, 'With background.mp4')
  const info = spawnSync(FFMPEG, ['-hide_banner', '-i', file], { encoding: 'utf8', windowsHide: true }).stderr
  const size = /, (\d+)x(\d+)/.exec(info).slice(1).map(Number)
  const even = (n) => Math.round(n / 2) * 2
  const px = even(W * s.b.pad), py = even(H * s.b.pad)
  const small = W + 2 * px > 4096 || H + 2 * py > 4096
  check('Background: the saved video is bigger, so the recording keeps its size', small || (size[0] === W + 2 * px && size[1] === H + 2 * py), `${W}×${H} → ${size.join('×')}`)
  const buf = spawnSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-ss', '1', '-i', file, '-frames:v', '1', '-vf', 'format=rgb24', '-f', 'rawvideo', '-'], { maxBuffer: 1 << 28, windowsHide: true }).stdout
  const at2 = (x, y) => [...buf.subarray((Math.round(y) * size[0] + Math.round(x)) * 3, (Math.round(y) * size[0] + Math.round(x)) * 3 + 3)]
  const near = (c, want, tol) => c.every((v, i) => Math.abs(v - want[i]) <= tol)
  const corner = at2(4, 4), far = at2(size[0] - 5, size[1] - 5)
  const middle = at2(px + W * 0.35, py + H * 0.35) // (the mouse pointer is in the very middle)
  check('Background: its colours run from corner to corner', near(corner, [0x5b, 0x2b, 0xe0], 14) && near(far, [0xb0, 0x6a, 0xb3], 14), JSON.stringify({ corner, far }))
  check('Background: the recording is in the middle, and its corners are round', near(middle, [0, 255, 0], 30) && at2(px + 3, py + 3)[1] < 140 && near(at2(px + W * 0.3, py + 4), [0, 255, 0], 40) && near(at2(px + 4, py + H * 0.5), [0, 255, 0], 40), JSON.stringify({ middle, corner: at2(px + 3, py + 3), top: at2(px + W * 0.3, py + 4), left: at2(px + 4, py + H * 0.5) }))
  // no dark line where the picture meets the background
  const row = Array.from({ length: 13 }, (_, i) => at2(px - 6 + i, py + H * 0.5))
  check('Background: no dark line at the edge of the picture', row.every((c) => Math.max(...c) > 60), JSON.stringify(row))
  fs.rmSync(file, { force: true })

  // for every new recording
  const next = async (label) => {
    const r = await record(app, main, label, { seconds: 1.5 })
    return r.editor
  }
  let ed = await next('backdrop-again')
  await ed.click('#tool-background')
  await ed.click('#backdrop-sunset')
  await ed.check('#backdrop-always')
  await app.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: false }) })
  await ed.click('#discard', { noWaitAfter: true }).catch(() => undefined)
  await sleep(1500)
  ed = await next('backdrop-always')
  check('Background: "Use for new recordings too" puts it round the next one', (await ed.evaluate(() => window.__editor.store.project.backdrop?.colors[0])) === '#ff7e5f' && (await ed.isDisabled('#undo')))
  await ed.click('#tool-background')
  await ed.uncheck('#backdrop-always')
  await ed.click('#backdrop-none')
  check('Background: "None" takes it away, and Undo brings it back', await ed.evaluate(() => { const { store } = window.__editor; const gone = !store.project.backdrop; store.undo(); return gone && !!store.project.backdrop }))
  await ed.click('#discard', { noWaitAfter: true }).catch(() => undefined)
  await sleep(1500)
  void waitForWindow
}

module.exports = { backdropSuite }
