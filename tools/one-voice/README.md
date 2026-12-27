# The networks that keep one voice

`resources/voices.bin` holds two small networks. The first (109,000 numbers) says whose voice is heard, as 256 numbers that are alike for the same person. The
second (382,000 numbers) is told whose voice to keep, and says for every hundredth of a second whether that person speaks and how much of every tone is theirs.
`src/shared/sounds/voices.ts` runs them, `keep.ts` decides what stays.

How they were made (all of it free to use, also in a product that is sold; see `THIRD_PARTY_NOTICES.md`):

1. `collect.py`: a little of every reader of LibriSpeech (up to 54 seconds each); and 25 people of the AMI meetings and DisfluencySpeech (`make_data_meetings.py`): 1,237 people.
2. `make_data.py`: every voice as it is heard near a microphone in some room, and as a TV or somebody further away (more echo, fewer low and high tones).
3. `teach.py`: whose voice each stretch is, according to the voice encoder of Resemblyzer (GE2E, Apache-2.0); `train_who.py`: the first network learns to say the same with an
   eighth of the numbers, with others and noise behind the voice. Of 40 people it never heard it mixes up fewer than its teacher (9.3 % against 11.1 % wrong for
   1.6 seconds of speech in a room, where half of the mistakes are each way).
4. `train_keep.py`: the second network hears somebody with a TV, music, a fan, hum, typing or other people behind them, is told whose voice it is, and learns what is theirs.
5. How much every clue counts (what is heard at the moment, how alike the voice is over a good second, how loud it is) was weighed on 43 recordings of people it never
   heard, with a TV that talks nearly all the time. On 14 new mixes the TV alone became 20 dB softer on average, the voice itself 0.4 to 1.5 dB. What it can't do: when a
   loud TV talks at the very same moment as the person, some of what they say then is lost: 1 to 5 % on average, and up to a fifth when the reader of an audiobook puts on another
   voice or the TV is as loud as they are. (Afterwards one setting was changed because of those 14, so they are no longer quite new.)
6. `export.py` writes both down. `blend.wat` is the source of the 460 bytes that work the networks out quickly (`src/shared/sounds/blend.ts`).

The scripts are the ones that were used, with paths as arguments; they need Python with NumPy and PyTorch, and about three hours on four processor cores.
No recording of the owner is part of the training or of this folder.
