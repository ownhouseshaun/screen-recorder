'use strict'
// "Get a link", used the way a person uses it, against a pretend Google Drive and OneDrive on this computer. The browser is played by the test: it
// goes where the app wants it opened. (In an installed app that isn't registered with the services, sharing isn't there at all.)
const fs = require('node:fs')
const path = require('node:path')

async function shareSuite(o) {
  // (what comes after this part has to find the settings as they were)
  const { micEnabled, systemAudio, autoZoom, clickRings, keepProjects } = await o.main.evaluate(() => window.api.getSettings())
  await o.setSettings(o.main, { micEnabled: false, systemAudio: false, autoZoom: false, clickRings: false, keepProjects: false })
  try {
    await shareSuiteInner(o)
  } finally {
    await o.setSettings(o.main, { micEnabled, systemAudio, autoZoom, clickRings, keepProjects }).catch(() => undefined)
  }
}

async function shareSuiteInner({ app, main, userData, isWin, drive, check, log, sleep, shot, record, setSettings }) {
  log('--- a link to share ---')
  const { editor } = await record(app, main, 'share', { seconds: 2 })
  // (saves and leaves the editor open)
  const keepOpen = async (name) => {
    await editor.fill('#name', name)
    await editor.click('#save')
    await editor.waitForFunction(() => !document.getElementById('saved').hidden, null, { timeout: 120000 })
    return editor.getAttribute('#saved-path', 'title')
  }
  const packaged = await app.evaluate(({ app: x }) => x.isPackaged)
  log(packaged ? 'an installed app: only whether sharing is offered' : 'from the code: everything, with pretend services')
  if (packaged) {
    const out = await keepOpen('Not shared')
    const st = await editor.evaluate(() => window.editor.shareStatus())
    check('Share: an app that isn’t registered with a service doesn’t offer it', fs.existsSync(out) && st.services.length > 0 === (await editor.isVisible('#saved-link')))
    await editor.click('#saved-finish', { noWaitAfter: true }).catch(() => undefined)
    await sleep(1200)
    return
  }
  // the person's browser
  await app.evaluate(({ shell }) => { global.__opened = []; shell.openExternal = async (u) => { global.__opened.push(u); if (!global.__noBrowser) fetch(u).then((r) => r.text()).catch(() => undefined) } })
  const opened = () => app.evaluate(() => global.__opened)
  const copied = () => app.evaluate(({ clipboard }) => clipboard.readText())
  const text = (sel) => editor.textContent(sel)
  const out = await keepOpen('Shared video')
  check('Share: after saving there is “Get a link”, and nothing was sent yet', (await editor.isVisible('#saved-link')) && drive.seen.length === 0)
  await editor.click('#saved-link')
  await editor.waitForSelector('#share-google')
  check('Share: it asks where, and says what happens', /Connect Google Drive/.test(await text('#share-google')) && /Connect OneDrive/.test(await text('#share-microsoft')) && /anyone you send the link to/.test(await text('.share-body')) && drive.seen.length === 0)

  for (const [k, host] of [['google', /^https:\/\/drive\.google\.com\//], ['microsoft', /^https:\/\/1drv\.ms\//]]) {
    drive.trouble.drop = 0
    await editor.click(`#share-${k}`)
    const ready = await editor.waitForSelector('#share-url', { timeout: 40000 }).then(() => true, () => false)
    const file = [...drive.files.values()].find((f) => f.kind === k && !f.folder)
    const url = ready ? await editor.inputValue('#share-url') : ''
    check(`Share: ${k}: signed in, sent, and here is the link`, ready && host.test(url) && !!file && file.data.equals(fs.readFileSync(out)) && file.name === path.basename(out), ready ? url : await text('.share-body'))
    check(`Share: ${k}: the link is copied, and anyone who has it can watch`, (await copied()) === url && !!file?.shared && /Anyone who has it/.test(await text('#share-note')))
    if (k === 'google') await shot(editor, 'share-link')
    await editor.click('#share-close')
    await editor.click('#saved-link')
    check(`Share: ${k}: opened again it shows the same link and sends nothing twice`, (await editor.inputValue('#share-url')) === url && [...drive.files.values()].filter((f) => f.kind === k && !f.folder).length === 1)
    await editor.click(k === 'google' ? '#share-stop' : '#share-delete')
    await editor.waitForFunction(() => /taken back/.test(document.querySelector('.share-title').textContent), null, { timeout: 10000 }).catch(() => undefined)
    const after = [...drive.files.values()].find((f) => f.kind === k && !f.folder)
    check(`Share: ${k}: ${k === 'google' ? 'Stop sharing takes the link back and leaves the video there' : 'Delete it there removes the video'}`, k === 'google' ? !!after && after.shared === null : !after, await text('#share-note'))
    await editor.click('#share-close')
    await editor.click('#saved-link')
    await editor.waitForSelector(`#share-${k}`)
  }
  check('Share: signed in once, it doesn’t ask again', /Put it in Google Drive/.test(await text('#share-google')) && (await opened()).length === 2, JSON.stringify((await opened()).length))
  const where = new URL((await opened())[0])
  check('Share: it asks Google for as little as there is: only files the app itself made', where.searchParams.get('scope') === 'https://www.googleapis.com/auth/drive.file')

  // the key is nowhere to be read
  const hits = []
  const look = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const f = path.join(dir, e.name); if (e.isDirectory()) look(f); else try { if (fs.statSync(f).size < 2e7 && fs.readFileSync(f).includes('refresh-google-SECRET')) hits.push(e.name) } catch { /* in use */ } } }
  look(userData)
  check('Share: the sign-in is locked: it can’t be read in any file, and the page never gets it', hits.length === 0 && !/refresh|access-/.test(await editor.evaluate(() => window.editor.shareStatus().then((s) => JSON.stringify(s)))) && fs.existsSync(path.join(userData, 'share-keys.json')), hits.join(', '))

  // trouble
  drive.trouble.full = true
  await editor.click('#share-google')
  await editor.waitForSelector('#share-error', { timeout: 15000 })
  check('Share: a full storage is told in plain words', /is full/.test(await text('#share-error')), await text('#share-error'))
  drive.trouble.full = false
  drive.trouble.stuck = true
  await editor.click('#share-google')
  await editor.waitForFunction(() => /Sending/.test(document.getElementById('share-step')?.textContent ?? ''), null, { timeout: 15000 })
  await shot(editor, 'share-sending')
  await editor.click('#share-cancel')
  await editor.waitForSelector('#share-google', { timeout: 15000 })
  drive.trouble.stuck = false
  await sleep(500)
  check('Share: Cancel stops it, without an error, and nothing half sent stays there', (await editor.locator('#share-error').count()) === 0 && drive.uploads.size === 0, String(drive.uploads.size))

  // a permission that was taken back at Google: it asks to sign in again and carries on
  drive.trouble.revoked = true
  await app.evaluate(() => undefined)
  const before = (await opened()).length
  await editor.evaluate(() => window.editor.disconnectShare('google'))
  drive.trouble.revoked = false
  await editor.click('#share-close')
  await editor.click('#saved-link')
  await editor.waitForSelector('#share-google')
  check('Share: Disconnect forgets the sign-in, and tells Google', /Connect Google Drive/.test(await text('#share-google')) && drive.seen.some((x) => x.path === '/revoke'), await text('#share-google'))
  await editor.click('#share-google')
  await editor.waitForSelector('#share-url', { timeout: 40000 })
  check('Share: and connecting again works', (await opened()).length === before + 1)
  await editor.click('#share-close')

  // someone who doesn't sign in after all
  await app.evaluate(() => { global.__noBrowser = true })
  await editor.evaluate(() => window.editor.disconnectShare('microsoft'))
  await editor.click('#saved-link')
  await editor.waitForSelector('#share-url')
  await editor.click('#share-stop')
  await editor.waitForFunction(() => /taken back/.test(document.querySelector('.share-title').textContent), null, { timeout: 10000 })
  await editor.click('#share-close')
  await editor.click('#saved-link')
  await editor.click('#share-microsoft')
  await editor.waitForFunction(() => /sign in, in your browser/.test(document.getElementById('share-step')?.textContent ?? ''), null, { timeout: 10000 })
  await editor.click('#share-cancel')
  check('Share: signing in can be called off', await editor.waitForSelector('#share-microsoft', { timeout: 10000 }).then(() => true, () => false))
  // only what this window saved may be sent
  const other = path.join(userData, 'settings.json')
  const refused = await editor.evaluate((f) => window.editor.share('google', f), other)
  check('Share: a page can’t have any other file sent', refused.ok === false && /can’t be shared/.test(refused.error), JSON.stringify(refused))
  const odd = (await opened()).length
  await editor.evaluate(() => window.editor.openShared('https://evil.example/x'))
  await editor.evaluate(() => window.editor.openShared('file:///etc/passwd'))
  check('Share: only the services’ own pages are opened', (await opened()).length === odd)
  await editor.keyboard.press('Escape')
  check('Share: Esc goes back to the editor', (await editor.isHidden('#share')) && !(await editor.evaluate(() => document.querySelector('.editor').inert)))
  await app.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: false }) })
  await editor.click('#saved-finish', { noWaitAfter: true }).catch(() => undefined)
  await sleep(1200)
  void isWin
}

module.exports = { shareSuite }
