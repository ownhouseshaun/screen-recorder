/** A word as it is heard in a sound file: from and to in seconds of the file. */
export interface Word {
  w: string
  a: number
  b: number
  /** An "um" or "uh": shown in the list, never in captions or files. */
  um?: true
  /** Taken out of the transcript only: it is still said (so that is no pause), but it isn't shown or written anywhere. */
  off?: true
  /** Said by a TV or somebody else, and taken out of the sound with the background noise: as long as that is so it isn't there for anybody. */
  tv?: true
}

/** Is it shown in the list? (Not what was taken out of the transcript, nor what can't be heard any more.) */
export const isListed = (x: Pick<Word, 'off' | 'tv'>): boolean => !x.off && !x.tv

/** Is this a word that is written? ("Ums" are not, nor is what was taken out of the transcript.) */
export const isWritten = (x: Pick<Word, 'um' | 'off' | 'tv'>): boolean => !x.um && isListed(x)

const bare = (w: string): string => w.toLowerCase().replace(/[^\p{L}\p{N}']+/gu, '')
/** Sounds that say nothing (English, and how German, French, Dutch, Afrikaans and Spanish write theirs). "Oh", "ah" and "mm-hmm" say something. */
const UMS = new Set(['um', 'umm', 'ummm', 'uh', 'uhh', 'uhhh', 'uhm', 'uhmm', 'erm', 'ehm', 'hm', 'hmm', 'hmmm', 'äh', 'ähm', 'öh', 'öhm', 'euh', 'heu', 'eeh', 'eh'])
export const isUm = (w: string): boolean => UMS.has(bare(w))

/** What the engine says about a piece of a word: its text (bytes as characters 0–255) and the moment it is sure about, in seconds. */
export interface Token {
  bytes: string
  at: number
}

/** A word with the moments the engine gives for its first and its last part, and how many letters the first part has. */
export interface Heard {
  w: string
  first: number
  last: number
  lead: number
}

const decode = (bytes: string): string => new TextDecoder().decode(Uint8Array.from(bytes, (c) => c.charCodeAt(0)))
/** Writing without spaces between words (Chinese, Japanese, Thai…): every sign counts as a word. */
const NO_SPACES = /[\u0e00-\u0eff\u1000-\u109f\u1780-\u17ff\u3040-\u30ff\u3400-\u9fff]/

/** Puts the engine's pieces together to words. A letter can be cut in two between pieces, so they are joined as bytes first. */
export function heardWords(tokens: Token[]): Heard[] {
  const out: Heard[] = []
  let bytes = ''
  let times: number[] = []
  let lead = 0
  const done = (): void => {
    const w = decode(bytes).trim()
    if (w) {
      if (!/[\p{L}\p{N}]/u.test(w) && out.length) out[out.length - 1].w += w // punctuation on its own belongs to the word before
      else out.push({ w, first: times[0], last: times[times.length - 1], lead })
    }
    bytes = ''
    times = []
    lead = 0
  }
  for (const t of tokens) {
    if (t.bytes.startsWith(' ') || (bytes && NO_SPACES.test(decode(bytes)) && !decode(bytes).includes('\ufffd'))) done()
    bytes += t.bytes
    // (a comma or full stop has a moment of its own, in the quiet after the word)
    if (/[^\s\p{P}]/u.test(decode(t.bytes)) || !times.length) times.push(t.at)
    if (times.length === 1 && !lead) lead = bare(decode(t.bytes)).length
  }
  done()
  return out
}

/** How loud the sound is in every hundredth of a second (dB; only differences matter). `pcm`: 16 000 samples a second. */
export function loudness(pcm: Int16Array): Float32Array {
  const n = Math.floor(pcm.length / 160)
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    let e = 0
    for (let k = i * 160; k < (i + 1) * 160; k++) e += pcm[k] * pcm[k]
    out[i] = 10 * Math.log10(e / 160 + 1)
  }
  return out
}

/** What the noise remover closes becomes 30 dB softer or more; what it leaves, 1 or 2. */
const GONE = 12

/** Which of these words (from, to in seconds) can't be heard any more after the sound was cleaned. `before`, `after`: how loud both sounds are (loudness). */
export function silenced(words: Array<[number, number]>, before: Float32Array, after: Float32Array): Array<[number, number]> {
  const mean = (db: Float32Array, a: number, b: number): number => {
    const part = db.subarray(Math.max(0, Math.floor(a * 100)), Math.max(1, Math.ceil(b * 100)))
    return part.length ? 10 * Math.log10(part.reduce((s, v) => s + 10 ** (v / 10), 0) / part.length) : 0
  }
  return words.filter(([a, b]) => mean(before, a, b) - mean(after, a, b) > GONE)
}

/** Quiet = this much below how loud the speech round it is. */
const BELOW = 30
/** A quiet stretch this long (hundredths of a second) is a pause; a shorter one is part of speaking (before a t or k, say). */
const PAUSE = 9
/** This much quieter than on both sides (dB): there one sound ends and another begins. */
const DIP = 8
/** An "um" reaches no further than this from its moment (seconds); a quiet of this many hundredths of a second ends it. */
const UM_REACH = 1.8
const BREATH = 14
/** A place a hundredth of a second further from where the border should be has to be this much quieter to be taken (dB). */
const NEAR = 0.6
/** How far round the estimate the quietest moment is looked for (seconds). */
const ROUND = 0.03

/** How loud speech is, for every five seconds (dB). */
const speechLevel = (db: Float32Array): number[] => {
  const out: number[] = []
  for (let i = 0; i < db.length; i += 500) out.push([...db.slice(Math.max(0, i - 500), i + 1000)].sort((x, y) => x - y).at(-1 - Math.floor(Math.min(1500, db.length) * 0.05)) ?? 0)
  return out
}

/** In what was taken for silence, sound that is this much louder than the silence is not silence (dB). */
const ABOVE = 6

/** An "um" can be said in two goes ("uh… m") with this much in between, and what is left of it reaches no further than this (hundredths of a second). */
const GOES = 6
const REST = 60

/**
 * The last touch for words that were laid over the sounds: sound that goes on right after an "um" (the soft end of a long "ummm"), or comes right before one
 * (it was said in two goes), is part of it and not of the silence next to it. (Ordinary words are better left as they are: a breath next to one is not the word.)
 */
function settle(out: Word[], db: Float32Array): Word[] {
  const loud = speechLevel(db)
  const f = (t: number): number => Math.max(0, Math.min(db.length, Math.round(t * 100)))
  // (how loud the silence is there: what is next to the "um" can be sound from beginning to end, so it goes by the three seconds round it)
  const level = (a: number, b: number): number => {
    const v = db.slice(Math.max(0, a - 150), b + 150).sort()
    return Math.max((v[Math.floor(v.length * 0.12)] ?? 0) + ABOVE, (loud[Math.floor(a / 500)] ?? 0) - BELOW)
  }
  /** How far the sound goes on from `from` towards `to`. */
  const goesOn = (from: number, to: number, most: number): number => {
    const by = to > from ? 1 : -1
    let end = from
    for (let k = from; k !== to && Math.abs(k - from) < REST && Math.abs(k - end) <= GOES; k += by) if (db[by > 0 ? k : k - 1] > most) end = k + by
    return end
  }
  for (let i = -1; i < out.length; i++) {
    const [lo, hi] = [i < 0 ? 0 : f(out[i].b), i + 1 < out.length ? f(out[i + 1].a) : db.length]
    if (hi - lo < 4) continue
    const most = level(lo, hi)
    const end = out[i]?.um ? goesOn(lo, hi, most) : lo
    if (end > lo) out[i].b = end / 100
    if (out[i + 1]?.um && end < hi) out[i + 1].a = Math.min(out[i + 1].a, goesOn(hi, end, most) / 100)
  }
  return inOrder(out)
}

/** Always in order, and never without any length. */
function inOrder(out: Word[]): Word[] {
  let at = 0
  for (const w of out) {
    w.a = Math.max(at, w.a)
    w.b = Math.max(w.a + 0.02, w.b)
    at = w.b
  }
  return out.map((w) => ({ ...w, a: Math.round(w.a * 1000) / 1000, b: Math.round(w.b * 1000) / 1000 }))
}

/**
 * Where the words begin and end. The moment the engine gives is where a word (or a part of it) ends, give or take a few hundredths of a second
 * (measured against another speech model). So the border between two words is just after the moment of the first, and as long before the moment
 * of the next as its first part takes to say (by its letters); there it is the quietest moment. If there is a pause between them, all of it is.
 */
export function timeWords(given: Heard[], db: Float32Array, laid?: Array<{ a: number; b: number } | null>): Word[] {
  const len = db.length / 100
  if (laid?.length === given.length && laid.some(Boolean)) {
    // Laid over the sounds they are far more exact than by anything that follows here; that is only for words that could not be placed.
    const rest = laid.every(Boolean) ? [] : timeWords(given, db)
    return settle(given.map(({ w }, i) => ({ w, a: (laid[i] ?? rest[i]).a, b: (laid[i] ?? rest[i]).b, ...(isUm(w) ? { um: true as const } : {}) })), db)
  }
  const f = (t: number): number => Math.min(db.length - 1, Math.max(0, Math.round(t * 100)))
  const loud = speechLevel(db)
  const quiet = (i: number): boolean => db[i] < (loud[Math.floor(i / 500)] ?? 0) - BELOW
  /** The longest pause in [lo, hi): [from, to) in seconds. */
  const pause = (lo: number, hi: number): [number, number] | null => {
    let best: [number, number] | null = null
    for (let i = lo; i < hi; i++) {
      if (!quiet(i)) continue
      let j = i
      while (j < hi && quiet(j)) j++
      if (j - i >= PAUSE && (!best || j - i > best[1] - best[0])) best = [i, j]
      i = j
    }
    return best && [best[0] / 100, best[1] / 100]
  }
  /** The quietest moment in [lo, hi], and rather one near `want`. */
  const lowest = (lo: number, hi: number, want: number): number => {
    let best = lo
    let least = Infinity
    for (let i = lo; i <= hi; i++) {
      const v = ((db[i - 1] ?? db[i]) + 2 * db[i] + (db[i + 1] ?? db[i])) / 4 + Math.abs(i - want) * NEAR
      if (v < least) [best, least] = [i, v]
    }
    return (best + 0.5) / 100
  }
  // Now and then the engine gives several words in a row the same moment (that of the last one). They share the speech since the word before, by their length.
  const heard = given.map((h) => ({ ...h }))
  for (let i = 1; i < heard.length; i++) {
    let j = i
    while (j + 1 < heard.length && heard[j + 1].last - heard[i].last < 0.03) j++
    if (j === i) continue
    const speech: number[] = []
    for (let k = f(heard[i - 1].last + 0.03); k <= f(heard[j].last); k++) if (!quiet(k)) speech.push(k / 100)
    const size = heard.slice(i, j + 1).map((h) => bare(h.w).length + 1)
    const all = size.reduce((a, b) => a + b, 0)
    let done = 0
    for (let k = i; k <= j && speech.length; k++) {
      const from = done
      done += size[k - i]
      heard[k].last = speech[Math.min(speech.length - 1, Math.round((done / all) * (speech.length - 1)))]
      heard[k].first = Math.min(heard[k].last, speech[Math.round((from / all) * (speech.length - 1))] + 0.03 + 0.03 * Math.min(8, heard[k].lead))
    }
    i = j
  }
  const soft = (i: number): number => ((db[i - 1] ?? db[i]) + 2 * db[i] + (db[i + 1] ?? db[i])) / 4
  /** A clear dip in the sound in [lo, hi]: louder again on both sides. Null when it goes on evenly. */
  const dip = (lo: number, hi: number): number | null => {
    let best = lo
    for (let i = lo; i <= hi; i++) if (soft(i) < soft(best)) best = i
    const top = (a: number, b: number): number => {
      let most = -Infinity
      for (let i = Math.max(1, a); i <= Math.min(db.length - 2, b); i++) most = Math.max(most, soft(i))
      return most
    }
    return top(lo - 6, best) - soft(best) >= DIP && top(best, hi + 8) - soft(best) >= DIP ? (best + 0.5) / 100 : null
  }
  const out: Word[] = heard.map(({ w }) => ({ w, a: 0, b: 0, ...(isUm(w) ? { um: true as const } : {}) }))
  heard.forEach((h, i) => {
    const next = heard[i + 1]
    if (!i) {
      const p = pause(f(h.first - 1), f(h.first - 0.04))
      out[0].a = p ? p[1] : Math.max(0, h.first - 0.3)
    }
    if (!next) {
      const p = pause(f(h.last - 0.08), f(h.last + 1.2))
      out[i].b = p ? p[0] : Math.min(len, h.last + 0.12)
      return
    }
    const p = pause(f(h.last - 0.12), f(Math.max(h.last, next.first - 0.05)))
    const left = h.last + 0.05
    const right = next.first - 0.055 - 0.03 * Math.min(8, next.lead)
    // (the moment of an "um" is where it is recognised, near its beginning, and it can go on for a second or more: until the next word begins)
    // (a word that glides into an "um": rather a little early, or a bit of the "um" stays stuck to it)
    const want = out[i].um && !out[i + 1].um ? Math.max(left, right) : out[i + 1].um && !out[i].um ? h.last + 0.04 : left * 0.65 + right * 0.35
    const round = out[i].um ? ROUND * 3 : ROUND // (how long the first part of the next word takes is all there is to go by there)
    const glide = !p && out[i + 1].um && !out[i].um ? dip(f(h.last), f(Math.min(h.last + 0.32, Math.max(left, right) + 0.03))) : null
    out[i].b = p ? p[0] : (glide ?? lowest(f(want - round), f(want + round), f(want)))
    out[i + 1].a = p ? p[1] : out[i].b
  })
  // An "um" is all of the sound round its moment that isn't part of the words next to it: drawn out, or in two goes with hardly a pause between.
  out.forEach((w, i) => {
    if (!w.um) return
    const [from, to] = [f(Math.max(out[i - 1]?.b ?? 0, heard[i].last - UM_REACH)), f(Math.min(out[i + 1]?.a ?? len, heard[i].last + UM_REACH))]
    /** The end of the sound that goes on from the moment, in steps of `by`. */
    const edge = (by: 1 | -1): number => {
      let last = f(heard[i].last)
      for (let k = last; by > 0 ? k <= to : k >= from; k += by) {
        if (!quiet(k)) last = k
        else if (Math.abs(k - last) > BREATH) break
      }
      return last
    }
    const [a, b] = [edge(-1) / 100, (edge(1) + 1) / 100]
    if (b - a >= 0.08) [w.a, w.b] = [a, b]
  })
  return inOrder(out)
}

/** The words as they are written: without the "ums", and with the commas, full stops and capitals that belong there then. */
export function written(words: Array<Pick<Word, 'w' | 'um' | 'off' | 'tv'>>): string {
  const out: string[] = []
  let capital = false
  for (const x of words) {
    if (x.tv) continue
    if (!isWritten(x)) {
      const end = /[.?!…]+["”’)]*$/.exec(x.w)?.[0]
      const last = out.length - 1
      if (end && last >= 0 && !/[.?!…]["”’)]*$/.test(out[last])) out[last] = out[last].replace(/[,;:–-]*$/, '') + end
      if (/^\p{Lu}/u.test(x.w)) capital = true
      continue
    }
    out.push(capital ? x.w.replace(/^\p{Ll}/u, (c) => c.toUpperCase()) : x.w)
    capital = false
  }
  return out.join(NO_SPACES.test(out[0] ?? '') ? '' : ' ').trim()
}

/** How two texts go together, word by word: stretches that are the same (`same`), and stretches in between, of which either side can be empty. */
function compare(old: string[], next: string[]): Array<{ same: boolean; i: [number, number]; j: [number, number] }> {
  const [n, m] = [old.length, next.length]
  const [a, b] = [old.map(bare), next.map(bare)]
  // the longest common part, from the back
  const best = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1))
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) best[i][j] = a[i] === b[j] ? best[i + 1][j + 1] + 1 : Math.max(best[i + 1][j], best[i][j + 1])
  const meet = (i: number, j: number): boolean => i < n && j < m && a[i] === b[j] && best[i][j] === best[i + 1][j + 1] + 1
  const out: ReturnType<typeof compare> = []
  let [i, j] = [0, 0]
  while (i < n || j < m) {
    const [i0, j0] = [i, j]
    const same = meet(i, j)
    while ((i < n || j < m) && meet(i, j) === same) {
      if (same) [i, j] = [i + 1, j + 1]
      else if (j >= m || (i < n && best[i + 1][j] >= best[i][j + 1])) i++
      else j++
    }
    out.push({ same, i: [i0, i], j: [j0, j] })
  }
  return out
}

/** How alike two words are: 1 = the same, 0 = nothing in common. */
function alike(a: string, b: string): number {
  if (!a.length || !b.length) return 0
  let row = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    row = next
  }
  return 1 - row[b.length] / Math.max(a.length, b.length)
}

/**
 * Words that were changed: which of the new ones each old one is now (null: it is gone). "peppers a lot" → "papyrus" loses "a lot", but "after noon" →
 * "afternoon" loses nothing: then there is no telling them apart, and the answer is null.
 */
function match(before: string[], after: string[]): Array<number | null> | null {
  if (after.length && (after.length >= before.length || alike(before.join(''), after.join('')) >= 0.6)) return null
  // every word that is there now stands for the old one it is most like, in order; the others are gone
  const [n, m] = [before.length, after.length]
  const best = Array.from({ length: n + 1 }, () => Array.from({ length: m + 1 }, () => -Infinity))
  for (let x = 0; x <= n; x++) best[x][m] = 0
  for (let x = n - 1; x >= 0; x--) for (let y = m - 1; y >= 0; y--) best[x][y] = Math.max(best[x + 1][y], alike(before[x], after[y]) + best[x + 1][y + 1])
  let y = 0
  return before.map((w, x) => (y < m && alike(w, after[y]) + best[x + 1][y + 1] >= best[x + 1][y] ? y++ : null))
}

/** Which words (by number) the person took out of a line, and not only wrote another way. "Ums" aren't in the text to begin with, so they don't count. */
export function takenOut(words: Word[], text: string): number[] {
  const now = respell(words, text)
  return words.flatMap((w, i) => (isWritten(w) && now.some((x) => x.off && x.a === w.a && x.b === w.b) ? [i] : []))
}

/**
 * The words after the person corrected how they are written: a word that is still there keeps its time, new ones share the time of what they replace, and
 * what was taken out is still said (`off`), until it is cut from the sound as well.
 */
export function respell(words: Word[], text: string): Word[] {
  const next = text.split(/\s+/).filter(Boolean)
  const old = words.filter(isWritten)
  const out: Word[] = []
  for (const { same, i, j } of compare(old.map((x) => x.w), next)) {
    const [was, fresh] = [old.slice(...i), next.slice(...j)]
    const pairs = same ? was.map((_, k) => k) : was.length ? match(was.map((x) => bare(x.w)), fresh.map(bare)) : null
    if (pairs) {
      // (without its full stop and capital: the text stays exactly as the person typed it)
      out.push(...was.map((x, k): Word => (pairs[k] === null ? { ...x, w: bare(x.w), off: true } : { ...x, w: fresh[pairs[k]!] })))
      continue
    }
    const a = was.length ? was[0].a : (out[out.length - 1]?.b ?? old[i[1]]?.a ?? 0)
    const b = was.length ? was[was.length - 1].b : Math.max(a, old[i[1]]?.a ?? a)
    const total = fresh.reduce((s, w) => s + w.length, 0)
    let at = a
    for (const w of fresh) {
      const to = at + ((b - a) * w.length) / total
      out.push({ w, a: at, b: to })
      at = to
    }
  }
  return [...out, ...words.filter((x) => !isWritten(x))].sort((x, y) => x.a - y.a || x.b - y.b)
}

/** The pause that is left where words are cut out: never longer than it was, and at most this (seconds). */
const LEFT = 0.3

/** What has to go from the sound file to be rid of the words `from`…`to` (by number): [seconds, seconds). `min`, `max`: how far the sound goes on, before the first word and after the last. */
export function cutOf(words: Word[], from: number, to: number, min = 0, max = Infinity): [number, number] {
  const before = words[from - 1]?.b
  const after = words[to + 1]?.a
  const lo = before === undefined || before < min ? null : before
  const hi = after === undefined || after > max ? null : after
  // at the very beginning or end the quiet there stays as it is
  if (lo === null || hi === null) return [lo === null ? words[from].a : lo + Math.min(LEFT / 2, words[from].a - lo), hi === null ? words[to].b : hi - Math.min(LEFT / 2, hi - words[to].b)]
  const [front, back] = [words[from].a - lo, hi - words[to].b]
  const keep = Math.min(LEFT, front + back)
  const tail = Math.min(back, Math.max(keep / 2, keep - front))
  return [lo + (keep - tail), hi - tail]
}
