import { SOUNDS } from './hear.ts'

/** How English words are said: the CMU dictionary for the words in it, numbers written out, and letter by letter for anything else. */

const NR = new Map(SOUNDS.map((s, i) => [s, i]))
const nr = (s: string): number[] => s.split(' ').map((x) => NR.get(x)!)

/** An "um" can be all of these. */
const UMS = ['AH', 'AH M', 'ER', 'M', 'AA M', 'AA', 'EH'].map(nr)
const LETTERS = Object.fromEntries('abcdefghijklmnopqrstuvwxyz'.split('').map((c, i) => [c, nr('AE B K D EH F G HH IH JH K L M N AA P K R S T AH V W K Y Z'.split(' ')[i])[0]]))
const R = nr('R')[0]
const VOWELS = new Set(nr('AA AE AH AO AW AY EH ER EY IH IY OW OY UH UW'))
/** Letters that are said together. */
const PAIRS: Array<[string, string]> = [['tch', 'CH'], ['sch', 'S K'], ['ch', 'CH'], ['sh', 'SH'], ['th', 'TH'], ['ph', 'F'], ['ck', 'K'], ['ng', 'NG'], ['qu', 'K W'], ['oo', 'UW'], ['ee', 'IY'], ['ea', 'IY'], ['ou', 'AW'], ['ow', 'OW'], ['ai', 'EY'], ['ay', 'EY'], ['oa', 'OW'], ['oi', 'OY'], ['oy', 'OY'], ['au', 'AO'], ['aw', 'AO'], ['er', 'ER'], ['ir', 'ER'], ['ur', 'ER'], ['wh', 'W'], ['kn', 'N'], ['wr', 'R']]
const ONES = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ')
const TENS = '  twenty thirty forty fifty sixty seventy eighty ninety'.split(' ')
const SIGNS: Record<string, string> = { '%': 'percent', '&': 'and', '+': 'plus', $: 'dollars', '€': 'euros', '£': 'pounds', '=': 'equals', '@': 'at' }

/** A number the way it is said: "95" → ninety five, "2026" → twenty twenty six. */
export function numberWords(n: number): string[] {
  if (n < 20) return [ONES[n]]
  if (n < 100) return [TENS[Math.floor(n / 10)], ...(n % 10 ? [ONES[n % 10]] : [])]
  if (n < 1000) return [ONES[Math.floor(n / 100)], 'hundred', ...(n % 100 ? numberWords(n % 100) : [])]
  if (n >= 1100 && n < 2100 && n % 1000 >= 10 && n % 100) return [...numberWords(Math.floor(n / 100)), ...(n % 100 < 10 ? ['oh'] : []), ...numberWords(n % 100)]
  if (n < 1e6) return [...numberWords(Math.floor(n / 1000)), 'thousand', ...(n % 1000 ? numberWords(n % 1000) : [])]
  return [...String(n)].map((d) => ONES[Number(d)])
}

export class Sayings {
  private readonly known = new Map<string, number[][]>()

  /** `text`: the dictionary, a word a line and then its sounds ("because B IH K AH Z"); a word can be there more than once. */
  constructor(text: string) {
    for (const line of text.split('\n')) {
      const at = line.indexOf(' ')
      if (at < 1) continue
      const how = Array.from(line.slice(at + 1).trim(), (c) => c.charCodeAt(0) - 48)
      const word = line.slice(0, at)
      const all = this.known.get(word)
      if (all) all.push(how)
      else this.known.set(word, [how])
    }
  }

  /** The ways a word can be said, as numbers of SOUNDS. */
  of(word: string, um: boolean): number[][] {
    if (um) return UMS
    const w = word.toLowerCase().replace(/[’‘]/g, "'")
    const parts = w.match(/[a-z']+|\d+(?:[.,]\d+)*|[%&+$€£=@]/g) ?? []
    // most words are just one part; "real-easy", "$500" and "3.5" are several, one after the other
    let ways: number[][] = [[]]
    for (const p of parts.slice(0, 12)) {
      const next = this.part(p)
      if (next.length) ways = ways.flatMap((a) => next.map((b) => [...a, ...b])).slice(0, 6)
    }
    ways = ways.filter((x) => x.length)
    // (many people don't say the r in "hard" or "for")
    const soft = ways.flatMap((x) => {
      const y = x.filter((v, i) => !(v === R && i > 0 && VOWELS.has(x[i - 1]) && !VOWELS.has(x[i + 1])))
      return y.length < x.length && y.length ? [y] : []
    })
    return ways.length ? [...ways, ...soft].slice(0, 8) : [[LETTERS.a]]
  }

  private part(p: string): number[][] {
    if (SIGNS[p]) return this.known.get(SIGNS[p]) ?? []
    if (/^\d/.test(p)) {
      const [whole, after] = p.replace(/,(?=\d{3}(?!\d))/g, '').split(/[.,]/)
      const words = [...(whole.length > 6 || (whole.length > 1 && whole[0] === '0') ? [...whole].map((d) => ONES[Number(d)]) : numberWords(Number(whole))), ...(after ? ['point', ...[...after].map((d) => ONES[Number(d)])] : [])]
      return [words.flatMap((x) => this.known.get(x)?.[0] ?? this.spell(x))]
    }
    const w = p.replace(/^'+(?=[a-z]{3})|'+$/g, '') || p
    const got = this.known.get(w) ?? this.known.get(p)
    if (got) return got.slice(0, 4)
    if (w.endsWith("'s") && this.known.has(w.slice(0, -2))) return this.known.get(w.slice(0, -2))!.slice(0, 2).map((x) => [...x, ...nr('Z')])
    if (/s$/.test(w) && this.known.has(w.slice(0, -1))) return this.known.get(w.slice(0, -1))!.slice(0, 2).map((x) => [...x, ...nr('Z')])
    const letters = w.replace(/[^a-z]/g, '')
    return letters ? [this.spell(letters)] : []
  }

  private spell(w: string): number[] {
    const out: number[] = []
    for (let i = 0; i < w.length; ) {
      const pair = PAIRS.find(([x]) => w.startsWith(x, i))
      if (pair) {
        out.push(...nr(pair[1]))
        i += pair[0].length
        continue
      }
      // (a double letter is said once, and an e at the end not at all)
      if (w[i] !== w[i - 1] && !(w[i] === 'e' && i === w.length - 1 && w.length > 2) && w[i] in LETTERS) out.push(LETTERS[w[i]])
      i++
    }
    return out.length ? out : [LETTERS.a]
  }
}
