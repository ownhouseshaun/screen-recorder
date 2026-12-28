import { clipboard, ClipboardItem } from 'electron'

/** Puts a picture (PNG) on the clipboard. False when Windows doesn't let us (another program can have the clipboard open for a moment). */
export async function copyPicture(png: Uint8Array): Promise<boolean> {
  for (let n = 0; n < 5; n++) {
    try {
      await clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(png)], { type: 'image/png' }) })])
      return true
    } catch {
      await new Promise((r) => setTimeout(r, 100))
    }
  }
  return false
}
