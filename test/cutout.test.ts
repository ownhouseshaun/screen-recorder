import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createRequire } from 'node:module'
import { composeArgs } from '../src/main/compose.ts'
import { AS_IT_IS, cleanBackground, liveSize, LOOK, lookOf, maskSize, PICTURES, sigmaOf, tooSlow } from '../src/shared/cutout.ts'

const ffmpeg = createRequire(import.meta.url)('../scripts/ffmpeg.cjs') as string
const ff = (...args: string[]): Buffer => {
  const r = spawnSync(ffmpeg, ['-v', 'error', '-y', ...args], { maxBuffer: 1e9 })
  assert.equal(r.status, 0, r.stderr.toString())
  return r.stdout
}

test('what is behind the person is always something the app knows', () => {
  assert.deepEqual(cleanBackground(null), AS_IT_IS)
  assert.deepEqual(cleanBackground({ kind: 'blur', amount: 400, picture: '../../secret.png' }), { kind: 'blur', amount: 100, picture: 'studio' })
  assert.deepEqual(cleanBackground({ kind: 'picture', amount: 'x', picture: 'own-0123456789abcdef.jpg' }), { kind: 'picture', amount: 55, picture: 'own-0123456789abcdef.jpg' })
  for (const bad of ['own-../../x.jpg', 'own-0123456789abcdef.jpg/../y', 'C:\\x.png', '']) assert.equal(cleanBackground({ kind: 'picture', picture: bad }).picture, 'studio')
  for (const p of PICTURES) assert.ok(existsSync(join(import.meta.dirname, `../resources/backgrounds/${p.id}.webp`)), p.id)
})

test('the person is looked for in a picture of the same shape, small enough to be quick', () => {
  assert.deepEqual(maskSize({ width: 1920, height: 1080 }), { w: 960, h: 540 })
  assert.deepEqual(maskSize({ width: 640, height: 480 }), { w: 640, h: 480 })
  assert.deepEqual(liveSize({ width: 1280, height: 720 }), { w: 480, h: 270 })
  assert.deepEqual(liveSize({ width: 720, height: 1280 }), { w: 270, h: 480 })
  for (const m of [{ width: 641, height: 359 }, { width: 40, height: 1000 }]) for (const s of [maskSize(m), liveSize(m)]) assert.ok(s.w % 2 === 0 && s.h % 2 === 0 && s.w >= 32 && s.h >= 32, JSON.stringify(s))
  assert.equal(lookOf({ w: 960, h: 540 }, LOOK.good), 384)
  assert.equal(lookOf({ w: 270, h: 480 }, LOOK.good), 216)
})

test('only when it is slow again and again does it look less closely', () => {
  assert.equal(tooSlow(Array(7).fill(200)), false)
  assert.equal(tooSlow([20, 20, 20, 400, 30, 20, 400, 25]), false)
  assert.equal(tooSlow([70, 80, 90, 60, 70, 20, 65, 75]), true)
})

const person = createRequire(import.meta.url)('../scripts/person.cjs') as string
const [PW, PH] = [480, 270]
/** What the program says about pictures: an outline for each. `flags`: with "live", the byte before each picture. */
const outlines = (pictures: Buffer, flags?: number[]): Buffer => {
  const one = PW * PH * 3
  const input = flags ? Buffer.concat(flags.flatMap((f, i) => [Buffer.from([f]), pictures.subarray(i * one, (i + 1) * one)])) : pictures
  const r = spawnSync(person, [PW, PH, LOOK.good, 2, ...(flags ? ['live'] : [])].map(String), { input, maxBuffer: 1e9 })
  assert.equal(r.status, 0, String(r.stderr))
  return r.stdout
}
const filmed = (filter: string, n: number): Buffer => spawnSync(ffmpeg, ['-v', 'error', '-i', join(import.meta.dirname, 'fixtures', 'person.mp4'), '-vf', `${filter}scale=${PW}:${PH}`, '-frames:v', String(n), '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1e9 }).stdout
/** How much of the points is said to be something else. */
const differs = (a: Buffer, b: Buffer): number => a.reduce((n, v, i) => n + (Math.abs(v - b[i]) > 127 ? 1 : 0), 0) / a.length

test('the program that finds the person: one outline for every picture, in a dark and grainy room too', { skip: !existsSync(person) && 'not on this computer' }, () => {
  const n = 12
  const day = outlines(filmed('', n))
  assert.equal(day.length, PW * PH * n)
  const at = (k: number, x: number, y: number): number => day[k * PW * PH + Math.round(y * PH) * PW + Math.round(x * PW)]
  for (const k of [0, 5, n - 1]) {
    for (const [x, y] of [[0.7, 0.35], [0.7, 0.6], [0.6, 0.95]]) assert.ok(at(k, x, y) > 250, `picture ${k}: a piece of them is missing at ${x}, ${y}`)
    for (const [x, y] of [[0.02, 0.05], [0.1, 0.3], [0.98, 0.1], [0.3, 0.5], [0.25, 0.9]]) assert.ok(at(k, x, y) < 5, `picture ${k}: a piece of the room is there at ${x}, ${y}`)
  }
  const evening = outlines(filmed('eq=brightness=-0.25:contrast=0.5,noise=alls=14:allf=t,', n))
  assert.ok(differs(day, evening) < 0.02, `in the dark ${(differs(day, evening) * 100).toFixed(1)}% is seen otherwise`)
})

test('the program that finds the person: when they suddenly are somewhere else nothing of where they were stays behind', { skip: !existsSync(person) && 'not on this computer' }, () => {
  const here = filmed('', 4), there = filmed('hflip,', 4)
  const one = PW * PH
  const after = outlines(Buffer.concat([here, there.subarray(0, one * 3)]), [1, 0, 0, 0, 1])
  const alone = outlines(there.subarray(0, one * 3), [1])
  assert.deepEqual(after.subarray(4 * one), alone, 'the picture after a jump is as if it was the first')
})

test('the finished picture: the person as they were, another room, and nothing of them in the blur', () => {
  const dir = mkdtempSync(join(tmpdir(), 'snap-cut-'))
  try {
    const [camera, mask, wall] = ['camera.mp4', 'mask.mkv', 'wall.png'].map((f) => join(dir, f))
    // a red person (the middle) in a room that is green on the left and blue on the right, with a voice
    ff('-f', 'lavfi', '-i', 'color=0x208020:s=640x360:r=30:d=1', '-f', 'lavfi', '-i', 'color=0x202080:s=320x360:r=30:d=1', '-f', 'lavfi', '-i', 'color=0xd02020:s=160x360:r=30:d=1', '-f', 'lavfi', '-i', 'sine=d=1',
      '-filter_complex', '[0][1]overlay=320:0[a];[a][2]overlay=240:0,scale=out_color_matrix=bt709,format=yuv420p[v]', '-map', '[v]', '-map', '3:a', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-c:a', 'aac', camera)
    const one = Buffer.alloc(640 * 360)
    for (let y = 0; y < 360; y++) one.fill(255, y * 640 + 240, y * 640 + 400)
    const raw = join(dir, 'mask.raw')
    writeFileSync(raw, Buffer.concat(Array.from({ length: 30 }, () => one)))
    ff('-f', 'rawvideo', '-pix_fmt', 'gray', '-s', '640x360', '-r', '30', '-i', raw, '-c:v', 'libx264', '-crf', '14', '-pix_fmt', 'gray', '-color_range', 'pc', '-f', 'matroska', mask)
    ff('-f', 'lavfi', '-i', 'color=0xf0f0f0:s=900x300', '-frames:v', '1', wall)
    const made = (look: Parameters<typeof composeArgs>[0]['look'], picture: string | null): { at: (x: number, y: number) => number[]; frames: number; voice: boolean } => {
      const out = join(dir, `${look.kind}.mp4`)
      const r = spawnSync(ffmpeg, composeArgs({ camera, mask, look, picture, width: 640, height: 360, fps: 30, duration: 1, out }))
      assert.equal(r.status, 0, r.stderr.toString())
      const px = ff('-ss', '0.5', '-i', out, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-')
      const about = spawnSync(ffmpeg, ['-hide_banner', '-i', out, '-map', '0:v', '-c', 'copy', '-f', 'null', '-']).stderr.toString()
      return { at: (x, y) => [...px.subarray((y * 640 + x) * 3, (y * 640 + x) * 3 + 3)], frames: Number([...about.matchAll(/frame=\s*(\d+)/g)].pop()?.[1]), voice: /Audio: aac/.test(about) }
    }
    const near = (a: number[], b: number[], by = 14): boolean => a.every((v, i) => Math.abs(v - b[i]) <= by)
    const pic = made({ kind: 'picture', amount: 1, picture: 'paper' }, wall)
    assert.ok(near(pic.at(320, 180), [208, 32, 32]), `the person: ${pic.at(320, 180)}`)
    assert.ok(near(pic.at(60, 180), [240, 240, 240]) && near(pic.at(600, 30), [240, 240, 240]), `nothing of the room is left: ${pic.at(60, 180)} ${pic.at(600, 30)}`)
    assert.equal(pic.frames, 30)
    assert.ok(pic.voice)
    const blur = made({ kind: 'blur', amount: 100, picture: '' }, null)
    assert.ok(near(blur.at(320, 180), [208, 32, 32]), `the person: ${blur.at(320, 180)}`)
    // right next to them: the room, and no red that ran out into it
    assert.ok(near(blur.at(228, 180), [32, 128, 32], 30), `left of them: ${blur.at(228, 180)}`)
    assert.ok(near(blur.at(412, 180), [32, 32, 128], 30), `right of them: ${blur.at(412, 180)}`)
    assert.ok(sigmaOf(100) > 2 * sigmaOf(30))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('every picture of the finished video is that very picture of the camera, with its own mask', () => {
  const dir = mkdtempSync(join(tmpdir(), 'snap-sync-'))
  try {
    const [W, H, COUNT, BOX] = [320, 180, 100, 40]
    // somebody (light) who goes one step to the right with every picture, in a dark room; the wall that comes behind them is in between
    const at = (n: number): number => 10 + n * 2
    const frames = (inside: number, outside: number): Buffer => Buffer.concat(Array.from({ length: COUNT }, (_, n) => {
      const f = Buffer.alloc(W * H, outside)
      for (let y = 0; y < H; y++) f.fill(inside, y * W + at(n), y * W + at(n) + BOX)
      return f
    }))
    const [cam, mask, wall, raw, out] = ['cam.mp4', 'mask.mkv', 'wall.png', 'raw', 'out.mp4'].map((f) => join(dir, f))
    ff('-f', 'lavfi', '-i', `color=0x808080:s=${W}x${H}`, '-frames:v', '1', wall)
    for (const fps of [30, 25, 29.97, 24]) {
      writeFileSync(raw, frames(230, 20))
      ff('-f', 'rawvideo', '-pix_fmt', 'gray', '-s', `${W}x${H}`, '-r', String(fps), '-i', raw, '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p', '-c:v', 'libx264', '-crf', '8', '-colorspace', 'bt709', cam)
      writeFileSync(raw, frames(255, 0))
      ff('-f', 'rawvideo', '-pix_fmt', 'gray', '-s', `${W}x${H}`, '-r', String(fps), '-i', raw, '-c:v', 'libx264', '-crf', '10', '-pix_fmt', 'gray', '-color_range', 'pc', '-f', 'matroska', mask)
      for (const kind of ['picture', 'blur'] as const) {
        const r = spawnSync(ffmpeg, composeArgs({ camera: cam, mask, look: { kind, amount: 30, picture: 'paper' }, picture: kind === 'picture' ? wall : null, width: W, height: H, fps, duration: COUNT / fps, out }))
        assert.equal(r.status, 0, r.stderr.toString())
        const px = ff('-i', out, '-fps_mode', 'passthrough', '-f', 'rawvideo', '-pix_fmt', 'gray', '-')
        // (the length is rounded: the last one can stay for one more)
        const made = px.length / (W * H)
        assert.ok(made === COUNT || made === COUNT + 1, `${fps} a second, ${kind}: ${made} pictures, and the camera has ${COUNT}`)
        for (let n = 0; n < COUNT; n++) {
          const row = px.subarray((n * H + H / 2) * W, (n * H + H / 2 + 1) * W)
          const first = row.findIndex((v) => v > 185)
          assert.ok(Math.abs(first - at(n)) <= 1, `${fps} a second, ${kind}: picture ${n} has them at ${first}, not at ${at(n)}`)
          // nothing of the dark room next to them: that would be the mask of another picture
          if (kind === 'picture') for (const x of [at(n) - 4, at(n) + BOX + 4]) assert.ok(Math.abs(row[x] - 128) < 16, `${fps} a second: picture ${n} shows the room at ${x} (${row[x]})`)
        }
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('the blurred room is a room without them, light and dark parts alike, and they themselves are as sharp as they were', () => {
  const dir = mkdtempSync(join(tmpdir(), 'snap-blur-'))
  try {
    const [cam, mask, raw, out] = ['cam.mp4', 'mask.mkv', 'raw', 'out.mp4'].map((f) => join(dir, f))
    const [W, H] = [1280, 720]
    // a room that is nearly white on the left and dark on the right; the person is a fine black and white pattern in the middle (their mask is half as big as the picture, as in the app)
    const px = Buffer.alloc(W * H)
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) px[y * W + x] = x >= 480 && x < 800 ? ((x >> 2) + (y >> 2)) % 2 ? 235 : 20 : x < 640 ? 245 : 40
    const m = Buffer.alloc((W * H) / 4)
    for (let y = 0; y < H / 2; y++) m.fill(255, (y * W) / 2 + 240, (y * W) / 2 + 400)
    const save = (one: Buffer, w: number, h: number, ...how: string[]): void => {
      writeFileSync(raw, Buffer.concat(Array.from({ length: 8 }, () => one)))
      ff('-f', 'rawvideo', '-pix_fmt', 'gray', '-s', `${w}x${h}`, '-r', '30', '-i', raw, '-c:v', 'libx264', ...how)
    }
    save(px, W, H, '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p', '-crf', '4', '-colorspace', 'bt709', cam)
    save(m, W / 2, H / 2, '-crf', '10', '-pix_fmt', 'gray', '-color_range', 'pc', '-f', 'matroska', mask)
    const r = spawnSync(ffmpeg, composeArgs({ camera: cam, mask, look: { kind: 'blur', amount: 60, picture: '' }, picture: null, width: W, height: H, fps: 30, duration: 8 / 30, out }))
    assert.equal(r.status, 0, r.stderr.toString())
    const got = ff('-i', out, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', '-')
    const row = (x: number): number => { let s = 0; for (let y = 300; y < 420; y++) s += got[y * W + x]; return s / 120 }
    // right next to them the room is as light as it was: none of the pattern in it (that would be about 130), and nothing that ran over
    for (const x of [20, 200, 400, 440, 462]) assert.ok(Math.abs(row(x) - 245) < 14, `left, at ${x}: ${row(x).toFixed(0)} instead of 245`)
    for (const x of [818, 840, 900, 1100, 1260]) assert.ok(Math.abs(row(x) - 40) < 14, `right, at ${x}: ${row(x).toFixed(0)} instead of 40`)
    let sharp = 0
    for (let x = 520; x < 760; x++) sharp = Math.max(sharp, Math.abs(got[360 * W + x] - got[360 * W + x + 4]))
    assert.ok(sharp > 180, `their pattern has a difference of ${sharp} left`)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
