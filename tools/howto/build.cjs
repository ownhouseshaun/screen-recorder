'use strict'
// Puts the pictures and sounds of all lanes into the app: node tools/howto/build.cjs <folder of the lanes>. Writes src/shared/howto-pictures.ts and src/renderer/howto/.
// With "some" after it only the tasks that are in the folder are made anew, and all the others stay as they are.
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { spawnSync } = require('node:child_process')
const ROOT = path.resolve(__dirname, '../..')
const FFMPEG = require('../../scripts/ffmpeg.cjs')
const from = path.resolve(process.argv[2])
const to = path.join(ROOT, 'src/renderer/howto')
const read = (n) => JSON.parse(fs.readFileSync(path.join(from, `${n}.json`), 'utf8'))
const some = process.argv[3] === 'some'
const all = {}
for (const f of fs.readdirSync(from).filter((x) => /\.json$/.test(x) && !/-sound/.test(x))) all[f.slice(0, -5)] = read(f.slice(0, -5))
// two tasks end in the editor, of which there is a picture already
const whole = [0, 0, 100, 100]
const was = some ? require('../../src/shared/howto-pictures.ts') : null
if (!some) {
  all.record.push({ file: 'ums-1', see: [whole] })
  all.zoom.push({ ...all['zoom-done'][0] })
  delete all['zoom-done']
  fs.rmSync(to, { recursive: true, force: true })
} else {
  // (the files of the old pictures go, unless another task shows them too)
  const kept = new Set(Object.entries(was.PICTURES).filter(([n]) => !all[n]).flatMap(([, s]) => s.map((x) => x.file)))
  for (const n of Object.keys(all)) for (const x of was.PICTURES[n] ?? []) if (!kept.has(x.file)) fs.rmSync(path.join(to, `${x.file}.webp`), { force: true })
}
fs.mkdirSync(to, { recursive: true })
const names = new Map()
const PICTURES = was ? Object.fromEntries(Object.entries(was.PICTURES).filter(([n]) => !all[n])) : {}
for (const [name, scenes] of Object.entries(all)) {
  PICTURES[name] = scenes.map((s) => {
    const data = fs.readFileSync(path.join(from, `${s.file}.webp`))
    const sum = crypto.createHash('sha256').update(data).digest('hex')
    if (!names.has(sum)) {
      names.set(sum, s.file)
      fs.writeFileSync(path.join(to, `${s.file}.webp`), data)
    }
    // the part that has to be in sight: everything it is about, in one frame
    const all = [...s.see, ...(s.at ? [s.at] : []), ...(s.to ? [s.to] : [])]
    const l = Math.max(0, Math.min(...all.map((r) => r[0]))), t = Math.max(0, Math.min(...all.map((r) => r[1])))
    const r = Math.min(100, Math.max(...all.map((r) => r[0] + r[2]))), b = Math.min(100, Math.max(...all.map((r) => r[1] + r[3])))
    return { file: names.get(sum), see: [l, t, r - l, b - t].map((v) => Math.round(v * 100) / 100), ...(s.at ? { at: s.at } : {}), ...(s.to ? { to: s.to } : {}) }
  })
}

/** How loud it is in each of 260 parts of a sound, 0–1. */
function peaks(file, full) {
  const raw = spawnSync(FFMPEG, ['-v', 'error', '-i', file, '-ac', '1', '-ar', '8000', '-f', 's16le', '-'], { maxBuffer: 1 << 28 }).stdout
  const x = new Int16Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + (raw.length & ~1)))
  const n = 260, k = Math.floor(x.length / n)
  const p = Array.from({ length: n }, (_, i) => { let e = 0; for (let j = i * k; j < (i + 1) * k; j++) e += x[j] * x[j]; return Math.sqrt(e / k) })
  const top = full ?? [...p].sort((a, b) => a - b)[Math.floor(n * 0.98)]
  return { length: Math.round(x.length / 80) / 100, top, peaks: p.map((v) => Math.round(Math.min(1, v / top) * 100) / 100) }
}
const SOUNDS = was ? was.SOUNDS : {}
for (const n of was ? [] : ['ums', 'noise']) {
  const files = ['before', 'after'].map((w) => path.join(from, `${n}-${w}.mp3`))
  files.forEach((f) => fs.copyFileSync(f, path.join(to, path.basename(f))))
  const a = peaks(files[0])
  SOUNDS[n] = { length: a.length, before: a.peaks, ...(n === 'noise' ? { after: peaks(files[1], a.top).peaks } : {}) }
}
if (!was) {
  const { words, clips } = read('ums-sound')
  Object.assign(SOUNDS.ums, { words: words.map(([w, a, b, um]) => [w, a, b, ...(um ? [1] : [])]), kept: clips.map((c) => c.map((v) => Math.round(v * 1000) / 1000)) })
}

fs.writeFileSync(path.join(ROOT, 'src/shared/howto-pictures.ts'), `// Made by tools/howto (see its README): don't change it by hand.

/** A place in a picture, in per cent of it: x, y, width, height. */
export type Place = [number, number, number, number]
/** One picture of a lesson: its file, where to click (or to start dragging), where to drag it, and what has to be in sight. */
export interface Picture { file: string; see: Place; at?: Place; to?: Place }
export interface Sound {
  /** Seconds. */
  length: number
  /** How loud it is, 0-1, from the beginning to the end. */
  before: number[]
  after?: number[]
  /** The words with their times; 1: an "um". */
  words?: Array<[string, number, number, 1?]>
  /** The pieces that are kept: where each begins, and how long it is. */
  kept?: Array<[number, number]>
}

/** Width and height of every picture, as it is laid out. */
export const SIZE = { width: 1360, height: 920 }

export const PICTURES: Record<string, Picture[]> = {
${Object.entries(PICTURES).sort(([a], [b]) => (a < b ? -1 : 1)).map(([n, s]) => `  ${/-/.test(n) ? `'${n}'` : n}: [\n${s.map((x) => `    ${JSON.stringify(x).replace(/"(\w+)":/g, ' $1: ').replace(/"/g, "'").replace(/^\{ /, '{ ').replace(/,(?=[ \d-])/g, ', ').replace(/,  /g, ', ').replace(/:  /g, ': ').replace(/\}$/, ' }')}`).join(',\n')}\n  ]`).join(',\n')}
}

export const SOUNDS: Record<'ums' | 'noise', Sound> = ${JSON.stringify(SOUNDS)}
`)
const size = fs.readdirSync(to).reduce((n, f) => n + fs.statSync(path.join(to, f)).size, 0)
console.log(`${Object.keys(PICTURES).length} lessons, ${names.size} pictures, ${(size / 1e6).toFixed(1)} MB`)
