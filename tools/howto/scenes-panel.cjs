'use strict'
// The scenes of "Record your screen": the start window of Screen Snap on a desktop, the little bar while it records, and the editor that opens after Stop.
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { open, sleep, OUT } = require('./pictures.cjs')

;(async () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'snap-howto-'))
  const { app, panel, page } = await open(work, { recording: false, settings: { micEnabled: false, systemAudio: false, mode: 'fullscreen', countdown: 0 } })
  const out = {}
  try {
    await sleep(1200)
    const shot = async (win, name, sels = {}) => {
      await win.evaluate(() => document.activeElement?.blur?.())
      await sleep(350)
      const view = await win.evaluate(() => ({ w: innerWidth, h: innerHeight }))
      await win.screenshot({ path: path.join(OUT, `${name}.png`), scale: 'device' })
      out[name] = { size: [view.w, view.h], at: Object.fromEntries(await Promise.all(Object.entries(sels).map(async ([k, s]) => { const b = await win.locator(s).first().boundingBox(); return [k, b && [b.x, b.y, b.width, b.height]] }))) }
    }
    const marks = { whole: '[data-key="mode"] [data-value="fullscreen"]', region: '[data-key="mode"] [data-value="region"]', mic: '#pill-mic', record: '#record', how: '#how-to' }
    await shot(panel, 'rec-1', marks)
    await panel.click('#pill-mic')
    await shot(panel, 'rec-2', marks)
    await panel.click('#record')
    const bar = await page('bar.html')
    await sleep(5200)
    // (a small window that is always on top does not let itself be photographed the ordinary way)
    const png = await app.evaluate(async ({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('bar.html')); w.showInactive(); await new Promise((r) => setTimeout(r, 900)); return (await w.webContents.capturePage()).toPNG().toString('base64') })
    fs.writeFileSync(path.join(OUT, 'rec-bar.png'), Buffer.from(png, 'base64'))
    out['rec-bar'] = await bar.evaluate(() => ({ size: [innerWidth, innerHeight], at: Object.fromEntries([...document.querySelectorAll('button')].map((b) => { const r = b.getBoundingClientRect(); return [b.id || b.title, [r.x, r.y, r.width, r.height]] })), html: document.body.innerText }))
  } catch (e) {
    console.error(e)
  } finally {
    fs.writeFileSync(path.join(OUT, 'panel.json'), JSON.stringify(out, null, 1))
    app.process().kill()
    await sleep(800)
    fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
  }
  console.log(JSON.stringify(out))
  process.exit(0)
})()
