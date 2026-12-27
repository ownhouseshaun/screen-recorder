import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { gunzipSync } from 'node:zlib'
import { hearSounds, SOUNDS } from '../src/shared/sounds/hear.ts'
import { layWords } from '../src/shared/sounds/lay.ts'
import { numberWords, Sayings } from '../src/shared/sounds/say.ts'
import { layAll, voiced } from '../src/shared/sounds/ums.ts'
import { bySounds } from '../src/shared/whisper.ts'
import { isUm, loudness, timeWords, type Heard } from '../src/shared/words.ts'

const sayings = new Sayings(gunzipSync(readFileSync(new URL('../resources/words-en.gz', import.meta.url))).toString('latin1'))
const wav = readFileSync(new URL('./fixtures/jfk.wav', import.meta.url))
const jfk = new Int16Array(wav.buffer.slice(wav.byteOffset + 44, wav.byteOffset + 44 + (wav.length - 44 - ((wav.length - 44) % 2))))

/** The words with the moments the speech engine gives, and where they really are (found with the Montreal Forced Aligner). */
const SAID: Array<[string, number, number, number, number]> = [
  ['And', 0.52, 3, 0.32, 0.59], ['so', 0.88, 2, 0.59, 0.98], ['my', 1.2, 2, 0.98, 1.25], ['fellow', 1.52, 6, 1.25, 1.62], ['Americans,', 2.1, 9, 1.62, 2.17], ['ask', 3.72, 3, 3.28, 3.75], ['not', 4.24, 3, 3.98, 4.37],
  ['what', 5.54, 4, 5.37, 5.63], ['your', 5.78, 4, 5.63, 5.85], ['country', 6.3, 7, 5.85, 6.42], ['can', 6.62, 3, 6.42, 6.67], ['do', 6.86, 2, 6.67, 6.9], ['for', 7.08, 3, 6.9, 7.05], ['you,', 7.44, 3, 7.05, 7.63],
  ['ask', 8.48, 3, 8.19, 8.55], ['what', 8.76, 4, 8.61, 8.85], ['you', 9.08, 3, 8.85, 9.14], ['can', 9.36, 3, 9.14, 9.38], ['do', 9.58, 2, 9.38, 9.62], ['for', 9.78, 3, 9.62, 9.77], ['your', 9.96, 4, 9.77, 9.99], ['country.', 10.38, 7, 9.99, 10.48]
]
const heard = (later = 0): Heard[] => SAID.map(([w, at, lead]) => ({ w, first: at + later, last: at + later, lead }))
const off = (got: Array<{ a: number; b: number } | null>, later = 0): number[] => got.flatMap((g, i) => [Math.abs(g!.a - later - SAID[i][3]), Math.abs(g!.b - later - SAID[i][4])])
const share = (v: number[], most: number): number => v.filter((x) => x <= most).length / v.length
const lay = async (pcm: Int16Array, words = heard()): ReturnType<typeof layWords> extends infer T ? Promise<T> : never => layWords(words, isUm, sayings, await hearSounds(pcm))

test('every word is found where it really begins and ends', async () => {
  const d = off(await lay(jfk))
  assert.ok(share(d, 0.045) >= 0.8, `within 0.045 s: ${share(d, 0.045)}`)
  assert.ok(share(d, 0.1) >= 0.95, `within 0.1 s: ${share(d, 0.1)}`)
})

test('…also with a noise behind it', async () => {
  let seed = 7
  const noisy = jfk.map((v) => {
    seed = (seed * 16807) % 2147483647
    return Math.max(-32768, Math.min(32767, v + ((seed / 2147483647) * 2 - 1) * 900))
  })
  const d = off(await lay(noisy))
  assert.ok(share(d, 0.06) >= 0.8 && share(d, 0.15) >= 0.95, `${share(d, 0.06)}, ${share(d, 0.15)}`)
})

test('a long recording is listened to in pieces, and that makes no difference; the app can do something else in between', async () => {
  const four = new Int16Array(jfk.length * 4)
  for (let i = 0; i < 4; i++) four.set(jfk, i * jfk.length)
  const each = jfk.length / 16000
  let pauses = 0
  const fits = await hearSounds(four, async () => void pauses++)
  assert.ok(pauses >= 4, String(pauses))
  const got = layWords([0, 1, 2, 3].flatMap((i) => heard(i * each)), isUm, sayings, fits)
  for (const i of [1, 2, 3]) assert.ok(share(off(got.slice(i * SAID.length, (i + 1) * SAID.length), i * each), 0.06) >= 0.8, `copy ${i}`)
})

test('words the engine only made up, or wrote down all at one moment, don’t spoil the ones round them', async () => {
  const words = heard()
  // twenty words within a tenth of a second
  const made = Array.from({ length: 20 }, (_, i): Heard => ({ w: 'remember', first: 4.4 + i * 0.004, last: 4.4 + i * 0.004, lead: 8 }))
  const got = await lay(jfk, [...words.slice(0, 7), ...made, ...words.slice(7)])
  const rest = [...got.slice(0, 7), ...got.slice(27)]
  assert.ok(rest.filter(Boolean).length >= 18, `${rest.filter(Boolean).length} of 22 found`)
  // and in the end every word has a place, in order
  const all = timeWords([...words.slice(0, 7), ...made, ...words.slice(7)], loudness(jfk), got)
  assert.equal(all.length, 42)
  for (let i = 1; i < all.length; i++) assert.ok(all[i].a >= all[i - 1].b - 1e-9 && all[i].b > all[i].a)
})

/** What the network would say of these sounds, one after the other, each with how long it lasts (hundredths of a second); and a sound that goes with it: a voice where somebody speaks. */
function pretend(sounds: Array<[string, number]>, soft: number[] = []): { fits: Float32Array; pcm: Int16Array } {
  const n = sounds.reduce((t, [, k]) => t + k, 0)
  const fits = new Float32Array(n * SOUNDS.length).fill(-6)
  const pcm = new Int16Array(n * 160)
  let t = 0
  sounds.forEach(([s, k], i) => {
    for (let q = 0; q < k; q++, t++) {
      fits[t * SOUNDS.length + SOUNDS.indexOf(s)] = 2.5
      for (let x = t * 160; x < (t + 1) * 160; x++) pcm[x] = s === 'SIL' ? (x % 7) - 3 : Math.round((soft.includes(i) ? 60 : 6000) * (Math.sin((2 * Math.PI * 125 * x) / 16000) + 0.5 * Math.sin((2 * Math.PI * 250 * x) / 16000)))
    }
  })
  return { fits, pcm }
}
const SOUND_UM_RIGHT: Array<[string, number]> = [['SIL', 30], ['S', 8], ['AW', 14], ['N', 6], ['D', 5], ['SIL', 12], ['UM', 42], ['SIL', 25], ['R', 7], ['AY', 14], ['T', 6], ['SIL', 40]]
const SOUND_RIGHT: Heard[] = [{ w: 'sound', first: 0.62, last: 0.62, lead: 5 }, { w: 'right.', first: 1.62, last: 1.62, lead: 5 }]

test('an “um” the engine did not write down is found by its sound', () => {
  const { fits, pcm } = pretend(SOUND_UM_RIGHT)
  const { laid, missed } = layAll(SOUND_RIGHT, isUm, sayings, fits, pcm, loudness(pcm))
  assert.equal(missed.length, 1)
  assert.ok(missed[0].after === 0 && Math.abs(missed[0].a - 0.75) < 0.03 && Math.abs(missed[0].b - 1.17) < 0.03, JSON.stringify(missed))
  assert.ok(Math.abs(laid[0]!.b - 0.63) < 0.03 && Math.abs(laid[1]!.a - 1.42) < 0.03, JSON.stringify(laid))
})

test('…but not a TV that is much softer, somebody breathing, or something endless; what is not an “um” but is said stays, and is no pause', () => {
  const found = (sounds: Array<[string, number]>, soft: number[] = [], change?: (pcm: Int16Array) => void): ReturnType<typeof layAll> => {
    const { fits, pcm } = pretend(sounds, soft)
    change?.(pcm)
    return layAll([SOUND_RIGHT[0], { ...SOUND_RIGHT[1], first: 1.62 + (sounds[6][1] - 42) / 100, last: 1.62 + (sounds[6][1] - 42) / 100 }], isUm, sayings, fits, pcm, loudness(pcm))
  }
  const tv = found(SOUND_UM_RIGHT, [6])
  assert.deepEqual([tv.missed, tv.unknown], [[], []])
  // a word the engine left out: not an "um", but it is there
  const word = found([...SOUND_UM_RIGHT.slice(0, 6), ['B', 8], ['EH', 10], ['T', 7], ['ER', 17], ...SOUND_UM_RIGHT.slice(7)] as Array<[string, number]>)
  assert.deepEqual(word.missed, [])
  let seed = 3
  const breath = found(SOUND_UM_RIGHT, [], (pcm) => {
    for (let x = 75 * 160; x < 117 * 160; x++) pcm[x] = (((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1) * 8000
  })
  assert.deepEqual(breath.missed, [])
  const endless = found(SOUND_UM_RIGHT.map(([w, n], i) => [w, i === 6 ? 300 : n]))
  assert.deepEqual(endless.missed, [])
  assert.ok(endless.unknown.length === 1 && endless.unknown[0].b - endless.unknown[0].a > 2.5)
  assert.equal(voiced(new Int16Array(16000), 0.1, 0.9), 0)
})

test('an “um” the engine wrote down but nobody said is left out, and the words next to it stay whole', () => {
  const { fits, pcm } = pretend(SOUND_UM_RIGHT.filter(([w]) => w !== 'UM'))
  const heard: Heard[] = [SOUND_RIGHT[0], { w: 'um,', first: 0.8, last: 0.8, lead: 2 }, { ...SOUND_RIGHT[1], first: 1.2, last: 1.2 }]
  const { laid, unsaid } = layAll(heard, isUm, sayings, fits, pcm, loudness(pcm))
  assert.deepEqual([...unsaid], [1])
  assert.ok(Math.abs(laid[0]!.b - 0.63) < 0.03 && Math.abs(laid[2]!.a - 1.0) < 0.03, JSON.stringify(laid))
})

test('real speech without “ums”: none are found', async () => {
  assert.deepEqual(layAll(heard(), isUm, sayings, await hearSounds(jfk), jfk, loudness(jfk)).missed, [])
})

test('an “um” in two goes (“uh… m”) is all of it, also when only its end was recognised', () => {
  const { pcm } = pretend([['AH', 40], ['AH', 12], ['SIL', 5], ['M', 18], ['SIL', 90], ['T', 30], ['SIL', 60]])
  const words = [{ w: 'and', first: 0.4, last: 0.4, lead: 3 }, { w: 'um,', first: 0.6, last: 0.6, lead: 2 }, { w: 'tell', first: 1.7, last: 1.7, lead: 4 }]
  const [, um, tell] = timeWords(words, loudness(pcm), [{ a: 0, b: 0.4 }, { a: 0.58, b: 0.74 }, { a: 1.65, b: 1.9 }])
  assert.ok(Math.abs(um.a - 0.4) < 0.011 && Math.abs(um.b - 0.75) < 0.021, JSON.stringify(um))
  assert.equal(tell.a, 1.65)
})

test('what was found is put between the words of the transcript, as an “um”', async () => {
  const got = await bySounds(jfk, sayings)(heard())
  assert.equal(got.length, SAID.length)
  assert.ok(got.every((g) => g.length === 1))
})

test('how words are said: from the dictionary, numbers written out, and by their letters when nobody knows them', () => {
  const say = (w: string): string[] => sayings.of(w).map((x) => x.map((i) => SOUNDS[i]).join(' '))
  assert.ok(say('because').includes('B IH K AH Z'))
  assert.ok(say('Because,').includes('B IH K AH Z'))
  assert.deepEqual(say('95')[0], say('ninety')[0] + ' ' + say('five')[0])
  assert.equal(say('$500')[0].split(' ').slice(0, 2).join(' '), say('dollars')[0].split(' ').slice(0, 2).join(' '))
  assert.equal(say('real-easy')[0], `${say('real')[0]} ${say('easy')[0]}`)
  assert.ok(say("people's").some((x) => x.endsWith('Z')))
  assert.ok(say('Zbrkly')[0].length > 3 && say('…').length === 1 && say('日本').length === 1)
  // (the r is not said by many)
  assert.ok(say('hard').includes('HH AA D') && say('hard').includes('HH AA R D'))
  assert.deepEqual([numberWords(7), numberWords(42), numberWords(300), numberWords(2026), numberWords(1905), numberWords(12000)].map((x) => x.join(' ')), ['seven', 'forty two', 'three hundred', 'twenty twenty six', 'nineteen oh five', 'twelve thousand'])
})
