import { app, shell } from 'electron'
import { realPlace } from './store-place.ts'

const outside = (file: string): string =>
  (process as NodeJS.Process & { windowsStore?: boolean }).windowsStore && process.env.LOCALAPPDATA ? realPlace(file, process.execPath, app.getPath('appData'), process.env.LOCALAPPDATA) : file

/** Opens a file or a folder with the program that is meant for it. */
export const openPath = (file: string): Promise<string> => shell.openPath(outside(file))
/** Shows a file in its folder. */
export const showInFolder = (file: string): void => shell.showItemInFolder(outside(file))
