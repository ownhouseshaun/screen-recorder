import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import ffmpeg from 'ffmpeg-static'
import { composeArgs } from '../src/main/compose.ts'
import { AS_IT_IS, cleanBackground, EdgeFinder, firm, PICTURES, sharpMask, shrink, SIDE, sigmaOf, steady } from '../src/shared/cutout.ts'

const N = SIDE * SIDE
const ff = (...args: string[]): Buffer => {
  const r = spawnSync(ffmpeg as unknown as string, ['-v', 'error', '-y', ...args], { maxBuffer: 1e9 })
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
      const r = spawnSync(ffmpeg as unknown as string, composeArgs({ camera, mask, look, picture, width: 640, height: 360, fps: 30, duration: 1, out }))
      assert.equal(r.status, 0, r.stderr.toString())
      const px = ff('-ss', '0.5', '-i', out, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-')
      const about = spawnSync(ffmpeg as unknown as string, ['-hide_banner', '-i', out, '-map', '0:v', '-c', 'copy', '-f', 'null', '-']).stderr.toString()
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
