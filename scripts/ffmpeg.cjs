'use strict'
// FFmpeg, the program that records, edits and saves. It isn't part of the app: it is fetched after "npm install" and put next to the app when that is packaged
// (extraResources in electron-builder.yml). `require('./ffmpeg.cjs')` gives where it is, for the tests and the tools.
//   node scripts/ffmpeg.cjs            for this computer (npm_config_arch=x64 or arm64: for another)
const { spawnSync } = require('node:child_process')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const zlib = require('node:zlib')

const VERSION = '9.0.2'
const PYPI = 'https://files.pythonhosted.org/packages/'
/** Always the very same files: `sha256` is of what is downloaded. The others are ready-made, and come out of the package "imageio-ffmpeg" 0.8.2 (a zip). */
const BUILDS = {
// (built from the source by tools/ffmpeg/build.sh: it says why)
  'win32-x64': { by: 'Screen Snap, from the source', source: 'https://github.com/ownhouseshaun/screen-recorder/releases/tag/ffmpeg-9.0.2-1', url: 'https://github.com/ownhouseshaun/screen-recorder/releases/download/ffmpeg-9.0.2-1/ffmpeg.exe', sha256: 'bad3d9f7713ee4fb00fd5b446f0d038f4b57fd0b50c323824ed82227692d9adf' },
  'linux-x64': { by: 'BtbN (FFmpeg-Builds)', url: `${PYPI}5d/14/3b70aad546d18016d41ab45f41046ea0ab857a9b353fdf12f3f07a7a6f15/imageio_ffmpeg-0.8.2-py3-none-manylinux_2_28_x86_64.whl`, sha256: '4749aa8d7c46c0c194373e97d0dba0b8cee66cd1c4fcea84a91ac37d46f79dc1' },
  'darwin-x64': { by: 'imageio-ffmpeg', url: `${PYPI}9a/ba/3fec33193ac1ac28eb1a096d753955fa1db6cb09affc9eb935f3f6abbb2f/imageio_ffmpeg-0.8.2-py3-none-macosx_10_13_x86_64.whl`, sha256: 'f9cbd6416cf0238f0e94167d91b3326b22d4588eeae1fd788c2e7cac9fc0c7c5' },
  'darwin-arm64': { by: 'imageio-ffmpeg', url: `${PYPI}dc/4d/6dd3d55215c69761ffcdd5042ac761cc8b70f2777f363e0e7850336523d0/imageio_ffmpeg-0.8.2-py3-none-macosx_12_0_arm64.whl`, sha256: '113f7c0b6ea4bbc67005ddb0d8b63ed27a35b01c13c79ea9c459442f627aa4f3' }
}

const FOLDER = path.join(__dirname, '..', 'vendor', 'ffmpeg')
const FILE = path.join(FOLDER, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg')
const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex')

/** The program out of a zip (it is the only big file in there). */
function outOfZip(zip) {
  let end = zip.length - 22
  while (end >= 0 && zip.readUInt32LE(end) !== 0x06054b50) end--
  if (end < 0) throw new Error('that is not a zip')
  for (let n = zip.readUInt16LE(end + 10), at = zip.readUInt32LE(end + 16); n > 0; n--) {
    const [how, packed, size, name, extra, note, from] = [zip.readUInt16LE(at + 10), zip.readUInt32LE(at + 20), zip.readUInt32LE(at + 24), zip.readUInt16LE(at + 28), zip.readUInt16LE(at + 30), zip.readUInt16LE(at + 32), zip.readUInt32LE(at + 42)]
    if (size > 5_000_000) {
      const start = from + 30 + zip.readUInt16LE(from + 26) + zip.readUInt16LE(from + 28)
      const data = zip.subarray(start, start + packed)
      return how === 0 ? data : zlib.inflateRawSync(data)
    }
    at += 46 + name + extra + note
  }
  throw new Error('FFmpeg is not in it')
}

function fetchIt() {
  const kind = `${process.platform}-${process.env.npm_config_arch || process.arch}`
  const build = BUILDS[kind]
  if (!build) return console.log(`There is no FFmpeg for ${kind}.`)
  const stamp = path.join(FOLDER, '.which')
  if (fs.existsSync(FILE) && fs.existsSync(stamp) && fs.readFileSync(stamp, 'utf8') === build.sha256) return
  fs.rmSync(FOLDER, { recursive: true, force: true })
  fs.mkdirSync(FOLDER, { recursive: true })
  const got = path.join(FOLDER, 'download')
  const r = spawnSync('curl', ['-fsSL', '--retry', '6', '--retry-all-errors', '--connect-timeout', '20', '-o', got, build.url], { stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true })
  if (r.status !== 0) throw new Error(`FFmpeg could not be downloaded from ${build.url}`)
  const data = fs.readFileSync(got)
  if (sha256(data) !== build.sha256) throw new Error(`What came from ${build.url} is not the FFmpeg that was tested.`)
  fs.writeFileSync(FILE, data.readUInt32LE(0) === 0x04034b50 ? outOfZip(data) : data, { mode: 0o755 })
  fs.rmSync(got)
  fs.copyFileSync(path.join(__dirname, '..', 'resources', 'licences', 'GPL-3.txt'), path.join(FOLDER, 'LICENSE.txt'))
  fs.writeFileSync(path.join(FOLDER, 'README.txt'), [
    `FFmpeg ${VERSION}, https://ffmpeg.org`, '', 'A program of its own, by the FFmpeg developers. Screen Snap starts it to record, edit and save.',
    'It is under the GNU General Public License, version 3 or later: see LICENSE.txt.', '', `Built by: ${build.by}`, `Source code: ${build.source ?? `https://ffmpeg.org/releases/ffmpeg-${VERSION}.tar.xz`}`, ''
  ].join('\n'))
  fs.writeFileSync(stamp, build.sha256)
  console.log(`FFmpeg ${VERSION} for ${kind}`)
}

if (require.main === module) fetchIt()
module.exports = FILE
