'use strict'
// What the app makes of the clicks in a recording: the zoom, the upright copy, the written guide.
const path = require('node:path')
const { open, lesson, sleep, run } = require('./lib.cjs')
const at = (t, x, y, name) => [{ t, x, y, what: { kind: 'button', name } }]
run(async () => {
  const clicks = [...at(6.9, 0.142, 0.812, 'Map'), ...at(9, 0.4575, 0.2867, 'Airport'), { t: 9.5, x: 0.4575, y: 0.2867, zoom: true }, ...at(15.9, 0.075, 0.812, 'Photos'), ...at(21, 0.929, 0.042, 'Book a visit')]
  const s = await open({ clicks, settings: { autoZoom: true, clickRings: true, clickNames: true } })
  try {
    const ed = await s.editor()
    const zoomed = lesson('zoom-done')
    await ed.evaluate(() => { const st = window.__editor.store, o = st.project.overlays.find((x) => x.kind === 'zoom'); st.select(null); st.seek((o.start + o.end) / 2); document.getElementById('tool-zoom').click() })
    await sleep(1200)
    await zoomed.shot(ed, { see: ['#stage', '#timeline'] })

    const first = await ed.evaluate(() => JSON.stringify(window.__editor.store.project))
    await ed.evaluate(() => { window.__editor.store.seek(0); document.getElementById('tool-comments').click() })
    const TOP = ['#make-upright', '#make-guide', '#discard', '#stage']
    const up = lesson('upright')
    await up.shot(ed, { at: '#make-upright', see: TOP })
    await ed.click('#make-upright')
    await sleep(500)
    await up.shot(ed, { at: '#up-watch', see: ['.up-box'] })
    await ed.click('#up-watch')
    await ed.waitForSelector('#up-video:not([hidden])', { timeout: 100000, state: 'attached' })
    await ed.waitForFunction(() => { const v = document.getElementById('up-video'); return !v.hidden && v.readyState >= 2 }, null, { timeout: 100000 })
    await ed.evaluate(() => { const v = document.getElementById('up-video'); v.pause(); v.currentTime = 11 })
    await sleep(1200)
    await up.shot(ed, { at: '#up-save', see: ['.up-box'] })
    await ed.click('#up-save')
    await ed.waitForFunction(() => /Saved|saved/.test(document.getElementById('up-status').textContent), null, { timeout: 100000 })
    await ed.evaluate(() => { const v = document.getElementById('up-video'); v.pause?.() })
    await sleep(500)
    await up.shot(ed, { see: ['.up-box'] })
    await ed.click('#up-close')

    const guide = lesson('guide')
    await guide.shot(ed, { at: '#make-guide', see: TOP })
    await ed.click('#make-guide')
    await ed.waitForFunction(() => document.querySelectorAll('.guide-step[data-ready="1"]').length === 4, null, { timeout: 60000 })
    await ed.fill('#guide-title', 'Find the house on the map')
    await sleep(400)
    await guide.shot(ed, { at: '.guide-step:nth-child(1) textarea', see: ['.guide-step:nth-child(1)', '#guide-title'] })
    await ed.fill('.guide-step:nth-child(1) textarea', 'Click “Map” to see where the house is.')
    await sleep(300)
    const target = path.join(s.videos, 'Find the house on the map')
    await s.app.evaluate(({ dialog }, t) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: t }) }, target)
    await guide.shot(ed, { at: '#guide-pdf', see: ['#guide-pdf', '#guide-docx', '#guide-html', '.guide-step:nth-child(1)'] })
    await ed.click('#guide-pdf')
    await ed.waitForFunction(() => /Saved/.test(document.getElementById('guide-status').textContent), null, { timeout: 60000 })
    await guide.shot(ed, { see: ['#guide-pdf', '#guide-status', '#guide-title'] })
    await ed.click('#guide-close')
  } finally {
    await s.close()
  }
})
