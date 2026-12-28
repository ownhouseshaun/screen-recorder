'use strict'
// The program that finds the person in front of a camera (tools/person, with Robust Video Matting). Like FFmpeg it isn't part of the app: it is fetched after "npm install", and
// put next to the app when that is packaged (extraResources in electron-builder.yml). `require('./person.cjs')` gives where it is.
const { spawnSync } = require('node:child_process')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const zlib = require('node:zlib')

const PAGE = 'https://github.com/ownhouseshaun/screen-recorder/releases/download/person-1/'
/** Always the very same files (built by .github/workflows/person-build.yml). There is none for a Mac yet: there the app doesn't offer another background. */
const BUILDS = {
  'win32-x64': '1d2bf254bbdbd96478b5e270fae90488854cb62aeb9c9ac835ca4306c6f8cce7',
  'linux-x64': 'f6e6c2211b2cd63f2bd0fb808d02c87a1095a2b2099a5c751ae5943d45cff906'
}

const FOLDER = path.join(__dirname, '..', 'vendor', 'person')
const FILE = path.join(FOLDER, process.platform === 'win32' ? 'person.exe' : 'person')

/** The files in a zip. */
function* inZip(zip) {
  let end = zip.length - 22
  while (end >= 0 && zip.readUInt32LE(end) !== 0x06054b50) end--
  if (end < 0) throw new Error('that is not a zip')
  for (let n = zip.readUInt16LE(end + 10), at = zip.readUInt32LE(end + 16); n > 0; n--) {
    const [how, packed, name, extra, note, from] = [zip.readUInt16LE(at + 10), zip.readUInt32LE(at + 20), zip.readUInt16LE(at + 28), zip.readUInt16LE(at + 30), zip.readUInt16LE(at + 32), zip.readUInt32LE(at + 42)]
    const start = from + 30 + zip.readUInt16LE(from + 26) + zip.readUInt16LE(from + 28)
    const data = zip.subarray(start, start + packed)
    yield [zip.toString('utf8', at + 46, at + 46 + name), how === 0 ? data : zlib.inflateRawSync(data)]
    at += 46 + name + extra + note
  }
}

function fetchIt() {
  const kind = `${process.platform}-${process.env.npm_config_arch || process.arch}`
  const sha256 = BUILDS[kind]
  if (!sha256) {
    // (one for another computer must not come along)
    fs.rmSync(FOLDER, { recursive: true, force: true })
    fs.mkdirSync(FOLDER, { recursive: true })
    return console.log(`There is no person finder for ${kind}.`)
  }
  const stamp = path.join(FOLDER, '.which')
  if (fs.existsSync(FILE) && fs.existsSync(stamp) && fs.readFileSync(stamp, 'utf8') === sha256) return
  fs.rmSync(FOLDER, { recursive: true, force: true })
  fs.mkdirSync(FOLDER, { recursive: true })
  const got = path.join(FOLDER, 'download')
  const url = `${PAGE}person-${kind}.zip`
  const r = spawnSync('curl', ['-fsSL', '--retry', '6', '--retry-all-errors', '--connect-timeout', '20', '-o', got, url], { stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true })
  if (r.status !== 0) throw new Error(`The person finder could not be downloaded from ${url}`)
  const zip = fs.readFileSync(got)
  if (crypto.createHash('sha256').update(zip).digest('hex') !== sha256) throw new Error(`What came from ${url} is not what was tested.`)
  for (const [name, data] of inZip(zip)) {
    if (!/^[\w.-]+$/.test(name)) throw new Error(`An odd name in the zip: ${name}`)
    fs.writeFileSync(path.join(FOLDER, name), data, { mode: 0o755 })
  }
  fs.rmSync(got)
  fs.writeFileSync(stamp, sha256)
  console.log(`The person finder for ${kind}`)
}

if (require.main === module) fetchIt()
module.exports = FILE
