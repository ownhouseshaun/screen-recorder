import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { deleteThere, makeLink, openUpload, safeUrl, SERVICES, ShareError, stopSharing, type Fetch, type Service } from '../src/main/share/services.ts'
import { renew, signIn } from '../src/main/share/sign-in.ts'
import { sendFile } from '../src/main/share/upload.ts'
import type { ShareService } from '../src/shared/share.ts'

const { pretendDrive } = createRequire(import.meta.url)('./e2e/pretend-drive.cjs') as { pretendDrive: () => Promise<any> }
const call: Fetch = (url, init) => fetch(url, init as RequestInit)
const local = (base: string, k: ShareService): Service => ({ ...SERVICES[k], signIn: `${base}/${k}/auth`, token: `${base}/${k}/token`, api: `${base}/${k}` })
const about = (base: string, k: ShareService): { service: Service; app: { id: string }; name: string; call: Fetch } => ({ service: local(base, k), app: { id: 'me' }, name: k === 'google' ? 'Google Drive' : 'OneDrive', call })
const browser = (url: string): void => void fetch(url).then((r) => r.text())
const never = new AbortController().signal

for (const k of ['google', 'microsoft'] as const) {
  test(`${k}: sign in, send a video through hiccups, link it, take the link back, delete it`, async () => {
    const d = await pretendDrive()
    const dir = mkdtempSync(join(tmpdir(), 'snap-share-'))
    try {
      const o = about(d.url, k)
      const t = await signIn({ ...o, open: browser, signal: never })
      assert.ok(t.refresh && t.access && t.until > Date.now())
      const bytes = randomBytes(3_000_123)
      const path = join(dir, 'My “video” & more #1.mp4')
      writeFileSync(path, bytes)
      const to = await openUpload(k, o.service, call, t.access, 'My “video” & more #1.mp4', bytes.length, 'video/mp4', never)
      Object.assign(d.trouble, { drop: 2, busy: 1 })
      const waits: number[] = []
      const steps: number[] = []
      const file = await sendFile({ path, size: bytes.length, to, unit: o.service.unit, askWith: o.service.askWith, piece: 700_000, call, name: o.name, signal: never, progress: (n) => steps.push(n), wait: async (s) => void waits.push(s) })
      const there = [...d.files.values()].find((f: any) => !f.folder)
      assert.ok(there.data.equals(bytes), 'what arrived is what was sent')
      assert.equal(there.name, 'My “video” & more #1.mp4')
      assert.ok(waits.length === 3 && steps.every((n, i) => !i || n >= steps[i - 1]) && steps.at(-1) === bytes.length, JSON.stringify({ waits, steps }))
      assert.ok(!d.seen.filter((x: any) => x.path.startsWith('/up/')).some((x: any) => x.auth), 'the key is not sent along with the pieces')
      const link = await makeLink(k, o.service, call, t.access, file)
      assert.equal(link.reach, 'anyone')
      assert.match(link.url, k === 'google' ? /^https:\/\/drive\.google\.com\// : /^https:\/\/1drv\.ms\//)
      assert.deepEqual(there.shared, k === 'google' ? { role: 'reader', type: 'anyone' } : { type: 'view', scope: 'anonymous' })
      await stopSharing(k, o.service, call, t.access, link.id)
      assert.equal(there.shared, null)
      await deleteThere(k, o.service, call, t.access, link.id)
      assert.ok(![...d.files.values()].some((f: any) => !f.folder))
      await deleteThere(k, o.service, call, t.access, link.id) // gone already: fine
      const again = await renew(o, t.refresh!)
      assert.ok(again.access !== t.access && again.refresh === t.refresh)
      d.trouble.revoked = true
      await assert.rejects(renew(o, t.refresh!), (e: ShareError) => e.signedOut)
    } finally {
      d.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })
}

test('signing in: a no is a no, waiting ends, and a stranger who knocks gets nothing', async () => {
  const d = await pretendDrive()
  try {
    const o = about(d.url, 'google')
    d.trouble.deny = true
    await assert.rejects(signIn({ ...o, open: browser, signal: never }), /didn’t allow it/)
    d.trouble.deny = false
    await assert.rejects(signIn({ ...o, open: () => undefined, signal: never, minutes: 0.002 }), /stopped waiting/)
    const stop = new AbortController()
    await assert.rejects(signIn({ ...o, open: () => stop.abort(), signal: stop.signal }), /Stopped/)
    let refused = 0
    const t = await signIn({ ...o, signal: never, open: (url) => void (async () => {
      const back = new URL(url).searchParams.get('redirect_uri')!
      for (const q of ['?code=stolen', '?code=stolen&state=wrong', '/favicon.ico', '?state=']) refused += (await fetch(back + (q.startsWith('/') ? q : `/${q}`))).status === 404 ? 1 : 0
      browser(url)
    })() })
    assert.ok(t.access && refused === 4)
  } finally {
    d.close()
  }
})

test('trouble is told in plain words, and nothing goes on for ever', async () => {
  const d = await pretendDrive()
  const dir = mkdtempSync(join(tmpdir(), 'snap-share-'))
  try {
    const path = join(dir, 'v.mp4')
    writeFileSync(path, randomBytes(900_000))
    for (const k of ['google', 'microsoft'] as const) {
      const o = about(d.url, k)
      const t = await signIn({ ...o, open: browser, signal: never })
      const start = (): Promise<string> => openUpload(k, o.service, call, t.access, 'v.mp4', 900_000, 'video/mp4', never)
      const send = (to: string, signal = never): Promise<unknown> => sendFile({ path, size: 900_000, to, unit: o.service.unit, askWith: o.service.askWith, piece: 400_000, call, name: o.name, signal, progress: () => undefined, wait: async () => undefined })
      d.trouble.full = true
      await assert.rejects(start(), /is full/)
      d.trouble.full = false
      await assert.rejects(openUpload(k, o.service, call, 'wrong', 'v.mp4', 9, 'video/mp4', never), (e: ShareError) => e.signedOut)
      const to = await start()
      d.trouble.stuck = true
      const before = d.seen.length
      await assert.rejects(send(to), /busy/)
      assert.ok(d.seen.length - before < 20)
      d.trouble.stuck = false
      const stop = new AbortController()
      stop.abort()
      await assert.rejects(send(to, stop.signal), /Stopped/)
    }
    // a company that doesn't allow links for everyone
    const o = about(d.url, 'microsoft')
    const t = await signIn({ ...o, open: browser, signal: never })
    d.trouble.companyOnly = true
    const file = await sendFile({ path, size: 900_000, to: await openUpload('microsoft', o.service, call, t.access, 'v.mp4', 900_000, 'video/mp4', never), unit: o.service.unit, askWith: 'GET', call, name: 'OneDrive', signal: never, progress: () => undefined })
    assert.equal((await makeLink('microsoft', o.service, call, t.access, file)).reach, 'company')
  } finally {
    d.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('only web addresses are ever opened or copied', () => {
  assert.equal(safeUrl('https://1drv.ms/x'), 'https://1drv.ms/x')
  for (const u of ['http://x.com', 'file:///c:/x', 'javascript:alert(1)', '', null, 'x']) assert.equal(safeUrl(u), null)
})
