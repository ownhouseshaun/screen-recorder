'use strict'
// Everything with words: taking out the "ums", cutting by words, captions.
const fs = require('node:fs')
const path = require('node:path')
const { open, lesson, ff, sleep, run, OUT } = require('./lib.cjs')
run(async () => {
  const s = await open({ settings: { micEnabled: true, systemAudio: true } })
  try {
    const ed = await s.editor()
    const DRAWER = ['#rail', '#drawer']
    const ums = lesson('ums')
    await ums.shot(ed, { at: '#tool-transcript', see: DRAWER })
    await ed.click('#tool-transcript')
    await ed.waitForSelector('[data-act="transcribe"]:not([disabled])')
    await ums.shot(ed, { at: '[data-act="transcribe"]', see: DRAWER })
    await ed.click('[data-act="transcribe"]')
    await ed.waitForSelector('#cut-ums', { timeout: 200000 })
    await sleep(600)
    const project = () => ed.evaluate(() => JSON.stringify(window.__editor.store.project))
    const written = await project()
    const words = JSON.parse(written).transcripts
    const all = Object.values(words)[0].segments.flatMap((x) => x.words ?? []).map((w) => [w.w, w.a, w.b, !!w.um])
    await ums.shot(ed, { at: '#cut-ums', see: DRAWER })
    await ed.click('#cut-ums')
    await sleep(700)
    const clips = await ed.evaluate(() => { const st = window.__editor.store, c = st.project.clips; return c.map((x, i) => [x.in, (c[i + 1]?.start ?? st.duration) - x.start]) })
    await ums.shot(ed, { see: ['.main, .editor, body'] })
    // what is heard after that: the same pieces of the sound, one after the other
    const film = path.join(s.work, 'film.mp4')
    const cut = clips.map(([from, len], k) => `[0:a]atrim=${from}:${from + len},asetpts=PTS-STARTPTS,afade=t=in:d=0.006,afade=t=out:st=${Math.max(0, len - 0.006)}:d=0.006[p${k}]`)
    ff('-i', film, '-vn', '-ac', '1', '-b:a', '64k', path.join(OUT, 'ums-before.mp3'))
    ff('-i', film, '-filter_complex', `${cut.join(';')};${clips.map((_, k) => `[p${k}]`).join('')}concat=n=${clips.length}:v=0:a=1[o]`, '-map', '[o]', '-ac', '1', '-b:a', '64k', path.join(OUT, 'ums-after.mp3'))
    fs.writeFileSync(path.join(OUT, 'ums-sound.json'), JSON.stringify({ words: all, clips }))

    const reset = async () => { await ed.evaluate((p) => { const st = window.__editor.store; st.edit(() => JSON.parse(p)); st.select(null); st.seek(0) }, written); await sleep(600) }
    await reset()
    const cutw = lesson('words')
    const wordAt = async (text) => { const b = await ed.locator('#tr-lines .w', { hasText: text }).first().boundingBox(); return [b.x, b.y, b.width, b.height] }
    await ed.evaluate(() => document.getElementById('tr-lines').scrollIntoView({ block: 'center' }))
    await sleep(300)
    const [a, b] = [await wordAt(/^more$/), await wordAt(/^importantly,?$/)]
    await cutw.shot(ed, { at: a, to: b, see: DRAWER })
    await ed.mouse.move(a[0] + 4, a[1] + a[3] / 2)
    await ed.mouse.down()
    await ed.mouse.move(b[0] + b[2] / 2, b[1] + b[3] / 2, { steps: 6 })
    await ed.mouse.up()
    await ed.waitForSelector('#cut-words')
    await cutw.shot(ed, { at: '#cut-words', see: DRAWER })
    await ed.click('#cut-words')
    await ed.waitForSelector('#ask-audio')
    await cutw.shot(ed, { at: '#ask-audio', see: ['#ask-words > *'] })
    await ed.click('#ask-audio')
    await sleep(700)
    await cutw.shot(ed, { see: [...DRAWER, '#timeline'] })

    await reset()
    const caps = lesson('captions')
    await ed.evaluate(() => document.getElementById('tr-captions').scrollIntoView({ block: 'center' }))
    await sleep(300)
    await caps.shot(ed, { at: '#tr-captions', see: DRAWER })
    await ed.click('#tr-captions')
    await sleep(500)
    await ed.evaluate(() => { const st = window.__editor.store; st.select(null); st.seek(11) })
    await sleep(700)
    await caps.shot(ed, { see: ['#stage', '#timeline'] })
  } finally {
    await s.close()
  }
})
