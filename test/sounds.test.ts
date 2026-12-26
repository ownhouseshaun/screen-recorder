import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { gunzipSync } from 'node:zlib'
import { hearSounds, SOUNDS } from '../src/shared/sounds/hear.ts'
import { layWords } from '../src/shared/sounds/lay.ts'
import { numberWords, Sayings } from '../src/shared/sounds/say.ts'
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

test('how words are said: from the dictionary, numbers written out, and by their letters when nobody knows them', () => {
  const say = (w: string): string[] => sayings.of(w, false).map((x) => x.map((i) => SOUNDS[i]).join(' '))
  assert.ok(say('because').includes('B IH K AH Z'))
  assert.ok(say('Because,').includes('B IH K AH Z'))
  assert.deepEqual(say('95')[0], say('ninety')[0] + ' ' + say('five')[0])
  assert.equal(say('$500')[0].split(' ').slice(0, 2).join(' '), say('dollars')[0].split(' ').slice(0, 2).join(' '))
  assert.equal(say('real-easy')[0], `${say('real')[0]} ${say('easy')[0]}`)
  assert.ok(say("people's").some((x) => x.endsWith('Z')))
  assert.ok(say('Zbrkly')[0].length > 3 && say('…').length === 1 && say('日本').length === 1)
  // (the r is not said by many)
  assert.ok(say('hard').includes('HH AA D') && say('hard').includes('HH AA R D'))
  assert.ok(sayings.of('um', true).length >= 5)
  assert.deepEqual([numberWords(7), numberWords(42), numberWords(300), numberWords(2026), numberWords(1905), numberWords(12000)].map((x) => x.join(' ')), ['seven', 'forty two', 'three hundred', 'twenty twenty six', 'nineteen oh five', 'twelve thousand'])
})
