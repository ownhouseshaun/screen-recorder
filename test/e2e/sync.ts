// Are picture, computer sound and microphone recorded in step? Runs the app's own recording command on a real Windows computer, sends both
// sound sources a beep at a known moment, turns a corner of the screen white at another, and looks up both in the finished file.
import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildRecordArgs, type RecordArgsInput } from '../../src/main/args.ts'
import { ClockLines } from '../../src/main/click-times.ts'

const FFMPEG = createRequire(import.meta.url)('ffmpeg-static') as string
const dir = mkdtempSync(join(tmpdir(), 'sync-'))
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const LIMIT = 200 // ms
let failed = 0

const mouse = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', join(import.meta.dirname, 'real-mouse.ps1')], { windowsHide: true })
await new Promise((r) => mouse.stdout.once('data', r))
const click = (): Promise<number> => new Promise((r) => {
  mouse.stdout.once('data', (d) => r(Number(/done \d+ (\d+)/.exec(String(d))![1])))
  mouse.stdin.write('500 300\n')
})
const run = (args: string[]): ReturnType<typeof spawnSync> => spawnSync(FFMPEG, ['-hide_banner', ...args], { maxBuffer: 1 << 28, windowsHide: true })

for (let turn = 1; turn <= 2; turn++) {
  const file = join(dir, `${turn}.mp4`)
  const beep = Date.now() + 6000
  const servers = ['system', 'mic'].map((kind) => {
    const url = `\\\\.\\pipe\\sync-${process.pid}-${turn}-${kind}`
    // like the app: only sound from after FFmpeg connects is sent, as it comes in
    const server = createServer((sock) => {
      const from = Date.now()
      let sent = 0
      const timer = setInterval(() => {
        const until = Math.floor((Date.now() - from) * 48)
        const b = Buffer.alloc(Math.max(0, until - sent) * 8)
        for (let i = sent; i < until; i++) {
          const at = from + i / 48
          if (at < beep || at > beep + 300) continue
          const v = 0.5 * Math.sin((i / 48000) * 2 * Math.PI * 1000)
          b.writeFloatLE(v, (i - sent) * 8)
          b.writeFloatLE(v, (i - sent) * 8 + 4)
        }
        if (b.length && sock.writable) sock.write(b)
        sent = Math.max(sent, until)
      }, 10)
      sock.on('error', () => undefined).on('close', () => clearInterval(timer))
    }).listen(url)
    return { url, kind: kind as 'system' | 'mic', server }
  })
  const input: RecordArgsInput = {
    backend: 'gdigrab', rect: { x: 0, y: 0, width: 1024, height: 768 }, fps: 60, outputHeight: null, quality: 'maximum', encoder: 'libx264', showCursor: true,
    audio: servers.map(({ url, kind }) => ({ url, kind, volume: 1 })), outputPath: file, clock: true
  }
  const clock = new ClockLines()
  let said = ''
  const ff = spawn(FFMPEG, buildRecordArgs(input), { windowsHide: true })
  ff.stderr.setEncoding('utf8').on('data', (t: string) => (said += clock.push(t, Date.now())))
  ff.stdout.resume()
  await sleep(4500)
  const shown = [await click()]
  await sleep(2500)
  shown.push(await click())
  await sleep(1000)
  ff.stdin.write('q')
  await Promise.race([new Promise((r) => ff.once('exit', r)), sleep(10000)])
  ff.kill()
  for (const s of servers) s.server.close()

  const info = String(run(['-copyts', '-i', file, '-map', '0:v', '-vf', 'crop=50:30:51:691,scale=1:1:flags=area,format=gray,showinfo', '-fps_mode', 'passthrough', '-f', 'null', '-']).stderr)
  const base = Number(/config in time_base: 1\/(\d+)/.exec(info)?.[1])
  const lit = [...info.matchAll(/ n: *\d+ pts: *(\d+) .*?mean:\[(\d+)/g)].map((m) => ({ t: (Number(m[1]) / base) * 1000, on: Number(m[2]) > 128 }))
  const flips = lit.filter((f, i) => i && f.on !== lit[i - 1].on).map((f) => f.t)
  /** Clock time at which the picture's time 0 was. */
  const picture = (shown[0] - flips[0] + (shown[1] - flips[1])) / 2
  const sound = (track: number): number => {
    const pcm = run(['-v', 'error', '-i', file, '-map', `0:a:${track}`, '-ac', '1', '-ar', '48000', '-f', 'f32le', '-']).stdout as Buffer
    for (let i = 0; i + 4 <= pcm.length; i += 4) if (Math.abs(pcm.readFloatLE(i)) > 0.1) return beep - i / 4 / 48
    return NaN
  }
  const [system, mic] = [sound(1), sound(2)]
  const check = (name: string, ms: number): void => {
    const ok = Math.abs(ms) <= LIMIT
    if (!ok) failed++
    console.log(`${ok ? 'PASS' : 'FAIL'} Sync ${turn}: ${name} — ${Math.round(ms)} ms`)
  }
  check('microphone against computer sound', mic - system)
  check('computer sound against the picture', system - picture)
  check('microphone against the picture', mic - picture)
  check('the clock used for clicks against the picture', clock.clock - picture)
  if (said.trim()) console.log(said.trim().split('\n').slice(0, 6).map((l) => `  | ${l}`).join('\n'))
}
mouse.stdin.end()
console.log(failed ? `FAILED: ${failed} sync checks` : 'Sync: all checks passed')
process.exit(failed ? 1 : 0)
