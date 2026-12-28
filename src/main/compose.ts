import { sigmaOf, SMALL, type CameraBackground } from '../shared/cutout.ts'

/**
 * The person in front of the chosen background. It is counted the same way as in the live picture (renderer/cutout/paint.ts): the background is blurred without the
 * person in it, or their colours would run out into it.
 */
export function composeArgs(o: { camera: string; mask: string; look: CameraBackground; picture: string | null; width: number; height: number; fps: number; duration: number; out: string }): string[] {
  const { width: W, height: H } = o
  const small = `scale=${SMALL.w}:${SMALL.h}:flags=area`
  const picture = o.look.kind === 'picture' && o.picture
  const person = `[1:v]format=gray${picture ? '' : ',split=2[m1][m2]'}${picture ? '[m1]' : ''}`
  const behind = picture
    ? `[2:v]scale=${W}:${H}:force_original_aspect_ratio=increase:flags=bicubic,crop=${W}:${H},setsar=1,format=gbrp[back]`
    : [
        `[c1]${small},format=gbrp16le[s]`,
        // (in this order: FFmpeg counts wrongly when it is done with the grey picture)
        `[m2]${small},format=gbrp16le,lutrgb=${['r', 'g', 'b'].map((c) => `${c}='maxval*pow(1-val/maxval,2)'`).join(':')},split=2[w1][w2]`,
        `[s][w1]premultiply[sp]`,
        `[sp]gblur=sigma=${(sigmaOf(o.look.amount) * SMALL.w).toFixed(3)}:steps=2[sb]`,
        `[w2]gblur=sigma=${(sigmaOf(o.look.amount) * SMALL.w).toFixed(3)}:steps=2[wb]`,
        `[sb][wb]unpremultiply,scale=${W}:${H}:flags=bicubic,setsar=1,format=gbrp[back]`
      ].join(';')
  const graph = [
    picture ? '[0:v]null[c2]' : '[0:v]split=2[c1][c2]', person, behind,
    '[c2]setsar=1,format=gbrp[cam]', `[m1]scale=${W}:${H}:flags=bicubic,setsar=1,format=gbrp[mask]`,
    '[back][cam][mask]maskedmerge,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p[v]'
  ].join(';')
  return [
    '-hide_banner', '-loglevel', 'error', '-nostats', '-y', '-i', o.camera, '-i', o.mask,
    ...(picture ? ['-loop', '1', '-framerate', String(o.fps), '-t', (o.duration + 1).toFixed(3), '-i', picture] : []),
    '-filter_complex', graph, '-map', '[v]', '-map', '0:a?', '-c:a', 'copy', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '14',
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-t', o.duration.toFixed(3), '-movflags', '+faststart', '-progress', 'pipe:1', o.out
  ]
}
