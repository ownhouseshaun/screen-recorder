'use strict'
// Taking the background noise out: the example voice with a television and a fan behind it, and what the app makes of that.
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { open, lesson, ff, sleep, run, OUT, ROOT } = require('./lib.cjs')
run(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'snap-noise-'))
  const noisy = path.join(dir, 'noisy.flac')
  // (the television: another voice from another room, now and then; the fan: a soft rushing all the time)
  ff('-i', path.join(ROOT, 'test/fixtures/ums.flac'), '-i', path.join(ROOT, 'test/fixtures/jfk.wav'), '-f', 'lavfi', '-i', 'anoisesrc=color=brown:r=48000:a=0.05:seed=7:d=29',
    '-filter_complex', '[0:a]aresample=48000,volume=-1dB[v];[1:a]aresample=48000,apad=whole_dur=14,aloop=loop=3:size=672000,atrim=duration=29,highpass=f=250,lowpass=f=3200,volume=-11dB,aecho=0.8:0.5:23|41:0.25|0.15[tv];[2:a]highpass=f=70,lowpass=f=900,volume=-4dB[fan];[v][tv][fan]amix=inputs=3:normalize=0:duration=first[o]', '-map', '[o]', noisy)
  const s = await open({ sound: noisy, settings: { micEnabled: true, systemAudio: false } })
  try {
    const ed = await s.editor()
    const LEFT = ['#rail', '#drawer', '#stage']
    const noise = lesson('noise')
    await noise.shot(ed, { at: '#tool-music', see: LEFT })
    await ed.click('#tool-music')
    await ed.waitForSelector('#noise-on')
    await sleep(300)
    await noise.shot(ed, { at: '#noise-on', see: LEFT })
    await ed.click('#noise-on')
    await ed.waitForFunction(() => Object.keys(window.__editor.store.project.clean ?? {}).length > 0, null, { timeout: 120000 })
    await sleep(800)
    await noise.shot(ed, { at: '#noise-compare', see: LEFT })
    await ed.click('#noise-compare')
    await sleep(500)
    await noise.shot(ed, { see: LEFT })
    // the sound itself, as the app cleaned it
    const kept = fs.readdirSync(path.join(s.userData, 'pending'), { recursive: true }).map(String).filter((f) => /clean-/.test(f))
    console.log('cleaned:', kept.join(', '))
    const clean = path.join(s.userData, 'pending', kept.find((f) => /-one/.test(f)) ?? kept[0])
    ff('-i', path.join(s.work, 'film.mp4'), '-vn', '-ac', '1', '-b:a', '64k', path.join(OUT, 'noise-before.mp3'))
    ff('-i', clean, '-vn', '-ac', '1', '-b:a', '64k', path.join(OUT, 'noise-after.mp3'))
  } finally {
    await s.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
