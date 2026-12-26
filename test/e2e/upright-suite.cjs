'use strict'
// The upright version, used the way a person uses it, and the saved video looked at: is what was clicked in the picture at the moment of the click?
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

async function uprightSuite({ app, main, userData, outDir, isWin, check, log, sleep, shot, record, setSettings, waitForWindow, FFMPEG }) {
  log('--- upright version ---')
  await setSettings(main, { autoZoom: false, clickRings: false, showKeys: false, keepProjects: false, countdown: 1, micEnabled: true, systemAudio: isWin })
  // the screen: a light one with four coloured squares; what matters below is where they are in the saved video
  const D = await app.evaluate(async ({ BrowserWindow, screen }) => {
    const b = screen.getPrimaryDisplay().bounds
    const w = new BrowserWindow({ ...b, frame: false, skipTaskbar: true, alwaysOnTop: true, webPreferences: { backgroundThrottling: false } })
    const box = (x, y, color) => `<div style="position:fixed;left:${x}%;top:${y}%;width:6%;height:10%;background:${color}"></div>`
    await w.loadURL(`data:text/html,<title>squares</title><body style="margin:0;background:%23f0f0f0">${box(5, 45, '%23ff0000')}${box(89, 45, '%230000ff')}${box(47, 20, '%2300c000')}`)
    w.setBounds(b)
    return { w: b.width, h: b.height }
  })
  const { editor } = await record(app, main, 'upright', { seconds: 9 })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.webContents.getURL().startsWith('data:'))?.destroy())
  const dir = path.join(userData, 'pending')
  const file = path.join(dir, fs.readdirSync(dir).filter((f) => /^Recording (?!2020).*\d\.mp4$/.test(f)).sort().pop())
  // the clicks (they are told directly: that real ones are noticed is what "clicks" tests), a zoom, a caption, a title and a shortcut
  const total = await editor.evaluate(() => {
    const s = window.__editor.store
    s.edit((p) => ({
      ...p, clicks: { at: [{ t: 1.5, x: 0.08, y: 0.5 }, { t: 4, x: 0.92, y: 0.5 }, { t: 6.5, x: 0.1, y: 0.5 }], ring: true, color: '#fbbf24' },
      overlays: [...p.overlays, { id: 'z1', kind: 'zoom', start: 3, end: 5, fade: false, x: 0.4, y: 0.4, w: 0.2, h: 0.2, ease: 0.5 }],
      // (with the computer's sound on, the voice is a sound track of its own)
      transcripts: Object.fromEntries(['recording', 'recording-mic'].map((media) => [media, { media, language: 'en', made: 1, segments: [{ id: 's1', start: 3.2, end: 5.2, text: 'These words have to fit on a telephone' }] }]))
    }))
    return s.duration
  })
  const before = await editor.evaluate(() => JSON.stringify(window.__editor.store.project))
  await editor.click('#make-upright')
  check('Upright: opens with both choices on, and nothing made yet', (await editor.isVisible('#upright')) && (await editor.isChecked('#up-follow')) && (await editor.isChecked('#up-captions')) && (await editor.isHidden('#up-video')))
  await editor.click('#up-watch')
  const shown = await editor.waitForFunction(() => { const v = document.getElementById('up-video'); return !v.hidden && v.videoWidth > 0 && v.readyState >= 2 }, null, { timeout: 120000 }).then(() => true, () => false)
  const pv = await editor.evaluate(() => { const v = document.getElementById('up-video'); v.pause(); v.currentTime = 4; return { w: v.videoWidth, h: v.videoHeight, d: v.duration } })
  await sleep(700)
  await shot(editor, 'upright')
  check('Upright: it can be watched first, tall and just as long', shown && Math.abs(pv.w / pv.h - 9 / 16) < 0.01 && Math.abs(pv.d - total) < 0.2, JSON.stringify({ ...pv, total }))
  const saved = (name) => fs.readdirSync(outDir).filter((f) => f.includes('(upright)') && f.includes(name)).map((f) => path.join(outDir, f))
  const save = async (name) => {
    await editor.evaluate((n) => { const el = document.getElementById('name'); if (el) el.value = n }, name)
    await editor.click('#up-save')
    await editor.waitForFunction(() => /Saved|could not|Could not/.test(document.getElementById('up-status').textContent), null, { timeout: 180000 }).catch(() => undefined)
    return saved(name).sort().pop()
  }
  /** Pixels of the saved video at a moment, as a small picture. */
  const frame = (f, t) => { const r = spawnSync(FFMPEG, ['-v', 'error', '-ss', String(t), '-i', f, '-frames:v', '1', '-vf', 'scale=108:192', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], { maxBuffer: 1e8 }); return r.stdout }
  const find = (px, is) => { let [n, x, y] = [0, 0, 0]; for (let i = 0; i < px.length; i += 3) if (is(px[i], px[i + 1], px[i + 2])) { n++; x += (i / 3) % 108; y += Math.floor(i / 3 / 108) } return n < 12 ? null : { n, x: x / n / 108, y: y / n / 192 } }
  const red = (r, g, b) => r > 180 && g < 90 && b < 90
  const blue = (r, g, b) => b > 180 && g < 90 && r < 90
  const dark = (r, g, b) => r < 110 && g < 110 && b < 110

  const one = await save('one')
  const probe = one ? spawnSync(FFMPEG, ['-hide_banner', '-i', one], { encoding: 'utf8' }).stderr : ''
  const len = /Duration: (\d+):(\d+):([\d.]+)/.exec(probe)
  check('Upright: saved as an ordinary MP4 of 1080 × 1920 that every phone plays, with its sound', /h264[^\n]*yuv420p[^\n]*1080x1920(,| \[SAR 1:1)/.test(probe) && /Audio: aac/.test(probe) && !!len && Math.abs(Number(len[2]) * 60 + Number(len[3]) - total) < 0.2, probe.split('\n').filter((l) => /Stream|Duration/.test(l)).join(' ').slice(0, 300))
  if (one) {
    const seen = [[1.5, red], [4, blue], [6.5, red]].map(([t, is]) => find(frame(one, t), is))
    check('Upright: at every click, what was clicked is in the picture', seen.every((s) => s && s.x > 0.05 && s.x < 0.95 && Math.abs(s.y - 0.5) < 0.03), JSON.stringify(seen))
    const calm = [4.5, 5].map((t) => find(frame(one, t), blue)?.x ?? -1)
    check('Upright: between clicks the picture stands still', Math.abs(calm[0] - calm[1]) < 0.012, JSON.stringify(calm))
    const words = find(frame(one, 4.6), (r, g, b) => dark(r, g, b))
    check('Upright: the captions are there, whole, above where the apps put their buttons', !!words && Math.abs(words.x - 0.5) < 0.06 && words.y > 0.62 && words.y < 0.82, JSON.stringify(words))
    if (process.env.E2E_KEEP) fs.copyFileSync(one, path.join(process.env.E2E_KEEP, 'upright.mp4'))
  }
  check('Upright: the edit itself has not changed', (await editor.evaluate(() => JSON.stringify(window.__editor.store.project))) === before)

  // the other choices
  await editor.click('#up-follow')
  await editor.click('#up-captions')
  check('Upright: after another choice the old copy is no longer shown', await editor.isHidden('#up-video'))
  const two = await save('two')
  if (two) {
    const g = find(frame(two, 4), (r, gr, b) => gr > 150 && r < 90 && b < 90)
    check('Upright: without following it shows the middle, and without captions there are none', !!g && Math.abs(g.x - 0.5) < 0.05 && !find(frame(two, 4), blue) && !find(frame(two, 4.6), dark), JSON.stringify(g))
  } else check('Upright: without following it shows the middle, and without captions there are none', false, 'not saved')

  // with a background, a title card and a face-camera window: still 1080 × 1920, and the title fits
  await editor.keyboard.press('Escape')
  check('Upright: Esc goes back to editing', (await editor.isHidden('#upright')) && !(await editor.evaluate(() => document.querySelector('.editor').inert)))
  await editor.evaluate(() => window.__editor.store.edit((p) => {
    const c = p.clips[0]
    const card = { ...c, id: 'cardx', kind: 'image', media: 'card', name: 'Title', start: 0, in: 0, out: 2, speed: 1, hasAudio: false, card: { title: 'Quarterly demonstration', subtitle: 'For everyone', bg: ['#000000', '#000000'], color: '#ffffff', font: 'sans', align: 'center' } }
    return { ...p, backdrop: { colors: ['#7c3aed', '#7c3aed'], pad: 0.06, radius: 24, shadow: true }, clips: [card, ...p.clips.map((x) => ({ ...x, start: x.start + 2 }))] }
  }))
  await editor.click('#make-upright')
  const three = await save('three')
  if (three) {
    const p3 = spawnSync(FFMPEG, ['-hide_banner', '-i', three], { encoding: 'utf8' }).stderr
    const px = frame(three, 1)
    const letters = find(px, (r, g, b) => r > 200 && g > 200 && b > 200)
    // the words stay clear of both sides of the black card
    let edge = 0
    for (let y = 60; y < 130; y++) for (const x of [9, 10, 97, 98]) { const i = (y * 108 + x) * 3; if (px[i] > 150 && px[i + 1] > 150) edge++ }
    const violet = [px[(96 * 108 + 1) * 3], px[(96 * 108 + 1) * 3 + 1], px[(96 * 108 + 1) * 3 + 2]]
    check('Upright: with a title and a background: the size stays, the title fits, the background goes round it', /1080x1920/.test(p3) && !!letters && Math.abs(letters.x - 0.5) < 0.05 && !edge && Math.abs(violet[0] - 124) < 25 && violet[2] > 200, JSON.stringify({ letters, edge, violet }))
    if (process.env.E2E_KEEP) fs.copyFileSync(three, path.join(process.env.E2E_KEEP, 'upright3.mp4'))
  } else check('Upright: with a title and a background: the size stays, the title fits, the background goes round it', false, await editor.textContent('#up-status'))
  await editor.click('#up-close')

  // only the upright copy was saved: closing the editor must not clear the recording away
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('editor.html'))?.close())
  await sleep(1500)
  check('Upright: with only this copy saved, the recording itself is kept when the editor is closed', fs.existsSync(file), path.basename(file))
  // …and it opens again as it was left; then it is thrown away, so nothing is waiting for whatever is tested next
  await app.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: false }) })
  await main.click('#review')
  const again = await waitForWindow(app, 'editor.html')
  const back = await again.waitForFunction(() => window.__editor?.store?.project.clips.length, null, { timeout: 30000 }).then((x) => x.jsonValue(), () => 0)
  check('Upright: and it can be opened again as it was left', back === 2, `${back} pieces`)
  await again.click('#discard', { noWaitAfter: true }).catch(() => undefined)
  for (let n = 0; n < 100 && (!again.isClosed() || fs.existsSync(file)); n++) await sleep(100)
  check('Upright: Discard clears it away', !fs.existsSync(file))
  void D
}

module.exports = { uprightSuite }
