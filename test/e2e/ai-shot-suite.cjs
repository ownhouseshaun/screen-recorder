'use strict'
// Ask AI in the screenshot editor, used the way a person uses it, against a pretend AI service on this computer.
const { fakeService } = require('./ai-settings-suite.cjs')

/** Width and height as written in a PNG file. */
const pngSize = (b) => [b.readUInt32BE(16), b.readUInt32BE(20)]

async function aiShotSuite({ app, main, check, shot, sleep, display, decodeImage, shotFile, dragOnCanvas, clickAway, snap, gone, magenta }) {
  // Where things go, as parts of the picture. The secret is written inside `secret`.
  const secret = { x: 0.3, y: 0.4, w: 0.3, h: 0.08 }
  const px = (words, box) => {
    const [, W, H] = /picture is (\d+) by (\d+) pixels/.exec(words).map(Number)
    return { x: box.x * W, y: box.y * H, w: box.w * W, h: box.h * H }
  }
  const plans = {
    'hide and point': (w) => ({ plan: { summary: 'x', steps: [
      { op: 'arrow', x1: px(w, { x: 0.7 }).x, y1: px(w, { y: 0.7 }).y, x2: px(w, { x: 0.5 }).x, y2: px(w, { y: 0.44 }).y, label: 'the secret' },
      { op: 'blur', ...px(w, secret), label: 'secret', why: 'looks private' },
      { op: 'blur', ...px(w, { x: 0.05, y: 0.1, w: 0.1, h: 0.03 }), label: 'secret' },
      { op: 'text', x: px(w, { x: 0.99 }).x, y: px(w, { y: 0.9 }).y, text: 'Look here' },
      { op: 'crop', ...px(w, { x: 0, y: 0, w: 0.8, h: 0.75 }), label: 'the window' }
    ], cannot: ['Change the wallpaper'] } }),
    blocks: (w) => ({ plan: { summary: 'x', steps: [{ op: 'pixelate', ...px(w, secret), label: 'secret' }, { op: 'box', ...px(w, { x: 0.1, y: 0.6, w: 0.2, h: 0.1 }), label: 'the corner' }], cannot: [] } }),
    'draw on it': (w) => ({ plan: { summary: 'x', steps: [
      { op: 'circle', ...px(w, { x: 0.05, y: 0.7, w: 0.2, h: 0.1 }), label: 'the total', color: '#00ff00' }, { op: 'highlight', ...px(w, { x: 0.3, y: 0.7, w: 0.2, h: 0.05 }), label: 'the name' },
      { op: 'picture', prompt: 'A gold star, flat colours', x: px(w, { x: 0.7 }).x, y: px(w, { y: 0.1 }).y, w: px(w, { x: 0, y: 0, w: 0.2, h: 0 }).w, shape: 'square' }
    ], cannot: [] } }),
    slow: () => ({ wait: 2500, plan: { summary: 'late', steps: [{ op: 'crop', x: 0, y: 0, w: 100, h: 100 }], cannot: [] } }),
    'bad key': () => ({ status: 401 }),
    many: (w) => ({ plan: { summary: 'x', steps: Array.from({ length: 24 }, (_, i) => ({ op: 'box', ...px(w, { x: 0.02 + (i % 6) * 0.15, y: 0.1 + Math.floor(i / 6) * 0.2, w: 0.1, h: 0.1 }), label: `thing number ${i}` })), cannot: [] } })
  }
  const ai = await fakeService((asked, words) => (plans[asked] ?? (() => ({ plan: { summary: 'I can’t do that.', steps: [], cannot: ['Sing a song'] } })))(words), () => ({ png: magenta }))
  const setUp = (s) => main.evaluate((v) => window.api.setSettings(v), s)
  /** The picture on screen: its size, and how much the secret's place varies from top to bottom (writing does, a hidden part doesn't). */
  const look = (page) => page.evaluate((b) => {
    const c = document.getElementById('view')
    const x = Math.ceil(b.x * c.width) + 2, y = Math.ceil(b.y * c.height) + 2, w = Math.floor(b.w * c.width) - 4, h = Math.floor(b.h * c.height) - 4
    const all = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
    let sum = 0
    for (let i = 0; i < all.length; i += 4) sum = (sum * 31 + all[i] + all[i + 1] * 3 + all[i + 2] * 7) % 4294967291
    const d = c.getContext('2d').getImageData(x, y, w, h).data
    let most = 0
    for (let i = 0; i < d.length - w * 4; i++) most = Math.max(most, Math.abs(d[i] - d[i + w * 4]))
    return { w: c.width, h: c.height, sum, most }
  }, secret)
  /** The same for a saved file. */
  const edgesIn = (img, W, H) => {
    const x0 = Math.ceil(secret.x * W) + 2, x1 = Math.floor((secret.x + secret.w) * W) - 2, y0 = Math.ceil(secret.y * H) + 2, y1 = Math.floor((secret.y + secret.h) * H) - 3
    let most = 0
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) for (let k = 0; k < 3; k++) most = Math.max(most, Math.abs(img.rgb[(y * img.width + x) * 3 + k] - img.rgb[((y + 1) * img.width + x) * 3 + k]))
    return most
  }
  const writeSecret = async (page) => {
    await page.click('#t-text')
    const b = await page.locator('#view').boundingBox()
    await page.mouse.click(b.x + b.width * (secret.x + 0.02), b.y + b.height * (secret.y + 0.015))
    await page.waitForSelector('.text-input')
    await page.keyboard.type('sk-live-4f9a77c21b')
    await page.keyboard.press('Enter')
    await page.click('#t-text')
  }
  const askFor = async (page, what, done = '#ai-plan, #ai-error') => {
    await page.fill('#ai-request', what)
    await page.press('#ai-request', 'Enter')
    await page.waitForSelector(done, { timeout: 20000 })
    await sleep(150)
  }
  const seen = (page, sel) => page.evaluate((s) => {
    const r = document.querySelector(s).getBoundingClientRect()
    return r.width > 0 && r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight + 1 && r.right <= innerWidth + 1
  }, sel)
  try {
    // ---- off to begin with ----
    await setUp({ aiEnabled: false })
    let { review: page } = await snap('ai-shot-one')
    const rows = await page.$$eval('.tools .group', (g) => new Set(g.map((x) => Math.round(x.getBoundingClientRect().top + x.getBoundingClientRect().height / 2))).size)
    check('Screenshot editor: the buttons sit side by side, not stacked', rows <= 2, `${rows} rows`)
    check('Ask AI (screenshot): the bar is closed until it is asked for', await page.isHidden('#ask-bar'))
    await page.click('#t-ai')
    await page.waitForSelector('#ai-setup')
    check('Ask AI (screenshot): off to begin with: it says so, and there is no box to type in', /It is off/.test(await page.textContent('#ask-bar')) && (await page.locator('#ai-request').count()) === 0)
    await shot(page, 'ask-shot-off')
    await page.click('#ai-setup')
    check('Ask AI (screenshot): its button opens Settings at the AI helper', await main.waitForFunction(() => !document.getElementById('settings-wrap').hidden && document.querySelector('#jump button.on')?.dataset.target === 'g-ai', null, { timeout: 8000 }).then(() => true, () => false))
    await setUp({ aiEnabled: true, aiProvider: 'custom', aiBaseUrl: ai.url, aiModels: { custom: 'm' } })
    check('Ask AI (screenshot): once it is set up, the box is there without reopening', await page.waitForSelector('#ai-request', { timeout: 8000 }).then(() => true, () => false))
    check('Ask AI (screenshot): it says the picture is sent, before anything is', /sends this picture/.test(await page.textContent('#ai-cost')) && (await page.isDisabled('#ai-ask')) && ai.seen.length === 0)

    // ---- a plan, before anything changes ----
    await writeSecret(page)
    const start = await look(page)
    check('Ask AI (screenshot): (the test’s secret can be read to begin with)', start.most > 60, JSON.stringify(start))
    await askFor(page, 'hide and point')
    const body = JSON.parse(ai.seen[0].body)
    const parts = body.messages.find((m) => m.role === 'user').content
    const sent = pngSize(Buffer.from(parts.find((p) => p.type === 'image_url').image_url.url.split(',')[1], 'base64'))
    const told = /picture is (\d+) by (\d+) pixels/.exec(parts.find((p) => p.type === 'text').text)
    check('Ask AI (screenshot): the AI is told the exact size of the copy it gets, within the limit', sent[0] === +told[1] && sent[1] === +told[2] && Math.ceil(sent[0] / 28) * Math.ceil(sent[1] / 28) <= 1568 && sent[0] <= display.w, `${sent} / ${told[1]},${told[2]}`)
    check('Ask AI (screenshot): what is drawn already is described', /a text label|text "sk-live/.test(parts.find((p) => p.type === 'text').text))
    const cards = await page.$$eval('.shot-step b', (b) => b.map((x) => x.textContent).join('|'))
    check('Ask AI (screenshot): the plan is one tick for each thing, the two blurs together', cards === 'Arrow to the secret|Blur 2 × secret|Write "Look here"|Crop to the window', cards)
    check('Ask AI (screenshot): all are ticked, and what it can’t do is said', (await page.textContent('#ai-apply')) === 'Apply 4' && /Change the wallpaper/.test(await page.textContent('#ai-notes')))
    check('Ask AI (screenshot): it says that nothing is done yet', /until you press Apply/.test(await page.textContent('#ai-pending')))
    const marks = await page.$$eval('.ai-mark', (m) => m.map((x) => x.className.split(' ')[1]).join(','))
    check('Ask AI (screenshot): the picture shows dashed boxes where it would blur and crop', marks === 'arrow,blur,blur,crop', marks)
    const where = await page.evaluate((b) => {
      const v = document.getElementById('view').getBoundingClientRect(), m = document.querySelector('.ai-mark.blur').getBoundingClientRect()
      return [m.left - v.left - b.x * v.width, m.top - v.top - b.y * v.height, m.width - b.w * v.width, m.height - b.h * v.height].map((n) => Math.round(n * 10) / 10)
    }, secret)
    check('Ask AI (screenshot): the box sits exactly on the secret', where.every((n) => Math.abs(n) <= 1.5), where.join(', '))
    await shot(page, 'ask-shot-plan')
    await page.click('#copy')
    await sleep(400)
    const copied = await app.evaluate(async ({ clipboard, nativeImage }) => { const it = (await clipboard.read()).find((x) => x.types.includes('image/png')); return it ? nativeImage.createFromBuffer(Buffer.from(await (await it.getType('image/png')).arrayBuffer())).getSize() : { width: 0, height: 0 } })
    check('Ask AI (screenshot): a plan that isn’t applied is not in the picture that is copied', copied.width === display.w && copied.height === display.h, JSON.stringify(copied))

    // ---- tick, apply, undo ----
    await page.click('.shot-step[data-op=crop] input')
    await page.click('.shot-step[data-op=text] input')
    check('Ask AI (screenshot): unticked steps leave the button’s count and the picture', (await page.textContent('#ai-apply')) === 'Apply 2' && (await page.locator('.ai-mark.crop').count()) === 0)
    await page.click('.shot-step[data-op=arrow] input')
    await page.click('#ai-apply')
    await page.waitForSelector('#ai-done')
    const hidden = await look(page)
    check('Ask AI (screenshot): applied, the secret is gone from the picture', hidden.most <= 2 && hidden.w === display.w, JSON.stringify(hidden))
    check('Ask AI (screenshot): it says how many changes were made, and to look the picture over', /1 change made/.test(await page.textContent('#ai-done')) && /before you share it/.test(await page.textContent('#ai-done')))
    await page.click('#ai-undo')
    await page.waitForSelector('#ai-plan')
    check('Ask AI (screenshot): one Undo brings everything back exactly, and the plan can be applied again', (await page.isEnabled('#ai-apply')) && (await page.click('#ai-skip'), (await look(page)).sum) === start.sum)

    // ---- all of it, with the crop, saved ----
    await askFor(page, 'hide and point')
    await page.click('#ai-apply')
    await page.waitForSelector('#ai-done')
    const cut = await page.evaluate(() => [document.getElementById('view').width, document.getElementById('view').height])
    check('Ask AI (screenshot): with everything ticked the picture is cropped too', Math.abs(cut[0] - display.w * 0.8) <= 2 && Math.abs(cut[1] - display.h * 0.75) <= 2, cut.join('×'))
    await shot(page, 'ask-shot-done')
    await page.click('#undo')
    await sleep(200)
    await page.click('#ai-skip')
    await askFor(page, 'hide and point')
    for (const op of ['crop', 'arrow', 'text']) await page.click(`.shot-step[data-op=${op}] input`)
    await page.click('#ai-apply')
    await page.waitForSelector('#ai-done')
    await page.fill('#name', 'e2e-ai-shot')
    await clickAway(page, '#save')
    await gone()
    const file = decodeImage(shotFile('e2e-ai-shot'))
    check('Ask AI (screenshot): in the saved file the secret can’t be read', file.width === display.w && file.height === display.h && edgesIn(file, display.w, display.h) <= 2, `edges ${edgesIn(file, display.w, display.h)}, ${file.width}×${file.height}`)

    // ---- a second picture: blocks, changes after the plan, problems, small window ----
    ;({ review: page } = await snap('ai-shot-two'))
    await page.click('#t-ai')
    await page.waitForSelector('#ai-request')
    await writeSecret(page)
    await askFor(page, 'blocks')
    await page.click('#t-pen')
    await dragOnCanvas(page, [0.8, 0.2], [0.9, 0.3])
    check('Ask AI (screenshot): drawing on the picture after the plan makes it too old to apply', (await page.locator('#ai-apply').count()) === 0 && (await page.isVisible('#ai-again')) && (await page.locator('.ai-mark').count()) === 0)
    await page.click('#ai-again')
    await page.waitForSelector('#ai-apply', { timeout: 20000 })
    await page.click('#ai-apply')
    await page.waitForSelector('#ai-done')
    const blocks = await look(page)
    check('Ask AI (screenshot): the blocky look hides just as well', blocks.most <= 2, JSON.stringify(blocks))
    await shot(page, 'ask-shot-blocks')

    const before = (await look(page)).sum
    await askFor(page, 'bad key')
    check('Ask AI (screenshot): a refused key says so, with a way to the settings, and changes nothing', /did not accept the key/.test(await page.textContent('#ai-error')) && (await page.locator('#ai-error button').count()) === 1 && (await look(page)).sum === before)
    // ---- a circle, a highlighter, and a new picture ----
    await setUp({ aiPictureModels: { custom: 'drawer-1' } })
    await sleep(500)
    await askFor(page, 'draw on it')
    const paid = () => ai.seen.filter((x) => x.url === '/v1/images/generations')
    check('Ask AI (screenshot): a new picture is only made when its button is pressed, and says who charges for it', (await page.isVisible('#ai-make-s3')) && (await page.isDisabled('#ai-s3')) && paid().length === 0 && /charges your account/.test(await page.textContent('.shot-step[data-op=drawing]')) && (await page.textContent('#ai-apply')) === 'Apply 2')
    await page.click('#ai-make-s3')
    await page.waitForSelector('.shot-step .plan-picture', { timeout: 20000 })
    check('Ask AI (screenshot): only its description was sent', paid().length === 1 && JSON.parse(paid()[0].body).prompt === 'A gold star, flat colours' && paid()[0].body.length < 200 && (await page.isChecked('#ai-s3')), paid()[0]?.body)
    await shot(page, 'ask-shot-picture')
    await page.click('#ai-apply')
    await page.waitForSelector('#ai-done')
    const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) <= 4)
    const spots = await page.evaluate(() => {
      const c = document.getElementById('view'), g = c.getContext('2d')
      const at = (x, y) => [...g.getImageData(Math.round(x * c.width), Math.round(y * c.height), 1, 1).data.slice(0, 3)]
      return { picture: at(0.8, 0.1 + 0.05), circle: at(0.05, 0.75), inside: at(0.15, 0.75), mark: at(0.4, 0.725), next: at(0.4, 0.8) }
    })
    check('Ask AI (screenshot): the picture, the circle in its colour and the highlighter are on it', near(spots.picture, [255, 0, 255]) && near(spots.circle, [0, 255, 0]) && !near(spots.inside, [0, 255, 0]) && spots.mark.join() !== spots.next.join(), JSON.stringify(spots))
    await page.click('#ai-undo')
    await page.waitForSelector('#ai-plan')
    // (while the plan is open, what it would draw is shown on the picture)
    check('Ask AI (screenshot): and one Undo takes them away', (await page.click('#ai-skip'), (await look(page)).sum) === before)

    await askFor(page, 'sing me a song')
    check('Ask AI (screenshot): something it can’t do is said plainly', /can’t do that/.test(await page.textContent('#ai-nothing')) && (await page.locator('#ai-apply').count()) === 0)
    await askFor(page, 'slow', '#ai-stop')
    await page.click('#ai-stop')
    await sleep(3000)
    check('Ask AI (screenshot): Stop stops, and a late answer is ignored', (await page.locator('#ai-plan').count()) === 0 && (await page.isVisible('#ai-ask')))

    // the smallest this window gets, with a long plan (the inside is set, so it is the same on every system)
    await app.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('shot.html'))
      w.setMinimumSize(600, 400)
      w.setContentSize(804, 560)
    })
    await sleep(600)
    await askFor(page, 'many')
    const fit = { apply: await seen(page, '#ai-apply'), ask: await seen(page, '#ai-ask'), save: await seen(page, '#save'), picture: await page.evaluate(() => document.getElementById('view').getBoundingClientRect().height), win: await page.evaluate(() => [innerWidth, innerHeight, document.documentElement.scrollWidth]) }
    check('Ask AI (screenshot): in the smallest window a long plan leaves Ask, Apply, Save and the picture in view', fit.apply && fit.ask && fit.save && fit.picture >= 80 && fit.win[2] <= fit.win[0], JSON.stringify(fit))
    await shot(page, 'ask-shot-small')

    await setUp({ aiEnabled: false })
    check('Ask AI (screenshot): turned off in Settings, the box goes away at once', await page.waitForSelector('#ai-setup', { timeout: 8000 }).then(async () => (await page.locator('#ai-request').count()) === 0, () => false))
    await clickAway(page, '#discard')
    await gone()
  } finally {
    await setUp({ aiEnabled: false, aiProvider: 'anthropic', aiBaseUrl: '', aiModels: {}, aiPictureModels: {} }).catch(() => {})
    await main.evaluate(() => { document.getElementById('settings-wrap').hidden || document.getElementById('settings-toggle').click() }).catch(() => {})
    ai.close()
  }
}

module.exports = { aiShotSuite }
