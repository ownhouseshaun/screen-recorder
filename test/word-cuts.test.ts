import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addSound, newProject, soundEnd, totalDuration, type Project } from '../src/shared/project.ts'
import { chunkLine, correctWords, hideWords, spokenLines, toText, transcriptLines, withCaptions, withoutSilent, type Line, type LineWord } from '../src/shared/transcript.ts'
import { lengthOf, pauseCuts, removeSpans, spansOf, umsIn } from '../src/shared/word-cuts.ts'
import { isUm, silenced } from '../src/shared/words.ts'

/** "word" said from i to i + 0.6, for every word, one a second (from 1 s on). */
const project = (texts: string[], duration = 30): Project => {
  let t = 0
  const segments = texts.map((text, k) => {
    const words = text.split(' ').map((w) => ({ w, a: ++t, b: t + 0.6, ...(isUm(w) ? { um: true as const } : {}) }))
    return { id: `s${k}`, start: words[0].a, end: words[words.length - 1].b, text: words.filter((w) => !w.um).map((w) => w.w).join(' '), words }
  })
  return { ...newProject({ duration, width: 1920, height: 1080, hasAudio: true }), transcripts: { recording: { media: 'recording', language: 'en', made: 1, segments } } }
}
const pick = (p: Project, ...words: string[]): Array<{ line: Line; word: LineWord }> => transcriptLines(p).flatMap((line) => line.words!.filter((w) => words.includes(w.w)).map((word) => ({ line, word })))
const cut = (p: Project, ...words: string[]): Project => removeSpans(p, spansOf(p, pick(p, ...words)))
const near = (a: number, b: number, tol = 0.011): void => assert.ok(Math.abs(a - b) <= tol, `${a} is not ${b}`)

test('deleted words are gone from the video and from the list; the line stays one line, and the others are where they are heard', () => {
  const p = project(['one two um three four', 'five six'])
  const q = cut(p, 'two', 'um')
  const lines = transcriptLines(q)
  assert.deepEqual(lines.map((l) => l.text), ['one three four', 'five six'])
  // from 1.6 (end of "one") to 4 ("three"), of which 0.3 s stay
  near(totalDuration(q), 30 - 2.1)
  near(lines[0].words![1].start, 1.9)
  near(lines[1].start, 6 - 2.1)
  // …and again, right next to it
  const r = cut(q, 'three')
  assert.equal(transcriptLines(r)[0].text, 'one four')
  near(transcriptLines(r)[0].words![1].start, 1.9, 0.16)
  // all of a line
  assert.deepEqual(transcriptLines(cut(r, 'one', 'four')).map((l) => l.text), ['five six'])
})

test('no crumbs: whatever is deleted, no piece is left that is shorter than a moment', () => {
  let p = project(['a b c d e f g h i j'])
  for (const w of ['d', 'f', 'e', 'b', 'c', 'j', 'a']) {
    p = cut(p, w)
    for (const c of p.clips) assert.ok(c.out - c.in >= 0.25, `${w}: ${c.in}–${c.out}`)
  }
  assert.equal(transcriptLines(p).map((l) => l.text).join('|').replace(/\|/g, ' '), 'g h i')
})

test('all “ums” at once, never in captions or files; the captions follow and keep their looks', () => {
  let p = withCaptions(project(['Um, so we uh open it', 'uh then um we go']))
  assert.equal(umsIn(transcriptLines(p)).length, 4)
  assert.ok(!/\b(um|uh)\b/i.test(toText(spokenLines(p)) + JSON.stringify(p.overlays)))
  p = { ...p, overlays: p.overlays.map((o) => (o.kind === 'text' ? { ...o, color: '#ff0000', size: 60, y: o.y - 0.5 } : o)) }
  const y = p.overlays.map((o) => ('y' in o ? o.y : 0))
  const q = removeSpans(p, spansOf(p, umsIn(transcriptLines(p))))
  assert.equal(umsIn(transcriptLines(q)).length, 0)
  assert.equal(q.overlays.length, 2)
  assert.deepEqual(transcriptLines(q).map((l) => l.text), ['So we open it', 'then we go']) // (the capital of the “Um,” that is gone)
  for (const o of q.overlays) assert.ok(o.kind === 'text' && o.color === '#ff0000' && o.size === 60 && o.caption && Math.abs(o.y - y[0]) < 0.03)
  near(q.overlays[0].start, transcriptLines(q)[0].start)
})

test('long pauses get shorter, but not where something is clicked', () => {
  let p = project(['one two'])
  const seg = p.transcripts!.recording.segments[0]
  p = { ...p, transcripts: { recording: { ...p.transcripts!.recording, segments: [{ ...seg, end: 20, words: [{ w: 'one', a: 1, b: 2 }, { w: 'two', a: 6, b: 7 }, { w: 'three', a: 12, b: 13 }, { w: 'four', a: 13.5, b: 14 }] }] } } }
  assert.deepEqual(pauseCuts(p, transcriptLines(p)), [[2.15, 5.85], [7.15, 11.85]])
  p = { ...p, clicks: { at: [{ t: 9, x: 0.5, y: 0.5 }], ring: false, color: '#fbbf24' } }
  const spans = pauseCuts(p, transcriptLines(p))
  assert.deepEqual(spans, [[2.15, 5.85]])
  near(totalDuration(removeSpans(p, spans)), 30 - lengthOf(spans))
})

test('music plays on through the cuts and only ends earlier; the sound of a piece is cut with it', () => {
  let p = project(['a b c d e'])
  const sound = { id: 'm', origin: 'music', media: 'song', name: 'Song', duration: 100, offset: 0, start: 0, length: 30, speed: 1, volume: 1, fadeIn: 0, fadeOut: 0, loop: false, duck: true } as Parameters<typeof addSound>[1]
  p = addSound(p, sound).project
  p = addSound(p, { ...sound, id: 'late', start: 20, length: 5 }).project
  p = addSound(p, { ...sound, id: 'own', origin: 'split', media: 'recording', duration: 30 }).project
  const q = cut(p, 'b', 'd')
  const gone = 30 - totalDuration(q)
  const song = q.sounds.filter((s) => s.media === 'song')
  assert.equal(song.length, 2)
  near(soundEnd(song.find((s) => s.start === 0)!), 30 - gone)
  near(song.find((s) => s.start !== 0)!.start, 20 - gone)
  assert.equal(q.sounds.filter((s) => s.media === 'recording').length, 3)
})

test('a line that was cut can still be corrected, and captions change when their words are heard', () => {
  let p = cut(project(['one two three four five six']), 'three')
  const l = transcriptLines(p)[0]
  p = correctWords(p, 'recording', 's0', l.words!.map((w) => w.i), 'One two, for five six')
  assert.equal(transcriptLines(p)[0].text, 'One two, for five six')
  assert.deepEqual(p.transcripts!.recording.segments[0].words!.map((w) => w.w), ['One', 'two,', 'three', 'for', 'five', 'six'])
  const pieces = chunkLine(transcriptLines(p)[0], 8)
  assert.deepEqual(pieces.map((x) => x.text), ['One two,', 'for five', 'six'])
  near(pieces[1].start, transcriptLines(p)[0].words![2].start)
  for (let i = 1; i < pieces.length; i++) assert.ok(pieces[i].start >= pieces[i - 1].end)
})

test('a sound that repeats has its words every time, and they can be cut the second time too', () => {
  let p: Project = { ...project(['one um two']), transcripts: undefined }
  const words = [{ w: 'one', a: 1, b: 1.6 }, { w: 'um', a: 2, b: 2.6, um: true as const }, { w: 'two', a: 3, b: 3.6 }]
  p = addSound({ ...p, transcripts: { song: { media: 'song', language: 'en', made: 1, segments: [{ id: 's', start: 1, end: 3.6, text: 'one two', words }] } } }, {
    id: 'm', origin: 'music', media: 'song', name: 'Song', duration: 10, offset: 0, start: 0, length: 30, speed: 1, volume: 1, fadeIn: 0, fadeOut: 0, loop: true, duck: false
  }).project
  assert.deepEqual(transcriptLines(p).map((l) => [Math.round(l.start * 100) / 100, l.text]), [[1, 'one two'], [11, 'one two'], [21, 'one two']])
  const q = removeSpans(p, spansOf(p, umsIn(transcriptLines(p))), ['song'])
  assert.equal(umsIn(transcriptLines(q)).length, 0)
  assert.deepEqual(transcriptLines(q).map((l) => l.text), ['one two', 'one two', 'one two'])
  near(totalDuration(q), 30 - 3 * 1.1, 0.02)
})

test('words that leave only the transcript: nowhere to be read, but still said, so they are no pause and nothing is cut', () => {
  let p = project(['one two three four five six seven'])
  p = hideWords(p, 'recording', 's0', [1, 2, 3])
  const [l] = transcriptLines(p)
  assert.equal(l.text, 'one five six seven')
  assert.equal(totalDuration(p), 30)
  assert.ok(!/two|three|four/.test(toText(spokenLines(p)) + JSON.stringify(withCaptions(p).overlays) + JSON.stringify(chunkLine(l))))
  assert.deepEqual(pauseCuts(p, transcriptLines(p), 1.2), [])
  // …and later out of the sound as well, with a word next to them
  const q = cut(p, 'five')
  assert.equal(transcriptLines(q)[0].text, 'one six seven')
  near(totalDuration(q), 30 - 1.1)
})

test('what the TV says leaves the transcript with the noise, and comes back with it', () => {
  // the TV says the first line and "um over"; the person "then play um the video"
  const p = withCaptions(project(['So now um over.', 'then play um the video']))
  const silent: Array<[number, number]> = [1, 2, 3, 4].map((t) => [t, t + 0.6])
  const q = withoutSilent(p, 'recording', silent)
  assert.equal(toText(spokenLines(q)), 'then play the video\n')
  assert.deepEqual(umsIn(transcriptLines(q)).map((x) => x.word.a), [7])
  assert.ok(!JSON.stringify(q.overlays).includes('now') && JSON.stringify(q.overlays).includes('play'))
  // the person's own correction stays, whatever is switched on and off, and a word they took out themselves stays out
  const line = transcriptLines(q).find((l) => l.text)!
  const own = correctWords(q, 'recording', line.segment, line.words!.map((w) => w.i), 'then watch the video')
  const back = withoutSilent(own, 'recording', [])
  assert.equal(toText(spokenLines(back)), 'So now over.\nthen watch the video\n')
  assert.ok(JSON.stringify(back.overlays).includes('now'))
  const hid = withoutSilent(withoutSilent(hideWords(p, 'recording', 's0', [1]), 'recording', silent), 'recording', [])
  assert.equal(toText(spokenLines(hid)), 'So over.\nthen play the video\n')
  // nothing to do: nothing changes (so there is nothing to undo either)
  assert.equal(withoutSilent(q, 'recording', silent), q)
  assert.equal(withoutSilent(p, 'recording-mic', silent), p)
  // where only the TV spoke it is silent now, so that is a pause
  const between = withoutSilent(project(['one', 'tv tv tv tv tv', 'two']), 'recording', [2, 3, 4, 5, 6].map((t) => [t, t + 0.6]))
  assert.equal(pauseCuts(between, transcriptLines(between)).length, 1)
})

test('a word went out of the sound when it is much softer there, not when it lost a little', () => {
  const before = new Float32Array(500).fill(50)
  const after = new Float32Array(500).fill(48.5)
  after.fill(18, 100, 200)
  assert.deepEqual(silenced([[0.2, 0.7], [1.1, 1.6], [2.5, 3], [4.9, 6]], before, after), [[1.1, 1.6]])
  assert.deepEqual(silenced([[0.2, 0.7]], new Float32Array(0), new Float32Array(0)), [])
})
