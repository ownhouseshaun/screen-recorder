'use strict'
// Starts FFmpeg a great many times for one small thing, in different ways, and tells how it ended each time: node test/e2e/ffmpeg-often.cjs [times]
const { spawn, spawnSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const FFMPEG = process.env.FFMPEG || require('../../scripts/ffmpeg.cjs')
const TIMES = Number(process.argv[2] || 200)
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ff-often-'))
const make = (...a) => { const r = spawnSync(FFMPEG, ['-v', 'error', '-y', ...a], { encoding: 'utf8' }); if (r.status) throw new Error(`${r.status} ${r.stderr}`) }
const m4a = path.join(dir, 'mic.m4a'), wav = path.join(dir, 'mic.wav')
make('-f', 'lavfi', '-i', 'sine=frequency=300:duration=10,volume=0.5', '-ac', '1', '-ar', '48000', '-c:a', 'aac', m4a)
make('-i', m4a, wav)
const Q = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y']
const RAW = ['-map', '0:a:0', '-ac', '1', '-ar', '16000', '-f', 's16le']
const once = (args, stdio) => new Promise((resolve) => {
  const p = spawn(FFMPEG, args, { cwd: dir, windowsHide: true, ...(stdio ? { stdio } : {}) })
  let n = 0, said = ''
  p.stdout?.on('data', (b) => (n += b.length))
  p.stderr?.on('data', (b) => (said = (said + b).slice(-3000)))
  p.once('error', (e) => resolve({ how: `error ${e.code}`, said: '' }))
  p.once('close', (code, signal) => resolve({ how: `${code === null ? signal : code === 0 ? 'fine' : `0x${(code >>> 0).toString(16)}`}, ${n} bytes`, said, ok: code === 0 }))
})
fs.copyFileSync(path.join(__dirname, '../../resources/noise.rnnn'), path.join(dir, 'noise.rnnn'))
/** The app's noise remover, as in src/main/clean-sound.ts. */
const REMOVER = (layout = 'mono') => ['-af', `aresample=48000,aformat=sample_fmts=fltp:channel_layouts=${layout},arnndn=m=noise.rnnn,atrim=start_sample=480,asetpts=N/SR/TB`]
const noise = (before = [], layout) => [[...before, ...Q, '-i', m4a, '-map', '0:a:0', ...REMOVER(layout), '-ac', '1', '-ar', '16000', '-f', 's16le', '-']]
fs.writeFileSync(path.join(dir, 'open.f32'), Buffer.from(Float32Array.from({ length: 12000 }, (_, i) => (i % 3000 < 1500 ? 1 : 0.05)).buffer))
/** The last step: the noise out, and closed between the words. */
const last = (before = [], layout = 'mono') => [[...before, ...Q, '-i', m4a, '-f', 'f32le', '-ar', '1000', '-ac', '1', '-i', 'open.f32', '-filter_complex',
  `[0:a:0]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=${layout},arnndn=m=noise.rnnn:mix=0.9,atrim=start_sample=480,asetpts=N/SR/TB[v];[1:a]aresample=48000${layout === 'mono' ? '' : ',pan=stereo|c0=c0|c1=c0'},aformat=sample_fmts=fltp[o];[v][o]amultiply,atrim=duration=10.000[out]`,
  '-map', '[out]', '-c:a', 'flac', '-compression_level', '3', '-sample_fmt', 's16', '-progress', 'pipe:1', path.join(dir, 'clean.flac')]]
const ways = {
  'the last step': last(),
  'the last step, two channels': last([], 'stereo'),
  'the last step, one thread': last(['-filter_threads', '1', '-filter_complex_threads', '1']),
  'reading a sound': [[...Q, '-i', m4a, ...RAW, '-']],
  'the noise remover': noise(),
  'the noise remover, two channels': noise([], 'stereo'),
  'the noise remover, one thread': noise(['-filter_threads', '1']),
  'the noise remover, no AVX': noise(['-cpuflags', 'sse4.2']),
  'the noise remover, nothing special of the processor': noise(['-cpuflags', '0'])
}
;(async () => {
  let bad = 0
  for (const [name, [args, stdio]] of Object.entries(ways)) {
    const t = Date.now(), seen = new Map()
    let words = ''
    for (let i = 0; i < TIMES; i++) {
      const r = await once(args, stdio)
      seen.set(r.how, (seen.get(r.how) ?? 0) + 1)
      if (!r.ok) { bad++; words ||= r.said }
    }
    console.log(`${name} (${Math.round((Date.now() - t) / TIMES)} ms each): ${[...seen].map(([k, n]) => `${n}× ${k}`).join(' | ')}${words ? `\n    it said: ${words.trim().split(/\r?\n/).slice(-12).join('\n             ')}` : ''}`)
  }
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  process.exit(bad ? 1 : 0)
})()
