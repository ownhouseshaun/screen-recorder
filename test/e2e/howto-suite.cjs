'use strict'
// "How to use Screen Snap": opened from the start window and the editor, every task done the way a person does it (with the mouse, by dragging, by pressing the key),
// a wrong click helped along, the sound before and after, searching, and "Show me in the app".

async function howtoSuite({ app, main, editor, check, log, sleep, shot, waitForWindow, waitGone, isWin }) {
  log('--- the guide in the app ---')
  const windows = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => { try { return !w.isDestroyed() && w.webContents.getURL().includes('howto.html') } catch { return true } }).length) // (its page can be gone already)
  await main.click('#how-to')
  const g = await waitForWindow(app, 'howto.html')
  const bad = []
  g.on('pageerror', (e) => bad.push(e.message))
  g.on('console', (m) => { if (m.type() === 'error') bad.push(m.text()) })
  await g.waitForFunction(() => document.documentElement.dataset.ready === '1', null, { timeout: 30000 })
  check('Guide window: the button opens it, on the first page', (await g.textContent('#title')) === 'Start here' && (await g.locator('.card').count()) === 3)
  check('Guide window: its pictures are there', await g.waitForFunction(() => [...document.querySelectorAll('.card img')].every((i) => i.complete && i.naturalWidth > 2000), null, { timeout: 15000 }).then(() => true, () => false))
  await shot(g, 'howto-start')
  await main.evaluate(() => document.getElementById('how-to').click())
  await sleep(500)
  check('Guide window: pressed again it is the same window', (await windows()) === 1)
  const shielded = await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('howto.html')); return w.isContentProtected ? w.isContentProtected() : null })
  if (isWin) check('Guide window: other programs can record it (it is only kept out of what this app records)', shielded === false, String(shielded))

  // every page fits, and nothing sticks out sideways, also in a small window
  const pages = await g.$$eval('#nav button', (b) => b.map((x) => x.id.slice(3)))
  const wide = []
  for (const small of [true, false]) {
    await app.evaluate(({ BrowserWindow }, s) => { const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('howto.html')); w.setContentSize(...(s ? [780, 520] : [1180, 800])) }, small)
    await sleep(300)
    for (const p of pages) {
      await g.click(`#go-${p}`)
      if (await g.evaluate(() => { const v = document.getElementById('page'); return v.scrollWidth > v.clientWidth + 1 || document.documentElement.scrollWidth > innerWidth })) wide.push(`${p}${small ? ' (small)' : ''}`)
    }
  }
  check(`Guide window: all ${pages.length} pages fit, also in a small window`, pages.length === 21 && !wide.length, wide.join(', '))

  // watching: it goes on by itself, can be stopped, and comes to its end
  const step = () => g.textContent('.say .n')
  // (pressed at once, while the pictures are still being fetched)
  await g.evaluate(() => { document.getElementById('go-record').click(); document.getElementById('pause').click() })
  const s0 = await step()
  await sleep(4500)
  check('Guide window: Pause stops it', (await step()) === s0 && (await g.textContent('#pause')) === 'Go on', `${s0} → ${await step()}`)
  await g.evaluate(() => { window.__howto.player.pace = 8 })
  await g.click('#pause')
  check('Guide window: a lesson plays to its end by itself', await g.waitForSelector('#end-try', { timeout: 40000 }).then(() => true, () => false))
  await shot(g, 'howto-watched')

  // trying: a wrong click changes nothing and shows the right place
  await g.click('#end-try')
  await sleep(300)
  const stage = async () => g.locator('.stage').boundingBox()
  const b0 = await stage()
  await g.mouse.click(b0.x + 12, b0.y + b0.height - 12)
  await sleep(200)
  check('Guide window: a wrong click shows the right place, and nothing else happens', (await step()) === '1' && (await g.locator('.hot.hint').count()) === 1 && /Not quite/.test(await g.textContent('.hey')))
  await shot(g, 'howto-wrong')

  // every task, done by hand
  const failed = []
  let tasks = 0
  for (const p of pages) {
    await g.click(`#go-${p}`)
    const lessons = await g.$$eval('.tabs button', (x) => x.map((e) => e.id))
    if (!lessons.length && !(await g.locator('#mode-try').count())) continue
    for (const l of lessons.length ? lessons : [null]) {
      if (l) await g.click(`#${l}`)
      const name = l ?? p
      await g.evaluate(() => { window.__howto.player.pace = 8 })
      await g.click('#mode-try')
      await sleep(150)
      const total = await g.locator('.dots .d').count()
      let ok = true
      for (let k = 0; k < total && ok; k++) {
        await g.waitForFunction((n) => document.querySelector('.say .n')?.textContent === String(n) || !document.querySelector('.end').hidden, k + 1, { timeout: 15000 }).catch(() => { ok = false })
        if (!ok || !(await g.evaluate(() => document.querySelector('.say b').textContent.startsWith('Your turn')))) continue
        // (the camera glides there)
        await sleep(1050)
        if (await g.isVisible('.keycap')) {
          await g.keyboard.press(await g.textContent('.keycap'))
        } else {
          const [a, c, s] = await Promise.all([g.locator('.hot').boundingBox(), g.locator('.goal').boundingBox().catch(() => null), stage()])
          const inside = (r) => r.x >= s.x - 6 && r.y >= s.y - 6 && r.x + r.width <= s.x + s.width + 6 && r.y + r.height <= s.y + s.height + 6
          if (!a || !inside(a) || (c && (await g.isVisible('.goal')) && !inside(c))) { failed.push(`${name} step ${k + 1}: not all of it is in sight`) }
          const mid = (r) => [Math.min(Math.max(r.x + r.width / 2, s.x + 3), s.x + s.width - 3), Math.min(Math.max(r.y + r.height / 2, s.y + 3), s.y + s.height - 3)]
          if (await g.isVisible('.goal')) {
            await g.mouse.move(...mid(a))
            await g.mouse.down()
            await g.mouse.move(...mid(c), { steps: 6 })
            await g.mouse.up()
          } else await g.mouse.click(...mid(a))
        }
      }
      const end = ok && (await g.waitForSelector('#end-show', { timeout: 15000 }).then(() => true, () => false))
      if (!end) failed.push(`${name}: stuck at step ${await step()} of ${total}`)
      tasks++
    }
  }
  check(`Guide window: all ${tasks} tasks can be done by hand, from the first step to the last`, tasks === 28 && !failed.length, failed.join('; '))
  await shot(g, 'howto-tried')

  // dragged to the wrong place
  await g.click('#go-comments')
  await g.click('#mode-try')
  await sleep(1100)
  await g.click('.hot')
  await sleep(1200)
  const h1 = await g.locator('.hot').boundingBox()
  await g.mouse.move(h1.x + h1.width / 2, h1.y + h1.height / 2)
  await g.mouse.down()
  await g.mouse.move(h1.x + h1.width / 2 - 60, h1.y + h1.height / 2 + 50, { steps: 4 })
  const carried = await g.isVisible('.ghost')
  await g.mouse.up()
  await sleep(150)
  check('Guide window: what is dragged goes along, and in the wrong place it says so', carried && (await step()) === '2' && /Almost/.test(await g.textContent('.hey')))

  // the sound before and after
  await g.click('#go-ums')
  await g.click('#hear-before')
  await sleep(1500)
  const now = () => g.evaluate(() => ({ word: document.querySelector('.said .now')?.textContent ?? '', after: document.getElementById('hear').classList.contains('after'), pressed: [...document.querySelectorAll('.ab button')].map((b) => b.getAttribute('aria-pressed')).join() }))
  const h2 = await now()
  await g.click('#hear-after')
  await sleep(700)
  const h3 = await now()
  check('Guide window: the sound before plays, with the word that is spoken lit up; and after goes on from there', h2.pressed === 'true,false' && !h2.after && h3.pressed === 'false,true' && h3.after && (!!h2.word || !!h3.word), JSON.stringify([h2, h3]))
  await shot(g, 'howto-hear')
  await g.click('#go-noise')
  check('Guide window: another page is quiet, and has sounds of its own', (await g.locator('#hear-before').count()) === 1 && (await now()).pressed === 'false,false')

  // everything that can be asked: a name at the top leads to how somebody would say it
  await g.click('#go-ai')
  const asks = await g.$$eval('.asks button', (b) => b.map((x) => x.textContent))
  const rows = await g.$$eval('.list .row b', (b) => b.map((x) => x.textContent))
  await g.click('.asks button:last-child')
  await g.waitForSelector('.row.here')
  await sleep(900)
  const there = await g.evaluate(() => { const r = document.querySelector('.row.here'), b = r.getBoundingClientRect(); return { name: r.querySelector('b').textContent, words: r.querySelector('p').textContent, seen: b.top >= 0 && b.bottom <= innerHeight, pictures: r.closest('.list').querySelectorAll('.row').length } })
  check('Guide window: Ask AI shows everything that can be asked, and a name leads to its example', asks.length === 15 && asks.every((n) => rows.includes(n)) && there.name === asks.at(-1) && there.seen && /^“.+”$/.test(there.words), JSON.stringify(there))
  await shot(g, 'howto-asks')
  await g.fill('#search', 'make a picture')
  check('Guide window: whoever looks for making a picture finds it there', (await g.$$eval('.found .go div', (x) => x.map((e) => e.firstChild.textContent)))[0] === 'Ask AI')

  // searching
  await g.fill('#search', 'tiktok')
  const found = await g.$$eval('.found .go div', (x) => x.map((e) => e.firstChild.textContent))
  await g.press('#search', 'Enter')
  check('Guide window: searching finds the page, and Enter opens it', found[0] === 'Upright version' && (await g.textContent('#title')) === 'Upright version', found.join(', '))
  await g.fill('#search', 'xyzzy')
  check('Guide window: and says so when there is nothing', /Nothing found/.test(await g.textContent('#title')))
  await g.press('#search', 'Escape')
  check('Guide window: Esc goes back to the page', (await g.textContent('#title')) === 'Upright version')

  // privacy and licences
  await g.click('#go-about')
  const texts = await g.$$eval('details.text', (d) => d.map((x) => { x.open = true; return [x.id, x.textContent.length, x.scrollWidth <= x.clientWidth + 1] }))
  const all = await g.textContent('#page')
  check('Guide window: the privacy policy, what comes with the app and FFmpeg’s licence can be read there', texts.length === 3 && texts.every(([, n, fits]) => n > 3000 && fits) && /huggingface\.co/.test(all) && /GNU GENERAL PUBLIC LICENSE/.test(all) && /releases\/tag\/ffmpeg-9\.0\.2-1/.test(all) && !/\*\*|\]\(http/.test(all.replace(/\*\*\*+/g, '')), JSON.stringify(texts))
  await shot(g, 'howto-about')

  // "Show me in the app"
  await g.click('#go-settings')
  await g.click('#show')
  const framed = (win, sel) => win.waitForFunction((s) => {
    const f = document.getElementById('show-me'), e = document.querySelector(s)
    if (!f || !e) return false
    const [a, c] = [f.getBoundingClientRect(), e.getBoundingClientRect()]
    return c.width > 0 && Math.abs(a.left + a.width / 2 - (c.left + c.width / 2)) < 4 && Math.abs(a.top + a.height / 2 - (c.top + c.height / 2)) < 4 && c.top >= 0 && c.bottom <= innerHeight
  }, sel, { timeout: 8000 }).then(() => true, () => false)
  check('Guide window: "Show me in the app" opens Settings at the right place, with a frame round it', await framed(main, '#key-record'))
  await shot(main, 'howto-shown')
  // (what it shows next stands on the start window, and Settings is in front of that)
  await g.click('#go-record')
  await g.click('#show')
  check('Guide window: and it puts Settings away again for something on the start window', await framed(main, '#record') && (await main.isHidden('#settings-wrap')))
  await g.click('#go-settings')
  await g.click('#go-cut')
  await g.click('#show')
  if (editor) check('Guide window: and in the editor too', await framed(editor, '#split'))
  else check('Guide window: when no recording is open it says what to do', await g.waitForFunction(() => /open a recording first/.test(document.getElementById('note').textContent), null, { timeout: 5000 }).then(() => true, () => false))
  const refused = await g.evaluate(async () => [await window.howto.show('cut', 99), await window.howto.show('nonsense', -1)])
  check('Guide window: it can only ask for what stands in it', refused.join() === ',', JSON.stringify(refused))
  if (editor) {
    await editor.click('#tool-transcript')
    await editor.click('#how-to')
    check('Guide window: from the editor it opens on the page about the tool in use', await g.waitForFunction(() => document.getElementById('title').textContent.includes('ums'), null, { timeout: 5000 }).then(() => true, () => false))
  }
  check('Guide window: no errors on any page', !bad.length, bad.slice(0, 3).join(' | '))
  await g.keyboard.press('Escape').catch(() => undefined) // (it is gone before the key is let go)
  await waitGone(app, 'howto.html', 8000)
  // (the page is gone a moment before its window is)
  for (let i = 0; i < 50 && (await windows()); i++) await sleep(100)
  check('Guide window: Esc closes it, and Screen Snap stays open', (await windows()) === 0 && (await main.isVisible('#record')))
  // ("Show me" left the settings open; the tests after this one expect them as they were)
  if (await main.isVisible('#settings-wrap')) await main.click('#settings-toggle')
}

module.exports = { howtoSuite }
