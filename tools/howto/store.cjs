'use strict'
// The pictures for the page in the Microsoft Store, from the lanes (see README.md) and the guide itself: node tools/howto/store.cjs <folder of the lanes> [<picture of the guide>]
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const [from, guide] = process.argv.slice(2)
const to = path.join(__dirname, '../../store/images')
fs.mkdirSync(to, { recursive: true })
const PICK = { '1-record': 'record-2', '2-ums': 'ums-3', '3-noise': 'noise-3', '4-comments': 'comments-4', '5-zoom': 'zoom-done-1', '6-captions': 'captions-2', '7-upright': 'upright-3', '8-guide': 'guide-4', '9-screenshot': 'shots-6' }
const put = (src, name) => {
  // (fewer colours: a third of the size, and nobody sees it in pictures of an app)
  const r = spawnSync(require('../../scripts/ffmpeg.cjs'), ['-v', 'error', '-y', '-i', src, '-vf', 'split[a][b];[a]palettegen=max_colors=256:stats_mode=full[p];[b][p]paletteuse=dither=sierra2_4a', path.join(to, `${name}.png`)], { encoding: 'utf8' })
  if (r.status) throw new Error(r.stderr)
}
for (const [name, src] of Object.entries(PICK)) put(path.join(from, `${src}.png`), name)
if (guide) put(guide, '10-how-to')
console.log(fs.readdirSync(to).map((f) => `${f} ${Math.round(fs.statSync(path.join(to, f)).size / 1000)} KB`).join('\n'))
