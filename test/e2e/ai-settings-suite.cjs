'use strict'
// Settings › AI helper, driven like a person would, against a pretend AI service on this computer. No real service is contacted.
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')

const KEY = 'e2e-secret-key-7731'

/**
 * An OpenAI-style service: a list of models, a plan for the format test, and a colour for the picture test. `answer(request)` can give
 * another plan for what was asked (or { status, body } for a failure, or { wait } to answer late). `draw(request)` makes pictures: { png }, or the same for a failure.
 */
async function fakeService(answer, draw) {
  const seen = []
  let elsewhere = ''
  const server = http.createServer((req, res) => {
    let data = ''
    req.on('data', (c) => (data += c))
    req.on('end', () => {
      seen.push({ url: req.url, auth: req.headers.authorization ?? '', body: data })
      const send = (status, body) => {
        res.writeHead(status, { 'content-type': 'application/json' })
        res.end(JSON.stringify(body))
      }
      if (elsewhere) {
        res.writeHead(307, { location: elsewhere + req.url.slice(3) })
        return void res.end()
      }
      if (req.url === '/v1/models') return send(200, { data: [{ id: 'text-only' }, { id: 'sees-pictures' }] })
      if (req.url === '/v1/images/generations' && draw) {
        const d = draw(JSON.parse(data))
        const reply = () => (d.status ? send(d.status, d.body ?? {}) : send(200, { data: [{ b64_json: d.png.toString('base64') }] }))
        return void setTimeout(reply, d.wait ?? 0)
      }
      if (req.url !== '/v1/chat/completions') return send(404, {})
      if (answer) {
        const words = JSON.parse(data).messages.map((m) => (typeof m.content === 'string' ? m.content : m.content.map((c) => c.text ?? '').join('\n'))).join('\n')
        const asked = /<request>\n([\s\S]*?)\n<\/request>/.exec(words)?.[1] ?? ''
        const a = answer(asked, words)
        const reply = () => (a.status ? send(a.status, a.body ?? {}) : send(200, { choices: [{ message: { role: 'assistant', content: typeof a.plan === 'string' ? a.plan : JSON.stringify(a.plan) }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 10 } }))
        return void setTimeout(reply, a.wait ?? 0)
      }
      const picture = data.includes('image_url')
      if (picture && JSON.parse(data).model === 'text-only') return send(400, { error: { message: 'this model does not support image input' } })
      const text = picture ? 'Red' : JSON.stringify({ summary: 'Cut', steps: [{ op: 'cut', from: 2, to: 4, why: 'asked' }], cannot: [] })
      send(200, { choices: [{ message: { role: 'assistant', content: text }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 10 } })
    })
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  return { seen, url: `http://127.0.0.1:${server.address().port}/v1`, sendsOnTo: (url) => { elsewhere = url }, close: () => { server.close(); server.closeAllConnections() } }
}

/** Every small file the app keeps, searched for the key as typed. */
function filesWith(dir, text) {
  const hits = []
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name)
    if (e.isDirectory()) hits.push(...filesWith(f, text))
    else {
      try {
        if (fs.statSync(f).size < 20e6 && fs.readFileSync(f).includes(text)) hits.push(e.name)
      } catch { /* in use by the browser engine */ }
    }
  }
  return hits
}

async function aiSettingsSuite({ main, check, shot, sleep, userData }) {
  const one = await fakeService()
  const two = await fakeService()
  const settings = () => main.evaluate(() => window.api.getSettings())
  const status = () => main.evaluate(() => window.api.aiStatus())
  const text = (sel) => main.textContent(sel)
  const until = (fn, arg) => main.waitForFunction(fn, arg, { timeout: 20000 }).then(() => true, () => false)
  const type = async (sel, value) => { await main.fill(sel, value); await main.press(sel, 'Tab'); await sleep(300) }
  const resultShown = () => until(() => !document.getElementById('ai-result').hidden && document.getElementById('ai-test').textContent === 'Test')
  try {
    await main.click('#settings-toggle')
    await main.waitForSelector('#settings-wrap:not([hidden])')
    await main.click('#jump button[data-target=g-ai]')
    await sleep(900)
    check('AI settings: off to begin with, and only the switch is shown', (await settings()).aiEnabled === false && (await main.isHidden('#ai-more')) && !/AI helper/.test(await text('#settings-summary')))
    // the widest the row gets: with the green "update waiting" dot
    const row = await main.evaluate(() => {
      const u = document.querySelector('#jump button[data-target=g-updates]')
      const had = u.classList.contains('has-update')
      u.classList.add('has-update')
      const j = document.getElementById('jump')
      const r = { need: j.scrollWidth, have: j.clientWidth }
      u.classList.toggle('has-update', had)
      return r
    })
    check('AI settings: all the section buttons still fit in one row, Updates included', row.need <= row.have, JSON.stringify(row))
    await shot(main, 'ai-settings-off')
    await main.click('#ai-on')
    await main.waitForSelector('#ai-more:not([hidden])')
    check('AI settings: switched on, the Settings header says so', /AI helper on · Anthropic$/.test(await text('#settings-summary')), await text('#settings-summary'))
    check('AI settings: the four services are offered, Anthropic first', (await main.$$eval('#ai-providers button', (b) => b.map((x) => x.textContent).join('|'))) === 'Anthropic|OpenAI|OpenRouter|Custom…')
    check('AI settings: Anthropic has the three model choices and no address box', (await main.locator('#ai-tier option').count()) === 3 && (await main.isHidden('#ai-address')) && (await main.isHidden('#ai-model-field')))
    await main.click('#ai-how summary')
    check('AI settings: how to get a key opens, with a button to the Anthropic page', /Open the Anthropic Console/i.test(await text('#ai-how-open')) && (await main.isVisible('#ai-how-open')), await text('#ai-how-open'))
    const fit = await main.evaluate(() => {
      const b = document.getElementById('settings-body')
      const wide = [...document.querySelectorAll('#ai-more *')].filter((e) => e.getBoundingClientRect().right > b.getBoundingClientRect().right + 1)
      return { wide: wide.map((e) => e.id || e.className), body: b.clientHeight, win: window.innerHeight, avail: window.screen.availHeight }
    })
    check('AI settings: everything fits the width, and scrolls inside the panel', fit.wide.length === 0 && fit.body <= 520 && fit.win <= Math.ceil(fit.avail * 0.87) + 2, JSON.stringify(fit))
    await shot(main, 'ai-settings-anthropic')

    await main.click('#ai-providers button[data-value=openrouter]')
    await sleep(400)
    const locked = await main.evaluate(() => ({ value: document.getElementById('ai-url').value, ro: document.getElementById('ai-url').readOnly }))
    check('AI settings: OpenRouter’s address is filled in and can’t be changed', /^https:\/\/openrouter\.ai\//.test(locked.value) && locked.ro, JSON.stringify(locked))

    await main.click('#ai-providers button[data-value=custom]')
    await sleep(400)
    await type('#ai-url', 'http://example.com/v1')
    check('AI settings: an unprotected address elsewhere is refused with a reason', await main.evaluate(() => document.getElementById('ai-url-hint').classList.contains('warn')), await text('#ai-url-hint'))
    await type('#ai-url', one.url)
    await type('#ai-key', KEY)
    check('AI settings: the key is saved, and the box is emptied', (await status()).keySaved && (await main.isVisible('#ai-key-saved')) && (await main.inputValue('#ai-key')) === '')
    const leaked = filesWith(userData, KEY)
    check('AI settings: the key can’t be read in any file the app keeps', fs.existsSync(path.join(userData, 'ai-keys.json')) && leaked.length === 0, leaked.join(', '))
    check('AI settings: the window is never given the key', !(await main.evaluate(async () => JSON.stringify([await window.api.getSettings(), await window.api.aiStatus(), document.documentElement.outerHTML]))).includes(KEY))
    check('AI settings: nothing has been sent just by filling this in', one.seen.length === 0, String(one.seen.length))

    await main.click('#ai-model-get')
    check('AI settings: "Get the list" fetches the names of the models', (await until(() => /2 to choose from/.test(document.getElementById('ai-model-hint').textContent))) && (await main.locator('#ai-model-list option').count()) === 2, await text('#ai-model-hint'))
    // Typed and not left yet: pressing Test must use it
    await main.fill('#ai-model', 'sees-pictures')
    await main.click('#ai-test')
    await resultShown()
    let lines = await main.$$eval('#ai-result .ai-line', (l) => l.map((x) => x.className.replace('ai-line ', '')).join(','))
    check('AI settings: Test reports connected, plan format and pictures', lines === 'ok,ok,ok', `${lines} ${await text('#ai-result')}`)
    check('AI settings: the service was called with the saved key', one.seen.length === 3 && one.seen.every((s) => s.auth === `Bearer ${KEY}`), String(one.seen.length))
    await main.evaluate(() => document.getElementById('ai-result').scrollIntoView({ block: 'end' }))
    await shot(main, 'ai-settings-tested')
    await type('#ai-model', 'text-only')
    check('AI settings: choosing another model clears the old result', await main.isHidden('#ai-result'))
    await main.click('#ai-test')
    await resultShown()
    lines = await main.$$eval('#ai-result .ai-line', (l) => l.map((x) => x.className.replace('ai-line ', '')).join(','))
    check('AI settings: a model that can’t read pictures is said to work for video only', lines === 'ok,ok,warn' && /not for screenshots/.test(await text('#ai-result')), await text('#ai-result'))

    await type('#ai-url', two.url)
    check('AI settings: another address does not take the saved key along', !(await status()).keySaved && /belongs to another address/.test(await text('#ai-state')), await text('#ai-state'))
    await main.click('#ai-test')
    await resultShown()
    check('AI settings: …and the key is really not sent to it', two.seen.length > 0 && two.seen.every((s) => !s.auth), JSON.stringify(two.seen.map((s) => [s.url, s.auth])))

    await main.click('#ai-on')
    await main.waitForSelector('#ai-more', { state: 'hidden' })
    const before = one.seen.length + two.seen.length
    const off = await main.evaluate(async () => [await window.api.aiTest(), await window.api.aiModels()])
    check('AI settings: switched off, nothing is sent, not even by a test', off.every((r) => /turned off/.test(r.error ?? '')) && one.seen.length + two.seen.length === before, JSON.stringify(off))

    await main.click('#ai-on')
    await type('#ai-url', one.url)
    check('AI settings: back at the first address its key is there again', await main.isVisible('#ai-key-remove'))
    // the service sends the app on to another address: the key, and what was asked, don't go there
    const had = two.seen.length
    one.sendsOnTo(two.url)
    const on = await main.evaluate(async () => [await window.api.aiTest(), await window.api.aiModels()])
    one.sendsOnTo('')
    check('AI settings: a service that sends the app on to another address doesn’t get it to take the key there', two.seen.length === had && /key does not go there/.test(JSON.stringify(on)), `${two.seen.length - had} questions went on; ${JSON.stringify(on).slice(0, 260)}`)
    await main.click('#ai-key-remove')
    await sleep(400)
    check('AI settings: the key can be removed', !(await status()).keySaved && !/custom/.test(fs.readFileSync(path.join(userData, 'ai-keys.json'), 'utf8')))
    check('AI settings: each service remembers its own model', (await settings()).aiModels.custom === 'text-only' && !(await settings()).aiModels.openrouter)
  } finally {
    // Leave things as the other parts expect them
    await main.evaluate(() => window.api.setSettings({ aiEnabled: false, aiProvider: 'anthropic', aiBaseUrl: '', aiModels: {} })).catch(() => {})
    await main.evaluate(() => window.api.aiClearKey('custom')).catch(() => {})
    if (await main.isVisible('#settings-wrap')) await main.click('#settings-toggle')
    one.close()
    two.close()
  }
}

module.exports = { aiSettingsSuite, fakeService }
