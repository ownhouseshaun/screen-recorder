# Backgrounds, shortcuts on screen, one window, and a quicker editor

Approved by the owner on 24 December ("Start step 2"): a clean coloured background with rounded corners; shortcuts like Ctrl+C shown in the
video; recording a single window without dragging a box; and the editor opening faster after Stop.

## Background
- `project.backdrop`: two colours (a gradient), how wide, how round, shadow or not. A tool of its own in the editor, "Background".
- It goes round the finished picture (after zoom, comments and camera), so nothing else has to know about it.
- The recording keeps every pixel: the video gets bigger, in the same shape. Only when that would be too big for the usual H.264 encoders (over
  4096 wide) the recording is made smaller instead.
- Saved video: the picture is padded and one drawn picture with a round-cornered hole goes on top. Preview: the same numbers in CSS.
- "Use for new recordings too" remembers it on this computer.

## Shortcuts
- **Off by default.** The helper then also asks Windows for the keyboard, and passes on only key presses with Ctrl, Alt or Win held (not AltGr,
  which types characters) and F1–F24. The filter is in the helper itself: what is typed never leaves it, not even to the app.
- They become ordinary text pieces on the timeline (like captions), so they can be moved, changed and deleted, and saving needs nothing new.
- The app's own shortcuts (start, stop, pause) are left out.

## One window
- A third choice next to "Whole screen" and "Select region". The windows light up under the mouse; a click picks one and brings it to the front.
- What is recorded is that part of the screen, with everything the region recording already does. (Capturing a window's own content gives black
  pictures for browsers and other programs that draw with the graphics card.) So the window has to stay where it is; the app says so.
- Windows only for now, like the clicks.

## Editor after Stop
- The checks on a finished recording start FFmpeg six to eight times, one after the other. Those that don't need each other run together.
  None is left out.
