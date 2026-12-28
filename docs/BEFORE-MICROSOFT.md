# Before the app goes to Microsoft

What the owner asked for, and what was found on the way. The steps themselves are in [store/README.md](../store/README.md).

- [x] A guide for the people who use it, in the app (approved and live since 1.1.259).
- [x] The Store text and pictures (`store/listing.md`, `store/images`), with the notice that Ask AI is generative AI.
- [x] The privacy policy is complete (camera, speech model, updates). It can be pasted in Partner Center: no public page is needed.
- [x] The list of programs by others, and FFmpeg's licence, come with the app: in the guide, under "Privacy and licences".
- [x] Nothing under the GPL is part of the app itself any more (the npm package `ffmpeg-static` was); FFmpeg is a program of its own next to it.
- [x] The Store version installed and used on Windows (17 Store checks, and 352 of the ordinary ones inside the package), and Microsoft's own test: PASS. Its one remark ("Blocked executables", optional) is about Windows 10 S and names only the app's own files.
- [ ] The business: registered (South Africa: BizPortal), an e-mail address with its own domain, then the company account at Microsoft.
- [ ] An address for help, for reports about Ask AI (`src/shared/support.ts`).
- [ ] Decisions of the owner: account, name, how people pay, AI without an account of their own.
- [ ] The downloads and the code are public: the steps are in [GOING-PRIVATE.md](GOING-PRIVATE.md). (The licence is "all rights reserved" since 28 December 2026.)
- [ ] "Get a link" needs the two registrations (`docs/SHARING-SETUP.md`). Not needed for the Store: without them it isn't offered.
- [x] The big review of December 2026 (live since 1.1.272): a new Electron (45), nothing asked of the internet that isn't in the privacy text (`test/e2e/security.cjs`, the lane "safe"), a recording that
  survives a locked screen, a lost microphone and a full disk (lane "gone"), folders with any signs in their name (lanes "odd"), and one recording of 40 minutes (`[windows] [soak]`).
- [ ] FFmpeg: 6.0 of 2023. Files from elsewhere are only taken in when they are of an everyday kind (`src/main/parse.ts`), but a newer one is wanted. It is what records, so it gets a
  round of its own on Windows.
- [x] The camera's background: blurred, or a picture instead (live since 1.1.272; still to be seen with a real webcam). Worked out on the person's own computer with a small network (`src/renderer/cutout`,
  `src/main/cutout.ts`, `src/main/compose.ts`); tested from choosing it to the finished video by `test/e2e/background.cjs` (lane "background"). When it can't be made nothing is saved:
  the room is never shown instead.
