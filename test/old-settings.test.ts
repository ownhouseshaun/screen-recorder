import { test } from 'node:test'
import assert from 'node:assert/strict'
import { carryOver } from '../src/main/old-settings.ts'

test('clicks that were switched off before there were guides stay unnoticed; nobody else is affected', () => {
  assert.equal(carryOver({ autoZoom: false, clickRings: false }).clickNames, false)
  for (const s of [{}, { autoZoom: true, clickRings: false }, { autoZoom: false }]) assert.equal('clickNames' in carryOver(s), false)
  // chosen since
  assert.equal(carryOver({ autoZoom: false, clickRings: false, clickNames: true }).clickNames, true)
})

test('"no microphone" of the first versions still means that', () => {
  assert.deepEqual(carryOver({ micDevice: null }), { micDevice: 'default', micEnabled: false })
  assert.deepEqual(carryOver({ micDevice: 'x' }), { micDevice: 'x', micEnabled: true })
  assert.deepEqual(carryOver({ micDevice: 'x', micEnabled: false }), { micDevice: 'x', micEnabled: false })
})
