import assert from 'node:assert/strict'
import { test } from 'node:test'
import { realPlace } from '../src/main/store-place.ts'

const EXE = 'C:\\Program Files\\WindowsApps\\Maker.ScreenSnap_1.9.0.0_x64__d12pxywqvrrh6\\app\\Screen Snap.exe'
const [ROAMING, LOCAL] = ['C:\\Users\\me\\AppData\\Roaming', 'C:\\Users\\me\\AppData\\Local']
const REAL = `${LOCAL}\\Packages\\Maker.ScreenSnap_d12pxywqvrrh6\\LocalCache\\Roaming\\Screen Snap\\logs`

test('the Explorer is given the place where Windows really keeps the files of the Store version', () => {
  assert.equal(realPlace(`${ROAMING}\\Screen Snap\\logs`, EXE, ROAMING, LOCAL, (p) => p === REAL), REAL)
})

test('everything else stays as it is', () => {
  const yes = () => true
  assert.equal(realPlace('C:\\Users\\me\\Videos\\Screen Snap\\a.mp4', EXE, ROAMING, LOCAL, yes), 'C:\\Users\\me\\Videos\\Screen Snap\\a.mp4')
  assert.equal(realPlace(`${ROAMING}\\Screen Snap\\logs`, 'C:\\Users\\me\\AppData\\Local\\Programs\\Screen Snap\\Screen Snap.exe', ROAMING, LOCAL, yes), `${ROAMING}\\Screen Snap\\logs`)
  assert.equal(realPlace(`${ROAMING}\\Screen Snap\\logs`, EXE, ROAMING, LOCAL, () => false), `${ROAMING}\\Screen Snap\\logs`)
  assert.equal(realPlace('D:\\x.mp4', EXE, ROAMING, LOCAL, yes), 'D:\\x.mp4')
})
