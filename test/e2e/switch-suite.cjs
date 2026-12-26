'use strict'
// Recording again while the last video is still open, and still being saved. The editor goes on to the new recording. What was changed last in the old one is
// kept, nothing of the old one gets into the new one, and the new one is not taken for saved when the old one is.
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

async function switchSuite(o) {
  const before = await o.main.evaluate(() => window.api.getSettings())
  // (without projects a recording is cleared away once it has been saved: so it has to be known which one was saved)
  await o.setSettings(o.main, { micEnabled: false, systemAudio: false, autoZoom: false, clickRings: false, keepProjects: false })
  try {
    await switchSuiteInner(o)
  } finally {
    const { micEnabled, systemAudio, autoZoom, clickRings, keepProjects } = before
    await o.setSettings(o.main, { micEnabled, systemAudio, autoZoom, clickRings, keepProjects }).catch(() => undefined)
  }
}

async function switchSuiteInner({ app, main, userData, outDir, check, log, sleep, shot, record, setSettings, waitGone, FFMPEG }) {
  log('--- recording again while the last video is open, and being saved ---')
  const pending = path.join(userData, 'pending')
  const recordings = () => fs.readdirSync(pending).filter((f) => /^Recording [^.]*\.mp4$/.test(f)).sort()
  const had = new Set(recordings())
  const newest = () => recordings().filter((f) => !had.has(f))
  const project = (f) => JSON.parse(fs.readFileSync(path.join(pending, f.replace(/\.mp4$/, '.project.json')), 'utf8'))

  const one = await record(app, main, 'switch, first', { seconds: 3 })
  const [first] = newest()
  // a video that takes long to save
  const long = await one.editor.evaluate(() => {
    const s = window.__editor.store
    s.edit((p) => {
      const c = p.clips[0]
      const len = c.out - c.in
      return { ...p, clips: Array.from({ length: 30 }, (_, i) => ({ ...c, id: `long${i}`, start: i * len, look: { ...c.look, brightness: 0.1 } })) }
    })
    return s.duration
  })
  await one.editor.fill('#name', 'The long one')
  await one.editor.click('#save')
  await one.editor.waitForFunction(() => /[1-9]\d?%/.test(document.querySelector('#busy-detail')?.textContent ?? ''), null, { timeout: 60000 })

  // a new recording is made in the meantime; and the person goes on typing in the old video until the very last moment
  await one.editor.evaluate(() => {
    const name = document.getElementById('name')
    let n = 0
    setInterval(() => {
      name.value = `Changed last ${++n}`
      name.dispatchEvent(new Event('input', { bubbles: true }))
    }, 100)
  })
  const two = await record(app, main, 'switch, second', { seconds: 3 })
  const [, second] = newest()
  const now = await two.editor.evaluate(() => ({ clips: window.__editor.store.project.clips.length, d: window.__editor.store.duration, name: document.getElementById('name').value }))
  const target = path.join(outDir, 'The long one.mp4')
  const saving = !fs.existsSync(target) || spawnSync(FFMPEG, ['-v', 'error', '-i', target, '-t', '0.1', '-f', 'null', '-']).status !== 0
  check('Recording again: the editor goes on to the new recording, with nothing of the old one in it', !!second && now.clips === 1 && now.d < long / 4 && now.name === second.replace('.mp4', ''), JSON.stringify({ ...now, second, long, 'old one still being saved': saving }))
  const old = project(first)
  check('Recording again: what was changed last in the old video is kept', /^Changed last \d+$/.test(old.fileName) && old.project.clips.length === 30, JSON.stringify({ name: old.fileName, clips: old.project.clips.length }))
  await sleep(1500)
  check('Recording again: the new recording can be worked on while the old video is still being saved', await two.editor.isHidden('#busy'), await two.editor.textContent('#busy').catch(() => ''))
  await shot(two.editor, 'switch')

  // a late message of the old page belongs to the old recording
  await two.editor.evaluate(([name]) => window.editor.saveProject({ of: name, fileName: 'Told late', project: window.__editor.store.project }), [first])
  check('Recording again: changes are written down with the recording they are of', project(first).fileName === 'Told late' && project(second).fileName !== 'Told late', JSON.stringify([project(first).fileName, project(second).fileName]))

  // saving the new one has to wait, and says so
  if (saving) {
    await two.editor.click('#save', { timeout: 5000 }).catch(() => undefined)
    await sleep(700)
    const said = await two.editor.textContent('#busy')
    check('Recording again: saving the new one says that the old one is still being saved', /still being saved/.test(said), said.replace(/\s+/g, ' ').trim())
    if (/still being saved/.test(said)) await two.editor.click('#busy-cancel', { timeout: 5000 }).catch(() => undefined)
  }

  // the old one gets done, and the new one is not taken for saved
  for (let i = 0; i < 1200 && !(await main.evaluate(() => window.api.getStatus().then((s) => s.lastFile ?? ''))).includes('The long one'); i++) await sleep(250)
  const whole = /Duration: (\d+):(\d+):([\d.]+)/.exec(spawnSync(FFMPEG, ['-hide_banner', '-i', target], { encoding: 'utf8' }).stderr)
  const got = whole ? Number(whole[2]) * 60 + Number(whole[3]) : 0
  check('Recording again: the old video was saved whole', Math.abs(got - long) < 0.5, `${got} s of ${long.toFixed(1)} s`)
  await sleep(800)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('editor.html'))?.close())
  await sleep(1500)
  check('Recording again: closing the window does not clear away the new recording, which was never saved', fs.existsSync(path.join(pending, second)), recordings().join(', '))

  // tidy up: both are thrown away
  await app.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: false }) })
  for (let i = 0; i < 3 && newest().length; i++) {
    let ed = app.windows().find((w) => !w.isClosed() && w.url().includes('editor.html'))
    if (!ed) {
      await main.click('#review').catch(() => undefined)
      await sleep(1500)
      ed = app.windows().find((w) => !w.isClosed() && w.url().includes('editor.html'))
    }
    if (!ed) break
    await ed.waitForFunction(() => window.__editor?.store?.project, null, { timeout: 30000 }).catch(() => undefined)
    await ed.click('#discard', { noWaitAfter: true }).catch(() => undefined)
    await sleep(1200)
  }
  await waitGone(app, 'editor.html', 30000)
  check('Recording again: both can be thrown away', newest().length === 0, newest().join(', '))
}

module.exports = { switchSuite }
