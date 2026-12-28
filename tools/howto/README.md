# The pictures of "How to use Screen Snap"

Every picture in the guide is made by the app itself: a lane starts Screen Snap with an example video, does the tasks for real, and takes a picture before each step
together with the place to click. Make them again when the app looks different.

```bash
npx electron-vite build
```

```bash
for l in speech edit clicks noise panel shot camera; do E2E_WHISPER=<whisper-cli> E2E_MODEL=<ggml-small-q5_1.bin> tools/howto/run.sh <folder> $l; done
```

```bash
node tools/howto/build.cjs <folder>
```

One lane takes about a minute and needs Linux with Xvfb. `run.sh <folder> edit cut,trim` makes only those tasks. The words are in `src/shared/howto.ts`; `npm test`
holds them against the app and against the pictures, and `E2E_ONLY=howto` does every task by hand.

What is in the pictures is made up: the house, the notes, the face. The voice is `test/fixtures/ums.flac`, the television `test/fixtures/jfk.wav` (see
`THIRD_PARTY_NOTICES.md`).
