import { closeSync, fsyncSync, openSync, renameSync, rmSync, writeSync } from 'node:fs'
import { dirname, extname } from 'node:path'

const HELD = new Set(['EBUSY', 'EPERM', 'EACCES'])
const wait = (ms: number): void => void Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)

/** Runs a file operation, trying again for a moment if Windows says the file is in use (something still has it open). */
export function retryBusy<T>(run: () => T, tries = 12, pauseMs = 250): T {
  for (let n = 1; ; n++) {
    try {
      return run()
    } catch (err) {
      if (n >= tries || !HELD.has((err as NodeJS.ErrnoException).code ?? '')) throw err
      wait(pauseMs)
    }
  }
}

/**
 * Writes a small file all at once or not at all. Written straight away, a file is empty for a moment, and when the computer goes off in that moment it stays
 * empty: the settings are gone, or a project is no longer in the list. So it is written next to it first, and takes the old one's place when it is really on the disk.
 */
export function writeSafely(path: string, data: string | Uint8Array, mode?: number): void {
  const tmp = `${path}.tmp`
  try {
    const f = openSync(tmp, 'w', mode)
    try {
      const all = typeof data === 'string' ? Buffer.from(data, 'utf8') : data
      for (let at = 0; at < all.length; ) at += writeSync(f, all, at)
      fsyncSync(f)
    } finally {
      closeSync(f)
    }
    retryBusy(() => renameSync(tmp, path), 8, 40)
  } catch (err) {
    rmSync(tmp, { force: true })
    throw err
  }
}

/** Deletes a file. False (and no error) when that isn't possible now. */
export function gone(path: string, tries = 4): boolean {
  try {
    retryBusy(() => rmSync(path, { force: true }), tries, 60)
    return true
  } catch {
    return false
  }
}

/** Where a video is made that is to become `target`: next to it, so that a file that is there already stays as it is until the new one is complete. */
export const unfinishedFor = (target: string): string => target.slice(0, target.length - extname(target).length) + '.unfinished' + extname(target)

/** What went wrong with a file, in words that help. `text`: what the system or FFmpeg said about it. */
export function fileTrouble(text: string, target: string): string {
  const dir = dirname(target)
  if (/ENOSPC|No space left on device|not enough space on the disk/i.test(text)) return 'There is not enough room on the disk. Make some room, or choose “Save as” and pick another disk.'
  if (/ENOENT|ENOTDIR|ENODEV|ENXIO|No such file or directory|cannot find the (path|drive|file)/i.test(text)) return `The folder “${dir}” can’t be found. Is it on a drive that is not connected? Choose “Save as” to put it somewhere else.`
  if (/EACCES|EPERM|EROFS|Permission denied|Access is denied/i.test(text)) return `Windows doesn’t let Screen Snap write in “${dir}”. Choose “Save as” to put it somewhere else.`
  if (/EBUSY|being used by another process/i.test(text)) return 'That file is open in another program. Close it there, or give the new one another name.'
  return text
}

/** How long copying a video from one file into another may take: a big one on a slow disk takes its time (milliseconds). */
export const patience = (bytes: number): number => Math.max(10 * 60_000, (bytes / 4_000_000) * 1000)
