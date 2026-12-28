'use strict'
// Taking the background noise out: a voice with a TV and a hum behind it. The noise has to be gone where nobody speaks, the voice as loud as it was, the file
// itself unchanged, and one switch has to bring everything back.
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { spawnSync } = require('node:child_process')

async function noiseSuite(o) {
  const { micEnabled, systemAudio, autoZoom, clickRings, keepProjects } = await o.main.evaluate(() => window.api.getSettings())
  await o.setSettings(o.main, { micEnabled: false, systemAudio: false, autoZoom: false, clickRings: false, keepProjects: false })
  try {
    await noiseSuiteInner(o)
  } finally {
    await o.setSettings(o.main, { micEnabled, systemAudio, autoZoom, clickRings, keepProjects }).catch(() => undefined)
  }
}

async function noiseSuiteInner({ app, main, userData, outDir, isWin, check, log, sleep, shot, record, save, answerPicker, FFMPEG, ROOT }) {
  log('--- taking the background noise out ---')
  const ff = (args) => {
    const r = spawnSync(FFMPEG, ['-hide_banner', '-v', 'error', '-y', ...args], { maxBuffer: 1 << 28 })
    if (r.status) throw new Error(String(r.stderr).slice(0, 400))
    return r.stdout
  }
  fs.mkdirSync(outDir, { recursive: true })
  // 3 s with only the TV, 11 s of speech with the TV behind it, 3 s with only the TV (for a moment as loud as the person: only by its voice it can be told that
  // it is somebody else); and a hum all the time
  const film = path.join(outDir, 'noisy.mp4')
  ff(['-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=17', '-i', path.join(ROOT, 'test', 'fixtures', 'jfk.wav'), '-i', path.join(ROOT, 'test', 'fixtures', 'ums.flac'), '-f', 'lavfi', '-i', 'sine=f=100:d=17:r=48000,volume=-34dB',
    '-filter_complex', "[1:a]aresample=48000,volume=-3dB,adelay=3000|3000,apad=whole_dur=17[v];[2:a]aresample=48000,volume='if(between(t,14.4,15.6),0.5,0.112)':eval=frame,atrim=duration=17[t];[v][t][3:a]amix=inputs=3:normalize=0,atrim=duration=17,pan=stereo|c0=c0|c1=c0[a]",
    '-map', '0:v', '-map', '[a]', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', film])
  const levels = (file) => {
    const b = ff(['-i', file, '-vn', '-ac', '1', '-ar', '16000', '-f', 's16le', '-'])
    const x = new Int16Array(b.buffer.slice(b.byteOffset, b.byteOffset + (b.length & ~1)))
    const db = (from, to) => {
      let e = 0
      for (let i = Math.round(from * 16000); i < Math.min(x.length, to * 16000); i++) e += x[i] * x[i]
      return Math.round(10 * Math.log10(e / ((to - from) * 16000) + 1) * 10) / 10
    }
    return { before: db(0.4, 2.6), voice: db(3.3, 13.5), after: db(14.6, 16.6), seconds: x.length / 16000 }
  }
  const was = levels(film)

  const { editor } = await record(app, main, 'noise', { seconds: 3 })
  await editor.click('#tool-media')
  await answerPicker(app, [film])
  await editor.click('#add-media')
  await editor.waitForFunction(() => window.__editor.store.project.clips.length === 2, null, { timeout: 30000 })
  // only the film is left, from the beginning
  const media = await editor.evaluate(() => {
    const s = window.__editor.store
    const film = s.project.clips.find((c) => c.kind === 'video')
    s.edit((p) => ({ ...p, clips: [{ ...film, start: 0 }] }))
    return film.media
  })
  await editor.click('#tool-music')
  await editor.waitForSelector('#noise-on', { timeout: 10000 })
  check('Background noise: the switch is at the top of the Audio tool, and off', !(await editor.isChecked('#noise-on')) && (await editor.isVisible('#noise-section')) && /Your recording itself is not changed/.test(await editor.textContent('#noise-section')))
  const state = () => editor.evaluate((m) => {
    const { store: s, player } = window.__editor
    const src = [...player.sounds.values()].map((a) => decodeURIComponent(a.src))
    const film = [...document.querySelectorAll('#stage video')].map((v) => v.muted)
    return { clean: s.project.clean?.[m] ?? null, src, film, bare: s.bare, past: s.past?.length }
  }, media)
  const pending = path.join(userData, 'pending')
  const added = () => fs.readdirSync(pending, { recursive: true }).map(String).filter((f) => /m\d+\.mp4$/.test(f))
  const print = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')
  await sleep(1500)
  const kept = added().map((f) => [f, print(path.join(pending, f))])

  // a transcript in which the TV was written down too
  await editor.evaluate((m) => {
    const line = (id, words) => ({ id, start: words[0][1], end: words[words.length - 1][2], text: words.map(([w]) => w).join(' '), words: words.map(([w, a, b]) => ({ w, a, b })) })
    window.__editor.store.edit((p) => ({ ...p, transcripts: { [m]: { media: m, language: 'en', made: 1, by: 'small+sounds2', segments: [
      line('tv', [['So', 0.5, 0.78], ['real', 2.29, 2.56], ['easy.', 2.56, 2.9]]), line('me', [['fellow', 4.3, 4.7], ['Americans', 4.7, 5.3], ['your', 8.6, 8.8], ['country.', 8.8, 9.3]])] } } }))
  }, media)
  const written = () => editor.evaluate((m) => window.__editor.store.project.transcripts[m].segments.map((s) => s.text).filter(Boolean).join(' | '), media)

  // stopped halfway: as if nothing had happened
  await editor.click('#noise-on')
  await editor.waitForSelector('#noise-stop', { timeout: 15000 })
  await editor.click('#noise-stop')
  await editor.waitForFunction(() => !document.querySelector('#noise-stop'), null, { timeout: 15000 })
  check('Background noise: Stop leaves everything as it was', !(await state()).clean && !(await editor.isChecked('#noise-on')), JSON.stringify(await state()))

  await editor.click('#noise-on')
  const working = await editor.waitForSelector('#noise-stop', { timeout: 15000 }).then(() => editor.textContent('#noise-section'), () => '')
  await editor.waitForFunction((m) => !!window.__editor.store.project.clean?.[m], media, { timeout: 120000 })
  await sleep(500)
  check('Background noise: while it is taken out a bar tells how far it is', /Cleaning the sound… \d+%/.test(working), working)
  const told = await editor.evaluate(() => document.body.innerText)
  const on = await state()
  await shot(editor, 'noise')
  check('Background noise: it tells that other voices were taken out, and what to do when they should be heard', /\d+ seconds of other voices behind you[^.]*\. Should they be heard\?/.test(told), (/The background noise is taken out[^\n]*/.exec(told) ?? ['nothing'])[0])
  check('Background noise: then the cleaned sound is played, and the film’s own is off', on.src.some((x) => x.includes(`clean-${media}-normal-one`)) && on.film.every(Boolean), JSON.stringify(on))
  check('Background noise: what the TV said is out of the transcript too, and every word of the person is still there', (await written()) === 'fellow Americans your country.' && /their words are out of the transcript too/.test(told), await written())
  check('Background noise: the files themselves have not changed', kept.length > 0 && kept.every(([f, h]) => print(path.join(pending, f)) === h), kept.map(([f]) => f).join(', '))
  // to compare, also while it plays
  await editor.evaluate(() => { window.__editor.store.seek(4); window.__editor.store.setPlaying(true) })
  await sleep(1200)
  const heard = () => editor.evaluate(() => {
    const loud = (e) => !e.paused && !e.muted && e.volume > 0.01
    return { film: [...document.querySelectorAll('#stage video')].some(loud), cleaned: [...window.__editor.player.sounds.values()].some(loud), t: window.__editor.store.playhead }
  })
  const h1 = await heard()
  await editor.click('#noise-compare')
  await sleep(700)
  const h2 = await heard()
  await editor.click('#noise-compare')
  await sleep(700)
  const h3 = await heard()
  await editor.evaluate(() => window.__editor.store.setPlaying(false))
  check('Background noise: “Hear it without” plays the sound as it was, and back, while it goes on playing', h1.cleaned && !h1.film && h2.film && !h2.cleaned && h3.cleaned && !h3.film && h3.t > h1.t + 1, JSON.stringify([h1, h2, h3]))

  // switched off, and back on (which takes no time: the copy is there)
  await editor.click('#noise-on')
  await sleep(300)
  const off = await state()
  check('Background noise: switched off, everything is as it was recorded', !off.clean && off.film.some((m) => !m), JSON.stringify(off))
  check('Background noise: and the words of the TV are back in the transcript', (await written()) === 'So real easy. | fellow Americans your country.', await written())
  const t0 = Date.now()
  await editor.click('#noise-on')
  await editor.waitForFunction((m) => !!window.__editor.store.project.clean?.[m], media, { timeout: 30000 })
  check('Background noise: and on again at once', Date.now() - t0 < 4000, `${Date.now() - t0} ms`)

  // closed and opened again: it is still taken out
  await editor.evaluate(() => { window.__before = true })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('editor.html')).webContents.reload())
  await editor.waitForFunction(() => !window.__before && !!window.__editor?.store?.project, null, { timeout: 30000 })
  // (a long video: what is at its end is in sight as well, and one can still go closer)
  const line = () => editor.evaluate(() => { const b = document.getElementById('tl-scroll'); return { px: window.__editor.store.pxPerSec, room: b.clientWidth, wide: b.scrollWidth, slider: Number(document.getElementById('tl-zoom').value) } })
  const all = await line()
  await editor.evaluate(() => { const z = document.getElementById('tl-zoom'); z.value = '60'; z.dispatchEvent(new Event('input')) })
  const near = await line()
  check('Timeline: the whole video is in sight when it is opened, and the slider goes closer', all.wide <= all.room + 1 && near.px > all.px * 1.5 && near.slider === 60 && near.wide > near.room, JSON.stringify({ all, near }))
  await editor.click('#tool-music')
  await editor.waitForSelector('#noise-on', { timeout: 10000 })
  await sleep(600)
  const again = await state()
  check('Background noise: after closing and opening the video again it is still taken out', !!again.clean && again.src.some((x) => x.includes(`clean-${media}-normal-one`)) && again.film.every(Boolean) && (await editor.isChecked('#noise-on')), JSON.stringify(again))

  if (!isWin) {
    // written down when the TV is already taken out (here by the stand-in for the engine: it says something every 2.8 s, from the beginning to the end)
    await editor.click('#tool-transcript')
    await editor.waitForSelector('#tr-sources-fold', { timeout: 15000 })
    if ((await editor.getAttribute('#tr-sources-fold', 'aria-expanded')) === 'false') await editor.click('#tr-sources-fold')
    await editor.click(`#tr-src-${media} [data-act="transcribe"]`)
    await editor.waitForFunction((m) => (window.__editor.store.project.transcripts?.[m]?.made ?? 0) > 1, media, { timeout: 60000 })
    await sleep(500)
    const shown = await editor.evaluate(() => document.getElementById('tr-lines').textContent)
    check('Background noise: a sound that is written down after that has no words of the TV either', /press/.test(shown) && /save/.test(shown) && !/Hello|welcome|thank/.test(shown), shown)
  }

  const out = await save(app, editor, 'Without noise')
  const is = levels(out)
  const say = JSON.stringify({ was, is })
  check('Background noise: in the saved video the TV is gone where nobody speaks', is.before < was.before - 18 && is.after < was.after - 18, say)
  check('Background noise: the voice is as loud as it was', Math.abs(is.voice - was.voice) < 1.2, say)
  check('Background noise: the saved video is as long as before', Math.abs(is.seconds - was.seconds) < 0.15, say)
}

module.exports = { noiseSuite }
