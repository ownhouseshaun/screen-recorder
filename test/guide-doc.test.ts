import { test } from 'node:test'
import assert from 'node:assert/strict'
import { inflateRawSync, crc32 } from 'node:zlib'
import { guideDocx, guideHtml, type GuideDoc } from '../src/main/guide-doc.ts'

const jpeg = Buffer.from('/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/yQALCAABAAEBAREA/8wABgAQEAX/2gAIAQEAAD8A0s8g/9k=', 'base64')
const doc: GuideDoc = {
  title: 'How to <save> & "share"', intro: 'First line\nsecond line', steps: [
    { text: 'Click “Save”.', jpeg, width: 960, height: 600 }, { text: '<script>alert(1)</script>\n\nA second part \u0007with a bell', jpeg, width: 500, height: 2000 }
  ]
}

/** Reads a zip the way a program does: from the list at its end. */
function unzip(b: Buffer): Record<string, Buffer> {
  const end = b.length - 22
  assert.equal(b.readUInt32LE(end), 0x06054b50)
  const out: Record<string, Buffer> = {}
  let at = b.readUInt32LE(end + 16)
  for (let i = 0; i < b.readUInt16LE(end + 10); i++) {
    assert.equal(b.readUInt32LE(at), 0x02014b50)
    const [method, crc, packed, size, n] = [b.readUInt16LE(at + 10), b.readUInt32LE(at + 16), b.readUInt32LE(at + 20), b.readUInt32LE(at + 24), b.readUInt16LE(at + 28)]
    const local = b.readUInt32LE(at + 42)
    const name = b.subarray(at + 46, at + 46 + n).toString('utf8')
    assert.equal(b.subarray(local + 30, local + 30 + n).toString('utf8'), name)
    const data = b.subarray(local + 30 + n, local + 30 + n + packed)
    const raw = method ? inflateRawSync(data) : data
    assert.equal(raw.length, size)
    assert.equal(crc32(raw) >>> 0, crc)
    out[name] = Buffer.from(raw)
    at += 46 + n
  }
  return out
}

/** Every tag closed in the right order. */
function wellFormed(text: string): void {
  const open: string[] = []
  for (const m of text.matchAll(/<(\/?)([\w:]+)([^<>]*?)(\/?)>/g)) {
    if (m[1]) assert.equal(open.pop(), m[2])
    else if (!m[4]) open.push(m[2])
  }
  assert.deepEqual(open, [])
}

test('the Word file is a sound zip with sound XML, its pictures, and nothing of the text is taken for code', () => {
  const f = unzip(guideDocx(doc))
  assert.deepEqual(Object.keys(f).sort(), ['[Content_Types].xml', '_rels/.rels', 'docProps/core.xml', 'word/_rels/document.xml.rels', 'word/document.xml', 'word/media/step1.jpg', 'word/media/step2.jpg', 'word/numbering.xml', 'word/styles.xml'])
  for (const [name, data] of Object.entries(f)) if (!name.endsWith('.jpg')) wellFormed(data.toString('utf8').replace(/<\?xml[^>]*\?>/, ''))
  const words = f['word/document.xml'].toString('utf8')
  assert.ok(words.includes('How to &lt;save&gt; &amp; &quot;share&quot;') && words.includes('&lt;script&gt;') && !words.includes('<script') && !words.includes('\u0007'))
  assert.deepEqual(f['word/media/step1.jpg'], jpeg)
  // a tall picture is made to fit on the page
  const sizes = [...words.matchAll(/<wp:extent cx="(\d+)" cy="(\d+)"/g)].map((m) => [Number(m[1]) / 360000, Number(m[2]) / 360000])
  assert.ok(sizes.every(([w, h]) => w <= 15.01 && h <= 12.01), JSON.stringify(sizes))
  assert.ok(Math.abs(sizes[0][0] / sizes[0][1] - 1.6) < 0.01)
})

test('the web page has everything in it, asks for nothing from anywhere, and has no code', () => {
  const page = guideHtml(doc)
  assert.ok(!/<script/i.test(page) && page.includes('&lt;script&gt;'))
  assert.equal(page.match(/src="data:image\/jpeg;base64,/g)?.length, 2)
  assert.ok(!/(src|href)="(?!data:)/.test(page) && !/url\(/.test(page))
  assert.match(page, /<title>How to &lt;save&gt; &amp; &quot;share&quot;<\/title>/)
  assert.match(page, /First line<br>second line/)
})
