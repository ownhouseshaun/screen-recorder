import type { RecordingStatus } from '../shared/types.ts'

const api = window.api
const bar = document.getElementById('bar')!
const text = document.getElementById('text')!
const stop = document.getElementById('stop')!
const camDot = document.getElementById('cam')!
const pause = document.getElementById('pause') as HTMLButtonElement
const pauseText = document.getElementById('pause-text')!
const pauseIcon = pause.querySelector('.ico')!
const cancel = document.getElementById('cancel')!

function formatTime(seconds: number): string {
  const s = Math.floor(seconds)
  const pad = (n: number): string => String(n).padStart(2, '0')
  const h = Math.floor(s / 3600)
  return h ? `${h}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}` : `${pad(Math.floor(s / 60))}:${pad(s % 60)}`
}

// For a moment after a click and Z the bar says that it was heard. (The bar itself is never in the video.)
const SAID = 1000
let zooms = 0
let said = 0

// The timer is a promise: from the moment it shows, everything is in the video. So it starts with the first picture, and until then it says
// that it is starting. (It once started counting with the countdown over and nothing recorded yet, and what people did then was missing.)
function render(s: RecordingStatus): void {
  bar.className = `bar ${s.state}`
  const live = s.state === 'recording' || s.state === 'paused'
  if ((s.zooms ?? 0) > zooms) {
    said = Date.now()
    setTimeout(() => void api.getStatus().then(render), SAID + 20)
  }
  zooms = s.zooms ?? 0
  const zoomed = s.state === 'recording' && Date.now() - said < SAID
  stop.hidden = !live
  pause.hidden = !live
  camDot.hidden = !(live && s.camera)
  pause.disabled = Boolean(s.resuming)
  pause.title = s.state === 'paused' ? 'Carry on recording' : 'Pause recording'
  pauseText.textContent = s.state === 'paused' ? 'Resume' : 'Pause'
  pauseIcon.className = `ico ${s.state === 'paused' ? 'play' : 'bars'}`
  cancel.hidden = s.state !== 'countdown' || s.countdown === 0
  text.textContent =
    s.state === 'countdown'
      ? s.countdown === undefined
        ? 'Getting ready…'
        : s.countdown
          ? `Starting in ${s.countdown}…`
          : 'Starting…'
      : s.state === 'recording'
        ? zoomed
          ? 'Zoom ✓'
          : s.soundTrouble
            ? `${formatTime(s.elapsed)} · ${s.soundTrouble}`
            : formatTime(s.elapsed)
        : s.state === 'paused'
          ? s.resuming
            ? s.interrupted
              ? 'Waiting for the screen…'
              : 'Resuming…'
            : `Paused ${formatTime(s.elapsed)}`
        : s.state === 'saving'
          ? s.finishing
            ? `Finishing ${s.finishing}`
            : 'Finishing…'
          : ''
}

stop.addEventListener('click', () => void api.toggleRecording())
pause.addEventListener('click', () => void api.togglePause())
cancel.addEventListener('click', () => void api.toggleRecording())
api.onStatus(render)
void api.getStatus().then(render)
