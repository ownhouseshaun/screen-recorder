'use strict'
// Playing a video in the editor that is cut in many places. Every piece has to be seen and heard, and what was cut out must not be heard (the end of an "um"
// just before the next word). Read off from the players themselves, every few milliseconds: which are turned up, and where in the file they are.
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

async function playSuite(o) {
  const { micEnabled, systemAudio, autoZoom, clickRings, keepProjects } = await o.main.evaluate(() => window.api.getSettings())
  await o.setSettings(o.main, { micEnabled: false, systemAudio: false, autoZoom: false, clickRings: false, keepProjects: false })
  try {
    await playSuiteInner(o)
  } finally {
    await o.setSettings(o.main, { micEnabled, systemAudio, autoZoom, clickRings, keepProjects }).catch(() => undefined)
  }
}

async function playSuiteInner({ app, main, outDir, check, log, shot, record, answerPicker, waitGone, FFMPEG }) {
  log('--- playing a video that is cut in many places ---')
  const { editor } = await record(app, main, 'play', { seconds: 3 })
  fs.mkdirSync(outDir, { recursive: true })
  const film = path.join(outDir, 'play.mp4')
  const made = spawnSync(FFMPEG, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=24', '-f', 'lavfi', '-i', 'anoisesrc=color=white:seed=1:d=24:a=0.05:r=48000', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-g', '60', '-c:a', 'aac', '-ac', '2', film])
  if (made.status) throw new Error(String(made.stderr).slice(0, 300))
  await editor.click('#tool-media')
  await answerPicker(app, [film])
  await editor.click('#add-media')
  await editor.waitForFunction(() => window.__editor.store.project.clips.length === 2, null, { timeout: 30000 })

  /** Plays pieces of the film, and tells for each how much of it was seen and heard, and how much was heard that isn't in it. */
  const play = (kind, pieces) => editor.evaluate(async ({ kind, pieces }) => {
    const { store: s, player } = window.__editor
    const film = s.project.clips.find((c) => c.kind === 'video')
    let at = 0
    const list = pieces.map(([a, b], i) => {
      const it = { id: `piece${i}`, from: a, to: b, start: at }
      at += b - a
      return it
    })
    s.edit((p) => {
      const clips = list.map((x) => ({ ...film, id: x.id, in: x.from, out: x.to, start: x.start, hasAudio: kind === 'video' }))
      if (kind === 'video') return { ...p, clips, sounds: [] }
      // the sound of the film as a sound of its own, cut in the same places
      const track = p.tracks.find((t) => t.kind === 'audio').id
      const sound = { track, origin: 'split', media: film.media, name: 'x', duration: 24, speed: 1, volume: 1, fadeIn: 0, fadeOut: 0, loop: false, duck: false }
      return { ...p, clips, sounds: list.map((x) => ({ ...sound, id: `sound${x.id}`, offset: x.from, start: x.start, length: x.to - x.from })) }
    })
    s.seek(0)
    await new Promise((r) => setTimeout(r, 1200))
    const got = list.map(() => ({ seen: 0, heard: 0, outside: 0 }))
    let last = performance.now()
    const t0 = last
    const look = () => {
      const now = performance.now()
      const ms = Math.min(50, now - last)
      last = now
      const t = s.playhead
      for (const [i, x] of list.entries()) {
        const v = player.nodes.get(x.id)?.el
        if (v && v.isConnected && v.style.display !== 'none' && v.readyState >= 2 && !v.seeking && t >= x.start) got[i].seen += ms
        const el = kind === 'video' ? v : player.sounds.get(`sound${x.id}`)
        if (!el || el.paused || el.muted || el.volume < 0.01 || el.seeking || el.readyState < 3) continue
        // (what is told now is heard a moment later)
        const m = el.currentTime + (player.delay?.value ?? 0.05)
        if (m < x.from - 0.01 || m > x.to + 0.01) got[i].outside += ms
        else got[i].heard += ms
      }
    }
    const eye = setInterval(look, 4)
    s.setPlaying(true)
    await new Promise((r) => {
      const w = setInterval(() => {
        if (s.playing && performance.now() - t0 < (at + 20) * 1000) return
        clearInterval(w)
        r()
      }, 30)
    })
    clearInterval(eye)
    const took = (performance.now() - t0) / 1000
    s.setPlaying(false)
    return { took, long: at, got: got.map((g, i) => ({ ...g, long: (list[i].to - list[i].from) * 1000 })) }
  }, { kind, pieces })

  // 22 pieces: more than there are players at a time, some of them short
  const pieces = Array.from({ length: 22 }, (_, i) => [i + 0.2, i + 0.2 + [0.7, 0.45, 0.3][i % 3]])
  for (const [kind, name] of [['video', 'with its own sound'], ['sound', 'with the sound on a track of its own']]) {
    const r = await play(kind, pieces)
    if (kind === 'video') await shot(editor, 'play')
    const n = (f) => r.got.map((g) => Math.round(f(g))).join(' ')
    const all = `took ${r.took.toFixed(1)} s of ${r.long.toFixed(1)}; seen (%): ${n((g) => (g.seen / g.long) * 100)}; heard (%): ${n((g) => (g.heard / g.long) * 100)}; heard though it was cut out (ms): ${n((g) => g.outside)}`
    check(`Playing a cut video ${name}: every piece is seen and heard, also after the eighth`, r.got.every((g) => g.seen > g.long * 0.5 && g.heard > g.long * 0.5), all)
    const outside = r.got.reduce((t, g) => t + g.outside, 0) / r.got.length
    check(`Playing a cut video ${name}: what was cut out is not heard`, outside < 25 && Math.max(...r.got.map((g) => g.outside)) < 120, `${outside.toFixed(0)} ms at a cut`)
    check(`Playing a cut video ${name}: it goes on without stopping at the cuts`, r.took < r.long * 1.25 + 1.5, `${r.took.toFixed(1)} s for ${r.long.toFixed(1)} s`)
  }
  await app.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: false }) })
  await editor.click('#discard', { noWaitAfter: true }).catch(() => undefined)
  await waitGone(app, 'editor.html', 30000)
}

module.exports = { playSuite }
