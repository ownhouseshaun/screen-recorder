# Before the app goes to Microsoft

What the owner asked for, and what was found on the way. The steps themselves are in [store/README.md](../store/README.md).

- [x] A guide for the people who use it, in the app (approved and live since 1.1.259).
- [x] The Store text and pictures (`store/listing.md`, `store/images`), with the notice that Ask AI is generative AI.
- [x] The privacy policy is complete (camera, speech model, updates). It can be pasted in Partner Center: no public page is needed.
- [x] The list of programs by others, and FFmpeg's licence, come with the app: in the guide, under "Privacy and licences".
- [x] Nothing under the GPL is part of the app itself any more (the npm package `ffmpeg-static` was); FFmpeg is a program of its own next to it.
- [x] The Store version installed and used on Windows (17 Store checks, and 352 of the ordinary ones inside the package), and Microsoft's own test: PASS. Its one remark ("Blocked executables", optional) is about Windows 10 S and names only the app's own files.
- [ ] An individual developer account at Microsoft (decided on 29 December 2026: the app is made on the side, so no company is needed), and first of all whether payout and tax details can be filled in there.
- [ ] An address for help, for reports about Ask AI (`src/shared/support.ts`).
- [ ] Decisions of the owner: AI without an account of their own. (Decided: the name stays Screen Snap, to be reserved in Partner Center; an individual account, $ price in Partner Center, 15 days of trial.)
- [ ] The downloads and the code are public: the steps are in [GOING-PRIVATE.md](GOING-PRIVATE.md). (The licence is "all rights reserved" since 28 December 2026.)
- [ ] "Get a link" needs the two registrations (`docs/SHARING-SETUP.md`). Not needed for the Store: without them it isn't offered.
- [x] The big review of December 2026 (live since 1.1.272): a new Electron (45), nothing asked of the internet that isn't in the privacy text (`test/e2e/security.cjs`, the lane "safe"), a recording that
  survives a locked screen, a lost microphone and a full disk (lane "gone"), folders with any signs in their name (lanes "odd"), and one recording of 40 minutes (`[windows] [soak]`).
- [x] FFmpeg 9.0.2 instead of 6.0 (live since 1.1.282; not tried with a real graphics card before that). For Windows it is built from its source (`tools/ffmpeg/build.sh`), because the ready-made ones need the
  newest graphics drivers, and whoever has an older one would record with the processor. It can't use the internet. `test/ffmpeg.test.ts` holds every setting for a graphics card against it.
- [x] The bar with Stop is there during every recording, whatever happens to it (`test/e2e/bar.cjs`, lane "bar"), and other programs can record the app's own windows (live since 1.1.282).
- [ ] For the Mac version: its ready-made FFmpeg 9 lacks `libdav1d` (AV1 videos), so `test/ffmpeg.test.ts` stops the Mac build; and there is no person finder for it yet.
- [x] A new version announces itself in the open app within seconds: a Windows notice and a green "Update now" at the top (live since 1.1.293). `live-update-check.yml` tries the real update after something went live.
- [x] The camera's background (blur, or a picture instead) is out of the app for now (since 1.1.293): not good and not fast enough on an ordinary laptop. What there is and what is missing: `docs/CAMERA-BACKGROUND.md`.
- [x] The second review (29 December 2026; live since 1.1.304): nothing recorded gets lost or goes on unseen when the app is killed, closed or loses its sound (`test/e2e/cut-off.cjs`, lanes "cut …"); the screen stays on
  while it records; two people on one computer can't get at each other's things (`test/e2e/two-people.cjs`); an account key never goes on to another address; 40 minutes with the camera (`[windows] [soak]`).
- [x] (Done by the owner on 30 December 2026.) Two-factor sign-in for the owner's GitHub account: who gets into that account could send an "update" to everybody.
- [x] Nothing can look into what people install (live since 1.1.312): both debuggers are closed, also in the Store package (`scripts/after-pack.cjs`, `src/main/guard.ts`, tried in `security.cjs`, `store.cjs` and
  `as-people-get-it.cjs`). The tools that build the app were renewed; electron-builder stays at 25 on purpose: 26 starts PowerShell in the installer and reads the folder to install in (`/D=`) differently.
- [x] Ask AI does everything that can be done by hand, and makes new pictures (live since 1.1.326). Tried against a pretend service only: the first picture with a real OpenAI account is still to be made.
- [x] Taking out the background noise no longer fails now and then on Windows (since 1.1.326): FFmpeg's noise remover crashed on a last block that is not full (`noiseRemover` in `src/shared/sounds/voice.ts`).
- [x] Settings has the window to itself while it is open, one section at a time (live since 1.1.330).
- [x] The saved projects have the window to themselves too, and the window grows after what was asked for is drawn (live since 1.1.333).
