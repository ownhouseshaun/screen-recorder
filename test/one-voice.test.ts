import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { blend } from '../src/shared/sounds/blend.ts'
import { hearSounds, speechChance } from '../src/shared/sounds/hear.ts'
import { findPerson, gainsFor, howMuch, keepPerson, together, ToneMixer, turns } from '../src/shared/sounds/keep.ts'
import { likeness, look, MIDDLE, TONES, Voices } from '../src/shared/sounds/voices.ts'

const ffmpeg = createRequire(import.meta.url)('../scripts/ffmpeg.cjs') as string
const here = (f: string): string => fileURLToPath(new URL(f, import.meta.url))
/** A sound file as 16 000 samples a second. */
const sound = (f: string, filter = 'anull'): Int16Array => {
  const b = spawnSync(ffmpeg, ['-v', 'error', '-i', here(f), '-af', filter, '-ac', '1', '-ar', '16000', '-f', 's16le', '-'], { maxBuffer: 1 << 27 }).stdout
  return new Int16Array(b.buffer.slice(b.byteOffset, b.byteOffset + (b.length & ~1)))
}
const db = (x: ArrayLike<number>, from: number, to: number, rate = 16000): number => {
  let e = 0
  for (let i = Math.round(from * rate); i < Math.round(to * rate); i++) e += x[i] ** 2
  return 10 * Math.log10(e / ((to - from) * rate) + 1)
}

test('the quick way of working out a network gives what the ordinary way gives', () => {
  const some = (n: number, k: number): Float32Array => Float32Array.from({ length: n }, (_, i) => Math.sin(i * k + 1) * 3)
  for (const [n, from, to] of [[50, 144, 96], [30, 20, 41], [7, 384, 13], [90, 6, 5]]) {
    const [x, w, b] = [some(n * from, 0.7), some(from * to, 0.31), some(to, 1.3)]
    const [quick, plain] = [blend(x, from, w, b, to), blend(x, from, w, b, to, true)]
    assert.equal(quick.length, n * to)
    for (let i = 0; i < quick.length; i++) assert.ok(Math.abs(quick[i] - plain[i]) < 0.002, `${i}: ${quick[i]} ${plain[i]}`)
  }
})

test('with nothing turned down exactly the same sound comes out, however it arrives', () => {
  for (const channels of [1, 2] as const) {
    const n = 48000 + 137
    const x = Float32Array.from({ length: n * channels }, (_, i) => Math.sin(i * 0.05) * 0.3 + Math.sin(i * 0.9 + (i % channels)) * 0.2)
    const mixer = new ToneMixer(channels, new Float32Array(110 * TONES).fill(1))
    const out: number[] = []
    for (let at = 0, k = 1; at < x.length; ) {
      k = ((k * 7) % 5003) + 1
      const to = Math.min(x.length, at + channels * k)
      out.push(...mixer.push(x.subarray(at, to)))
      at = to
    }
    out.push(...mixer.end())
    assert.equal(out.length, x.length)
    assert.ok(out.every((v, i) => Math.abs(v - x[i]) < 1e-6))
  }
})

test('one tone is turned down, the ones next to it stay, and the two sides of a stereo sound stay apart', () => {
  const k = 80
  const gains = new Float32Array(210 * TONES).fill(1)
  for (let t = 0; t < 210; t++) gains[t * TONES + k] = 0.1
  const tone = (f: number): Float32Array => Float32Array.from({ length: 96000 }, (_, i) => Math.sin((2 * Math.PI * f * i) / 48000))
  const change = (f: number): number => {
    const [x, y] = [tone(f), new ToneMixer(1, gains).push(tone(f))]
    return 10 * Math.log10(y.subarray(20000, 60000).reduce((s, v) => s + v * v, 0) / x.subarray(20000, 60000).reduce((s, v) => s + v * v, 0))
  }
  assert.ok(change(MIDDLE[k]) < -10)
  for (const f of [MIDDLE[k - 2], MIDDLE[k + 2], 15000]) assert.ok(Math.abs(change(f)) < 0.3, `${f}: ${change(f)}`)
  const left = new Float32Array(48000 * 2).map((_, i) => (i % 2 ? 0 : Math.sin(i * 0.02)))
  assert.ok(new ToneMixer(2, gains).push(left).every((v, i) => i % 2 === 0 || Math.abs(v) < 1e-6))
})

test('half a second that only sounds a little like the person does not open the sound, and a soft syllable does not close it', () => {
  const mine = new Float32Array(1000).fill(0.05)
  mine.fill(0.97, 200, 500)
  mine.fill(0.3, 300, 312)
  mine.fill(0.65, 700, 750)
  const on = turns(mine)
  assert.deepEqual([on[150], on[250], on[306], on[450], on[600], on[725]], [0, 1, 1, 1, 0, 0])
  // a short word that is certainly theirs does open it
  mine.fill(0.99, 800, 845)
  assert.equal(turns(mine)[815], 1)
  assert.deepEqual([...turns(new Float32Array(0))], [])
  // a word that is hard to know, with pauses round it: a pause does not say that it is somebody else's turn
  const chance = new Float32Array(1000).fill(0.95)
  chance.fill(0.02, 340, 370)
  chance.fill(0.02, 400, 430)
  mine.fill(0.02, 340, 430)
  mine.fill(0.2, 370, 400)
  assert.equal(turns(mine, chance)[385], 1)
})

test('everything has a say: a voice that is clearly another one is not theirs, whatever the moment looks like', () => {
  const sure = new Float32Array(400).fill(0.99)
  // (first they speak for a while, and then comes the moment it is about)
  const heard = (alike: number, loud: number, now = sure): { mine: number; leave: number } => {
    const then = <T extends number>(n: number, usual: T, value: T): Float32Array => new Float32Array(2 * n).fill(usual, 0, n).fill(value, n)
    const r = together(Float32Array.from([...sure, ...now]), then(400, 65, loud), new Float32Array(800).fill(0.9), { alike: then(20, 0.85, alike), loud: then(20, 65, loud), usually: { alike: 0.85, loud: 65 } })
    return { mine: r.mine[600], leave: r.leave[600] }
  }
  assert.ok(heard(0.8, 64).mine > 0.9 && heard(0.8, 56).mine > 0.9, 'them, also when they speak softly')
  const perhaps = new Float32Array(400).fill(0.75)
  assert.ok(heard(0.1, 65, perhaps).mine < 0.3, `somebody else who is as loud: ${heard(0.1, 65, perhaps).mine}`)
  assert.ok(heard(0.5, 49, perhaps).mine < 0.3, `a TV that sounds a little like them and is much softer: ${heard(0.5, 49, perhaps).mine}`)
  // one of their own sounds that the network does not know: it stays as it is
  const no = new Float32Array(400).fill(0.2)
  assert.ok(heard(0.8, 62, no).leave > 0.75 && heard(0.4, 62, no).leave < 0.05 && heard(0.8, 48, no).leave < 0.1 && heard(0.8, 64).leave === 0, JSON.stringify([heard(0.8, 62, no), heard(0.4, 62, no), heard(0.8, 48, no)]))
})

/** Ten seconds: how likely it is that anybody speaks, that it is them, and how loud. */
const tenSeconds = (parts: Array<[number, number, 'me' | 'other', number]>): [Float32Array, Float32Array, Float32Array] => {
  const [chance, mine, level] = [new Float32Array(1000).fill(0.03), new Float32Array(1000).fill(0.02), new Float32Array(1000).fill(30)]
  for (const [a, b, who, loud] of parts) {
    chance.fill(0.95, a, b)
    mine.fill(who === 'me' ? 0.95 : 0.03, a, b)
    level.fill(loud, a, b)
  }
  return [chance, mine, level]
}

test('a TV goes also when it is as loud as the person for a while; somebody as loud who talks a lot can be a conversation', () => {
  const tv = keepPerson(...tenSeconds([[0, 180, 'other', 50], [180, 220, 'other', 66], [300, 700, 'me', 65], [800, 1000, 'other', 48]]))
  assert.deepEqual(tv.parts, [[294, 710]])
  assert.ok(!tv.conversation && tv.others > 400)
  const two = keepPerson(...tenSeconds([[50, 400, 'me', 65], [450, 750, 'other', 62], [800, 950, 'me', 66]]))
  assert.ok(two.conversation)
  // a little of somebody near by is no conversation
  assert.ok(!keepPerson(...tenSeconds([[50, 800, 'me', 65], [850, 930, 'other', 64]])).conversation)
})

test('a word of the transcript stays when it could be theirs, and not when somebody else says it', () => {
  const [chance, mine, level] = tenSeconds([[300, 700, 'me', 65], [800, 840, 'other', 60], [900, 940, 'other', 60]])
  mine.fill(0.3, 900, 940)
  assert.deepEqual(keepPerson(chance, mine, level, [[800, 840], [900, 940]]).parts, [[294, 710], [894, 950]])
})

test('what is behind the voice is turned down only as far as the voice itself stays as loud', () => {
  const n = 50
  const tones = new Float32Array(n * TONES).fill(60)
  const share = new Float32Array(n * TONES).fill(0.5)
  const on = new Array<boolean>(n).fill(true)
  const much = howMuch(tones, share, on, 1)
  // (every tone to half of it, so many times: that is 1 dB)
  assert.ok(Math.abs(much * 20 * Math.log10(0.5) + 1) < 0.03, String(much))
  assert.equal(howMuch(tones, share.fill(0.98), on, 1), 4)
  // every other tone is theirs, and what lies between is something else and softer. Something of it stays while they speak, more when it is certainly them;
  // and all is closed where they don't
  for (let i = 0; i < n * TONES; i++) [tones[i], share[i]] = i % 2 ? [35, 0] : [60, 1]
  const gains = (mine: number, leave: number): number[] => {
    const g = gainsFor(tones, share, { mine: new Float32Array(n).fill(mine), leave: new Float32Array(n).fill(leave) }, [[0, 30]], false)
    return [g[10 * TONES], g[10 * TONES + 1], g[45 * TONES], g[45 * TONES + 1]].map((v) => Math.round(v * 100) / 100)
  }
  assert.deepEqual([gains(0.3, 0), gains(0.95, 0), gains(0.3, 0.9)].map((g) => g.slice(0, 2)), [[1, 0.1], [1, 0.4], [1, 0.9]])
  assert.ok(gains(0.95, 0.9).slice(2).every((v) => v < 0.04))
})

const FILE = here('../resources/voices.bin')
test('a person with a TV behind them that is as loud for a moment: only the person is left', { skip: !existsSync(FILE) }, async () => {
  const [person, other] = [sound('fixtures/jfk.wav'), sound('fixtures/ums.flac', 'highpass=200,lowpass=5000,aecho=0.8:0.6:23|41|67:0.4|0.3|0.2')]
  // 4 s with only the TV, 11 s of the person with the TV behind them, 4 s with only the TV, of which one is as loud as the person
  const rate = 16000
  const n = 19 * rate
  const loud = db(person, 0.3, 10.4)
  const soft = 10 ** ((loud - 15 - db(other, 0, 10)) / 20)
  const tv = Float32Array.from({ length: n }, (_, i) => other[i % other.length] * soft * (i > 16.5 * rate && i < 17.5 * rate ? 4.5 : 1))
  const mine = Float32Array.from({ length: n }, (_, i) => person[i - 4 * rate] ?? 0)
  const pcm = Int16Array.from({ length: n }, (_, i) => Math.max(-32768, Math.min(32767, Math.round(mine[i] + tv[i]))))
  const voices = new Voices(readFileSync(FILE))
  const seen = await look(pcm)
  const chance = speechChance(await hearSounds(pcm))
  const who = (await findPerson(voices, seen, chance))!
  const clean = await look(person)
  const his = voices.special(voices.whose(await voices.listen(clean.bands, clean.level), 60, 220))
  assert.ok(likeness(voices.special(who.voice), his) > 0.6, 'the right person')
  const { chance: now, share } = await voices.mine(seen.tones, who.voice, who.usual)
  const theirs = together(now, seen.level, chance, who)
  const kept = keepPerson(chance, theirs.mine, seen.level)
  assert.ok(!kept.conversation && kept.others > 300, JSON.stringify({ others: kept.others, conversation: kept.conversation }))
  const gains = gainsFor(seen.tones, share, theirs, kept.parts, false)
  // the two are known apart: the same is done to each of them
  const three = (x: Float32Array): Float32Array => Float32Array.from({ length: x.length * 3 }, (_, i) => x[Math.floor(i / 3)])
  const [voiceNow, tvNow] = [mine, tv].map((x) => new ToneMixer(1, gains).push(three(x)))
  const change = (now2: Float32Array, was: Float32Array, a: number, b: number): number => db(now2, a, b, 48000) - db(was, a, b)
  assert.ok(Math.abs(change(voiceNow, mine, 4.3, 14.4)) < 1.2, `the voice: ${change(voiceNow, mine, 4.3, 14.4)} dB`)
  for (const [a, b] of [[0.3, 3.7], [15.2, 16.3], [16.6, 17.4], [17.6, 18.8]]) assert.ok(change(tvNow, tv, a, b) < -18, `the TV from ${a} to ${b}: ${change(tvNow, tv, a, b)} dB`)
  assert.ok(change(tvNow, tv, 4.3, 14.4) < -1.5, `under the voice: ${change(tvNow, tv, 4.3, 14.4)} dB`)
})
