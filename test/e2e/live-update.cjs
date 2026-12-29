'use strict'
// Does an installed app of the version before really find, download and install what is live now? With the real update feed, and without anybody clicking "Check now".
//   node test/e2e/live-update.cjs <Setup.exe of the version before> <the version that is live>
const { _electron: electron } = require('playwright-core')
const { launch: launchApp } = require('./let-in.cjs')
const { spawnSync } = require('node:child_process')
const path = require('node:path')
const [setup, wanted] = [path.resolve(process.argv[2]), process.argv[3]]
const DIR = path.join(process.env.LOCALAPPDATA, 'Programs', 'snap-live-update')
const EXE = path.join(DIR, 'Screen Snap.exe')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const log = (...a) => console.log(`[${new Date().toISOString().slice(11, 19)}]`, ...a)
const until = async (fn, ms, every = 500) => { const t = Date.now(); for (;;) { const v = await Promise.resolve().then(fn).catch(() => null); if (v) return v; if (Date.now() - t > ms) return null; await sleep(every) } }
const version = () => { const asar = require('@electron/asar'); asar.uncacheAll(); return JSON.parse(asar.extractFile(path.join(DIR, 'resources', 'app.asar'), 'package.json').toString()).version }
let bad = 0
const check = (what, ok, more = '') => { log(ok ? 'PASS' : 'FAIL', what, more && `— ${more}`); if (!ok) bad++ }
;(async () => {
  spawnSync(setup, ['/S', '/currentuser', `/D=${DIR}`], { windowsHide: true, timeout: 300000 })
  const before = await until(version, 60000)
  log('installed', before)
  const app = await launchApp(electron, { executablePath: EXE, timeout: 120000 })
  const main = await until(() => app.windows().find((p) => p.url().includes('index.html')), 60000)
  await until(() => main.evaluate(() => !!window.api), 30000)
  let last = ''
  const t = Date.now()
  const s = await until(async () => {
    const x = await main.evaluate(() => window.api.getUpdateStatus())
    const line = `${x.state} ${x.latest ?? ''} ${x.detail ?? ''}`.trim()
    if (line !== last) log(`after ${Math.round((Date.now() - t) / 1000)} s:`, (last = line))
    return x.state === 'ready' || x.state === 'error' || x.state === 'none' ? x : null
  }, 300000)
  check('it finds and downloads the live version by itself', s?.state === 'ready' && s.latest === wanted, JSON.stringify(s))
  if (s?.state === 'ready') {
    await main.evaluate(() => window.api.installUpdate()).catch(() => undefined)
    check('and is that version afterwards', await until(() => version() === wanted, 180000), String(await until(version, 5000)))
    check('and is open again', await until(() => /Screen Snap\.exe/.test(spawnSync('tasklist', ['/FI', 'IMAGENAME eq Screen Snap.exe', '/NH'], { encoding: 'utf8', windowsHide: true }).stdout), 60000))
    check('with the program for the camera background', require('node:fs').existsSync(path.join(DIR, 'resources', 'person', 'person.exe')))
  }
  spawnSync('taskkill', ['/F', '/T', '/IM', 'Screen Snap.exe'], { windowsHide: true })
  process.exit(bad ? 1 : 0)
})().catch((e) => { console.log('ERROR', e.stack); process.exit(1) })
