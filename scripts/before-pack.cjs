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

// The installer copies the new version in one go, the program itself before the files it needs. Someone who clicks the shortcut in that second
// would start a program that is not whole ("Error"). During an update (see native/win/SnapHelper.cs) the program is therefore put in last,
// under another name until everything else is there; until then the shortcut opens the helper's stand-in.
const COPY = '    CopyFiles /SILENT "$PLUGINSDIR\\7z-out\\*" $OUTDIR\n'
const DONE = '  DoneExtract7za:\n'
const LAST = `!macro programLater
  Push $R2
  ReadEnvStr $R2 "SCREEN_SNAP_UPDATING"
  \${if} $R2 == "1"
  \${andIf} \${FileExists} "$PLUGINSDIR\\7z-out\\\${APP_EXECUTABLE_FILENAME}"
    Rename "$PLUGINSDIR\\7z-out\\\${APP_EXECUTABLE_FILENAME}" "$PLUGINSDIR\\7z-out\\program.new"
  \${endIf}
  Pop $R2
  ClearErrors
!macroend

!macro programLast
  Push $R2
  \${if} \${FileExists} "$OUTDIR\\program.new"
    StrCpy $R2 0
    \${do}
      ClearErrors
      Delete "$OUTDIR\\\${APP_EXECUTABLE_FILENAME}"
      Rename "$OUTDIR\\program.new" "$OUTDIR\\\${APP_EXECUTABLE_FILENAME}"
      \${ifNot} \${Errors}
        \${exitDo}
      \${endIf}
      Sleep 50
      IntOp $R2 $R2 + 1
    \${loopUntil} $R2 > 200
  \${endIf}
  Pop $R2
!macroend

`

/** The installer script that puts the program in last. Throws when it is not the script we know. */
function programLast(script) {
  if (script.startsWith(LAST)) return script
  const s = script.replace(/\r\n/g, '\n')
  if (s.split(COPY).length !== 2 || s.split(DONE).length !== 2) throw new Error('The installer script of electron-builder has changed: look at scripts/before-pack.cjs')
  return LAST + s.replace(COPY, () => `    !insertmacro programLater\n${COPY}`).replace(DONE, () => `${DONE}    !insertmacro programLast\n`)
}

function patch(name, change) {
  const file = path.join(path.dirname(require.resolve('app-builder-lib/package.json')), 'templates', 'nsis', name)
  const was = fs.readFileSync(file, 'utf8')
  const now = change(was)
  if (now !== was) fs.writeFileSync(file, now)
}

module.exports = async (context) => {
  if (context?.electronPlatformName === 'win32') require('./build-helper.cjs')()
  patch('multiUser.nsh', withoutFaultyLookup)
  patch(path.join('include', 'extractAppPackage.nsh'), programLast)
}
module.exports.withoutFaultyLookup = withoutFaultyLookup
module.exports.programLast = programLast
