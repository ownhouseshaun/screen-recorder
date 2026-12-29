import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { app } from 'electron'
import { gone, retryBusy, unfinishedFor, writeSafely } from './files.ts'

/** Finished recordings live here until the user saves or discards them. */
export function pendingDir(): string {
  const dir = join(app.getPath('userData'), 'pending')
  mkdirSync(dir, { recursive: true })
  return dir
}

export const tempPathFor = (file: string): string => file.replace(/\.mp4$/i, '.recording.mp4')
export const proxyPathFor = (file: string): string => file.replace(/\.mp4$/i, '.proxy.mp4')
/** A recording that was paused and resumed is captured in pieces: .recording.mp4, .recording2.mp4, … */
export const segmentPathFor = (file: string, n: number): string => (n <= 1 ? tempPathFor(file) : file.replace(/\.mp4$/i, `.recording${n}.mp4`))
export const joinListFor = (file: string): string => file.replace(/\.mp4$/i, '.pieces.txt')
/** The face camera recorded with a screen recording: raw (as the browser makes it), the finished copy, and the note about how it lines up. */
export const cameraRawFor = (file: string): string => file.replace(/\.mp4$/i, '.camera.webm')
export const cameraFileFor = (file: string): string => file.replace(/\.mp4$/i, '.camera.mp4')
/** For every picture of the camera, where the person is in it (made for another background; see cutout.ts). Not a .mp4: those are recordings. */
export const cameraMaskFor = (file: string): string => file.replace(/\.mp4$/i, '.camera.person.mkv')
/** The ones of 1.1.272 to 1.1.282, which cut off hands and were late: they are made again, and these go. */
export const formerMaskFor = (file: string): string => file.replace(/\.mp4$/i, '.camera.mask.mkv')
export const cameraInfoFor = (file: string): string => file.replace(/\.mp4$/i, '.camera.json')
/** When the camera and the screen began, written down as soon as that is known: with it the two can still be put together after the computer went off. */
export const cameraStartFor = (file: string): string => file.replace(/\.mp4$/i, '.camera.start.json')
/** Present when the finished recording was seen to play: what is left of its pieces is no longer needed for anything. */
const finishedFor = (file: string): string => file.replace(/\.mp4$/i, '.finished')
/** Where the person clicked while it was recorded. */
export const clicksFileFor = (file: string): string => file.replace(/\.mp4$/i, '.clicks.json')
/** Which shortcuts were pressed while it was recorded. */
export const keysFileFor = (file: string): string => file.replace(/\.mp4$/i, '.keys.json')
/** Pictures and other files that belong to one recording's edit (freeze-frame pictures, copies of files added to it). */
export const mediaDirFor = (file: string): string => file.replace(/\.mp4$/i, '.media')
/** The edit itself (every cut, comment, sound and effect), saved as the person works so it can be opened again. */
export const projectFileFor = (file: string): string => file.replace(/\.mp4$/i, '.project.json')
/** Present when the recording is kept as a project to reopen later (it is then no longer "waiting for review"). */
export const keptFileFor = (file: string): string => file.replace(/\.mp4$/i, '.kept.json')
export const thumbFileFor = (file: string): string => file.replace(/\.mp4$/i, '.thumb.jpg')
/** The computer sound / microphone of a recording taken out as files of their own, for the editor. */
export const trackFileFor = (file: string, kind: 'pc' | 'mic'): string => file.replace(/\.mp4$/i, `.${kind}.m4a`)

/** An interrupted recording while it is being put back together; it gets its real name only when it is complete. */
const joiningFor = (file: string): string => file.replace(/\.mp4$/i, '.joining.mp4')

const isRecording = (name: string): boolean => /\.mp4$/i.test(name) && !/\.(recording\d*|proxy|camera|joining|unfinished)\.mp4$/i.test(name)

/** Resolves a basename to a file inside the pending folder, refusing anything else. */
export function resolvePending(name: string): string | null {
  if (!name || name !== basename(name)) return null
  const p = join(pendingDir(), name)
  return existsSync(p) ? p : null
}

/** What is remembered about a recording that was kept as a project. */
export interface KeptInfo {
  /** The name the person gave the video. */
  name: string
  savedAt: number
  /** Length of the edited video, seconds. */
  duration: number
  /** The videos that were saved from it. */
  outputs: string[]
}

export const isKept = (file: string): boolean => existsSync(keptFileFor(file))

/** (When it can't be read any more the project is still a project: it goes by the name of its file then.) */
export function readKept(file: string): KeptInfo {
  let j: Partial<KeptInfo> = {}
  try {
    j = (JSON.parse(readFileSync(keptFileFor(file), 'utf8')) as Partial<KeptInfo> | null) ?? {}
  } catch {
    // what is known about the file itself has to do
  }
  return {
    name: typeof j.name === 'string' && j.name ? j.name : basename(file).replace(/\.mp4$/i, ''),
    savedAt: typeof j.savedAt === 'number' ? j.savedAt : changedAt(file),
    duration: typeof j.duration === 'number' ? j.duration : 0,
    outputs: Array.isArray(j.outputs) ? j.outputs.filter((x): x is string => typeof x === 'string') : []
  }
}

/** (A file can be gone between being listed and being looked at.) */
function changedAt(file: string): number {
  try {
    return statSync(file).mtimeMs
  } catch {
    return 0
  }
}

export function writeKept(file: string, info: KeptInfo): void {
  writeSafely(keptFileFor(file), JSON.stringify(info))
}

/** Recordings waiting for review (the ones kept as projects are listed by `listKept`). */
export function listPending(): string[] {
  const dir = pendingDir()
  return readdirSync(dir)
    .filter(isRecording)
    .map((n) => join(dir, n))
    .filter((f) => !isKept(f))
    .sort((a, b) => changedAt(b) - changedAt(a))
}

/** Recordings kept as projects, the most recently saved first. */
export function listKept(): string[] {
  const dir = pendingDir()
  return readdirSync(dir)
    .filter(isRecording)
    .map((n) => join(dir, n))
    .filter(isKept)
    .sort((a, b) => readKept(b).savedAt - readKept(a).savedAt)
}

/** Everything a project takes up on disk: its recording, camera, sound files, pictures and added files. */
export function projectSize(file: string): number {
  const sum = (p: string): number => {
    try {
      const st = statSync(p)
      return st.isDirectory() ? readdirSync(p).reduce((n, f) => n + sum(join(p, f)), 0) : st.size
    } catch {
      return 0
    }
  }
  return [file, cameraFileFor(file), cameraMaskFor(file), trackFileFor(file, 'pc'), trackFileFor(file, 'mic'), projectFileFor(file), mediaDirFor(file), ...segmentsOf(file)].reduce((n, f) => n + sum(f), 0)
}

const BUSY = new Set(['EBUSY', 'EPERM', 'EACCES'])

/** The same as `removePending`, for when somebody asked for it: while a file is still in use the app goes on, and tries again a little later. */
export async function removeWhenFree(file: string, tries = 40): Promise<void> {
  for (let n = 1; ; n++) {
    try {
      return removePending(file, 1)
    } catch (err) {
      if (n >= tries || !BUSY.has((err as NodeJS.ErrnoException).code ?? '')) throw err
      await new Promise((r) => setTimeout(r, 250))
    }
  }
}

export function removePending(file: string, tries?: number): void {
  const halves = [proxyPathFor(file), trackFileFor(file, 'pc'), trackFileFor(file, 'mic')].map(unfinishedFor)
  for (const p of [file, proxyPathFor(file), ...halves, joinListFor(file), cameraRawFor(file), cameraFileFor(file), cameraMaskFor(file), `${cameraMaskFor(file)}.part`, formerMaskFor(file), `${formerMaskFor(file)}.part`, cameraInfoFor(file), cameraStartFor(file), clicksFileFor(file), keysFileFor(file), trackFileFor(file, 'pc'), trackFileFor(file, 'mic'), projectFileFor(file), keptFileFor(file), thumbFileFor(file), ...segmentsOf(file), finishedFor(file)]) {
    retryBusy(() => rmSync(p, { force: true }), tries)
  }
  retryBusy(() => rmSync(mediaDirFor(file), { recursive: true, force: true }), tries)
}

const DAMAGED = '.damaged'

/**
 * A recording (or a piece of one) that doesn't play is moved out of the way, never deleted: only the person deletes recordings.
 * An empty file holds nothing, so that does go.
 */
export function setAside(files: string[]): void {
  for (const p of files) {
    if (!existsSync(p)) continue
    if (statSync(p).size < 1024) rmSync(p, { force: true })
    else {
      let to = p + DAMAGED
      for (let n = 2; existsSync(to); n++) to = `${p}.${n}${DAMAGED}`
      moveFile(p, to)
    }
  }
}

/** What was set aside of a recording. */
export function damagedOf(file: string): string[] {
  const stem = basename(file).replace(/\.mp4$/i, '')
  return readdirSync(dirname(file)).filter((n) => n.startsWith(`${stem}.`) && n.endsWith(DAMAGED)).map((n) => join(dirname(file), n))
}

/** Every piece of a recording that is still around, in order. */
export function segmentsOf(file: string): string[] {
  const dir = dirname(file)
  const stem = basename(file).replace(/\.mp4$/i, '')
  const found: { n: number; path: string }[] = []
  for (const name of existsSync(dir) ? readdirSync(dir) : []) {
    const m = /^(.*)\.recording(\d*)\.mp4$/i.exec(name)
    if (m && m[1] === stem) found.push({ n: m[2] ? Number(m[2]) : 1, path: join(dir, name) })
  }
  return found.sort((a, b) => a.n - b.n).map((f) => f.path)
}

/**
 * The finished recording plays, so its pieces can go. First that is written down: if the computer goes off half way, or one of them is still held by a virus scanner,
 * what is left of them would look like a recording that has to be put together again, and that (with a part missing) would take the place of the complete one.
 */
export function dropPieces(file: string): void {
  try {
    writeSafely(finishedFor(file), '')
  } catch {
    // (no room for it: then it is seen from how long they are, see below)
  }
  const left = [...segmentsOf(file), joinListFor(file)].filter((p) => !gone(p))
  if (!left.length) gone(finishedFor(file))
}

/** Turns recordings interrupted by a crash or power cut back into normal MP4s (every piece of a paused one is joined). `length`: of a video that plays, or 0. */
export async function recoverInterrupted(
  remux: (input: string, output: string) => Promise<boolean>,
  joinPieces: (inputs: string[], output: string) => Promise<boolean>,
  length: (file: string) => Promise<number>
): Promise<void> {
  const dir = pendingDir()
  const stems = new Set<string>()
  for (const name of readdirSync(dir)) {
    const m = /^(.*)\.(?:recording\d*\.mp4|finished)$/i.exec(name)
    if (m) stems.add(m[1])
  }
  const recover = async (stem: string): Promise<void> => {
    const final = join(dir, `${stem}.mp4`)
    const there = existsSync(final) ? await length(final) : 0
    if (existsSync(finishedFor(final))) {
      if (there > 0) return dropPieces(final)
      gone(finishedFor(final))
    }
    const pieces = segmentsOf(final).filter((p) => statSync(p).size > 0)
    const part = joiningFor(final)
    let done = false
    let whole = false
    // (Pieces go only once the finished file is known to play. So if there are both, the app was closed while it was writing that file,
    // which may be half a file: it is made again.)
    if (pieces.length) {
      whole = pieces.length > 1 ? await joinPieces(pieces, part) : await remux(pieces[0], part)
      const made = whole || (pieces.length > 1 && !there && (await remux(pieces[0], part)))
      // (the app can be closed at any moment: half a file must never pass for the recording)
      if (made && existsSync(part)) {
        // What is there already plays, and there is more of it than in what is left of the pieces: that one is the recording.
        if (there > 0 && there > (await length(part)) + 1) {
          setAside(pieces)
          whole = true
        } else {
          retryBusy(() => rmSync(final, { force: true }))
          renameSync(part, final)
        }
        done = true
      }
    }
    for (const p of [part, joinListFor(part)]) gone(p)
    // Keep the pieces while there is nothing to show for them; and those that are not in the finished file are set aside.
    if (done && !whole) setAside(pieces.slice(1))
    if (done || !pieces.length) dropPieces(final)
  }
  for (const stem of stems) {
    try {
      await recover(stem)
    } catch {
      // a file that is still in use: everything is still there, so it is tried again at the next start
    }
  }
}

/** Recordings of which the camera was never put together with the screen, because the app was closed or the computer went off. (Asked before a new one can be started.) */
export const cameraLeft = (): string[] => {
  const dir = pendingDir()
  return readdirSync(dir).filter((n) => /\.camera\.webm$/i.test(n)).map((n) => join(dir, n.replace(/\.camera\.webm$/i, '.mp4')))
}

/** Was a recording cut off, so that it has to be put together again? */
export const cutOff = (): boolean => readdirSync(pendingDir()).some((n) => /\.recording\d*\.mp4$/i.test(n)) || cameraLeft().some((f) => existsSync(f))

export function moveFile(src: string, dest: string): void {
  try {
    retryBusy(() => renameSync(src, dest), 6, 200)
  } catch {
    // Different drive (or still in use): copy then delete.
    copyFileSync(src, dest)
    retryBusy(() => rmSync(src, { force: true }))
  }
}

export { retryBusy } from './files.ts'
export { sanitizeFileName, uniquePath } from './filenames.ts'
