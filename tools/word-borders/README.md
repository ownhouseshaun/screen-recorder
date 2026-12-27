# The network that hears the speech sounds

`src/shared/sounds/weights.ts` holds a small network (41,400 numbers) that tells which speech sound is heard at every hundredth of a second. The app lays the words
of a transcript over those sounds (`lay.ts`, with the pronunciations of `resources/words-en.gz`), which gives the exact beginning and end of every word; and it uses
the network to tell when somebody speaks, for taking the background noise out.

How it was made (all of it free to use, also in a product that is sold; see `THIRD_PARTY_NOTICES.md`):

1. Speech with its text: 288 minutes of the AMI meeting corpus (many "um"s, many accents), 125 minutes of LibriSpeech ("other" sets), 22 minutes of
   DisfluencySpeech; 91 speakers (`collect.py`).
2. The Montreal Forced Aligner (`english_us_arpa`) says where every sound is.
3. `make_data.py` makes three harder versions of everything: other rooms and microphones, fans, hiss, hum, typing, and other people talking softly in the background
   (which the network learns to leave out); `label.py` adds the sounds; `train.py` teaches the network in about 22 minutes on four processor cores; `export.py`
   writes it down for the app.

How exact it is (26 December 2026; speech it never heard: 15 readers of FLEURS and the owner's own voice, and DisfluencySpeech sentences it was not taught; clean and
with a fan, hiss, typing and talking in the background; 2,563 cuts of one to three words and 202 "um"s). A neighbouring word is clipped by more than 0.07 s in 2.2 % of
the cuts of words (12.9 % before, by the engine's own moments) and in 5.0 % of the "um"s (35.1 % before).

## The network that hears the "ums"

`src/shared/sounds/um-weights.ts` holds a second one (76,000 numbers) of which only one thing is asked: is this an "um"? It learned from everything above and from
the "ums" of 184 people of the AMI meetings (`ums/collect.py`: up to 30 sentences of each with one in them; `ums/label.mts` lays the known words over what the first
network hears; `ums/make_data.py` and `ums/make_data_everybody.py` make the harder versions, `ums/train.py` and `ums/export.py` do the rest, about 32 minutes of
training). Six people were kept out of it, to judge it by.

No recording of the owner is part of the training or of this folder.
