# Remove background noise

Asked for by the owner on 26 December: "give the user the option to remove the background noise WITHOUT affecting their recording" (a TV was on behind a voice).
Approved after listening to a before-and-after of the owner's own recording.

- **One switch** at the top of the Audio tool, and in the settings of a piece or sound. Off to begin with. With it on: how much (normal, strong), whether a TV or
  people further away go too, and "Hear it without" to compare while it plays.
- **The recording never changes.** A cleaned copy of its sound is written next to it (FLAC) and played, and used for the saved video, instead. Off: the original again.
- **Only one voice is left** (since 27 December; `src/main/clean-sound.ts`, all on this computer). The owner could still hear the TV: for some seconds it had been
  as loud as their voice, and the first way went by loudness. Now a small network knows a voice by its sound. The app finds the person who speaks the most (where loud
  counts for more), a second network says what of every tone is theirs, and the rest is turned down: closed where they don't speak, softly under the voice, and
  never so far that the voice itself loses more than 1 dB (`src/shared/sounds/keep.ts`; how the networks were made: `tools/one-voice`).
- **When everybody is to stay** (a conversation, or the switch is off) it works as before: FFmpeg's noise remover (RNNoise) for steady noise, and the sound is closed
  between the words.
- **With the computer's sound and the microphone recorded apart, only the microphone is cleaned.**
- **Somebody else who is about as loud and talks a lot** (more than a quarter of the time, less than 9 dB softer) can be the other half of a conversation: then nobody is
  taken out unasked, and it says so. Words of the transcript stay unless it is clearly somebody else who says them. It says how much was taken out, and which switch
  brings it back.
- **Videos cleaned with the first version** are cleaned again by themselves when they are opened.

Measured: the owner's recording: TV alone 47.7 → 14.2 dB, the voice 63.7 → 63.4 dB. Eight recordings with exactly known words (clean, TV, fan, typing; one person each): 1 of 2,257
words closed off. Fifteen people of very different loudness one after the other: the softest are taken for a TV (that is what the message and the switch are for).
- **What keeping one voice can't do** (measured on 57 recordings with a TV that talks nearly all the time): where a loud TV talks at the very same moment as the person,
  something of it can still be heard under the voice, and now and then a word of theirs gets softer or is lost. "Hear it without" and the switch bring everything back.
- **The transcript goes with the sound** (28 December). The owner's test had a line in the transcript that the TV had said, although the TV had been taken out of the
  sound. Now words that can't be heard any more (12 dB softer or more in the cleaned copy) are out of the list, the captions and the files as well; they are kept, marked,
  and come back when the noise removal is switched off. It is the same whichever comes first, the cleaning or the transcript.
