'use strict'
// Does it find the person? node tools/person/try.cjs <folder with the program>
const { spawnSync } = require('node:child_process')
const path = require('node:path')
const ffmpeg = require('../../scripts/ffmpeg.cjs')
const [W, H, N] = [640, 360, 45]
const program = path.join(path.resolve(process.argv[2]), process.platform === 'win32' ? 'person.exe' : 'person')
const pictures = spawnSync(ffmpeg, ['-v', 'error', '-i', path.join(__dirname, '../../test/fixtures/person.mp4'), '-vf', `scale=${W}:${H}`, '-frames:v', String(N), '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1e9 }).stdout
// (nothing of this computer's own may help it: a folder with a C++ runtime in it, for one)
const env = process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {}
let bad = 0
const check = (what, ok, more) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}${more ? ` (${more})` : ''}`); if (!ok) bad++ }
for (const live of [false, true]) {
  const one = W * H * 3
  const input = live ? Buffer.concat(Array.from({ length: N }, (_, i) => [Buffer.from([i === 0 ? 1 : 0]), pictures.subarray(i * one, (i + 1) * one)]).flat()) : pictures
  const t = Date.now()
  const r = spawnSync(program, [W, H, 384, 2, ...(live ? ['live'] : [])].map(String), { input, maxBuffer: 1e9, env, windowsHide: true })
  const kind = live ? 'live' : 'a video'
  check(`${kind}: it ends well`, r.status === 0, `${r.status} ${r.error ?? ''} ${r.stderr}`)
  check(`${kind}: an outline for every picture`, r.stdout.length === W * H * N, `${r.stdout.length / W / H} of ${N}, ${Math.round((Date.now() - t) / N)} ms each`)
  const at = (k, x, y) => r.stdout[k * W * H + Math.round(y * H) * W + Math.round(x * W)]
  const all = [0, 20, N - 1].map((k) => [at(k, 0.7, 0.4), at(k, 0.03, 0.05), at(k, 0.97, 0.05)])
  check(`${kind}: the face is somebody, and the corners are nobody`, all.every(([f, a, b]) => f > 250 && a < 5 && b < 5), all.join(' / '))
}
process.exit(bad ? 1 : 0)
