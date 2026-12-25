import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { test } from 'node:test'

const require = createRequire(import.meta.url)
const { withoutFaultyLookup, programLast, standInStays } = require('../scripts/before-pack.cjs') as Record<'withoutFaultyLookup' | 'programLast' | 'standInStays', (s: string) => string>

test('the Windows installer script no longer reads past the end of a folder name, and still installs in the same place', () => {
  const script = readFileSync(join(dirname(require.resolve('app-builder-lib/package.json')), 'templates', 'nsis', 'multiUser.nsh'), 'utf8')
  const fixed = withoutFaultyLookup(script)
  assert.ok(!fixed.includes('SHGetKnownFolderPath') && !fixed.includes('System::Store'))
  assert.match(fixed, /StrCpy \$0 "\$LocalAppData\\Programs"\r?\n\s*StrCpy \$INSTDIR "\$0\\\$\{APP_FILENAME\}"/)
  assert.equal(withoutFaultyLookup(fixed), fixed)
  assert.throws(() => withoutFaultyLookup('something else'))
})

test('during an update the program itself is put in last', () => {
  const file = join(dirname(require.resolve('app-builder-lib/package.json')), 'templates', 'nsis', 'include', 'extractAppPackage.nsh')
  const now = programLast(readFileSync(file, 'utf8'))
  assert.equal(programLast(now), now) // doing it again changes nothing
  const at = (s: string): number => now.lastIndexOf(s)
  assert.ok(at('!insertmacro programLater') < at('CopyFiles /SILENT') && at('CopyFiles /SILENT') < at('!insertmacro programLast'))
  assert.throws(() => programLast('something else'), /has changed/)
})

test('during an update the uninstaller of the old version leaves the stand-in where it is, and only then', () => {
  const file = join(dirname(require.resolve('app-builder-lib/package.json')), 'templates', 'nsis', 'uninstaller.nsh')
  const was = readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
  const now = standInStays(was)
  assert.equal(standInStays(now), now)
  const skip = now.indexOf('"$R0\\$R2" == "\\${APP_EXECUTABLE_FILENAME}"')
  assert.ok(skip > now.indexOf('Function un.atomicRMDir') && skip < now.indexOf('Rename "$INSTDIR$R0\\$R2"'))
  assert.match(now, /ReadEnvStr \$R0 "SCREEN_SNAP_HELD"\n\s*\$\{if\} \$R0 != "1"\n\s*\$\{orIfNot\} \$\{isUpdated\}\n\s*RMDir \/r \$INSTDIR\n\s*\$\{endIf\}/)
  assert.equal(now.match(/RMDir \/r \$INSTDIR/g)?.length, 1)
  assert.throws(() => standInStays('something else'), /has changed/)
})
