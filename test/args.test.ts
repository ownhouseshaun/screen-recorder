import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildRecordArgs, effectiveEncoder, encoderArgs, even, outputSize, type RecordArgsInput
} from '../src/main/args.ts'
import { buildGrabArgs, compareBar } from '../src/main/barprobe.ts'
import { matchOutput, parseDxgiOutputs } from '../src/main/displays.ts'
import { lookedAt, parseAvfoundationScreens, parseMediaInfo, parseRange, ProgressParser } from '../src/main/parse.ts'
import { cropPixels } from '../src/main/project-export.ts'

const base: RecordArgsInput = {
  backend: 'gdigrab',
  rect: { x: 0, y: 0, width: 3840, height: 2160 },
  fps: 60,
  outputHeight: null,
  quality: 'veryhigh',
  encoder: 'libx264',
  audio: [],
  showCursor: true,
  outputPath: 'out.mp4'
}

const after = (args: string[], flag: string): string | undefined => args[args.indexOf(flag) + 1]

test('native resolution is captured and encoded without scaling', () => {
  const args = buildRecordArgs(base)
  assert.equal(after(args, '-video_size'), '3840x2160')
  assert.equal(
    after(args, '-filter_complex'),
    '[0:v]scale=flags=lanczos+accurate_rnd+full_chroma_int+full_chroma_inp:out_color_matrix=bt709:out_range=tv,format=yuv420p[v]'
  )
  assert.equal(after(args, '-map'), '[v]')
  assert.equal(after(args, '-r'), '60')
  assert.equal(args.at(-1), 'out.mp4')
})

test('odd region sizes are rounded down to even for yuv420p', () => {
  assert.equal(even(1001), 1000)
  const args = buildRecordArgs({ ...base, rect: { x: -1920, y: 20, width: 801, height: 601 } })
  assert.equal(after(args, '-video_size'), '800x600')
  assert.equal(after(args, '-offset_x'), '-1920')
})

test('scaling keeps aspect ratio and uses lanczos', () => {
  assert.deepEqual(outputSize({ x: 0, y: 0, width: 1920, height: 1080 }, 2160), { width: 3840, height: 2160 })
  const args = buildRecordArgs({ ...base, rect: { x: 0, y: 0, width: 2560, height: 1440 }, outputHeight: 1080 })
  assert.match(after(args, '-filter_complex')!, /scale=w=1920:h=1080:flags=lanczos\+accurate_rnd/)
})

test('ddagrab binds to the monitor’s own GPU adapter and output', () => {
  const args = buildRecordArgs({ ...base, backend: 'ddagrab', dda: { adapter: 1, output: 2 }, rect: { x: 100, y: 50, width: 1280, height: 720 } })
  assert.equal(after(args, '-init_hw_device'), 'd3d11va=dda:1')
  assert.equal(after(args, '-filter_hw_device'), 'dda')
  assert.ok(!args.includes('gdigrab'))
  assert.match(
    after(args, '-filter_complex')!,
    /^ddagrab=output_idx=2:framerate=60:draw_mouse=1:offset_x=100:offset_y=50:video_size=1280x720,hwdownload,format=bgra,/
  )
})

test('one pre-mixed audio pipe maps straight through (index depends on capture input)', () => {
  const pipe = [{ url: '\\\\.\\pipe\\a', volume: 1, kind: 'mic' as const }]
  const gdi = buildRecordArgs({ ...base, audio: pipe })
  // the sound is opened first and without a look at it, so that sound and picture start together (test/e2e/sync.ts measures it)
  assert.ok(gdi.indexOf('f32le') < gdi.indexOf('gdigrab'))
  assert.ok(gdi.includes('0:a'))
  assert.match(after(gdi, '-filter_complex')!, /^\[1:v\]/)
  assert.equal(after(gdi, '-analyzeduration'), '0')
  assert.equal(after(gdi, '-c:a'), 'aac')

  const dda = buildRecordArgs({ ...base, backend: 'ddagrab', dda: { adapter: 0, output: 0 }, audio: pipe })
  assert.ok(dda.includes('0:a'))
})

test('two audio sources are gain-adjusted, mixed, and also kept as tracks of their own', () => {
  const args = buildRecordArgs({
    ...base,
    audio: [
      { url: 'unix:/tmp/sys.sock', volume: 0.5, kind: 'pc' as const },
      { url: 'unix:/tmp/mic.sock', volume: 1, kind: 'mic' as const }
    ]
  })
  assert.match(
    after(args, '-filter_complex')!,
    /^\[2:v\].*;\[0:a\]volume=0\.50,asplit=2\[m0\]\[t0\];\[1:a\]volume=1\.00,asplit=2\[m1\]\[t1\];\[m0\]\[m1\]amix=inputs=2:duration=longest:normalize=0,alimiter=limit=0\.95\[aout\]$/
  )
  const maps = args.flatMap((a, i) => (a === '-map' ? [args[i + 1]] : []))
  assert.deepEqual(maps, ['[v]', '[aout]', '[t0]', '[t1]'], 'the mix first, then each source')
  assert.ok(args.includes('handler_name=Computer sound') && args.includes('handler_name=Microphone') && args.includes('handler_name=Mix'))
})

test('macOS capture uses avfoundation and crops regions out of the full screen', () => {
  const args = buildRecordArgs({
    ...base,
    backend: 'avfoundation',
    avf: { device: 3, pixelFormat: 'bgr0' },
    rect: { x: 200, y: 100, width: 1601, height: 901 },
    encoder: 'h264_videotoolbox'
  })
  assert.equal(after(args, '-f'), 'avfoundation')
  assert.equal(after(args, '-pixel_format'), 'bgr0')
  assert.equal(after(args, '-i'), '3:none')
  assert.match(after(args, '-filter_complex')!, /^\[0:v\]crop=1600:900:200:100,scale=/)
  assert.equal(after(args, '-c:v'), 'h264_videotoolbox')
  assert.equal(after(args, '-q:v'), '75')
  assert.ok(!buildRecordArgs({ ...base, backend: 'avfoundation', avf: { device: 1, pixelFormat: null } }).includes('-pixel_format'))
})

test('maximum is near-lossless 4:2:0 H.264 High with the slowest NVENC settings', () => {
  const nv = buildRecordArgs({ ...base, quality: 'maximum', encoder: 'h264_nvenc' })
  assert.match(after(nv, '-filter_complex')!, /format=yuv420p\[v\]$/)
  assert.equal(after(nv, '-profile:v'), 'high')
  assert.equal(after(nv, '-preset'), 'p7')
  assert.equal(after(nv, '-cq'), '12')
  assert.equal(after(nv, '-multipass'), 'qres')
  assert.equal(after(nv, '-temporal-aq'), '1')
  // GPUs that reject the extra tuning keep the quality target without it.
  const basic = buildRecordArgs({ ...base, quality: 'maximum', encoder: 'h264_nvenc', basicTuning: true })
  assert.equal(after(basic, '-cq'), '12')
  assert.ok(!basic.includes('-multipass'))
})

test('studio is 4:4:4 and falls back to x264 for encoders without it', () => {
  const nv = buildRecordArgs({ ...base, quality: 'studio', encoder: 'h264_nvenc' })
  assert.match(after(nv, '-filter_complex')!, /format=yuv444p\[v\]$/)
  assert.equal(after(nv, '-profile:v'), 'high444p')
  assert.equal(effectiveEncoder('h264_amf', 'studio'), 'libx264')
  assert.equal(after(encoderArgs('libx264', 'studio', 0), '-profile:v'), 'high444')
})

test('audio: 320k AAC for playable tiers, lossless ALAC for studio/lossless', () => {
  const pipe = [{ url: 'p', volume: 1, kind: 'mic' as const }]
  const max = buildRecordArgs({ ...base, quality: 'maximum', audio: pipe })
  assert.equal(after(max, '-c:a'), 'aac')
  assert.equal(after(max, '-b:a'), '320k')
  assert.equal(after(buildRecordArgs({ ...base, quality: 'studio', audio: pipe }), '-c:a'), 'alac')
})

test('lossless always uses x264 qp 0 in 4:4:4', () => {
  const args = buildRecordArgs({ ...base, quality: 'lossless', encoder: 'h264_nvenc' })
  assert.equal(after(args, '-c:v'), 'libx264')
  assert.equal(after(args, '-qp'), '0')
})

test('NVENC uses constant quality with adaptive quantisation', () => {
  const nv = encoderArgs('h264_nvenc', 'veryhigh', 0)
  assert.equal(after(nv, '-cq'), '16')
  assert.equal(after(nv, '-spatial-aq'), '1')
  assert.equal(after(nv, '-rc-lookahead'), '20')
  assert.equal(after(encoderArgs('h264_qsv', 'high', 0), '-global_quality'), '20')
  assert.equal(after(encoderArgs('libx264', 'veryhigh', 3840 * 2160 * 60), '-preset'), 'superfast')
})

test('crop converts to even in-bounds pixels; full frame means no crop', () => {
  assert.deepEqual(cropPixels({ x: 0.1, y: 0.1, width: 0.5, height: 0.5 }, 1921, 1081), { x: 192, y: 108, width: 960, height: 540 })
  assert.equal(cropPixels({ x: 0, y: 0, width: 1, height: 1 }, 1920, 1080), null)
  const edge = cropPixels({ x: 0.9, y: 0.9, width: 0.2, height: 0.2 }, 1000, 1000)!
  assert.ok(edge.x + edge.width <= 1000 && edge.y + edge.height <= 1000)
})

test('DXGI outputs parse and match displays by physical bounds', () => {
  const outputs = parseDxgiOutputs(
    'noise\r\n[{"adapter":0,"output":0,"name":"\\\\\\\\.\\\\DISPLAY1","left":0,"top":0,"right":3840,"bottom":2160},' +
      '{"adapter":1,"output":0,"name":"\\\\\\\\.\\\\DISPLAY2","left":-1920,"top":0,"right":0,"bottom":1080}]\r\n'
  )
  assert.equal(outputs.length, 2)
  assert.equal(matchOutput(outputs, { x: -1920, y: 0, width: 1920, height: 1080 })?.adapter, 1)
  assert.equal(matchOutput(outputs, { x: 0, y: 0, width: 3840, height: 2160 })?.output, 0)
  assert.equal(matchOutput(outputs, { x: 5000, y: 0, width: 1920, height: 1080 }), null)
  assert.deepEqual(parseDxgiOutputs('garbage'), [])
})

test('progress parser emits one entry per block', () => {
  const p = new ProgressParser()
  assert.deepEqual(p.push('frame=10\ntotal_size=2048\ndrop_fr'), [])
  const [prog] = p.push('ames=3\nspeed=0.98x\nprogress=continue\n')
  assert.equal(prog.frame, 10)
  assert.equal(prog.dropFrames, 3)
  assert.equal(prog.speed, 0.98)
})

test('media info is read from ffmpeg -i output', () => {
  const info = parseMediaInfo(
    "Input #0, mov,mp4, from 'a.mp4':\n  Duration: 00:01:02.50, start: 0.000000, bitrate: 1 kb/s\n" +
      '  Stream #0:0[0x1](und): Video: h264 (High 4:4:4 Predictive) (avc1 / 0x31637661), yuv444p(tv, bt709, progressive), 3840x2160 [SAR 1:1 DAR 16:9], 1 kb/s, 60 fps, 60 tbr\n' +
      '  Stream #0:1[0x2](und): Audio: aac (LC) (mp4a / 0x6134706D), 48000 Hz, stereo, fltp, 256 kb/s\n'
  )
  assert.deepEqual(info, { width: 3840, height: 2160, fps: 60, duration: 62.5, yuv444: true, hasAudio: true })
})

test('avfoundation screen devices are found after cameras', () => {
  const screens = parseAvfoundationScreens(
    '[AVFoundation indev @ 0x1] AVFoundation video devices:\n' +
      '[AVFoundation indev @ 0x1] [0] FaceTime HD Camera\n' +
      '[AVFoundation indev @ 0x1] [1] Capture screen 0\n' +
      '[AVFoundation indev @ 0x1] [2] Capture screen 1\n' +
      '[AVFoundation indev @ 0x1] AVFoundation audio devices:\n' +
      '[AVFoundation indev @ 0x1] [0] MacBook Pro Microphone\n'
  )
  assert.equal(screens.get(0), 1)
  assert.equal(screens.get(1), 2)
  assert.equal(screens.size, 2)
})

test('byte ranges for video seeking', () => {
  assert.deepEqual(parseRange('bytes=0-', 1000), { start: 0, end: 999 })
  assert.deepEqual(parseRange('bytes=100-199', 1000), { start: 100, end: 199 })
  assert.deepEqual(parseRange('bytes=-100', 1000), { start: 900, end: 999 })
  assert.deepEqual(parseRange('bytes=500-5000', 1000), { start: 500, end: 999 })
  assert.equal(parseRange(null, 1000), null)
})

/** A fake 60x20 "bar": dark background with a block of white (text-like) pixels and a red dot. */
function fakeBar(): { bgra: Uint8Array; rgb: Uint8Array } {
  const w = 60
  const h = 20
  const bgra = new Uint8Array(w * h * 4)
  const rgb = new Uint8Array(w * h * 3)
  for (let p = 0; p < w * h; p++) {
    const x = p % w
    const y = Math.floor(p / w)
    let c = [24, 27, 33]
    if (y > 5 && y < 14 && x > 10 && x < 40) c = [255, 255, 255]
    if (y > 7 && y < 12 && x > 44 && x < 52) c = [239, 68, 68]
    bgra.set([c[2], c[1], c[0], 255], p * 4)
    rgb.set(c, p * 3)
  }
  return { bgra, rgb }
}

test('bar probe: a capture containing the bar is detected as leaking', () => {
  const { bgra, rgb } = fakeBar()
  const r = compareBar(bgra, 60, 20, rgb)
  assert.equal(r.visible, true)
  assert.ok(r.compared > 100 && r.matched > 0.95)
})

test('bar probe: a capture of the plain desktop (bar excluded) is not a leak', () => {
  const { bgra } = fakeBar()
  const desktop = new Uint8Array(60 * 20 * 3).fill(70)
  assert.equal(compareBar(bgra, 60, 20, desktop).visible, false)
  // Even a desktop exactly the bar's background colour must not fool it: the text/dot don't match.
  const same = new Uint8Array(60 * 20 * 3)
  for (let p = 0; p < 60 * 20; p++) same.set([24, 27, 33], p * 3)
  assert.equal(compareBar(bgra, 60, 20, same).visible, false)
})

test('bar probe: when it cannot judge, the bar is not taken away: without it nobody can stop the recording', () => {
  const blank = new Uint8Array(60 * 20 * 4)
  for (let p = 0; p < 60 * 20; p++) blank.set([33, 27, 24, 255], p * 4)
  assert.equal(compareBar(blank, 60, 20, new Uint8Array(60 * 20 * 3)).visible, false)
  assert.equal(compareBar(new Uint8Array(4), 60, 20, new Uint8Array(3)).visible, false)
})

test('single-frame grab args mirror each capture backend', () => {
  const rect = { x: 362, y: 12, width: 300, height: 44 }
  const gdi = buildGrabArgs({ backend: 'gdigrab', rect })
  assert.equal(gdi[gdi.indexOf('-f') + 1], 'gdigrab')
  assert.equal(gdi[gdi.indexOf('-video_size') + 1], '300x44')
  assert.ok(gdi.includes('-frames:v') && gdi.includes('rgb24'))
  const dda = buildGrabArgs({ backend: 'ddagrab', dda: { adapter: 1, output: 0 }, rect })
  assert.equal(dda[dda.indexOf('-init_hw_device') + 1], 'd3d11va=dda:1')
  assert.match(dda[dda.indexOf('-filter_complex') + 1], /^ddagrab=output_idx=0:framerate=10:draw_mouse=0:offset_x=362:offset_y=12:video_size=300x44,hwdownload/)
  const avf = buildGrabArgs({ backend: 'avfoundation', avf: { device: 2, pixelFormat: 'bgr0' }, rect })
  assert.ok(avf.includes('2:none') && avf.includes('crop=300:44:362:12'))
  assert.ok(buildGrabArgs({ backend: 'x11grab', x11Display: ':1', rect }).includes(':1+362,12'))
})

test('a recording is only called broken when FFmpeg really looked at it', () => {
  assert.ok(lookedAt("Input #0, mov,mp4\n  Stream #0:0: Video: h264, 1280x720\nAt least one output file must be specified"))
  assert.ok(lookedAt('[mov,mp4] moov atom not found\nError opening input: Invalid data found when processing input'))
  // stopped, too slow, or not let in
  assert.ok(!lookedAt(''))
  assert.ok(!lookedAt('Error opening input: Permission denied'))
  assert.ok(!lookedAt('Error opening input: Device or resource busy'))
})
