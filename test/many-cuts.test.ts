import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildProjectArgs, keptSteps, shortCommand, type ProjectExportInput } from '../src/main/project-export.ts'
import { addSound, clipEnd, newProject, removeSpan, soundAt, splitAt, splitSound, totalDuration, type Project } from '../src/shared/project.ts'
import { goesOn, inRuns } from '../src/shared/runs.ts'

const FFMPEG = createRequire(import.meta.url)('../scripts/ffmpeg.cjs') as string
const [W, H, FPS, LEN] = [160, 90, 30, 40]

const base = (): Project => newProject({ duration: LEN, width: W, height: H, hasAudio: true })
/** Cuts from the back to the front, so every place is a place in the recording. */
const cut = (p: Project, spans: Array<[number, number]>): Project => [...spans].reverse().reduce((q, [a, b]) => removeSpan(q, a, b), p)
const input = (project: Project, path: string, output: string): ProjectExportInput => ({
  project, media: { recording: { path, kind: 'video', hasAudio: true, duration: LEN, width: W, height: H } }, pictures: {}, recording: { width: W, height: H },
  fps: FPS, output, format: 'mkv', quality: 'lossless', encoder: 'libx264'
})
/** Where in the recording a moment of the video comes from. */
const source = (p: Project, t: number): number => {
  const c = p.clips.find((x) => t >= x.start - 1e-6 && t < clipEnd(x) - 1e-6)!
  return c.in + (t - c.start) * c.speed
}

test('steps of a run: none is lost or used twice, however the cuts fall between two frames', () => {
  const parts = Array.from({ length: 500 }, (_, i) => ({ from: i * 0.537, start: i * 0.3331, length: 0.3331, speed: 1 }))
  for (const rate of [30, 60, 48000]) {
    const kept = keptSteps(parts, rate)
    assert.ok(Math.abs(kept.reduce((n, [a, b]) => n + b - a, 0) - 500 * 0.3331 * rate) <= 0.51)
    for (let i = 1; i < kept.length; i++) assert.ok(kept[i][0] > kept[i - 1][1])
    // every piece is where it belongs, to the step
    let used = 0
    for (const [a, b] of kept) {
      const i = Math.round(used / rate / 0.3331)
      assert.ok(Math.abs(a / rate - parts[i].from) <= 1.01 / rate, `${i}`)
      used += b - a
    }
  }
  // cut in two without leaving anything out: one stretch
  assert.deepEqual(keptSteps([{ from: 0, start: 0, length: 2, speed: 1 }, { from: 2, start: 2, length: 3, speed: 1 }], 30), [[0, 150]])
})

test('only pieces that really go on are joined', () => {
  const p = cut(base(), [[5, 5.5], [12, 13]])
  assert.equal(p.clips.length, 3)
  const runs = (clips: Project['clips']): number => inRuns([...clips].sort((a, b) => a.start - b.start), goesOn).length
  assert.equal(runs(p.clips), 1)
  const change = (i: number, patch: object): Project['clips'] => p.clips.map((c, k) => (k === i ? { ...c, ...patch } : c))
  for (const patch of [{ speed: 2 }, { look: { brightness: 0.2, contrast: 1, saturation: 1, warmth: 0 } }, { box: { x: 0, y: 0, w: 0.5 } }, { fadeIn: { dur: 0.5, color: '#000000' } }, { hasAudio: false }, { in: 0 }, { media: 'x', kind: 'video' }]) {
    assert.ok(runs(change(1, patch)) >= 2, JSON.stringify(patch))
  }
  assert.equal(runs(cut(base(), [[5, 25]]).clips), 2) // too much in between to read past
})

test('a video with sixty cuts: one file is opened, and every picture and every sound is the right one, together, without clicks', { skip: !existsSync(FFMPEG) }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'snap-cuts-'))
  const run = (args: string[]): Buffer => {
    const r = spawnSync(FFMPEG, args, { maxBuffer: 1e9 })
    assert.equal(r.status, 0, String(r.stderr).slice(0, 800))
    return r.stdout
  }
  try {
    // the recording: how bright its left and right halves are says which frame it is; a tone that is steady, but silent in the second half of every second
    const rec = join(dir, 'rec.mkv')
    run(['-v', 'error', '-y', '-f', 'lavfi', '-i', `nullsrc=s=${W}x${H}:r=${FPS}:d=${LEN},format=yuv420p,geq=lum='if(lt(X,W/2),40+mod(N,32)*6,40+floor(N/32)*4)':cb=128:cr=128`,
      '-f', 'lavfi', '-i', `aevalsrc='0.4*sin(2*PI*400*t)*lt(mod(t,1),0.5)':s=48000:d=${LEN}`, '-c:v', 'libx264', '-qp', '0', '-preset', 'ultrafast', '-g', '30', '-c:a', 'flac', rec])
    const spans = Array.from({ length: 60 }, (_, i): [number, number] => [0.4 + i * 0.6137, 0.4 + i * 0.6137 + 0.1 + (i % 7) * 0.031])
    let p = cut(base(), spans)
    p = splitAt(p, 3.21)!.project // and one place where nothing is left out
    assert.ok(p.clips.length > 60)
    const out = join(dir, 'out.mkv')
    const built = buildProjectArgs(input(p, rec, out))
    assert.equal(built.args.filter((x) => x === rec).length, 1)
    run(shortCommand(built.args, (t) => { writeFileSync(join(dir, 'g.txt'), t); return join(dir, 'g.txt') }))
    const T = totalDuration(p)

    // (the brightness as it is stored: every picture is that, and half as much again for the colours)
    const px = run(['-v', 'error', '-i', out, '-f', 'rawvideo', '-pix_fmt', 'yuv420p', 'pipe:1'])
    const one = W * H * 1.5
    const n = px.length / one
    assert.ok(Math.abs(n - T * FPS) <= 1, `${n} frames for ${T} s`)
    const which = (k: number): number => {
      const at = (x: number): number => px[k * one + 45 * W + x]
      return Math.round((at(120) - 40) / 4) * 32 + Math.round((at(30) - 40) / 6)
    }
    let worst = 0
    // (a cut falls on the nearest whole picture, so right at a cut it may be the one of the other side)
    for (let k = 0; k < n - 1; k++) worst = Math.max(worst, Math.min(...[0, 0.5].map((d) => Math.abs(which(k) - source(p, Math.min(T - 1e-3, (k + d) / FPS)) * FPS))))
    assert.ok(worst <= 1.01, `a picture is ${worst} frames off`)

    // sound: loud and quiet where the recording is, and no jump between two samples beyond what the tone itself makes
    const pcm = run(['-v', 'error', '-i', out, '-ac', '1', '-ar', '48000', '-f', 'f32le', 'pipe:1'])
    const s = new Float32Array(pcm.buffer, pcm.byteOffset, Math.floor(pcm.length / 4))
    let [wrong, jump] = [0, 0]
    for (let t = 0.1; t < T - 0.1; t += 0.01) {
      let e = 0
      for (let i = 0; i < 240; i++) e = Math.max(e, Math.abs(s[Math.round(t * 48000) + i - 120]))
      const src = source(p, t)
      const near = p.clips.some((c) => Math.abs(c.start - t) < 0.03)
      const edge = Math.min(src % 0.5, 0.5 - (src % 0.5)) < 0.03
      if (!near && !edge && e > 0.2 !== src % 1 < 0.5) wrong++
    }
    for (let i = 4800; i < s.length - 4800; i++) jump = Math.max(jump, Math.abs(s[i] - s[i - 1]))
    assert.equal(wrong, 0)
    assert.ok(jump < ((0.4 * 2 * Math.PI * 400) / 48000) * 1.15, `a jump of ${jump.toFixed(3)}`)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a sound that repeats sounds the same after it was split, from wherever it goes back to', { skip: !existsSync(FFMPEG) }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'snap-loop-'))
  const run = (args: string[]): Buffer => {
    const r = spawnSync(FFMPEG, args, { maxBuffer: 1e9 })
    assert.equal(r.status, 0, String(r.stderr).slice(0, 800))
    return r.stdout
  }
  try {
    const [rec, song] = [join(dir, 'rec.mkv'), join(dir, 'song.wav')]
    run(['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=gray:s=${W}x${H}:r=${FPS}:d=16`, '-c:v', 'libx264', '-preset', 'ultrafast', rec])
    // four seconds, each twice as loud as the one before: how loud it is says where in the file it is
    run(['-v', 'error', '-y', '-f', 'lavfi', '-i', "aevalsrc='0.05*pow(2,floor(t))*sin(2*PI*440*t)':s=48000:d=4", song])
    const levels = (p: Project): number[] => {
      const out = join(dir, 'out.mkv')
      run(buildProjectArgs({ ...input(p, rec, out), media: { recording: { path: rec, kind: 'video', hasAudio: false, duration: 16, width: W, height: H }, song: { path: song, kind: 'video', hasAudio: true, duration: 4, width: 0, height: 0 } } }).args)
      const b = run(['-v', 'error', '-i', out, '-ac', '1', '-ar', '48000', '-f', 'f32le', 'pipe:1'])
      const s = new Float32Array(b.buffer, b.byteOffset, Math.floor(b.length / 4))
      return Array.from({ length: 15 }, (_, i) => Math.round(Math.log2(Math.max(...s.subarray(i * 48000 + 20000, i * 48000 + 28000)) / 0.05)))
    }
    for (const offset of [0, 1]) {
      const p = addSound({ ...newProject({ duration: 16, width: W, height: H, hasAudio: false }) }, {
        id: 'song', origin: 'music', media: 'song', name: 'Song', duration: 4, offset, start: 0, length: 16, speed: 1, volume: 1, fadeIn: 0, fadeOut: 0, loop: true, duck: false
      }).project
      const whole = levels(p)
      assert.deepEqual(whole, Array.from({ length: 15 }, (_, i) => offset + (i % (4 - offset))))
      let q = p
      for (const t of [5, 6, 13]) q = splitSound(q, q.sounds.find((x) => x.start < t && x.start + x.length > t)!.id, t)!.project
      assert.equal(q.sounds.length, 4)
      assert.deepEqual(levels(q), whole)
      // …and in the preview, which works out the place by itself
      for (const s of q.sounds) for (const d of [0.4, s.length - 0.4]) assert.equal(Math.floor(soundAt(s, d)), offset + (Math.floor(s.start + d) % (4 - offset)))
    }
    // one that is too long to keep in memory: eleven minutes, each second minute twice as loud
    const long = join(dir, 'long.wav')
    run(['-v', 'error', '-y', '-f', 'lavfi', '-i', "aevalsrc='0.1*(1+mod(floor(t/60),2))*sin(2*PI*440*t)':s=8000:d=660", long])
    const L = 1500
    run(['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=gray:s=${W}x${H}:r=1:d=${L}`, '-c:v', 'libx264', '-preset', 'ultrafast', rec])
    const p = addSound(newProject({ duration: L, width: W, height: H, hasAudio: false }), { id: 'long', origin: 'music', media: 'long', name: 'Long', duration: 660, offset: 30, start: 0, length: L, speed: 1, volume: 1, fadeIn: 0, fadeOut: 0, loop: true, duck: false }).project
    const out = join(dir, 'long.mkv')
    run(buildProjectArgs({ ...input(p, rec, out), fps: 1, media: { recording: { path: rec, kind: 'video', hasAudio: false, duration: L, width: W, height: H }, long: { path: long, kind: 'video', hasAudio: true, duration: 660, width: 0, height: 0 } } }).args)
    const b = run(['-v', 'error', '-i', out, '-ac', '1', '-ar', '8000', '-f', 'f32le', 'pipe:1'])
    const s = new Float32Array(b.buffer, b.byteOffset, Math.floor(b.length / 4))
    for (let t = 15; t < L - 5; t += 30) assert.equal(Math.max(...s.subarray(t * 8000, t * 8000 + 800)) > 0.15, Math.floor((30 + (t % 630)) / 60) % 2 === 1, `at ${t} s`)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
