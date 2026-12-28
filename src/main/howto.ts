import { BrowserWindow, ipcMain, screen } from 'electron'
import { pageOf, type Keys, type ShowMe } from '../shared/howto.ts'

interface Deps {
  preload: string
  icon: string
  load: (win: BrowserWindow, page: string) => void
  /** The shortcuts as they are set, as people read them. */
  keys: () => Keys
  /** Points something out in the app; false when that part of it isn't open. */
  show: (to: ShowMe) => boolean
}

/** "How to use Screen Snap": one window, however often it is asked for. */
export class HowTo {
  private win: BrowserWindow | null = null
  private page = 'start'
  private readonly deps: Deps

  constructor(deps: Deps) {
    this.deps = deps
  }

  register(): void {
    const own = (id: number): boolean => this.win?.webContents.id === id
    ipcMain.handle('howto:open', (_e, page: unknown) => this.open(pageOf(page).id))
    ipcMain.handle('howto:load', (e) => (own(e.sender.id) ? { page: this.page, keys: this.deps.keys() } : null))
    ipcMain.handle('howto:show', (e, page: unknown, part: unknown) => {
      // (only what stands in the guide itself can be asked for)
      const to = own(e.sender.id) ? pageOf(page).parts[Number(part)]?.show : undefined
      return to ? this.deps.show(to) : false
    })
  }

  open(page = 'start'): void {
    this.page = page
    if (this.win) {
      if (this.win.isMinimized()) this.win.restore()
      this.win.show()
      this.win.focus()
      this.win.webContents.send('howto:page', page)
      return
    }
    const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workAreaSize
    const win = (this.win = new BrowserWindow({
      width: Math.min(1120, area.width - 24),
      height: Math.min(780, area.height - 24),
      minWidth: Math.min(760, area.width - 24),
      minHeight: Math.min(480, area.height - 24),
      show: false,
      title: 'How to use Screen Snap',
      backgroundColor: '#101216',
      autoHideMenuBar: true,
      icon: this.deps.icon,
      webPreferences: { preload: this.deps.preload }
    }))
    // (like the rest of the app it is not in a recording)
    win.setContentProtection(true)
    win.once('ready-to-show', () => !win.isDestroyed() && win.show())
    win.on('closed', () => (this.win = null))
    this.deps.load(win, 'howto.html')
  }

  close(): void {
    this.win?.close()
  }
}
