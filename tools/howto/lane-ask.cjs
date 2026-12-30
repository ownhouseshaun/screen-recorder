'use strict'
// Ask AI, against a pretend service on this computer: a lot of things in one go, and a new picture (that is ai-picture.svg, drawn for this guide).
const fs = require('node:fs')
const path = require('node:path')
const { open, lesson, sleep, run, chrome, ff } = require('./lib.cjs')
const { fakeService } = require('../../test/e2e/ai-settings-suite.cjs')
run(async () => {
  const page = await (await chrome()).newPage({ viewport: { width: 1536, height: 864 } })
  await page.setContent(`<body style="margin:0">${fs.readFileSync(path.join(__dirname, 'ai-picture.svg'), 'utf8')}`)
  const png = await page.screenshot()
  await page.close()
  const LOTS = 'Cut the end where nothing happens, add a title, say how close the airport is, put my song under it, hold the map for two seconds, and give it a blue background'
  const DRAW = 'Make a picture of a cosy house at night with a big moon, and show it for 3 seconds at the start'
  const s = await open({ clicks: [] })
  const ai = await fakeService((asked) => ({
    plan: asked === DRAW
      ? { summary: '', cannot: [], steps: [{ op: 'picture', prompt: 'A cosy house at night, big full moon, stars, flat colours', at: 'start', seconds: 3 }] }
      : {
          summary: '', cannot: [],
          steps: [
            { op: 'cut', from: 21, to: 28.7 }, { op: 'title', text: 'A sunny house', subtitle: 'Near the airport', seconds: 3 }, { op: 'comment', text: 'Only 12 minutes to the airport', at: 1, seconds: 4, style: 'bubble', spot: 'top-right' },
            { op: 'music', file: 'F1', volume: 30 }, { op: 'freeze', at: 12, seconds: 2 }, { op: 'background', preset: 'ocean' }
          ]
        }
  }), () => ({ png, wait: 2500 }))
  try {
    const ed = await s.editor()
    const song = path.join(s.work, 'Quiet song.mp3')
    ff('-f', 'lavfi', '-i', 'sine=frequency=220:duration=40,volume=0.4,tremolo=f=0.5:d=0.8', song)
    await ed.evaluate(async (f) => window.__editor.actions.know(await window.editor.addMedia([f], 'music')), song)
    await s.panel.evaluate((u) => window.api.setSettings({ aiEnabled: true, aiProvider: 'custom', aiBaseUrl: u, aiModels: { custom: 'my model' }, aiPictureModels: { custom: 'my model' } }), ai.url)
    const first = await ed.evaluate(() => { const st = window.__editor.store; st.edit((p) => ({ ...p, overlays: [], guide: undefined })); st.select(null); st.seek(0); return JSON.stringify(st.project) })
    // The pretend service calls itself "Custom". With OpenAI chosen, OpenAI stands there, and that is what most people will see.
    const asOpenAi = () => ed.evaluate(() => {
      const walk = document.createTreeWalker(document.getElementById('drawer'), NodeFilter.SHOW_TEXT)
      while (walk.nextNode()) walk.currentNode.data = walk.currentNode.data.replace(/\bCustom\b/g, 'OpenAI').replace(/[Yy]our service/g, 'OpenAI').replace('up to 8 still', 'up to 20 still')
    })
    const LEFT = ['#rail', '#drawer', '#stage']
    const take = async (l, o) => { await sleep(300); await asOpenAi(); await l.shot(ed, { still: true, ...o }) }

    const ask = lesson('ai')
    await ed.click('#tool-comments')
    await sleep(500)
    await ask.shot(ed, { at: '#tool-ai', see: LEFT })
    await ed.click('#tool-ai')
    await ed.waitForSelector('#ai-ask', { timeout: 10000 })
    await sleep(500)
    await take(ask, { at: '#ai-request', see: LEFT })
    await ed.fill('#ai-request', LOTS)
    await take(ask, { at: '#ai-ask', see: LEFT })
    await ed.click('#ai-ask')
    await ed.waitForSelector('#ai-plan', { timeout: 20000 })
    await sleep(900)
    await take(ask, { at: '#ai-apply', see: [...LEFT, '#timeline'] })
    await ed.click('#ai-apply')
    await ed.waitForSelector('#ai-done', { timeout: 60000 })
    await ed.evaluate(() => { window.__editor.store.seek(4.4) })
    await sleep(1500)
    await take(ask, { see: [...LEFT, '#timeline'] })

    await ed.evaluate((p) => { const st = window.__editor.store; st.edit(() => JSON.parse(p)); st.select(null); st.seek(0) }, first)
    await sleep(700)
    const draw = lesson('ai-picture')
    await ed.fill('#ai-request', '')
    await take(draw, { at: '#ai-request', see: LEFT })
    await ed.fill('#ai-request', DRAW)
    await take(draw, { at: '#ai-ask', see: LEFT })
    await ed.click('#ai-ask')
    await ed.waitForSelector('#ai-make-s1', { timeout: 20000 })
    await sleep(700)
    await take(draw, { at: '#ai-make-s1', see: LEFT })
    await ed.click('#ai-make-s1')
    await ed.waitForSelector('.plan-picture', { timeout: 20000 })
    await sleep(1200)
    await ed.evaluate(() => document.getElementById('ai-apply').scrollIntoView({ block: 'end' }))
    await take(draw, { at: '#ai-apply', see: [...LEFT, '#timeline'] })
    await ed.click('#ai-apply')
    await ed.waitForSelector('#ai-done')
    await ed.evaluate(() => { window.__editor.store.seek(1) })
    await sleep(1500)
    await take(draw, { see: [...LEFT, '#timeline'] })
  } finally {
    ai.close()
    await s.close()
  }
})
