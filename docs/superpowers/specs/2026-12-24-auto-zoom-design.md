# Automatic zoom and click effects

**Why.** A plain screen recording is hard to follow on a phone or in a small player. The video should move in on what the person is doing
without them having to edit anything. Record as normal; the zooms are already on the timeline when the editor opens.

**What the person sees**
- After a recording, zoom pieces sit on the timeline wherever they clicked, and a ring shows at every click.
- A zoom is an ordinary zoom piece: move it, stretch it, change it, delete it, undo it.
- The Zoom tool in the editor: how close, make them again, remove them all, the ring on or off and its colour.
- Settings: "Zoom in where I click" and "Show a ring where I click" (both on). With both off, no clicks are looked at.

**Not in this step.** Following the pointer without clicks, showing pressed keys, macOS. The keyboard is never looked at.

**Approaches looked at**
1. Remember the clicks and make zooms from them (chosen: exact, no AI, works offline).
2. Look for changes in the picture afterwards (guesses wrong; needs decoding the whole video).
3. Ask the AI (needs a paid account; slow).

**How**
- `snap-helper mouse` (Windows): listens to the mouse buttons through Raw Input, which can't slow the mouse down, and prints time and place.
  It ends when the app does. It has no window and no console.
- The recorder works out when each piece's first picture was taken, so a click's clock time becomes a time in the video (also after a pause).
- `<recording>.clicks.json` holds time and place (as fractions of the picture) and goes away with the recording.
- `src/shared/auto-zoom.ts` turns clicks into zooms: clicks close together share one; the next spot is a pan, not out and in again;
  frantic clicking all over gives none.
- The ring belongs to the recording's picture, so it follows cuts, speed, crop and zoom. Same maths in the editor and in the saved video.
- Zooms in the saved video are drawn with sub-pixel steps (the old way shook by about a pixel).
- A recording with zooms or rings on it has to be made anew when saved, at the top quality; without them it is still copied untouched.

If anything about the clicks fails, the recording is made exactly as before, without zooms.
