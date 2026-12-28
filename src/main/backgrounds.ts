import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, type IpcMain } from 'electron'
import { OWN_PICTURE } from '../shared/cutout.ts'
import type { OwnPicture } from '../shared/api.ts'

/** The person's own pictures for behind the camera. More than this many aren't kept: the oldest makes room. */
const MOST = 8
const BIGGEST = 6_000_000
const dir = (): string => {
  const d = join(app.getPath('userData'), 'backgrounds')
  mkdirSync(d, { recursive: true })
  return d
}
const files = (): string[] => readdirSync(dir()).filter((f) => OWN_PICTURE.test(f)).sort((a, b) => statSync(join(dir(), b)).mtimeMs - statSync(join(dir(), a)).mtimeMs)
const shown = (id: string, path: string): OwnPicture => ({ id, url: `data:image/jpeg;base64,${readFileSync(path).toString('base64')}` })

/** Where a picture of their own is: kept with a project (`beside`), or in the list. Null when it is gone. */
export function ownPicturePath(id: string, beside?: string): string | null {
  if (!OWN_PICTURE.test(id)) return null
  return [beside && join(beside, id), join(dir(), id)].find((p) => p && existsSync(p)) || null
}

/** A project keeps the picture it uses, so that it still has it when it was taken off the list. */
export function keepPictureWith(id: string, beside: string): void {
  const from = ownPicturePath(id)
  if (!from || existsSync(join(beside, id))) return
  mkdirSync(beside, { recursive: true })
  copyFileSync(from, join(beside, id))
}

export function registerBackgrounds(ipc: IpcMain, projectFolder: (page: Electron.WebContents) => string | null): void {
  ipc.handle('backgrounds:list', (e, also: unknown): OwnPicture[] => {
    const list = files().map((f) => shown(f, join(dir(), f)))
    const beside = typeof also === 'string' && !list.some((p) => p.id === also) ? ownPicturePath(also, projectFolder(e.sender) ?? undefined) : null
    return beside ? [shown(also as string, beside), ...list] : list
  })
  ipc.handle('backgrounds:add', (_e, jpeg: unknown): string | null => {
    // (the page has made a JPEG of it, no bigger than a screen; whatever else comes in isn't one)
    if (!(jpeg instanceof Uint8Array) || jpeg.length < 100 || jpeg.length > BIGGEST || jpeg[0] !== 0xff || jpeg[1] !== 0xd8) return null
    const id = `own-${createHash('sha256').update(jpeg).digest('hex').slice(0, 16)}.jpg`
    writeFileSync(join(dir(), id), jpeg)
    for (const f of files().slice(MOST)) rmSync(join(dir(), f), { force: true })
    return id
  })
  ipc.handle('backgrounds:remove', (_e, id: unknown) => {
    if (typeof id === 'string' && OWN_PICTURE.test(id)) rmSync(join(dir(), id), { force: true })
  })
}
