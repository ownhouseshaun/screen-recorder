'use strict'
// The scenes of each page: a picture of the app at every step, and where to click in it (per cent of the picture).
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { open, ff, sleep, OUT, SIZE } = require('./pictures.cjs')

module.exports = (async () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'snap-howto-'))
  const { app, panel, page } = await open(work)
  const scenes = {}
  try {
    await panel.click('#review')
    const ed = await page('editor.html')
    await app.evaluate(({ BrowserWindow }, s) => { const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('editor.html')); w.setContentSize(s.width, s.height); w.center() }, SIZE)
    await ed.waitForFunction(() => !!window.__editor?.store?.project && document.querySelectorAll('#timeline canvas, #timeline img').length > 0, null, { timeout: 60000 }).catch(() => undefined)
    await sleep(3000)
    const shot = async (name, sel, wait = 400) => {
      await ed.evaluate(() => { document.activeElement?.blur?.(); document.getElementById('stage-msg').hidden = true; document.getElementById('dest').textContent = 'Saves to Videos\\Screen Snap' })
      await ed.mouse.move(700, 3)
      await sleep(wait)
      const view = await ed.evaluate(() => ({ w: innerWidth, h: innerHeight }))
      const file = path.join(OUT, `${name}.png`)
      await ed.screenshot({ path: file, scale: 'device' })
      ff('-i', file, '-c:v', 'libwebp', '-quality', '82', '-compression_level', '6', path.join(OUT, `${name}.webp`))
      const at = sel ? await ed.locator(sel).first().boundingBox() : null
      const pc = (v, of) => Math.round((v / of) * 10000) / 100
      return { picture: name, size: [view.w, view.h], ...(at ? { at: [pc(at.x, view.w), pc(at.y, view.h), pc(at.width, view.w), pc(at.height, view.h)] } : {}) }
    }
    const ums = []
    ums.push(await shot('ums-1', '#tool-transcript'))
    await ed.click('#tool-transcript')
    await ed.waitForSelector('[data-act="transcribe"]:not([disabled])')
    ums.push(await shot('ums-2', '[data-act="transcribe"]'))
    await ed.click('[data-act="transcribe"]')
    await ed.waitForSelector('#cut-ums', { timeout: 300000 })
    await sleep(600)
    const words = await ed.evaluate(() => Object.values(window.__editor.store.project.transcripts)[0].segments.flatMap((s) => s.words ?? []).map((w) => [w.w, w.a, w.b, !!w.um]))
    ums.push(await shot('ums-3', '#cut-ums'))
    await ed.click('#cut-ums')
    await sleep(700)
    const clips = await ed.evaluate(() => { const c = window.__editor.store.project.clips; return c.map((x, i) => [x.in, (c[i + 1]?.start ?? window.__editor.store.duration) - x.start]) })
    ums.push(await shot('ums-4', null))
    // what is heard after that: the same pieces of the sound, one after the other
    const cut = clips.map(([from, len], k) => `[0:a]atrim=${from}:${from + len},asetpts=PTS-STARTPTS,afade=t=in:d=0.006,afade=t=out:st=${Math.max(0, len - 0.006)}:d=0.006[p${k}]`)
    ff('-i', path.join(work, 'film.mp4'), '-vn', '-ac', '1', '-b:a', '64k', path.join(OUT, 'ums-before.mp3'))
    ff('-i', path.join(work, 'film.mp4'), '-filter_complex', `${cut.join(';')};${clips.map((_, k) => `[p${k}]`).join('')}concat=n=${clips.length}:v=0:a=1[o]`, '-map', '[o]', '-ac', '1', '-b:a', '64k', path.join(OUT, 'ums-after.mp3'))
    scenes.ums = { scenes: ums, words, clips }
  } catch (e) {
    console.error(e)
  } finally {
    fs.writeFileSync(path.join(OUT, 'scenes.json'), JSON.stringify(scenes, null, 1))
    app.process().kill()
    await sleep(800)
    fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
  }
  console.log(JSON.stringify(scenes).slice(0, 900))
  process.exit(0)
})().catch((e) => { console.error(e); process.exit(1) })
