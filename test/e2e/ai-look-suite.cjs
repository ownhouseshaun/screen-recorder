'use strict'
// Ask AI looking at the video: the pictures it gets, and hiding, zooming and numbering on what it saw, against a pretend AI service on
// this computer. A page with a known "secret" (fine black and white stripes) is recorded, so the saved file can be checked frame by frame.
const { spawnSync } = require('node:child_process')
const { fakeService } = require('./ai-settings-suite.cjs')

/** Where things are on the recorded page, as fractions of the screen. */
const SECRET = { x: 0.6, y: 0.4, w: 0.15, h: 0.05 }
const STRIPES = 'repeating-linear-gradient(90deg,#000 0 4px,#fff 4px 8px)'
const PAGE = `<!doctype html><title>look-test</title><body style="margin:0;background:#f4f4f4;overflow:hidden;cursor:none">
<div style="position:fixed;left:5%;top:5%;width:90%;height:8%;background:#3355aa"></div>
<div id="s" style="position:fixed;left:${SECRET.x * 100}%;top:${SECRET.y * 100}%;width:${SECRET.w * 100}%;height:${SECRET.h * 100}%;background:${STRIPES};visibility:hidden"></div>
<div id="n" style="position:fixed;left:15%;top:60%;width:30%;height:25%;background:#aa4422;visibility:hidden"></div></body>`

/** Puts the page over the whole screen; scene 1 shows neither, 2 the secret, 3 the other thing. */
async function lookPage(app) {
  await app.evaluate(async ({ BrowserWindow, screen }, html) => {
    const w = new BrowserWindow({ ...screen.getPrimaryDisplay().bounds, frame: false, focusable: false, skipTaskbar: true, alwaysOnTop: true, show: false })
    global.__lookPage = w
    await w.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
    w.setAlwaysOnTop(true, 'pop-up-menu')
    w.showInactive()
    w.setBounds(screen.getPrimaryDisplay().bounds)
  }, PAGE)
  return {
    scene: (n) => app.evaluate((_, n) => global.__lookPage.webContents.executeJavaScript(`s.style.visibility=${n === 2}?'visible':'hidden';n.style.visibility=${n === 3}?'visible':'hidden';1`), n),
    close: () => app.evaluate(() => { global.__lookPage?.destroy(); global.__lookPage = null })
  }
}

/** How striped a part of the picture is, for every frame (0 = even, 255 = black next to white). */
function stripes(ffmpeg, input, args, r) {
  const W = 320
  const H = 24
  // cut out at full size, so the stripes are not blurred by making it smaller
  const out = spawnSync(ffmpeg, ['-hide_banner', '-v', 'error', ...args, '-i', input.file ?? '-', '-vf', `crop=${W}:${H}:iw*${r.x + 0.01}:ih*${r.y + r.h / 2}-${H / 2},format=gray`, '-f', 'rawvideo', '-'], { input: input.data, maxBuffer: 512 * 1024 * 1024 }).stdout
  const frames = []
  for (let f = 0; f + W * H <= out.length; f += W * H) {
    // the spread over any 8 pixels next to each other, the period of the stripes
    let sum = 0
    let n = 0
    for (let y = 4; y < H - 4; y++) for (let x = 0; x < 200; x += 8) {
      let lo = 255
      let hi = 0
      for (let k = 0; k < 8; k++) { const v = out[f + y * W + x + k]; lo = Math.min(lo, v); hi = Math.max(hi, v) }
      sum += hi - lo
      n++
    }
    frames.push(sum / n)
  }
  return frames
}

const picturesOf = (body) => JSON.parse(body).messages.flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((c) => c.type === 'image_url').map((c) => Buffer.from(c.image_url.url.split(',')[1], 'base64'))
const captionsOf = (words) => [...words.matchAll(/Picture (\d+) \((\d+) by (\d+) pixels\), on screen from ([\d.]+) to ([\d.]+) seconds\.(?: New since the picture before: x (\d+)–(\d+), y (\d+)–(\d+)\.)?/g)].map((m) => m.slice(1).map((v) => (v === undefined ? null : Number(v))))

async function aiLookSuite({ app, main, editor, check, shot, sleep, info, save, ffmpeg }) {
  /** The pretend AI "sees" the secret in the picture whose changed part covers it. */
  const secretIn = (caps) => caps.find(([, w, h, , , x0, x1, y0, y1]) => x0 !== null && x0 / w <= SECRET.x + 0.02 && x1 / w >= SECRET.x + SECRET.w - 0.02 && y0 / h <= SECRET.y + 0.02 && y1 / h >= SECRET.y + SECRET.h - 0.02)
  const box = ([, w, h]) => ({ x: Math.round(SECRET.x * w), y: Math.round(SECRET.y * h), w: Math.round(SECRET.w * w), h: Math.round(SECRET.h * h) })
  const ai = await fakeService((asked, words) => {
    const caps = captionsOf(words)
    if (/slow/.test(asked)) return { wait: 2500, plan: { summary: 'late', steps: [{ op: 'cut', from: 1, to: 2 }], cannot: [] } }
    if (!caps.length) return { plan: /decide/.test(asked) ? { look: true } : { summary: 'words', steps: [{ op: 'title', text: 'Words only' }], cannot: [] } }
    const c = secretIn(caps) ?? caps[0]
    if (/private/.test(asked)) return { plan: { summary: 'Hides the address.', steps: [{ op: 'hide', pictures: [c[0]], ...box(c), label: 'email address' }, { op: 'hide', pictures: [caps.length], x: 10, y: 10, w: 60, h: 20, label: 'the email address' }], cannot: [] } }
    const mid = { x: Math.round((SECRET.x + SECRET.w / 2) * c[1]), y: Math.round((SECRET.y + SECRET.h / 2) * c[2]) }
    return {
      plan: {
        summary: 'A short tutorial.',
        steps: [
          { op: 'title', text: 'How to sign in', seconds: 3 }, { op: 'cut', from: 0, to: 1 },
          { op: 'zoom', picture: c[0], x: mid.x - 200, y: mid.y - 110, w: 400, h: 220, at: c[3], seconds: 4, label: 'address' },
          { op: 'step', picture: c[0], ...mid, at: c[3] + 0.8, seconds: 2.5, text: 'Type your address' },
          { op: 'arrow', picture: c[0], x1: mid.x - 150, y1: mid.y + 80, x2: mid.x, y2: mid.y, at: c[3] + 0.8, seconds: 2.5, label: 'address' }
        ],
        cannot: []
      }
    }
  })
  const store = (fn, arg) => editor.evaluate(fn, arg)
  const text = (sel) => editor.textContent(sel)
  const overlays = () => store(() => window.__editor.store.project.overlays)
  const json = () => store(() => JSON.stringify(window.__editor.store.project))
  const done = async (sel = '#ai-plan, #ai-error') => { await editor.waitForSelector(sel, { timeout: 60000 }); await sleep(200) }
  try {
    await main.evaluate((url) => window.api.setSettings({ aiEnabled: true, aiProvider: 'custom', aiBaseUrl: url, aiModels: { custom: 'm' } }), ai.url)
    await editor.click('#tool-ai')
    await editor.waitForSelector('#ai-ask', { timeout: 8000 })
    check('AI looking: the big jobs are one click away, and the panel says pictures may be sent', (await editor.locator('#ai-jobs button').count()) === 2 && (await editor.isChecked('#ai-may-look')) && /still pictures/.test(await text('#ai-look-note')), await text('#ai-look-note'))
    await shot(editor, 'ai-look-panel')

    // ---- hide private things ----
    const start = await json()
    await editor.click('#ai-job-private')
    check('AI looking: a job fills the box, and says before Ask that pictures will be sent; nothing is sent yet', /Hide everything private/.test(await editor.inputValue('#ai-request')) && /sends still pictures/.test(await text('#ai-cost')) && ai.seen.length === 0, await text('#ai-cost'))
    await editor.click('#ai-ask')
    await done()
    check('AI looking: it answers with a plan', (await editor.locator('#ai-plan').count()) === 1, await text('#ask-ai'))
    const asked = ai.seen[0].body
    const pics = picturesOf(asked)
    const caps = captionsOf(JSON.parse(asked).messages.map((m) => (typeof m.content === 'string' ? m.content : m.content.map((c) => c.text ?? '').join('\n'))).join('\n'))
    const c = secretIn(caps)
    check('AI looking: one question with a few still pictures, each with its number and times, and no video, sound or file location', ai.seen.length === 1 && pics.length >= 3 && pics.length <= 8 && caps.length === pics.length && !/\.mp4|media:|video\/|audio\//.test(asked), JSON.stringify(caps))
    check('AI looking: the moment the address appears has its own picture, with the right place', !!c)
    const seenAt = pics.map((data) => Math.round(stripesAtSize(ffmpeg, data, SECRET)))
    check('AI looking: the address is in that picture and not in the one before', !!c && seenAt[c[0] - 1] > 60 && seenAt[c[0] - 2] < 25, seenAt.join(','))
    check('AI looking: two places hidden for the same reason are one line with one tick', (await editor.locator('.plan-step').count()) === 1 && /Hide 2 × email address/.test(await text('.plan-step')), await text('.plan-step'))
    const gaps = caps.slice(1).map((x, k) => Number((caps[k][4] - x[3]).toFixed(1)))
    check('AI looking: the times are exact: one picture stops where the next begins, not half a second around it', gaps.every((g) => g >= 0 && g <= 0.3), gaps.join(','))
    check('AI looking: it says to check the video before sharing it', /miss something private/.test(await text('#ai-plan')))
    await editor.click('.plan-step [id^=ai-see]')
    await sleep(500)
    const mark = await editor.evaluate(() => {
      const f = document.getElementById('ai-ghost').getBoundingClientRect(), m = document.querySelector('#ai-ghost .ai-mark.blur')?.getBoundingClientRect()
      return m ? { x: (m.x - f.x) / f.width, y: (m.y - f.y) / f.height, w: m.width / f.width, h: m.height / f.height } : null
    })
    check('AI looking: the place to hide is outlined on the picture before anything changes', !!mark && mark.x < SECRET.x && mark.y < SECRET.y && mark.x + mark.w > SECRET.x + SECRET.w && mark.y + mark.h > SECRET.y + SECRET.h && mark.w < SECRET.w + 0.08 && (await json()) === start, JSON.stringify(mark))
    await shot(editor, 'ai-look-hide')
    await editor.click('#ai-apply')
    await editor.waitForSelector('#ai-done')
    let o = await overlays()
    check('AI looking: Apply puts both blurs on the timeline', o.length === 2 && o.every((x) => x.kind === 'blur'), JSON.stringify(o.map((x) => [x.kind, x.start, x.end])))

    await sleep(500)
    const part = await editor.evaluate((r) => { const f = document.getElementById('ai-ghost').parentElement.getBoundingClientRect(); return { x: f.x + r.x * f.width, y: f.y + r.y * f.height, width: r.w * f.width, height: r.h * f.height } }, SECRET)
    const seen = stripesAtSize(ffmpeg, await editor.screenshot({ clip: part }), { x: 0, y: 0, w: 1, h: 1 })
    check('AI looking: the editor hides it as well, not only the saved video', seen < 25, seen.toFixed(0))
    await shot(editor, 'ai-look-hidden')

    // ---- what is hidden already is not sent ----
    await editor.fill('#ai-request', 'hide private things again')
    await editor.click('#ai-ask')
    await done()
    const again = picturesOf(ai.seen[ai.seen.length - 1].body)
    const left = again.map((data) => Math.round(stripesAtSize(ffmpeg, data, SECRET)))
    check('AI looking: what is hidden already is black in the pictures that are sent', again.length === pics.length && left.every((v) => v < 25), left.join(','))
    await editor.click('#ai-skip')

    // ---- words first, pictures only when needed or allowed ----
    let n = ai.seen.length
    await editor.fill('#ai-request', 'add a title')
    await editor.click('#ai-ask')
    await done()
    check('AI looking: a request that needs no picture sends none', ai.seen.length === n + 1 && !/image_url|base64/.test(ai.seen[n].body))
    await editor.click('#ai-skip')
    n = ai.seen.length
    await editor.fill('#ai-request', 'decide for yourself')
    await editor.click('#ai-ask')
    await done()
    check('AI looking: when the AI says it has to see the video, it is asked again with pictures', ai.seen.length === n + 2 && !/image_url/.test(ai.seen[n].body) && picturesOf(ai.seen[n + 1].body).length >= 3 && (await editor.locator('.plan-step').count()) === 5)
    await editor.click('#ai-skip')
    await editor.click('#ai-may-look')
    check('AI looking: with the tick off the jobs are grey and it says what is lost', (await editor.isDisabled('#ai-job-private')) && /only words are sent/.test(await text('#ai-look-note')))
    n = ai.seen.length
    await editor.fill('#ai-request', 'hide private things')
    await editor.click('#ai-ask')
    await done()
    check('AI looking: with the tick off no picture is ever sent', ai.seen.length === n + 1 && !/image_url|base64/.test(ai.seen[n].body))
    await editor.click('#ai-skip')
    await editor.click('#ai-may-look')
    await editor.fill('#ai-request', 'slow, zoom in')
    await editor.click('#ai-ask')
    await editor.waitForSelector('#ai-stop')
    await editor.click('#ai-stop')
    await sleep(3000)
    check('AI looking: Stop works while it is looking', (await editor.locator('#ai-plan, #ai-error').count()) === 0 && (await editor.isVisible('#ai-ask')))

    // ---- a tutorial, on top of the hidden address ----
    const before = await store(() => window.__editor.store.duration)
    await editor.click('#ai-job-tutorial')
    await editor.click('#ai-ask')
    await done()
    check('AI looking: the tutorial plan has its title, cut, zoom, step and arrow', (await editor.$$eval('.plan-step', (s) => s.map((x) => x.dataset.op).join(','))) === 'title,cut,zoom,step,point')
    await editor.click('.plan-step[data-op=step] [id^=ai-see]')
    await sleep(500)
    await shot(editor, 'ai-look-tutorial')
    await editor.click('#ai-apply')
    await editor.waitForSelector('#ai-done')
    o = await overlays()
    const z = o.find((x) => x.kind === 'zoom')
    const s = o.find((x) => x.kind === 'step')
    const a = o.find((x) => x.kind === 'arrow')
    check('AI looking: during the zoom the badge and the arrow sit on the address where it is then (the middle)', !!z && !!s && !!a && s.start >= z.start && s.end <= z.end && Math.abs(s.x - 0.5) < 0.06 && Math.abs(s.y - 0.5) < 0.06 && Math.abs(a.x2 - s.x) < 0.02, JSON.stringify({ z, s, a }))
    const now = await store(() => window.__editor.store.duration)
    check('AI looking: the title and the cut are done too', Math.abs(now - (before + 3 - 1)) < 0.1, `${before.toFixed(2)} → ${now.toFixed(2)}`)
    await editor.evaluate((t) => window.__editor.store.seek(t), (s.start + s.end) / 2)
    await sleep(900)
    await shot(editor, 'ai-look-tutorial-done')
    await editor.click('#undo')
    check('AI looking: one Undo takes the whole tutorial back and leaves the hidden address', (await overlays()).length === 2)

    // ---- the shortest window ----
    const size = await app.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('editor.html'))
      const was = w.getBounds()
      w.setMinimumSize(800, 500)
      w.setContentSize(1008, 632)
      return was
    })
    await sleep(700)
    if (await editor.locator('#ai-skip').count()) await editor.click('#ai-skip')
    await editor.fill('#ai-request', 'Make a tutorial')
    await sleep(200)
    const fit = await editor.evaluate(() => {
      const d = document.getElementById('drawer'), r = d.getBoundingClientRect(), a = document.getElementById('ai-ask').getBoundingClientRect(), t = document.getElementById('ai-cost').getBoundingClientRect()
      const cut = [...document.querySelectorAll('#ai-jobs button')].some((b) => b.scrollWidth > b.clientWidth + 1)
      return { ask: a.top >= r.top && a.bottom <= r.bottom, tick: t.top >= r.top && t.bottom <= r.bottom, wide: d.scrollWidth - d.clientWidth, cut }
    })
    check('AI looking: in the shortest window Ask is in view, with the line that says pictures are sent', fit.ask && fit.tick && fit.wide <= 1 && !fit.cut, JSON.stringify(fit))
    await shot(editor, 'ai-look-shortest')
    // a full-screen window on a laptop whose text is set to 150%, with a plan of several steps
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('editor.html')).setContentSize(1024, 690))
    await store(() => window.__editor.store.edit((p) => ({ ...p, speed: 1.25 })))
    await sleep(700)
    await editor.click('#ai-ask')
    await done()
    const steps = () => editor.evaluate(() => {
      const d = document.getElementById('drawer').getBoundingClientRect(), foot = document.querySelector('.plan-foot').getBoundingClientRect()
      return { whole: [...document.querySelectorAll('.plan-step')].filter((s) => { const r = s.getBoundingClientRect(); return r.top >= d.top - 1 && r.bottom <= foot.top + 1 }).length, foot: foot.bottom <= d.bottom + 1, room: Math.round(foot.top - d.top) }
    })
    const see = await steps()
    check('AI looking: in a smallish window the steps are in view above Apply', see.whole >= Math.min(3, Math.floor(see.room / 45)) && see.whole >= 1 && see.foot, JSON.stringify(see))
    await editor.click('.drawer-close')
    const away = await store(() => window.__editor.store.marks.length)
    await editor.click('#tool-ai')
    check('AI looking: closing the panel puts the preview away, and opening it brings the same plan back', away === 0 && (await store(() => window.__editor.store.marks.length)) > 0 && (await editor.isVisible('#ai-apply')), String(away))
    await sleep(200)
    const reopened = await steps()
    check('AI looking: the steps are in view when the panel is opened again', reopened.whole >= see.whole && reopened.foot, JSON.stringify(reopened))
    check('AI looking: the length says that it counts the speed', /at 1\.25× speed/.test(await text('#ai-length')), await text('#ai-length'))
    await shot(editor, 'ai-look-steps')
    await editor.click('#ai-skip')
    await store(() => window.__editor.store.edit((p) => ({ ...p, speed: 1 })))
    await app.evaluate(({ BrowserWindow }, b) => BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('editor.html')).setBounds(b), size)

    // ---- the saved video, frame by frame ----
    const out = await save('AI hidden video')
    const all = stripes(ffmpeg, { file: out }, [], SECRET)
    check('AI looking: in the saved video the address can’t be read in any frame', all.length > 60 && Math.max(...all) < 60, `${all.length} frames, most striped ${Math.max(...all).toFixed(0)}`)
    return { out, frames: all }
  } finally {
    await main.evaluate(() => window.api.setSettings({ aiEnabled: false, aiProvider: 'anthropic', aiBaseUrl: '', aiModels: {} })).catch(() => {})
    ai.close()
  }
}

/** The same for a small picture, where the stripes are finer: the spread of brightness over the whole place. */
function stripesAtSize(ffmpeg, data, r) {
  const out = spawnSync(ffmpeg, ['-hide_banner', '-v', 'error', '-i', '-', '-vf', `crop=iw*${r.w * 0.8}:ih*${r.h * 0.5}:iw*${r.x + r.w * 0.1}:ih*${r.y + r.h * 0.25},format=gray`, '-f', 'rawvideo', '-'], { input: data, maxBuffer: 64 * 1024 * 1024 }).stdout
  let mean = 0
  for (const v of out) mean += v / out.length
  let dev = 0
  for (const v of out) dev += (v - mean) ** 2 / out.length
  return Math.sqrt(dev)
}

module.exports = { aiLookSuite, lookPage, stripes, SECRET }
