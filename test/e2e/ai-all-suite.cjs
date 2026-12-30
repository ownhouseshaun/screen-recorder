'use strict'
// Ask AI for everything a person can do by hand, and for new pictures: used the way a person uses it, against a pretend AI service on this computer.
const fs = require('node:fs')
const path = require('node:path')
const { fakeService } = require('./ai-settings-suite.cjs')

const near = (a, b, tol) => Math.abs(a - b) <= tol

async function aiAllSuite({ app, main, editor, check, shot, sleep, info, save, ff, userData, answerPicker, FFMPEG }) {
  const dir = fs.mkdtempSync(path.join(userData, 'ai-all-'))
  const make = (name, args) => {
    const f = path.join(dir, name)
    ff([...args, f])
    return f
  }
  // two pictures the service "draws": one magenta, one green; and a song of the person's own
  const drawn = ['0xff00ff', '0x00ff00'].map((c, i) => fs.readFileSync(make(`drawn${i}.png`, ['-f', 'lavfi', '-i', `color=${c}:s=1536x864`, '-frames:v', '1'])))
  const song = make('My song.wav', ['-f', 'lavfi', '-i', 'sine=frequency=300:duration=4'])
  const logo = make('My logo.png', ['-f', 'lavfi', '-i', 'color=0x00ffff:s=300x150', '-frames:v', '1'])

  const plans = {
    'a rocket': { steps: [{ op: 'picture', prompt: 'A rocket taking off, flat colours', at: 'start', seconds: 3, size: 'full' }, { op: 'cut', from: 0, to: 1 }] },
    'a small star': { steps: [{ op: 'picture', prompt: 'A star', at: 2, seconds: 2, size: 'small', width: 30, spot: 'top-right' }] },
    music: { steps: [{ op: 'music', volume: 30, quieter: false }, { op: 'add', name: 'your logo', at: 0, seconds: 4, size: 'small', width: 20, spot: 'top-left', over: true }] },
    lots: {
      steps: [
        { op: 'freeze', at: 3, seconds: 2 }, { op: 'speed', from: 4, to: 6, speed: 2 }, { op: 'background', preset: 'ocean' }, { op: 'fade', of: 'video', in: 0.5, out: 0.5 }, { op: 'comment', text: 'Psst', at: 1, seconds: 2, style: 'note', spot: 'top-right' }, { op: 'noise' }
      ]
    },
    'change it': { steps: [{ op: 'change', of: 'M1', text: 'Changed', color: '#0000ff', spot: 'bottom-left' }, { op: 'background', none: true }, { op: 'noise', on: false }] },
    'take it away': { steps: [{ op: 'remove', of: ['comments', 'pictures'] }] },
    'words please': { steps: [{ op: 'captions', where: 'top', color: 'yellow' }] },
    'the end': { steps: [{ op: 'picture', prompt: 'A sunset', at: 'start', seconds: 2 }, { op: 'add', name: 'your logo', at: 0, seconds: 9, size: 'small', width: 20, spot: 'top-left', over: true }, { op: 'background', preset: 'ocean' }] },
    upright: { steps: [{ op: 'open', what: 'upright' }, { op: 'volume', of: 'P1', level: 80 }] }
  }
  let refuse = 0
  let slow = 0
  const ai = await fakeService((asked) => ({ plan: { summary: '', cannot: [], ...(plans[asked] ?? { steps: [] }) } }), () => {
    if (refuse-- > 0) return { status: 400, body: { error: { message: 'Your request was rejected by the safety system.' } } }
    return { png: drawn[pictures() % 2 ? 0 : 1], wait: slow }
  })
  const pictures = () => ai.seen.filter((x) => x.url === '/v1/images/generations').length
  const store = (fn, arg) => editor.evaluate(fn, arg)
  const state = () => store(() => {
    const s = window.__editor.store
    return {
      d: s.duration, json: JSON.stringify(s.project), crop: s.project.crop, backdrop: s.project.backdrop ?? null, clean: s.project.clean ?? null,
      clips: s.project.clips.map((c) => ({ kind: c.kind, start: c.start, len: (c.out - c.in) / c.speed, speed: c.speed, name: c.name, w: c.box.w, x: c.box.x, frozen: !!c.frozen, volume: c.volume })).sort((a, b) => a.start - b.start),
      sounds: s.project.sounds.map((x) => ({ name: x.name, volume: x.volume, loop: x.loop, length: x.length, duck: x.duck })),
      overlays: s.project.overlays.map((o) => ({ kind: o.kind, text: o.text ?? '', color: o.color ?? '', x: o.x, y: o.y, caption: !!o.caption }))
    }
  })
  const text = (sel) => editor.textContent(sel)
  const ask = async (what, done = '#ai-plan, #ai-error') => {
    await editor.fill('#ai-request', what)
    await editor.click('#ai-ask')
    await editor.waitForSelector(done, { timeout: 20000 })
    await sleep(150)
  }
  const apply = async () => {
    await editor.click('#ai-apply')
    await editor.waitForSelector('#ai-done', { timeout: 120000 })
  }
  const undo = async () => {
    await editor.click('#ai-undo')
    await sleep(150)
    if (await editor.locator('#ai-skip').count()) await editor.click('#ai-skip')
  }
  /** The colour in the middle (or anywhere) of a frame of a file. */
  const pixel = (file, t, x = 0.5, y = 0.5) => {
    const raw = require('node:child_process').execFileSync(FFMPEG, ['-v', 'error', '-ss', String(t), '-i', file, '-frames:v', '1', '-vf', `crop=2:2:iw*${x}:ih*${y},format=rgb24`, '-f', 'rawvideo', '-'])
    return [...raw.subarray(0, 3)]
  }
  const like = (c, r, g, b) => near(c[0], r, 45) && near(c[1], g, 45) && near(c[2], b, 45)
  try {
    await main.evaluate((url) => window.api.setSettings({ aiEnabled: true, aiProvider: 'custom', aiBaseUrl: url, aiModels: { custom: 'm' }, aiPictureModels: {} }), ai.url)
    await editor.click('#tool-ai')
    await editor.waitForSelector('#ai-ask', { timeout: 8000 })
    const start = await state()

    // ---- without anybody who makes pictures ----
    await ask('a rocket')
    check('AI pictures: when the service can’t make them, the step says what to do, and there is no button', (await editor.isDisabled('#ai-s1')) && (await editor.locator('#ai-make-s1').count()) === 0 && /Type the name of a model|save a key for OpenAI/.test(await text('.plan-step.off')), await text('.plan-step.off'))
    await editor.click('#ai-skip')
    await main.evaluate(() => window.api.setSettings({ aiPictureModels: { custom: 'drawer-1' } }))
    await sleep(500)

    // ---- a new picture ----
    await ask('a rocket')
    check('AI pictures: a plan with a picture makes none by itself: it has a button, and says who charges for it', (await editor.isVisible('#ai-make-s1')) && (await editor.isDisabled('#ai-s1')) && pictures() === 0 && /charges your account/.test(await text('.plan-step.off')) && (await text('#ai-apply')) === 'Apply 1')
    await shot(editor, 'ask-ai-picture-button')
    refuse = 1
    await editor.click('#ai-make-s1')
    await editor.waitForSelector('#ai-failed-s1', { timeout: 20000 })
    check('AI pictures: a picture that is refused is explained, and can be tried again', /declined to make this picture/.test(await text('#ai-failed-s1')) && (await editor.isEnabled('#ai-make-s1')))
    await editor.click('#ai-make-s1')
    await editor.waitForSelector('.plan-picture', { timeout: 20000 })
    const asked = ai.seen.filter((x) => x.url === '/v1/images/generations').pop()
    check('AI pictures: only the description is sent, with the shape of the video', JSON.parse(asked.body).prompt === 'A rocket taking off, flat colours' && JSON.parse(asked.body).model === 'drawer-1' && asked.body.length < 200, asked.body)
    check('AI pictures: the picture is shown in the plan and on the video, and is ticked', (await editor.isChecked('#ai-s1')) && (await editor.isVisible('.ghost-picture')) && (await state()).json === start.json, `ghost ${await editor.isVisible('.ghost-picture')}`)
    await shot(editor, 'ask-ai-picture-made')
    const first = await editor.getAttribute('.plan-picture', 'src')
    await editor.click('#ai-make-s1')
    await editor.waitForFunction((was) => document.querySelector('.plan-picture')?.getAttribute('src') !== was, first, { timeout: 20000 })
    check('AI pictures: another one can be made', pictures() === 3)
    const promised = await text('#ai-length')
    await apply()
    let s = await state()
    check('AI pictures: Apply puts it in at the start, and the rest comes later', near(s.d, start.d - 1 + 3, 0.1) && s.clips[0].kind === 'image' && s.clips[0].start === 0 && near(s.clips[0].len, 3, 0.05) && /AI picture: A rocket/.test(s.clips[0].name), `${promised}; ${s.d.toFixed(2)}s; ${JSON.stringify(s.clips[0])}`)
    await undo()
    check('AI pictures: one Undo takes it all back', (await state()).json === start.json)

    // ---- stopping while it draws ----
    await ask('a small star')
    slow = 4000
    await editor.click('#ai-make-s1')
    await editor.waitForSelector('#ai-getting-s1')
    check('AI pictures: while it draws nothing else can be pressed by accident', (await editor.isDisabled('#ai-apply')) && (await editor.isDisabled('#ai-ask')))
    await editor.click('#ai-getting-stop-s1')
    await sleep(300)
    slow = 0
    check('AI pictures: Stop stops it, and it can be asked for again', (await editor.isEnabled('#ai-make-s1')) && (await editor.locator('.plan-picture').count()) === 0)
    await editor.click('#ai-make-s1')
    await editor.waitForSelector('.plan-picture', { timeout: 20000 })
    await apply()
    s = await state()
    const star = s.clips.find((c) => c.kind === 'image')
    check('AI pictures: a small one lies over the video, where it was asked for, and nothing gets longer', near(s.d, start.d, 0.05) && star && near(star.w, 0.3, 0.001) && star.x > 0.6 && near(star.start, 2, 0.05), JSON.stringify(star))
    const kept = await store(() => window.__editor.store.project.clips.find((c) => c.kind === 'image').media)

    // ---- files of the person's own ----
    await ask('music')
    check('AI everything: music and a logo that are not there yet can be chosen right in the plan', (await editor.isVisible('#ai-pick-s1')) && (await editor.isVisible('#ai-pick-s2')) && (await editor.isDisabled('#ai-apply')))
    await answerPicker(app, [song])
    await editor.click('#ai-pick-s1')
    await editor.waitForFunction(() => document.getElementById('ai-s1').checked, null, { timeout: 15000 })
    await answerPicker(app, [logo])
    await editor.click('#ai-pick-s2')
    await editor.waitForFunction(() => document.getElementById('ai-s2').checked, null, { timeout: 15000 })
    await apply()
    s = await state()
    check('AI everything: the music lies under the whole video, and the logo in its corner', s.sounds.length === 1 && /My song/.test(s.sounds[0].name) && s.sounds[0].volume === 0.3 && s.sounds[0].loop && near(s.sounds[0].length, s.d, 0.1) && s.clips.some((c) => /My logo/.test(c.name) && near(c.w, 0.2, 0.001) && c.x < 0.1), JSON.stringify([s.sounds, s.clips.map((c) => c.name)]))
    check('AI everything: the next question knows the names of what was added', await (async () => {
      await ask('nothing at all', '#ai-plan')
      const sent = ai.seen[ai.seen.length - 1].body
      await editor.click('#ai-skip')
      return /F\d+ \\"My song\.wav\\"/.test(sent) && /S1 \\"My song/.test(sent) && !sent.includes(dir.replace(/\\/g, '\\\\'))
    })())

    // ---- a lot at once ----
    const before = await state()
    await ask('lots')
    check('AI everything: six different things in one plan, and nothing has changed yet', (await editor.locator('.plan-step input:checked').count()) === 6 && (await state()).json === before.json, await text('#ai-plan'))
    await shot(editor, 'ask-ai-lots')
    const length = await text('#ai-length')
    await apply()
    s = await state()
    // + 2 s of still, and 2 s that now take 1
    check('AI everything: the picture is held, a part goes faster, and the length is what was promised', near(s.d, before.d + 2 - 1, 0.15) && s.clips.some((c) => c.frozen && near(c.start, 3, 0.1) && near(c.len, 2, 0.05)) && s.clips.some((c) => c.kind === 'recording' && c.speed === 2 && near(c.start, 6, 0.1)), `${length}; ${before.d.toFixed(2)} → ${s.d.toFixed(2)}`)
    check('AI everything: background, note and quiet sound are there', s.backdrop?.colors[0] === '#2193b0' && s.overlays.some((o) => o.kind === 'note' && o.text === 'Psst' && o.x > 0.5) && !!s.clean && Object.keys(s.clean).length > 0, JSON.stringify([s.backdrop, s.clean, s.overlays.map((o) => [o.kind, o.text, o.x]), await text('#ai-done')]))
    // (with E2E_OFTEN: the noise is taken out that many times, each time anew, to find out what now and then goes wrong)
    if (process.env.E2E_OFTEN) {
      const wrong = []
      for (let i = 0; i < Number(process.env.E2E_OFTEN); i++) {
        for (const f of fs.readdirSync(path.join(userData, 'pending'), { recursive: true }).map(String).filter((x) => /clean-.*\.flac$/.test(x))) fs.rmSync(path.join(userData, 'pending', f), { force: true, maxRetries: 20, retryDelay: 50 })
        const r = await editor.evaluate(() => window.editor.cleanSound({ media: window.__editor.store.media.has('recording-mic') ? 'recording-mic' : 'recording', how: { level: 'normal', others: true }, words: [] }))
        if (!r.ok) wrong.push(`${i}: ${r.error}`)
      }
      check(`AI everything: the noise is taken out ${process.env.E2E_OFTEN} times, every time`, !wrong.length, wrong.join(' | '))
    }
    await shot(editor, 'ask-ai-lots-done')
    // ---- changing and removing what is there ----
    await ask('change it')
    await apply()
    s = await state()
    check('AI everything: what is there is changed: words, colour and place; the background goes, and the noise comes back', !Object.keys(s.clean ?? {}).length && s.overlays.some((o) => o.text === 'Changed' && o.color === '#0000ff' && o.x < 0.2 && o.y > 0.6) && !s.backdrop, JSON.stringify(s.overlays))
    await ask('take it away')
    await apply()
    s = await state()
    check('AI everything: comments and pictures are removed, nothing else', s.overlays.length === 0 && !s.clips.some((c) => c.kind === 'image' && !c.frozen) && s.sounds.length === 1 && near(s.d, before.d + 1, 0.15), JSON.stringify(s.clips.map((c) => c.name)))
    await sleep(1800) // (the edit is written down a moment after the last change)
    const notes = fs.readdirSync(path.join(userData, 'pending'), { recursive: true }).map(String).filter((f) => f.endsWith('.json')).map((f) => fs.readFileSync(path.join(userData, 'pending', f), 'utf8')).filter((t) => t.includes('"media"') && t.includes(`"${kept}"`))
    const files = notes.length ? JSON.parse(notes[0]).media : []
    check('AI pictures: a picture that was paid for is kept with the recording, also when it isn’t used', files.some((m) => m.info.id === kept && m.file === `${kept}.png`), JSON.stringify(files.map((m) => m.file)))

    // ---- the words, when there are none yet ----
    await ask('words please')
    const button = editor.locator('#ai-words-s1')
    check('AI everything: captions without a transcript offer to make it, right there', (await button.count()) === 1 && (await editor.isDisabled('#ai-s1')), await text('#ai-plan'))
    const askedBefore = ai.seen.length
    await button.click()
    await editor.waitForFunction(() => document.querySelector('#ai-s1')?.checked || document.querySelector('[id^=ai-failed]'), null, { timeout: 240000 })
    const heard = (await editor.locator('[id^=ai-failed]').count()) === 0
    check('AI everything: then the question is asked again by itself, with the words in it', heard ? ai.seen.length === askedBefore + 1 : /No speech/.test(await text('[id^=ai-failed]')), heard ? 'heard' : await text('[id^=ai-failed]'))
    if (heard) {
      await apply()
      s = await state()
      const caps = s.overlays.filter((o) => o.caption)
      check('AI everything: the captions are at the top, in yellow', caps.length > 0 && caps.every((o) => o.color === '#fde047' && o.y < 0.1), JSON.stringify(caps.slice(0, 2)))
    } else await editor.click('#ai-skip')

    // ---- and what opens afterwards ----
    await ask('upright')
    await apply()
    check('AI everything: the upright version opens when the rest is done', await editor.waitForSelector('#upright:not([hidden])', { timeout: 15000 }).then(() => true, () => false))
    await editor.click('#up-close')
    await sleep(300)
    check('AI everything: and the sound is as loud as was asked', (await state()).clips.some((c) => near(c.volume, 0.8, 0.001)))

    // ---- and all of it in the saved video ----
    await ask('the end')
    await editor.click('#ai-make-s1')
    await editor.waitForSelector('.plan-picture', { timeout: 20000 })
    await answerPicker(app, [logo])
    await editor.click('#ai-pick-s2')
    await editor.waitForFunction(() => document.getElementById('ai-s2').checked, null, { timeout: 15000 })
    const magenta = pictures() % 2 === 1
    await apply()
    s = await state()
    const out = await save('Ask AI everything')
    const size = /Video:.*?(\d{3,5})x(\d{3,5})/.exec(info(out))
    const dur = /Duration: (\d+):(\d+):(\d+\.\d+)/.exec(info(out))
    const seconds = dur ? +dur[1] * 3600 + +dur[2] * 60 + +dur[3] : 0
    check('AI everything: the saved video is as long as the editor says, with its background round it', near(seconds, s.d, 0.25) && size && +size[1] > 1000, `${seconds.toFixed(2)}s, editor ${s.d.toFixed(2)}s, ${size?.[1]}x${size?.[2]}`)
    const [picture, corner, edge, later] = [pixel(out, 1), pixel(out, 4, 0.13, 0.14), pixel(out, 1, 0.01, 0.01), pixel(out, 4)]
    check('AI pictures: the new picture is in the saved video, for as long as it was asked for', (magenta ? like(picture, 255, 0, 255) : like(picture, 0, 255, 0)) && !like(later, ...picture), JSON.stringify({ magenta, picture, later }))
    check('AI everything: and so are the logo and the background', like(corner, 0, 255, 255) && like(edge, 0x22, 0x94, 0xb1), JSON.stringify({ corner, edge }))
  } finally {
    await main.evaluate(() => window.api.setSettings({ aiEnabled: false, aiProvider: 'anthropic', aiBaseUrl: '', aiModels: {}, aiPictureModels: {} })).catch(() => {})
    ai.close()
  }
}

module.exports = { aiAllSuite }
