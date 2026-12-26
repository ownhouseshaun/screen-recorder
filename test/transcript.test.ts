import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  addCameraClip, addSound, duplicateClip, newId, newProject, patchTrack, removeSpan, setClipSpeed, splitAt, videoTracks, type Project, type Sound
} from '../src/shared/project.ts'
import {
  audibleMedia, captionOverlays, chunkLine, clock, dropTranscript, hasCaptions, putTranscript, setSegmentText, speechUses, stamp, toSrt, toText, toVtt,
  transcriptLines, withCaptions, withoutCaptions, type Transcript
} from '../src/shared/transcript.ts'

const base = (tracks = { pc: false, mic: true }): Project => newProject({ duration: 20, width: 1920, height: 1080, hasAudio: true, tracks })
const tr = (media: string, parts: Array<[number, number, string]>): Transcript => ({
  media, language: 'en', made: 1, segments: parts.map(([start, end, text], i) => ({ id: `${media}-${i}`, start, end, text }))
})
const SAY: Array<[number, number, string]> = [[2, 4, ' First line.'], [6, 8, ' Second line.'], [12, 14, ' Third line.']]
const song = (start: number, length: number, media = 'm1'): Omit<Sound, 'track'> => ({ id: newId('s'), origin: 'music', media, name: 'voice', duration: 30, offset: 0, start, length, speed: 1, volume: 1, fadeIn: 0, fadeOut: 0, loop: false, duck: false })

test('the sound file a piece plays is the one to transcribe: the microphone when the recording has both, the camera\'s own voice, an added file', () => {
  const both = base({ pc: true, mic: true })
  assert.deepEqual(speechUses(both).map((u) => u.media), ['recording-mic', 'recording-pc'])
  const single = base({ pc: false, mic: true })
  assert.deepEqual(speechUses(single).map((u) => u.media), ['recording'])
  const pcOnly = { ...both, clips: both.clips.map((c) => ({ ...c, audioSource: 'pc' as const })) }
  assert.deepEqual(speechUses(pcOnly).map((u) => u.media), ['recording-pc'])
  const withCam = addCameraClip(both, { media: 'camera', name: 'Face camera', duration: 20, width: 1280, height: 720, hasAudio: true }, 0, 16 / 9)!.project
  // the camera brings the voice, the recording keeps its computer sound
  assert.deepEqual(speechUses(withCam).map((u) => u.media).sort(), ['camera', 'recording-pc'])
  const withSound = addSound(single, song(0, 5)).project
  assert.deepEqual(audibleMedia(withSound).map((m) => m.media).sort(), ['m1', 'recording'])
  // a muted or hidden track plays nothing
  const muted = patchTrack(single, videoTracks(single)[0].id, { muted: true })
  assert.deepEqual(speechUses(muted), [])
})

test('lines fall where the words are heard, whatever is done to the piece afterwards', () => {
  let p = putTranscript(base(), tr('recording', SAY))
  assert.deepEqual(transcriptLines(p).map((l) => [l.start, l.end, l.text]), [[2, 4, 'First line.'], [6, 8, 'Second line.'], [12, 14, 'Third line.']])
  // a stretch taken out: its words go, later words move up
  const cut = removeSpan(p, 5, 10)
  assert.deepEqual(transcriptLines(cut).map((l) => [l.start, l.end]), [[2, 4], [7, 9]])
  // half speed doubles the times, double speed halves them
  assert.deepEqual(transcriptLines(setClipSpeed(p, p.clips[0].id, 2)!).map((l) => l.start), [1, 3, 6])
  assert.deepEqual(transcriptLines(setClipSpeed(p, p.clips[0].id, 0.5)!).map((l) => l.start), [4, 12, 24])
  // a piece moved later takes its words along; a trimmed start hides the words before it
  p = { ...p, clips: p.clips.map((c) => ({ ...c, start: 3, in: 5 })) }
  assert.deepEqual(transcriptLines(p).map((l) => [l.start, l.text]), [[4, 'Second line.'], [10, 'Third line.']])
  // split in two and one half deleted: the words of the other half stay
  const q = putTranscript(base(), tr('recording', SAY))
  const halves = splitAt(q, 10)!.project
  const keep = halves.clips.find((c) => c.start === 0)!
  assert.deepEqual(transcriptLines({ ...halves, clips: [keep] }).map((l) => l.text), ['First line.', 'Second line.'])
})

test('a copied piece plays the same words twice, each with its own line', () => {
  const p = putTranscript(base(), tr('recording', SAY))
  const copy = duplicateClip(p, p.clips[0].id)!.project
  const shifted = { ...copy, clips: copy.clips.map((c, i) => (i === 1 ? { ...c, start: 30 } : c)) }
  const lines = transcriptLines(shifted)
  assert.equal(lines.length, 6)
  assert.equal(new Set(lines.map((l) => l.id)).size, 6)
})

test('sounds, camera voices and recordings each keep their own words, and words of a sound that is not heard are left out', () => {
  let p = base()
  p = addSound(p, song(10, 8)).project
  p = putTranscript(putTranscript(p, tr('recording', [[1, 2, 'Hello']])), tr('m1', [[0, 3, 'From the song file'], [9, 12, 'Not in range']]))
  const lines = transcriptLines(p)
  assert.deepEqual(lines.map((l) => [l.start, l.text]), [[1, 'Hello'], [10, 'From the song file']])
  assert.deepEqual(transcriptLines(putTranscript(base(), tr('camera', [[0, 2, 'No camera on the timeline']]))), [])
})

test('words can be corrected, taken away, and a whole transcript dropped', () => {
  let p = putTranscript(base(), tr('recording', SAY))
  p = setSegmentText(p, 'recording', 'recording-1', '  A   better\n line ')
  assert.equal(transcriptLines(p)[1].text, 'A better line')
  p = setSegmentText(p, 'recording', 'recording-0', '   ')
  assert.deepEqual(transcriptLines(p).map((l) => l.text), ['A better line', 'Third line.'])
  assert.equal(dropTranscript(p, 'recording').transcripts, undefined)
})

test('subtitle files have the exact layout players expect', () => {
  const lines = [
    { id: 'a', segment: 'a', media: 'recording', start: 1.5, end: 3.25, text: 'Hello there.' },
    { id: 'b', segment: 'b', media: 'recording', start: 3.0, end: 5, text: 'Second line.' }
  ]
  assert.equal(stamp(3661.007, ','), '01:01:01,007')
  assert.equal(stamp(0.5, '.'), '00:00:00.500')
  assert.equal(clock(65), '1:05')
  assert.equal(clock(3725), '1:02:05')
  // two subtitles never show together: the first ends where the next begins
  assert.equal(toSrt(lines), '1\n00:00:01,500 --> 00:00:03,000\nHello there.\n\n2\n00:00:03,000 --> 00:00:05,000\nSecond line.\n')
  assert.equal(toVtt(lines), 'WEBVTT\n\n00:00:01.500 --> 00:00:03.000\nHello there.\n\n00:00:03.000 --> 00:00:05.000\nSecond line.\n')
  assert.equal(toText(lines), 'Hello there.\nSecond line.\n')
})

test('long sentences become several captions that share the time, short ones stay whole', () => {
  const short = chunkLine({ start: 1, end: 3, text: 'Just a few words.' })
  assert.deepEqual(short, [{ start: 1, end: 3, text: 'Just a few words.' }])
  const long = chunkLine({ start: 0, end: 10, text: 'word '.repeat(50).trim() }, 84)
  assert.ok(long.length >= 3 && long.every((c) => c.text.length <= 84), long.map((c) => c.text.length).join())
  assert.equal(long[0].start, 0)
  assert.equal(long[long.length - 1].end, 10)
  for (let i = 1; i < long.length; i++) assert.ok(Math.abs(long[i].start - long[i - 1].end) < 1e-9)
})

test('captions go on the picture as comments, replace earlier captions, and leave the person\'s own comments alone', () => {
  let p = putTranscript(base(), tr('recording', SAY))
  const mine = { id: newId('o'), kind: 'text' as const, start: 1, end: 3, fade: true, x: 0.1, y: 0.1, w: 0.3, text: 'mine', size: 24, color: '#fff', bg: '', font: 'sans', align: 'left' as const, tx: 0.5, ty: 0.5 }
  p = { ...p, overlays: [mine] }
  const once = withCaptions(p)
  assert.equal(once.overlays.filter((o) => o.caption).length, 3)
  assert.ok(hasCaptions(once))
  const again = withCaptions(once)
  assert.equal(again.overlays.filter((o) => o.caption).length, 3, 'not added twice')
  assert.ok(again.overlays.some((o) => o.id === mine.id), 'the person\'s own comment is still there')
  const cap = again.overlays.find((o) => o.caption)!
  assert.ok(cap.kind === 'text' && cap.align === 'center' && cap.y > 0.8 && cap.y < 0.95 && cap.w === 0.8)
  assert.equal(withoutCaptions(again).overlays.length, 1)
  // each caption shows while its words are spoken
  assert.deepEqual(captionOverlays(transcriptLines(p)).map((o) => [o.start, o.end]), [[2, 4], [6, 8], [12, 14]])
})

// ---------- what the speech program writes ----------

import { explainExit, parseWhisper } from '../src/shared/whisper.ts'

test('the speech program\'s JSON becomes segments (times in milliseconds), without sound tags or empty lines', async () => {
  const json = JSON.stringify({
    systeminfo: 'x', model: { type: 'base' }, params: { language: 'auto' }, result: { language: 'en' },
    transcription: [
      { timestamps: { from: '00:00:00,000', to: '00:00:03,480' }, offsets: { from: 0, to: 3480 }, text: ' And so, my fellow Americans:' },
      { timestamps: { from: '00:00:03,480', to: '00:00:05,000' }, offsets: { from: 3480, to: 5000 }, text: ' [BLANK_AUDIO]' },
      { timestamps: { from: '00:00:05,000', to: '00:00:05,000' }, offsets: { from: 5000, to: 5000 }, text: '   ' },
      { timestamps: { from: '00:00:05,000', to: '00:00:06,000' }, offsets: { from: 5000, to: 6000 }, text: ' (music)' },
      { timestamps: { from: '00:00:06,000', to: '00:00:11,000' }, offsets: { from: 6000, to: 11000 }, text: ' ask what you can do\nfor your country.' }
    ]
  })
  const r = await parseWhisper(json)
  assert.equal(r.language, 'en')
  assert.deepEqual(r.segments.map((s) => [s.start, s.end, s.text]), [[0, 3.48, 'And so, my fellow Americans:'], [6, 11, 'ask what you can do for your country.']])
  assert.equal(new Set(r.segments.map((s) => s.id)).size, 2)
  assert.deepEqual((await parseWhisper('{}')).segments, [])
  await assert.rejects(parseWhisper('not json'))
})

test('a failed run is explained in plain words', () => {
  assert.match(explainExit(3221225501, null, ''), /processor is too old/)
  assert.match(explainExit(null, 'SIGILL', ''), /processor is too old/)
  assert.match(explainExit(3221225781, null, ''), /missing/)
  assert.match(explainExit(1, null, 'something\nwhisper_init: failed to load model\n'), /\(code 1\): whisper_init: failed to load model/)
})
