import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { findChanges, findEdge, takePicture } from '../src/main/look.ts'
import { buildProjectArgs } from '../src/main/project-export.ts'
import { applyVideoPlan, groupVideo, readRawPlan, resolveVideoPlan, type ApplyContext } from '../src/shared/ai.ts'
import { chooseLooks, compareSamples, edgeOf, edgesOf, hiddenAt, LOOK_H, LOOK_W, mainPieces, tighten, type Look, type Sample } from '../src/shared/ai-look.ts'
import { lookCaption, needsEyes, videoSystem } from '../src/shared/ai-prompt.ts'
import { newProject, pixelGrid, removeSpan, totalDuration, type Overlay, type Project, type ZoomOverlay } from '../src/shared/project.ts'

const ffmpeg = createRequire(import.meta.url)('../scripts/ffmpeg.cjs') as string
const project = (duration = 20): Project => newProject({ duration, width: 1920, height: 1080, hasAudio: true })
const near = (a: number, b: number, tol = 1e-3): void => assert.ok(Math.abs(a - b) <= tol, `${a} is not ${b}`)
/** Looks every half second, with a change at the given times. */
const samples = (duration: number, changes: Record<number, number>): Sample[] =>
  Array.from({ length: duration * 2 }, (_, i) => ({ t: i / 2, score: changes[i / 2] ?? 0, area: changes[i / 2] ? { x: 0.5, y: 0.5, width: 0.1, height: 0.1 } : null }))

test('looking: changes are found and placed, a tiny flicker is not one', () => {
  const size = LOOK_W * LOOK_H
  const data = new Uint8Array(size * 4).fill(200)
  data[size + 5] = 0 // one pixel, like the tip of a mouse pointer
  for (let y = 40; y < 50; y++) data.fill(0, size * 2 + y * LOOK_W + 80, size * 2 + y * LOOK_W + 100)
  const s = compareSamples(data, [0, 0.5, 1, 1.5])
  assert.deepEqual(s.map((x) => x.score), [0, 0, 2, 2])
  assert.deepEqual(s[2].area, { x: 0.5, y: 4 / 9, width: 0.125, height: 1 / 9 })
})

test('looking: one picture for each stretch that stays the same, taken at its end and reaching past the change on both sides', () => {
  const p = project()
  const { looks, missed } = chooseLooks(p, { recording: samples(20, { 4: 3, 8: 9 }) }, 40)
  assert.equal(missed, 0)
  assert.deepEqual(looks.map((l) => [l.from, l.at, l.to]), [[0, 3.5, 4], [3.5, 7.5, 8], [7.5, 19.5, 20]])
  assert.equal(looks[1].source, 7.5)
  assert.match(lookCaption(2, looks[1], { width: 1000, height: 500 }), /^Picture 2 \(1000 by 500 pixels\), on screen from 3\.5 to 8 seconds\. New since the picture before: x 500–600, y 250–300\.$/)
})

test('looking: the moment of a change is found to the frame, and boxes start and stop there', () => {
  const size = LOOK_W * LOOK_H
  const frames = 6
  const data = new Uint8Array(size * frames).fill(200)
  // halfway there at 0.3, all the way at 0.4
  for (let i = 3; i < frames; i++) for (let y = 40; y < 50; y++) data.fill(i === 3 ? 190 : 0, size * i + y * LOOK_W + 80, size * i + y * LOOK_W + 90)
  const times = [0, 0.1, 0.2, 0.3, 0.4, 0.5]
  assert.deepEqual(edgeOf(data, times), { first: 0.2, last: 0.4 })
  assert.equal(edgeOf(data.subarray(0, size * 3), times), null)
  const { looks } = chooseLooks(project(), { recording: samples(20, { 4: 3 }) }, 40)
  const [e] = edgesOf(looks)
  assert.deepEqual([e.index, e.from, e.to], [1, 3.5, 4])
  tighten(looks, 1, { first: 3.7, last: 3.8 })
  near(looks[1].from, 3.6)
  near(looks[0].to, 3.9)
  // the change is right at the edge of the time that was looked at: the time to spare comes on top
  const [x, y] = [structuredClone(chooseLooks(project(), { recording: samples(20, { 4: 3 }) }, 40).looks), structuredClone(chooseLooks(project(), { recording: samples(20, { 4: 3 }) }, 40).looks)]
  tighten(x, 1, { first: 3.5, last: 3.52 })
  near(x[1].from, 3.4)
  tighten(y, 1, { first: 1, last: 9 }) // nonsense stays near that time
  near(y[1].from, 3.4)
  near(y[0].to, 4.1)
})

test('looking: times follow the edit: cuts and speed count', () => {
  const cut = removeSpan(project(), 0, 2)
  const { looks } = chooseLooks({ ...cut, clips: cut.clips.map((c) => ({ ...c, speed: 2 })) }, { recording: samples(20, { 8: 5 }) }, 40)
  assert.deepEqual(looks.map((l) => l.at), [2.75, 8.75])
  assert.equal(looks[0].source, 7.5)
})

test('looking: too many changes: the smallest are joined, and how many is known; a file that can’t be read still gives a picture', () => {
  const p = project()
  const many = chooseLooks(p, { recording: samples(20, { 2: 9, 4: 1, 6: 9, 8: 2 }) }, 3)
  assert.equal(many.missed, 2)
  assert.deepEqual(many.looks.map((l) => l.to), [2, 6, 20])
  assert.equal(chooseLooks(p, {}, 40).looks.length, 1)
  assert.equal(mainPieces({ ...p, tracks: p.tracks.map((t) => ({ ...t, hidden: true })) }).length, 0)
})

const ctx = (p: Project, looks: Look[]): ApplyContext => ({ duration: totalDuration(p), aspect: 16 / 9, brand: { colors: [], fonts: [] }, size: { width: 1920, height: 1080 }, seen: { looks, size: { width: 1000, height: 500 } } })
const planFor = (steps: Array<Record<string, unknown>>, p = project()): { p: Project; c: ApplyContext; plan: ReturnType<typeof resolveVideoPlan>; run: (skip?: string[]) => Project } => {
  const c = ctx(p, chooseLooks(p, { recording: samples(20, { 4: 3, 8: 9, 14: 9 }) }, 40).looks)
  const plan = resolveVideoPlan({ summary: '', steps, cannot: [] }, p, c)
  return { p, c, plan, run: (skip = []) => applyVideoPlan(p, plan, new Set(plan.steps.map((s) => s.id).filter((id) => !skip.includes(id))), c) }
}

test('hiding: covers the thing with room to spare, for the whole time it is on screen; the same place in several pictures is one box', () => {
  const { plan, run } = planFor([
    { op: 'hide', pictures: [2], x: 500, y: 200, w: 100, h: 10, label: 'email address' },
    { op: 'blur', picture: 3, x: 501, y: 200, w: 100, h: 10, label: 'the email address' },
    { op: 'hide', pictures: [1, 4], x: 100, y: 100, w: 50, h: 10, label: 'email address' }
  ])
  assert.equal(plan.steps.length, 2)
  assert.deepEqual(groupVideo(plan.steps).map((g) => [g.title, g.steps.length]), [['Hide 2 × email address', 2]])
  const o = run().overlays
  assert.equal(o.length, 3)
  const [a] = o
  assert.ok(a.kind === 'blur' && a.mode === 'pixelate' && a.strength === 10)
  assert.deepEqual([a.start, a.end], [3.5, 14])
  assert.ok(a.kind === 'blur' && a.x < 0.5 && a.y < 0.4 && a.x + a.w > 0.601 && a.y + a.h > 0.42)
  assert.deepEqual(o.slice(1).map((x) => [x.start, x.end]), [[0, 4], [13.5, 20]])
})

test('hiding: what scrolls to another place is covered on the way there too', () => {
  const o = planFor([{ op: 'hide', pictures: [2], x: 500, y: 400, w: 100, h: 10, label: 'name' }, { op: 'hide', pictures: [3], x: 500, y: 100, w: 100, h: 10, label: 'name' }]).run().overlays
  assert.equal(o.length, 3)
  const way = o.find((x) => x.start === 7.5 && x.end === 8)!
  assert.ok(way.kind === 'blur' && way.y < 0.2 && way.y + way.h > 0.82 && way.w < 0.13)
})

test('pixels: the ordinary ones are as they were, the strong ones are as high as the box', () => {
  assert.deepEqual(pixelGrid({ strength: 5 }, 400, 100, 1920), { cols: 20, rows: 5 })
  assert.deepEqual(pixelGrid({ strength: 10, strong: true }, 400, 60, 1920), { cols: 6, rows: 1 })
  assert.deepEqual(pixelGrid({ strength: 10, strong: true }, 30, 60, 1920), { cols: 2, rows: 1 })
})

test('marks need a picture, a place and words', () => {
  const { plan } = planFor([{ op: 'hide', x: 1, y: 1, w: 10, h: 10 }, { op: 'step', picture: 9, x: 1, y: 1, text: 'Hi' }, { op: 'step', picture: 1, x: 1, y: 1 }, { op: 'zoom', picture: 1, x: 0, y: 0, w: 990, h: 490 }, { op: 'arrow', picture: 1, x1: 5, y1: 5, x2: 6, y2: 6 }])
  assert.equal(plan.steps.length, 0)
  assert.equal(plan.notes.length, 5)
  const blind = resolveVideoPlan({ summary: '', steps: [{ op: 'zoom', picture: 1, x: 0, y: 0, w: 100, h: 100 }], cannot: [] }, project(), { duration: 20, aspect: 1, brand: { colors: [], fonts: [] } })
  assert.match(blind.notes[0], /without looking/)
})

test('steps: numbered in order of time, shown at the end of the stretch when no time is given, and moved along with a cut and a title', () => {
  const { plan, run } = planFor([
    { op: 'step', picture: 3, x: 950, y: 250, text: 'Press Save' }, { op: 'step', picture: 1, x: 100, y: 250, at: 1, seconds: 2, text: 'Open Settings' },
    { op: 'cut', from: 5, to: 7 }, { op: 'title', text: 'Demo', seconds: 3 }
  ])
  assert.equal(plan.steps.length, 4)
  const p = run()
  const badges = p.overlays.filter((o): o is Extract<Overlay, { kind: 'step' }> => o.kind === 'step')
  assert.deepEqual(badges.map((b) => [b.n, b.start, b.end]), [[1, 4, 6], [2, 11, 15]])
  for (const t of p.overlays) if (t.kind === 'text') assert.ok(t.x >= 0 && t.x + t.w <= 1, 'the words stay on the picture')
  near(totalDuration(p), 21)
})

test('a mark during a zoom sits on the same thing in the zoomed picture, only while the zoom stands still', () => {
  const { run } = planFor([{ op: 'zoom', picture: 3, at: 8, seconds: 6, x: 500, y: 200, w: 400, h: 200 }, { op: 'step', picture: 3, at: 9, seconds: 4, x: 600, y: 250, text: 'Here' }])
  const o = run().overlays
  const z = o.find((x): x is ZoomOverlay => x.kind === 'zoom')!
  const s = o.find((x): x is Extract<Overlay, { kind: 'step' }> => x.kind === 'step')!
  // zoomed 2.5×, round 0.7 / 0.6
  near(s.x, (0.6 - 0.7) * 2.5 + 0.5)
  near(s.y, (0.5 - 0.6) * 2.5 + 0.5)
  assert.ok(s.start >= z.start + z.ease && s.end <= z.end - z.ease)
})

test('a zoom widens for what is pointed at, and two zooms never run at the same time', () => {
  const far = planFor([{ op: 'zoom', picture: 3, at: 8, seconds: 6, x: 500, y: 200, w: 300, h: 150 }, { op: 'arrow', picture: 3, at: 9, seconds: 4, x1: 300, y1: 100, x2: 520, y2: 220 }]).run().overlays
  const z = far.find((x): x is ZoomOverlay => x.kind === 'zoom')!
  const a = far.find((x): x is Extract<Overlay, { kind: 'arrow' }> => x.kind === 'arrow')!
  assert.ok(z.x <= 0.3 && [a.x1, a.y1, a.x2, a.y2].every((v) => v >= 0 && v <= 1))
  const two = planFor([{ op: 'zoom', picture: 3, at: 8, seconds: 5, x: 0, y: 0, w: 300, h: 150 }, { op: 'zoom', picture: 3, at: 10, seconds: 8, x: 500, y: 200, w: 300, h: 150 }]).run().overlays.filter((x) => x.kind === 'zoom')
  assert.equal(two.length, 2)
  assert.ok(two[1].start >= two[0].end)
})

test('a zoom that was asked for takes the place of an automatic one, but not of one changed by hand', () => {
  const auto = (id: string, start: number, end: number, kind: 'made' | 'changed'): ZoomOverlay => ({ id, kind: 'zoom', start, end, x: 0, y: 0, w: 0.5, h: 0.5, ease: 0.7, fade: false, auto: kind })
  const ask = [{ op: 'zoom', picture: 3, at: 9, seconds: 4, x: 500, y: 200, w: 300, h: 150 }]
  const left = (list: ZoomOverlay[]): string[] => planFor(ask, { ...project(), overlays: list }).run().overlays.map((o) => o.id)
  const a = left([auto('far', 1, 4, 'made'), auto('near', 8, 11, 'made')])
  assert.ok(a.includes('far') && !a.includes('near') && a.length === 2, a.join())
  assert.ok(left([auto('mine', 8, 11, 'changed')]).includes('mine'))
})

test('asking to see the video, and knowing when it is needed', () => {
  assert.equal(readRawPlan('{"look":true}')?.look, true)
  assert.equal(readRawPlan('{"look":true,"steps":[{"op":"captions"}]}')?.look, undefined)
  for (const r of ['Make it a tutorial', 'hide my email', 'zoom in on the menu', 'point at the button']) assert.ok(needsEyes(r), r)
  for (const r of ['cut the first 3 seconds', 'add a title']) assert.ok(!needsEyes(r), r)
  assert.ok(!videoSystem('words').includes('"op":"hide"') && !videoSystem('ask').includes('"op":"hide"') && videoSystem('seen').includes('"op":"hide"'))
  assert.ok(videoSystem('ask').includes('{"look":true}') && !videoSystem('words').includes('{"look":true}'))
})

test('a real video: the moment a small address appears is found, and what was hidden already is black in the picture', { skip: !ffmpeg }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sr-look-'))
  try {
    const file = join(dir, 'v.mp4')
    execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=white:s=1280x720:r=15:d=6', '-vf', "drawbox=x=800:y=360:w=160:h=14:color=black:t=fill:enable='gte(t,3)'", '-pix_fmt', 'yuv420p', file])
    const signal = new AbortController().signal
    const found = (await findChanges(ffmpeg, file, null, 6, signal))!
    const seen = found.filter((s) => s.score).map((s) => s.t)
    assert.ok(seen.length === 1 && seen[0] >= 3 && seen[0] < 3.6, String(seen))
    const edge = (await findEdge(ffmpeg, file, null, seen[0] - 0.534, seen[0], signal))!
    assert.ok(edge.first < 3 && edge.first > 2.85 && edge.last >= 2.99 && edge.last < 3.1, JSON.stringify(edge))
    const p = { ...project(6), overlays: [{ id: 'b', kind: 'blur', start: 0, end: 2, fade: false, x: 0, y: 0, w: 0.5, h: 0.5, mode: 'blur', strength: 5 }] as Overlay[] }
    const { looks } = chooseLooks(p, { recording: found }, 40)
    assert.deepEqual(looks.map((l) => hiddenAt(p, l).length), [1, 0])
    const jpeg = (await takePicture(ffmpeg, { path: file, still: false, time: looks[0].source, crop: null, width: 1001, height: 563, hide: hiddenAt(p, looks[0]) }, signal))!
    const px = execFileSync(ffmpeg, ['-v', 'error', '-i', '-', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { input: jpeg })
    assert.equal(px.length, 1001 * 563)
    assert.ok(px[100 * 1001 + 100] < 20 && px[100 * 1001 + 900] > 235)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('hiding: whatever frame a private thing appears and goes on, not one frame of the saved video shows it', { timeout: 240000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hide-'))
  const signal = new AbortController().signal
  try {
    const shown: string[] = []
    for (const fps of [60, 30]) for (let k = 0; k < 7; k++) {
      // black, with something white in the middle from a frame just after the look at 1 s until one just after the look at 2 s
      // (with sound, and made in two steps, like a real recording: its picture then starts a little after its sound, which the saved video leaves out)
      const [raw, file] = [join(dir, 'raw.mp4'), join(dir, `${fps}-${k}.mp4`)]
      const [a, b] = [fps + k, 2 * fps + k]
      execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', `color=black:s=640x360:r=${fps}:d=3`, '-f', 'lavfi', '-i', 'sine=440:d=3:sample_rate=48000', '-vf', `drawbox=x=280:y=160:w=80:h=40:color=white:t=fill:enable='between(n,${a},${b - 1})'`,
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '10', '-g', String(fps * 2), '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+frag_keyframe+empty_moov+default_base_moof', raw, '-y'])
      execFileSync(ffmpeg, ['-v', 'error', '-i', raw, '-map', '0', '-c', 'copy', '-movflags', '+faststart', file])
      let p = newProject({ duration: 3, width: 640, height: 360, hasAudio: true })
      const { looks } = chooseLooks(p, { recording: (await findChanges(ffmpeg, file, null, 3, signal))! }, 40)
      for (const e of edgesOf(looks)) tighten(looks, e.index, (await findEdge(ffmpeg, file, null, e.from, e.to, signal)) ?? { first: e.from, last: e.to })
      const at = looks.find((l) => l.from < a / fps + 0.2 && l.to > b / fps - 0.2)!
      p = { ...p, overlays: [{ id: 'b', kind: 'blur', start: at.from, end: at.to, fade: false, x: 0.4, y: 0.4, w: 0.2, h: 0.2, mode: 'pixelate', strength: 8, strong: true }] as Overlay[] }
      const out = join(dir, 'out.mp4')
      const { args } = buildProjectArgs({
        project: p, media: { recording: { path: file, kind: 'video', hasAudio: true, duration: 3, width: 640, height: 360 } }, pictures: {}, recording: { width: 640, height: 360 },
        fps, output: out, format: 'mp4', quality: 'maximum', encoder: 'libx264'
      })
      execFileSync(ffmpeg, args, { stdio: 'pipe' })
      // hidden, the white is spread over the whole box: it is only fully white where it can be seen
      const px = execFileSync(ffmpeg, ['-v', 'error', '-i', out, '-vf', 'crop=8:8:316:176,scale=1:1:flags=area,format=gray', '-f', 'rawvideo', '-'], { maxBuffer: 1 << 24 })
      const seen = [...px].flatMap((v, i) => (v > 200 ? [i] : []))
      if (seen.length) shown.push(`${fps} fps, frame ${k}: ${seen.join(',')}`)
    }
    assert.deepEqual(shown, [])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
