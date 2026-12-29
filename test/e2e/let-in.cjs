'use strict'
// What people install can't be looked into from outside: not with Node's debugger, nor with the one of the browser part (scripts/after-pack.cjs, src/main/guard.ts).
// The tests have to. So a test opens that lock first, in its own copy on the test computer: one byte in the program, and nothing else about it is changed.
// (Not for a test about updates: Windows' virus scanner holds on for seconds to a program that was changed on the spot, each time it ends, and then the update can't put the
// stand-in in its place in one step. Seen on three computers out of three, nine times in all, and never on three others where it was left alone. Those tests install a twin that
// was made with the lock open: SNAP_TESTABLE=1. See test/e2e/as-people-get-it.cjs for the real one.)
const { existsSync } = require('node:fs')
const path = require('node:path')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** Opens the lock in this program, if it is one of ours and closed. */
async function letIn(exe) {
  // (a Store app can't be changed where it is installed: for the tests it is packaged with the lock open)
  if (!exe || !existsSync(exe) || /[\\/]WindowsApps[\\/]|node_modules/i.test(exe)) return false
  const { flipFuses, getCurrentFuseWire, FuseVersion, FuseV1Options, FuseState } = await import('@electron/fuses')
  for (let n = 1; ; n++) {
    try {
      const now = await getCurrentFuseWire(exe)
      if (now[FuseV1Options.EnableNodeCliInspectArguments] !== FuseState.DISABLE) return false
      await flipFuses(exe, { version: FuseVersion.V1, [FuseV1Options.EnableNodeCliInspectArguments]: true })
      return true
    } catch (e) {
      // (it has just been closed, or a virus scanner looks at it)
      if (n > 60 || !/EBUSY|EPERM|EACCES|ETXTBSY/.test(String(e.code ?? e.message))) throw e
      await sleep(500)
    }
  }
}

/** The same as `electron.launch`, for an installed app too. */
async function launch(electron, options) {
  await letIn(options.executablePath && path.resolve(options.executablePath))
  return electron.launch(options)
}

module.exports = { letIn, launch }
