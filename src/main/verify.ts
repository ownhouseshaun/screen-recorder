import { existsSync, statSync } from 'node:fs'
import { runFfmpeg } from './ffmpeg.ts'
import { lookedAt, parseMediaInfo } from './parse.ts'
import type { RecordingMeta } from '../shared/types.ts'

async function look(file: string): Promise<{ meta: RecordingMeta | null; sure: boolean }> {
  let stderr = ''
  // no real answer: once more, with plenty of time
  for (const timeout of [20000, 120000]) {
    ;({ stderr } = await runFfmpeg(['-hide_banner', '-i', file], timeout))
    if (lookedAt(stderr)) break
  }
  return { meta: parseMediaInfo(stderr), sure: lookedAt(stderr) }
}

export async function probeMedia(file: string): Promise<RecordingMeta | null> {
  return (await look(file)).meta
}

/** How long after the start of the file its first picture is shown, in seconds (the encoder puts it a little later than the sound). */
export async function firstPicture(file: string): Promise<number> {
  const r = await runFfmpeg(['-hide_banner', '-nostats', '-i', file, '-map', '0:v:0', '-frames:v', '1', '-vf', 'showinfo', '-fps_mode', 'passthrough', '-f', 'null', '-'])
  const t = Number(/ pts_time:([\d.]+)/.exec(r.stderr)?.[1])
  return t > 0 && t < 1 ? t : 0
}

export interface Verdict {
  ok: boolean
  reason?: string
  /** Not ok only because the file could not be looked at. It may be perfectly good. */
  unsure?: boolean
  meta?: RecordingMeta
}

const DECODE_ERROR = /invalid data|moov atom|error while decoding|corrupt|truncated|missing picture|could not find codec/i

/** Decodes a short window of the file; a recording that can't be decoded is not a recording. */
async function decodes(args: string[]): Promise<boolean> {
  const run = (): ReturnType<typeof runFfmpeg> => runFfmpeg(['-hide_banner', '-v', 'error', ...args, '-f', 'null', '-'], 5 * 60 * 1000)
  let res = await run()
  if (!res.ok && !res.stderr.trim()) res = await run() // stopped from outside, without a word about the recording
  return res.ok && !DECODE_ERROR.test(res.stderr)
}

/** Cheap structural check: the file exists, has a readable video stream, and isn't empty. */
export async function checkStructure(file: string): Promise<Verdict> {
  if (!existsSync(file)) return { ok: false, reason: 'The recording file was never created.' }
  if (statSync(file).size < 1024) return { ok: false, reason: 'The recording file is empty.' }
  const { meta, sure } = await look(file)
  if (!meta && !sure) return { ok: false, unsure: true, reason: 'The recording could not be checked.' }
  if (!meta) return { ok: false, reason: 'The recording has no readable video in it.' }
  if (!(meta.duration > 0.2)) return { ok: false, reason: 'The recording contains no video frames.' }
  return { ok: true, meta }
}

/** Full check run on every finished recording: structure, then decode the start and end. */
export async function verifyRecording(file: string): Promise<Verdict> {
  if (!existsSync(file) || statSync(file).size < 1024) return checkStructure(file)
  // all three at the same time: they don't need each other, and somebody is waiting for the editor
  const [structure, start, end] = await Promise.all([checkStructure(file), decodes(['-i', file, '-t', '2']), decodes(['-sseof', '-2', '-i', file])])
  if (!structure.ok) return structure
  if (!start) return { ok: false, reason: 'The recording can’t be decoded (the start is damaged).' }
  if (structure.meta!.duration > 6 && !end) return { ok: false, reason: 'The recording can’t be decoded (the end is damaged).' }
  return structure
}
