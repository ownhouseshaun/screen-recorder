// For the names check only: makes the helper slow with its first answer (3 s), the way it can be the first time on a slow computer.
const fs = require('node:fs')
const f = 'native/win/SnapHelper.cs'
const s = fs.readFileSync(f, 'utf8')
const at = 'System.Drawing.Point p = System.Windows.Forms.Cursor.Position;'
if (!s.includes(at)) throw new Error('the first question is not there')
fs.writeFileSync(f, s.replace(at, `Thread.Sleep(3000); ${at}`))
