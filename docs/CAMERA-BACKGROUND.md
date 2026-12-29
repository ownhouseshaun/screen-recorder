# Another background behind the camera

**Not offered for now** (`OFFERED` in `src/shared/cutout.ts`, since 29 December 2026). On an ordinary laptop (Intel Iris Xe, no other graphics card) the editor showed 2 to 4 pictures a second with it instead of about 20,
and with a hand held up beside the body the hand was sometimes gone. What was made with it goes on working: a recording or project that has another background keeps it.

`offerBackground: true` in `settings.json` turns it on for one computer; that is what `test/e2e/background.cjs` does.

## What was found out

Tried on a real webcam picture of the owner (private, not kept here), with a patterned curtain behind:

- **Robust Video Matting** (what is in the app now, GPL 3): keeps fast hands better than anything else that was tried, loses sharp ones beside the body now and then, and leaves a pattern in the
  room visible around moving fingers. Its own cleaned-up colours (`fgr`) don't help enough.
- **BiRefNet lite** (MIT): the best outlines of what is sharp, loses hands that move fast, and takes half a second or more for a picture.
- **Background Matting V2** (MIT, `onnx-community/BackgroundMattingV2-hd`): gets the picture and the empty room. With a room put together from the recording itself (the middle one of what was seen at each
  point where nobody was, in the light of the picture at hand) hands, arms and shoulders were whole in every sharp picture. Fast waving still leaves wisps. The part that decides (up to `pha_sm` and
  `fgr_sm`) takes 42 ms for 480 x 272 on four processors.

## What it needs before it comes back

1. The empty room remembered, and Background Matting V2 with it, for the finished video. Then live too.
2. The graphics chip (DirectML), with a check on every computer that it gives the same answer as the processor, and is faster.
3. The editor works it out once and then plays that: `Painter` in `src/renderer/cutout/paint.ts` can show a video with the picture above and the outline below it (`stacked`).
4. The lesson "Hide the room behind you" and its pictures (in the history: commit `c37a3a1`), and the two lines in `store/listing.md`.
5. Smooth and clean on the owner's own videos, shown to them first.
