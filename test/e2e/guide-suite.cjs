'use strict'
// The written guide: from the clicks of a recording to a PDF, a Word file and a web page. On Windows with a real program and a real mouse, so the
// names come from Windows itself; elsewhere a stand-in for the helper says them.
const fs = require('node:fs')
const path = require('node:path')
const { spawn } = require('node:child_process')
const { says } = require('./window-suite.cjs')
const { fakeService } = require('./ai-settings-suite.cjs')
const { namesHelper, startable } = require('./names-helper.cjs')

async function guideSuite({ app, main, userData, outDir, isWin, check, log, sleep, shot, record, setSettings }) {
  log('--- written guide ---')
  await setSettings(main, { autoZoom: true, clickRings: true, clickNames: true, showKeys: false, keepProjects: false, countdown: 1, micEnabled: true, systemAudio: isWin })
  let mouse = null
  let form = null
  let places
  const size = await app.evaluate(({ screen }) => { const d = screen.getPrimaryDisplay(); return { w: Math.round(d.bounds.width * d.scaleFactor), h: Math.round(d.bounds.height * d.scaleFactor) } })
  if (isWin) {
    const exe = startable(await app.evaluate(({ app: x }) => (x.isPackaged ? `${process.resourcesPath}\\bin\\snap-helper.exe` : `${x.getAppPath()}\\resources\\win\\snap-helper.exe`)))
    const named = await namesHelper([exe], 1)
    check('Guide: Windows says what was clicked, also right after the start and on a busy computer', (named.match(/: ([23]) of \1 named/g) ?? []).length === 2, named.slice(0, 500))
    const ps = (f) => spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, f)], { windowsHide: true })
    mouse = ps('real-mouse.ps1')
    await says(mouse, 'real-mouse.ps1')
    form = ps('guide-form.ps1')
    places = (await says(form, 'guide-form.ps1')).trim().split(' ').slice(1).map((p) => p.split(',').map(Number))
  } else {
    places = [[214, 190], [214, 290], [214, 370], [514, 190]]
    await app.evaluate(async ({ BrowserWindow, screen }) => {
      const w = new BrowserWindow({ ...screen.getPrimaryDisplay().bounds, frame: false, skipTaskbar: true, webPreferences: { backgroundThrottling: false } })
      await w.loadURL('data:text/html,<title>form</title><body style="margin:0;background:%23ffffff">')
      w.setBounds(screen.getPrimaryDisplay().bounds)
    })
  }
  const NAMES = ['button Save report', 'edit Customer', 'password', 'checkbox Send a copy']
  const click = async (i) => {
    const [x, y] = places[i]
    if (isWin) {
      const done = says(mouse, 'a click')
      mouse.stdin.write(`${x} ${y}\n`)
      return void (await done)
    }
    const at = Date.now()
    fs.appendFileSync(process.env.SCREEN_SNAP_MOUSE_FILE, `down ${at} ${x} ${y}\nwhat ${at} ${NAMES[i]}\nup ${at + 60} ${x} ${y}\n`)
    if (!i) setTimeout(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.webContents.getURL().startsWith('data:'))?.webContents.executeJavaScript('document.body.style.background="#00ff00";1')), 150)
  }
  const { editor } = await record(app, main, 'guide', { seconds: 1.2, during: async () => { for (const i of [1, 2, 3, 0]) { await click(i); await sleep(1500) } } })
  form?.stdin.end('\n')
  mouse?.stdin.end()
  if (!isWin) await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.webContents.getURL().startsWith('data:'))?.destroy())

  const g = () => editor.evaluate(() => window.__editor.store.project.guide)
  const ready = (n) => editor.waitForFunction((k) => document.querySelectorAll('.guide-step[data-ready="1"]').length === k, n, { timeout: 60000 }).then(() => true, () => false)
  /** The ring in a step's picture: the biggest shape of its colour that hangs together (icons on the desktop can have that colour too), and the colour of a corner. */
  const pic = (i) => editor.evaluate((k) => {
    const c = document.querySelectorAll('.guide-step canvas')[k]
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
    const W = c.width, n = W * c.height, todo = new Uint8Array(n)
    for (let i = 0; i < n; i++) if (Math.abs(d[i * 4] - 251) < 22 && Math.abs(d[i * 4 + 1] - 191) < 22 && Math.abs(d[i * 4 + 2] - 36) < 40) todo[i] = 1
    let ring = 0, x = 0, y = 0
    for (let i = 0; i < n; i++) {
      if (!todo[i]) continue
      const stack = [i]
      let [count, l, r, t, b] = [0, W, 0, c.height, 0]
      todo[i] = 0
      while (stack.length) {
        const q = stack.pop(), qx = q % W, qy = (q - qx) / W
        count++; l = Math.min(l, qx); r = Math.max(r, qx); t = Math.min(t, qy); b = Math.max(b, qy)
        for (const m of [q - 1, q + 1, q - W, q + W, q - W - 1, q - W + 1, q + W - 1, q + W + 1]) if (m >= 0 && m < n && todo[m]) { todo[m] = 0; stack.push(m) }
      }
      if (count > ring) [ring, x, y] = [count, (l + r + 1) / 2, (t + b + 1) / 2]
    }
    const at = (fx, fy) => { const p = (Math.floor(fy * c.height) * c.width + Math.floor(fx * c.width)) * 4; return [d[p], d[p + 1], d[p + 2]] }
    return { w: c.width, h: c.height, ring, x: x / c.width, y: y / c.height, corner: at(0.97, 0.97) }
  }, i)

  const plain = await editor.evaluate(() => { const s = window.__editor.store; return { overlays: s.project.overlays.length, clips: JSON.stringify(s.project.clips) } })
  await editor.click('#make-guide')
  check('Guide: every click is a step, with its picture', (await ready(4)) && (await editor.locator('.guide-step').count()) === 4, `${await editor.locator('.guide-step').count()} steps`)
  let guide = await g()
  check('Guide: the words come from the names of what was clicked', JSON.stringify(guide.steps.map((s) => s.text)) === JSON.stringify(['Click in the “Customer” box.', 'Click in the password box.', 'Click “Send a copy”.', 'Click “Save report”.']), JSON.stringify(guide.steps.map((s) => s.text)))
  const kept = fs.readdirSync(path.join(userData, 'pending')).filter((f) => /\.json$/.test(f)).map((f) => fs.readFileSync(path.join(userData, 'pending', f), 'utf8')).join('\n')
  check('Guide: what is in the boxes is not kept anywhere', !/TOPSECRET|HUNTER2/.test(kept) && /Customer/.test(kept))
  await shot(editor, 'guide')
  const first = await pic(0)
  const last = await pic(3)
  const want = (i) => { const v = { w: Math.min(size.w, Math.max(760, size.w / 2)) }; v.h = Math.min(size.h, Math.round(v.w / 1.6)); const [x, y] = places[[1, 2, 3, 0][i]]; return [(x - Math.min(size.w - v.w, Math.max(0, x - v.w / 2))) / v.w, (y - Math.min(size.h - v.h, Math.max(0, y - v.h / 2))) / v.h] }
  check('Guide: the ring is on the spot that was clicked, in a close-up', first.ring > 200 && Math.abs(first.x - want(0)[0]) < 0.02 && Math.abs(first.y - want(0)[1]) < 0.02 && Math.abs(first.w - Math.max(760, size.w / 2)) <= 2, JSON.stringify({ first, want: want(0) }))
  check('Guide: the picture shows the screen before it reacted to the click', !(last.corner[1] > 200 && last.corner[0] < 90 && last.corner[2] < 90), JSON.stringify(last))

  // changing it
  await editor.click('.guide-step:nth-child(1) .guide-whole')
  await ready(4)
  const whole = await pic(0)
  check('Guide: "Whole picture" shows all of it', Math.abs(whole.w / whole.h - size.w / size.h) < 0.02 && Math.abs(whole.x - places[1][0] / size.w) < 0.02, JSON.stringify(whole))
  await editor.fill('.guide-step:nth-child(2) textarea', 'Type your password.')
  await editor.click('.guide-step:nth-child(3) .guide-del')
  await editor.click('.guide-step:nth-child(3) button[title="Move this step up"]')
  guide = await g()
  check('Guide: words can be changed, steps taken out and moved', JSON.stringify(guide.steps.map((s) => s.text)) === JSON.stringify(['Click in the “Customer” box.', 'Click “Save report”.', 'Type your password.']), JSON.stringify(guide.steps.map((s) => s.text)))
  await editor.evaluate(() => window.__editor.store.undo())
  await editor.evaluate(() => window.__editor.store.undo())
  check('Guide: Undo brings a step back', (await editor.locator('.guide-step').count()) === 4)
  await ready(4)
  const box = await editor.locator('.guide-step:nth-child(4) canvas').boundingBox()
  await editor.locator('.guide-step:nth-child(4) canvas').scrollIntoViewIfNeeded()
  void box
  await editor.locator('.guide-step:nth-child(4) canvas').click({ position: { x: 60, y: 50 } })
  await sleep(500)
  await ready(4)
  const moved = (await g()).steps[3].mark
  check('Guide: a click in the picture puts the ring somewhere else', moved.x !== guide.steps[1].mark.x && moved.x >= 0 && moved.x <= 1, JSON.stringify(moved))

  // hidden in the video = hidden in the guide
  await editor.evaluate(() => window.__editor.store.edit((p) => ({ ...p, overlays: [...p.overlays, { id: 'hide1', kind: 'blur', start: 0, end: 999, fade: false, x: 0, y: 0, w: 1, h: 0.5, mode: 'pixelate', strength: 9, strong: true }] })))
  await sleep(300)
  await ready(4)
  const hidden = await editor.evaluate(() => { const c = document.querySelectorAll('.guide-step canvas')[0], d = c.getContext('2d').getImageData(Math.floor(c.width * 0.9), Math.floor(c.height * 0.1), 1, 1).data; return [...d.slice(0, 3)] })
  check('Guide: what is hidden in the video is black in its pictures', Math.max(...hidden) < 12, JSON.stringify(hidden))
  await editor.evaluate(() => window.__editor.store.undo())
  await ready(4)

  // the AI helper: only when it is on, only when its button is pressed
  check('Guide: no AI button while the helper is off', await editor.isHidden('.guide-ai'))
  const ai = await fakeService(() => ({ plan: { summary: 'Save a customer report', steps: [{ n: 0, text: 'For the sales team.' }, { n: 1, text: 'Click in the “Customer” box and type a name.' }, { n: 4, text: 'Click “Save report” to finish.' }, { n: 77, text: 'nonsense' }], cannot: [] } }))
  try {
    await main.evaluate((url) => window.api.setSettings({ aiEnabled: true, aiProvider: 'custom', aiBaseUrl: url, aiModels: { custom: 'm' } }), ai.url)
    await editor.waitForSelector('#guide-write', { timeout: 8000 })
    check('Guide: with the helper on there is a button, it says what it sends, and nothing was sent yet', /Sends the 4 pictures/.test(await editor.textContent('#guide-ai-note')) && ai.seen.length === 0, await editor.textContent('#guide-ai-note'))
    await editor.click('#guide-write')
    await editor.waitForFunction(() => /Written/.test(document.getElementById('guide-status').textContent), null, { timeout: 30000 })
    guide = await g()
    const sent = JSON.parse(ai.seen[0].body)
    const pictures = sent.messages.flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((c) => c.type === 'image_url').length
    check('Guide: the AI gets the pictures and writes title, introduction and words; steps it left out keep theirs', pictures === 4 && ai.seen.length === 1 && guide.title === 'Save a customer report' && guide.intro === 'For the sales team.' && guide.steps[0].text.endsWith('type a name.') && guide.steps[2].text === 'Click “Send a copy”.' && guide.steps.length === 4, JSON.stringify({ pictures, title: guide.title, texts: guide.steps.map((s) => s.text) }))
    check('Guide: no file location or secret goes along', !/\.mp4|[A-Z]:\\\\|\/tmp\/|TOPSECRET|HUNTER2/.test(sent.messages.map((m) => (typeof m.content === 'string' ? m.content : m.content.map((c) => c.text ?? '').join(' '))).join(' ')))
  } finally {
    await main.evaluate(() => window.api.setSettings({ aiEnabled: false }))
    ai.close()
  }

  // saving
  await ready(4)
  for (const [format, magic, least] of [['docx', 'PK\u0003\u0004', 20000], ['html', '<!doctype html>', 20000], ['pdf', '%PDF-', 20000]]) {
    const target = path.join(outDir, `My guide.${format}`)
    fs.rmSync(target, { force: true })
    await app.evaluate(({ dialog }, t) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: t }) }, target.replace(/\.\w+$/, ''))
    await editor.click(`#guide-${format}`)
    const said = await editor.waitForFunction(() => /Saved|could not/.test(document.getElementById('guide-status').textContent), null, { timeout: 60000 }).then(() => editor.textContent('#guide-status'), () => 'nothing')
    const data = fs.existsSync(target) ? fs.readFileSync(target) : Buffer.alloc(0)
    const more = format === 'pdf' ? (data.toString('latin1').match(/\/Type\s*\/Page\b/g) ?? []).length >= 2 : format === 'docx' ? data.includes('word/media/step4.jpg') && !data.includes('word/media/step5.jpg') : (data.toString('utf8').match(/<img /g) ?? []).length === 4 && data.includes('Save a customer report')
    check(`Guide: saved as ${format.toUpperCase()}`, /Saved: My guide/.test(said) && data.subarray(0, magic.length).toString('latin1') === magic && data.length > least && more, `${said} ${data.length} bytes`)
    if (process.env.E2E_KEEP) fs.copyFileSync(target, path.join(process.env.E2E_KEEP, `guide.${format}`))
    await editor.evaluate(() => { document.getElementById('guide-status').textContent = '' })
  }
  await app.evaluate(({ dialog }) => { dialog.showSaveDialog = async () => ({ canceled: true }) })
  await editor.click('#guide-pdf')
  await sleep(2500)
  check('Guide: changing one’s mind when saving is no error', (await editor.textContent('#guide-status')) === '' && (await editor.isEnabled('#guide-pdf')))

  // a picture by hand, and back to the video
  await editor.keyboard.press('Escape')
  check('Guide: Esc goes back to the video, which has not changed', (await editor.isHidden('#guide')) && (await editor.evaluate(() => { const s = window.__editor.store; return JSON.stringify({ overlays: s.project.overlays.length, clips: JSON.stringify(s.project.clips) }) })) === JSON.stringify(plain))
  await editor.evaluate(() => window.__editor.store.seek(0.6))
  await editor.click('#make-guide')
  check('Guide: it is still there when it is opened again', (await g()).title === 'Save a customer report' && (await editor.inputValue('#guide-title')) === 'Save a customer report')
  await editor.click('#guide-add')
  check('Guide: a picture at the playhead can be added, in its place', (await ready(5)) && (await g()).steps[0].text === '' && Math.abs((await g()).steps[0].t - 0.6) < 0.05, JSON.stringify((await g()).steps[0]))
  await editor.setViewportSize?.({ width: 1000, height: 640 }).catch(() => undefined)
  const wide = await editor.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
  check('Guide: nothing sticks out in a small window', wide)
  await sleep(1600)
  const file = fs.readdirSync(path.join(userData, 'pending')).filter((f) => /^Recording (?!2020).*\.project\.json$/.test(f)).sort().pop()
  check('Guide: it is kept with the edit', !!file && /Save a customer report/.test(fs.readFileSync(path.join(userData, 'pending', file), 'utf8')), String(file))
  await editor.click('#guide-close')
  await app.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: false }) })
  await editor.click('#discard', { noWaitAfter: true }).catch(() => undefined)
  await sleep(1500)
}

module.exports = { guideSuite }
