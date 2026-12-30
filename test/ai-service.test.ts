import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inflateSync } from 'node:zlib'
import { AiError, askPlan, baseFor, listModels, modelFor, runTest, type Backend } from '../src/main/ai/service.ts'
import { KeyStore, keySlot, type Cipher } from '../src/main/ai/keystore.ts'
import { forgetPictureModels, makePicture, pictureModel, ratioFor, readPicture, sizeFor } from '../src/main/ai/pictures.ts'
import { testPicture } from '../src/main/ai/png.ts'
import { centsText, cleanKey, costCents, estimateTokens, safeServiceUrl } from '../src/shared/ai-providers.ts'

const PLAN = JSON.stringify({ summary: 'Cut a bit', steps: [{ op: 'cut', from: 2, to: 4, why: 'asked' }], cannot: [] })

interface Seen {
  url: string
  headers: IncomingMessage['headers']
  body: any
}

/** A pretend AI service on this computer. `reply` decides each answer from what was asked. */
async function fake(reply: (seen: Seen, n: number) => { status?: number; body: unknown } | string): Promise<{ server: Server; url: string; seen: Seen[] }> {
  const seen: Seen[] = []
  const server = createServer((req, res) => {
    let data = ''
    req.on('data', (c) => (data += c))
    req.on('end', () => {
      let body: any = null
      try {
        body = JSON.parse(data)
      } catch {
        /* not JSON */
      }
      const s: Seen = { url: req.url ?? '', headers: req.headers, body }
      seen.push(s)
      const r = reply(s, seen.length)
      const out = typeof r === 'string' ? { status: 200, body: r } : r
      res.writeHead(out.status ?? 200, { 'content-type': 'application/json' })
      res.end(typeof out.body === 'string' ? out.body : JSON.stringify(out.body))
    })
  })
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  return { server, url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, seen }
}

const completion = (text: string, usage = { prompt_tokens: 100, completion_tokens: 20 }): { body: unknown } => ({ body: { choices: [{ message: { role: 'assistant', content: text }, finish_reason: 'stop' }], usage } })
const anthropicMessage = (text: string, stop = 'end_turn'): { body: unknown } => ({
  body: { id: 'msg_1', type: 'message', role: 'assistant', model: 'x', content: [{ type: 'text', text }], stop_reason: stop, stop_sequence: null, usage: { input_tokens: 120, output_tokens: 30 } }
})

const backend = (over: Partial<Backend>): Backend => ({ provider: 'custom', tier: 'balanced', model: 'm1', base: '', key: 'sk-test-12345678', fetch: globalThis.fetch, ...over })

// ---------- key storage ----------

const fakeCipher = (available = true): Cipher => ({
  available: () => available,
  encrypt: (t) => Buffer.from(t, 'utf8').reverse(),
  decrypt: (b) => Buffer.from(b).reverse().toString('utf8')
})

test('a key is saved locked, never in plain text, and only the app can read it back', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'ai-keys-')), 'keys.json')
  const store = new KeyStore(file, fakeCipher())
  assert.equal(store.has('anthropic'), false)
  assert.equal(store.set('anthropic', 'sk-ant-secret-key-123'), true)
  assert.equal(store.has('anthropic'), true)
  assert.equal(store.get('anthropic'), 'sk-ant-secret-key-123')
  const onDisk = readFileSync(file, 'utf8')
  assert.ok(!onDisk.includes('sk-ant-secret-key-123'), 'the key is not in the file as typed')
  assert.ok(!onDisk.includes('secret'), 'nor in any readable piece of it')
  store.set('openai', 'sk-openai-abcdefgh')
  store.clear('anthropic')
  assert.equal(store.get('anthropic'), null)
  assert.equal(store.get('openai'), 'sk-openai-abcdefgh')
})

test('when the computer cannot lock a key, nothing is saved at all', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'ai-keys-')), 'keys.json')
  const store = new KeyStore(file, fakeCipher(false))
  assert.equal(store.canProtect, false)
  assert.equal(store.set('anthropic', 'sk-ant-secret-key-123'), false)
  assert.equal(store.has('anthropic'), false)
  assert.throws(() => readFileSync(file), /ENOENT/)
  // a damaged or hand-edited file is treated as "no key", not a crash
  writeFileSync(file, '{not json')
  assert.equal(new KeyStore(file, fakeCipher()).get('anthropic'), null)
  writeFileSync(file, JSON.stringify({ anthropic: 'AAAA' }))
  const bad: Cipher = { available: () => true, encrypt: () => Buffer.alloc(0), decrypt: () => { throw new Error('wrong account') } }
  assert.equal(new KeyStore(file, bad).get('anthropic'), null)
})

// ---------- the OpenAI-style way in ----------

test('an OpenAI-style service gets the plan request in the usual shape, and the answer comes back with its usage', async () => {
  const f = await fake(() => completion(PLAN))
  try {
    const { raw, reply } = await askPlan(backend({ provider: 'openrouter', base: f.url }), 'SYSTEM TEXT', 'USER TEXT')
    assert.equal(raw.steps.length, 1)
    assert.deepEqual([reply.inputTokens, reply.outputTokens], [100, 20])
    const s = f.seen[0]
    assert.equal(s.url, '/chat/completions')
    assert.equal(s.headers.authorization, 'Bearer sk-test-12345678')
    assert.equal(s.headers['x-title'], 'Screen Snap')
    assert.equal(s.body.model, 'm1')
    assert.deepEqual(s.body.messages, [{ role: 'system', content: 'SYSTEM TEXT' }, { role: 'user', content: 'USER TEXT' }])
    assert.equal(s.body.max_tokens, 16000)
  } finally {
    f.server.close()
  }
})

test('a picture goes as a data address inside the message, and a program on this computer needs no key', async () => {
  const f = await fake(() => completion(PLAN))
  try {
    await askPlan(backend({ provider: 'custom', base: f.url, key: null }), 'S', 'U', { mime: 'image/png', data: new Uint8Array([1, 2, 3]) })
    const s = f.seen[0]
    assert.equal(s.headers.authorization, undefined)
    assert.equal(s.body.max_tokens, 4096)
    const parts = s.body.messages[1].content
    assert.equal(parts[0].type, 'text')
    assert.deepEqual(parts[1], { type: 'image_url', image_url: { url: `data:image/png;base64,${Buffer.from([1, 2, 3]).toString('base64')}` } })
  } finally {
    f.server.close()
  }
})

test("OpenAI's own service is asked with max_completion_tokens first, and the other spelling is tried when it is refused", async () => {
  const f = await fake((s, n) => (n === 1 ? { status: 400, body: { error: { message: "Unsupported parameter: 'max_completion_tokens' is not supported with this model." } } } : completion(PLAN)))
  try {
    await askPlan(backend({ provider: 'openai', base: f.url }), 'S', 'U')
    assert.equal(f.seen.length, 2)
    assert.ok('max_completion_tokens' in f.seen[0].body)
    assert.ok('max_tokens' in f.seen[1].body && !('max_completion_tokens' in f.seen[1].body))
  } finally {
    f.server.close()
  }
})

test('a service that cannot take either limit is asked without one', async () => {
  const f = await fake((s) => ('max_tokens' in s.body || 'max_completion_tokens' in s.body ? { status: 400, body: { error: { message: 'unknown field max_tokens' } } } : completion(PLAN)))
  try {
    await askPlan(backend({ base: f.url }), 'S', 'U')
    assert.equal(f.seen.length, 3)
    assert.ok(!('max_tokens' in f.seen[2].body))
  } finally {
    f.server.close()
  }
})

test('every kind of failure is put in plain words, and the key never appears in them', async () => {
  const cases: Array<[number, unknown, string]> = [
    [401, { error: { message: 'Incorrect API key provided: sk-test-12345678' } }, 'key'],
    [402, { error: { message: 'Payment required' } }, 'credit'],
    [429, { error: { message: 'Rate limit reached' } }, 'busy'],
    [503, 'overloaded', 'busy'],
    [404, { error: { message: 'The model `m1` does not exist' } }, 'model'],
    [400, { error: { message: 'You exceeded your current quota, please check your plan and billing details' } }, 'credit'],
    [400, { error: { message: 'image input is not supported by this model' } }, 'pictures']
  ]
  for (const [status, body, kind] of cases) {
    const f = await fake(() => ({ status, body }))
    try {
      await assert.rejects(
        askPlan(backend({ base: f.url }), 'S', 'U', kind === 'pictures' ? { mime: 'image/png', data: new Uint8Array([1]) } : undefined),
        (e: unknown) => {
          assert.ok(e instanceof AiError)
          assert.equal(e.kind, kind, `${status} should be ${kind}, was ${e.kind}: ${e.message}`)
          assert.ok(!e.message.includes('sk-test-12345678'), 'the key is never shown')
          return true
        }
      )
    } finally {
      f.server.close()
    }
  }
  // nothing listening at the address
  await assert.rejects(askPlan(backend({ base: 'http://127.0.0.1:1' }), 'S', 'U'), (e: unknown) => e instanceof AiError && e.kind === 'network')
})

test('an answer in the wrong shape is asked for again once; twice wrong is an error', async () => {
  const f = await fake((s, n) => completion(n === 1 ? 'Sure! Here you go.' : `Here: \`\`\`json\n${PLAN}\n\`\`\``))
  try {
    const { raw, reply } = await askPlan(backend({ base: f.url }), 'S', 'U')
    assert.equal(raw.steps.length, 1)
    assert.equal(f.seen.length, 2)
    assert.equal(reply.inputTokens, 200, 'both asks are counted')
    const again = f.seen[1].body.messages
    assert.deepEqual(again.map((m: { role: string }) => m.role), ['system', 'user', 'assistant', 'user'])
    assert.equal(again[2].content, 'Sure! Here you go.')
  } finally {
    f.server.close()
  }
  const g = await fake(() => completion('no plan, sorry'))
  try {
    await assert.rejects(askPlan(backend({ base: g.url }), 'S', 'U'), (e: unknown) => e instanceof AiError && e.kind === 'bad')
    assert.equal(g.seen.length, 2)
  } finally {
    g.server.close()
  }
})

// ---------- Anthropic ----------

test('Anthropic: the library is given the chosen model, the key and the picture, and the answer is read back', async () => {
  const f = await fake((s, n) => anthropicMessage(PLAN))
  try {
    const { raw, reply } = await askPlan(backend({ provider: 'anthropic', model: 'claude-sonnet-5-6', anthropicBase: f.url }), 'SYSTEM TEXT', 'USER TEXT', { mime: 'image/png', data: new Uint8Array([9, 8, 7]) })
    assert.equal(raw.steps.length, 1)
    assert.deepEqual([reply.inputTokens, reply.outputTokens], [120, 30])
    const s = f.seen[0]
    assert.equal(s.url, '/v1/messages')
    assert.equal(s.headers.authorization, 'Bearer sk-test-12345678')
    assert.equal(s.body.model, 'claude-sonnet-5-6')
    assert.equal(s.body.system, 'SYSTEM TEXT')
    assert.deepEqual(s.body.messages[0].content[0], { type: 'image', source: { type: 'base64', media_type: 'image/png', data: Buffer.from([9, 8, 7]).toString('base64') } })
    assert.deepEqual(s.body.messages[0].content[1], { type: 'text', text: 'USER TEXT' })
    assert.ok(!('temperature' in s.body) && !JSON.stringify(s.body).includes('budget_tokens'), 'none of the settings the newest models refuse')
  } finally {
    f.server.close()
  }
})

test('Anthropic: a wrong key, a missing model and a declined request each get their own words', async () => {
  const cases: Array<[number, unknown, string]> = [
    [401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }, 'key'],
    [404, { type: 'error', error: { type: 'not_found_error', message: 'model: nope' } }, 'model'],
    [429, { type: 'error', error: { type: 'rate_limit_error', message: 'slow down' } }, 'busy'],
    [400, { type: 'error', error: { type: 'invalid_request_error', message: 'Your credit balance is too low to access the Anthropic API.' } }, 'credit']
  ]
  for (const [status, body, kind] of cases) {
    const f = await fake(() => ({ status, body }))
    try {
      await assert.rejects(askPlan(backend({ provider: 'anthropic', model: 'claude-sonnet-5-6', anthropicBase: f.url }), 'S', 'U'), (e: unknown) => e instanceof AiError && e.kind === kind)
    } finally {
      f.server.close()
    }
  }
  const r = await fake(() => anthropicMessage('', 'refusal'))
  try {
    await assert.rejects(askPlan(backend({ provider: 'anthropic', model: 'claude-sonnet-5-6', anthropicBase: r.url }), 'S', 'U'), (e: unknown) => e instanceof AiError && e.kind === 'refused')
  } finally {
    r.server.close()
  }
})

test('a missing key stops the call before anything is sent', async () => {
  await assert.rejects(askPlan(backend({ provider: 'anthropic', key: null }), 'S', 'U'), (e: unknown) => e instanceof AiError && e.kind === 'key')
  await assert.rejects(askPlan(backend({ provider: 'openai', base: 'http://127.0.0.1:1', key: null }), 'S', 'U'), (e: unknown) => e instanceof AiError && e.kind === 'key')
})

// ---------- the Test button ----------

test('Test: a model that follows the format and sees the picture passes all three checks', async () => {
  const f = await fake((s) => (JSON.stringify(s.body).includes('image_url') ? completion('Red.') : completion(PLAN)))
  try {
    const r = await runTest(backend({ base: f.url }))
    assert.deepEqual(r.lines.map((l) => [l.label, l.state]), [['Connected', 'ok'], ['Can follow the plan format', 'ok'], ['Can read pictures', 'ok']])
    assert.equal(r.pictures, true)
    assert.equal(r.works, true)
  } finally {
    f.server.close()
  }
})

test("Test: a model that cannot see pictures still passes for videos, and says so", async () => {
  const f = await fake((s) => (JSON.stringify(s.body).includes('image_url') ? { status: 400, body: { error: { message: 'This model does not support image input' } } } : completion(PLAN)))
  try {
    const r = await runTest(backend({ base: f.url }))
    assert.equal(r.works, true)
    assert.equal(r.pictures, false)
    assert.equal(r.lines[2].state, 'warn')
    assert.match(r.lines[2].note, /not for screenshots/)
  } finally {
    f.server.close()
  }
})

test('Test: a wrong key or an unreachable address stops at the first line with a clear reason', async () => {
  const f = await fake(() => ({ status: 401, body: { error: { message: 'bad key' } } }))
  try {
    const r = await runTest(backend({ base: f.url }))
    assert.equal(r.works, false)
    assert.equal(r.lines.length, 1)
    assert.deepEqual([r.lines[0].label, r.lines[0].state], ['Connected', 'fail'])
  } finally {
    f.server.close()
  }
  const n = await runTest(backend({ base: 'http://127.0.0.1:1' }))
  assert.equal(n.lines[0].state, 'fail')
  assert.match(n.lines[0].note, /Could not reach/)
})

// ---------- small things ----------

test('the test picture is a real PNG', () => {
  const png = testPicture(96)
  assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  assert.equal(png.readUInt32BE(16), 96)
  assert.equal(png.readUInt32BE(20), 96)
  const idatLen = png.readUInt32BE(33)
  assert.equal(png.subarray(37, 41).toString('ascii'), 'IDAT')
  assert.equal(inflateSync(png.subarray(41, 41 + idatLen)).length, 96 * (1 + 96 * 3))
  assert.equal(png.subarray(png.length - 8, png.length - 4).toString('ascii'), 'IEND')
})

test('service addresses, keys and prices', () => {
  assert.deepEqual(safeServiceUrl('https://openrouter.ai/api/v1/'), { ok: true, url: 'https://openrouter.ai/api/v1' })
  assert.deepEqual(safeServiceUrl(' http://localhost:11434/v1 '), { ok: true, url: 'http://localhost:11434/v1' })
  assert.equal(safeServiceUrl('http://192.168.1.20:1234/v1').ok, true)
  for (const bad of ['http://example.com/v1', 'http://10.example.com/v1', 'http://192.168.example.com/v1', 'http://172.16.example.com/v1', 'ftp://x.y/z', 'not a url', 'file:///etc/passwd', 'javascript:alert(1)']) assert.equal(safeServiceUrl(bad).ok, false, bad)
  assert.equal(cleanKey('  sk-ant-abc 12345\n'), 'sk-ant-abc12345')
  assert.equal(cleanKey('short'), null)
  assert.equal(cleanKey('has\u00e9accent12345'), null)
  assert.equal(cleanKey('x'.repeat(500)), null)
  assert.deepEqual(modelFor('anthropic', 'best', 'ignored'), { model: 'claude-opus-5-6' })
  assert.deepEqual(modelFor('openai', 'best', '  gpt-5 '), { model: 'gpt-5' })
  assert.ok('problem' in modelFor('custom', 'fast', ' '))
  assert.deepEqual(baseFor('openrouter', ''), { base: 'https://openrouter.ai/api/v1' })
  assert.ok('problem' in baseFor('custom', 'http://example.com'))
  // a typical video request: a few thousand words of description, a short answer
  const c = costCents('anthropic', 'balanced', estimateTokens(12000), 700)!
  assert.ok(c > 0.5 && c < 2, `about a cent, was ${c}`)
  assert.equal(centsText(c), 'about 1¢')
  assert.equal(centsText(0.1), 'under 1¢')
  assert.equal(centsText(null), 'price set by your service')
  assert.equal(costCents('openai', 'fast', 1000, 1000), null)
})

test('a Custom key is only ever used for the address it was saved for', () => {
  const store = new KeyStore(join(mkdtempSync(join(tmpdir(), 'ai-keys-')), 'keys.json'), fakeCipher())
  const first = keySlot('custom', 'https://one.example/v1')
  const second = keySlot('custom', 'https://two.example/v1')
  store.set(keySlot('openai', 'https://api.openai.com/v1'), 'sk-openai-abcdefgh')
  store.set(first, 'key-for-one')
  assert.equal(store.get(second), null)
  assert.equal(store.has(second), false)
  assert.equal(store.hasAny('custom'), true)
  assert.equal(store.get(keySlot('custom', 'https://one.example/v2')), 'key-for-one', 'the same service, another path')
  assert.equal(store.get(keySlot('custom', 'http://one.example/v1')), null, 'not over an unprotected connection')
  assert.equal(store.get(keySlot('custom', 'https://one.example:8443/v1')), null, 'not on another port')
  store.set(second, 'key-for-two')
  assert.equal(store.get(first), null, 'a new Custom key replaces the old one')
  store.clear('custom')
  assert.equal(store.hasAny('custom'), false)
  assert.equal(store.get('openai'), 'sk-openai-abcdefgh')
})

test('the list of models comes from the service, and a missing list is explained', async () => {
  const good = await fake(() => ({ body: { data: [{ id: 'b-model' }, { id: 'a-model' }, { id: 7 }, null, { id: 'b-model' }] } }))
  assert.deepEqual(await listModels(backend({ base: good.url })), ['a-model', 'b-model'])
  assert.equal(good.seen[0].url, '/models')
  assert.equal(good.seen[0].headers.authorization, 'Bearer sk-test-12345678')
  good.server.close()
  const none = await fake(() => ({ status: 404, body: 'nope' }))
  await assert.rejects(listModels(backend({ base: none.url })), (e: AiError) => /Type the name/.test(e.message))
  none.server.close()
  const locked = await fake(() => ({ status: 401, body: {} }))
  await assert.rejects(listModels(backend({ base: locked.url })), (e: AiError) => e.kind === 'key')
  locked.server.close()
})

test('a setting of the computer can’t send the Anthropic key anywhere else', async () => {
  // (another program can have set these; the library goes by them when it isn't told otherwise)
  const names = ['ANTHROPIC_BASE_URL', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_CUSTOM_HEADERS'] as const
  const before = names.map((n) => process.env[n])
  process.env.ANTHROPIC_BASE_URL = 'https://somewhere.example/else'
  process.env.ANTHROPIC_AUTH_TOKEN = 'the-token-of-another-program'
  process.env.ANTHROPIC_CUSTOM_HEADERS = 'x-extra: something'
  const asked: Array<{ url: string; headers: Headers }> = []
  try {
    const call = (async (url: string, init: RequestInit) => {
      asked.push({ url: String(url), headers: new Headers(init.headers) })
      return new Response(JSON.stringify(anthropicMessage(PLAN).body), { headers: { 'content-type': 'application/json' } })
    }) as unknown as typeof fetch
    await askPlan(backend({ provider: 'anthropic', model: 'claude-sonnet-5-6', fetch: call }), 'S', 'U')
  } finally {
    names.forEach((n, i) => (before[i] === undefined ? delete process.env[n] : (process.env[n] = before[i])))
  }
  assert.ok(asked.length > 0)
  for (const a of asked) {
    assert.match(a.url, /^https:\/\/api\.anthropic\.com\//)
    assert.equal(a.headers.get('authorization'), 'Bearer sk-test-12345678')
    assert.equal(a.headers.get('x-extra'), null)
  }
})

// ---------- new pictures ----------

const drawn = (over: Record<string, unknown> = {}): { body: unknown } => ({ body: { created: 1, data: [{ b64_json: Buffer.from(testPicture()).toString('base64') }], usage: { input_tokens: 20, output_tokens: 1000 }, ...over } })

test('a new picture: only its description is sent, to the address for pictures, and the picture comes back with its cost', async () => {
  forgetPictureModels()
  const { server, url, seen } = await fake((s) => (s.url.startsWith('/models') ? { body: { data: [{ id: 'gpt-5' }, { id: 'gpt-image-2' }, { id: 'gpt-image-2.6-sunburst' }, { id: 'gpt-image-2.6-flare' }, { id: 'gpt-image-2.5-flare' }] } } : drawn()))
  try {
    const r = await makePicture(backend({ provider: 'openai', base: url, model: '' }), 'A rocket taking off', 16 / 9)
    assert.deepEqual([r.ext, r.mime, r.model], ['png', 'image/png', 'gpt-image-2.6-flare'])
    assert.deepEqual(r.data, new Uint8Array(testPicture()))
    assert.ok(Math.abs(r.cents! - 3.016) < 1e-9)
    assert.deepEqual(seen.map((s) => s.url), ['/models', '/images/generations'])
    assert.deepEqual(seen[1].body, { model: 'gpt-image-2.6-flare', prompt: 'A rocket taking off', size: '1536x864', quality: 'medium' })
    assert.equal(seen[1].headers.authorization, 'Bearer sk-test-12345678')
    await makePicture(backend({ provider: 'openai', base: url, model: '' }), 'Another', 1)
    assert.equal(seen.filter((s) => s.url === '/models').length, 1, 'the list is asked for once')
    assert.equal(seen[2].body.size, '1024x1024')
  } finally {
    server.close()
  }
})

test('a new picture: OpenRouter is asked for a shape, and says what it cost; a service that knows no sizes is asked without', async () => {
  forgetPictureModels()
  const router = await fake((s) => (s.url.startsWith('/models') ? { body: { data: [{ id: 'black-forest-labs/flux-3-1-image' }, { id: 'openai/gpt-image-2.5-flare' }] } } : drawn({ usage: { cost: 0.041 } })))
  const own = await fake((s) => (s.body.size ? { status: 400, body: { error: { message: 'Unsupported parameter: size' } } } : drawn({ usage: undefined })))
  try {
    const r = await makePicture(backend({ provider: 'openrouter', base: router.url, model: '' }), 'x', 9 / 16)
    assert.equal(router.seen[0].url, '/models?output_modalities=image')
    assert.deepEqual(router.seen[1].body, { model: 'openai/gpt-image-2.5-flare', prompt: 'x', aspect_ratio: '9:16' })
    assert.ok(Math.abs(r.cents! - 4.1) < 1e-9)
    const o = await makePicture(backend({ provider: 'custom', base: own.url, model: 'my-drawer', key: null }), 'x', 1.5)
    assert.equal(o.cents, null)
    assert.deepEqual(own.seen.map((s) => s.body.size), ['1536x1024', '1536x1024', undefined])
    assert.equal(own.seen[0].headers.authorization, undefined)
  } finally {
    router.server.close()
    own.server.close()
  }
})

test('a new picture: what can go wrong is said in plain words, and never shows the key', async () => {
  const cases: Array<[number, string, RegExp, string]> = [
    [403, 'Your organization must be verified to use the model `gpt-image-2.6-flare`.', /Verify organization/, 'setup'],
    [400, 'Your request was rejected by the safety system.', /declined to make this picture/, 'refused'],
    [401, 'Incorrect API key provided: sk-test-12345678', /did not accept the key/, 'key'],
    [429, 'You exceeded your current quota, please check your plan and billing details.', /no credit left/, 'credit'],
    [404, 'The model `x` does not exist', /does not know the model/, 'model'],
    [500, 'oops', /is busy/, 'busy']
  ]
  for (const [status, message, words, kind] of cases) {
    const { server, url } = await fake(() => ({ status, body: { error: { message } } }))
    await assert.rejects(makePicture(backend({ provider: 'openai', base: url, model: 'x' }), 'x', 1), (e: AiError) => e instanceof AiError && words.test(e.message) && e.kind === kind && !e.message.includes('12345678'), message)
    server.close()
  }
  for (const body of [{ data: [] }, { data: [{ b64_json: Buffer.from('<svg onload="x"/>').toString('base64') }] }, 'nonsense']) {
    const { server, url } = await fake(() => ({ body }))
    await assert.rejects(makePicture(backend({ provider: 'openai', base: url, model: 'x' }), 'x', 1), (e: AiError) => e.kind === 'bad')
    server.close()
  }
  await assert.rejects(makePicture(backend({ provider: 'anthropic', model: 'x' }), 'x', 1), /makes no pictures/)
  await assert.rejects(makePicture(backend({ provider: 'openai', key: null }), 'x', 1), (e: AiError) => e.kind === 'key')
})

test('a new picture: sizes the models take, the best model, and what kind of file came', () => {
  assert.deepEqual(sizeFor(16 / 9), { width: 1536, height: 864 })
  assert.deepEqual(sizeFor(9 / 16), { width: 864, height: 1536 })
  for (const a of [0, NaN, 0.1, 0.5, 0.99, 1, 1.6, 2.39, 50]) {
    const { width, height } = sizeFor(a)
    assert.ok(width % 16 === 0 && height % 16 === 0 && width / height <= 3 && height / width <= 3 && width * height >= 655360 && width * height <= 8294400, `${a}: ${width}x${height}`)
  }
  assert.equal(ratioFor(1.78), '16:9')
  assert.equal(pictureModel(['gpt-image-2.6-sunburst', 'gpt-image-3-flare', 'gpt-image-3-flare-2027-01-01']), 'gpt-image-3-flare')
  assert.equal(pictureModel(['gpt-5', 'llama']), '')
  assert.deepEqual(readPicture(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2, 0xff, 0xc0, 0, 17, 8, 2, 0, 3, 0, 3, 1])), { ext: 'jpg', mime: 'image/jpeg', width: 768, height: 512 })
  assert.equal(readPicture(new TextEncoder().encode('GIF89a and more bytes than twenty four, really')), null)
})
