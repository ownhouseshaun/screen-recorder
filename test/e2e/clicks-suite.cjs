'use strict'
// Clicks while recording → rings in the picture, and a click with Z right after it → a zoom on the timeline (never without the Z). On Windows with a real mouse,
// a real keyboard and the real helper; elsewhere a stand-in for them. A corner of the screen turns from black to white (and back) at every press, so the video itself says when each
// click really happened. (On Windows real-mouse.ps1 draws that corner: a web page can take seconds to repaint on a computer without a GPU.)
const fs = require('node:fs')
const path = require('node:path')
const { startable } = require('./names-helper.cjs')
const { spawn, spawnSync } = require('node:child_process')

const A = [0.25, 0.3], B = [0.72, 0.68]
const PAD = 60 // side of the coloured squares under the two spots

const PAGE = `<!doctype html><title>clicks</title><style>
body{margin:0;background:#000;overflow:hidden;cursor:default}body.on{background:#fff}
i{position:absolute;width:${PAD}px;height:${PAD}px;margin:-${PAD / 2}px;left:${A[0] * 100}vw;top:${A[1] * 100}vh;background:#f0f}
b{position:absolute;width:${PAD}px;height:${PAD}px;margin:-${PAD / 2}px;left:${B[0] * 100}vw;top:${B[1] * 100}vh;background:#00f}
</style><i></i><b></b><script>window.seen=[];const flip=(at)=>{const k={down:typeof at==='number'?at:Date.now()};seen.push(k);document.body.classList.toggle('on')};addEventListener('mousedown',flip);window.typed='';addEventListener('keydown',(e)=>typed+=e.key)</script>`

async function clicksSuite(c) {
  const { app, main, userData, outDir, isWin, check, log, sleep, shot, record, setSettings, finishSaved, ff, FFMPEG } = c
  log('--- clicks: automatic zooms and rings ---')
  const pend = () => fs.readdirSync(path.join(userData, 'pending')).filter((f) => !/^Recording 2020/.test(f))
  await setSettings(main, { autoZoom: true, clickRings: true, keepProjects: true, countdown: 1, systemAudio: isWin, micEnabled: true })

  const helpers = () => (isWin ? spawnSync('tasklist', ['/FI', 'IMAGENAME eq snap-helper.exe', '/NH'], { encoding: 'utf8', windowsHide: true }).stdout.match(/snap-helper/g) ?? [] : []).length
  const screenOf = () => app.evaluate(({ screen }) => { const d = screen.getPrimaryDisplay(); return { ...d.bounds, f: d.scaleFactor } })
  const scr = await screenOf()

  let mouse = null
  if (isWin) {
    mouse = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'real-mouse.ps1')], { windowsHide: true })
    await new Promise((r) => mouse.stdout.once('data', r))
  }
  const openTarget = () => app.evaluate(async ({ BrowserWindow, screen }, html) => {
    const d = screen.getPrimaryDisplay()
    const w = new BrowserWindow({ ...d.bounds, frame: false, resizable: false, skipTaskbar: true, alwaysOnTop: true, webPreferences: { backgroundThrottling: false } }) // (on top: an earlier part's clicks can have brought another program to the front)
    await w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html))
    w.setBounds(d.bounds)
    w.focus()
  }, PAGE)
  const inTarget = (js) => app.evaluate(({ BrowserWindow }, code) => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.webContents.getURL().startsWith('data:'))?.webContents.executeJavaScript(code), js)
  const closeTarget = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.webContents.getURL().startsWith('data:'))?.destroy())
  /** On Windows: when each press was made, and when the corner had changed. */
  const pressed = []
  /** Presses the button at a place on the screen (fractions of it, or pixels with `px`). */
  const click = async ([x, y], px = false) => {
    const X = Math.round(px ? x * scr.f : (scr.x + x * scr.width) * scr.f), Y = Math.round(px ? y * scr.f : (scr.y + y * scr.height) * scr.f)
    last = { X, Y }
    if (isWin) {
      const done = new Promise((r) => mouse.stdout.once('data', r))
      mouse.stdin.write(`${X} ${Y}\n`)
      const m = /done (\d+) (\d+)/.exec(String(await done))
      if (!px) pressed.push({ down: Number(m?.[1]), shown: Number(m?.[2]) })
      return
    }
    const at = Date.now()
    if (!px) await inTarget(`flip(${at})`)
    fs.appendFileSync(process.env.SCREEN_SNAP_MOUSE_FILE, `down ${at} ${X} ${Y}\nup ${at + 60} ${X} ${Y}\n`)
  }

  /** Presses Z, as a person does right after a click to have the video zoom in there. */
  let last = null
  const pressZ = async () => {
    await sleep(350)
    if (!isWin) return fs.appendFileSync(process.env.SCREEN_SNAP_MOUSE_FILE, `zoom ${Date.now()} ${last.X} ${last.Y}\n`)
    const done = new Promise((r) => mouse.stdout.once('data', r))
    mouse.stdin.write('press 90 \n')
    const said = String(await done).trim()
    if (said !== 'pressed') throw new Error(said)
  }

  /** On Windows: the mouse is really moved about, as a person does between two clicks. (Jumping from spot to spot isn't the same: the
   *  helper once went deaf after some seconds of movement, and no test noticed.) */
  const wander = async () => {
    if (!isWin) return
    const done = new Promise((r) => mouse.stdout.once('data', r))
    mouse.stdin.write('move 6000\n')
    await done
  }

  if (isWin) {
    const exe = startable(await app.evaluate(({ app: x }) => (x.isPackaged ? `${process.resourcesPath}\\bin\\snap-helper.exe` : `${x.getAppPath()}\\resources\\win\\snap-helper.exe`)))
    const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'mouse-helper.ps1'), exe], { encoding: 'utf8', windowsHide: true, timeout: 180000 })
    check('Clicks: the helper goes on hearing them however much the mouse is moved about', /^8 of 8 /m.test(r.stdout), `${r.stdout}${r.stderr}`.trim().slice(0, 300))
    const k = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'zoom-helper.ps1'), exe], { encoding: 'utf8', windowsHide: true, timeout: 180000 })
    const typed = (name) => new RegExp(`^${name}: \\[(.*)\\]\\r?$`, 'm').exec(k.stdout)?.[1]
    const all = `${k.stdout}${k.stderr}`.trim().slice(0, 700)
    log(all.replace(/\r?\n/g, ' | '))
    check('Click and Z: it is noticed, at the place of the click, and no “z” is typed', typed('click, Z') === '' && typed('going on: click, Z') === '' && /^zoomed at: 500,450 501,450 504,450 507,450\r?$/m.test(k.stdout), all)
    check('Click and Z: held down it is one zoom, and still nothing is typed', typed('click, Z held down') === '', all)
    check('Click and Z: at any other time a Z is just a letter: later, after another key, as a capital, the next ones', typed('click, a while, z') === 'z' && typed('click, az') === 'az' && typed('click, capital Z') === 'Z' && typed('click, Z, and then zz') === 'zz', all)
    check('Click and Z: while the recording is paused, and after it, a Z is just a letter too', typed('paused: click, z') === 'z' && typed('click, paused, z') === 'z' && typed('helper gone: click, z') === 'z', all)
    check('Click and Z: a click on the app’s own bar is not a spot to zoom in on, and a Z after it is a letter', typed('on the bar: click, z') === 'z' && /^zoomed on the bar: 0\r?$/m.test(k.stdout), all)
    check('Click and Z: nothing that is typed is passed on', /^anything else said: *\r?$/m.test(k.stdout), all)
  }

  await openTarget()
  // elsewhere: a second, independent capture of an empty corner, with the clock time of every picture: it says when the window really changed on the screen
  const corner = [Math.round((scr.x + scr.width * 0.06) * scr.f), Math.round((scr.y + scr.height * 0.92) * scr.f)]
  const witness = isWin ? null : spawn(FFMPEG, ['-hide_banner', '-nostats', '-copyts', '-f', 'x11grab', '-framerate', '60', '-draw_mouse', '0', '-video_size', '32x32', '-i', `${process.env.DISPLAY}+${corner[0]},${corner[1]}`,
    '-vf', 'format=gray,showinfo', '-f', 'null', '-'])
  let told = ''
  witness?.stderr.setEncoding('utf8').on('data', (d) => (told += d))
  let listening = 0
  let barAt = null
  const { editor, barVisible } = await record(app, main, 'clicks', {
    seconds: 2.5,
    during: async () => {
      listening = helpers()
      await click(A)
      await pressZ()
      await sleep(1200)
      await wander()
      await sleep(1200)
      await click(B)
      await sleep(700)
      // the app's own bar: Pause and Stop aren't part of the story
      barAt = await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('bar.html')); return w?.isVisible() ? w.getBounds() : null })
      if (barAt) await click([barAt.x + 6, barAt.y + 6], true)
      await sleep(600)
      await main.evaluate(() => window.api.togglePause())
      for (let i = 0; i < 100 && (await main.evaluate(() => window.api.getStatus().then((s) => s.state))) !== 'paused'; i++) await sleep(100)
      await click(B) // while paused: not in the video
      if (isWin) await pressZ()
      await inTarget('document.body.classList.remove("on")')
      await sleep(500)
      await main.evaluate(() => window.api.togglePause())
      for (let i = 0; i < 200 && (await main.evaluate(() => window.api.getStatus().then((s) => s.state))) !== 'recording'; i++) await sleep(100)
      await wander()
      await sleep(6000)
      await click(A)
      await pressZ()
      await sleep(3500)
    }
  })
  const seen = await inTarget('seen')
  const typed = await inTarget('typed')
  witness?.kill()
  // (pts is in microseconds since 1970; pts_time is rounded too far)
  const lit = [...told.matchAll(/ pts: *(\d{15,}) .*?mean:\[(\d+)/g)].map((m) => ({ at: Number(m[1]) / 1000, on: Number(m[2]) > 128 }))
  const changes = lit.filter((k, i) => i && k.on !== lit[i - 1].on).map((k) => k.at)
  await closeTarget()
  if (isWin) check('Clicks: one helper listens while recording, and none is left afterwards', listening === 1 && helpers() === 0, `${listening} then ${helpers()}`)

  const state = () => editor.evaluate(() => { const p = window.__editor.store.project; return { clicks: p.clicks, zooms: p.overlays.filter((o) => o.kind === 'zoom'), clips: p.clips, duration: window.__editor.store.duration, size: window.__editor.store.outputSize } })
  let s = await state()
  const at = (s.clicks?.at ?? []).filter((k) => !k.up)
  check('Clicks: the three clicks in the video are there (not the one while paused, nor the one on the bar)', at.length === 3, JSON.stringify(s.clicks))
  const spot = (k, q) => !!k && Math.abs(k.x - q[0]) < 0.01 && Math.abs(k.y - q[1]) < 0.01
  check('Clicks: each at the place it was made', spot(at[0], A) && spot(at[1], B) && spot(at[2], A), at.map((k) => `${k.x},${k.y}`).join(' | '))

  // when the picture itself changed: the brightness of an empty corner, frame by frame
  const file = path.join(userData, 'pending', pend().find((f) => /^Recording .*\.mp4$/.test(f) && !/\.(camera|proxy|recording\d*)\.mp4$/.test(f)))
  const levels = spawnSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-i', file, '-vf', 'crop=iw/20:ih/20:iw*0.05:ih*0.9,scale=1:1:flags=area,format=gray', '-f', 'rawvideo', '-'], { maxBuffer: 1 << 28 }).stdout
  const flips = []
  for (let i = 1; i < levels.length; i++) if ((levels[i] > 128) !== (levels[i - 1] > 128)) flips.push(i / 60)
  // (the picture is made black again during the pause, so that can show as a change too: only the ones near a click count)
  const late = at.map((k) => Math.round(1000 * (flips.reduce((m, f) => (Math.abs(f - k.t) < Math.abs(m - k.t) ? f : m), 1e9) - k.t)))
  // how long the window itself took to change, at the most (the press while paused is the third): the video must show it after the press, and
  // no later than a tenth of a second after that
  const own = isWin
    ? [pressed[0], pressed[1], pressed[3]].map((k) => (k ? k.shown - k.down : NaN))
    : [seen[0], seen[1], seen[3]].map((k) => Math.round((changes.find((w) => k && w >= k.down) ?? NaN) - (k?.down ?? NaN)))
  check('Clicks: each at its moment in the video, also after a pause (within a tenth of a second)', late.length === 3 && late.every((ms, i) => ms > -50 && ms <= own[i] + 100), `${late.join(', ')} ms after the click in the video, ${own.join(', ')} ms on the screen itself; flips at ${flips.map((f) => f.toFixed(2)).join(', ')}`)
  const logs = fs.readdirSync(path.join(userData, 'logs')).filter((f) => /^recording/.test(f)).sort()
  log((fs.readFileSync(path.join(userData, 'logs', logs[logs.length - 1]), 'utf8').match(/> first picture.*/g) ?? ['no clock lines']).join(' | '))

  const covers = (z, k) => z.start + z.ease <= k.t + 0.01 && z.end - z.ease >= k.t && k.x > z.x && k.x < z.x + z.w && k.y > z.y && k.y < z.y + z.h
  if (isWin) check('Click and Z: the program that is recorded got the Z that was pressed while paused, and none of those that meant “zoom”', typed === 'z', typed)
  check('Click and Z: the zooms are on the timeline when the editor opens: where Z was pressed, and none for the click without it', s.zooms.length === 2 && [at[0], at[2]].every((k) => s.zooms.some((z) => covers(z, k))) && !s.zooms.some((z) => covers(z, at[1])) && (await editor.locator('.blk.k-zoom').count()) === 2, JSON.stringify(s.zooms.map((z) => [z.start.toFixed(2), z.end.toFixed(2), z.x.toFixed(2), z.y.toFixed(2)])))
  const sight = await editor.evaluate(() => {
    const box = document.getElementById('tl-scroll').getBoundingClientRect()
    return { note: document.getElementById('stage-msg').textContent, seen: [...document.querySelectorAll('.blk.k-zoom')].map((b) => b.getBoundingClientRect()).filter((r) => r.left >= box.left && r.right <= box.right).length }
  })
  check('Click and Z: when the editor opens it says when it zooms in, and all of them are in sight on the timeline', /^It zooms in where you clicked and pressed Z, at \d+:\d\d and \d+:\d\d\./.test(sight.note) && sight.seen === 2, JSON.stringify(sight))
  check('Auto zoom: nothing to undo yet (it is how the video starts out)', await editor.isDisabled('#undo'))

  // the preview
  const seek = async (t) => { await editor.evaluate((v) => window.__editor.store.seek(v), t); await sleep(700) }
  await seek(at[0].t + 0.2)
  const look = await editor.evaluate(() => {
    const r = document.querySelector('.click-ring'), f = document.getElementById('frame').getBoundingClientRect(), b = r?.getBoundingClientRect()
    return { shown: !!r && r.style.display !== 'none', x: b ? (b.x + b.width / 2 - f.x) / f.width : 0, y: b ? (b.y + b.height / 2 - f.y) / f.height : 0, zoom: document.getElementById('layers').style.transform }
  })
  const want = (() => { const z = s.zooms[0], f = 1 / z.w; return [(at[0].x - z.x) * f, (at[0].y - z.y) * f] })()
  check('Rings: the preview shows one at the click, where the zoom has put it', look.shown && Math.abs(look.x - want[0]) < 0.01 && Math.abs(look.y - want[1]) < 0.01 && /scale\(2\)/.test(look.zoom), JSON.stringify({ look, want }))
  await shot(editor, 'clicks-preview')
  await seek(at[0].t + 1)
  check('Rings: and it is gone a moment later', await editor.evaluate(() => document.querySelector('.click-ring').style.display === 'none'))

  // the panel
  await editor.click('#tool-zoom')
  check('Auto zoom: the Zoom panel says how many there are', /^2 zooms where you clicked and pressed Z/.test(await editor.textContent('#auto-zoom-count')), await editor.textContent('#auto-zoom-count'))
  await shot(editor, 'clicks-panel')
  await editor.selectOption('#auto-zoom-level', 'close')
  s = await state()
  check('Auto zoom: "Very close" makes them closer', s.zooms.length === 2 && s.zooms.every((z) => Math.abs(1 / z.w - 2.8) < 0.01), JSON.stringify(s.zooms.map((z) => 1 / z.w)))
  await editor.selectOption('#auto-zoom-level', 'normal')
  // every click: only when the person asks for that
  await editor.click('#auto-zoom-clicks')
  s = await state()
  check('Auto zoom: “Zoom in at every click” does that, when it is asked for', s.zooms.length === 3 && at.every((k) => s.zooms.some((z) => covers(z, k))) && /^3 zooms from your clicks/.test(await editor.textContent('#auto-zoom-count')), JSON.stringify(s.zooms.map((z) => [z.start, z.end])))
  await editor.click('#auto-zoom-make')
  s = await state()
  check('Auto zoom: and “Make them again” goes back to where Z was pressed', s.zooms.length === 2, String(s.zooms.length))
  // one changed by hand stays when the rest are made again
  await editor.click('.blk.k-zoom >> nth=0')
  const picked = await editor.evaluate(() => window.__editor.store.selection.id)
  await editor.evaluate((id) => window.__editor.store.patchOverlay(id, { ease: 0.5 }), picked)
  await editor.click('#auto-zoom-make')
  s = await state()
  check('Auto zoom: one that was changed stays when they are made again', s.zooms.length === 2 && s.zooms.some((z) => z.id === picked && z.auto === 'changed' && z.ease === 0.5), JSON.stringify(s.zooms.map((z) => [z.auto, z.ease])))
  await editor.click('#auto-zoom-clear')
  check('Auto zoom: "Remove them all" takes them all away', (await state()).zooms.length === 0)
  await editor.uncheck('#click-ring')
  const plain = await state()
  await editor.click('#undo')
  await editor.click('#undo')
  s = await state()
  check('Auto zoom: rings can be switched off, and Undo brings everything back', plain.clicks.ring === false && s.clicks.ring === true && s.zooms.length === 2)

  // the saved video
  await editor.fill('#name', 'With zooms')
  await editor.click('#save')
  await finishSaved(app, editor, 240000)
  const saved = path.join(outDir, 'With zooms.mp4')
  const { width: W, height: H } = s.size
  const picture = (t) => spawnSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-ss', String(t), '-i', saved, '-frames:v', '1', '-vf', 'format=rgb24', '-f', 'rawvideo', '-'], { maxBuffer: 1 << 28 }).stdout
  /** The box round every pixel that passes. */
  const find = (buf, is) => {
    let [n, x0, y0, x1, y1] = [0, 1e9, 1e9, -1, -1]
    for (let i = 0, p = 0; i + 2 < buf.length; i += 3, p++) {
      if (!is(buf[i], buf[i + 1], buf[i + 2])) continue
      const x = p % W, y = Math.floor(p / W)
      n++
      x0 = Math.min(x0, x), x1 = Math.max(x1, x), y0 = Math.min(y0, y), y1 = Math.max(y1, y)
    }
    if (!n && buf.length) return { n, corner: [...buf.subarray(0, 3)], spot: [...buf.subarray((Math.floor(H * A[1]) * W + Math.floor(W * A[0])) * 3).subarray(0, 3)] }
    return { n, x: (x0 + x1 + 1) / 2 / W, y: (y0 + y1 + 1) / 2 / H, w: x1 - x0 + 1, h: y1 - y0 + 1 }
  }
  const pink = (r, g, b) => r > 190 && b > 190 && g < 90
  const amber = (r, g, b) => r > 170 && g > 110 && b < 100 && r > g
  const side = PAD * scr.f
  const before = find(picture(0.2), pink)
  const zoomed = find(picture(at[0].t - 0.1), pink)
  const z0 = s.zooms.find((z) => covers({ ...z, ease: 0.5 }, at[0]))
  const place = [(at[0].x - z0.x) / z0.w, (at[0].y - z0.y) / z0.h]
  check('Auto zoom: the saved video starts with the whole screen', Math.abs(before.w - side) <= 3 && Math.abs(before.x - A[0]) < 0.01, JSON.stringify(before))
  check('Auto zoom: and has zoomed in on the spot by the time of the click, as the preview shows', Math.abs(zoomed.w - side * 2) <= 5 && Math.abs(zoomed.x - place[0]) < 0.01 && Math.abs(zoomed.y - place[1]) < 0.01, JSON.stringify({ zoomed, place }))
  const none = find(picture(at[0].t - 0.1), amber), ring = find(picture(at[0].t + 0.25), amber), after = find(picture(at[0].t + 0.9), amber)
  check('Rings: the saved video shows a ring round the click, only then', none.n < 40 && after.n < 40 && ring.n > 400 && Math.abs(ring.x - place[0]) < 0.02 && Math.abs(ring.y - place[1]) < 0.02 && ring.w > side, JSON.stringify({ none: none.n, ring, after: after.n }))
  const i = ff(['-hide_banner', '-i', saved]).stderr
  const d = /Duration: (\d+):(\d+):([\d.]+)/.exec(i)
  check('Auto zoom: the saved video is as long as the recording, the same size, with its sound', Math.abs(Number(d[2]) * 60 + Number(d[3]) - s.duration) < 0.2 && i.includes(`${W}x${H}`), `${d[0]} of ${s.duration.toFixed(2)} s`)

  // opened again: as it was left, and nothing new put in
  await main.waitForSelector('#projects:not([hidden])', { timeout: 10000 })
  const folded = (await main.getAttribute('#projects-fold', 'aria-expanded')) === 'false'
  if (folded) await main.click('#projects-fold')
  await main.click('#project-list .prow .open')
  const again = await c.waitForWindow(app, 'editor.html', 30000)
  await again.waitForFunction(() => window.__editor?.store?.project, null, { timeout: 30000 })
  const back = await again.evaluate(() => { const p = window.__editor.store.project; return { z: p.overlays.map((o) => [o.id, o.auto]), n: p.clicks.at.length } })
  check('Auto zoom: opening the project again brings back the same zooms', JSON.stringify(back.z) === JSON.stringify(s.zooms.map((z) => [z.id, z.auto])) && back.n === s.clicks.at.length, JSON.stringify(back))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('editor.html'))?.close())
  await sleep(1500)
  await app.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: false }) })
  await main.click('#project-list .prow .del')
  await main.waitForFunction(() => document.getElementById('projects').hidden, null, { timeout: 10000 }).catch(() => undefined)
  // (the app remembers whether the list is open: leave it for the next part as it was)
  if (folded) await main.evaluate(() => document.getElementById('projects-fold').click())
  check('Clicks: deleting the recording deletes the clicks with it', !pend().some((f) => /clicks/.test(f)), pend().join(', '))

  // switched off in Settings: nobody looks at the mouse, and an untouched recording is saved exactly as it was recorded
  await setSettings(main, { autoZoom: false, clickRings: false, clickNames: false, keepProjects: false })
  await openTarget()
  let quiet = 0
  const { editor: ed2 } = await record(app, main, 'clicks-off', { seconds: 1.5, during: async () => { quiet = helpers(); await click(A); await sleep(1500) } })
  await closeTarget()
  const off = await ed2.evaluate(() => { const p = window.__editor.store.project; return { overlays: p.overlays.length, clicks: p.clicks?.at.length ?? 0 } })
  check('Clicks: with the switches off nothing listens and there are no zooms or rings', quiet === 0 && off.overlays === 0 && off.clicks === 0 && !pend().some((f) => /clicks/.test(f)), JSON.stringify({ quiet, off }))
  await ed2.fill('#name', 'No zooms')
  await ed2.click('#save')
  await finishSaved(app, ed2, 60000)
  await setSettings(main, { autoZoom: true, clickRings: true })
  mouse?.stdin.end()
  void barVisible
}

module.exports = { clicksSuite }
