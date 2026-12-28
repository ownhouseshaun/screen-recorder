import { statfs } from 'node:fs/promises'

/** With less than this left (bytes) no recording is started, and a running one is stopped and saved while that is still possible. */
export const TOO_LITTLE = 300 * 1024 * 1024
/** With less than this left the person is told before it gets that far. */
export const GETTING_LOW = 2 * 1024 ** 3

/** How much room there is on the disk where recordings are kept (bytes). When it can't be found out, it doesn't get in the way. */
export async function roomLeft(dir: string): Promise<number> {
  try {
    const s = await statfs(dir)
    return s.bavail * s.bsize
  } catch {
    return Infinity
  }
}

export const inWords = (bytes: number): string => (bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : `${Math.max(0, Math.floor(bytes / 1024 ** 2))} MB`)
