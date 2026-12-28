export interface Progress {
  frame: number
  totalSize: number
  outTimeUs: number
  dropFrames: number
  speed: number | null
  ended: boolean
}

/** Accumulates `-progress pipe:1` key=value output and emits one Progress per block. */
export class ProgressParser {
  private buffer = ''
  private fields: Record<string, string> = {}

  push(chunk: string): Progress[] {
    this.buffer += chunk
    const lines = this.buffer.split(/\r?\n/)
    this.buffer = lines.pop() ?? ''
    const out: Progress[] = []
    for (const line of lines) {
      const eq = line.indexOf('=')
      if (eq < 0) continue
      const key = line.slice(0, eq).trim()
      const value = line.slice(eq + 1).trim()
      this.fields[key] = value
      if (key === 'progress') {
        out.push(toProgress(this.fields))
        this.fields = {}
      }
    }
    return out
  }
}

export interface MediaInfo {
  width: number
  height: number
  fps: number
  duration: number
  yuv444: boolean
  hasAudio: boolean
}

/** Reads the stream summary FFmpeg prints for `ffmpeg -i file`. */
/**
 * Did FFmpeg really look at the file and say what it is? It didn't when it was stopped, was too slow, or could not get at the file: that
 * says nothing about the recording, and must never be taken for "this recording is broken".
 */
export const lookedAt = (stderr: string): boolean => /at least one output file must be specified|moov atom not found|invalid data found/i.test(stderr)

const KINDS = ['mov', 'matroska', 'avi', 'asf', 'mpeg', 'mpegts', 'mpegvideo', 'mp3', 'wav', 'w64', 'aac', 'ogg', 'flac', 'gif', 'apng', 'image2', 'png_pipe', 'jpeg_pipe', 'webp_pipe', 'bmp_pipe']
/** What FFmpeg calls the ways of writing down pictures, sound and subtitles that are in everyday use (and a few it reads under another name). */
const CODECS = new Set([
  'h264', 'hevc', 'av1', 'vp8', 'vp9', 'mpeg4', 'mpeg1video', 'mpeg2video', 'h263', 'msmpeg4v2', 'msmpeg4v3', 'wmv1', 'wmv2', 'wmv3', 'vc1', 'mjpeg', 'prores', 'dnxhd', 'rawvideo', 'png', 'gif', 'apng', 'webp', 'bmp',
  'aac', 'mp3', 'mp2', 'opus', 'vorbis', 'flac', 'alac', 'ac3', 'eac3', 'wmav1', 'wmav2', 'wmapro', 'amr_nb', 'amr_wb', 'adpcm_ms', 'adpcm_ima_wav', 'adpcm_ima_qt',
  ...['s16le', 's16be', 's24le', 's24be', 's32le', 's32be', 'f32le', 'f32be', 'f64le', 's8', 'u8', 'alaw', 'mulaw'].map((k) => `pcm_${k}`),
  'subrip', 'ass', 'mov_text', 'webvtt', 'text'
])
const READERS = [...CODECS, 'mp3float', 'mp2float', 'libdav1d', 'libaom-av1', 'libvpx', 'libvpx-vp9', 'libopus', 'libvorbis', 'amrnb', 'amrwb', 'mpegvideo', 'msmpeg4']

/**
 * Before the `-i` of a file from elsewhere. FFmpeg reads hundreds of kinds of files, most of which nobody has ever heard of, and mistakes in how it reads those are found
 * all the time. A file that somebody made to misuse one is not even looked into.
 */
export const FROM_ELSEWHERE = ['-format_whitelist', KINDS.join(','), '-codec_whitelist', READERS.join(',')]

/**
 * Is it really a video, a sound or a picture, of a kind that is in everyday use? A list of other files can call itself "video.mp4" too: FFmpeg would then open those,
 * and what is in them would get into the video without the person knowing.
 */
export function isMediaFile(stderr: string): boolean {
  const kind = /^Input #0, ([^ ]+), from /m.exec(stderr)?.[1].split(',')[0] ?? ''
  const inside = [...stderr.matchAll(/^ *Stream #0:\d+[^:\n]*: (?:Video|Audio|Subtitle): (\w+)/gm)].map((m) => m[1])
  return KINDS.includes(kind) && inside.every((c) => CODECS.has(c))
}

export function parseMediaInfo(stderr: string): MediaInfo | null {
  const video = stderr.split(/\r?\n/).find((l) => /Stream #.*: Video:/.test(l))
  if (!video) return null
  const size = /\b(\d{2,5})x(\d{2,5})\b/.exec(video.slice(video.indexOf('Video:')))
  if (!size) return null
  const d = /Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/.exec(stderr)
  // ("fps" is the average. A recording in which some pictures were left out is still one of 60 a second: that is what "tbr" says)
  const average = /([\d.]+) fps/.exec(video)
  const grid = /([\d.]+) tbr/.exec(video)
  const fps = grid && average && Number(grid[1]) > Number(average[1]) && Number(grid[1]) <= 60.5 ? grid : average
  return {
    width: Number(size[1]),
    height: Number(size[2]),
    fps: fps ? Math.round(Number(fps[1])) : 30,
    duration: d ? Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]) : 0,
    yuv444: /yuv444p/.test(video),
    hasAudio: /Stream #.*: Audio:/.test(stderr)
  }
}

function num(v: string | undefined): number {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

function toProgress(f: Record<string, string>): Progress {
  const speed = f.speed && f.speed !== 'N/A' ? parseFloat(f.speed) : NaN
  return {
    frame: num(f.frame),
    totalSize: num(f.total_size),
    outTimeUs: num(f.out_time_us ?? f.out_time_ms),
    dropFrames: num(f.drop_frames),
    speed: Number.isFinite(speed) ? speed : null,
    ended: f.progress === 'end'
  }
}

export function parseRange(header: string | null, size: number): { start: number; end: number } | null {
  const m = header && /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!m || (!m[1] && !m[2])) return null
  let start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]))
  let end = m[1] && m[2] ? Number(m[2]) : size - 1
  end = Math.min(end, size - 1)
  start = Math.min(start, end)
  return { start, end }
}

/** Maps "Capture screen N" → avfoundation device index from `ffmpeg -f avfoundation -list_devices true -i ""`. */
export function parseAvfoundationScreens(stderr: string): Map<number, number> {
  const screens = new Map<number, number>()
  for (const m of stderr.matchAll(/\[(\d+)\] Capture screen (\d+)/g)) screens.set(Number(m[2]), Number(m[1]))
  return screens
}
