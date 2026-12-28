import { existsSync } from 'node:fs'
import { win32 } from 'node:path'

/**
 * Windows keeps what a Store app writes under AppData in a folder of its own, and shows it to the app as if it were in the usual place. The Explorer doesn't see it
 * there: it has to be given the real one. `exe`: …\WindowsApps\<name>_<version>_<processor>__<publisher>\app\Screen Snap.exe
 */
export function realPlace(file: string, exe: string, roaming: string, local: string, exists: (p: string) => boolean = existsSync): string {
  const m = /\\WindowsApps\\([^\\_]+)_[^\\]*__([^\\]+)\\/i.exec(exe)
  const inside = win32.relative(roaming, file)
  if (!m || !inside || inside.startsWith('..') || win32.isAbsolute(inside)) return file
  const real = win32.join(local, 'Packages', `${m[1]}_${m[2]}`, 'LocalCache', 'Roaming', inside)
  return exists(real) ? real : file
}
