'use strict'
// Your face next to the screen: switching the camera on, another background behind it, and moving the picture of it in the editor. The face is a drawing.
const path = require('node:path')
const fs = require('node:fs')
const os = require('node:os')
const { open, lesson, desktop, snapPanel, box, face, ff, sleep, run, W } = require('./lib.cjs')
run(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'snap-face-'))
  const film = path.join(dir, 'face.y4m')
  ff('-loop', '1', '-t', '1', '-i', await face(dir), '-r', '15', '-pix_fmt', 'yuv420p', film)
  const s = await open({ camera: true, flags: ['--enable-unsafe-swiftshader', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-video-capture=${film}`] })
  const desk = await desktop()
  try {
    const { panel, app } = s
    const cam = lesson('camera')
    await panel.addStyleTag({ content: '#pending, #last, #projects { display: none !important }' })
    await sleep(500)
    let p = await snapPanel(panel)
    cam.put(await desk.draw('a', [p.layer]), { at: p.on(await box(panel, '#pill-camera')), see: [p.all] })
    await panel.click('#pill-camera')
    await panel.waitForSelector('#camera-row:not([hidden])')
    await panel.waitForFunction(() => document.getElementById('cam-none').hidden || document.getElementById('cam-preview').videoWidth > 0, null, { timeout: 15000 })
    await sleep(1500)
    p = await snapPanel(panel)
    cam.put(await desk.draw('a', [p.layer]), { at: p.on(await box(panel, '#record')), see: [p.all] })
    const room = lesson('room')
    const one = async (sel) => { p = await snapPanel(panel); room.put(await desk.draw('a', [p.layer]), { ...(sel ? { at: p.on(await box(panel, sel)) } : {}), see: [p.all] }) }
    await one('#cam-bg [data-kind=picture]')
    await panel.click('#cam-bg [data-kind=picture]')
    await panel.waitForSelector('#camera-row canvas[data-ready="1"]', { timeout: 20000 })
    await sleep(1500)
    await one('#cam-bg [data-picture=garden]')
    await panel.click('#cam-bg [data-picture=garden]')
    await sleep(2500)
    await one()
    await panel.click('#cam-bg [data-kind=none]')
    await panel.click('#pill-camera')
    await panel.addStyleTag({ content: '#pending { display: flex !important }' })
    const ed = await s.editor()
    await sleep(1500)
    await ed.evaluate(() => { const st = window.__editor.store; st.seek(3); st.select({ kind: 'clip', id: st.project.clips.find((c) => c.media === 'camera').id }) })
    await sleep(1500)
    const b = await ed.locator('#sel').boundingBox()
    const from = [b.x, b.y, b.width, b.height]
    const v = await ed.locator('#frame').boundingBox()
    const to = [v.x + v.width - b.width - 18, v.y + v.height - b.height - 14, b.width, b.height]
    if (Math.hypot(to[0] - from[0], to[1] - from[1]) < 60) to[0] = v.x + 18
    await cam.shot(ed, { at: from, to, see: ['#stage'] })
    await ed.mouse.move(from[0] + from[2] / 2, from[1] + from[3] / 2)
    await ed.mouse.down()
    await ed.mouse.move(to[0] + to[2] / 2, to[1] + to[3] / 2, { steps: 12 })
    await ed.mouse.up()
    await sleep(600)
    await cam.shot(ed, { see: ['#stage', '#timeline'] })
    void [app, W]
  } finally {
    await s.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
