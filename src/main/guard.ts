import { url as debugger_ } from 'node:inspector'
import { app, session } from 'electron'

/** All that the app's own pages need. Whatever else a page could ask for (where the person is, USB devices, notifications…) is refused. */
const NEEDED = new Set(['media', 'display-capture', 'fullscreen', 'clipboard-sanitized-write'])

/**
 * The windows show the app's own pages and nothing else: they never go to another page, open no other window, and get no more rights than they need. Nothing in the
 * app tries to; this is there in case something from outside (a file, a name, an answer of the AI) ever finds a way to try.
 */
export function guardWindows(): void {
  app.on('web-contents-created', (_e, page) => {
    page.setWindowOpenHandler(() => ({ action: 'deny' }))
    page.on('will-attach-webview', (e) => e.preventDefault())
    page.on('will-navigate', (e) => {
      const same = (a: string, b: string): boolean => a.split(/[?#]/)[0] === b.split(/[?#]/)[0]
      if (!same(e.url, page.getURL())) e.preventDefault()
    })
  })
}

/**
 * The browser part of the app can be told to let a debugger in from outside (--remote-debugging-port). Any program on the computer could start Screen Snap that way, and
 * then see what is on its pages and press its buttons: record the screen, for one. In what people install that is not listened to. (Only when Node's own debugger is
 * open: that one is locked in the program itself, see scripts/after-pack.cjs, so then it is a test.) To be called before the app is ready.
 */
export function noDebugger(): void {
  if (!app.isPackaged || debugger_()) return
  for (const s of ['remote-debugging-port', 'remote-debugging-pipe', 'remote-debugging-address', 'remote-debugging-targets']) app.commandLine.removeSwitch(s)
}

/** Before the first window is made. */
export function guardSession(): void {
  const s = session.defaultSession
  // The spelling checker would fetch its word list from Google. The app asks the internet for nothing that the person doesn't know of.
  // (Switching it off isn't enough: it fetches the list all the same. It has to have no language to check; and the last line is for if that ever changes.)
  s.setSpellCheckerLanguages([])
  s.setSpellCheckerEnabled(false)
  s.setSpellCheckerDictionaryDownloadURL('file:///')
  s.setPermissionRequestHandler((_page, what, answer) => answer(NEEDED.has(what)))
  s.setPermissionCheckHandler((_page, what) => NEEDED.has(what))
}
