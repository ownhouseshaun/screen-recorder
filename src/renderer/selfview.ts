import { BackgroundChoice } from './cutout/choice.ts'
import { LiveCutout } from './cutout/live.ts'

// A small mirror of the camera that only the person sees while recording (the window is kept out of the recording).
const device = new URLSearchParams(location.search).get('device') ?? 'default'
void navigator.mediaDevices
  .getUserMedia({ video: { deviceId: device && device !== 'default' ? { exact: device } : undefined, width: { ideal: 640 }, height: { ideal: 360 } }, audio: false })
  .then(async (stream) => {
    const v = document.getElementById('v') as HTMLVideoElement
    v.srcObject = stream
    void v.play().catch(() => undefined)
    // with the background they chose; the recording comes first, so on a small computer this rests half of the time (and the program that finds them always lets a recording go first)
    const { cameraBackground, offerBackground } = await window.api.getSettings()
    if (!offerBackground || cameraBackground.kind === 'none') return
    const url = await new BackgroundChoice(window.api, () => undefined, { none: '' }).set(cameraBackground)
    const cutout = new LiveCutout(window.api, v, { mirror: true, rest: navigator.hardwareConcurrency >= 8 ? 0.2 : 1, careful: true })
    v.after(cutout.canvas)
    cutout.set(cameraBackground, url)
  })
  .catch(() => undefined)
