# How to use Screen Snap: the guide in the app

Approved by the owner on 2026-12-28 from a clickable preview of two pages.

**Why.** People who buy the app must be able to use every feature without asking. The owner did not want pages of text: it has to be visual and interactive.

**What people see.** A "? How to" button in the start window and in the editor opens one window: a list of pages on the left, the page on the right.

- Every task ("lesson") is a row of real pictures of the app. **Watch how it's done**: a mouse moves, clicks, drags and presses keys by itself; pause, again, jump to a step. **Try it yourself**: the person does the same in the picture; a wrong click shows the right place; nothing can break. One short line per step.
- **Show me in the app** opens the real window at the real button, with a red frame round it.
- **Hear the difference** on the pages about "ums" and noise: before and after, switching while it plays.
- Search, "What do you want to do?" on the first page, all shortcuts, and "Something isn't working".
- The guide never opens by itself, sends nothing, and works without the internet.

**Approaches looked at.** Videos (big, blurry when zoomed in, out of date with every change, nothing to click); pages of text with pictures (turned down by the owner); pictures with a mouse drawn over them (chosen: small, sharp, clickable, and made again by a script when the app changes).

**How.** `src/shared/howto.ts` has the words; `tools/howto` starts the app, does every task for real and takes a picture before each step together with the place to click (`src/shared/howto-pictures.ts`, `src/renderer/howto/`); `src/renderer/howto*.ts` plays them. Tests hold the names of buttons against the app, and every step against its picture.

**Not in it.** Changes to how the app works; other languages; a PDF (can be made from the same words later).
