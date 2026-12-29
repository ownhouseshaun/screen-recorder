import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { isMediaFile } from '../src/main/parse.ts'

const read = (f: string): string => readFileSync(join(import.meta.dirname, '..', f), 'utf8')

test('only real videos, sounds and pictures are taken in', () => {
  const says = (kind: string, ...inside: string[]): string => `ffmpeg version 6.0\n  libavutil\nInput #0, ${kind}, from 'video.mp4':\n  Duration: 00:00:01.00\n${inside.map((s, i) => `  Stream #0:${i}[0x1](und): ${s} (High), yuv420p`).join('\n')}`
  for (const k of ['mov,mp4,m4a,3gp,3g2,mj2', 'matroska,webm', 'avi', 'asf', 'mpeg', 'mpegts', 'mpegvideo', 'mp3', 'wav', 'aac', 'ogg', 'flac', 'gif', 'png_pipe', 'image2', 'jpeg_pipe', 'webp_pipe', 'bmp_pipe']) assert.ok(isMediaFile(says(k)), k)
  assert.ok(isMediaFile(says('matroska,webm', 'Video: hevc', 'Audio: eac3', 'Subtitle: subrip')))
  // (a phone writes a stream of its own next to the video, which nothing reads)
  assert.ok(isMediaFile(says('mov,mp4,m4a,3gp,3g2,mj2', 'Video: h264', 'Data: none')))
  // these open other files, or the internet
  for (const k of ['hls', 'concat', 'dash', 'svg_pipe', 'sdp', 'rtsp', 'lavfi', 'ffmetadata']) assert.ok(!isMediaFile(says(k)), k)
  // and these are hardly used by anybody, except to find a mistake in how they are read
  for (const c of ['Video: cfhd', 'Subtitle: hdmv_pgs_subtitle', 'Subtitle: dvd_subtitle', 'Audio: truespeech']) assert.ok(!isMediaFile(says('mov,mp4,m4a,3gp,3g2,mj2', 'Video: h264', c)), c)
  assert.ok(!isMediaFile('video.mp4: Invalid data found when processing input'))
  // (a name can't pretend to be the line that counts)
  assert.ok(!isMediaFile("Input #0, hls, from 'Input #0, mov, from x.mp4':"))
})

test('every page may load only what comes with the app', () => {
  const pages = readdirSync(join(import.meta.dirname, '../src/renderer')).filter((f) => f.endsWith('.html'))
  assert.ok(pages.length >= 8)
  for (const p of pages) {
    const rule = /Content-Security-Policy"\s+content="([^"]+)"/.exec(read(`src/renderer/${p}`))?.[1] ?? ''
    assert.match(rule, /default-src 'self'/, p)
    assert.match(rule, /script-src 'self'(;|$)/, `${p}: no other scripts, and none written into the page`)
    assert.ok(!/https?:|\*|unsafe-eval/.test(rule), `${p}: nothing from the internet: ${rule}`)
  }
})

test('the switches for tests do nothing in an installed app', () => {
  // (what is left there: an update can be fetched from this very computer, how often it looks for one then, and how long it waits before it says that it is behind)
  const left = new Set(['SCREEN_SNAP_UPDATE_FEED', 'SCREEN_SNAP_UPDATE_STALE_MS', 'SCREEN_SNAP_UPDATE_EVERY_MS', 'SCREEN_SNAP_BEHIND_S', 'SCREEN_SNAP_DEAD_SCREEN'])
  const files = readdirSync(join(import.meta.dirname, '../src/main'), { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts'))
  for (const f of files) {
    for (const line of read(`src/main/${f}`).split('\n')) {
      const name = /process\.env\.(SCREEN_SNAP_\w+)/.exec(line)?.[1]
      if (name && !left.has(name)) assert.match(line, /!app\.isPackaged|pretend/, `${f}: ${line.trim()}`)
    }
  }
})
