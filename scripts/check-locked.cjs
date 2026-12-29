'use strict'
// Is what goes to people locked (scripts/after-pack.cjs)? Before the tests open that lock in their own copy.   node scripts/check-locked.cjs <Screen Snap.exe>
const run = async () => {
  const { getCurrentFuseWire, FuseV1Options, FuseState } = await import('@electron/fuses')
  const now = await getCurrentFuseWire(process.argv[2])
  const open = ['RunAsNode', 'EnableNodeOptionsEnvironmentVariable', 'EnableNodeCliInspectArguments'].filter((k) => now[FuseV1Options[k]] !== FuseState.DISABLE)
  console.log(open.length ? `NOT LOCKED: ${open.join(', ')}` : 'locked')
  process.exit(open.length ? 1 : 0)
}
run().catch((e) => { console.error(e); process.exit(1) })
