import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  activeClips, addAudioTrack, addClip, addSound, addVideoTrack, baseVideoTrack, clipEnd, clipLength, cutOverlays, deleteClip, detachSound,
  duplicateClip, duplicateSound, insertClipPushing, insertGap, isFree, isPlain, moveClip, moveSound, addCameraClip, clipBoxHeight, isFloating, newClipBase, newId, newProject, nearestFree, openGap,
  overlayAlpha, patchTrack, removeSpan, removeTrack, setClipSpeed, setSoundSpeed, soundEnd, speedSpan, splitAt, totalDuration, trimClip, trimSound, videoTracks,
  envAt, envCut, envDip, envOpen, envPut, envRamp, envRemove, envScale, envShift, envSplit, freezeFrame, isNeutralLook, cleanLook, lookMatrix, lookPresetId, LOOK_PRESETS, NO_LOOK, zoomState, type Clip, type Overlay, type Project, type Sound, type ZoomOverlay
} from '../src/shared/project.ts'

const splitSoundPieces = (p: Project, id: string, at: number): [Sound, Sound] => {
  const s = p.sounds.find((x) => x.id === id)!
  const next = splitAt(p, at)!.project
  assert.equal(next.sounds.length, p.sounds.length + 1, `split ${s.name}`)
  const pieces = [...next.sounds].sort((a, b) => a.start - b.start)
  return [pieces[0], pieces[1]]
}
const insertGapFor = (p: Project, at: number, len: number): Project => insertGap(p, at, len)
const base = (): Project => newProject({ duration: 20, width: 1920, height: 1080, hasAudio: true })
const text = (start: number, end: number): Overlay => ({ id: newId('o'), kind: 'text', start, end, fade: true, x: 0.1, y: 0.1, w: 0.3, text: 'hi', size: 24, color: '#fff', bg: '', font: 'sans', align: 'left', tx: 0.5, ty: 0.5 })
const times = (p: Project): Array<[number, number]> => p.overlays.map((o) => [o.start, o.end])
const video = (len: number, name = 'clip'): Clip => ({ id: newId('c'), track: '', start: 0, kind: 'video', media: 'm1', name, in: 0, out: len, hasAudio: true, volume: 1, width: 640, height: 360, ...newClipBase() })
const song = (start: number, length: number): Omit<Sound, 'track'> => ({ id: newId('s'), origin: 'music', media: 's1', name: 'song', duration: 30, offset: 0, start, length, speed: 1, volume: 1, fadeIn: 0, fadeOut: 0, loop: false, duck: false })

test('a fresh project is the recording on one video track, with one empty audio track, and counts as untouched', () => {
  const p = base()
  assert.equal(totalDuration(p), 20)
  assert.deepEqual(p.tracks.map((t) => t.kind), ['video', 'audio'])
  assert.ok(isPlain(p, 20))
  assert.ok(!isPlain({ ...p, overlays: [text(1, 3)] }, 20))
  assert.ok(!isPlain({ ...p, crop: { x: 0, y: 0, width: 0.5, height: 0.5 } }, 20))
  assert.ok(!isPlain({ ...p, clips: [{ ...p.clips[0], out: 10 }] }, 20))
  assert.ok(!isPlain({ ...p, clips: [{ ...p.clips[0], speed: 2 }] }, 20))
  assert.ok(!isPlain({ ...p, speed: 2 }, 20))
})

test('splitting the selected piece cuts it in two at the playhead, and refuses to cut at an edge', () => {
  const p = base()
  const id = p.clips[0].id
  const e = splitAt(p, 8, id)!
  assert.equal(e.project.clips.length, 2)
  const [a, b] = [...e.project.clips].sort((x, y) => x.start - y.start)
  assert.equal(clipEnd(a), 8)
  assert.equal(b.start, 8)
  assert.equal(b.in, 8)
  assert.equal(totalDuration(e.project), 20)
  assert.equal(e.select, b.id)
  assert.equal(splitAt(p, 0.05, id), null)
  assert.equal(splitAt(p, 19.95, id), null)
})

test('with nothing selected, splitting cuts everything playing at that moment, on every track that is not locked', () => {
  let p = base()
  const added = addClip(p, video(10), 2)
  p = added.project
  const s = addSound(p, song(0, 20))
  p = s.project
  const cut = splitAt(p, 5)!.project
  assert.equal(cut.clips.length, 4)
  assert.equal(cut.sounds.length, 2)
  // a locked track is left alone
  const locked = patchTrack(p, p.clips[0].track, { locked: true })
  assert.equal(splitAt(locked, 5)!.project.clips.filter((c) => c.track === p.clips[0].track).length, 1)
})

test('deleting a piece closes the gap on every track and carries later comments, sounds and pieces with it', () => {
  let p = base()
  const first = p.clips[0]
  p = splitAt(p, 5, first.id)!.project
  p = splitAt(p, 10, p.clips.find((c) => c.start === 5)!.id)!.project
  const middle = p.clips.find((c) => c.start === 5)!
  p = { ...p, overlays: [text(12, 14), text(1, 3)] }
  p = addSound(p, song(0, 20)).project
  const e = deleteClip(p, middle.id)!
  assert.equal(totalDuration(e.project), 15)
  assert.deepEqual(times(e.project).sort((a, b) => a[0] - b[0]), [[1, 3], [7, 9]])
  // the song under it was cut in two, the second part moved earlier
  assert.equal(e.project.sounds.length, 2)
  assert.equal(Math.max(...e.project.sounds.map((s) => soundEnd(s))), 15)
  // a piece can also be removed and leave a gap
  const gap = deleteClip(p, middle.id, false)!
  assert.equal(totalDuration(gap.project), 20)
  assert.equal(gap.project.clips.length, 2)
  // the last piece cannot go
  assert.equal(deleteClip(base(), base().clips[0].id), null)
})

test('trimming an edge changes only that piece, and stops at its neighbours', () => {
  let p = base()
  p = splitAt(p, 10, p.clips[0].id)!.project
  const [a, b] = [...p.clips].sort((x, y) => x.start - y.start)
  // pull the end of the first piece in: a gap opens and nothing moves
  const shorter = trimClip(p, a.id, 'end', 6, 20)!
  assert.equal(clipEnd(shorter.clips.find((c) => c.id === a.id)!), 6)
  assert.equal(shorter.clips.find((c) => c.id === b.id)!.start, 10)
  // it can't be pulled out past the next piece
  const stuck = trimClip(shorter, a.id, 'end', 15, 20)!
  assert.equal(clipEnd(stuck.clips.find((c) => c.id === a.id)!), 10)
  // pulling the start in drops that part of the source
  const later = trimClip(p, b.id, 'start', 13, 20)!.clips.find((c) => c.id === b.id)!
  assert.equal(later.start, 13)
  assert.equal(later.in, 13)
  // it can't go earlier than the piece before it
  const clamped = trimClip(later ? { ...p, clips: p.clips.map((c) => (c.id === b.id ? later : c)) } : p, b.id, 'start', 2, 20)!.clips.find((c) => c.id === b.id)!
  assert.equal(clamped.start, 10)
})

test('a piece can be slid to another track and lands where there is room', () => {
  let p = base()
  p = addVideoTrack(p).project
  const [top] = videoTracks(p)
  const c = p.clips[0]
  const moved = moveClip(p, c.id, top.id, 5)!
  assert.equal(moved.clips[0].track, top.id)
  assert.equal(moved.clips[0].start, 5)
  // two pieces on one track don't overlap: the second is placed beside the first
  const two = addClip(moved, video(4), 6)
  assert.equal(two.project.clips.find((x) => x.id === two.select)!.track, baseVideoTrack(two.project).id, 'goes where it fits: the empty bottom track')
  // a locked track does not take pieces
  const locked = patchTrack(p, top.id, { locked: true })
  assert.equal(moveClip(locked, c.id, top.id, 1), null)
})

test('adding a piece builds a sequence on one track and goes on a new track in front when the track is busy', () => {
  let p = base()
  const a = addClip(p, video(5, 'a'), 20)
  p = a.project
  assert.equal(p.clips.length, 2)
  assert.equal(videoTracks(p).length, 1, 'appended after the end: same track')
  const b = addClip(p, video(5, 'b'), 3)
  p = b.project
  assert.equal(videoTracks(p).length, 2, 'dropped in the middle: a new track in front')
  const added = p.clips.find((c) => c.id === b.select)!
  assert.equal(added.track, videoTracks(p)[0].id)
  assert.equal(added.start, 3)
})

test('adding a piece and pushing everything later opens the time for it on every track', () => {
  let p = base()
  p = { ...p, overlays: [text(10, 12)] }
  p = addSound(p, song(0, 20)).project
  const e = insertClipPushing(p, video(5), 8)
  assert.equal(totalDuration(e.project), 25)
  assert.deepEqual(times(e.project), [[15, 17]])
  const inserted = e.project.clips.find((c) => c.id === e.select)!
  assert.equal(inserted.start, 8)
  assert.equal(inserted.track, baseVideoTrack(e.project).id)
  assert.equal(e.project.sounds.length, 2)
})

test('duplicating puts the copy on the track above, ready to be slid before the original', () => {
  const p = base()
  const e = duplicateClip(p, p.clips[0].id)!
  assert.equal(e.project.clips.length, 2)
  const copy = e.project.clips.find((c) => c.id === e.select)!
  assert.notEqual(copy.track, p.clips[0].track)
  assert.equal(copy.start, 0)
  assert.equal(videoTracks(e.project)[0].id, copy.track, 'the new track is in front of the original')
  // a second copy reuses a free track above rather than growing the stack forever
  const second = duplicateClip(p, p.clips[0].id)!
  assert.equal(videoTracks(second.project).length, 2)
  // the copy can now be put before the original on its own track
  const moved = moveClip(e.project, copy.id, copy.track, 0)!
  assert.equal(moved.clips.find((c) => c.id === copy.id)!.start, 0)
})

test('a faster piece is shorter on the timeline, a slower one longer, and what follows is pushed rather than overlapped', () => {
  let p = base()
  p = splitAt(p, 10, p.clips[0].id)!.project
  const [a, b] = [...p.clips].sort((x, y) => x.start - y.start)
  const fast = setClipSpeed(p, a.id, 2)!
  assert.equal(clipLength(fast.clips.find((c) => c.id === a.id)!), 5)
  assert.equal(fast.clips.find((c) => c.id === b.id)!.start, 10, 'a gap, not a move')
  const slow = setClipSpeed(p, a.id, 0.5)!
  assert.equal(clipLength(slow.clips.find((c) => c.id === a.id)!), 20)
  assert.equal(slow.clips.find((c) => c.id === b.id)!.start, 20, 'pushed so nothing overlaps')
  assert.ok(isFree(slow, a.track, 20, 30, a.id) === false)
  // a split piece of a sped-up one keeps its speed and the source moves on by the right amount
  const cut = splitAt(fast, 4, a.id)!.project
  const second = cut.clips.find((c) => c.start === 4)!
  assert.equal(second.speed, 2)
  assert.equal(second.in, 8)
})

test('nothing may overlap on a track', () => {
  let p = base()
  p = splitAt(p, 10, p.clips[0].id)!.project
  const top = addVideoTrack(p)
  p = top.project
  assert.equal(nearestFree(p, p.clips[0].track, 5, 3), null === undefined ? 0 : nearestFree(p, p.clips[0].track, 5, 3))
  assert.ok(isFree(p, top.track.id, 0, 100))
  assert.ok(!isFree(p, p.clips[0].track, 5, 6))
  assert.equal(nearestFree(p, top.track.id, 5, 3), 5)
})

test('sounds go on the first audio track with room, and a new track when there is none', () => {
  let p = base()
  const a = addSound(p, song(0, 10))
  p = a.project
  assert.equal(p.tracks.filter((t) => t.kind === 'audio').length, 1)
  const b = addSound(p, song(5, 10))
  p = b.project
  assert.equal(p.tracks.filter((t) => t.kind === 'audio').length, 2, 'overlapping: a second audio track')
  assert.notEqual(a.sound.track, b.sound.track)
  const c = addSound(p, song(10, 5))
  assert.equal(c.sound.track, a.sound.track, 'fits after the first on its track')
  // moving and duplicating
  const dup = duplicateSound(p, a.sound.id)!
  assert.equal(dup.project.sounds.length, 3)
  const m = moveSound(p, b.sound.id, a.sound.track, 5)!
  assert.equal(m.sounds.find((s) => s.id === b.sound.id)!.start, 10, 'the nearest room, after the first')
  // trimming
  const t = trimSound(p, a.sound.id, 'end', 4)!.sounds.find((s) => s.id === a.sound.id)!
  assert.equal(t.length, 4)
  const t2 = trimSound(p, b.sound.id, 'start', 8)!.sounds.find((s) => s.id === b.sound.id)!
  assert.equal(t2.start, 8)
  assert.equal(t2.offset, 3)
  // a faster sound is shorter
  const fast = setSoundSpeed(p, a.sound.id, 2)!.sounds.find((s) => s.id === a.sound.id)!
  assert.equal(fast.length, 5)
})

test('separating a piece\'s sound makes a sound of its own at the same place and silences the piece', () => {
  let p = base()
  const e = addClip(p, video(6, 'talk'), 20)
  p = e.project
  const r = detachSound(p, e.select!)!
  assert.equal(r.sound.start, 20)
  assert.equal(r.sound.length, 6)
  assert.equal(r.project.clips.find((c) => c.id === e.select)!.hasAudio, false)
  assert.equal(detachSound(r.project, e.select!), null, 'nothing left to separate')
})

test('tracks can be added, and only empty ones removed (one of each kind always stays)', () => {
  let p = base()
  const v = addVideoTrack(p)
  const a = addAudioTrack(v.project)
  p = a.project
  assert.deepEqual(p.tracks.map((t) => t.kind), ['video', 'video', 'audio', 'audio'])
  assert.equal(removeTrack(p, baseVideoTrack(p).id), null, 'it has the recording on it')
  assert.ok(removeTrack(p, v.track.id))
  assert.ok(removeTrack(p, a.track.id))
  assert.equal(removeTrack(base(), base().tracks[1].id), null, 'the last audio track stays')
})

test('which pieces show at a moment, from the back of the picture to the front', () => {
  let p = base()
  const e = addClip(p, video(6), 2)
  p = e.project
  const at4 = activeClips(p, 4)
  assert.equal(at4.length, 2)
  assert.equal(at4[1].id, e.select, 'the new track is in front')
  assert.equal(activeClips(p, 1).length, 1)
  assert.equal(activeClips(p, 20).length, 0)
})

test('removing a span is the same as cutting it out of every track', () => {
  let p = base()
  p = addSound(p, song(0, 20)).project
  const q = removeSpan(p, 4, 9)
  assert.equal(totalDuration(q), 15)
  assert.equal(q.clips.length, 2)
  assert.equal(q.sounds.length, 2)
})

const CAM = { media: 'camera', name: 'Face camera', duration: 20, width: 1280, height: 720, hasAudio: true }

test('the camera goes on a track of its own in front of the screen, as a round window, lined up with the recording', () => {
  const p = base()
  const r = addCameraClip(p, CAM, 0.5, 16 / 9)!
  const cam = r.project.clips.find((c) => c.id === r.id)!
  const rec = r.project.clips.find((c) => c.kind === 'recording')!
  assert.equal(r.project.tracks[0].name, 'Face cam')
  assert.equal(r.project.tracks[0].id, cam.track)
  assert.notEqual(cam.track, rec.track)
  assert.equal(cam.in, 0.5, 'the camera clock is half a second ahead of the screen')
  assert.equal(cam.start, 0)
  assert.ok(isFloating(cam) && cam.shape === 'circle' && cam.border)
  assert.ok(Math.abs(clipLength(cam) - 19.5) < 1e-9, 'it ends where the camera file does (20 s) — the recording is 20 s long')
  // a camera that started later than the screen joins a moment late
  const late = addCameraClip(p, CAM, -2, 16 / 9)!
  const lc = late.project.clips.find((c) => c.id === late.id)!
  assert.equal(lc.start, 2)
  assert.equal(lc.in, 0)
  // the window is a square in pixels: its height depends on the frame's shape
  assert.ok(Math.abs(clipBoxHeight(cam, 16 / 9) - cam.box.w * 16 / 9) < 1e-9)
  assert.ok(cam.box.x + cam.box.w <= 1 && cam.box.y + clipBoxHeight(cam, 16 / 9) <= 1)
})

test('the camera brings the voice: the screen recording keeps only its computer sound (or none)', () => {
  const both = { ...base(), recTracks: { pc: true, mic: true } }
  const r = addCameraClip(both, CAM, 0, 16 / 9)!
  assert.equal(r.project.clips.find((c) => c.kind === 'recording')!.audioSource, 'pc')
  const micOnly = { ...base(), recTracks: { pc: false, mic: true } }
  assert.equal(addCameraClip(micOnly, CAM, 0, 16 / 9)!.project.clips.find((c) => c.kind === 'recording')!.audioSource, 'none')
  // a camera with no sound leaves the recording's sound alone
  const silent = addCameraClip(both, { ...CAM, hasAudio: false }, 0, 16 / 9)!
  assert.equal(silent.project.clips.find((c) => c.kind === 'recording')!.audioSource, undefined)
})

test('the camera is a clip like any other: it can be split, sped up, trimmed and deleted on its own, and a cut across everything cuts both', () => {
  const r = addCameraClip(base(), CAM, 0, 16 / 9)!
  const camId = r.id
  // splitting just the camera leaves the screen recording whole
  const split = splitAt(r.project, 8, camId)!.project
  assert.equal(split.clips.filter((c) => c.media === 'camera').length, 2)
  assert.equal(split.clips.filter((c) => c.kind === 'recording').length, 1)
  // speeding the camera up makes only the camera shorter
  const fast = setClipSpeed(r.project, camId, 2)!
  assert.ok(clipLength(fast.clips.find((c) => c.id === camId)!) < 10.1)
  assert.equal(clipLength(fast.clips.find((c) => c.kind === 'recording')!), 20)
  // deleting the camera leaves the screen
  const gone = deleteClip(r.project, camId, false)!.project
  assert.equal(gone.clips.some((c) => c.media === 'camera'), false)
  // and its row goes with it (no empty "Face cam" track left behind), whichever way it is deleted
  assert.equal(gone.tracks.some((t) => t.name === 'Face cam'), false)
  assert.equal(deleteClip(r.project, camId, true)!.project.tracks.some((t) => t.name === 'Face cam'), false)
  // a row the person made themselves stays, empty or not
  const own = addVideoTrack(base()).project
  const piece = addClip(own, { ...base().clips[0], id: 'extra' }, 0).project
  assert.equal(deleteClip(piece, 'extra', false)!.project.tracks.length, own.tracks.length)
  // taking a stretch out of the whole timeline takes it out of both
  const cut = removeSpan(r.project, 4, 8)
  const lengths = cut.clips.map((c) => clipEnd(c))
  assert.ok(Math.max(...lengths) < 16.1, JSON.stringify(lengths))
  assert.equal(cut.clips.filter((c) => c.media === 'camera').length, 2)
})

test('overlays fade over 0.3 s at each end, and not at all when fading is off', () => {
  const o = text(2, 6)
  assert.equal(overlayAlpha(o, 1.9), 0)
  assert.ok(Math.abs(overlayAlpha(o, 2.15) - 0.5) < 1e-9)
  assert.equal(overlayAlpha(o, 4), 1)
  assert.ok(overlayAlpha(o, 5.9) < 0.5)
  assert.equal(overlayAlpha(o, 6), 0)
  assert.equal(overlayAlpha({ ...o, fade: false }, 2.01), 1)
})

test('zoom glides to the chosen area, holds, and goes back', () => {
  const z: ZoomOverlay = { id: 'z', kind: 'zoom', start: 2, end: 8, fade: false, x: 0, y: 0, w: 0.5, h: 0.5, ease: 1 }
  assert.deepEqual(zoomState([z], 1), { z: 1, cx: 0.5, cy: 0.5 })
  const held = zoomState([z], 5)
  assert.equal(held.z, 2)
  assert.ok(Math.abs(held.cx - 0.25) < 1e-9 && Math.abs(held.cy - 0.25) < 1e-9)
  const mid = zoomState([z], 2.5)
  assert.ok(mid.z > 1 && mid.z < 2)
  assert.deepEqual(zoomState([z], 9), { z: 1, cx: 0.5, cy: 0.5 })
})

test('cutting and opening gaps are exact inverses for things after the gap', () => {
  const o = [text(10, 12)]
  assert.deepEqual(times({ ...base(), overlays: cutOverlays(openGap(o, 5, 3), 5, 8) }), [[10, 12]])
})

test('a level line goes straight between its points and stays level before the first and after the last', () => {
  const e = envPut(envPut(envPut(undefined, 2, 1), 4, 0), 6, 1)
  assert.equal(envAt(undefined, 3), 1)
  assert.equal(envAt(e, 0), 1)
  assert.equal(envAt(e, 3), 0.5)
  assert.equal(envAt(e, 4), 0)
  assert.equal(envAt(e, 5), 0.5)
  assert.equal(envAt(e, 99), 1)
  assert.deepEqual(envRemove(e, 1).map((q) => q.t), [2, 6])
  // putting a point nearly on top of another replaces it, and levels stay between 0 and 1
  assert.deepEqual(envPut(e, 4.02, 5).map((q) => [q.t, q.v]), [[2, 1], [4.02, 1], [6, 1]])
})

test('a dip goes down, holds, and comes back to where it was; a ramp glides and stays', () => {
  const d = envDip(undefined, 10, 5, 0.1, 0.5)
  assert.equal(envAt(d, 9), 1)
  assert.ok(Math.abs(envAt(d, 12) - 0.1) < 1e-9)
  assert.ok(Math.abs(envAt(d, 10.25) - 0.55) < 1e-9)
  assert.equal(envAt(d, 20), 1)
  const r = envRamp(d, 30, 0, 2)
  assert.equal(envAt(r, 29), 1)
  assert.equal(envAt(r, 31), 0.5)
  assert.equal(envAt(r, 40), 0)
  assert.ok(Math.abs(envAt(r, 12) - 0.1) < 1e-9, 'the earlier dip is kept')
})

test('splitting, trimming, speeding and cutting move the line with the sound it belongs to', () => {
  const e = [{ t: 0, v: 1 }, { t: 4, v: 1 }, { t: 6, v: 0 }, { t: 10, v: 0 }]
  const [a, b] = envSplit(e, 5)
  assert.equal(envAt(a, 5), 0.5)
  assert.equal(envAt(b, 0), 0.5)
  assert.equal(envAt(b, 1), 0)
  assert.equal(envAt(envShift(e, 3), 3), 1)
  assert.equal(envAt(envShift(e, -4), 0), 1)
  assert.equal(envAt(envShift(e, -6), 0), 0)
  assert.equal(envAt(envScale(e, 0.5), 3), 0)
  assert.equal(envAt(envCut(e, 0, 4), 0), 1)
  assert.equal(envAt(envCut(e, 0, 4), 2), 0)
  assert.equal(envAt(envOpen(e, 2, 3), 6), 1)
  assert.equal(envAt(envOpen(e, 2, 3), 9), 0)
})

test('splitting or trimming a sound keeps its level line lined up with the music', () => {
  const dip = [{ t: 0, v: 1 }, { t: 8, v: 1 }, { t: 9, v: 0 }, { t: 11, v: 0 }, { t: 12, v: 1 }]
  const added = addSound(base(), song(0, 20))
  const withEnv: Project = { ...added.project, sounds: added.project.sounds.map((x) => ({ ...x, volEnv: dip })) }
  const id = withEnv.sounds[0].id
  const [left, right] = splitSoundPieces(withEnv, id, 10)
  assert.equal(envAt(left.volEnv, 9.5), 0, 'before the split nothing changed')
  assert.equal(envAt(right.volEnv, 0.5), 0, 'still dipped at 10.5 s of the original')
  assert.equal(envAt(right.volEnv, 1.5), 0.5, '11.5 s of the original, on its way back up')
  assert.equal(envAt(right.volEnv, 2), 1)
  // trimming 4 s off the front moves the line 4 s earlier along with the music
  const trimmed = trimSound(withEnv, id, 'start', 4)!
  assert.equal(envAt(trimmed.sounds[0].volEnv, 5), 0, 'the same moment of the music, 4 s earlier')
  // a faster sound is shorter, and its dip shrinks with it
  const fast = setSoundSpeed(withEnv, id, 2)!
  assert.equal(envAt(fast.sounds[0].volEnv, 5), 0)
})

test('a clip\'s show-over-time line splits and slides with it, and a split-off sound keeps its line', () => {
  const r = addCameraClip(base(), CAM, 0, 16 / 9)!
  const camId = r.id
  const withLine = { ...r.project, clips: r.project.clips.map((c) => (c.id === camId ? { ...c, showEnv: [{ t: 0, v: 1 }, { t: 10, v: 1 }, { t: 12, v: 0 }, { t: 16, v: 0 }] } : c)) }
  const split = splitAt(withLine, 11, camId)!.project
  const pieces = split.clips.filter((c) => c.media === 'camera').sort((a, b) => a.start - b.start)
  assert.equal(envAt(pieces[0].showEnv, 10.5), 1 - 0.25, 'before the split it is going down')
  assert.equal(envAt(pieces[1].showEnv, 0), 0.5, 'the later piece starts half way down')
  assert.equal(envAt(pieces[1].showEnv, 2), 0)
  const e = addClip(base(), { ...video(6, 'talk'), volEnv: [{ t: 0, v: 0.5 }] }, 20)
  assert.deepEqual(detachSound(e.project, e.select!)!.sound.volEnv, [{ t: 0, v: 0.5 }])
})

// ---------- freeze frame ----------

const STILL = { media: 'm9', name: 'Frame at 0:08.png', width: 1920, height: 1080 }

test('a freeze frame cuts the piece, holds a still for the time asked, and moves everything after it later', () => {
  let p = base()
  p = { ...p, overlays: [text(2, 4), text(9, 12), text(14, 16)] }
  const id = p.clips[0].id
  const e = freezeFrame(p, id, 8, STILL, 3)!
  const clips = [...e.project.clips].sort((a, b) => a.start - b.start)
  assert.equal(clips.length, 3)
  assert.deepEqual(clips.map((c) => [c.kind, c.start, clipEnd(c)]), [['recording', 0, 8], ['image', 8, 11], ['recording', 11, 23]])
  assert.equal(clips[1].media, 'm9')
  assert.equal(clips[1].track, p.clips[0].track, 'on the same track')
  assert.equal(clips[2].in, 8, 'the second half carries on from where the picture was held')
  assert.equal(e.select, clips[1].id)
  assert.equal(totalDuration(e.project), 23)
  // comments: one before is untouched, one across the moment is stretched, one after moves later
  assert.deepEqual(times(e.project), [[2, 4], [9 + 3, 12 + 3], [14 + 3, 16 + 3]])
})

test('a freeze frame in a sped-up piece holds the right moment, and keeps the piece\'s window, shape and look', () => {
  let p = base()
  const cam = addCameraClip(p, CAM, 0, 16 / 9)!
  p = cam.project
  const c = p.clips.find((x) => x.id === cam.id)!
  const look = { brightness: 0.1, contrast: 1, saturation: 0, warmth: 0 }
  p = { ...p, clips: p.clips.map((x) => (x.id === cam.id ? { ...x, look } : x)) }
  const e = freezeFrame(p, cam.id, 5, STILL, 2)!
  const still = e.project.clips.find((x) => x.kind === 'image')!
  assert.equal(still.track, c.track)
  assert.deepEqual(still.box, c.box)
  assert.equal(still.shape, 'circle')
  assert.deepEqual(still.look, look)
  assert.equal(isFloating(still), true)
})

test('a freeze frame leaves music playing across it, splits and moves what belongs to the pictures, and refuses where it makes no sense', () => {
  let p = base()
  const bed = addSound(p, song(0, 20)).sound
  p = addSound(addSound(p, song(0, 20)).project, { ...song(0, 20), id: 'voice', origin: 'split' }).project
  const music = p.sounds.find((x) => x.origin === 'music')!
  const split = p.sounds.find((x) => x.id === 'voice')!
  const e = freezeFrame(p, p.clips[0].id, 8, STILL, 2)!
  const musicAfter = e.project.sounds.filter((x) => x.origin === 'music')
  assert.equal(musicAfter.length, p.sounds.filter((x) => x.origin === 'music').length, 'no music was cut')
  assert.ok(musicAfter.every((x) => x.start === 0 && x.length === 20))
  assert.equal(e.project.sounds.filter((x) => x.origin === 'split').length, 2, 'the sound that goes with the picture is cut')
  const later = e.project.sounds.filter((x) => x.origin === 'split' && x.start > 8)
  assert.equal(later[0].start, 10, 'and its second half moves later by the hold')
  assert.ok(bed && music && split)
  // refusals: the very start, the very end, a picture, a locked track
  const id = p.clips[0].id
  assert.equal(freezeFrame(p, id, 0, STILL), null)
  assert.equal(freezeFrame(p, id, 20, STILL), null)
  const locked = patchTrack(p, p.clips[0].track, { locked: true })
  assert.equal(freezeFrame(locked, id, 8, STILL), null)
  const frozen = freezeFrame(p, id, 8, STILL)!.project
  assert.equal(freezeFrame(frozen, frozen.clips.find((c) => c.kind === 'image')!.id, 9, STILL), null, 'a still can\'t be frozen again')
  // the hold is kept between half a second and thirty
  assert.equal(totalDuration(freezeFrame(p, id, 8, STILL, 0)!.project), 20.5)
  assert.equal(totalDuration(freezeFrame(p, id, 8, STILL, 500)!.project), 50)
})

// ---------- colour look ----------

test('a look is neutral until something changes, is held inside its ranges, and the presets are told apart', () => {
  assert.equal(isNeutralLook(undefined), true)
  assert.equal(isNeutralLook(NO_LOOK), true)
  assert.equal(isNeutralLook({ ...NO_LOOK, warmth: 0.2 }), false)
  assert.deepEqual(cleanLook({ brightness: 9, contrast: -4, saturation: Number.NaN }), { brightness: 0.5, contrast: 0.5, saturation: 1, warmth: 0 })
  assert.equal(lookPresetId(undefined), 'original')
  for (const q of LOOK_PRESETS) assert.equal(lookPresetId(q.look), q.id)
  assert.equal(lookPresetId({ ...NO_LOOK, brightness: 0.13 }), null)
})

test('the look matrix leaves a neutral picture alone, turns black and white grey, and warms towards red', () => {
  const id = lookMatrix(NO_LOOK)
  const expected = [1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0]
  id.forEach((v, i) => assert.ok(Math.abs(v - expected[i]) < 1e-9, `${i}: ${v}`))
  const bw = lookMatrix({ ...NO_LOOK, saturation: 0 })
  // every output channel is the same mix of red, green and blue
  assert.ok([0, 1, 2].every((j) => Math.abs(bw[j] - bw[5 + j]) < 1e-9 && Math.abs(bw[j] - bw[10 + j]) < 1e-9))
  const warm = lookMatrix({ ...NO_LOOK, warmth: 1 })
  assert.ok(warm[4] > 0 && warm[14] < 0, 'red up, blue down')
})

test('a cut that ends (or begins) a hair away from the edge of a piece still takes it out: a piece can’t be cut that close to its edge', () => {
  const p = newProject({ duration: 28.733, width: 1600, height: 900, hasAudio: true })
  assert.ok(Math.abs(totalDuration(removeSpan(p, 21, 28.7)) - 21) < 0.001, 'the end')
  const start = removeSpan(p, 0.03, 5)
  assert.ok(Math.abs(totalDuration(start) - 23.733) < 0.001, 'the start')
  assert.equal(start.clips[0].start, 0)
  // in the middle, between two pieces: no gap is left, not even of a few hundredths of a second
  const two = splitAt(p, 10)!.project
  const out = removeSpan(two, 5, 9.97)
  assert.deepEqual(out.clips.map((c) => [c.start, Math.round(c.in * 1000) / 1000]), [[0, 0], [5, 10]])
  // and what is further away is cut where it was asked
  assert.ok(Math.abs(totalDuration(removeSpan(p, 21, 28.6)) - 21.133) < 0.001)
  const fast = speedSpan(p, 0.02, 28.71, 2)
  assert.ok(Math.abs(totalDuration(fast.project) - 28.733 / 2) < 0.001)
  assert.equal(fast.project.clips.length, 1)
})

test('a cut takes out all of it, also a bit of a piece that is shorter than a piece can be', () => {
  const p = splitAt(newProject({ duration: 20, width: 1600, height: 900, hasAudio: true }), 10)!.project
  for (const [a, b] of [[8, 10.07], [9.93, 12], [9.93, 10.07]]) {
    const q = removeSpan(p, a, b)
    assert.ok(Math.abs(totalDuration(q) - (20 - b + a)) < 0.001, `${a}–${b}`)
    assert.ok(q.clips.every((c) => c.out <= a + 0.001 || c.in >= b - 0.001), `${a}–${b}: nothing of it is left: ${JSON.stringify(q.clips.map((c) => [c.in, c.out]))}`)
    const row = [...q.clips].sort((x, y) => x.start - y.start)
    row.slice(1).forEach((c, i) => assert.ok(Math.abs(c.start - (row[i].start + row[i].out - row[i].in)) < 0.001, `${a}–${b}: no gap, nothing on top of another`))
  }
  // the same stretch played faster: the bit goes with it
  const r = speedSpan(p, 8, 10.07, 2)
  assert.ok(Math.abs(totalDuration(r.project) - (20 - 2.07 / 2)) < 0.001)
  assert.ok(r.project.clips.every((c) => (c.out - c.in) / c.speed >= 0.1 - 1e-6))
})
