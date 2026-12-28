import { test } from 'node:test'
import assert from 'node:assert/strict'
import { awayPlacement, barPlacement, BAR_HEIGHT, BAR_WIDTH, overlaps, type PlaceDisplay, onAScreen } from '../src/main/placement.ts'

// A 1920×1080 main screen with a second 2560×1440 screen to its right (taskbar takes 40 px at the bottom).
const main: PlaceDisplay = {
  id: 1,
  bounds: { x: 0, y: 0, width: 1920, height: 1080 },
  workArea: { x: 0, y: 0, width: 1920, height: 1040 }
}
const second: PlaceDisplay = {
  id: 2,
  bounds: { x: 1920, y: 0, width: 2560, height: 1440 },
  workArea: { x: 1920, y: 0, width: 2560, height: 1400 }
}
const both = [main, second]
const barRect = (p: { x: number; y: number }) => ({ x: p.x, y: p.y, width: BAR_WIDTH, height: BAR_HEIGHT })
const inside = (r: { x: number; y: number; width: number; height: number }, d: PlaceDisplay) =>
  r.x >= d.bounds.x && r.y >= d.bounds.y && r.x + r.width <= d.bounds.x + d.bounds.width && r.y + r.height <= d.bounds.y + d.bounds.height

test('whole second screen: the bar is on THAT screen, not the main one', () => {
  const p = barPlacement(second, second.bounds, both)
  assert.equal(p.displayId, 2)
  assert.ok(inside(barRect(p), second), JSON.stringify(p))
  assert.equal(p.x, Math.round(1920 + (2560 - BAR_WIDTH) / 2))
})

test('whole main screen: the bar is on the main screen', () => {
  const p = barPlacement(main, main.bounds, both)
  assert.equal(p.displayId, 1)
  assert.ok(inside(barRect(p), main))
})

test('single screen, whole screen: the bar stays on it', () => {
  const p = barPlacement(main, main.bounds, [main])
  assert.equal(p.displayId, 1)
})

test('region on the second screen: bar stays on that screen and clear of the region', () => {
  const region = { x: 2000, y: 20, width: 2400, height: 600 } // covers the top of the second screen
  const p = barPlacement(second, region, both)
  assert.equal(p.displayId, 2)
  assert.ok(!overlaps(barRect(p), region), `bar ${JSON.stringify(barRect(p))} vs ${JSON.stringify(region)}`)
  assert.ok(inside(barRect(p), second))
})

test('region that nearly fills a screen: the bar still goes on THAT screen (top centre), never the other one', () => {
  const region = { x: 1925, y: 5, width: 2550, height: 1430 }
  const p = barPlacement(second, region, both)
  assert.equal(p.displayId, 2)
  assert.ok(inside(barRect(p), second), JSON.stringify(p))
  assert.equal(p.x, Math.round(1920 + (2560 - BAR_WIDTH) / 2))
})

test('a big region on the second screen while the app is on the main screen: the timer is on the second screen', () => {
  for (const region of [
    { x: 1940, y: 10, width: 2520, height: 1380 },
    { x: 2000, y: 0, width: 2480, height: 1440 },
    { x: 1920, y: 30, width: 2560, height: 1410 }
  ]) {
    const p = barPlacement(second, region, both)
    assert.equal(p.displayId, 2, JSON.stringify(region))
    assert.ok(inside(barRect(p), second))
  }
})

test('fallback if the bar shows up in the capture: other screen, or none when there is only one', () => {
  assert.equal(awayPlacement(second, both)?.displayId, 1)
  assert.equal(awayPlacement(main, [main]), null)
})

test('windows: the helper’s list is read, front-most first, and only the part on the screen counts', async () => {
  const { parseWindows, onDisplay } = await import('../src/main/window-list.ts')
  const list = parseWindows('131234 -8 0 1936 1048 Report – Word\r\n5 10 10 40 20 tiny\r\nnonsense\r\n77 100 200 800 600 Two  words: 1 2 3\r\n')
  assert.deepEqual(list, [{ id: '131234', title: 'Report – Word', rect: { x: -8, y: 0, width: 1936, height: 1048 } }, { id: '77', title: 'Two  words: 1 2 3', rect: { x: 100, y: 200, width: 800, height: 600 } }])
  assert.deepEqual(onDisplay(list[0].rect, { x: 0, y: 0, width: 1920, height: 1080 }), { x: 0, y: 0, width: 1920, height: 1048 })
  assert.equal(onDisplay({ x: 1900, y: 0, width: 800, height: 600 }, { x: 0, y: 0, width: 1920, height: 1080 }), null)
  assert.deepEqual(onDisplay({ x: 1800, y: 100, width: 800, height: 600 }, { x: 1920, y: 0, width: 1280, height: 1024 }), { x: 1920, y: 100, width: 680, height: 600 })
})

test('a bar on a screen that is gone is noticed', () => {
  const one = { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 } }
  const two = { id: 2, bounds: { x: 1920, y: 0, width: 1280, height: 1024 }, workArea: { x: 1920, y: 0, width: 1280, height: 984 } }
  const at = (x: number, y: number) => ({ x, y, width: 340, height: 44 })
  assert.ok(onAScreen(at(790, 12), [one]) && onAScreen(at(2400, 12), [one, two]))
  assert.ok(!onAScreen(at(2400, 12), [one]))
  assert.ok(!onAScreen(at(-330, 12), [one, two]) && !onAScreen(at(500, -40), [one, two]))
  // dragged a little over the edge by the person: that is where they want it
  assert.ok(onAScreen(at(-60, 12), [one]))
})
