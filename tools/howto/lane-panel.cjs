'use strict'
// The start window on a desktop: recording the whole screen, a part of it or one window, clicking and pressing Z, testing the sound, changing a shortcut, opening an
// old project again.
const fs = require('node:fs')
const path = require('node:path')
const { open, lesson, desktop, snapPanel, snapSmall, box, chrome, face, ff, sleep, run, ROOT, W, H, BAR } = require('./lib.cjs')
const only = (n) => !process.argv[3] || process.argv[3].split(',').includes(n)
const mouse = path.join(require('node:os').tmpdir(), `snap-mouse-${process.pid}`)

/** The app's own window for choosing a part of the screen, seen through. */
async function overlay(query, act) {
  const p = await (await chrome()).newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 2 })
  await p.addInitScript(() => { window.overlay = { done: () => undefined } })
  await p.goto(`file://${path.join(ROOT, 'out/renderer/overlay.html')}?${new URLSearchParams(query)}`)
  await sleep(300)
  await act?.(p)
  await sleep(250)
  const png = await p.screenshot({ omitBackground: true })
  await p.close()
  return { png, x: 0, y: 0, w: W, h: H, full: true }
}

run(async () => {
  fs.writeFileSync(mouse, '')
  const s = await open({ recording: true, settings: { mode: 'fullscreen', autoZoom: true, clickNames: false }, env: { SCREEN_SNAP_MOUSE: path.join(ROOT, 'test/e2e/pretend-mouse.cjs'), SCREEN_SNAP_MOUSE_FILE: mouse },
    flags: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-audio-capture=${path.join(ROOT, 'test/fixtures/jfk.wav')}`] })
  const desk = await desktop()
  try {
    const { panel, app, page } = s
    const at = async (p, sel) => p.on(await box(panel, sel))
    const hidePending = () => panel.addStyleTag({ content: '#pending, #last, #projects { display: none !important }' })
    if (only('again')) {
      // a project that was kept: saved once, then finished with
      const ed = await s.editor()
      await ed.click('#add-comment')
      await ed.fill('#name', 'House near the airport')
      await ed.click('#save')
      for (let i = 0; i < 60 && (await ed.evaluate(() => document.getElementById('saved').hidden)); i++) await sleep(1000)
      console.log('saved')
      await ed.click('#saved-finish', { noWaitAfter: true }).catch(() => undefined)
      console.log('finished')
      await panel.waitForSelector('#project-list .prow', { timeout: 20000, state: 'attached' })
      await sleep(1500)
      const again = lesson('again')
      await panel.addStyleTag({ content: '#last { display: none !important }' })
      await sleep(500)
      let p = await snapPanel(panel)
      again.put(await desk.draw('a', [p.layer]), { at: await at(p, '#projects-fold'), see: [p.all] })
      await panel.click('#projects-fold')
      await sleep(1000)
      p = await snapPanel(panel)
      const open_ = '#project-list .prow .open'
      again.put(await desk.draw('a', [p.layer]), { at: await at(p, open_), see: [p.all] })
      await panel.click(open_)
      const ed2 = await page('editor.html')
      await app.evaluate(({ BrowserWindow }, z) => { const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('editor.html')); w.setContentSize(z.w, z.h); w.center() }, { w: W, h: H })
      await ed2.waitForFunction(() => !!document.querySelector('.blk.over'), null, { timeout: 60000 })
      await sleep(3000)
      await again.shot(ed2, { see: ['#stage', '#timeline'] })
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('editor.html')).destroy())
      await sleep(800)
    }
    await hidePending()
    await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('index.html')); w.show() })
    await sleep(800)
    const mode = (v) => `[data-key="mode"] [data-value="${v}"]`

    if (only('settings')) {
      const set = lesson('settings')
      let p = await snapPanel(panel)
      set.put(await desk.draw('a', [p.layer]), { at: await at(p, '#settings-toggle'), see: [p.all] })
      await panel.click('#settings-toggle')
      await sleep(1000)
      p = await snapPanel(panel)
      const tab = '#jump [data-target="g-keys"]'
      set.put(await desk.draw('a', [p.layer]), { at: await at(p, tab), see: [p.all] })
      await panel.click(tab)
      await sleep(1000)
      p = await snapPanel(panel)
      set.put(await desk.draw('a', [p.layer]), { at: await at(p, '#key-record'), see: [p.all] })
      await panel.click('#key-record')
      await sleep(400)
      const view = async () => { const [w, h] = await panel.evaluate(() => [innerWidth, innerHeight]); return { png: await panel.screenshot({ scale: 'device' }), x: p.layer.x, y: p.layer.y, w, h, title: 'Screen Snap' } }
      set.put(await desk.draw('a', [await view()]), { at: await at(p, '#key-record'), see: [p.all] })
      await panel.keyboard.press('F9')
      await sleep(700)
      p = await snapPanel(panel)
      set.put(await desk.draw('a', [p.layer]), { see: [p.all] })
      await panel.evaluate(() => window.api.setSettings({ hotkeyRecord: 'Alt+Shift+R' }))
      await panel.click('#settings-toggle')
      await sleep(800)
    }

    if (only('sound')) {
      const sound = lesson('sound')
      await panel.click('#pill-mic')
      await sleep(500)
      let p = await snapPanel(panel)
      sound.put(await desk.draw('a', [p.layer]), { at: await at(p, '#settings-toggle'), see: [p.all] })
      await panel.click('#settings-toggle')
      await panel.click('#jump [data-target="g-rec"]')
      await sleep(1000)
      p = await snapPanel(panel)
      const tab = '#jump [data-target="g-audio"]'
      sound.put(await desk.draw('a', [p.layer]), { at: await at(p, tab), see: [p.all] })
      await panel.click(tab)
      await sleep(1000)
      p = await snapPanel(panel)
      sound.put(await desk.draw('a', [p.layer]), { at: await at(p, '#test-audio'), see: [p.all] })
      await panel.click('#test-audio')
      await panel.evaluate(() => document.getElementById('mic-source').scrollIntoView({ block: 'center' }))
      await sleep(3200)
      p = await snapPanel(panel)
      const [, below] = p.on([0, 210, 0, 0])
      sound.put(await desk.draw('a', [p.layer]), { see: [[p.all[0], below, p.all[2], p.all[1] + p.all[3] - below]] })
      await panel.click('#test-audio').catch(() => undefined)
      await panel.click('#settings-toggle')
      await sleep(800)
      await panel.click('#pill-mic')
    }

    // the frame of a part of the screen, and one window
    const frame = [58, 96, 800, 476]
    if (only('region')) {
      const part = lesson('region')
      let p = await snapPanel(panel)
      part.put(await desk.draw('a', [p.layer]), { at: await at(p, mode('region')), see: [p.all] })
      await panel.click(mode('region'))
      await sleep(400)
      p = await snapPanel(panel)
      part.put(await desk.draw('a', [p.layer]), { at: await at(p, '#record'), see: [p.all] })
      const [x, y, w, h] = frame
      part.put(await desk.draw('a', [await overlay({ mode: 'region' })]), { at: [x - 14, y - 14, 28, 28], to: [x + w - 14, y + h - 14, 28, 28], see: [[0, 0, W, H]] })
      part.put(await desk.draw('a', [await overlay({ mode: 'region' }, async (o) => { await o.mouse.move(x, y); await o.mouse.down(); await o.mouse.move(x + w, y + h, { steps: 6 }) })]), { see: [[x - 24, y - 60, w + 90, h + 110]] })
      await panel.click(mode('fullscreen'))
    }
    if (only('window')) {
      const win = lesson('window')
      const note = { png: await (async () => { const q = await (await chrome()).newPage({ viewport: { width: 430, height: 330 }, deviceScaleFactor: 2 }); await q.setContent('<body style="margin:0;background:#fffdf5;font:17px/1.7 Segoe UI,Inter,sans-serif;color:#3a3a35;padding:22px 26px"><b style="font-size:21px">Before the tour</b><br>Open the photos<br>Show the map<br>Say how far the airport is<br>Book a visit</body>'); const b = await q.screenshot(); await q.close(); return b })(), x: 850, y: 420, w: 430, h: 330, title: 'Notes' }
      let p = await snapPanel(panel)
      p.layer.x = 120; p.layer.y = 190
      const on = (r) => [120 + r[0], 190 + 31 + r[1], r[2], r[3]]
      const all = [120, 190, p.layer.w, p.layer.h + 31]
      win.put(await desk.draw('a', [note, p.layer]), { at: on(await box(panel, mode('window'))), see: [all] })
      await panel.click(mode('window'))
      await sleep(400)
      p = await snapPanel(panel)
      p.layer.x = 120; p.layer.y = 190
      win.put(await desk.draw('a', [note, p.layer]), { at: on(await box(panel, '#record')), see: [all] })
      const its = { x: note.x, y: note.y, width: note.w, height: note.h + 31 }
      const query = { mode: 'window', windows: JSON.stringify([{ n: 1, title: 'Notes', rect: its }]) }
      win.put(await desk.draw('a', [note]), { at: [its.x + 20, its.y + 50, its.width - 40, its.height - 70], see: [[0, 0, W, H]] })
      const over = await overlay(query, (o) => o.mouse.move(its.x + 200, its.y + 150))
      const q = await desk.draw('a', [note])
      win.put(await desk.draw('a', [{ png: q, x: 0, y: 0, w: W, h: H, full: true }, over]), { see: [[its.x - 330, its.y - 90, its.width + 380, its.height + 130]] })
      await panel.click(mode('fullscreen'))
    }

    if (only('record') || only('zoom')) {
      await sleep(400)
      const rec = lesson('record')
      let p = await snapPanel(panel)
      if (only('record')) rec.put(await desk.draw('a', [p.layer]), { at: await at(p, '#pill-mic'), see: [p.all] })
      await panel.click('#pill-mic')
      p = await snapPanel(panel)
      if (only('record')) rec.put(await desk.draw('a', [p.layer]), { at: await at(p, '#record'), see: [p.all] })
      await panel.click('#record')
      const bar = await page('bar.html')
      for (let i = 0; i < 100 && (await panel.evaluate(() => window.api.getStatus())).state !== 'recording'; i++) await sleep(200)
      await sleep(3000)
      const size = await bar.evaluate(() => [innerWidth, innerHeight])
      const x = (W - size[0]) / 2
      const layer = async () => ({ png: await snapSmall(app, 'bar.html'), x, y: 12, w: size[0], h: size[1] })
      const running = await layer()
      if (only('record')) rec.put(await desk.draw('b', [running]), { at: await box(bar, '#stop').then((r) => [x + r[0], 12 + r[1], r[2], r[3]]), see: [[x, 0, size[0], 500]] })
      if (only('zoom')) {
        const zoom = lesson('zoom')
        const spot = [0.4575 * W - 22, 0.2867 * 900 * (W / 1600) - 22, 44, 44]
        const see = [[x, 0, size[0], 90], [300, 60, 620, 400]]
        const plain = await desk.draw('b', [running])
        zoom.put(plain, { at: spot, see })
        zoom.put(plain, { at: spot, see })
        // the app is told of the click and the Z, as its helper on Windows does it
        const now = Date.now()
        fs.appendFileSync(mouse, `down ${now} 700 500\nup ${now + 60} 700 500\nzoom ${now + 400} 700 500\n`)
        await sleep(300)
        const said = await app.evaluate(async ({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows().find((q) => q.webContents.getURL().includes('bar.html')); return { text: await w.webContents.executeJavaScript('document.body.innerText'), png: (await w.webContents.capturePage()).toPNG().toString('base64') } })
        console.log('the bar says', JSON.stringify(said.text))
        if (!/Zoom/.test(said.text)) throw new Error('the bar did not say Zoom')
        zoom.put(await desk.draw('b', [{ ...running, png: Buffer.from(said.png, 'base64') }]), { see })
      }
    }
  } finally {
    await s.close()
    fs.rmSync(mouse, { force: true })
  }
})
void [face, ff, BAR]
