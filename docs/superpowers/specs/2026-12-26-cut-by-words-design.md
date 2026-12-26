# Cutting the video by deleting words, and taking out the "ums"

Fourth step of the list the owner agreed to; "lets finish adding the last of the features" on 26 December.

- The Transcript tool shows the words as heard. Mark words with the mouse, press Delete (or the button): that part of the video is gone. Undo brings it back.
  *Fix spelling* is the other way to use the same list: it changes what is written.
- The owner's rule (26 December): when words leave the transcript, either way, a window asks whether they go from the audio too: *Yes*, *Only from the
  transcript*, *Cancel*. The button for all the "ums" doesn't ask. A word that is only written another way isn't asked about.
- **Take out the "ums"**: one button for all of them. The speech engine leaves them out of what it writes unless it is given a hint (measured on 96 real ones:
  1 heard without, 87 with, 3 made up; the other words get slightly better). The hint is English and is only given for English.
  They are shown in the list, but never in captions, subtitles or text files.
- **Shorten long pauses**: one button, for pauses in which nothing is clicked. Works without AI.
- **When** a word is said comes from the engine (a moment inside each word) and the sound itself: the border between two words is the quietest moment
  between them. A cut leaves a natural pause (0.3 s at most).
- Music and other sounds the person added play on through these cuts; what belongs to the picture (its own sound, the camera) is cut with it.
- Captions on the picture are made again after a cut, and keep how they looked.
- Many cuts have to stay light: pieces that go on in the same file are made as one stream (`shared/runs.ts`).
- Transcripts made before this have no word times: the list says to transcribe again.
- Decided here: no struck-through words that can be put back one by one (Undo does it); no guesses at half words and repeated starts.

## Found while listening with the owner's own voice (26 December)

- **Which language.** The engine takes English with an accent for Latin (up to 76 % sure), and then hears no "um" at all, as the hint for them is English. It is
  now asked about the half minute in which most is said, and only believed when it names a language that can be chosen and is at least 65 % sure of it (or the
  computer is set to that language as well); otherwise it is the computer's own language. Measured with three pieces of each of 18 languages: all right, the least
  sure one 69 %. The language is shown next to the number of lines, and can be chosen by hand.
- **Playing in the editor.** The saved video was right, but the editor played up to a tenth of a second (at worst a third) of what was cut out before the next word,
  lost as much of the word before the cut, and after the eighth piece it showed and played nothing any more. Now the next piece runs along unheard for half a second
  and is turned up exactly at the cut (`src/renderer/editor/in-step.ts`). Measured at the loudspeaker: 4 to 10 ms at a cut.

