import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

const read = (f: string): string => readFileSync(join(import.meta.dirname, '..', f), 'utf8').replace(/\r/g, '')
const page = read('store/listing.md')
/** What stands under a heading. */
const part = (title: string): string => {
  const at = page.indexOf(`\n## ${title}`)
  assert.ok(at >= 0, title)
  const from = page.indexOf('\n', at + 1) + 1
  const to = page.indexOf('\n## ', from)
  return page.slice(from, to < 0 ? undefined : to).trim()
}

test('the page in the Store keeps to Microsoft’s limits', () => {
  assert.ok(part('Short description').length <= 270, `short: ${part('Short description').length}`)
  assert.ok(part('Description').length <= 10000)
  const features = part('Features').split('\n')
  assert.ok(features.length <= 20 && features.every((f) => f.length <= 200 && !/^[•*-]/.test(f)))
  const terms = part('Search terms').split('\n')
  assert.ok(terms.length <= 7 && new Set(terms).size === terms.length)
  assert.ok(terms.every((t) => !/free|cheap|price|sale|discount/i.test(t)), 'no words about the price')
  const pictures = [...part('Pictures').matchAll(/^\| (\d+-[\w-]+\.png) \| (.+) \|$/gm)]
  assert.ok(pictures.length >= 4 && pictures.length <= 10 && pictures.every((p) => p[2].length <= 200))
  for (const [, file] of pictures) {
    const f = join(import.meta.dirname, '../store/images', file)
    assert.ok(existsSync(f), file)
    const b = readFileSync(f)
    assert.equal(b.toString('latin1', 1, 4), 'PNG', `${file} is a real PNG`)
    assert.ok(b.readUInt32BE(16) >= 1366 && b.readUInt32BE(20) >= 768 && b.readUInt32BE(16) <= 3840 && b.length < 50e6, `${file}: ${b.readUInt32BE(16)}×${b.readUInt32BE(20)}`)
  }
})

test('what Microsoft wants to be told is told', () => {
  // (policy 11.16 and 10.2.4: at the beginning of the description)
  const start = part('Description').slice(0, 700)
  assert.match(start, /generative AI/)
  assert.match(start, /downloads a speech model/)
  // (policy 10.8: how the trial works, and that projects can't be opened when it is over)
  assert.match(part('Description').slice(0, 1300), /15 days.*After that Screen Snap opens again when you have bought it.*only open them again after buying/s)
  assert.match(part('Properties'), /generative AI features:\*\* yes/)
  const privacy = read('store/privacy-policy.md')
  for (const w of ['Microphone', 'Camera', 'huggingface.co', 'github.com', 'Anthropic', 'OpenAI', 'OpenRouter', 'Last updated']) assert.ok(privacy.includes(w), `privacy policy: ${w}`)
})
