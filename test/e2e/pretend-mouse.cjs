// Stands in for "snap-helper mouse" on systems without it: prints what is added to a file (SCREEN_SNAP_MOUSE_FILE).
const fs = require('node:fs')
const file = process.env.SCREEN_SNAP_MOUSE_FILE
let done = fs.existsSync(file) ? fs.statSync(file).size : 0
process.stdout.write('ready\n')
process.stdin.resume().on('end', () => process.exit(0)).on('error', () => process.exit(0))
setInterval(() => {
  const all = fs.existsSync(file) ? fs.readFileSync(file) : Buffer.alloc(0)
  if (all.length > done) process.stdout.write(all.subarray(done))
  done = Math.max(done, all.length)
}, 5)
