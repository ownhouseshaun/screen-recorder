import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyVideoPlan, lengthAfter, resolveVideoPlan, type ApplyContext, type Plan } from '../src/shared/ai.ts'
import { Clock, colorOf, findWords, placeAt } from '../src/shared/ai-more.ts'
import { nameThings, type AddedFile } from '../src/shared/ai-names.ts'
import {
  addCameraClip, addClip, addSound, clipEnd, envAt, isFullBox, newClipBase, newProject, soundEnd, speedSpan, splitAt, totalDuration, type Clip, type Overlay, type Project, type TextOverlay
} from '../src/shared/project.ts'
import { putTranscript, transcriptLines, withCaptions } from '../src/shared/transcript.ts'

const song: AddedFile = { id: 'm1', name: 'song.mp3', kind: 'audio', duration: 20, width: 0, height: 0, hasAudio: true }
const logo: AddedFile = { id: 'm2', name: 'logo.png', kind: 'image', duration: 0, width: 400, height: 200, hasAudio: false }
const film: AddedFile = { id: 'm3', name: 'intro.mp4', kind: 'video', duration: 6, width: 1920, height: 1080, hasAudio: true }
const files = [song, logo, film]

const base = (): Project => newProject({ duration: 60, width: 1920, height: 1080, hasAudio: true, tracks: { pc: true, mic: true } })
const withCam = (): Project => addCameraClip(base(), { media: 'camera', name: 'Face camera', duration: 60, width: 1280, height: 720, hasAudio: true }, 0, 16 / 9)!.project
const ctx = (p: Project, more: Partial<ApplyContext> = {}): ApplyContext => ({
  duration: totalDuration(p), aspect: 16 / 9, size: { width: 1920, height: 1080 }, brand: { colors: ['#ff0000'], fonts: [{ name: 'Brandy' }] }, files, fonts: ['sans', 'Georgia', 'Brandy'], ...more
})
const plan = (p: Project, steps: Array<Record<string, unknown>>, more: Partial<ApplyContext> = {}): Plan => resolveVideoPlan({ summary: '', steps, cannot: [] }, p, ctx(p, more))
const all = (pl: Plan): Set<string> => new Set(pl.steps.map((s) => s.id))
/** Everything in one go: the plan for these steps, carried out. */
function doIt(p: Project, steps: Array<Record<string, unknown>>, more: Partial<ApplyContext> = {}): Project {
  const pl = plan(p, steps, more)
  assert.deepEqual(pl.notes, [], 'nothing was left out')
  assert.ok(pl.steps.every((s) => !s.needs), pl.steps.map((s) => s.needs).join())
  const before = JSON.stringify(p)
  const out = applyVideoPlan(p, pl, all(pl), ctx(p, more))
  assert.equal(JSON.stringify(p), before, 'the project it was given is not changed')
  assert.ok(Math.abs(lengthAfter(p, pl, all(pl), ctx(p, more)) * out.speed - totalDuration(out)) < 1e-6)
  return out
}
const near = (a: number, b: number, tol = 0.02, what = ''): void => assert.ok(Math.abs(a - b) <= tol, `${what} ${a} should be ${b}`)
const mark = (o: Partial<Overlay>): Overlay => ({ id: 'o1', start: 10, end: 14, fade: true, kind: 'arrow', x1: 0.2, y1: 0.2, x2: 0.5, y2: 0.5, color: '#ef4444', width: 9, ...o }) as Overlay
const comment = (o: Partial<TextOverlay> = {}): Overlay => ({ id: 'o2', start: 20, end: 24, fade: true, kind: 'text', x: 0.1, y: 0.8, w: 0.8, text: 'Look here', size: 40, color: '#ffffff', bg: '#000000', font: 'sans', align: 'center', tx: 0.5, ty: 0.5, ...o }) as Overlay
const recording = (p: Project): Clip[] => p.clips.filter((c) => c.kind === 'recording').sort((a, b) => a.start - b.start)
const words = (p: Project): Project => putTranscript(p, {
  media: 'recording-mic', language: 'en', made: 1, by: 'small+sounds2',
  segments: [{ id: 'a', start: 2, end: 5, text: 'So you know this is Screen Snab.', words: ['So', 'you', 'know', 'this', 'is', 'Screen', 'Snab.'].map((w, i) => ({ w, a: 2 + i * 0.4, b: 2.3 + i * 0.4 })) },
    { id: 'b', start: 30, end: 32, text: 'You know, click here.', words: ['You', 'know,', 'click', 'here.'].map((w, i) => ({ w, a: 30 + i * 0.5, b: 30.4 + i * 0.5 })) }]
})

test('names: pieces, sounds, marks and files get the same short names every time, captions and shortcuts none', () => {
  let p = withCam()
  p = { ...p, overlays: [comment(), mark({}), comment({ id: 'c', caption: true }), comment({ id: 'k', keys: true })] }
  const n = nameThings(p, files)
  assert.deepEqual([...n.pieces.keys()], ['P1', 'P2'])
  assert.equal(n.pieces.get('P1')!.kind, 'recording')
  assert.deepEqual([...n.marks].map(([k, o]) => [k, o.id]), [['M1', 'o1'], ['M2', 'o2']])
  assert.equal(n.files.get('F2')!.name, 'logo.png')
})

test('colours and places are read the way people write them', () => {
  assert.equal(colorOf('#ABC'), '#aabbcc')
  assert.equal(colorOf('Blue'), '#3b82f6')
  assert.equal(colorOf('javascript:alert(1)'), null)
  assert.equal(colorOf('url(x)'), null)
  const at = placeAt('bottom-right', 0.3, 0.2)
  assert.ok(at.x > 0.6 && at.y > 0.7)
})

test('the clock: a moment is found again after cuts, faster parts and things put in', () => {
  const c = new Clock()
  c.cut(10, 20)
  assert.equal(c.at(5), 5)
  assert.equal(c.at(15), 10)
  assert.equal(c.at(30), 20)
  c.open(20, 3) // at what was 30
  assert.equal(c.at(30), 23)
  assert.equal(c.at(30, true), 20, 'the end of something stays before what is put in there')
  c.speed(0, 10, 2)
  assert.equal(c.at(5), 2.5)
  assert.equal(c.at(30), 18)
})

test('a picture that was made goes in at the start and pushes the rest; one in a window lies over the video', () => {
  const p = base()
  const made: AddedFile = { id: 'm9', name: 'New picture.png', kind: 'image', duration: 0, width: 1536, height: 1024, hasAudio: false }
  const pl = plan(p, [{ op: 'picture', prompt: 'A rocket taking off', at: 'start', seconds: 3 }, { op: 'picture', prompt: 'A star', at: 10, seconds: 5, size: 'small', width: 25, spot: 'top-right' }])
  assert.deepEqual(pl.steps.map((s) => s.help), ['picture', 'picture'])
  assert.ok(pl.steps.every((s) => s.needs), 'not one can be ticked before it is made')
  assert.equal(totalDuration(applyVideoPlan(p, pl, all(pl), ctx(p))), 60, 'and nothing happens without a picture')
  for (const s of pl.steps) {
    s.file = made
    delete s.needs
  }
  const out = applyVideoPlan(p, pl, all(pl), ctx(p))
  near(totalDuration(out), 63)
  const [first, small] = out.clips.filter((c) => c.kind === 'image').sort((a, b) => a.start - b.start)
  assert.equal(first.start, 0)
  assert.ok(isFullBox(first.box))
  near(small.start, 13, 0.001, 'it was asked for at 10, and three seconds went in before that')
  near(clipEnd(small), 18)
  assert.ok(small.box.x > 0.6 && small.box.w === 0.25 && small.track !== recording(out)[0].track)
})

test('without a service that can make pictures the step says why, and has no button', () => {
  const pl = plan(base(), [{ op: 'picture', prompt: 'A cat' }], { noPictures: 'Anthropic makes no pictures.' })
  assert.equal(pl.steps[0].needs, 'Anthropic makes no pictures.')
  assert.equal(pl.steps[0].help, undefined)
})

test('files: a logo in a corner, a film put in the middle, and one that still has to be picked', () => {
  const p = base()
  const out = doIt(p, [{ op: 'add', file: 'F2', at: 5, seconds: 10, size: 'small', width: 0.15, spot: 'bottom left' }, { op: 'add', file: 'F3', at: 30 }])
  near(totalDuration(out), 66)
  const l = out.clips.find((c) => c.media === 'm2')!
  assert.deepEqual([l.start, clipEnd(l)], [5, 15])
  assert.ok(l.box.x < 0.05 && l.box.y > 0.7)
  const f = out.clips.find((c) => c.media === 'm3')!
  near(f.start, 30)
  assert.equal(recording(out).length, 2)
  near(recording(out)[1].start, 36)
  const pl = plan(p, [{ op: 'add', name: 'your logo', size: 'small' }, { op: 'music' }])
  assert.deepEqual(pl.steps.map((s) => s.help), ['file', 'music'])
})

test('music: under the whole finished video, repeated when it is short, quieter while someone speaks', () => {
  const out = doIt(base(), [{ op: 'music', file: 'F1', volume: 30 }, { op: 'cut', from: 0, to: 10 }])
  const s = out.sounds[0]
  assert.deepEqual([s.start, s.length, s.volume, s.loop, s.duck], [0, 50, 0.3, true, true])
  const part = doIt(base(), [{ op: 'music', file: 'F1', from: 20, to: 30, quieter: false }, { op: 'cut', from: 0, to: 10 }]).sounds[0]
  assert.deepEqual([part.start, soundEnd(part), part.duck, part.loop], [10, 20, false, false])
})

test('changing what is there: words, colour, place and time, one or a whole kind; captions as well', () => {
  const p = { ...base(), overlays: [mark({}), mark({ id: 'o3', start: 30, end: 33 }), comment()] }
  const out = doIt(p, [{ op: 'change', of: 'arrows', color: 'blue' }, { op: 'change', of: 'M2', text: 'See this', background: 'none', spot: 'top', from: 5, to: 9, size: 60, font: 'georgia' }])
  assert.deepEqual(out.overlays.filter((o) => o.kind === 'arrow').map((o) => o.kind === 'arrow' && o.color), ['#3b82f6', '#3b82f6'])
  const t = out.overlays.find((o) => o.id === 'o2') as TextOverlay
  assert.deepEqual([t.text, t.bg, t.start, t.end, t.size, t.font], ['See this', '', 5, 9, 60, 'Georgia'])
  assert.ok(t.y < 0.15)
  const c = withCaptions(words(base()))
  const styled = doIt(c, [{ op: 'change', of: 'captions', color: 'yellow', where: 'top', size: 50 }]).overlays.filter((o) => o.caption) as TextOverlay[]
  assert.ok(styled.length > 0 && styled.every((o) => o.color === '#fde047' && o.y < 0.1 && o.size === 50))
  assert.match(plan(p, [{ op: 'change', of: 'M9', color: 'red' }]).notes[0], /no “M9”/)
})

test('a title is changed, shown longer, and moved to the end: the hole it leaves closes', () => {
  const card: Clip = { id: 'card', kind: 'image', media: 'card', name: 'Title card', in: 0, out: 3, hasAudio: false, volume: 1, track: '', start: 0, ...newClipBase(), width: 1920, height: 1080, card: { title: 'Hello', subtitle: '', bg: ['#000000', '#000000'], color: '#ffffff', font: 'sans', align: 'center' } }
  let p = base()
  p = { ...p, clips: [{ ...card, track: p.clips[0].track }, { ...p.clips[0], start: 3 }], overlays: [mark({ start: 13, end: 17 })] }
  const changed = doIt(p, [{ op: 'change', of: 'P1', text: 'Goodbye', color: '#ff0', background: ['#123456', '#654321'] }]).clips.find((c) => c.card)!
  assert.deepEqual([changed.card!.title, changed.card!.color, changed.card!.bg], ['Goodbye', '#ffff00', ['#123456', '#654321']])
  const longer = doIt(p, [{ op: 'change', of: 'titles', seconds: 5 }])
  near(totalDuration(longer), 65)
  near(longer.overlays[0].start, 15, 0.01, 'what points at the video stays on it')
  const shorter = doIt(p, [{ op: 'change', of: 'titles', seconds: 1 }])
  near(totalDuration(shorter), 61)
  const moved = doIt(p, [{ op: 'move', of: 'P1', to: 'end' }])
  near(totalDuration(moved), 63)
  near(moved.clips.find((c) => c.card)!.start, 60)
  near(recording(moved)[0].start, 0)
  near(moved.overlays[0].start, 10)
})

test('removing: a mark, music, a piece (its hole closes), the camera (nothing closes), but never everything', () => {
  let p = withCam()
  p = addSound({ ...p, overlays: [mark({}), comment()] }, { id: 's1', origin: 'music', media: 'm1', name: 'song.mp3', duration: 20, offset: 0, start: 0, length: 20, speed: 1, volume: 0.4, fadeIn: 1, fadeOut: 2, loop: false, duck: true }).project
  const out = doIt(p, [{ op: 'remove', of: ['M1', 'music'] }, { op: 'remove', of: 'camera' }])
  assert.deepEqual([out.overlays.length, out.sounds.length, out.clips.length], [1, 0, 1])
  near(totalDuration(out), 60)
  assert.match(plan(p, [{ op: 'remove', of: 'video' }]).notes[0], /whole video/)
  const two = addClip(base(), { ...base().clips[0], id: 'x', kind: 'video', media: 'm3', name: 'intro.mp4', in: 0, out: 6 }, 60).project
  const pl = plan(two, [{ op: 'remove', of: 'P1' }])
  near(pl.steps[0].saves!, 60)
  const left = applyVideoPlan(two, pl, all(pl), ctx(two))
  assert.deepEqual([left.clips.length, left.clips[0].start], [1, 0])
})

test('moving and copying a comment, and a sound', () => {
  let p: Project = { ...base(), overlays: [comment()] }
  p = addSound(p, { id: 's1', origin: 'music', media: 'm1', name: 'ding', duration: 2, offset: 0, start: 0, length: 2, speed: 1, volume: 1, fadeIn: 0, fadeOut: 0, loop: false, duck: false }).project
  const out = doIt(p, [{ op: 'move', of: 'M1', to: 5 }, { op: 'copy', of: 'M1', to: 40 }, { op: 'move', of: 'S1', to: 30 }, { op: 'copy', of: 'S1', to: 50 }])
  assert.deepEqual(out.overlays.map((o) => [o.start, o.end]), [[5, 9], [40, 44]])
  assert.deepEqual(out.sounds.map((s) => s.start).sort((a, b) => a - b), [30, 50])
})

test('freezing, a faster part and a cut together: every one is where it was asked for, in any order', () => {
  const p = { ...base(), overlays: [mark({ start: 50, end: 52 })] }
  const steps = [{ op: 'freeze', at: 30, seconds: 4 }, { op: 'cut', from: 10, to: 20 }, { op: 'speed', from: 40, to: 48, speed: 4 }]
  for (const order of [steps, [...steps].reverse()]) {
    const out = doIt(p, order)
    near(totalDuration(out), 60 - 10 + 4 - 6)
    const still = out.clips.find((c) => c.frozen)!
    near(still.start, 20)
    near(clipEnd(still), 24)
    // what is shown right before the still is second 30 of the recording
    const before = recording(out).find((c) => Math.abs(clipEnd(c) - still.start) < 0.01)!
    near(before.out, 30)
    const fast = recording(out).find((c) => c.speed === 4)!
    near(fast.in, 40)
    near(fast.out, 48)
    near(out.overlays[0].start, 50 - 10 + 4 - 6)
  }
  const pl = plan(p, [{ op: 'freeze', at: 0 }])
  assert.equal(pl.steps.length, 1, 'right at the start: a moment later shows the same')
  const failed = applyVideoPlan(p, pl, all(pl), ctx(p, { ready: { stills: {}, clean: [] } }))
  assert.equal(totalDuration(failed), 60, 'no still could be taken: nothing is changed')
})

test('speeding up a part: sounds of the video go with it, music plays on, and the limit of a piece holds', () => {
  let p = withCam()
  p = addSound(p, { id: 's1', origin: 'music', media: 'm1', name: 'song.mp3', duration: 90, offset: 0, start: 0, length: 60, speed: 1, volume: 0.4, fadeIn: 1, fadeOut: 2, loop: false, duck: true }).project
  const out = speedSpan(p, 10, 30, 2)
  near(totalDuration(out.project), 50)
  assert.ok(out.project.clips.filter((c) => c.start >= 9.9 && clipEnd(c) <= 20.1).every((c) => c.speed === 2))
  assert.equal(out.project.clips.filter((c) => c.speed === 2).length, 2, 'the camera goes as fast as the screen')
  assert.deepEqual(out.project.sounds.map((s) => [s.speed, s.length]), [[1, 50]])
  const twice = speedSpan({ ...p, clips: p.clips.map((c) => ({ ...c, speed: 2 })) }, 0, 10, 4)
  assert.equal(twice.by, 2)
  const slow = speedSpan(p, 0, 10, 0.5)
  near(totalDuration(slow.project), 70)
})

test('fading the video, a piece and the music', () => {
  let p = withCam()
  p = addSound(p, { id: 's1', origin: 'music', media: 'm1', name: 'song.mp3', duration: 20, offset: 0, start: 0, length: 20, speed: 1, volume: 0.4, fadeIn: 0, fadeOut: 0, loop: false, duck: true }).project
  const out = doIt(p, [{ op: 'fade', of: 'video', in: 1, out: 2, color: 'white' }, { op: 'fade', of: 'S1', out: 5 }])
  const rec = recording(out)[0]
  assert.deepEqual([rec.fadeIn, rec.fadeOut], [{ dur: 1, color: '#ffffff' }, { dur: 2, color: '#ffffff' }])
  assert.equal(out.clips.find((c) => c.media === 'camera')!.fadeOut.color, 'dissolve')
  assert.deepEqual([out.sounds[0].fadeIn, out.sounds[0].fadeOut], [0, 5])
})

test('volume: of a piece, and softer for a while; never louder for a while', () => {
  const p = base()
  assert.equal(doIt(p, [{ op: 'volume', of: 'P1', level: 150 }]).clips[0].volume, 1.5)
  const env = doIt(p, [{ op: 'volume', of: 'P1', level: 0, from: 10, to: 20 }]).clips[0].volEnv
  assert.deepEqual([envAt(env, 5), envAt(env, 15), envAt(env, 25)], [1, 0, 1])
  assert.match(plan(p, [{ op: 'volume', of: 'P1', level: 2, from: 10, to: 20 }]).notes[0], /only be made softer/)
})

test('taking the noise out uses what was prepared; which sound of the recording; separating it', () => {
  const p = base()
  const ready = { stills: {}, clean: [{ media: 'recording-mic', how: { level: 'normal' as const, others: true }, silent: [] }] }
  assert.deepEqual(doIt(p, [{ op: 'noise' }], { ready }).clean, { 'recording-mic': { level: 'normal', others: true } })
  assert.equal(doIt(p, [{ op: 'source', use: 'microphone' }]).clips[0].audioSource, 'mic')
  const out = doIt(p, [{ op: 'separate', of: 'P1' }])
  assert.deepEqual([out.clips[0].hasAudio, out.sounds.length], [false, 1])
})

test('background and crop: a shape, a part, and marks that stay on their thing', () => {
  const p = { ...base(), overlays: [mark({ kind: 'box', x: 0.4, y: 0.4, w: 0.1, h: 0.1, radius: 14, width: 6, fill: null } as Partial<Overlay>), mark({ id: 'gone', x2: 0.02, y2: 0.5 })] }
  assert.deepEqual(doIt(p, [{ op: 'background', preset: 'ocean', corners: 30, shadow: false }]).backdrop, { colors: ['#2193b0', '#6dd5ed'], pad: 0.06, radius: 30, shadow: false })
  assert.equal(doIt({ ...p, backdrop: { colors: ['#000000', '#000000'], pad: 0.05, radius: 0, shadow: false } }, [{ op: 'background', none: true }]).backdrop, undefined)
  const square = doIt(p, [{ op: 'crop', shape: '1:1' }])
  near(square.crop!.width, 9 / 16, 0.001)
  near(square.crop!.x, (1 - 9 / 16) / 2, 0.001)
  const box = square.overlays[0]
  assert.ok(box.kind === 'box')
  // its middle was at 0.45 of the whole picture: there it still is
  near(square.crop!.x + (box.x + box.w / 2) * square.crop!.width, 0.45, 0.001)
  assert.equal(square.overlays.length, 1, 'what points at something that was cropped away goes too')
  assert.deepEqual(doIt(p, [{ op: 'crop', top: 10, bottom: 10 }]).crop, { x: 0, y: 0.1, width: 1, height: 0.8 })
})

test('the face camera: size, shape and place, for all of the video or a part, and out of sight for a while', () => {
  const p = withCam()
  const cam = (q: Project): Clip[] => q.clips.filter((c) => c.media === 'camera').sort((a, b) => a.start - b.start)
  const [c] = cam(doIt(p, [{ op: 'camera', corner: 'top-left', size: 30, shape: 'square', border: false }]))
  assert.deepEqual([c.box.w, c.shape, c.border], [0.3, 'square', false])
  assert.ok(c.box.x < 0.05 && c.box.y < 0.1)
  const parts = cam(doIt(p, [{ op: 'camera', size: 'full', from: 0, to: 5 }]))
  assert.deepEqual(parts.map((x) => [x.start, isFullBox(x.box)]), [[0, true], [5, false]])
  assert.equal(parts[1].shape, 'circle')
  const [away] = cam(doIt(p, [{ op: 'camera', hidden: true, from: 20, to: 30 }]))
  assert.deepEqual([envAt(away.showEnv, 10), envAt(away.showEnv, 25), envAt(away.showEnv, 40)], [1, 0, 1])
  assert.match(plan(base(), [{ op: 'camera', size: 20 }]).steps[0].needs!, /no face camera/)
})

test('words: cut everywhere they are said, written another way, and captions follow', () => {
  const p = withCaptions(words(base()))
  assert.equal(findWords(transcriptLines(p), 'you know').length, 2)
  const out = doIt(p, [{ op: 'cut_words', text: 'you know' }, { op: 'fix_words', wrong: 'screen snab', right: 'Screen Snap' }])
  assert.ok(totalDuration(out) < 59)
  const text = transcriptLines(out).map((l) => l.text).join(' ')
  assert.doesNotMatch(text, /you know/i)
  assert.match(text, /Screen Snap/)
  assert.match(out.overlays.filter((o) => o.caption).map((o) => ('text' in o ? o.text : '')).join(' '), /Screen Snap/)
  assert.equal(plan(base(), [{ op: 'cut_words', text: 'hello' }]).steps[0].help, 'transcript')
  assert.match(plan(p, [{ op: 'cut_words', text: 'bananas' }]).notes[0], /was not heard/)
})

test('rings, zooms and shortcuts need what was noticed while recording', () => {
  const pl = plan(base(), [{ op: 'rings' }, { op: 'auto_zoom' }, { op: 'shortcuts' }])
  assert.ok(pl.steps.every((s) => s.needs))
  const p: Project = { ...base(), clicks: { at: [{ t: 10, x: 0.2, y: 0.2 }, { t: 30, x: 0.8, y: 0.7 }], ring: false, color: '#fbbf24' }, keys: { at: [{ t: 12, text: 'Ctrl + C' }] } }
  const out = doIt(p, [{ op: 'rings', color: 'green' }, { op: 'auto_zoom', level: 'close' }, { op: 'shortcuts', where: 'top' }])
  assert.deepEqual([out.clicks!.ring, out.clicks!.color], [true, '#22c55e'])
  assert.equal(out.overlays.filter((o) => o.kind === 'zoom').length, 2)
  assert.equal(out.overlays.filter((o) => o.keys).length, 1)
})

test('titles in the middle, with their own colours; comments in their own style; colours for one piece', () => {
  const p = base()
  const out = doIt(p, [{ op: 'title', text: 'Part two', at: 30, background: 'navy', font: 'Georgia' }, { op: 'comment', text: 'Psst', at: 5, style: 'note', spot: 'top-right', color: '#123' }, { op: 'look', of: 'P1', preset: 'bw' }])
  const card = out.clips.find((c) => c.card)!
  near(card.start, 30)
  assert.deepEqual([card.card!.bg[0], card.card!.font], ['#1e3a8a', 'Georgia'])
  const o = out.overlays[0] as TextOverlay
  assert.deepEqual([o.kind, o.color], ['note', '#112233'])
  assert.ok(o.x > 0.6)
  assert.ok(recording(out).every((c) => c.look?.saturation === 0))
})

test('a locked row is left alone, rows can be muted, and two things put in at once keep their order', () => {
  const p = base()
  const locked = { ...p, tracks: p.tracks.map((t) => ({ ...t, locked: true })) }
  assert.match(plan(locked, [{ op: 'volume', of: 'P1', level: 0 }]).notes[0], /locked/)
  assert.equal(doIt(p, [{ op: 'row', of: 'T1', muted: true }]).tracks[0].muted, true)
  const out = doIt(p, [{ op: 'add', file: 'F3', at: 0 }, { op: 'add', file: 'F2', at: 0, seconds: 2 }])
  assert.deepEqual(out.clips.sort((a, b) => a.start - b.start).map((c) => c.media), ['m3', 'm2', 'recording'])
})

test('answers full of nonsense never throw and never change anything', () => {
  const p = { ...withCam(), overlays: [mark({}), comment()] }
  const ops = ['picture', 'add', 'music', 'change', 'remove', 'move', 'copy', 'trim', 'freeze', 'speed', 'fade', 'cut_words', 'fix_words', 'volume', 'noise', 'source', 'separate', 'row', 'background', 'crop', 'window', 'camera', 'rings', 'auto_zoom', 'shortcuts', 'open', 'title', 'comment', 'look']
  const odd: unknown[] = [undefined, null, '', 'P1', 'M1', ['P1', 'M2', 7], {}, [], -5, 1e9, NaN, 'end', '__proto__', 'constructor', true]
  for (const op of ops) {
    for (const v of odd) {
      const raw = { op, of: v, at: v, from: v, to: v, seconds: v, text: v, prompt: v, file: v, color: v, background: v, shape: v, size: v, level: v, speed: v, spot: v, colors: v, use: v, what: v, in: v, out: v, x: v, y: v, wrong: v, right: v, preset: v }
      const pl = plan(p, [raw])
      const out = applyVideoPlan(p, pl, all(pl), ctx(p))
      assert.ok(Number.isFinite(totalDuration(out)) && totalDuration(out) > 0, `${op} with ${JSON.stringify(v)}`)
      assert.ok(out.clips.every((c) => [c.start, c.in, c.out, c.speed, c.volume, c.box.x, c.box.y, c.box.w].every(Number.isFinite) && c.start >= -1e-6 && c.out > c.in), `${op} with ${JSON.stringify(v)}`)
      assert.ok(out.overlays.every((o) => Number.isFinite(o.start) && Number.isFinite(o.end)), `${op} with ${JSON.stringify(v)}`)
    }
  }
})

test('"to the end" means that it ends with the video, for what lies over it and for a sound', () => {
  const p = { ...addSound(base(), { id: 's1', origin: 'music', media: 'm1', name: 'song.mp3', duration: 20, offset: 0, start: 0, length: 20, speed: 1, volume: 1, fadeIn: 0, fadeOut: 0, loop: false, duck: false }).project, overlays: [mark({}), comment()] }
  const moved = doIt(p, [{ op: 'move', of: 'M1', to: 'end' }, { op: 'copy', of: 'M2', to: 'end' }, { op: 'move', of: 'S1', to: 'end' }])
  const [arrow, , copy] = moved.overlays
  near(arrow.start, 56)
  near(arrow.end, 60)
  near(copy.start, 56)
  near(copy.end, 60)
  near(moved.sounds[0].start, 40)
  // a time near the end is kept, and what would come after the video goes
  const late = doIt(p, [{ op: 'move', of: 'M1', to: 58 }]).overlays[0]
  near(late.start, 58)
  near(late.end, 60)
})

test('a faster stretch with very short pieces in it: none gets shorter than a piece can be, none lies on top of another, and there is no gap', () => {
  let p = base()
  // as after taking out a lot of "ums": pieces of 0.3 s between long ones
  const one = p.clips[0]
  const parts = [[0, 5], [6, 6.3], [7, 7.2], [8, 14], [15, 15.3], [20, 60]]
  let at = 0
  p = { ...p, clips: parts.map(([a, b], i) => { const c = { ...one, id: `c${i}`, in: a, out: b, start: at }; at += b - a; return c }) }
  for (const [from, to, by] of [[4, 12, 6], [5, 11.8, 8], [5.05, 5.4, 8], [0, at, 8], [5.1, 20, 5]]) {
    const r = speedSpan(p, from, to, by)
    const clips = [...r.project.clips].sort((a, b) => a.start - b.start)
    const what = `${from}–${to} at ${by}×`
    for (const c of clips) assert.ok((c.out - c.in) / c.speed >= 0.1 - 1e-6, `${what}: ${(c.out - c.in) / c.speed} s`)
    clips.slice(1).forEach((c, i) => near(c.start, clipEnd(clips[i]), 1e-6, what))
    near(totalDuration(r.project), at - (r.b - r.a) * (1 - 1 / r.by), 1e-6, what)
  }
})

test('a part of the video that is moved takes everything along: the face camera, its zoom, its comments, and what else the plan does to it', () => {
  let p = withCam()
  p = splitAt(p, 40)!.project
  p = { ...p, overlays: [mark({ id: 'z', kind: 'zoom', x: 0.2, y: 0.2, w: 0.5, h: 0.5, start: 45, end: 50 } as never), comment({ start: 10, end: 14 }), mark({ id: 'logo', start: 0, end: 60 })] }
  p = addSound(p, { id: 's1', origin: 'music', media: 'm1', name: 'song.mp3', duration: 90, offset: 0, start: 0, length: 60, speed: 1, volume: 0.4, fadeIn: 1, fadeOut: 2, loop: false, duck: true }).project
  const second = [...nameThings(p, files).pieces].find(([, c]) => c.kind === 'recording' && c.start > 39)![0]
  const first = [...nameThings(p, files).pieces].find(([, c]) => c.kind === 'recording' && c.start < 1)![0]
  const cam = (q: Project): Clip[] => q.clips.filter((c) => c.media === 'camera').sort((a, b) => a.start - b.start)
  const out = doIt(p, [{ op: 'move', of: second, to: 'start' }])
  near(totalDuration(out), 60)
  assert.deepEqual(recording(out).map((c) => [Math.round(c.start), Math.round(c.in)]), [[0, 40], [20, 0]])
  assert.deepEqual(cam(out).map((c) => [Math.round(c.start), Math.round(c.in)]), [[0, 40], [20, 0]], 'the face still says what is on the screen')
  near(out.overlays.find((o) => o.id === 'z')!.start, 5)
  near(out.overlays.find((o) => o.id === 'o2')!.start, 30)
  assert.deepEqual([out.overlays.find((o) => o.id === 'logo')!.start, out.overlays.find((o) => o.id === 'logo')!.end], [0, 60])
  assert.deepEqual([out.sounds[0].start, out.sounds[0].length], [0, 60], 'the music plays on')
  // (one that is there only some of the time is divided: every moment looks as it did)
  const some = doIt({ ...p, overlays: [mark({ start: 30, end: 50 })] }, [{ op: 'move', of: second, to: 'start' }]).overlays
  assert.deepEqual(some.map((o) => [o.start, o.end]).sort((x, y) => x[0] - y[0]), [[0, 10], [50, 60]])
  assert.notEqual(some[0].id, some[1].id)
  // the same the other way round
  const other = doIt(p, [{ op: 'move', of: first, to: 'end' }])
  assert.deepEqual(recording(other).map((c) => [Math.round(c.start), Math.round(c.in)]), [[0, 40], [20, 0]])
  // and with a cut and a new comment in the part that moves
  const more = doIt(p, [{ op: 'cut', from: 50, to: 55 }, { op: 'move', of: second, to: 'start' }, { op: 'comment', text: 'Here', at: 57, seconds: 2 }])
  near(totalDuration(more), 55)
  assert.deepEqual(recording(more).map((c) => [Math.round(c.start), Math.round(c.in)]), [[0, 40], [10, 55], [15, 0]])
  near(more.overlays.find((o) => 'text' in o && o.text === 'Here')!.start, 12)
})

test('a part that is removed goes with the face camera over it, like the Delete button does it', () => {
  const p = splitAt(withCam(), 40)!.project
  const second = [...nameThings(p, files).pieces].find(([, c]) => c.kind === 'recording' && c.start > 39)![0]
  const out = doIt(p, [{ op: 'remove', of: second }])
  near(totalDuration(out), 40)
  assert.ok(out.clips.every((c) => clipEnd(c) <= 40.001))
})
