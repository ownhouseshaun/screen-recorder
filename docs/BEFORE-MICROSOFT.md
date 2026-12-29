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
- [x] FFmpeg 9.0.2 instead of 6.0 (live since 1.1.282; not tried with a real graphics card before that). For Windows it is built from its source (`tools/ffmpeg/build.sh`), because the ready-made ones need the
  newest graphics drivers, and whoever has an older one would record with the processor. It can't use the internet. `test/ffmpeg.test.ts` holds every setting for a graphics card against it.
- [x] The bar with Stop is there during every recording, whatever happens to it (`test/e2e/bar.cjs`, lane "bar"), and other programs can record the app's own windows (live since 1.1.282).
- [ ] For the Mac version: its ready-made FFmpeg 9 lacks `libdav1d` (AV1 videos), so `test/ffmpeg.test.ts` stops the Mac build; and there is no person finder for it yet.
- [x] A better cut-out for the camera's background: hands, fast movement, a grainy webcam, a dark room. With Robust Video Matting, in a program of its own (`tools/person`, `src/main/person.ts`;
  GPL 3, so its source has to stay public, like FFmpeg's). Live since 1.1.287; still to be seen with the owner's own webcam. There is none for a Mac yet: there the choice says so.
- [x] The camera's background: blurred, or a picture instead (live since 1.1.272; still to be seen with a real webcam). Worked out on the person's own computer (`src/renderer/cutout`,
  `src/main/cutout.ts`, `src/main/compose.ts`); tested from choosing it to the finished video by `test/e2e/background.cjs` (lane "background"). When it can't be made nothing is saved:
  the room is never shown instead.
