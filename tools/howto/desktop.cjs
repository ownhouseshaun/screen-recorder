'use strict'
// Puts the pictures of scenes-panel.cjs on a desktop: the example page behind, the start window (or the little bar) in front. Usage: node desktop.cjs <folder>
const { chromium } = require('playwright-core')
const fs = require('node:fs')
const path = require('node:path')
const OUT = path.resolve(process.argv[2])
const [W, H] = [1360, 920]
;(async () => {
  const made = JSON.parse(fs.readFileSync(path.join(OUT, 'panel.json'), 'utf8'))
  const b = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {})
  const film = await b.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1.5 })
  await film.goto(`file://${path.join(__dirname, 'film.html')}`)
  await film.screenshot({ path: path.join(OUT, 'desk-a.png') })
  await film.evaluate(() => { document.body.classList.add('show-map'); document.querySelector('.a').classList.remove('on'); document.querySelector('.b').classList.add('on') })
  await film.screenshot({ path: path.join(OUT, 'desk-b.png') })
  const p = await b.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 2 })
  const url = (f) => `data:image/png;base64,${fs.readFileSync(path.join(OUT, f)).toString('base64')}`
  const [px, py, title] = [(W - 460) / 2, 210, 31]
  const desk = (f, inner) => `<style>body{margin:0;width:${W}px;height:${H}px;overflow:hidden;background:#f4f1ea;font:12.5px 'Segoe UI',Inter,sans-serif}.d{position:absolute;inset:0;width:100%;height:${H - 44}px;object-fit:cover;object-position:0 0}.t{position:absolute;left:0;right:0;bottom:0;height:44px;background:#e9edf3;border-top:1px solid #cfd6e0;display:flex;align-items:center;justify-content:center;gap:12px}.t i{width:24px;height:24px;border-radius:6px;background:#8fb7ea}.t i:nth-child(2){background:#f2b84b}.t i:nth-child(3){background:#7fc28b}.t i:nth-child(4){background:#ef4444}.w{position:absolute;box-shadow:0 26px 70px rgba(0,0,0,.45);border-radius:9px;overflow:hidden;background:#101216;color:#e8eaee}.b{height:${title}px;display:flex;align-items:center;padding:0 12px;background:#1b1e24}.b span{margin-left:auto;letter-spacing:15px;color:#b9c0cc}</style><img class="d" src="${url(f)}">${inner}<div class="t"><i></i><i></i><i></i><i></i></div>`
  const scenes = []
  const take = async (name, html, at) => {
    await p.setContent(html)
    await p.waitForTimeout(250)
    await p.screenshot({ path: path.join(OUT, `${name}.png`) })
    require('./pictures.cjs').ff('-i', path.join(OUT, `${name}.png`), '-c:v', 'libwebp', '-quality', '82', '-compression_level', '6', path.join(OUT, `${name}.webp`))
    scenes.push({ picture: name, at: [at[0] / W, at[1] / H, at[2] / W, at[3] / H].map((v) => Math.round(v * 1e4) / 100) })
  }
  const panel = (f) => `<div class="w" style="left:${px}px;top:${py}px;width:460px"><div class="b">Screen Snap<span>–✕</span></div><img src="${url(f)}" style="display:block;width:460px"></div>`
  const on = ([x, y, w, h]) => [px + x, py + title + y, w, h]
  await take('record-1', desk('desk-a.png', panel('rec-1.png')), on(made['rec-1'].at.mic))
  await take('record-2', desk('desk-a.png', panel('rec-2.png')), on(made['rec-2'].at.record))
  const [bw, bh] = made['rec-bar'].size
  const bx = (W - bw) / 2
  const stop = made['rec-bar'].at.stop
  await take('record-3', desk('desk-b.png', `<img src="${url('rec-bar.png')}" style="position:absolute;left:${bx}px;top:12px;width:${bw}px;height:${bh}px;box-shadow:0 10px 34px rgba(0,0,0,.45);border-radius:8px">`), [bx + stop[0], 12 + stop[1], stop[2], stop[3]])
  fs.writeFileSync(path.join(OUT, 'record.json'), JSON.stringify(scenes))
  console.log(JSON.stringify(scenes))
  await b.close()
})()
