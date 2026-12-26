# Remove background noise

Asked for by the owner on 26 December: "give the user the option to remove the background noise WITHOUT affecting their recording" (a TV was on behind a voice).
Approved after listening to a before-and-after of the owner's own recording.

- **One switch** at the top of the Audio tool, and in the settings of a piece or sound. Off to begin with. With it on: how much (normal, strong), whether a TV or
  people further away go too, and "Hear it without" to compare while it plays.
- **The recording never changes.** A cleaned copy of its sound is written next to it (FLAC) and played, and used for the saved video, instead. Off: the original again.
- **Two things together** (`src/main/clean-sound.ts`, all on this computer): between the words the sound is closed, by what the small network hears
  (`src/shared/sounds/voice.ts`); and FFmpeg's noise remover (RNNoise) takes steady noise out from under the voice, only as much as there is noise, and never so much
  that the voice itself loses more than 1 dB.
- **With the computer's sound and the microphone recorded apart, only the microphone is cleaned.**
- **Softer voices** (14 dB and more below the voice) are taken for a TV, unless they do more than half of the talking (then it can be a conversation). Words of the transcript always stay. It says
  how much was taken out, and which switch brings it back.
- **What it can't do:** a TV that talks at the same time as the person stays, softly, under the voice.

Measured: the owner's recording: TV alone 47.7 → 14.2 dB, the voice 63.7 → 63.4 dB. Eight recordings with exactly known words (clean, TV, fan, typing; one person each): 1 of 2,257
words closed off. Fifteen people of very different loudness one after the other: the softest are taken for a TV (that is what the message and the switch are for).
