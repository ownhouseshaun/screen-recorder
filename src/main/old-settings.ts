/** Settings written by an earlier version, before the defaults fill in what it didn't know: a choice made then still holds. */
export function carryOver(saved: Record<string, unknown>): Record<string, unknown> {
  const s = { ...saved }
  // Earlier versions used micDevice: null to mean "no microphone".
  if (s.micEnabled === undefined && 'micDevice' in s) {
    s.micEnabled = s.micDevice !== null
    s.micDevice = s.micDevice ?? 'default'
  }
  // Who had switched off every use of the clicks before there were guides doesn't want them noticed.
  if (s.clickNames === undefined && s.autoZoom === false && s.clickRings === false) s.clickNames = false
  return s
}
