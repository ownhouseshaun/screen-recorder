import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { encoderArgs, HARDWARE_ENCODERS } from '../src/main/args.ts'
import type { Quality } from '../src/shared/types.ts'

const FFMPEG = createRequire(import.meta.url)('../scripts/ffmpeg.cjs') as string
const ask = (...args: string[]): string => {
  const r = spawnSync(FFMPEG, ['-hide_banner', ...args], { encoding: 'utf8', maxBuffer: 1e8 })
  return r.stdout + r.stderr
}
const QUALITIES: Quality[] = ['high', 'veryhigh', 'maximum', 'studio', 'lossless']
/** These belong to FFmpeg itself, not to one way of writing a video. */
const COMMON = new Set(['c', 'b', 'q', 'profile', 'tag', 'pix_fmt', 'global_quality', 'g', 'r', 'colorspace', 'color_primaries', 'color_trc', 'color_range', 'vf', 'f', 'i', 'hide_banner', 'loglevel', 'frames', 'an', 'y', 't', 'nostdin'])

test('this FFmpeg knows every setting that is given to a graphics card: a computer to try them on isn’t always there', () => {
  const known = ask('-encoders')
  let looked = 0
  for (const encoder of HARDWARE_ENCODERS) {
    if (!new RegExp(` ${encoder} `).test(known)) {
      // (Apple's are only in the one for a Mac, and the others not in there)
      assert.ok(encoder.endsWith('_videotoolbox') || process.platform === 'darwin', `${encoder} is missing`)
      continue
    }
    const about = ask('-h', `encoder=${encoder}`)
    for (const quality of QUALITIES) for (const basic of [false, true]) {
      const args = encoderArgs(encoder, quality, 1920 * 1080 * 60, basic)
      if (args[1] !== encoder) continue // (lossless is always done by the processor)
      for (let i = 0; i < args.length; i++) {
        const name = /^-([a-z][a-z0-9_-]*)(:\w+)?$/i.exec(args[i])?.[1]
        if (!name || COMMON.has(name)) continue
        const at = about.search(new RegExp(`^ +-${name} +<`, 'm'))
        assert.ok(at >= 0, `${encoder} doesn’t know -${name} (${quality})`)
        // a word has to be one of the words it knows
        const value = args[i + 1]
        if (/^[a-z]/i.test(value) && !/^(true|false)$/.test(value)) {
          const mine = about.slice(at).split('\n').slice(1)
          const words = mine.slice(0, Math.max(0, mine.findIndex((l) => /^ +-\w/.test(l)))).map((l) => l.trim().split(/\s+/)[0])
          assert.ok(words.includes(value), `${encoder}: -${name} ${value} is not one of ${words.join(', ')}`)
        }
        looked++
      }
    }
  }
  assert.ok(looked > 20 || process.platform === 'darwin', `${looked} settings`)
})

test('it has everything that the app asks of it', () => {
  const [encoders, decoders, filters] = [ask('-encoders'), ask('-decoders'), ask('-filters')]
  for (const e of ['libx264', 'libx265', 'libvpx-vp9', 'libopus', 'aac', 'flac', 'libmp3lame', 'pcm_s16le', 'png', 'mjpeg', 'libwebp', 'gif', 'mov_text', 'srt', 'webvtt']) assert.match(encoders, new RegExp(` ${e} `), e)
  for (const d of ['h264', 'hevc', 'vp8', 'vp9', 'libdav1d', 'aac', 'mp3', 'opus', 'vorbis', 'flac', 'png', 'mjpeg', 'webp', 'gif']) assert.match(decoders, new RegExp(` ${d} `), d)
  for (const f of ['arnndn', 'maskedmerge', 'mergeplanes', 'premultiply', 'unpremultiply', 'zoompan', 'perspective', 'paletteuse', 'sidechaincompress', 'alimiter', 'atempo', 'gblur', 'tpad', 'showinfo', ...(process.platform === 'win32' ? ['ddagrab'] : [])]) assert.match(filters, new RegExp(` ${f} `), f)
  if (process.platform === 'win32') assert.match(ask('-devices'), / gdigrab /)
})
