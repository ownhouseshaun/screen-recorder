'use strict'
// Ask AI in the video editor, used the way a person uses it, against a pretend AI service on this computer.
const { fakeService } = require('./ai-settings-suite.cjs')

const near = (a, b, tol) => Math.abs(a - b) <= tol

async function aiVideoSuite({ app, main, editor, check, shot, sleep, info, save }) {
  const plans = {
    'trim and title': { plan: { summary: 'Cuts the start and adds a title.', steps: [{ op: 'cut', from: 0, to: 2, why: 'nothing happens yet' }, { op: 'title', text: 'Quarterly demo', subtitle: 'Sales', seconds: 3 }, { op: 'cut_pauses' }], cannot: ['Add background music'] } },
    'cut it all': { plan: { summary: 'x', steps: [{ op: 'cut', from: 0, to: 999 }], cannot: [] } },
    pauses: { plan: { summary: 'x', steps: [{ op: 'cut_pauses', min_gap: 1 }, { op: 'captions' }, { op: 'comment', text: 'Look here', at: 1, seconds: 2 }], cannot: [] } },
    slow: { wait: 2500, plan: { summary: 'late', steps: [{ op: 'cut', from: 1, to: 2 }], cannot: [] } },
    'bad key': { status: 401 },
    nonsense: { plan: 'I would rather chat about the weather.' },
    nothing: { plan: { summary: '', steps: [], cannot: ['Change the voice'] } }
  }
  const ai = await fakeService((asked) => plans[asked] ?? plans.nothing)
  const store = (fn, arg) => editor.evaluate(fn, arg)
  const state = () => store(() => {
    const s = window.__editor.store
    return { d: s.duration, clips: s.project.clips.map((c) => ({ kind: c.kind, start: c.start, card: c.card?.title ?? null })), overlays: s.project.overlays.length, json: JSON.stringify(s.project) }
  })
  const text = (sel) => editor.textContent(sel)
  const ask = async (what, done = '#ai-plan, #ai-error') => {
    await editor.fill('#ai-request', what)
    await editor.click('#ai-ask')
    await editor.waitForSelector(done, { timeout: 20000 })
    await sleep(150)
  }
  const marks = () => editor.$$eval('#tl-plan .mark', (m) => m.map((x) => x.className.replace('mark ', '')).join(','))
  try {
    // ---- off to begin with ----
    await editor.click('#tool-ai')
    await editor.waitForSelector('#ai-setup')
    check('Ask AI: off to begin with: it says so, and there is no box to type in', /It is off/.test(await text('#ask-ai')) && (await editor.isHidden('#ai-request')) && (await editor.isHidden('#ai-ask')))
    await shot(editor, 'ask-ai-off')
    await editor.click('#ai-setup')
    const opened = await main.waitForFunction(() => !document.getElementById('settings-wrap').hidden && document.querySelector('#jump button.on')?.dataset.target === 'g-ai', null, { timeout: 8000 }).then(() => true, () => false)
    check('Ask AI: its button opens Settings at the AI helper', opened && (await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('index.html'))?.isVisible())))
    await main.evaluate((url) => window.api.setSettings({ aiEnabled: true, aiProvider: 'custom', aiBaseUrl: url, aiModels: { custom: 'm' } }), ai.url)
    check('Ask AI: once it is set up, the editor is ready without reopening', await editor.waitForSelector('#ai-ask', { timeout: 8000 }).then(() => true, () => false))
    check('Ask AI: Ask is grey until something is typed, and nothing was sent yet', (await editor.isDisabled('#ai-ask')) && ai.seen.length === 0)
    await editor.click('#ai-examples-fold')
    await editor.click('#ai-examples button')
    check('Ask AI: an example fills the box', (await editor.inputValue('#ai-request')).length > 5 && (await editor.isHidden('#ai-examples')) && ai.seen.length === 0)

    // ---- a plan, before anything changes ----
    const start = await state()
    await ask('trim and title')
    const sent = ai.seen[0]?.body ?? ''
    check('Ask AI: only words are sent: the description and the request, no picture, sound or file location', /Length: /.test(sent) && /trim and title/.test(sent) && !/image_url|base64|data:|\.mp4|media:/.test(sent) && sent.length < 20000, `${sent.length} characters`)
    check('Ask AI: the plan is shown and the video has not changed', (await editor.locator('.plan-step').count()) === 3 && (await state()).json === start.json)
    check('Ask AI: what can be done is ticked; what needs a transcript is not, and says why', (await editor.isChecked('#ai-s1')) && (await editor.isChecked('#ai-s2')) && (await editor.isDisabled('#ai-s3')) && !(await editor.isChecked('#ai-s3')) && /transcript/i.test(await text('.plan-step.off')))
    check('Ask AI: what the AI can’t do is said', /Add background music/.test(await text('#ai-notes')))
    check('Ask AI: the timeline shows the cut and the new title', (await marks()) === 'cut,title', await marks())
    const m = await editor.evaluate(() => ({ w: document.querySelector('.mark.cut').getBoundingClientRect().width, px: window.__editor.store.pxPerSec }))
    check('Ask AI: the striped part is as long as the cut', near(m.w, 2 * m.px, 2), JSON.stringify(m))
    check('Ask AI: the title is previewed on the picture, marked as not applied', (await editor.isVisible('#ai-ghost')) && /Quarterly demo/.test(await text('#ai-ghost')) && /step 2 · not applied yet/.test(await text('#ai-ghost')))
    const want = start.d - 2 + 3
    const clock = (s) => `${Math.floor(Math.round(s) / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}`
    check('Ask AI: the new length is told beforehand', (await text('#ai-length')).includes(`${clock(start.d)} → ${clock(want)}`), await text('#ai-length'))
    const view = await editor.evaluate(() => {
      const r = document.getElementById('rail'), d = document.getElementById('drawer').getBoundingClientRect(), a = document.getElementById('ai-apply').getBoundingClientRect()
      return { need: r.scrollHeight, have: r.clientHeight, apply: a.top >= d.top && a.bottom <= d.bottom }
    })
    check('Ask AI: Apply is in view without scrolling, and all eleven tools fit', view.apply && view.need <= view.have + 1, JSON.stringify(view))
    await shot(editor, 'ask-ai-plan')
    await editor.click('#ai-s2')
    check('Ask AI: unticking a step takes it out of the preview and off the button', (await marks()) === 'cut' && (await editor.isHidden('#ai-ghost')) && (await text('#ai-apply')) === 'Apply 1')
    await editor.click('#ai-s2')
    await editor.click('#ai-see-s1')
    check('Ask AI: clicking a step shows where it is', near(await store(() => window.__editor.store.playhead), 0, 0.05) && (await editor.locator('.plan-step.focus').getAttribute('data-op')) === 'cut')

    // ---- apply, undo, and a plan that no longer fits ----
    await editor.click('#ai-apply')
    await editor.waitForSelector('#ai-done')
    let s = await state()
    check('Ask AI: Apply makes the changes: the length is what was promised, with the title first', near(s.d, want, 0.1) && s.clips.some((c) => c.card === 'Quarterly demo' && c.start === 0), `${s.d.toFixed(2)}s, promised ${want.toFixed(2)}s`)
    check('Ask AI: the preview marks are gone once applied', (await marks()) === '' && (await editor.isHidden('#ai-ghost')))
    await shot(editor, 'ask-ai-done')
    await editor.click('#undo')
    s = await state()
    check('Ask AI: one Undo brings everything back exactly', s.json === start.json)
    check('Ask AI: and the plan can be applied again', await editor.isEnabled('#ai-apply'))
    await store(() => window.__editor.store.edit((p) => ({ ...p, speed: 1.5 })))
    check('Ask AI: change the video by hand, and the old plan can no longer be applied', (await editor.locator('#ai-apply').count()) === 0 && (await editor.isVisible('#ai-stale')) && (await marks()) === '')
    await editor.click('#undo')
    check('Ask AI: undo that change and the plan fits again', await editor.isEnabled('#ai-apply'))
    await editor.click('#ai-skip')
    check('Ask AI: Skip puts the plan away without changing anything', (await editor.locator('#ai-plan').count()) === 0 && (await state()).json === start.json && (await marks()) === '')

    // ---- things that go wrong ----
    await ask('cut it all')
    check('Ask AI: a plan that would remove the whole video can’t be applied', (await editor.isDisabled('#ai-apply')) && /whole video/.test(await text('#ai-length')))
    await ask('nothing', '#ai-notes')
    check('Ask AI: a request it can’t do says so and offers nothing to apply', /Change the voice/.test(await text('#ai-notes')) && (await editor.locator('#ai-apply').count()) === 0)
    await ask('bad key', '#ai-error')
    check('Ask AI: a refused key is explained in plain words, with a way to Settings', /did not accept the key/.test(await text('#ai-error')) && /Open the AI settings/.test(await text('#ai-error')), await text('#ai-error'))
    await ask('nonsense', '#ai-error')
    check('Ask AI: an answer that is not a plan changes nothing and is explained', (await state()).json === start.json && (await text('#ai-error')).length > 20, await text('#ai-error'))
    await editor.fill('#ai-request', 'slow')
    await editor.press('#ai-request', 'Enter')
    await editor.waitForSelector('#ai-stop')
    await editor.click('#ai-stop')
    await sleep(3000)
    check('Ask AI: Enter asks, and Stop really stops: the late answer is ignored', (await editor.locator('#ai-plan, #ai-error').count()) === 0 && (await editor.isVisible('#ai-ask')))

    // ---- with a transcript ----
    const media = await store(() => {
      const s = window.__editor.store
      const media = s.media.has('recording-mic') ? 'recording-mic' : 'recording'
      s.edit((p) => ({ ...p, transcripts: { [media]: { language: 'en', segments: [{ start: 0.2, end: 1.2, text: 'Hello there.' }, { start: 4.2, end: 5, text: 'And that is all.' }] } } }))
      return media
    })
    const before = await state()
    await ask('pauses')
    check('Ask AI: with a transcript the pauses can be cut and captions added', (await editor.locator('.plan-step input:checked').count()) === 3 && /Cut 1 long pause/.test(await text('.plan-step')), `${media}: ${await text('#ai-plan')}`)
    check('Ask AI: the words of the transcript are sent with their times', /Hello there\./.test(ai.seen[ai.seen.length - 1].body))
    await shot(editor, 'ask-ai-pauses')
    await editor.click('#ai-apply')
    await editor.waitForSelector('#ai-done')
    s = await state()
    // a gap of 3 s, of which 0.4 s stays
    check('Ask AI: the pause is gone (all but a short breath), with two captions and the comment', near(before.d - s.d, 2.6, 0.1) && s.overlays === 3, `${(before.d - s.d).toFixed(2)}s shorter, ${s.overlays} on top`)
    await ask('trim and title')
    await editor.click('#ai-apply')
    await editor.waitForSelector('#ai-done')
    s = await state()

    // ---- fits a small screen ----
    const size = await app.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('editor.html'))
      const was = w.getBounds()
      w.setBounds({ x: 0, y: 0, width: 1024, height: 768 })
      return was
    })
    await sleep(700)
    const measure = () => editor.evaluate(() => {
      const r = document.getElementById('rail'), d = document.getElementById('drawer')
      const edge = d.getBoundingClientRect().right + 2
      const out = [...d.querySelectorAll('*')].filter((e) => e.getBoundingClientRect().right > edge).slice(0, 4).map((e) => `${e.tagName.toLowerCase()}.${e.className}#${e.id} ${Math.round(e.getBoundingClientRect().width)}`)
      return { need: r.scrollHeight, have: r.clientHeight, wide: d.scrollWidth - d.clientWidth, win: [innerWidth, innerHeight], ...(out.length ? { panel: d.clientWidth, out } : {}) }
    })
    const rail = await measure()
    check('Ask AI: on a small screen (1024 × 768) all eleven tools still fit', rail.need <= rail.have + 1 && rail.wide <= 1, JSON.stringify(rail))
    await shot(editor, 'ask-ai-small')
    // …and the shortest window there is (a 1280 × 720 laptop screen, less the taskbar and the title bar; the inside is set, so it is the same on every system)
    await app.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('editor.html'))
      w.setMinimumSize(800, 500)
      w.setContentSize(1008, 632)
    })
    await sleep(700)
    await ask('trim and title')
    const least = await editor.evaluate(() => {
      const r = document.getElementById('rail'), d = document.getElementById('drawer').getBoundingClientRect(), a = document.getElementById('ai-apply').getBoundingClientRect()
      const s = document.querySelector('.plan-step').getBoundingClientRect(), f = document.querySelector('.plan-foot').getBoundingClientRect()
      return { need: r.scrollHeight, have: r.clientHeight, apply: a.top >= d.top && a.bottom <= d.bottom, step: s.top >= d.top && s.top + 12 <= f.top, win: [innerWidth, innerHeight] }
    })
    check('Ask AI: in the shortest window the tools fit, and a step and Apply are in view', least.apply && least.step && least.need <= least.have + 1, JSON.stringify(least))
    await shot(editor, 'ask-ai-shortest')
    await editor.click('#ai-skip')
    await app.evaluate(({ BrowserWindow }, b) => BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('editor.html')).setBounds(b), size)

    // ---- turned off while the editor is open, and the saved file ----
    await main.evaluate(() => window.api.setSettings({ aiEnabled: false }))
    check('Ask AI: turned off in Settings, the box goes away at once', await editor.waitForSelector('#ai-setup', { timeout: 8000 }).then(() => editor.isHidden('#ai-request'), () => false))
    const out = await save('Ask AI video')
    const dur = /Duration: (\d+):(\d+):(\d+\.\d+)/.exec(info(out))
    const seconds = dur ? +dur[1] * 3600 + +dur[2] * 60 + +dur[3] : 0
    check('Ask AI: the saved video has the changes (its length matches the editor)', near(seconds, s.d, 0.2), `${seconds.toFixed(2)}s, editor ${s.d.toFixed(2)}s`)
  } finally {
    await main.evaluate(() => window.api.setSettings({ aiEnabled: false, aiProvider: 'anthropic', aiBaseUrl: '', aiModels: {} })).catch(() => {})
    await main.evaluate(() => { document.getElementById('settings-wrap').hidden || document.getElementById('settings-toggle').click() }).catch(() => {})
    ai.close()
  }
}

module.exports = { aiVideoSuite }
