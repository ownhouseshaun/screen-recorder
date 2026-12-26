import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cutOf, heardWords, isUm, loudness, respell, takenOut, timeWords, written, type Word } from '../src/shared/words.ts'
import { busiest, byLoudness, languageHeard, languageName, parseWhisper, pickLanguage } from '../src/shared/whisper.ts'

const bytes = (s: string): string => String.fromCharCode(...new TextEncoder().encode(s))
const W = (list: Array<[string, number, number]>): Word[] => list.map(([w, a, b]) => ({ w, a, b, ...(isUm(w) ? { um: true as const } : {}) }))

test('the engine’s pieces become words, with commas on the word before, also when a letter is cut in two', () => {
  const t = (s: string, at: number): { bytes: string; at: number } => ({ bytes: s, at })
  assert.deepEqual(heardWords([t(' Unf', 1), t('air', 1.2), t(',', 1.6), t(' uh', 2), t('.', 2.4)]).map((x) => [x.w, x.first, x.last, x.lead]), [['Unfair,', 1, 1.2, 3], ['uh.', 2, 2, 2]])
  const cut = bytes(' één') // é is two bytes
  assert.deepEqual(heardWords([t(cut.slice(0, 2), 1), t(cut.slice(2), 1.1), t(bytes(' “ja”'), 2)]).map((x) => x.w), ['één', '“ja”'])
  assert.deepEqual(heardWords([t(bytes('你'), 1), t(bytes('好'), 2)]).map((x) => x.w), ['你', '好'])
})

test('only sounds that say nothing are “ums”', () => {
  for (const w of ['um', 'Um,', 'uh...', 'UHM', 'ähm']) assert.ok(isUm(w), w)
  for (const w of ['oh', 'umbrella', 'a', 'mm-hmm', 'ah', 'human', '']) assert.ok(!isUm(w), w)
})

test('a word begins and ends where the sound does', () => {
  // three words of noise: 0.50–0.90, right after it 0.94–1.10, and after a pause 2.00–2.40
  const pcm = new Int16Array(16000 * 3)
  let r = 1
  for (const [a, b] of [[0.5, 0.9], [0.94, 1.1], [2, 2.4]]) for (let i = Math.round(a * 16000); i < b * 16000; i++) pcm[i] = ((r = (r * 16807) % 2147483647) % 12000) - 6000
  const words = timeWords([{ w: 'one', first: 0.89, last: 0.89, lead: 3 }, { w: 'two', first: 1.09, last: 1.09, lead: 3 }, { w: 'three', first: 2.37, last: 2.37, lead: 5 }], loudness(pcm))
  const near = (x: number, y: number): void => assert.ok(Math.abs(x - y) <= 0.03, `${x} is not ${y}`)
  near(words[0].a, 0.5); near(words[0].b, 0.92); near(words[1].a, 0.92); near(words[1].b, 1.1); near(words[2].a, 2); near(words[2].b, 2.4)
  // the same moment for several words in a row: they share the speech, in order
  const pile = timeWords([{ w: 'one', first: 0.6, last: 0.6, lead: 3 }, { w: 'two', first: 2.4, last: 2.4, lead: 3 }, { w: 'three', first: 2.4, last: 2.4, lead: 5 }], loudness(pcm))
  assert.ok(pile[1].b < 2.2 && pile.every((w, i) => w.b > w.a && (!i || w.a >= pile[i - 1].b)), JSON.stringify(pile))
  assert.deepEqual(timeWords([], loudness(pcm)), [])
})

test('an “um” is all of its sound: drawn out, running into the next word, or in two goes; the words next to it stay whole', () => {
  // “so” 0.5–0.9, right after it an “ummm” until 2.1 that runs into “yes” 2.1–2.5; after a pause “um” 3.2–3.5 and on again 3.58–4.2; “no” 5–5.3
  const pcm = new Int16Array(16000 * 6)
  let r = 7
  for (const [a, b, loud] of [[0.5, 0.88, 12000], [0.88, 0.9, 2000], [0.9, 2.08, 9000], [2.08, 2.1, 1500], [2.1, 2.5, 12000], [3.2, 3.5, 9000], [3.58, 4.2, 6000], [5, 5.3, 12000]]) {
    for (let i = Math.round(a * 16000); i < b * 16000; i++) pcm[i] = ((r = (r * 16807) % 2147483647) % loud) - loud / 2
  }
  const at = (w: string, t: number, lead = 2): { w: string; first: number; last: number; lead: number } => ({ w, first: t, last: t, lead })
  const w = timeWords([at('so', 0.88), at('um,', 1.05), at('yes', 2.3, 3), at('um,', 3.3), at('no', 5.2)], loudness(pcm))
  const near = (x: number, y: number, tol = 0.04): void => assert.ok(Math.abs(x - y) <= tol, `${x} is not ${y} in ${JSON.stringify(w)}`)
  near(w[0].b, 0.9); near(w[1].a, 0.9); near(w[1].b, 2.1, 0.06); near(w[2].a, 2.1, 0.06); near(w[3].a, 3.2); near(w[3].b, 4.2); near(w[4].a, 5)
  const cut = cutOf(w, 1, 1)
  assert.ok(cut[0] <= 0.95 && cut[1] >= 2.04, `the whole of it goes: ${cut}`)
})

test('what is written has no “ums”, and reads as if they never were there', () => {
  assert.equal(written(W([['Uh,', 0, 1], ['actually,', 1, 2], ['um,', 2, 3], ['one', 3, 4], ['thing,', 4, 5], ['uh.', 5, 6]])), 'Actually, one thing.')
  assert.equal(written(W([['Um.', 0, 1]])), '')
})

test('a cut leaves a natural pause, never a longer one than there was, and nothing of the words', () => {
  const w = W([['a', 0, 1], ['um', 1.5, 2], ['b', 3, 4], ['c', 4, 5]])
  const [a, b] = cutOf(w, 1, 1)
  assert.ok(a >= 1 && a <= 1.5 && b >= 2 && b <= 3 && Math.abs(a - 1 + (3 - b) - 0.3) < 1e-9, `${a} ${b}`)
  const [c, d] = cutOf(w, 2, 2) // no pause after it: then all that is kept is in front
  assert.ok(Math.abs(d - 4) < 1e-9 && Math.abs(c - 2.3) < 1e-9, `${c} ${d}`)
  assert.deepEqual(cutOf(w, 0, 0).map((x) => Math.round(x * 100) / 100), [0, 1.35])
  assert.deepEqual(cutOf(w, 3, 3), [4, 5])
})

test('a corrected line keeps the time of every word that is still there', () => {
  const w = W([['I', 0, 1], ['um', 1, 2], ['love', 2, 3], ['peppers', 3, 5], ['a', 5, 6], ['lot', 6, 7]])
  const r = respell(w, 'I love papyrus and reeds a lot!')
  assert.deepEqual(r.map((x) => x.w), ['I', 'um', 'love', 'papyrus', 'and', 'reeds', 'a', 'lot!'])
  assert.ok(r[3].a === 3 && Math.abs(r[5].b - 5) < 1e-9 && r[7].a === 6 && r[1].um)
  // a word that is taken out of the text is still said, until it is cut from the sound
  const less = respell(w, 'I love a lot')
  assert.deepEqual(less.map((x) => [x.w, !!x.off]), [['I', false], ['um', false], ['love', false], ['peppers', true], ['a', false], ['lot', false]])
  assert.equal(written(less), 'I love a lot')
  assert.equal(written(respell(less, 'I love a lot, really')), 'I love a lot, really')
  assert.equal(written(respell(w, '')), '')
})

test('what the engine wrote is read with its words, and which language it heard', async () => {
  const j = JSON.stringify({ result: { language: 'en' }, transcription: [
    { offsets: { from: 0, to: 2000 }, text: ' Uh, hello.', tokens: [{ text: '[_BEG_]', t_dtw: -1 }, { text: ' Uh', t_dtw: 60 }, { text: ',', t_dtw: 70 }, { text: ' hello', t_dtw: 150 }, { text: '.', t_dtw: 160 }] },
    { offsets: { from: 2000, to: 4000 }, text: ' [BLANK_AUDIO]', tokens: [{ text: ' [BLANK_AUDIO]', t_dtw: 300 }] }
  ] })
  const r = await parseWhisper(j, byLoudness(new Int16Array(16000 * 4)))
  assert.deepEqual(r.segments.map((s) => [s.text, s.words?.map((w) => [w.w, !!w.um])]), [['Hello.', [['Uh,', true], ['hello.', false]]]])
  assert.equal((await parseWhisper(j)).segments[0].words, undefined)
  assert.deepEqual(languageHeard('x\nwhisper_full_with_state: auto-detected language: af (p = 0.834512)\n'), { language: 'af', sure: 0.834512 })
  assert.equal(languageHeard('nothing'), null)
})

test('a line is written exactly as the person typed it, whatever was there before', () => {
  const w = W([['Hello', 0, 1], ['and', 1, 2], ['um,', 2, 3], ['welcome', 3, 4], ['to', 4, 5], ['the', 5, 6], ['demo.', 6, 7]])
  for (const text of ['Edited words here', 'welcome to the demo', 'Hello', 'hello and welcome, all of you, to the one and only demo?', 'x']) assert.equal(written(respell(w, text)), text)
})

test('taken out or only written another way?', () => {
  const w = W([['I', 0, 1], ['um', 1, 2], ['really', 2, 3], ['love', 3, 4], ['peppers', 4, 6], ['a', 6, 7], ['lot', 7, 8]])
  assert.deepEqual(takenOut(w, 'I really love peppers a lot'), [])
  assert.deepEqual(takenOut(w, 'I really love papyrus a lot!'), [])
  assert.deepEqual(takenOut(w, 'I love peppers a lot'), [2])
  assert.deepEqual(takenOut(w, 'I love papyrus'), [2, 5, 6])
  assert.deepEqual(takenOut(w, 'I really do love peppers a lot'), [])
  assert.deepEqual(takenOut(w, ''), [0, 2, 3, 4, 5, 6])
  assert.deepEqual(takenOut(W([['after', 0, 1], ['noon', 1, 2], ['tea', 2, 3]]), 'afternoon tea'), [])
  assert.deepEqual(takenOut(W([['its', 0, 1], ['Tuesday', 1, 2], ['Tuesday', 2, 3]]), "it's Thursday"), [2])
})

test('which language: the engine is only believed when it is sure of one that can be chosen; else it is the computer’s', () => {
  const pick = (language: string, sure: number, ...computer: string[]): string => pickLanguage({ language, sure }, computer)
  // English with an accent, as measured: “Latin”
  assert.equal(pick('la', 0.76, 'en-ZA'), 'en')
  assert.equal(pick('la', 0.56, 'de-DE', 'en-US'), 'de')
  assert.equal(pick('en', 0.5, 'en-ZA'), 'en')
  // other languages on an English computer, as measured (the least sure of three pieces of each)
  for (const [l, p] of [['af', 0.88], ['hi', 0.7], ['uk', 0.69], ['sw', 0.88], ['pt', 0.95], ['de', 0.98]] as const) assert.equal(pick(l, p, 'en-US'), l)
  // Zulu, which it doesn’t know
  assert.equal(pick('sw', 0.58, 'en-ZA'), 'en')
  // not sure, but the computer is set to it as well
  assert.equal(pick('af', 0.4, 'en-ZA', 'af-ZA'), 'af')
  // nothing to go by
  assert.equal(pickLanguage(null, ['xh-ZA']), 'en')
  assert.equal(pickLanguage(null, []), 'en')
  assert.equal(pickLanguage(null, ['fr_CA']), 'fr')
  assert.equal(languageName('af'), 'Afrikaans')
  assert.equal(languageName('la') + languageName('auto') + languageName(''), '')
})

test('the part in which most is said is found, also after a long silence', () => {
  const pcm = new Int16Array(16000 * 100)
  for (let i = 62 * 16000; i < 90 * 16000; i++) pcm[i] = (i * 7919) % 9000
  for (let i = 5 * 16000; i < 7 * 16000; i++) pcm[i] = (i * 7919) % 9000
  const [a, b] = busiest(pcm, 30)
  assert.ok(b - a === 30 * 16000 && a >= 59 * 16000 && a <= 62 * 16000, `${a / 16000}–${b / 16000}`)
  assert.deepEqual(busiest(pcm.subarray(0, 16000 * 20), 30), [0, 16000 * 20])
})
