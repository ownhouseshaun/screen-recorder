'use strict'
// Nothing may be missing from a recording: from the moment the timer shows until Stop is pressed, everything is in the video. Also when the
// first way of capturing the screen gives no picture at all, and when the computer is far too busy to keep up. (It once lost the first ten
// seconds, while the timer was already counting, and at the end everything that was still waiting to be worked on when Stop was pressed.)
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawn, spawnSync } = require('node:child_process')

const PAGE = '<!doctype html><title>whole</title><style>body{margin:0;background:#000}body.on{background:#fff}canvas{position:absolute;left:20vw;top:5vh;width:75vw;height:80vh}</style><canvas width=480 height=270></canvas><script>const c=document.querySelector("canvas").getContext("2d"),d=c.createImageData(480,270),u=new Uint32Array(d.data.buffer);setInterval(()=>{for(let i=0;i<u.length;i++)u[i]=0xff000000|(Math.random()*0xffffff);c.putImageData(d,0,0)},50)</script>'

async function wholeSuite({ app, main, userData, isWin, check, log, sleep, setSettings, waitForWindow, waitGone, FFMPEG }) {
  log('--- whole: nothing is missing at the start or the end ---')
  await setSettings(main, { mode: 'fullscreen', autoZoom: false, clickRings: false, countdown: 1, micEnabled: true, systemAudio: isWin, keepProjects: false })
  // a corner of the screen that changes at a known moment
  let mouse = null
  if (isWin) {
    mouse = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'real-mouse.ps1')], { windowsHide: true })
    await new Promise((r) => mouse.stdout.once('data', r))
  } else await app.evaluate(async ({ BrowserWindow, screen }, html) => {
    const w = new BrowserWindow({ ...screen.getPrimaryDisplay().bounds, frame: false, skipTaskbar: true, webPreferences: { backgroundThrottling: false } })
    await w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html))
    w.setBounds(screen.getPrimaryDisplay().bounds)
  }, PAGE)
  const target = (code) => app.evaluate(({ BrowserWindow }, js) => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.webContents.getURL().startsWith('data:'))?.webContents.executeJavaScript(js), code)
  const flip = async () => {
    if (!isWin) return target('document.body.classList.toggle("on"); new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))').then(() => undefined)
    const done = new Promise((r) => mouse.stdout.once('data', r))
    mouse.stdin.write('400 300\n')
    await done
  }
  const pend = () => fs.readdirSync(path.join(userData, 'pending')).filter((f) => /^Recording .*\.mp4$/.test(f) && !/^Recording 2020/.test(f) && !/\.(camera|proxy|recording\d*)\.mp4$/.test(f))

  const one = async (label, { hogs, pause, long }) => {
    const had = new Set(pend())
    await main.click('#tab-record')
    await main.click('#record')
    const bar = await waitForWindow(app, 'bar.html')
    const t0 = Date.now()
    const texts = []
    while (Date.now() - t0 < 60000) {
      const tx = await bar.textContent('#text', { timeout: 500 }).catch(() => null)
      if (tx && texts[texts.length - 1] !== tx) texts.push(tx)
      if (/^\d\d:\d\d$/.test(tx ?? '')) break
      await sleep(20)
    }
    // the timer is showing: from here on it all has to be in there
    const from = Date.now()
    await flip()
    const marks = [Date.now()]
    log(`${label}: ${texts.join(' | ')} (${((from - t0) / 1000).toFixed(1)} s)`)
    const busy = Array.from({ length: hogs }, () => spawn(process.execPath, ['-e', 'for(;;){}'], { stdio: 'ignore', windowsHide: true }))
    let paused = 0
    let asked = 0
    try {
      if (long) for (let i = 0; i < 8; i++) {
        await sleep(4000)
        await flip()
        marks.push(Date.now())
      }
      await sleep(long ? 4000 : 9000)
      if (pause) {
        for (let i = 0; i < 100 && (await main.evaluate(() => window.api.getStatus().then((s) => s.state))) !== 'recording'; i++) await sleep(100)
        await flip()
        await sleep(900)
        const p0 = Date.now()
        await main.evaluate(() => window.api.togglePause())
        for (let i = 0; i < 300 && (await main.evaluate(() => window.api.getStatus().then((s) => s.state))) !== 'paused'; i++) await sleep(100)
        await main.evaluate(() => window.api.togglePause())
        for (let i = 0; i < 600 && (await main.evaluate(() => window.api.getStatus().then((s) => `${s.state}${s.resuming ?? ''}`))) !== 'recordingfalse'; i++) await sleep(50)
        paused = Date.now() - p0
        await sleep(3000)
      }
      asked = Date.now()
      await flip()
      marks.push(Date.now())
      await sleep(900)
    } finally {
      // (it stays busy until Stop has been pressed)
      setTimeout(() => busy.forEach((p) => p.kill('SIGKILL')), 300)
    }
    const st = await main.evaluate(() => window.api.getStatus())
    const until = Date.now()
    await main.evaluate(() => window.api.toggleRecording())
    const editor = await waitForWindow(app, 'editor.html', 180000)
    log(`${label}: the editor opened ${((Date.now() - until) / 1000).toFixed(1)} s after Stop; the timer said ${st.elapsed?.toFixed(1)} s; speed ${st.speed}`)
    await editor.waitForFunction(() => window.__editor?.store?.project, null, { timeout: 60000 })
    const wall = (until - from - paused) / 1000
    const file = path.join(userData, 'pending', pend().find((f) => !had.has(f)))
    const levels = spawnSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-i', file, '-vf', 'crop=iw/20:ih/20:iw*0.05:ih*0.9,scale=1:1:flags=area,format=gray', '-fps_mode', 'cfr', '-r', '60', '-f', 'rawvideo', '-'], { maxBuffer: 1 << 28 }).stdout
    const seconds = levels.length / 60
    const flips = []
    for (let i = 1; i < levels.length; i++) if ((levels[i] > 128) !== (levels[i - 1] > 128)) flips.push(i / 60)
    const info = `${seconds.toFixed(1)} s of ${wall.toFixed(1)} s; changes at ${flips.map((f) => f.toFixed(1)).join(', ')}`
    check(`Whole (${label}): the video is as long as the time between the timer showing and Stop`, seconds >= wall - 0.5 && seconds < wall + (pause ? 6 : 3), info) // (after a pause it records again a little before it says so)
    check(`Whole (${label}): what happened as soon as the timer showed is in it`, flips.length > 0 && flips[0] < 3, info)
    // (0.9 s are between the last change and Stop; on a computer that is far too busy the test itself can take seconds longer to get there)
    check(`Whole (${label}): what happened just before Stop is in it`, flips.length === (pause ? 3 : marks.length) && seconds - flips[flips.length - 1] < (until - asked) / 1000 + 1.6, `${info}; Stop was pressed ${((until - asked) / 1000).toFixed(1)} s after the last one`)
    if (long) {
      // (On a busy computer the test's own window can take most of a second to change, and the test as long to note it. That comes and goes; a
      // part that is missing, or there twice, moves everything after it. So: the middle one of the first three against that of the last three.)
      const steady = (list) => [...list].sort((a, b) => a - b)[1]
      const off = marks.map((m, i) => (flips[i] - flips[0]) - (m - marks[0]) / 1000)
      check(`Whole (${label}): everything in between is at its own moment, nothing is missing or there twice`, flips.length === marks.length && off.every((o) => Math.abs(o) < 1.5) && Math.abs(steady(off.slice(0, 3)) - steady(off.slice(-3))) < 0.4, off.map((o) => o.toFixed(2)).join(' '))
    }
    await app.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: false }) })
    await editor.click('#discard', { noWaitAfter: true }).catch(() => undefined)
    await waitGone(app, 'editor.html', 30000)
  }

  await one('an ordinary computer', { hogs: 0 })
  await one('a computer that is far too busy', { hogs: os.cpus().length * 8 })
  await one('too busy for a long time', { hogs: os.cpus().length * 8, long: true })
  // the way it goes on when the computer really can't keep up: here at once, whether it can or not
  await app.evaluate(() => { process.env.SCREEN_SNAP_BEHIND_S = '0.001' })
  await one('going on in a lighter way', { hogs: os.cpus().length, long: true })
  await app.evaluate(() => { delete process.env.SCREEN_SNAP_BEHIND_S })
  const logs = path.join(userData, 'logs')
  const switched = fs.readdirSync(logs).filter((f) => /^recording/.test(f) && /going on without repeated pictures/.test(fs.readFileSync(path.join(logs, f), 'utf8')))
  check('Whole: it did go on in a lighter way', switched.length >= 1, `${switched.length} recordings`)
  await one('too busy, and paused', { hogs: os.cpus().length * 8, pause: true })
  mouse?.stdin.end()
  if (!isWin) await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.webContents.getURL().startsWith('data:'))?.destroy())
}

module.exports = { wholeSuite }
