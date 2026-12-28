# Automatic zoom and click effects

> **Changed on 27 December 2026, asked for by the owner:** the video never zooms in on a click by itself any more ("while a user is recording and then trying to
> maybe navigate their screen this feature would just be doing its own thing"). It zooms in where the person **clicks and then presses Z** straight away. The word
> "click" said out loud was tried first and dropped (accents), and so was a longer shortcut (too much to press).
> - `snap-helper mouse zoom`: for two seconds after a click with the left button the Z key belongs to the helper (RegisterHotKey), so no "z" is typed in the
>   program that is recorded; when any other key goes down first, or the recording is paused, a Z is just a letter. It prints where the click was.
> - `clicks.json` has those places with `zoom: true`; in the project they are `clicks.spots`. The picture is there for the click itself, and stays 2.5 s after the Z.
> - The bar says "Zoom ✓" for a moment. In the editor "Zoom in at every click" does what the app did before, when it is asked for.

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

## Easy to find (28 December)

The owner's zoom was at 0:55, and the timeline showed the first 22 seconds. Now the whole video is in sight when the editor opens (a short one is not blown up; the
slider goes closer as before), and the message says when it zooms in: "at 0:55".
