'use strict'
// Editing by hand: cutting, making shorter, comments, arrows, hiding, titles, background, music, zooming in afterwards, own colours, saving.
const path = require('node:path')
const { open, lesson, ff, sleep, run } = require('./lib.cjs')
run(async () => {
  const s = await open()
  try {
    const ed = await s.editor()
    const LEFT = ['#rail', '#drawer'], STAGE = ['#stage'], TIME = ['#timeline', '#split', '#delete-sel']
    const first = await ed.evaluate(() => JSON.stringify(window.__editor.store.project))
    const reset = async (tool = 'comments') => {
      await ed.evaluate((p) => { const st = window.__editor.store; st.edit(() => JSON.parse(p)); st.select(null); st.seek(1) }, first)
      await sleep(300)
      if (!(await ed.evaluate((t) => document.getElementById(`tool-${t}`).getAttribute('aria-pressed') === 'true' || document.getElementById(`tool-${t}`).classList.contains('on'), tool))) await ed.click(`#tool-${tool}`)
      await sleep(300)
      if (!(await ed.isVisible('#drawer'))) await ed.click(`#tool-${tool}`)
      await ed.evaluate(() => window.__editor.store.seek(0))
      await sleep(700)
    }
    const seek = async (t) => { await ed.evaluate((x) => window.__editor.store.seek(x), t); await sleep(700) }
    /** The place of a moment on the times above the timeline. */
    const time = (t) => ed.evaluate((x) => { const r = document.getElementById('tl-ruler').getBoundingClientRect(); return [r.left + x * window.__editor.store.pxPerSec - 11, r.top + 2, 22, r.height - 4] }, t)
    const middle = async (sel, size = 34) => { const b = await ed.locator(sel).first().boundingBox(); return [b.x + b.width / 2 - size / 2, b.y + b.height / 2 - size / 2, size, size] }
    /** A place in the video, 0–1. */
    const inVideo = async ([x, y, w, h]) => { const b = await ed.locator('#frame').boundingBox(); return [b.x + x * b.width, b.y + y * b.height, w * b.width, h * b.height] }
    const drag = async (from, to) => { const c = (r) => [r[0] + r[2] / 2, r[1] + r[3] / 2]; await ed.mouse.move(...c(from)); await ed.mouse.down(); await ed.mouse.move(...c(to), { steps: 12 }); await ed.mouse.up(); await sleep(500) }

    const sel = async () => { const b = await ed.locator('#sel').boundingBox(); return [b.x, b.y, b.width, b.height] }
    let from, to
    // (tools/howto/run.sh <folder> edit cut,trim makes only those)
    const only = (n) => !process.argv[3] || process.argv[3].split(',').includes(n)

    if (only('cut')) {
      await reset()
      const cut = lesson('cut')
      await cut.shot(ed, { at: await time(7), see: TIME })
      await ed.mouse.click(...(await time(7)).map((v, i, r) => v + (r[i + 2] ?? 0) / 2).slice(0, 2))
      await cut.shot(ed, { at: '#split', see: TIME })
      await ed.click('#split')
      await cut.shot(ed, { at: await time(16), see: TIME })
      await ed.mouse.click(...(await time(16)).map((v, i, r) => v + (r[i + 2] ?? 0) / 2).slice(0, 2))
      await cut.shot(ed, { at: '#split', see: TIME })
      await ed.click('#split')
      const piece = await ed.locator('.blk.clip').nth(1).boundingBox()
      await cut.shot(ed, { at: [piece.x + 6, piece.y + 4, piece.width - 12, piece.height - 8], see: TIME })
      await ed.mouse.click(piece.x + piece.width / 2, piece.y + piece.height / 2)
      await cut.shot(ed, { at: '#delete-sel', see: TIME })
      await ed.click('#delete-sel')
      await cut.shot(ed, { see: [...TIME, '#stage'] })
    }

    if (only('trim')) {
      await reset()
      const trim = lesson('trim')
      const whole = await ed.locator('.blk.clip').first().boundingBox()
      const end = [whole.x + whole.width - 10, whole.y + whole.height / 2 - 18, 14, 36]
      const goal = [end[0] - whole.width * 0.22, end[1], 14, 36]
      await trim.shot(ed, { at: end, to: goal, see: ['#timeline'] })
      await drag([end[0] + 4, end[1], 4, 36], goal)
      await trim.shot(ed, { see: ['#timeline', '#stage'] })
    }

    if (only('comments')) {
      await reset()
      await seek(3)
      const com = lesson('comments')
      await com.shot(ed, { at: '#add-comment', see: [...LEFT, ...STAGE] })
      await ed.click('#add-comment')
      await sleep(500)
      from = await sel()
      to = await inVideo([0.66, 0.4, 0, 0])
      to = [to[0], to[1], from[2], from[3]]
      await com.shot(ed, { at: from, to, see: [...STAGE, '#props'] })
      await drag(from, to)
      await com.shot(ed, { at: '#prop-text', see: [...STAGE, '#props'] })
      await ed.fill('#prop-text', 'Only 12 minutes to the airport')
      await com.shot(ed, { see: [...STAGE, '#timeline'] })
    }

    if (only('arrow')) {
      await reset()
      await seek(3)
      const arrow = lesson('arrow')
      await arrow.shot(ed, { at: '#tool-shapes', see: [...LEFT, ...STAGE] })
      await ed.click('#tool-shapes')
      await arrow.shot(ed, { at: '#add-arrow', see: [...LEFT, ...STAGE] })
      await ed.click('#add-arrow')
      await sleep(500)
      from = await sel()
      to = await inVideo([0.42, 0.3, 0, 0])
      to = [to[0], to[1], from[2], from[3]]
      await arrow.shot(ed, { at: from, to, see: [...STAGE] })
      await drag(from, to)
      await arrow.shot(ed, { see: [...STAGE, '#timeline'] })
    }

    if (only('hide')) {
      await reset()
      await seek(0)
      const hide = lesson('hide')
      await hide.shot(ed, { at: '#tool-shapes', see: [...LEFT, ...STAGE] })
      await ed.click('#tool-shapes')
      await hide.shot(ed, { at: '#add-blur', see: [...LEFT, ...STAGE] })
      await ed.click('#add-blur')
      await sleep(500)
      // (smaller first, so that it is about the price)
      await ed.evaluate(() => { const st = window.__editor.store, o = st.project.overlays.at(-1); st.patchOverlay(o.id, { w: 0.15, h: 0.075, x: 0.42, y: 0.46 }) })
      await sleep(400)
      from = await sel()
      const price = await inVideo([0.643, 0.262, 0, 0])
      to = [price[0], price[1], from[2], from[3]]
      await hide.shot(ed, { at: from, to, see: STAGE })
      await drag(from, to)
      const bar = await ed.locator('.blk[data-overlay], .blk.overlay, .blk.ov').first().boundingBox()
      const right = [bar.x + bar.width - 10, bar.y + bar.height / 2 - 14, 14, 28]
      const far = await time(28.4)
      await hide.shot(ed, { at: right, to: [far[0], right[1], 14, 28], see: ['#timeline'] })
      await drag([right[0] + 5, right[1], 4, 28], [far[0], right[1], 14, 28])
      await hide.shot(ed, { see: [...STAGE, '#timeline'] })
    }

    if (only('title')) {
      await reset()
      const title = lesson('title')
      await title.shot(ed, { at: '#tool-titles', see: [...LEFT, ...STAGE] })
      await ed.click('#tool-titles')
      await title.shot(ed, { at: '#add-title-gradient', see: [...LEFT, ...STAGE] })
      await ed.click('#add-title-gradient')
      await sleep(900)
      await title.shot(ed, { at: '#prop-card-title', see: [...STAGE, '#props'] })
      await ed.fill('#prop-card-title', 'A sunny house')
      await ed.fill('#prop-card-sub', 'Near the airport')
      await sleep(400)
      await title.shot(ed, { see: [...STAGE, '#timeline'] })
    }

    if (only('background')) {
      await reset()
      const back = lesson('background')
      await back.shot(ed, { at: '#tool-background', see: [...LEFT, ...STAGE] })
      await ed.click('#tool-background')
      await sleep(300)
      await back.shot(ed, { at: '.backdrop-pick:nth-child(3)', see: [...LEFT, ...STAGE] })
      await ed.click('.backdrop-pick:nth-child(3)')
      await sleep(700)
      await back.shot(ed, { see: [...LEFT, ...STAGE] })
    }

    if (only('music')) {
      await reset()
      const music = lesson('music')
      const song = path.join(s.work, 'Quiet piano.mp3')
      ff('-f', 'lavfi', '-i', 'sine=f=220:d=28', '-f', 'lavfi', '-i', 'sine=f=330:d=28', '-filter_complex', '[0][1]amix=2,tremolo=f=0.8:d=0.7,volume=0.5', song)
      await s.app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] }) }, song)
      await music.shot(ed, { at: '#tool-music', see: [...LEFT, ...STAGE] })
      await ed.click('#tool-music')
      await music.shot(ed, { at: '#add-music', see: [...LEFT, ...STAGE] })
      await ed.click('#add-music')
      await ed.waitForFunction(() => window.__editor.store.project.sounds.length === 1, null, { timeout: 30000 })
      await sleep(900)
      await ed.evaluate(() => window.__editor.store.select(null))
      const songBar = await ed.locator('.blk.music-blk').first().boundingBox()
      await music.shot(ed, { at: [songBar.x + 6, songBar.y + 3, songBar.width - 12, songBar.height - 6], see: ['#timeline'] })
      await ed.mouse.click(songBar.x + songBar.width / 2, songBar.y + songBar.height / 2)
      await sleep(400)
      await ed.evaluate(() => document.getElementById('prop-music-duck').scrollIntoView({ block: 'center' }))
      if (!(await ed.evaluate(() => window.__editor.store.project.sounds[0].duck))) throw new Error('music is no longer quieter by itself')
      await music.shot(ed, { see: ['#props', '#timeline'] })
    }

    if (only('zoom-add')) {
      await reset()
      await seek(9)
      const zoom = lesson('zoom-add')
      await zoom.shot(ed, { at: '#tool-zoom', see: [...LEFT, ...STAGE] })
      await ed.click('#tool-zoom')
      await zoom.shot(ed, { at: '#zoom-add', see: [...LEFT, ...STAGE] })
      await ed.click('#zoom-add')
      await sleep(500)
      from = await sel()
      const map = await inVideo([0.3, 0.1, 0, 0])
      to = [map[0], map[1], from[2], from[3]]
      await zoom.shot(ed, { at: from, to, see: STAGE })
      await drag(from, to)
      await ed.evaluate(() => { const st = window.__editor.store, o = st.project.overlays.at(-1); st.select(null); st.seek((o.start + o.end) / 2) })
      await sleep(900)
      await zoom.shot(ed, { see: [...STAGE, '#timeline'] })
    }

    if (only('brand')) {
      await reset()
      const brand = lesson('brand')
      await brand.shot(ed, { at: '#open-brand', see: ['#props', '#stage'] })
      await ed.click('#open-brand')
      await ed.waitForSelector('#brand-hex')
      await ed.fill('#brand-hex', '#1d6f5c')
      await sleep(300)
      await brand.shot(ed, { at: '#brand-add-color', see: ['#modal > *'] })
      await ed.click('#brand-add-color')
      await sleep(300)
      await brand.shot(ed, { at: '#brand-save', see: ['#modal > *'] })
      await ed.click('#brand-save')
      await sleep(600)
      await seek(3)
      await ed.click('#add-comment')
      await sleep(500)
      await brand.shot(ed, { see: ['#props', '#stage'] })
    }

    if (only('save')) {
      await reset()
      const save = lesson('save')
      await save.shot(ed, { at: '#name', see: ['#save-fold', '#save', '#dest', '#name', '#timeline'] })
      await ed.fill('#name', 'House near the airport')
      await save.shot(ed, { at: '#save', see: ['#save-fold', '#save', '#dest', '#name', '#timeline'] })
      await ed.click('#save')
      for (let i = 0; i < 60 && !(await ed.evaluate(() => !document.getElementById('saved').hidden)); i++) await sleep(1000)
      await ed.evaluate(() => { document.getElementById('saved-path').textContent = 'Videos\\Screen Snap\\House near the airport.mp4' })
      await sleep(400)
      await save.shot(ed, { at: '#saved-show', see: ['#saved', '#timeline'] })
    }
  } finally {
    await s.close()
  }
})
