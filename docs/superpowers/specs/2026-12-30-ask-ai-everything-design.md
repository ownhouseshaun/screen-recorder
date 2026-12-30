# Ask AI does everything a person can do by hand

**Asked for on 30 December 2026.** "This feature is supposed to do ANYTHING the user can manually do, just by asking the AI to do it", and with OpenAI "it can even create images and add them into
the video". Until now it knew 16 kinds of steps for a video, and the guide showed one of them.

## What stays the same

- The AI edits nothing itself. It answers with a plan, every step is checked against a list, the person ticks and applies, one Undo takes it all back.
- Off until it is switched on, with an account of the person's own. Nothing is sent before Ask is pressed.
- Saving, sharing, choosing files from the computer and deleting recordings stay the person's own clicks.

## What is new

**Names.** The description that is sent gives everything on the timeline a short name (`P1` a piece, `S1` a sound, `M1` something on the picture, `F1` a file that was added, `T1` a row), so the AI can say
what it means. The names are only good for that one question (`src/shared/ai-names.ts`).

**Steps** (`src/shared/ai-more.ts`), carried out by the functions the editor's own buttons use:

| Kind | Steps |
| --- | --- |
| Adding | `picture` (a new one is made), `add` (a file that is there, or one the person picks), `music`, `title` anywhere, `comment` in every style |
| Changing what is there | `change`, `remove`, `move`, `copy` |
| Time | `freeze`, `speed` for a part or a piece, `fade`, `cut_words`, `trim` |
| Sound | `volume` (also for a while), `noise`, `source`, `separate`, `row` (mute, hide) |
| Picture | `background`, `crop`, `look` for one piece, `camera` (place, size, shape, hidden for a while), `rings`, `auto_zoom`, `shortcuts` |
| Words | `captions` with a style, `fix_words` |
| Afterwards | `open`: the upright version or the written guide |

**Times.** Every time in a plan is a time in the video as it was when the question was asked. Steps that make the video longer or shorter are carried out one after another, and a clock
(`Clock`) says where a moment of the old video is now. So their order doesn't matter.

**Things that take a moment** (a still for a freeze, taking the noise out) are prepared when Apply is pressed; the step itself is then one change, and one Undo.

**Transcript.** A step that needs the words offers "Make the transcript now". When it is there, the same question is asked again.

## New pictures

- Only OpenAI, OpenRouter, or a service of one's own that has `images/generations`. Anthropic's AI makes no pictures: whoever uses it can save a key for one of the others as well, and that one makes the pictures.
- A picture costs money, so none is made by itself: the step has a button "Make the picture", which says who charges for it. Then it is shown in the plan, with "Make another one". Only a picture that was
  made can be ticked and applied.
- It is kept with the recording like any picture that was added, and is a normal piece afterwards.
- Sent: the description of the picture, nothing else. Not the video, and no picture of it.
- Which model: the newest fast one of OpenAI's that the account has (`gpt-image-…-flare`), unless another name is typed in Settings.
- In a screenshot it can be put on the picture as well.

## Not possible, and said so

New music or a new voice (no service of the four is asked for that), changing what is written inside the recording, a new recording.
