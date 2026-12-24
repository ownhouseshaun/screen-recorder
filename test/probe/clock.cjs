'use strict'
// Temporary: finds out how the time of a gdigrab picture relates to the clock, on a real Windows computer.
const { spawn, spawnSync } = require('node:child_process')
const path = require('node:path'), fs = require('node:fs'), os = require('node:os')
const F = require('ffmpeg-static')
const D = fs.mkdtempSync(path.join(os.tmpdir(), 'clk-'))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const stat = (a) => (a.length ? `${Math.round(Math.min(...a))}..${Math.round(Math.max(...a))} first ${a.slice(0, 4).map(Math.round)} last ${a.slice(-3).map(Math.round)}` : 'none')
;(async () => {
  const mouse = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, '../e2e/real-mouse.ps1')], { windowsHide: true })
  await new Promise((r) => mouse.stdout.once('data', r))
  const click = () => new Promise((r) => { mouse.stdout.once('data', (d) => r(/done (\d+) (\d+)/.exec(String(d)).slice(1).map(Number))); mouse.stdin.write('500 300\n') })
  for (const [name, o] of Object.entries({ plain: {}, audio: { audio: 1 }, lateaudio: { audio: 1, late: 1000 }, smallprobe: { audio: 1, probe: '32' }, wall: { audio: 1, copyts: 1 } })) {
    const file = path.join(D, `${name}.mp4`)
    const args = ['-hide_banner', '-loglevel', 'info', '-nostats', '-y', ...(o.copyts ? ['-copyts'] : []), '-f', 'gdigrab', '-thread_queue_size', '8192', '-framerate', '60', '-draw_mouse', '1', '-probesize', o.probe ?? '50M', '-video_size', '1024x768', '-i', 'desktop',
      ...(o.audio ? ['-f', 'f32le', '-ar', '48000', '-ac', '2', '-thread_queue_size', '16384', '-i', 'pipe:0'] : []),
      '-filter_complex', '[0:v]showinfo=checksum=0,format=yuv420p[v]', '-map', '[v]', ...(o.audio ? ['-map', '1:a', '-c:a', 'aac'] : []),
      '-fps_mode', 'cfr', '-r', '60', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '10', '-f', 'mp4', '-movflags', '+frag_keyframe+empty_moov+default_base_moof', file]
    if (o.copyts) args.splice(args.indexOf('-f', args.indexOf('-crf')), 0, '-t', '9')
    const t0 = Date.now()
    const ff = spawn(F, args, { windowsHide: true })
    const seen = []; let log = '', rest = ''
    ff.stderr.setEncoding('utf8').on('data', (t) => {
      const now = Date.now(), ls = (rest + t).split('\n'); rest = ls.pop()
      for (const l of ls) { const m = / n: *(\d+) pts: *(\d+) /.exec(l); if (m) seen.push({ at: now, pts: Number(m[2]) / 1000 }); else if (!/showinfo/.test(l)) log += l + '\n' }
    })
    ff.stdin.on('error', () => 0)
    let timer
    if (o.audio) { await sleep(o.late ?? 0); const a0 = Date.now(); let sent = 0; timer = setInterval(() => { const n = Math.floor((Date.now() - a0) * 48) - sent; if (ff.stdin.writable) ff.stdin.write(Buffer.alloc(n * 8)); sent += n }, 10) }
    await sleep(4500)
    const presses = []
    for (let i = 0; i < 3; i++) { presses.push(await click()); await sleep(1200) }
    if (o.audio) { clearInterval(timer); ff.stdin.end(); if (!o.copyts) spawnSync('taskkill', ['/PID', String(ff.pid), '/F']) } else { ff.stdin.write('q') }
    await Promise.race([new Promise((r) => ff.once('exit', r)), sleep(6000)]); ff.kill()
    const info = spawnSync(F, ['-hide_banner', '-copyts', '-i', file, '-map', '0:v', '-vf', 'crop=50:30:51:691,scale=1:1:flags=area,format=gray,showinfo=checksum=0', '-fps_mode', 'passthrough', '-f', 'null', '-'], { encoding: 'utf8', maxBuffer: 1 << 28, windowsHide: true }).stderr
    const tb = Number(/config in time_base: 1\/(\d+)/.exec(info)?.[1])
    const fr = [...info.matchAll(/ n: *\d+ pts: *(\d+) .*?mean:\[(\d+)/g)].map((m) => [Number(m[1]) / tb * 1000, Number(m[2]) > 128])
    const flips = fr.filter((x, i) => i && x[1] !== fr[i - 1][1]).map((x) => x[0])
    const zero = seen.map((k) => k.at - k.pts)
    const real = presses.map(([, shown], i) => shown - flips[i])
    console.log(`## ${name}: pictures in ${seen.length}, out ${fr.length}, first at ${fr[0]?.[0]} ms`)
    console.log('   time 0 by the lines (after start):', stat(zero.map((z) => z - (o.copyts ? 0 : t0))))
    console.log('   time 0 by what the video shows:   ', real.map((r) => Math.round(r - (o.copyts ? 0 : t0))).join(' '), '| press to shown', presses.map(([a, b]) => b - a).join(' '))
    console.log('   gaps between pts:', stat(seen.slice(1).map((k, i) => k.pts - seen[i].pts)), '| biggest at', seen.slice(1).map((k, i) => [k.pts - seen[i].pts, i + 1]).sort((a, b) => b[0] - a[0]).slice(0, 3).map((x) => `${Math.round(x[0])}ms@${x[1]}`).join(' '))
    console.log(log.split('\n').filter((l) => /start:|fps|dup|drop|rror/.test(l)).slice(0, 6).map((l) => '   | ' + l.trim().slice(0, 200)).join('\n'))
  }
  mouse.stdin.end(); process.exit(0)
})()
