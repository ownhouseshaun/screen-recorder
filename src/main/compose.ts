import { sigmaOf, SMALL, type CameraBackground } from '../shared/cutout.ts'

/**
 * The person in front of the chosen background. It is counted the same way as in the live picture (renderer/cutout/paint.ts): the background is blurred without the
 * person in it, or their colours would run out into it.
 */
export function composeArgs(o: { camera: string; mask: string; look: CameraBackground; picture: string | null; width: number; height: number; fps: number; duration: number; out: string }): string[] {
  const { width: W, height: H } = o
  const small = `scale=${SMALL.w}:${SMALL.h}:flags=area`
  const picture = o.look.kind === 'picture' && o.picture
  // The first mask belongs to the first picture, and so on. The files say so only roughly (a mask's time is in whole thousandths of a second), and two that differ by a
  // hair count as two moments: the person would run behind their own voice. So both are given their times here, by number.
  const time = `settb=AVTB,setpts=N/(${o.fps}*TB)`
  // everything is mixed in the way the camera is stored: that is the same sum as in red, green and blue, without counting every picture there and back
  const stored = 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,setsar=1'
  const behind = picture
    // (made to measure once, and used for every picture)
    ? [`[2:v]scale=${W}:${H}:force_original_aspect_ratio=increase:flags=bicubic,crop=${W}:${H},${stored},loop=loop=-1:size=1:start=0,${time}[back]`]
    : [
        `[c1]${small},format=gbrp12le[s]`,
        // (in this order: FFmpeg counts wrongly when it is done with the grey picture)
        `[m2]${small},format=gbrp12le,lutrgb=${['r', 'g', 'b'].map((c) => `${c}='maxval*pow(1-val/maxval,2)'`).join(':')},split=2[w1][w2]`,
        // (times and divided by the weight. There are filters called premultiply and unpremultiply for that, but in FFmpeg 9 those quietly do nothing without real transparency.
        // And 12 bits: with 16 the sums run over in the light parts.)
        `[s][w1]blend=all_mode=multiply[sp]`,
        `[sp]gblur=sigma=${(sigmaOf(o.look.amount) * SMALL.w).toFixed(3)}:steps=2[sb]`,
        `[w2]gblur=sigma=${(sigmaOf(o.look.amount) * SMALL.w).toFixed(3)}:steps=2[wb]`,
        `[sb][wb]blend=all_mode=divide,format=gbrp12le,scale=${W}:${H}:flags=bicubic:out_color_matrix=bt709:out_range=tv,format=yuv420p,setsar=1[back]`
      ]
  const graph = [
    `[0:v]${time}${picture ? '[c2]' : ',split=2[c1][c2]'}`,
    `[1:v]${time},format=gray,split=${picture ? '3[ml][mu][mv]' : '4[ml][mu][mv][m2]'}`,
    ...behind,
    `[c2]${stored}[cam]`,
    // the mask three times: for the light, and half as big for each of the two colours
    `[ml]scale=${W}:${H}:flags=bicubic,setsar=1[l]`,
    ...['u', 'v'].map((c) => `[m${c}]scale=${W / 2}:${H / 2}:flags=bicubic,setsar=1[${c}]`),
    '[l][u][v]mergeplanes=0x001020:yuv420p,setsar=1[mask]',
    '[back][cam][mask]maskedmerge,format=yuv420p[v]'
  ].join(';')
  return [
    '-hide_banner', '-loglevel', 'error', '-nostats', '-y', '-i', o.camera, '-i', o.mask, ...(picture ? ['-i', picture] : []),
    '-filter_complex', graph, '-map', '[v]', '-map', '0:a?', '-c:a', 'copy', '-r', String(o.fps), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '14',
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-t', o.duration.toFixed(3), '-movflags', '+faststart', '-progress', 'pipe:1', o.out
  ]
}
