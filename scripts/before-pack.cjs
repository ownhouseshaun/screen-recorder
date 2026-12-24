'use strict'
// Runs before every packaging: builds the Windows helper, and repairs the installer toolkit.
// electron-builder 25's Windows installer can crash (0xC0000005) in its first second on a computer that never had the app: it asks Windows
// for the "user programs" folder and then reads thousands of characters past the end of the short answer. It never used that answer (the
// line before already chose the same folder), so the lookup is taken out. Later versions of electron-builder rewrote it; once this app uses
// one of those (26.14 or newer), this file can go.
const fs = require('node:fs')
const path = require('node:path')

const FAULTY = /      System::Store S\r?\n[^\n]*\r?\n      System::Call 'SHELL32::SHGetKnownFolderPath\([^\n]*\r?\n      \$\{If\} \$1 == 0\r?\n        System::Call '\*\$2\(&w\$\{NSIS_MAX_STRLEN\} \.s\)'\r?\n        StrCpy \$0 \$1\r?\n        System::Call 'OLE32::CoTaskMemFree\(p r2\)'\r?\n      \$\{endif\}\r?\n      System::Store L\r?\n/

/** The installer script without the faulty lookup. Throws when it is not the script we know, so a new version can't slip through unseen. */
function withoutFaultyLookup(script) {
  if (FAULTY.test(script)) return script.replace(FAULTY, '')
  if (/&w\$\{NSIS_MAX_STRLEN\} \.s/.test(script) || !script.includes('StrCpy $0 "$LocalAppData\\Programs"')) throw new Error('The installer script of electron-builder has changed: look at scripts/before-pack.cjs')
  return script
}

module.exports = async (context) => {
  if (context?.electronPlatformName === 'win32') require('./build-helper.cjs')()
  const file = path.join(path.dirname(require.resolve('app-builder-lib/package.json')), 'templates', 'nsis', 'multiUser.nsh')
  const was = fs.readFileSync(file, 'utf8')
  const now = withoutFaultyLookup(was)
  if (now !== was) fs.writeFileSync(file, now)
}
module.exports.withoutFaultyLookup = withoutFaultyLookup
