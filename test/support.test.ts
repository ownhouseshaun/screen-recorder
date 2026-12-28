import assert from 'node:assert/strict'
import { test } from 'node:test'
import { reportMail } from '../src/shared/support.ts'

test('reporting an AI answer opens a message to the maker, with the version and nothing else', () => {
  const m = new URL(reportMail('1.2.3', 'help@example.com'))
  assert.equal(m.protocol, 'mailto:')
  assert.equal(m.pathname, 'help@example.com')
  assert.match(m.searchParams.get('body')!, /Screen Snap 1\.2\.3$/)
})

test('without an address there is nothing to report to, and an odd one cannot slip something else in', () => {
  for (const to of ['', 'nobody', 'a@b', 'a@b.c?cc=x@y.z', 'a b@c.d', 'a@b.c&bcc=x@y.z']) assert.equal(reportMail('1', to), '', to)
})
