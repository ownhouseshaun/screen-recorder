'use strict'
// One long recording (E2E_SOAK minutes, 40 by default), with sound, a pause in the middle, and somebody's work on the screen: is everything in the video, do picture and
// sound still run together at the end, does the app need more and more memory, and how long does it take until the editor is there?
const fs = require('node:fs')
const path = require('node:path')

async function soakSuite({ app, main, userData, isWin, check, log, sleep, setSettings, waitForWindow, ff, info, FFMPEG }) {
  const minutes = Number(process.env.E2E_SOAK) || 40
  log(`--- soak: one recording of ${minutes} minutes ---`)
  await setSettings(main, { mode: 'fullscreen', autoZoom: true, clickRings: true, clickNames: true, countdown: 0, micEnabled: true, systemAudio: isWin, camera: false, keepProjects: false, quality: 'maximum', fps: 60 })
  // something that moves all the time, on the whole screen
  await app.evaluate(async ({ BrowserWindow, screen }) => {
    const w = new BrowserWindow({ ...screen.getPrimaryDisplay().bounds, frame: false, skipTaskbar: true, webPreferences: { backgroundThrottling: false } })
    await w.loadURL('data:text/html,' + encodeURIComponent('<!doctype html><title>soak</title><body style="margin:0;background:#123;color:#fff;font:40px sans-serif"><div id=t></div><canvas id=c width=900 height=500></canvas>'))
    await w.webContents.executeJavaScript(`{const x=c.getContext('2d');let n=0;setInterval(()=>{n++;t.textContent=new Date().toISOString();x.fillStyle='hsl('+n%360+' 80% 50%)';x.fillRect(Math.random()*800,Math.random()*400,100,100)},50)}`)
  })
  const status = () => main.evaluate(() => window.api.getStatus())
  const until = async (ok, ms) => { const t0 = Date.now(); for (;;) { const s = await status(); if (ok(s)) return s; if (Date.now() - t0 > ms) return null; await sleep(200) } }
  const memory = () => app.evaluate(({ app: a }) => Math.round(a.getAppMetrics().reduce((n, p) => n + p.memory.workingSetSize, 0) / 1024))
  await main.click('#tab-record')
  await main.click('#record')
  check('Soak: (it records)', !!(await until((s) => s.state === 'recording', 60000)))
  const t0 = Date.now()
  await sleep(60000)
  const [first] = [await memory()]
  let paused = 0
  while (Date.now() - t0 - paused < minutes * 60000) {
    await sleep(20000)
    const s = await status()
    const at = (Date.now() - t0 - paused) / 60000
    if (Math.floor(at * 3) % 15 === 0) log(`${at.toFixed(1)} min: timer ${(s.elapsed / 60).toFixed(1)} min, ${(s.bytes / 1e6).toFixed(0)} MB, ${s.droppedFrames} dropped, memory ${await memory()} MB, ${s.state} ${s.warning ?? ''}`)
    if (s.state !== 'recording') break
    if (!paused && at > minutes / 2) {
      const p = Date.now()
      await main.evaluate(() => window.api.togglePause())
      await until((x) => x.state === 'paused', 30000)
      await sleep(5000)
      await main.evaluate(() => window.api.togglePause())
      await until((x) => x.state === 'recording', 30000)
      paused = Date.now() - p
    }
  }
  const end = await status()
  const last = await memory()
  const pressed = Date.now()
  await main.evaluate(() => window.api.toggleRecording())
  const ed = await waitForWindow(app, 'editor.html', 600000).catch(() => null)
  const took = (Date.now() - pressed) / 1000
  const pend = path.join(userData, 'pending')
  const file = path.join(pend, fs.readdirSync(pend).filter((f) => /^Recording .*\.mp4$/.test(f) && !/^Recording 2020/.test(f) && !/\.(camera|proxy|recording\d*)\.mp4$/.test(f)).sort().pop() ?? 'none')
  const m = /Duration: (\d+):(\d+):(\d+\.\d+)/.exec(info(file))
  const seconds = m ? +m[1] * 3600 + +m[2] * 60 + +m[3] : 0
  check('Soak: it was still recording at the end', end.state === 'recording' && !end.interrupted, JSON.stringify({ state: end.state, warning: end.warning, error: end.error }))
  check('Soak: the video is as long as what was recorded', Math.abs(seconds - end.elapsed) < 2.5 && seconds > minutes * 60 - 5, `${seconds.toFixed(1)} s; the timer said ${end.elapsed.toFixed(1)}`)
  check('Soak: the editor is there soon after Stop', !!ed && took < 90, `${took.toFixed(1)} s`)
  check('Soak: the app doesn’t need more and more memory', last < first + 250, `${first} → ${last} MB`)
  // the last pictures and the last sound are at the same moment
  const lengths = ['v:0', 'a:0'].map((k) => { const r = ff(['-hide_banner', '-nostats', '-i', file, '-map', `0:${k}`, '-c', 'copy', '-f', 'null', '-progress', 'pipe:1', '-']); const all = [...`${r.stdout}`.matchAll(/out_time_us=(\d+)/g)]; return all.length ? +all.pop()[1] / 1e6 : 0 })
  check('Soak: picture and sound are equally long at the end', Math.abs(lengths[0] - lengths[1]) < 0.5, lengths.join(' / '))
  const bad = ff(['-v', 'error', '-ss', String(Math.max(0, seconds - 60)), '-i', file, '-f', 'null', '-'])
  check('Soak: the end of it plays without a fault', bad.status === 0 && !`${bad.stderr}`.trim(), `${bad.stderr}`.slice(0, 200))
  void FFMPEG
}

module.exports = { soakSuite }
