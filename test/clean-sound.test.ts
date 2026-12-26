import assert from 'node:assert/strict'
import { test } from 'node:test'
import { closedBy, envelope, findVoice, lostOf, underVoice } from '../src/shared/sounds/voice.ts'
import { cleanId, clipPlaysOwnSound, clipVoiceParts, isPlain, newProject, RECORDING_MIC, RECORDING_PC, soundMedia, voiceMedia, type CleanSound, type Project } from '../src/shared/project.ts'

/** Ten seconds: a voice at 65 dB, a TV at 48 dB, and what is there when nobody speaks. */
const say = (parts: Array<[number, number, number]>, floor = 30): { chance: Float32Array; db: Float32Array } => {
  const chance = new Float32Array(1000).fill(0.05)
  const db = new Float32Array(1000).fill(floor)
  for (const [a, b, level] of parts) {
    chance.fill(0.95, a, b)
    db.fill(level, a, b)
  }
  return { chance, db }
}

test('the voice is found: a TV that is much softer is not the person, short gaps belong to the speaking, clicks do not', () => {
  const { chance, db } = say([[100, 180, 48], [300, 500, 65], [515, 700, 66], [800, 804, 70]])
  const v = findVoice(chance, db, 'out')
  assert.deepEqual(v.parts, [[294, 710]])
  assert.ok(v.usual >= 65 && v.usual <= 66 && v.floor === 30)
  // …unless one asks to keep the others
  assert.deepEqual(findVoice(chance, db, 'in').parts, [[94, 190], [294, 710]])
})

test('a TV that runs right into the first word is closed off up to there', () => {
  const { chance, db } = say([[100, 400, 48], [400, 700, 65], [700, 900, 47]])
  const { parts } = findVoice(chance, db, 'out')
  assert.equal(parts.length, 1)
  assert.ok(parts[0][0] >= 370 && parts[0][0] <= 400 && parts[0][1] >= 700 && parts[0][1] <= 730, String(parts))
})

test('how much softer the voice became is told where the person speaks', () => {
  const { db } = say([[300, 700, 65]])
  const after = db.map((v, i) => (i >= 300 && i < 700 ? v - 3 : 0))
  assert.ok(Math.abs(lostOf({ parts: [[300, 700]], usual: 65, floor: 30, others: 0, softer: false }, db, after) - 3) < 0.01)
})

test('somebody softer who talks a lot is a second person and stays in, unless one asks to leave them out', () => {
  const { chance, db } = say([[50, 300, 65], [340, 600, 48], [640, 950, 66]])
  assert.equal(findVoice(chance, db, 'auto').parts.length, 3)
  assert.deepEqual([findVoice(chance, db, 'auto').others, findVoice(chance, db, 'auto').softer], [0, true])
  assert.equal(findVoice(chance, db, 'out').parts.length, 2)
  // a little of it is a TV
  const tv = say([[50, 130, 48], [300, 900, 65]])
  assert.deepEqual([findVoice(tv.chance, tv.db, 'auto').parts, findVoice(tv.chance, tv.db, 'auto').others], [[[294, 910]], 80])
  // and somebody only a little softer is never left out
  const two = say([[50, 130, 54], [300, 900, 65]])
  assert.equal(findVoice(two.chance, two.db, 'out').parts.length, 2)
})

test('where the transcript has words nothing is closed off, however soft they are', () => {
  const { chance, db } = say([[300, 700, 65], [850, 900, 45]])
  assert.deepEqual(findVoice(chance, db, 'out').parts, [[294, 710]])
  assert.deepEqual(findVoice(chance, db, 'out', [[850, 900]]).parts, [[294, 710], [844, 910]])
  // also when nobody is heard there at all
  assert.deepEqual(findVoice(chance, db, 'out', [[100, 130]]).parts, [[94, 140], [294, 710]])
})

test('with little noise the voice is left alone, with much noise more is taken out from under it', () => {
  const v = (usual: number, floor: number, lost = 0): number => underVoice({ parts: [], usual, floor, others: 0, softer: false }, lost, false)
  assert.equal(v(66, 20), 0.15)
  assert.ok(v(66, 35) >= 0.2 && v(66, 35) <= 0.35)
  assert.ok(v(66, 50) > 0.6 && v(66, 60) === 0.9)
  assert.ok(underVoice({ parts: [], usual: 66, floor: 35, others: 0, softer: false }, 0, true) > v(66, 35))
  // a voice that would lose 6 dB with all of it: only so much that it stays within 1 dB
  const m = v(66, 60, 6)
  assert.ok(m > 0.15 && 20 * Math.log10(1 - m + m * 10 ** (-6 / 20)) > -1.05, String(m))
})

test('opening and closing: all of the sound while the person speaks, next to nothing in between, softly from one to the other', () => {
  const e = envelope({ parts: [[200, 300]], usual: 65, floor: 30, others: 0, softer: false }, 500, closedBy(false), 1000)
  assert.equal(e.length, 5000)
  assert.ok(e[2500] === 1 && e[2050] === 1 && e[2950] === 1)
  assert.ok(e[1000] < 0.03 && e[4000] < 0.03)
  for (let i = 1; i < e.length; i++) assert.ok(Math.abs(e[i] - e[i - 1]) < 0.09, `a click at ${i}`)
})

const how: CleanSound = { level: 'normal', others: true }
const film = (tracks = { pc: false, mic: false }): Project => newProject({ duration: 20, width: 1280, height: 720, hasAudio: true, tracks })

test('the cleaned copy is played instead of the recording’s own sound, and switching it off brings that back', () => {
  const p = film()
  assert.deepEqual(voiceMedia(p), ['recording'])
  assert.ok(clipPlaysOwnSound(p, p.clips[0]) && !clipVoiceParts(p).length && isPlain(p, 20))
  const q: Project = { ...p, clean: { recording: how } }
  assert.ok(!clipPlaysOwnSound(q, q.clips[0]) && !isPlain(q, 20))
  assert.deepEqual(clipVoiceParts(q).map((v) => [v.media, v.from, v.length]), [[cleanId('recording', how), 0, 20]])
  assert.ok(clipPlaysOwnSound({ ...q, clean: {} }, q.clips[0]))
  assert.equal(soundMedia(q, 'recording'), cleanId('recording', how))
  assert.equal(soundMedia(q, 'm1'), 'm1')
})

test('with the computer’s sound and the microphone recorded apart, only the microphone is cleaned', () => {
  const p = film({ pc: true, mic: true })
  assert.deepEqual(voiceMedia(p), [RECORDING_MIC])
  const q: Project = { ...p, clean: { [RECORDING_MIC]: how } }
  assert.deepEqual(clipVoiceParts(q).map((v) => v.media), [RECORDING_PC, cleanId(RECORDING_MIC, how)])
  const only = (audioSource: 'pc' | 'mic' | 'none'): string[] => clipVoiceParts({ ...q, clips: q.clips.map((c) => ({ ...c, audioSource })) }).map((v) => v.media)
  assert.deepEqual([only('pc'), only('mic'), only('none')], [[RECORDING_PC], [cleanId(RECORDING_MIC, how)], []])
  assert.deepEqual(voiceMedia({ ...p, clips: p.clips.map((c) => ({ ...c, audioSource: 'pc' as const })) }), [])
})
