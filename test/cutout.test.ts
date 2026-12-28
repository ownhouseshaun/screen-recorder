import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createRequire } from 'node:module'
import { composeArgs } from '../src/main/compose.ts'
import { AS_IT_IS, cleanBackground, EdgeFinder, firm, PICTURES, sharpMask, shrink, SIDE, sigmaOf, steady } from '../src/shared/cutout.ts'

const ffmpeg = createRequire(import.meta.url)('../scripts/ffmpeg.cjs') as string
const N = SIDE * SIDE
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

test('the mask is firm, follows somebody who moves at once, and doesn’t flicker', () => {
  assert.equal(firm(0.2), 0)
  assert.equal(firm(0.95), 1)
  const last = steady(new Float32Array(4), [1, 0, 1, 0], true)
  assert.deepEqual([...last], [1, 0, 1, 0])
  // the network is a little less sure for one picture: hardly anything of that is seen
  steady(last, [0.74, 0.5, 1, 0], false)
  assert.ok(last[0] > 0.9 && last[1] < 0.1, [...last].join())
  // somebody walked in, and somebody went away
  steady(last, [1, 1, 0, 0], false)
  assert.ok(last[1] > 0.9 && last[2] < 0.1, [...last].join())
})

test('the edge is where the picture has it, not where the network thought it was', () => {
  // a light person in front of something dark; the mask is two points too wide on both sides
  const big = 512
  const rgb = new Uint8Array(big * big * 3)
  for (let y = 0; y < big; y++) for (let x = 0; x < big; x++) rgb.fill(x >= 200 && x < 330 ? 205 : 40, (y * big + x) * 3, (y * big + x) * 3 + 3)
  const small = shrink(rgb, big, big, 3, new Float32Array(N * 3))
  assert.ok(Math.abs(small[128 * SIDE + 130] - 205 / 255) < 0.01 && Math.abs(small[128 * SIDE + 20] - 40 / 255) < 0.01)
  const mask = new Float32Array(N)
  for (let y = 0; y < SIDE; y++) for (let x = 98; x < 167; x++) mask[y * SIDE + x] = 1
  const mix = new EdgeFinder().run([0, 1, 2].map((c) => small.subarray(c * N, (c + 1) * N)), mask)
  const out = sharpMask(mix, { w: SIDE, h: SIDE }, rgb, big, big, 3, new Uint8Array(big * big))
  const row = (x: number): number => out[256 * big + x]
  assert.ok(row(265) > 250 && row(20) < 5)
  // the network alone would say 1 from 196 to 334
  assert.ok(row(203) > 200 && row(326) > 200, `the person is whole: ${row(203)} ${row(326)}`)
  assert.ok(row(197) < 125 && row(332) < 125, `and it ends with the picture: ${row(197)} ${row(203)} ${row(326)} ${row(332)}`)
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
