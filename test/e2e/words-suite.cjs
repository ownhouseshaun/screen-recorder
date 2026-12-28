'use strict'
// Cutting the video by its words. With the real speech engine (on Windows, or where E2E_WHISPER says it is) on slow speech with long "um"s: they are taken
// out, the video is saved, and the engine listens to what was saved. Without it a stand-in makes the words up.
const fs = require('node:fs')
const path = require('node:path')
const { startable } = require('./names-helper.cjs')
const { spawnSync } = require('node:child_process')

async function wordsSuite(o) {
  // (what comes after this part has to find the settings as they were)
  const { micEnabled, systemAudio, autoZoom, clickRings, keepProjects } = await o.main.evaluate(() => window.api.getSettings())
  await o.setSettings(o.main, { micEnabled: false, systemAudio: false, autoZoom: false, clickRings: false, keepProjects: false })
  try {
    await wordsSuiteInner(o)
  } finally {
    await o.setSettings(o.main, { micEnabled, systemAudio, autoZoom, clickRings, keepProjects }).catch(() => undefined)
  }
}

async function wordsSuiteInner({ app, main, userData, outDir, isWin, check, log, sleep, shot, record, save, setSettings, answerPicker, FFMPEG, ROOT }) {
  log('--- cutting by words ---')
  const real = isWin || !!process.env.E2E_WHISPER
  const { editor } = await record(app, main, 'words', { seconds: 28 })
  await editor.click('#tool-music')
  await answerPicker(app, [path.join(ROOT, 'test', 'fixtures', 'ums.flac')])
  await editor.click('#add-music')
  await editor.waitForFunction(() => window.__editor.store.project.sounds.length === 1, null, { timeout: 15000 })
  const media = await editor.evaluate(() => window.__editor.store.project.sounds[0].media)
  await editor.click('#tool-transcript')
  await editor.waitForSelector(`#tr-src-${media} [data-act="transcribe"]:not([disabled])`, { timeout: 15000 })
  await editor.click(`#tr-src-${media} [data-act="transcribe"]`)
  await editor.waitForFunction((m) => !!window.__editor.store.project.transcripts?.[m], media, { timeout: real ? 480000 : 60000 })
  await editor.waitForSelector('#tr-lines .w', { timeout: 10000 }).catch(() => undefined)
  const state = () => editor.evaluate(() => {
    const s = window.__editor.store
    return { words: [...document.querySelectorAll('#tr-lines .w')].map((w) => w.textContent), ums: [...document.querySelectorAll('#tr-lines .w.um')].length, d: s.duration, clips: s.project.clips.length, sounds: s.project.sounds.length, t: s.playhead }
  })
  const start = await state()
  await shot(editor, 'words')
  const least = real ? 4 : 1
  check('Words: every word is in the list, and the “ums” are marked', start.words.length > 12 && start.ums >= least && start.ums <= 7, JSON.stringify({ n: start.words.length, ums: start.ums, words: start.words.join(' ') }))

  if (real) {
    // every word where it is really said (found with the Montreal Forced Aligner)
    const true_ = [['so', 0.49, 0.78], ['real', 2.29, 2.56], ['easy', 2.56, 2.9], ['access', 2.9, 3.36], ['south', 4.02, 4.51], ['baltimore', 4.93, 5.59], ['airport', 7.7, 8.22], ['or', 8.34, 8.54], ['more', 8.54, 8.8], ['importantly', 8.8, 9.48], ['orioles', 10.08, 10.91], ['washington', 11.6, 12.18], ['this', 15.66, 16.15], ['year', 16.15, 16.44], ['been', 16.81, 17.34], ['hot', 17.65, 18.05], ['sunny', 20.14, 20.55], ['really', 21.62, 22.32], ['amazing', 24.13, 24.65]]
    const got = await editor.evaluate((m) => window.__editor.store.project.transcripts[m].segments.flatMap((s) => s.words ?? []).map((w) => [w.w.toLowerCase().replace(/[^a-z]/g, ''), w.a, w.b]), media)
    const off = true_.flatMap(([w, a, b]) => {
      const near = got.filter((g) => g[0] === w).sort((x, y) => Math.abs(x[1] - a) - Math.abs(y[1] - a))[0]
      return near ? [Math.abs(near[1] - a), Math.abs(near[2] - b)] : [9, 9]
    })
    const close = off.filter((x) => x <= 0.06).length / off.length
    check('Words: every word is where it is said, to a few hundredths of a second', close >= 0.8 && off.filter((x) => x <= 0.15).length / off.length >= 0.92, `${Math.round(close * 100)}% within 0.06 s; the worst ${[...off].sort((x, y) => y - x).slice(0, 4).map((x) => x.toFixed(2)).join(' ')}`)
  }

  // mark words with the mouse, look, change one's mind
  const word = (i) => editor.locator('#tr-lines .w').nth(i)
  await word(3).click()
  const one = await editor.evaluate(() => ({ on: document.querySelectorAll('.w.on').length, bar: document.getElementById('cut-bar').textContent }))
  check('Words: a click marks a word and goes to it, and says how much it is', one.on === 1 && /^1 word · [\d.]+ s/.test(one.bar) && (await state()).t > 0.3, JSON.stringify(one))
  const [a, b] = [await word(4).boundingBox(), await word(6).boundingBox()]
  await editor.mouse.move(a.x + 4, a.y + a.height / 2)
  await editor.mouse.down()
  await editor.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 })
  await editor.mouse.up()
  check('Words: dragging marks several', (await editor.locator('.w.on').count()) === 3, String(await editor.locator('.w.on').count()))
  await editor.keyboard.press('Escape')
  check('Words: Esc takes the marks away', (await editor.locator('.w.on').count()) === 0 && (await editor.isHidden('#cut-bar')))
  await editor.keyboard.press('Delete')
  check('Words: Delete with nothing marked deletes nothing', JSON.stringify((await state()).clips) === '1' && (await state()).d === start.d)

  // cut two words
  await word(4).click()
  await word(5).click({ modifiers: ['Shift'] })
  const marked = await editor.$$eval('.w.on', (w) => w.map((x) => x.textContent))
  await editor.keyboard.press('Delete')
  await editor.waitForSelector('#ask-words', { timeout: 5000 })
  const asked = await editor.textContent('#ask-words')
  await shot(editor, 'words-ask')
  check('Words: Delete asks first whether they go from the audio too, and does nothing yet', /Remove these 2 words from the audio too\?/.test(asked) && marked.every((w) => asked.includes(w)) && (await state()).d === start.d && (await state()).words.length === start.words.length, asked)
  await editor.keyboard.press('Escape')
  check('Words: Cancel (Esc) leaves everything as it was', (await editor.locator('#ask-words').count()) === 0 && (await state()).d === start.d && (await editor.locator('.w.on').count()) === 2)
  await editor.keyboard.press('Delete')
  await editor.click('#ask-text')
  await sleep(300)
  const only = await state()
  check('Words: “Only from the transcript” takes them out of the list; the video stays as it is', only.d === start.d && only.clips === 1 && only.words.length === start.words.length - 2, JSON.stringify({ before: start.d, after: only.d, words: only.words.join(' ').slice(0, 90) }))
  await editor.evaluate(() => window.__editor.store.undo())
  await sleep(300)
  await word(4).click()
  await word(5).click({ modifiers: ['Shift'] })
  await editor.click('#cut-words')
  await editor.keyboard.press('Enter')
  await sleep(400)
  const cut = await state()
  check('Words: “Yes” (or Enter) takes them out of the video too', marked.length === 2 && cut.words.length === start.words.length - 2 && cut.words.join(' ') === start.words.filter((_, i) => i !== 4 && i !== 5).join(' ') && cut.d < start.d - 0.1 && cut.clips === 2 && cut.sounds === 2, JSON.stringify({ marked, before: start.d, after: cut.d, clips: cut.clips, sounds: cut.sounds }))
  await editor.keyboard.press('Control+z')
  await sleep(300)
  check('Words: Undo brings them back', JSON.stringify((await state()).words) === JSON.stringify(start.words) && Math.abs((await state()).d - start.d) < 1e-6)

  // correcting changes what is written, not the video
  await editor.click('#tr-mode-correct')
  const text = editor.locator('#tr-lines .ln-text').first()
  const was = await text.textContent()
  check('Words: to correct them, the lines are shown as they are written: without the “ums”', !/\buh?m?\b/i.test(was.replace(/[,.]/g, ' ')), was)
  await text.click()
  await editor.keyboard.press('Control+End')
  await editor.keyboard.type(' indeed')
  await editor.keyboard.press('Enter')
  await sleep(300)
  await editor.click('#tr-mode-cut')
  const fixed = await state()
  check('Words: a corrected line has its new word in the list too, and the video has not changed', fixed.words.length === start.words.length + 1 && fixed.d === start.d && fixed.ums === start.ums, JSON.stringify(fixed.words.join(' ').slice(0, 160)))
  await editor.evaluate(() => window.__editor.store.undo())
  await sleep(300)

  // …but when a word is deleted from the text, it asks about the audio
  await editor.click('#tr-mode-correct')
  const line = editor.locator('#tr-lines .ln-text').first()
  const full = (await line.textContent()).split(' ')
  await line.click()
  await editor.keyboard.press('Control+a')
  await editor.keyboard.type([...full.slice(0, 1), ...full.slice(3)].join(' '))
  await editor.keyboard.press('Enter')
  await editor.waitForSelector('#ask-words', { timeout: 5000 })
  check('Words: deleting a word while fixing the spelling asks as well', (await state()).d === start.d, await editor.textContent('#ask-words'))
  await editor.click('#ask-audio')
  await sleep(500)
  await editor.click('#tr-mode-cut')
  const less = await state()
  check('Words: and with “Yes” they are out of the video too', less.d < start.d - 0.2 && less.words.filter((w) => !/^u[hm]+\W*$/i.test(w)).join(' ') === start.words.filter((w) => !/^u[hm]+\W*$/i.test(w)).filter((_, i) => i !== 1 && i !== 2).join(' '), JSON.stringify({ gone: full.slice(1, 3), before: start.d, after: less.d, words: less.words.join(' ').slice(0, 120) }))
  await editor.evaluate(() => window.__editor.store.undo())
  await sleep(300)
  check('Words: and one Undo brings it back', Math.abs((await state()).d - start.d) < 1e-6 && (await state()).words.length === start.words.length)

  // all the “ums”, then the long pause
  check('Words: the button says how many “ums” there are', new RegExp(start.ums === 1 ? 'the “um”' : `Take out ${start.ums} “ums”`).test(await editor.textContent('#cut-ums')), await editor.textContent('#cut-ums'))
  await editor.click('#cut-ums')
  await sleep(500)
  const clean = await state()
  check('Words: one press takes all of them out', clean.ums === 0 && clean.words.length === start.words.length - start.ums && clean.d < start.d - 0.15 * start.ums && (await editor.isDisabled('#cut-ums')), JSON.stringify({ before: start.d, after: clean.d, words: clean.words.join(' ') }))
  if (real) {
    check('Words: the long pause is found', /long pause/.test(await editor.textContent('#cut-pauses')) && (await editor.isEnabled('#cut-pauses')), await editor.textContent('#cut-pauses'))
    await editor.click('#cut-pauses')
    await sleep(500)
    const short = await state()
    check('Words: and shortened', short.d < clean.d - 1.2 && short.words.length === clean.words.length, JSON.stringify({ before: clean.d, after: short.d }))
  }
  const last = await state()
  await shot(editor, 'words-after')
  // plays through the cuts
  await editor.evaluate(() => { window.__editor.store.seek(0); window.__editor.store.setPlaying(true) })
  await sleep(4000)
  const played = (await state()).t
  await editor.evaluate(() => window.__editor.store.setPlaying(false))
  check('Words: the preview plays on through the cuts', played > 2.2 && played < 4.6, `${played.toFixed(2)} s in 4 s`)

  if (real) {
    // a recording that begins with a long silence: the engine used to make up words in it, or get stuck on it and miss what came after
    fs.mkdirSync(outDir, { recursive: true })
    const quiet = path.join(outDir, 'quiet.wav')
    spawnSync(FFMPEG, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'anullsrc=r=16000:cl=mono', '-i', path.join(ROOT, 'test', 'fixtures', 'jfk.wav'), '-filter_complex', '[0:a]atrim=duration=70[s];[1:a]aformat=sample_rates=16000:channel_layouts=mono[v];[s][v]concat=n=2:v=0:a=1[a]', '-map', '[a]', quiet])
    await editor.click('#tool-music')
    await answerPicker(app, [quiet])
    await editor.click('#add-music')
    await editor.waitForFunction((m) => window.__editor.store.project.sounds.some((x) => x.media !== m), media, { timeout: 15000 })
    const second = await editor.evaluate((m) => window.__editor.store.project.sounds.find((x) => x.media !== m)?.media, media)
    await editor.click('#tool-transcript')
    // (once there is a transcript, the list of what can be transcribed is folded away)
    await editor.waitForSelector('#tr-sources-fold', { timeout: 15000 })
    const folded = (await editor.getAttribute('#tr-sources-fold', 'aria-expanded')) === 'false'
    if (folded) await editor.click('#tr-sources-fold')
    await editor.waitForSelector(`#tr-src-${second} [data-act="transcribe"]:not([disabled])`, { timeout: 15000 })
    const began = Date.now()
    await editor.click(`#tr-src-${second} [data-act="transcribe"]`)
    await editor.waitForFunction((m) => !!window.__editor.store.project.transcripts?.[m], second, { timeout: 480000 })
    const got = await editor.evaluate((m) => window.__editor.store.project.transcripts[m].segments.flatMap((x) => x.words ?? []).map((w) => [w.w, w.a, w.b]), second)
    const at = got.find(([w]) => /americans/i.test(w))
    check('Words: after a long silence every word is still written down, at the right moment, and none is made up', got.length >= 20 && got.length <= 26 && !!at && Math.abs(at[1] - 71.6) < 0.5 && got[0][1] > 70, `${Math.round((Date.now() - began) / 1000)} s: ${got.map(([w, a]) => `${w}[${a.toFixed(1)}]`).join(' ')}`)
    if (folded) await editor.evaluate(() => document.getElementById('tr-sources-fold')?.click())
    for (let i = 0; i < 6 && (await state()).sounds !== last.sounds; i++) await editor.evaluate(() => window.__editor.store.undo())
    check('Words: without that sound it is as it was', (await state()).sounds === last.sounds && Math.abs((await state()).d - last.d) < 1e-6 && (await state()).clips === last.clips, JSON.stringify([await state(), last].map(({ d, clips, sounds }) => ({ d, clips, sounds }))))
  }
  const out = await save(app, editor, 'Words video')
  const said = spawnSync(FFMPEG, ['-hide_banner', '-i', out], { encoding: 'utf8' }).stderr
  const m = /Duration: (\d+):(\d+):([\d.]+)/.exec(said)
  check('Words: the saved video is as long as the edit', !!m && Math.abs(Number(m[2]) * 60 + Number(m[3]) - last.d) < 0.15, `${m?.[0]} for ${last.d.toFixed(2)} s`)
  if (!real) return
  // what does the engine hear in the saved video?
  const exe = process.env.E2E_WHISPER || startable(await app.evaluate(({ app: x }) => (x.isPackaged ? `${process.resourcesPath}\\whisper\\whisper-cli.exe` : `${x.getAppPath()}\\resources\\whisper\\win\\whisper-cli.exe`)))
  // (the speech program doesn't understand special signs in a path, so it gets none: see run() in transcribe.ts)
  const models = path.join(userData, 'models')
  const wav = path.join(models, 'words.wav')
  spawnSync(FFMPEG, ['-v', 'error', '-y', '-i', out, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', wav])
  const r = spawnSync(exe, ['-m', 'ggml-small-q5_1.bin', '-f', 'words.wav', '-l', 'en', '-ng', '-nt', '-np', '--prompt', 'Um, so, uh, I was like, um, you know, uh, hmm, let me think... Uh, okay, um.'], { cwd: models, encoding: 'utf8', timeout: 240000, windowsHide: true })
  const heard = r.stdout.toLowerCase().replace(/[^a-z' ]+/g, ' ').split(' ').filter(Boolean)
  const ums = heard.filter((w) => /^(u+h+m*|u+m+)$/.test(w)).length
  const want = ['easy', 'access', 'from', 'south', 'baltimore', 'airport', 'importantly', 'washington', 'year', 'been', 'hot', 'sunny', 'really', 'quite', 'amazing']
  const missing = want.filter((w) => !heard.includes(w))
  check('Words: listening to the saved video: the “ums” are gone, the words are all there', ums === 0 && missing.length <= 1, `${ums} ums, missing: ${missing.join(' ') || 'none'} — ${r.stdout.replace(/\s+/g, ' ').trim()}`)
}

module.exports = { wordsSuite }
