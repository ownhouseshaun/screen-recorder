'use strict'
// Nothing that was recorded may ever get lost, and nothing may go on recording unseen: the app is killed, closed, robbed of its sound, given broken files and folders
// that aren't there, and every time it is looked at what is left.
//   node test/e2e/cut-off.cjs [<Screen Snap.exe>]        CUT_ONLY=kill,quit,sound,pieces,broken,awake,saving runs just those parts
const { _electron: electron } = require('playwright-core')
const { launch: launchApp } = require('./let-in.cjs')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const ROOT = path.resolve(__dirname, '../..')
const target = process.argv[2] && path.resolve(process.argv[2])
const isWin = process.platform === 'win32'
const FF = target ? path.join(path.dirname(target), 'resources', 'ffmpeg', isWin ? 'ffmpeg.exe' : 'ffmpeg') : require('../../scripts/ffmpeg.cjs')
const only = (process.env.CUT_ONLY || '').split(',').filter(Boolean)
const results = []
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let last = ''
const log = (...a) => { last = a.join(' ').slice(0, 200); console.log(`[${new Date().toISOString().slice(11, 19)}]`, ...a) }
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); log(ok ? 'PASS' : 'FAIL', name, detail ? `— ${detail}` : ''); return ok }
const until = async (fn, ms, every = 150) => { const t0 = Date.now(); for (;;) { const v = await Promise.resolve().then(fn).catch(() => null); if (v) return v; if (Date.now() - t0 > ms) return null; await sleep(every) } }
const seconds = (f) => { const m = /Duration: (\d+):(\d+):([\d.]+)/.exec(spawnSync(FF, ['-hide_banner', '-i', f], { windowsHide: true }).stderr.toString()); return m ? m[1] * 3600 + m[2] * 60 + Number(m[3]) : 0 }
const plays = (f) => { const r = spawnSync(FF, ['-v', 'error', '-xerror', '-i', f, '-f', 'null', '-'], { windowsHide: true }); return r.status === 0 }
const alive = (pid) => { try { process.kill(pid, 0); return true } catch { return false } }
const isVideo = (n) => /\.mp4$/.test(n) && !/\.(recording\d*|proxy|camera|joining|unfinished)\.mp4$/.test(n)
const clip = (file, length, size = '320x240') => spawnSync(FF, ['-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc=d=${length}:s=${size}:r=30`, '-pix_fmt', 'yuv420p', '-movflags', '+faststart', file], { windowsHide: true })

class Place {
  constructor(name) {
    this.dir = fs.mkdtempSync(path.join(os.tmpdir(), `snap-cut-${name}-`))
    this.data = path.join(this.dir, 'data')
    this.out = path.join(this.dir, 'videos')
    this.pend = path.join(this.data, 'pending')
    fs.mkdirSync(this.pend, { recursive: true })
  }
  async open() {
    const flags = [`--user-data-dir=${this.data}`, '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']
    log(`opening ${path.basename(this.dir)}`)
    this.app = await launchApp(electron, { ...(target ? { executablePath: target, args: flags } : { executablePath: path.join(ROOT, 'node_modules/electron/dist', isWin ? 'electron.exe' : 'electron'), args: ['--no-sandbox', ROOT, ...flags] }), timeout: 60000 })
    // (what is started here on Windows is a shell, and the app is started by that)
    this.pid = await this.app.evaluate(() => process.pid)
    this.panel = await this.page('index.html')
    await this.panel.waitForFunction(() => document.documentElement.dataset.ready === '1', null, { timeout: 60000 })
    return this
  }
  page(name, ms = 60000) { return until(() => this.app.windows().find((w) => !w.isClosed() && w.url().includes(name)), ms, 100) }
  status() { return this.panel.evaluate(() => window.api.getStatus()) }
  set(s) { return this.panel.evaluate((x) => window.api.setSettings(x), { countdown: 0, mode: 'fullscreen', systemAudio: false, micEnabled: true, camera: false, outputDir: this.out, shotDir: this.out, ...s }) }
  async record(ms) {
    await this.panel.evaluate(() => void window.api.toggleRecording())
    if (!(await until(async () => (await this.status()).state === 'recording', 60000))) throw new Error(`it doesn't record: ${JSON.stringify(await this.status())}`)
    await sleep(ms)
    return (await this.status()).elapsed
  }
  files() { return fs.readdirSync(this.pend) }
  video() { const n = this.files().filter(isVideo).sort().pop(); return n ? path.join(this.pend, n) : null }
  async editor() {
    const ed = await this.page('editor.html', 90000)
    await ed?.waitForFunction(() => window.__editor?.store?.project, null, { timeout: 30000 })
    return ed
  }
  /** Which programs of ours work on something in this folder. */
  busy() {
    const r = isWin
      ? spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "Get-CimInstance Win32_Process -Filter \"Name='ffmpeg.exe' or Name='snap-helper.exe'\" | ForEach-Object { \"$($_.ProcessId) $($_.CommandLine)\" }"], { windowsHide: true, encoding: 'utf8' })
      : spawnSync('ps', ['-eo', 'pid,args'], { encoding: 'utf8' })
    return r.stdout.split(/\r?\n/).filter((l) => (l.includes(path.basename(this.dir)) && /ffmpeg/.test(l) && !/user-data-dir/.test(l)) || (isWin && /snap-helper\.exe"? mouse/.test(l)))
  }
  /** (An app that is on its way out doesn't always answer any more.) */
  async close() {
    await Promise.race([this.app?.evaluate(({ app }) => app.exit(0)).catch(() => undefined), sleep(5000)])
    if (this.pid && !(await until(() => !alive(this.pid), 8000))) try { process.kill(this.pid, 'SIGKILL') } catch { /* it has ended */ }
    this.app = null
  }
  async clear() { await this.close(); await sleep(300); fs.rmSync(this.dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }) }
}

const parts = {
  /** The app itself breaks down, or the computer goes off, in the middle of a recording with the camera on. */
  async kill() {
    const p = await new Place('kill').open()
    await p.set({ camera: true })
    const was = await p.record(7000)
    process.kill(p.pid, 'SIGKILL')
    await until(() => !alive(p.pid), 10000)
    await sleep(1500)
    const left = p.busy()
    // (on the test computer with Linux nobody ends it: the app is made for Windows, where the system does that)
    if (isWin) check('Cut off: when the app is gone nothing goes on recording unseen', !left.length, left.join(' | ').slice(0, 300))
    for (const l of left) try { process.kill(Number(l.trim().split(' ')[0]), 'SIGKILL') } catch { /* it has ended */ }
    await sleep(500)
    check('Cut off: (there is only what was being written)', !p.video() && p.files().some((f) => /\.recording\.mp4$/.test(f)) && p.files().some((f) => /\.camera\.webm$/.test(f)), p.files().join(', '))
    await p.open()
    const said = await p.panel.evaluate(() => window.api.getStatus())
    const there = await until(async () => (await p.status()).pending, 60000)
    check('Cut off: after the next start the recording is there, and in the meantime that is said', there && (/cut off. Nothing is lost/.test(said.warning ?? '') || said.pending), `${said.warning ?? ''} → ${there}`)
    check('Cut off: and the message goes when it is done', !(await p.status()).warning, (await p.status()).warning ?? '')
    const v = p.video()
    check('Cut off: no more than the last moment is missing, and it plays', v && seconds(v) > was - 2.5 && plays(v), `${v && seconds(v)} s of ${was.toFixed(1)}`)
    const cam = v?.replace(/\.mp4$/, '.camera.mp4')
    const note = v?.replace(/\.mp4$/, '.camera.json')
    check('Cut off: the camera is there too, just as long, and it is known how the two fit together', cam && fs.existsSync(cam) && fs.existsSync(note) && Math.abs(seconds(cam) - seconds(v)) < 2.6, `camera ${cam && fs.existsSync(cam) ? seconds(cam) : 'none'}; ${note && fs.existsSync(note) ? fs.readFileSync(note, 'utf8') : p.files().join(', ')}`)
    check('Cut off: nothing half-made is left', !p.files().some((f) => /recording\d*\.mp4|\.webm|\.start\.json|\.finished|unfinished|joining|damaged/.test(f)), p.files().join(', '))
    await p.panel.evaluate(() => window.api.openReview())
    const ed = await p.editor()
    check('Cut off: the editor opens it with the camera in it', ed && (await ed.evaluate(() => window.__editor.store.project.clips.map((c) => c.media).join())).includes('camera'))
    await p.clear()
  },

  /** Somebody closes the app (or Windows wants to restart it) while it records. */
  async quit() {
    const p = await new Place('quit').open()
    await p.set({ camera: true })
    const was = await p.record(6000)
    await Promise.race([p.app.evaluate(({ app }) => app.quit()).catch(() => undefined), sleep(4000)])
    const over = await until(() => !alive(p.pid), 40000)
    const v = p.video()
    check('Cut off: closed while it records: it ends, and the recording is saved whole', over && v && seconds(v) > was - 0.5 && plays(v), `${v && seconds(v)} s of ${was.toFixed(1)}`)
    check('Cut off: with the camera, and nothing half-made', v && fs.existsSync(v.replace(/\.mp4$/, '.camera.json')) && !p.files().some((f) => /recording\d*\.mp4|\.webm|\.start\.json|\.finished/.test(f)), p.files().join(', '))
    check('Cut off: nothing of it is still at work', !p.busy().length, p.busy().join(' | ').slice(0, 300))
    p.app = null
    await p.clear()
  },

  /** The hidden window that takes in the sound (and the camera) breaks down. */
  async sound() {
    const p = await new Place('sound').open()
    await p.set({ camera: true })
    await p.record(2500)
    // first it only gets stuck for a while: then everything comes late, and all at once (that has to be in it, word for word)
    await p.app.evaluate(({ BrowserWindow }) => void BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('audio.html')).webContents.executeJavaScript('{ const t = Date.now() + 3500; while (Date.now() < t); }'))
    await sleep(6000)
    const seen = []
    const watch = setInterval(() => void p.status().then((s) => seen.push(`${s.soundTrouble ?? ''}|${s.warning ?? ''}`), () => undefined), 60)
    await p.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('audio.html')).webContents.forcefullyCrashRenderer())
    await sleep(5500)
    clearInterval(watch)
    const was = (await p.status()).elapsed
    check('Cut off: when the sound breaks down the person is told', seen.some((s) => /microphone is gone|camera is gone/i.test(s)), [...new Set(seen)].join(' / ').slice(0, 300))
    check('Cut off: the camera doesn’t come back by itself, and that stays in sight', /camera is gone/.test((await p.status()).warning ?? ''), (await p.status()).warning)
    const t0 = Date.now()
    await p.panel.evaluate(() => window.api.toggleRecording())
    const ed = await p.editor()
    const took = Date.now() - t0
    const v = p.video()
    check('Cut off: Stop works at once', ed && took < 15000, `${took} ms`)
    check('Cut off: the recording is as long as it lasted', v && Math.abs(seconds(v) - was) < 1.5 && plays(v), `${v && seconds(v)} s of ${was.toFixed(1)}`)
    const long = ['v', 'a'].map((k) => { const all = [...spawnSync(FF, ['-v', 'error', '-i', v, '-map', `0:${k}:0`, '-c', 'copy', '-f', 'null', '-progress', 'pipe:1', '-'], { windowsHide: true }).stdout.toString().matchAll(/out_time_us=(\d+)/g)]; return Number(all.pop()?.[1]) / 1e6 })
    check('Cut off: and the sound is not longer or shorter than the picture, so they stay together', Math.abs(long[0] - long[1]) < 0.25, `picture ${long[0]} s, sound ${long[1]} s`)
    const quiet = spawnSync(FF, ['-hide_banner', '-nostats', '-i', v, '-vn', '-af', 'silencedetect=n=-60dB:d=0.4', '-f', 'null', '-'], { windowsHide: true }).stderr.toString()
    const gaps = [...quiet.matchAll(/silence_duration: ([\d.]+)/g)].map((m) => Number(m[1]))
    check('Cut off: the voice is back after a moment, and what only came late is all there', gaps.reduce((a, b) => a + b, 0) < 1.6, `${gaps.join(', ')} s of silence`)
    const cam = v.replace(/\.mp4$/, '.camera.mp4')
    check('Cut off: what the camera had until then is kept', fs.existsSync(cam) && seconds(cam) > 1.5, `${fs.existsSync(cam) && seconds(cam)} s`)
    check('Cut off: and afterwards it is said what is missing', /Your camera was gone at 0:0\d/.test((await p.status()).warning ?? ''), (await p.status()).warning)
    await p.clear()
  },

  /** What is left of the pieces of a recording that was finished long ago must never take its place. */
  async pieces() {
    const p = new Place('pieces')
    const at = (n) => path.join(p.pend, n)
    // finished and seen to play, but the pieces could not all be deleted any more
    clip(at('Recording A.mp4'), 9)
    clip(at('Recording A.recording2.mp4'), 2)
    fs.writeFileSync(at('Recording A.finished'), '')
    // the same without the note about it
    clip(at('Recording B.mp4'), 9)
    clip(at('Recording B.recording2.mp4'), 2)
    // cut off while the finished file was being written: that one doesn't play
    clip(at('Recording C.recording.mp4'), 4)
    clip(at('Recording C.recording2.mp4'), 3)
    fs.writeFileSync(at('Recording C.mp4'), Buffer.alloc(20000, 7))
    // the pieces don't fit together as they are (another size)
    clip(at('Recording D.recording.mp4'), 3)
    fs.writeFileSync(at('Recording D.finished'), '')
    const before = fs.readFileSync(at('Recording A.mp4'))
    await p.open()
    await until(async () => (await p.status()).pending && !(await p.status()).warning, 60000)
    check('Cut off: a finished recording stays what it is when a piece of it is still there', before.equals(fs.readFileSync(at('Recording A.mp4'))) && !p.files().some((f) => /A\.(recording|finished)/.test(f)), p.files().filter((f) => /A\./.test(f)).join(', '))
    check('Cut off: also when it was never written down that it was finished; the piece is put aside', seconds(at('Recording B.mp4')) > 8.5 && p.files().includes('Recording B.recording2.mp4.damaged'), `${seconds(at('Recording B.mp4'))} s; ${p.files().filter((f) => /B\./.test(f)).join(', ')}`)
    check('Cut off: half a finished file is made again from its pieces', Math.abs(seconds(at('Recording C.mp4')) - 7) < 0.5 && plays(at('Recording C.mp4')) && !p.files().some((f) => /C\.recording/.test(f)), `${seconds(at('Recording C.mp4'))} s`)
    check('Cut off: a note that it was finished counts for nothing when there is no recording', fs.existsSync(at('Recording D.mp4')) && Math.abs(seconds(at('Recording D.mp4')) - 3) < 0.4, p.files().filter((f) => /D\./.test(f)).join(', '))
    await p.clear()
  },

  /** Files of the app that are broken (the computer went off while they were written), and something unexpected that goes wrong while it records. */
  async broken() {
    const p = new Place('broken')
    const at = (n) => path.join(p.pend, n)
    fs.writeFileSync(path.join(p.data, 'settings.json'), JSON.stringify({ fps: 'many', quality: 7, countdown: -4, outputDir: 12, micVolume: 'loud', encoder: '../../x', autoZoom: false, hotkeyRecord: 5 }))
    fs.writeFileSync(path.join(p.data, 'ai-keys.json'), '{"anthro')
    clip(at('Recording Kept.mp4'), 3)
    fs.writeFileSync(at('Recording Kept.kept.json'), '')
    fs.writeFileSync(at('Recording Kept.project.json'), '{"version":1,"proj')
    fs.mkdirSync(path.join(p.data, 'shots-tmp', 'a folder'), { recursive: true })
    fs.mkdirSync(path.join(p.data, 'export-Ab12Cd'), { recursive: true })
    fs.writeFileSync(path.join(p.data, 'export-Ab12Cd', 'picture-0.png'), 'x')
    await p.open()
    const s = await p.panel.evaluate(() => window.api.getSettings())
    check('Cut off: with nonsense in its settings the app opens, and puts something sensible there', s.fps === 60 && s.quality === 'maximum' && s.countdown === 3 && /Screen Snap$/.test(s.outputDir) && s.micVolume === 1 && s.encoder === 'auto' && s.autoZoom === false && typeof s.hotkeyRecord === 'string', JSON.stringify([s.fps, s.quality, s.countdown, s.outputDir, s.micVolume, s.encoder, s.hotkeyRecord]))
    const list = await p.panel.evaluate(() => window.api.listProjects())
    check('Cut off: a project with a broken note about it is still in the list', list.length === 1 && list[0].name === 'Recording Kept', JSON.stringify(list.map((x) => [x.name, x.duration])))
    check('Cut off: half-made things of the last time are gone', !fs.existsSync(path.join(p.data, 'export-Ab12Cd')))
    const opened = await p.panel.evaluate(() => window.api.openProject('Recording Kept.mp4'))
    const ed0 = opened.ok && (await p.editor())
    check('Cut off: and it opens, with the edit begun anew', ed0 && (await ed0.evaluate(() => window.__editor.store.project.clips.length)) === 1)

    await p.set({})
    await p.record(1500)
    const boxes = await p.app.evaluate(({ dialog }) => { global.__boxes = 0; dialog.showErrorBox = () => { global.__boxes++ }; setTimeout(() => { throw new Error('a test of what happens then') }, 10); void Promise.reject(new Error('and of this')); return 0 })
    await sleep(2500)
    const st = await p.status()
    const trouble = await p.app.evaluate(({ app }) => { const fs = process.getBuiltinModule('node:fs'); try { return fs.readFileSync(process.getBuiltinModule('node:path').join(app.getPath('logs'), 'trouble.log'), 'utf8') } catch { return '' } })
    check('Cut off: something unexpected that goes wrong inside the app doesn’t stop a recording, and shows no box with technical words', st.state === 'recording' && st.elapsed > 3 && (await p.app.evaluate(() => global.__boxes)) === boxes && /a test of what happens then/.test(trouble) && /and of this/.test(trouble), `${st.state} ${st.elapsed}`)
    // the window with the button breaks down
    await p.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('index.html')).webContents.forcefullyCrashRenderer())
    await sleep(2500)
    const back = await p.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('index.html')).webContents.executeJavaScript('window.api.getStatus().then((s) => document.documentElement.dataset.ready + " " + s.state)')).catch((e) => e.message)
    check('Cut off: a window that breaks down is there again, and the recording goes on', back === '1 recording', back)
    await p.app.evaluate(({ BrowserWindow }) => void BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('index.html')).webContents.executeJavaScript('window.api.toggleRecording()'))
    await until(() => p.video() && p.files().filter(isVideo).length === 2 && !p.files().some((f) => /recording\d*\.mp4/.test(f)), 30000)
    const v = p.files().filter((f) => isVideo(f) && !/Kept/.test(f)).map(at)[0]
    check('Cut off: and it is saved', v && seconds(v) > 6 && plays(v), `${v && seconds(v)} s`)
    await p.clear()
  },

  /** Somebody records a talk and doesn't touch the mouse: the screen must not go dark, nor the computer to sleep. Before and after it is like always. */
  async awake() {
    const p = await new Place('awake').open()
    await p.set({})
    await p.app.evaluate(({ powerSaveBlocker: b }) => {
      global.__held = new Map()
      const [start, stop] = [b.start.bind(b), b.stop.bind(b)]
      b.start = (kind) => { const id = start(kind); global.__held.set(id, kind); return id }
      b.stop = (id) => { global.__held.delete(id); return stop(id) }
    })
    const held = () => p.app.evaluate(() => [...global.__held.values()].join())
    // (and whether Windows itself has it so)
    const windows = () => {
      if (!isWin) return ''
      const all = spawnSync('powercfg', ['/requests'], { windowsHide: true, encoding: 'utf8' }).stdout
      return ['DISPLAY', 'SYSTEM'].filter((k) => new RegExp(`${k}:\\s*\\r?\\n(?:(?!\\w+:\\s*\\r?\\n)[\\s\\S])*?${path.basename(target ?? 'electron.exe').replace('.', '\\.')}`, 'i').test(all)).join()
    }
    const before = [await held(), windows()]
    await p.record(1500)
    const during = [await held(), windows()]
    await p.panel.evaluate(() => window.api.togglePause())
    await until(async () => (await p.status()).state === 'paused', 15000)
    const paused = await held()
    await p.panel.evaluate(() => window.api.togglePause())
    await until(async () => (await p.status()).state === 'recording', 30000)
    const again = await held()
    await p.panel.evaluate(() => window.api.toggleRecording())
    await p.editor()
    await sleep(500)
    const after = [await held(), windows()]
    check('Cut off: while it records the screen stays on, and with it the computer', during[0] === 'prevent-display-sleep' && again === during[0] && (!isWin || /DISPLAY/.test(during[1])), JSON.stringify({ before, during, again }))
    check('Cut off: and at all other times it is like always', !before[0] && !paused && !after[0] && !/DISPLAY/.test(after[1]), JSON.stringify({ before, paused, after }))
    await p.clear()
  },

  /** Saving where it isn't possible, over something that is there, and giving up half way. */
  async saving() {
    const p = await new Place('saving').open()
    await p.set({})
    await p.record(3000)
    await p.panel.evaluate(() => window.api.toggleRecording())
    const ed = await p.editor()
    await ed.waitForFunction(() => (document.querySelector('#layers video')?.readyState ?? 0) >= 2, null, { timeout: 60000 })
    const busy = async () => (await ed.isVisible('#busy')) ? `${await ed.textContent('#busy-title')}: ${await ed.textContent('#busy-detail')}` : ''
    const failed = () => until(async () => { const t = await busy(); return /^Could not/.test(t) && t }, 30000)
    const closeBusy = async () => { await ed.click('#busy-cancel').catch(() => undefined); await sleep(200) }

    // a folder that can't be there (its drive isn't connected; here: a file is in the way)
    fs.writeFileSync(path.join(p.dir, 'in-the-way'), 'x')
    await p.set({ outputDir: isWin ? 'Q:\\Videos' : path.join(p.dir, 'in-the-way', 'Videos') })
    await ed.click('#save')
    const why = await failed()
    check('Cut off: when the folder isn’t there it says so in plain words', why && /can’t be found|doesn’t let/.test(why) && /Save as/.test(why) && !/Error invoking|ENO/.test(why), why)
    await closeBusy()
    await p.panel.evaluate(() => window.api.openOutputDir())
    const told = await until(async () => (await p.status()).error, 5000)
    check('Cut off: and so does the button that opens it', !told || (/can’t be found|doesn’t let/.test(told) && /choose another folder in Settings/i.test(told)), told ?? '(there is no such button)')
    await p.set({})

    // over a video that is there already, and then given up / failed: the old one stays
    fs.mkdirSync(p.out, { recursive: true })
    const old = path.join(p.out, 'Precious.mp4')
    clip(old, 5)
    const before = fs.readFileSync(old)
    await p.app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: f }) }, old)
    await ed.evaluate(() => { const s = window.__editor.store; s.edit((x) => ({ ...x, clips: x.clips.map((c, i) => (i ? c : { ...c, speed: 0.5 })) })) })
    const hold = (how) => p.app.evaluate((_e, h) => {
      const cp = process.getBuiltinModule('node:child_process')
      global.__spawn ??= cp.spawn
      cp.spawn = h ? (cmd, args, o) => global.__spawn(cmd, /unfinished/.test(String(args?.[args.length - 1])) ? (h === 'fail' ? ['-this-does-not-exist'] : ['-re', ...args]) : args, o) : global.__spawn
    }, how)
    await hold('fail')
    await ed.click('#save-as')
    await failed()
    check('Cut off: a video that is being replaced stays when the new one fails', before.equals(fs.readFileSync(old)) && fs.readdirSync(p.out).join() === 'Precious.mp4', fs.readdirSync(p.out).join())
    await closeBusy()
    await hold('slow')
    await ed.click('#save-as')
    await until(() => fs.readdirSync(p.out).length === 2, 20000)
    const during = fs.readdirSync(p.out).join()
    await ed.click('#busy-cancel')
    await until(async () => !(await busy()), 15000)
    await sleep(500)
    check('Cut off: and when it is given up half way', /unfinished/.test(during) && before.equals(fs.readFileSync(old)) && fs.readdirSync(p.out).join() === 'Precious.mp4', `${during} → ${fs.readdirSync(p.out).join()}`)
    await hold('')
    await ed.click('#save-as')
    await until(async () => await ed.isVisible('#saved'), 60000)
    check('Cut off: and when it goes well it is the new one', !before.equals(fs.readFileSync(old)) && seconds(old) > 5.3 && plays(old) && fs.readdirSync(p.out).join() === 'Precious.mp4', `${seconds(old)} s; ${fs.readdirSync(p.out).join()}`)

    // a big file that was added is still being copied when the edit is written down again
    const big = path.join(p.dir, 'big.mp4')
    clip(big, 6, '640x480')
    await p.app.evaluate(() => {
      const f = process.getBuiltinModule('node:fs/promises')
      const real = f.copyFile
      f.copyFile = async (a, b) => { const all = await f.readFile(a); await f.writeFile(b, all.subarray(0, 1000)); await new Promise((r) => setTimeout(r, 2500)); await real(a, b) }
    })
    const id = await ed.evaluate(async (f) => {
      const [m] = await window.editor.addMedia([f], 'any')
      const save = () => window.editor.saveProject({ project: window.__editor.store.project, fileName: 'x' })
      void save()
      await new Promise((r) => setTimeout(r, 600))
      await save()
      return m.id
    }, big)
    const media = path.join(p.video().replace(/\.mp4$/, '.media'))
    const copy = fs.readdirSync(media).filter((f) => f.startsWith(id)).map((f) => `${f} ${fs.statSync(path.join(media, f)).size}`)
    check('Cut off: a big file that is added is never used half', copy.join() === `${id}.mp4 ${fs.statSync(big).size}`, `${copy.join()} of ${fs.statSync(big).size}`)
    await p.clear()
  }
}

async function main() {
  // (each in a folder and an app of its own; on a computer with room for it, some at the same time)
  for (const name of Object.keys(parts).filter((n) => !only.length || only.includes(n))) {
    log(`--- ${name} ---`)
    const late = sleep(240_000).then(() => { throw new Error(`it took more than four minutes; the last thing was: ${last}`) })
    await Promise.race([parts[name](), late]).catch((e) => check(`Cut off: the part “${name}” went through`, false, String(e.stack ?? e).slice(0, 700)))
  }
}

main().finally(() => {
  const bad = results.filter((r) => !r.ok)
  console.log(`${results.length - bad.length}/${results.length} cut-off checks passed`)
  for (const b of bad) console.log(`  FAILED: ${b.name} — ${b.detail}`)
  process.exit(bad.length || !results.length ? 1 : 0)
})
