import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { test } from 'node:test'

const require = createRequire(import.meta.url)
const { withoutFaultyLookup } = require('../scripts/before-pack.cjs') as { withoutFaultyLookup: (s: string) => string }

test('the Windows installer script no longer reads past the end of a folder name, and still installs in the same place', () => {
  const script = readFileSync(join(dirname(require.resolve('app-builder-lib/package.json')), 'templates', 'nsis', 'multiUser.nsh'), 'utf8')
  const fixed = withoutFaultyLookup(script)
  assert.ok(!fixed.includes('SHGetKnownFolderPath') && !fixed.includes('System::Store'))
  assert.match(fixed, /StrCpy \$0 "\$LocalAppData\\Programs"\r?\n\s*StrCpy \$INSTDIR "\$0\\\$\{APP_FILENAME\}"/)
  assert.equal(withoutFaultyLookup(fixed), fixed)
  assert.throws(() => withoutFaultyLookup('something else'))
})
