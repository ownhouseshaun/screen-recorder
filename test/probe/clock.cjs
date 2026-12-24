'use strict'
// Temporary: how does the time of a gdigrab picture relate to the sound and the clock, on a real Windows computer, for both orders of inputs?
const { spawn, spawnSync } = require('node:child_process')
const path = require('node:path'), fs = require('node:fs'), os = require('node:os'), net = require('node:net')
const F = require('ffmpeg-static')
const D = fs.mkdtempSync(path.join(os.tmpdir(), 'clk-'))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
;(async () => {
  const mouse = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, '../e2e/real-mouse.ps1')], { windowsHide: true })
  await new Promise((r) => mouse.stdout.once('data', r))
  const click = () => new Promise((r) => { mouse.stdout.once('data', (d) => r(/done (\d+) (\d+)/.exec(String(d)).slice(1).map(Number))); mouse.stdin.write('500 300\n') })
  let k = 0
  for (const order of ['screen first (now)', 'sound first', 'screen first (now)', 'sound first']) {
    const file = path.join(D, `${++k}.mp4`)
    const connects = []
    const servers = [1, 2].map((i) => {
      const name = `\\\\.\\pipe\\probe-${k}-${i}`
      const srv = net.createServer((sock) => {
        const t0 = Date.now(); connects.push(t0); sock.on('error', () => 0)
        let sent = 0
        const timer = setInterval(() => { const n = Math.floor((Date.now() - t0) * 48) - sent; if (sock.writable && n > 0) sock.write(Buffer.alloc(n * 8)); sent += n }, 10)
        sock.on('close', () => clearInterval(timer))
      }).listen(name)
      return { srv, name }
    })
    const screen = ['-f', 'gdigrab', '-thread_queue_size', '8192', '-framerate', '60', '-draw_mouse', '1', '-probesize', '50M', '-offset_x', '0', '-offset_y', '0', '-video_size', '1024x768', '-i', 'desktop']
    const sound = servers.flatMap((s) => ['-f', 'f32le', '-ar', '48000', '-ac', '2', '-thread_queue_size', '16384', '-i', s.name])
    const first = order.startsWith('screen')
    const [v, a, b] = first ? [0, 1, 2] : [2, 0, 1]
    const args = ['-hide_banner', '-loglevel', 'warning', '-nostats', '-y', ...(first ? [...screen, ...sound] : [...sound, ...screen]),
      '-filter_complex', `[${v}:v]metadata=add:key=t0:value=1,metadata=print:key=t0:file='pipe\\:2':direct=1,format=yuv420p[v];[${a}:a][${b}:a]amix=inputs=2:duration=longest:normalize=0[a]`, '-map', '[v]', '-map', '[a]', '-c:a', 'aac',
      '-fps_mode', 'cfr', '-r', '60', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '10', '-f', 'mp4', '-movflags', '+frag_keyframe+empty_moov+default_base_moof', file]
    const ff = spawn(F, args, { windowsHide: true })
    const seen = []; let rest = '', other = ''
    ff.stderr.setEncoding('utf8').on('data', (t) => {
      const now = Date.now(), ls = (rest + t).split('\n'); rest = ls.pop()
      for (const l of ls) { const m = /^frame:\d+ .*pts_time:([\d.]+)/.exec(l); if (m) seen.push({ at: now, t: Number(m[1]) * 1000 }); else if (!/^t0=/.test(l)) other += l + '\n' }
    })
    await sleep(5500)
    const presses = []
    for (let i = 0; i < 3; i++) { presses.push(await click()); await sleep(1300) }
    ff.stdin.write('q')
    await Promise.race([new Promise((r) => ff.once('exit', r)), sleep(8000)]); ff.kill()
    for (const s of servers) s.srv.close()
    const info = spawnSync(F, ['-hide_banner', '-copyts', '-i', file, '-map', '0:v', '-vf', 'crop=50:30:51:691,scale=1:1:flags=area,format=gray,showinfo', '-fps_mode', 'passthrough', '-f', 'null', '-'], { encoding: 'utf8', maxBuffer: 1 << 28, windowsHide: true }).stderr
    const tb = Number(/config in time_base: 1\/(\d+)/.exec(info)?.[1])
    const fr = [...info.matchAll(/ n: *\d+ pts: *(\d+) .*?mean:\[(\d+)/g)].map((m) => [Number(m[1]) / tb * 1000, Number(m[2]) > 128])
    const flips = fr.filter((x, i) => i && x[1] !== fr[i - 1][1]).map((x) => x[0])
    const c = connects[0]
    console.log(`## ${order}: ${seen.length} pictures in, ${fr.length} out; sound pipes opened at 0 and ${connects[1] - c} ms`)
    console.log('   the video starts (by what it shows), ms after the sound:', presses.map(([, shown], i) => Math.round(shown - flips[i] - c)).join(' '), '| press to shown', presses.map(([x, y]) => y - x).join(' '))
    const zero = seen.map((s) => s.at - s.t - c)
    console.log('   and by the quickest line:', Math.round(Math.min(...zero)), '| last lines', zero.slice(-3).map(Math.round).join(' '))
    if (other.trim()) console.log('   | ' + other.trim().split('\n').slice(0, 4).join('\n   | ').slice(0, 500))
  }
  mouse.stdin.end(); process.exit(0)
})()
