// Two things, when the program has been put together: switches off what Electron can do and this app doesn't need, and, on a Mac, signs it.
//
// Ad-hoc signs the macOS app. Apple Silicon refuses to run unsigned code, and without a paid
// Developer ID certificate an ad-hoc signature is what lets users open it via "Open Anyway".
const { execFileSync } = require('node:child_process')
const path = require('node:path')

exports.default = async function afterPack(context) {
  await lock(context)
  // With a real Developer ID certificate, electron-builder signs (and notarises) after this hook.
  if (context.electronPlatformName !== 'darwin' || process.env.CSC_LINK) return
  const app = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`)
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' })
  execFileSync('codesign', ['--verify', '--deep', '--strict', app], { stdio: 'inherit' })
}

/**
 * Electron can also be started as a plain Node program (ELECTRON_RUN_AS_NODE) or be given code to run by a setting of the computer (NODE_OPTIONS). Another program
 * could use that to do things under the name of Screen Snap. The same goes for the debugger (--inspect), with which it could look into the running app; the one of the
 * browser part is closed in src/main/guard.ts. The tests open that lock in their own copy (test/e2e/let-in.cjs). They can't in a Store package, so one for a test is made
 * with the lock open: SNAP_TESTABLE=1. Never for a package that people get.
 */
async function lock(context) {
  const { flipFuses, FuseVersion, FuseV1Options } = await import('@electron/fuses')
  const name = context.packager.appInfo.productFilename
  const file = { darwin: `${name}.app`, win32: `${name}.exe` }[context.electronPlatformName] ?? context.packager.executableName
  await flipFuses(path.join(context.appOutDir, file), {
    version: FuseVersion.V1,
    [FuseV1Options.RunAsNode]: false,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
    [FuseV1Options.EnableNodeCliInspectArguments]: process.env.SNAP_TESTABLE === '1'
  })
  if (process.env.SNAP_TESTABLE === '1') console.log('  • made for a test: the lock for the debugger is open')
}
