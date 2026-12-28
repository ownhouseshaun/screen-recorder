import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createRequire } from 'node:module'
import { composeArgs } from '../src/main/compose.ts'
import { AS_IT_IS, Calm, cleanBackground, even, PICTURES, shrink, sigmaOf } from '../src/shared/cutout.ts'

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

/** A grey picture with a light square in it, with the grain of a webcam: red, green and blue after each other. */
const W = 96, H = 64
const seen = (at: number, seed: number): Float32Array => {
  let r = seed * 7919 + 1
  const grain = (): number => ((r = (r * 48271) % 2147483647) / 2147483647 - 0.5) * 0.16
  const one = Float32Array.from({ length: W * H }, (_, i) => (i % W >= at && i % W < at + 24 && i / W > 16 ? 0.75 : 0.3))
  return Float32Array.from({ length: W * H * 3 }, (_, i) => one[i % (W * H)] + grain())
}
/** What a network says that isn't quite sure: right, give or take a little, with another opinion every time. */
const said = (at: number, seed: number, unsure: number): Float32Array => {
  let r = seed * 104729 + 3
  return Float32Array.from({ length: W * H }, (_, i) => {
    r = (r * 48271) % 2147483647
    return Math.min(1, Math.max(0, (i % W >= at && i % W < at + 24 && i / W > 16 ? 0.85 : 0.15) + (r / 2147483647 - 0.5) * unsure))
  })
}

test('where nothing moves the outline doesn’t flicker, however grainy the picture is', () => {
  const calm = new Calm({ w: W, h: H })
  const free = new Calm({ w: W, h: H })
  let [with_, without] = [0, 0]
  let a = new Uint8Array(W * H), b = new Uint8Array(W * H)
  for (let k = 0; k < 24; k++) {
    free.forget()
    const [now, raw] = [calm.next(seen(30, k), said(30, k, 0.9)), free.next(seen(30, k), said(30, k, 0.9))]
    if (k > 6) for (let i = 0; i < W * H; i++) {
      with_ += Math.abs(now[i] - a[i])
      without += Math.abs(raw[i] - b[i])
    }
    a = now
    b = raw
  }
  assert.ok(with_ < without * 0.45, `it changes ${(with_ / without).toFixed(2)} times as much as without`)
})

test('where somebody moves it is there at once: nothing of the room stays behind them, and nothing of them is cut off', () => {
  const calm = new Calm({ w: W, h: H })
  let out = new Uint8Array(W * H)
  for (let k = 0; k < 8; k++) out = calm.next(seen(20, k), said(20, k, 0.1))
  // a hand that goes 12 points further with every picture
  for (let k = 1; k <= 4; k++) {
    const at = 20 + k * 12
    out = calm.next(seen(at, 50 + k), said(at, 50 + k, 0.1))
    const row = out.subarray(40 * W, 41 * W)
    for (let x = 0; x < W; x++) {
      if (x >= at && x < at + 24) assert.ok(row[x] > 235, `picture ${k}: a piece of the hand is missing at ${x} (${row[x]})`)
      else assert.ok(row[x] < 20, `picture ${k}: a piece of the room is seen at ${x} (${row[x]})`)
    }
  }
})

test('in a dark room too: whoever moves there is not taken for somebody who sits still', () => {
  const calm = new Calm({ w: W, h: H })
  // (an evening with one lamp, a tenth of the light, and an arm that is hardly lighter than the couch behind it)
  const dark = (at: number, seed: number): Float32Array => seen(at, seed).map((v) => (0.3 + (v - 0.3) / 3) * 0.1)
  let out = new Uint8Array(W * H)
  for (let k = 0; k < 8; k++) out = calm.next(dark(20, k), said(20, k, 0.1))
  out = calm.next(dark(32, 60), said(32, 60, 0.1))
  const row = out.subarray(40 * W, 41 * W)
  for (let x = 0; x < W; x++) {
    if (x >= 32 && x < 56) assert.ok(row[x] > 235, `a piece of the hand is missing at ${x} (${row[x]})`)
    else assert.ok(row[x] < 20, `a piece of the room is seen at ${x} (${row[x]})`)
  }
})

test('the light is evened out exactly as it was when the network learned', () => {
  // (the numbers come from even() in tools/person-finder/data.py, for the same picture)
  const cases: Array<[number, number[], number]> = [[0.12, [0.3768, 0.3011, 0.4063, 0.3171], 0.3831], [0.3, [0.3292, 0.1991, 0.3899, 0.2235], 0.4125], [1, [0.3292, 0.1991, 0.3899, 0.2235], 0.4125]]
  for (const [k, points, mean] of cases) {
    const n = W * H, rgb = new Float32Array(n * 3)
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      rgb[y * W + x] = (((x * 7 + y * 3) % 97) / 96) * k
      rgb[n + y * W + x] = (((x * 5 + y * 11) % 89) / 88) * k * 0.8
      rgb[2 * n + y * W + x] = (((x * 3 + y * 13) % 83) / 82) * k * 0.6
    }
    const got = even(rgb, { w: W, h: H })
    const at = [[3, 4, 0], [50, 20, 1], [90, 60, 2], [17, 33, 0]].map(([x, y, c]) => got[c * n + y * W + x])
    at.forEach((v, i) => assert.ok(Math.abs(v - points[i]) < 0.002, `light ${k}, point ${i}: ${v} instead of ${points[i]}`))
    assert.ok(Math.abs(got.reduce((a, b) => a + b, 0) / got.length - mean) < 0.002, `light ${k}: the mean`)
  }
})

test('a smaller picture is the mean of the big one, of any shape', () => {
  const big = new Uint8Array(200 * 100 * 4)
  for (let i = 0; i < 200 * 100; i++) big.set(i % 200 < 100 ? [255, 0, 51, 9] : [0, 255, 102, 9], i * 4)
  const small = shrink(big, 200, 100, 4, { w: 20, h: 8 })
  const at = (x: number, y: number): number[] => [0, 1, 2].map((c) => Math.round(small[c * 160 + y * 20 + x] * 100) / 100)
  assert.deepEqual([at(3, 4), at(15, 7)], [[1, 0, 0.2], [0, 1, 0.4]])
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
