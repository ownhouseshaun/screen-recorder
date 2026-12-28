'use strict'
// Windows takes the screen away in the middle of a recording (it is locked, "Do you want to allow this app…"), or the capture crashes. The recording has to go on by
// itself as soon as there is a picture again, Stop has to work at any moment, and nothing may get lost. The same for a disk that gets full. (It once tried to go on
// only once; when that failed, nothing was recorded any more and Stop did nothing at all.)
const fs = require('node:fs')
const path = require('node:path')

async function goneSuite({ app, main, userData, isWin, check, log, sleep, setSettings, waitForWindow, waitGone, probe, loud }) {
  log('--- gone: the screen is taken away, and the disk gets full ---')
  const base = { mode: 'fullscreen', autoZoom: false, clickRings: false, countdown: 0, micEnabled: true, systemAudio: isWin, keepProjects: false }
  await setSettings(main, { ...base, camera: true })
  // every FFmpeg that captures the screen can be ended, and new ones be refused
  await app.evaluate(() => {
    const cp = process.getBuiltinModule('node:child_process')
    const [real, once] = [cp.spawn, cp.execFile]
    const g = (global.__gone = { blocked: false, now: null, refused: 0, off: () => { cp.spawn = real; cp.execFile = once } })
    const grabs = (cmd, args) => /ffmpeg/i.test(String(cmd)) && Array.isArray(args) && args.some((a) => /^(gdigrab|x11grab|avfoundation)$|ddagrab/.test(String(a)))
    cp.execFile = (cmd, args, ...r) => once(cmd, g.blocked && grabs(cmd, args) ? ['-this-does-not-exist'] : args, ...r)
    cp.spawn = (cmd, args, o) => {
      const captures = grabs(cmd, args)
      if (captures && g.blocked) { g.refused++; return real(cmd, ['-this-does-not-exist'], o) }
      const p = real(cmd, args, o)
      if (captures && /\.recording\d*\.mp4$/.test(String(args[args.length - 1]))) g.now = p
      return p
    }
  })
  // (when Windows takes the screen away FFmpeg gets no picture any more: it writes down what it has and closes. `hard` is a real crash, or the power going off)
  const away = (blocked, hard) => app.evaluate((_e, [b, h]) => { const g = global.__gone; g.blocked = b; if (h) g.now?.kill('SIGKILL'); else g.now?.stdin.write('q') }, [blocked, !!hard])
  const back = () => app.evaluate(() => { global.__gone.blocked = false })
  const status = () => main.evaluate(() => window.api.getStatus())
  const until = async (ok, ms) => { const t0 = Date.now(); for (;;) { const s = await status(); if (ok(s)) return s; if (Date.now() - t0 > ms) return null; await sleep(100) } }
  const start = async () => { await main.click('#tab-record'); await main.click('#record'); return until((s) => s.state === 'recording', 60000) }
  const pend = path.join(userData, 'pending')
  const newest = () => fs.readdirSync(pend).filter((f) => /^Recording .*\.mp4$/.test(f) && !/^Recording 2020/.test(f) && !/\.(camera|proxy|joining|recording\d*)\.mp4$/.test(f)).sort().pop()
  const finish = async () => {
    const t0 = Date.now()
    await main.evaluate(() => window.api.toggleRecording())
    const ed = await waitForWindow(app, 'editor.html', 60000).catch(() => null)
    const took = (Date.now() - t0) / 1000
    if (!ed) return { ed: null, took, info: null, camera: null }
    await ed.waitForFunction(() => window.__editor?.store?.project, null, { timeout: 30000 }).catch(() => undefined)
    const file = path.join(pend, newest())
    const cam = file.replace(/\.mp4$/, '.camera.mp4')
    return { ed, took, file, info: probe(file), camera: fs.existsSync(cam) ? probe(cam) : null }
  }
  const discard = async (ed) => {
    await app.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: false }) })
    await ed.click('#discard', { noWaitAfter: true }).catch(() => undefined)
    await waitGone(app, 'editor.html', 30000)
  }

  // 1) gone for a while, and then back
  check('Gone: (it records)', !!(await start()))
  await sleep(3000)
  const t0 = Date.now()
  await away(true)
  const waits = await until((s) => s.interrupted && s.warning, 15000)
  const bar = await waitForWindow(app, 'bar.html', 5000).then((b) => b.textContent('#text'), () => '(no bar)')
  check('Gone: when the screen is taken away it says that it waits for it, and why', !!waits && /goes on by itself/.test(waits.warning) && /Waiting for the screen/.test(bar), `${bar}: ${waits?.warning}`)
  const before = waits?.elapsed ?? 0
  await sleep(6000)
  await back()
  const on = await until((s) => s.state === 'recording', 30000)
  check('Gone: it goes on by itself as soon as there is a picture again, without the message', !!on && !on.interrupted && !on.warning, `after ${((Date.now() - t0) / 1000).toFixed(1)} s; tried ${await app.evaluate(() => global.__gone.refused)} times; ${on?.warning ?? ''}`)
  check('Gone: the timer goes on where it was: it says how long the video is', on && Math.abs(on.elapsed - before) < 3, `${before.toFixed(1)} → ${on?.elapsed.toFixed(1)}`)
  await sleep(3000)
  const said = (await status()).elapsed
  const a = await finish()
  check('Gone: Stop gives the whole recording, from before and after', a.info && Math.abs(a.info.duration - said) < 1.5 && a.info.duration > 5, `${a.info?.duration} s, the timer said ${said.toFixed(1)}`)
  check('Gone: the camera waited along: it is just as long', a.camera && Math.abs(a.camera.duration - a.info.duration) < 1.6, `camera ${a.camera?.duration}, screen ${a.info?.duration}`)
  if (a.ed) await discard(a.ed)

  // 1b) a crash: what was recorded is on the disk already, except for the last moment
  await setSettings(main, { ...base, camera: false })
  await start()
  await sleep(4000)
  const until4 = (await status()).elapsed
  await away(true, true)
  await until((s) => s.interrupted, 10000)
  const h = await finish()
  check('Gone: after a hard crash no more than the last moment is missing', h.info && h.info.duration > until4 - 2.2, `${h.info?.duration} s of ${until4.toFixed(1)} s`)
  await back()
  if (h.ed) await discard(h.ed)

  // 2) Stop while it is gone
  await setSettings(main, { ...base, camera: false })
  await start()
  await sleep(3000)
  await away(true)
  await until((s) => s.interrupted, 10000)
  await sleep(2500)
  const b = await finish()
  check('Gone: Stop works while the screen is gone, and what there was is saved', !!b.ed && b.info?.duration > 1.5 && b.took < 20, `${b.took.toFixed(1)} s; ${b.info?.duration} s of video`)
  await back()
  if (b.ed) await discard(b.ed)

  // 3) again and again
  await start()
  let ok = 0
  for (let n = 0; n < 8; n++) {
    await sleep(1500)
    await away(false)
    await until((s) => s.interrupted, 5000)
    if (await until((s) => s.state === 'recording', 30000)) ok++
  }
  await sleep(1500)
  const c = await finish()
  check('Gone: however often it breaks off, it goes on every time, and it is one video', ok === 8 && c.info?.duration > 6, `${ok} of 8; ${c.info?.duration} s`)
  if (c.ed) await discard(c.ed)

  // 3b) the microphone is unplugged, or its battery is empty
  const ear = app.windows().find((w) => !w.isClosed() && w.url().includes('audio.html'))
  await ear.evaluate(() => {
    const md = navigator.mediaDevices
    const real = md.getUserMedia.bind(md)
    window.__mic = { stream: null, refuse: '' }
    md.getUserMedia = async (c) => {
      const mic = c.audio && !c.audio.mandatory && !c.video
      if (mic && (window.__mic.refuse === 'all' || (window.__mic.refuse === 'chosen' && c.audio.deviceId?.exact))) throw new DOMException('gone', 'NotFoundError')
      const s = await real(c)
      if (mic) window.__mic.stream = s
      return s
    }
  })
  const chosen = await ear.evaluate(async () => (await navigator.mediaDevices.enumerateDevices()).find((d) => d.kind === 'audioinput' && !/^(default|communications)$/.test(d.deviceId))?.deviceId)
  const unplug = (refuse) => ear.evaluate((r) => { window.__mic.refuse = r; for (const t of window.__mic.stream.getTracks()) { t.stop(); t.dispatchEvent(new Event('ended')) } }, refuse)
  const barSays = async () => (await waitForWindow(app, 'bar.html', 5000)).textContent('#text')
  await setSettings(main, { ...base, camera: false, systemAudio: false, micDevice: chosen ?? 'default' })
  await start()
  await sleep(3000)
  await unplug('all')
  const mute = await until((s) => s.soundTrouble, 8000)
  await sleep(700)
  const barText = await barSays().catch((e) => e.message)
  check('Gone: a microphone that is unplugged is told at once, also on the bar', /microphone is gone/.test(mute?.warning ?? '') && mute.soundTrouble === 'no mic' && /no mic/.test(barText), `${barText}: ${mute?.warning}`)
  await sleep(3000)
  await ear.evaluate(() => { window.__mic.refuse = '' })
  const again = await until((s) => !s.soundTrouble, 10000)
  check('Gone: it is recorded again as soon as it is back, and the message goes', !!again && !again.warning)
  await sleep(3000)
  await unplug('chosen')
  const other = await until((s) => s.soundTrouble, 8000)
  check('Gone: when there is another microphone it goes on with that one, and says which', other?.soundTrouble === 'other mic' && /goes on with “.+”/.test(other.warning), other?.warning)
  await sleep(3000)
  const lasted = (await status()).elapsed
  const m = await finish()
  check('Gone: with all that the video is as long as it should be, and there is a voice at the beginning and at the end', m.info && Math.abs(m.info.duration - lasted) < 1.5 && loud(m.file, 0, 2.5) > -50 && loud(m.file, m.info.duration - 2.5, 2.5) > -50, `${m.info?.duration} of ${lasted.toFixed(1)} s; ${m.file && [loud(m.file, 0, 2.5), loud(m.file, m.info.duration - 2.5, 2.5)].join(' / ')} dB`)
  check('Gone: and afterwards it is said that a part has another sound', /From there the video has the sound of/.test((await status()).warning ?? ''), (await status()).warning)
  if (m.ed) await discard(m.ed)
  await setSettings(main, { ...base, camera: false, micDevice: 'default' })

  // 4) a disk that gets full
  const room = (mb) => app.evaluate((_e, m) => {
    const f = process.getBuiltinModule('node:fs/promises')
    global.__statfs ??= f.statfs
    f.statfs = m === null ? global.__statfs : async () => ({ bavail: m, bsize: 1024 * 1024 })
  }, mb)
  await room(120)
  await main.click('#record')
  const no = await until((s) => s.error, 15000)
  check('Gone: with no room on the disk it doesn’t start, and says why', no?.state === 'idle' && /not enough room on your disk to record \(120 MB left\)/.test(no.error), no?.error)
  await room(900)
  const low = await start()
  await sleep(1500)
  check('Gone: with little room it says how much there is', /only 900 MB left/.test((await status()).warning ?? ''), (await status()).warning)
  await sleep(2000)
  await room(100)
  const ed = low && (await waitForWindow(app, 'editor.html', 60000).catch(() => null))
  const end = await until((s) => s.state === 'idle' && s.warning, 20000)
  check('Gone: before the disk is full it stops by itself, saves the recording and says so', !!ed && /almost full \(100 MB left\), so the recording was stopped and saved/.test(end?.warning ?? '') && probe(path.join(pend, newest()))?.duration > 2, end?.warning)
  await room(null)
  if (ed) { await ed.waitForFunction(() => window.__editor?.store?.project, null, { timeout: 30000 }).catch(() => undefined); await discard(ed) }

  // 5) it can't be put together at all
  await start()
  await sleep(2000)
  await main.evaluate(() => window.api.togglePause())
  await until((s) => s.state === 'paused', 15000)
  await main.evaluate(() => window.api.togglePause())
  await until((s) => s.state === 'recording', 30000)
  await sleep(1500)
  await app.evaluate(() => { const f = process.getBuiltinModule('node:fs'); const real = f.writeFileSync; f.writeFileSync = (p, ...r) => { if (/pieces\.txt$/.test(String(p))) throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' }); return real(p, ...r) }; global.__write = () => { f.writeFileSync = real } })
  await main.evaluate(() => window.api.toggleRecording())
  const stuck = await until((s) => s.state === 'idle' && s.error, 30000)
  await app.evaluate(() => global.__write())
  const pieces = fs.readdirSync(pend).filter((f) => /\.recording\d*\.mp4$/.test(f) && !/^Recording 2020/.test(f))
  check('Gone: when it can’t be put together the app doesn’t hang, says so, and both pieces are still there', !!stuck && /Nothing is lost/.test(stuck.error) && pieces.length === 2, `${stuck?.error?.slice(0, 160)}; ${pieces.join(', ')}`)
  // (Windows doesn't delete what somebody still has open: a virus scanner, or the app that looks at it once more)
  for (const p of pieces) for (let n = 0; ; n++) try { fs.rmSync(path.join(pend, p), { force: true }); break } catch (e) { if (n > 40) throw e; await sleep(250) }
  await app.evaluate(() => global.__gone.off())
}

module.exports = { goneSuite }
