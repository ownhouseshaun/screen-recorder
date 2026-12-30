# Screen Snap

A screen recorder and screenshot tool for Windows and macOS that keeps full HD, 1440p and 4K quality all the way to the saved file.

## Why the output stays sharp

Windows' built-in Snipping Tool recorder encodes at a low bitrate, which blurs text and fine detail. This app avoids that in a few ways:

- **Native resolution by default.** Every physical pixel on your screen is captured, including on scaled (125% / 150%) displays. Nothing is resized unless you choose an output size.
- **Constant-quality encoding.** It uses a quality target (CRF/CQ) rather than a bitrate cap, so busy scenes get the bits they need.
- **GPU encoding.** It detects NVIDIA (NVENC), Intel (Quick Sync) and AMD (AMF) encoders and uses the best one, so 4K60 runs in real time. NVENC uses adaptive quantisation, which puts bits into text and edges. If no GPU encoder is available it falls back to x264 on the CPU.
- **Fast capture on every monitor.** Each screen is matched to its own graphics adapter and output, so Desktop Duplication (`ddagrab`) works on any monitor, including mixed-scaling setups and laptops with two GPUs. GDI is only a fallback.
- **Clean colour conversion.** RGB is converted to video colour with accurate rounding and full-resolution chroma interpolation, so coloured text edges don't smear.
- **Optional 4:4:4 colour.** The *Studio* preset keeps full chroma resolution for VLC and video editors. The review window can convert these recordings to a play-everywhere copy.
- **Correct colour.** Video is converted and tagged as BT.709, so colours match your screen in every player.
- **Crash-safe files.** Recordings are written as fragmented MP4 and turned into a standard MP4 on stop. If the PC crashes mid-recording, the file is still playable.

## Features

- Snipping Tool–style start: an overlay covers every connected screen; drag an area on any screen, or click the screen to record
- **One window** (Windows): click a window instead of dragging an area; it comes to the front and exactly that part of the screen is recorded (leave it where it is until you stop)
- **Click and zoom** (Windows): click a spot while you record and press Z straight away, and the video zooms in right there (never by itself, and no “z” is typed); a ring shows at every click. Every zoom can be moved, changed or removed
- **Shortcuts in the video** (Windows, off by default): shows Ctrl + C and the like as you press them, never what you type
- **Backgrounds**: a colour or gradient round the video with round corners and a shadow, once or for every new recording
- **Make a guide**: turns a recording into a step-by-step guide (a picture for each click with the spot marked, and a line of text made from the name of what was clicked), to change and save as PDF, Word or a web page; with Ask AI set up, it can write the words
- **Get a link** (once the app is registered with the services, see [docs/SHARING-SETUP.md](docs/SHARING-SETUP.md)): puts a saved video in your own Google Drive or OneDrive and gives you the link; you can take it back again. Nothing goes through a server of ours
- **Upright version**: a tall copy (1080 × 1920) for TikTok, Reels and Shorts in which the picture follows the clicks, with captions if there is a transcript
- **How to**: a guide in the app itself. Every task is shown on real pictures of the app by a mouse that clicks and drags by itself, can be tried in the same picture, and "Show me in the app" goes to the real button
- 3-2-1 countdown (Off / 3 / 5 / 10 s) centred on the area being recorded
- The app stays out of your recordings: the panel hides while you record, and the floating timer/Stop bar, the countdown and the review window are all excluded from capture
- Native, 1080p, 1440p or 4K output at 30 or 60 fps
- Quality presets:
  - **Maximum** (default): near-lossless H.264 using the encoder's slowest, best settings. Plays everywhere, including Windows Media Player.
  - **Very high** and **High**: smaller files that also play everywhere.
  - **Studio 4:4:4** and **Lossless**: for colour-critical work in VLC or a video editor.
- 30, 60 or 120 fps
- Audio: computer sound and/or any microphone or headset, each with its own on/off switch and volume, optional noise reduction, and live level meters. A *Test* button lets you check levels before recording.
- **Nothing is saved without your approval.** When you stop, the recording opens in a review window where you can:
  - preview it, and **cut** it (Split at the playhead, delete a piece and the gap closes, drag the ends of a piece to trim; Undo / Redo for everything)
  - add **comments and callouts** that appear for as long as you choose: speech bubbles, sticky notes, plain text, arrows, highlight boxes, numbered steps, a **spotlight** that darkens everything except one spot, **blur / pixels** to hide private details, and **zoom in on an area** that glides in and back out. Drag them on the video, change colour / size / font / timing in the side panel, and they can fade in and out
  - a **multi-track timeline** like Canva and Clipchamp: every kind of file has rows of its own. Videos and pictures go on **video tracks** (the top row is in front), sounds on **audio tracks**, and the **+ Video track** / **+ Audio track** buttons add more rows. Slide any piece along its row or up and down to another row (it snaps to the playhead and to other pieces), drag its ends to trim it. Each row has **hide**, **mute** and **lock** buttons. **Duplicate** puts the copy on its own row above, so it can be slid before the original. A small window on the video (**picture-in-picture**) is just a piece shown small: drag it on the video, resize it by its corner
  - **speed of each piece**: every video, picture-in-picture and sound has its own *Speed* (¼× to 4×), with its sound following; the saved video also has an overall *Speed* box
  - **fade in / out** of any piece, from or to black, white, one of your brand colours, or see-through (so the row behind shows)
  - **volume and visibility at any moment**: select music, a voice-over, a video with sound, or the face camera and use *Volume over time* (or *Show over time* for how visible a piece or the camera is) — click **＋ Dip here** to drop the music while someone speaks and bring it back, **Fade out / Fade up from here**, drag points on the graph, or turn on **Record while playing** and move the *Level* slider as the video plays. The line is drawn in yellow on the timeline, and the face camera can fade away for a stretch (picture only, voice only, or both) and come back
  - **drag the bars** between the picture, the timeline and the side panels to give any of them more room (double-click a bar to reset it)
  - **Fold away what you don't need**: the **Timeline** and the **File name & save** areas have a ▾ button — click it to fold them away and give the picture the room (Save, Split and Undo stay at hand); both start open and the choice is remembered
  - **Freeze frame**: put the playhead on a moment and press **❄ Freeze frame** (toolbar, the Cut tool or a piece's settings): the piece is cut there and a still of that exact moment is held for 0.5–10 s (you choose); everything after moves later, music carries on, and the still is a piece like any other (drag its edge to make it longer or shorter)
  - **Colour look** for any video, recording or picture: six ready-made looks (Original, Black & white, Warm, Cool, Vivid, Faded) and sliders for brightness, contrast, colour and warmth; the preview and the saved video use the same maths
  - **Cutting by words**: mark words in the transcript and press Delete, and choose whether they go from the audio (and the video) too; one button takes out every “um” and “uh”, another shortens the long pauses (not those in which something is clicked). Music plays on through these cuts, and captions follow. All on this computer, without AI services
- **Remove background noise**: one switch keeps the voice of the person who speaks and takes the rest out: a fan, hum, typing, and a TV or other people, also when they are as loud (it knows the voice by its sound). The recording itself never changes, and switching it off brings everything back. All on this computer
  - **Transcript**: the *Transcript* tool (or *Transcribe this sound* in the settings of any piece or sound that has speech: your microphone, the face camera's voice, a video or audio file you added) writes the speech down **on this computer** — nothing is uploaded, no account or key. The first time it downloads a speech model once (Whisper *small*, compressed, about 190 MB, checked against its published checksum) and keeps it. It works in many languages (auto-detect, or choose one) and lists each line with its time: click a time to jump there, click the words to correct them. **Add as captions** puts the lines on the picture as comments (each shown while it is spoken; move, restyle or delete them like any comment) and **Save as…** writes the transcript as text (`.txt`) or subtitles (`.srt`, `.vtt`) that players and YouTube understand. The words follow their sound when you cut, trim, move or speed up a piece. It needs a processor from about 2013 on (AVX2); the engine is [whisper.cpp](https://github.com/ggml-org/whisper.cpp), built into the app by the project's build (see `THIRD_PARTY_NOTICES.md`).
  - **Ask AI** (optional, off by default): type what should change ("cut the long pauses and add a title") and get a plan of steps to tick; the cuts and titles show on the timeline and the picture before anything changes, **Apply** does the ticked steps, and one Undo takes them all back. Whatever can be done by hand in the editor can be asked for: cuts, titles, comments, music and volume, noise removal, backgrounds, cropping, freezes, fades, speed, the face camera, captions, and changing, moving or removing what is already there. It can also **make new pictures** (with OpenAI or OpenRouter, which charge for each one; none is made before *Make the picture* is pressed, and only its description is sent). And it can **look at the video**: *Make it a tutorial* (title, numbered steps, arrows, zooms, dull parts cut) and *Hide private things* (email addresses, passwords and names are covered for as long as they are on screen; always watch the result before sharing, because it can miss something). Turn it on in *Settings → AI helper* with your own account key from Anthropic, OpenAI or OpenRouter, or point it at an OpenAI-style program on your own computer. The service bills your account. Only when you press *Ask* is anything sent: your request and a text description of the project (names, times, comments, transcript) and, when the request needs it and the *Let it look at the video* tick is on, up to 40 still pictures of the video; never the video itself or its sound (in the screenshot editor, a copy of that screenshot is sent). The key is encrypted by Windows or macOS, and if the computer can't do that it isn't saved
  - **Preview final video** makes a small, quick copy with every edit, the speeds and the sound, to watch before saving
  - after saving the editor **stays open** (*Keep editing* / *Finish*), so a mistake can be put right and saved again
  - **Reopen later**: your edit is written to disk as you work, and with *Settings → Saving → Keep my recordings so I can edit them again* (on by default) a saved recording is kept as a **project**. The start window has your **Saved projects**, a list with the window to itself while it is open (name, date, length, size, a small picture); **Open** brings back every cut, comment, sound, effect and the file name, and saving again updates the same project. The trash button deletes a project and all its files (videos you saved stay). Switch the setting off to delete recordings as soon as you finish, as before; a recording can be large, so the list shows how much disk each project uses
  - add **as many audio files as you like** (music, voice-overs, sounds) — each is its own bar under the video: drag to move, drag its ends to trim, **Split**, **Duplicate**, volume, fade in / out, repeat, and *quieter while someone speaks*
  - **Separate the sound** of any video or of your recording into a sound of its own, then move, cut, turn down or save it
  - **Save pieces on their own**: a video without its sound, just its sound (MP3 / WAV / M4A), or the camera's picture or voice (they are pieces like any other)
  - **Duplicate** any piece of video, comment or sound (Ctrl+D); **Delete** closes the gap on every row, **Shift+Delete** leaves a gap
  - **Speed** of the whole finished video, from a quarter speed to four times faster (sound follows without changing pitch)
  - set your own **brand colours and fonts** (Your brand… in the side panel) that are offered everywhere you can colour or write something
  - crop it (free-form or 16:9 / 9:16 / 1:1 / 4:3)
  - then **Save**, **Save as…** or **Discard**

  Unedited saves are moved as-is, with no re-encode. Edited saves are re-encoded at the original quality in a single pass; everything you drew is added at the saved video's own resolution, so it stays sharp.
- Unsaved recordings survive app restarts and crashes and wait for review, with the edit you had made
- **Computer sound and microphone are recorded as separate tracks** (plus a mix, so the saved recording plays everywhere): in the editor, click the recording and choose *Everything*, *Computer sound only* or *My microphone only*, or *Separate the sound* to work with either on its own.
- **Face camera**: switch on **Camera** in the main section (pick which camera, with a live preview) and your webcam is recorded together with the screen — pause and resume pause it too, and your voice is recorded by the webcam's own microphone too (the microphone you chose, or the computer's default one, even if the microphone is switched off for the screen). In the review window the camera is a **piece of its own, on its own track (Face cam) in front of the screen recording**, separate from it: select it to move, trim, split, copy, speed up, fade, turn down, hide, delete or save it on its own — drag it on the video, resize it, make it a circle, rounded square, square or plain rectangle, add a white border, move it to a corner, or type exactly when it starts (a camera that runs a little late can be moved a hair earlier). It stays on top of the video, comments and zooms. **Use this camera's microphone for my voice** (on by default) takes your voice from the webcam's own recording, so picture and voice are one recording and always match; sound the computer played while recording (a video you were showing) is kept. Switch off to use the microphone recorded with the screen instead. A ripple delete or a cut across everything takes the same stretch out of the camera and the screen. It is lined up with the screen by matching your voice in both recordings (or by when each started). It is saved into the finished video in every format, and the camera files are removed with the recording
- **Pause and resume**: the bar (and the panel and tray icon) has a Pause button; Resume carries on from the same point and the paused time is left out of the video. Under the hood a paused recording is captured in pieces with identical settings and joined without re-encoding when you stop (if a join ever can't be played, it is re-encoded instead; if a crash interrupts a paused recording, the pieces are joined the next time the app starts)
- Global shortcuts to start/stop a recording, pause/resume, and to take a screenshot from any app (default `Alt+Shift+R` / `Alt+Shift+P` / `Alt+Shift+S` on Windows, `Control+Option+R` / `Control+Option+P` / `Control+Option+S` on macOS). They deliberately avoid the keys browsers use (`Ctrl+Shift+R` hard refresh, `Ctrl+Shift+I` developer tools), and either can be changed or turned off in **Settings → Shortcuts**
- **Save in other formats.** MP4 · H.264 (what the app has always saved, and the default) plays everywhere. The review window can also save MKV or MOV (re-wrapped without re-encoding when you haven't edited), H.265 (smaller), WebM (VP9, for websites) or an animated GIF. Anything other than the default shows a notice about what may not open it; a default can be set in Settings
- **Screenshots**, with the same Snipping-Tool-style start: every screen freezes at its real pixel size, then you drag an area or click a screen (optional 3 / 5 s delay, optional cursor). A review window offers **Copy**, **Save**, **Save as…** and **Discard**, plus crop and pen / highlighter / arrow / text tools with undo and redo. PNG (lossless, exact pixels) is the default; WebP (lossless) and maximum-quality JPEG are available with a notice. The app's own windows are never in the picture. The optional **Ask AI** (see the video editor above; off by default) works here too: "blur the email addresses, point an arrow at Save and crop to the dialog" shows the steps on the picture first, and *Apply* does the ticked ones as one undo step. It can blur or pixelate, draw arrows, boxes, circles and highlights, write labels, put a new picture on it and crop. What it hides is replaced in the saved picture by a few average colours, so it can't be sharpened back. Look the picture over before you share it: an AI can miss something
- Settings has the window to itself while it is open, one section at a time, and *Done* brings the start window back
- Compact window: quick choices (screen, whole screen or region, audio on/off) sit under the record button, and everything else lives in a collapsible **Settings** section
- Tray icon that shows when you're recording

## Download

Every push to `main` builds both apps on GitHub Actions. Open the **Actions** tab and select the latest **Build apps** run.

**Windows**: download `screen-snap-windows`. It contains:

- `Screen Snap-Setup-<version>.exe`: installer
- `Screen Snap-Portable-<version>.exe`: runs without installing

The app isn't code-signed, so Windows SmartScreen may warn on first launch. Click **More info → Run anyway**.

**macOS** (11 Big Sur or later): download `screen-snap-mac`. Use `…-mac-arm64.dmg` on Apple Silicon (M1 or later) and `…-mac-x64.dmg` on Intel Macs. Open the DMG and drag **Screen Snap** into **Applications**.

The app isn't notarised by Apple yet, so the first launch is blocked. Try to open it once, then go to **System Settings → Privacy & Security** and click **Open Anyway**. If macOS says the app "is damaged", run this once in Terminal:

```bash
xattr -cr "/Applications/Screen Snap.app"
```

On first recording, macOS asks for **Screen & System Audio Recording** permission (and **Microphone**, if you turn it on). After granting screen permission, quit and reopen the app.

| | Windows | macOS |
| --- | --- | --- |
| Capture | Desktop Duplication on every monitor | AVFoundation, every display |
| Hardware encoding | NVIDIA / Intel / AMD | Apple VideoToolbox |
| Computer sound | Built in | macOS 13 Ventura or later |
| Microphone | Yes | Yes |

## Updates

The installed app **updates itself**. A few seconds after it starts (then every hour, and whenever you come back to the window after 15 minutes or more) it looks for a newer version; if there is one it downloads it quietly in the background. **Settings → Updates** shows how far the download is ("Downloading version X… 42%"), and when it is ready the line becomes a **Restart to update** button; with automatic downloads switched off it offers **Update now** instead. A green dot on the Settings header and on its Updates button says an update is waiting, and Windows shows a notice once per version (click it to open Screen Snap). While the update installs, a small “Updating Screen Snap” window says so (the installer itself shows nothing) and closes when the new version opens by itself. The update also installs when you simply close the app. Your settings and any unsaved recordings are kept, and the app never restarts in the middle of a recording. If a video is open, your edit is kept and the video opens again after the restart. The shortcut keeps working during an update (a click then opens the app as soon as the update is done), an update that fails puts the version you had back, and one that was cut off, by a power cut for example, is finished the next time you click the shortcut. There is a small **Check now** link and a switch to turn automatic downloads off. Every published build is checked three ways: a real-Windows test installs the build, finds a newer one on a local feed, downloads it, restarts into it and keeps the settings; the same test again with the newer build hosted on GitHub and downloaded through GitHub's real download links; and a check of the live update feed (`scripts/check-feed.cjs`: the version, the installer's size and SHA-512, partial downloads, the block map).

- Install the **Setup** file once. After that you never download an installer again. The *Portable* file can't update itself.
- **macOS** can only replace itself once the app is code-signed (see below). Until then a Mac is told "Version X is available" with a button to the download page.
- Every build gets a higher version number automatically (`1.1.<build number>`), which is what lets an installed copy recognise a build as newer.
- A real Windows test runs on every build before it is published: it installs the previous build silently, lets it find the new one on a local feed, downloads it, restarts into it and checks the version, the settings and the "up to date" message.

### Where updates come from, and whether the repository can be private

Installed copies read an update feed (`latest.yml` plus the installer) over the internet, with no login. By default that feed is the **`updates` release of this repository**, so **while the repository is public, updates just work**. The builds you download from the `latest-build` release are served the same way.

**If you make the repository private**, three things change:

- **Installed copies stop finding updates.** A private repository's releases need a login that an installed app doesn't have. Nothing breaks: the app keeps working and Settings → Updates says it couldn't check. Everything below is a way to keep updates flowing.
- **Download links stop working** for anyone who isn't signed in to GitHub (the `…/releases/download/latest-build/…` links in this project's messages and the README).
- **The builds themselves keep running** (GitHub Actions works on private repositories; free accounts have a monthly allowance of minutes, and Windows and macOS minutes count for more than Linux).

Ways to keep updates working with a private repository (pick one):

1. **A public, releases-only repository (recommended; the code stays private).**
   1. Create a new public repository, for example `screen-snap-updates`, and add a README so it isn't empty.
   2. Create a fine-grained access token (GitHub → Settings → Developer settings → Fine-grained tokens) for *only that repository* with **Contents: Read and write**.
   3. In this repository → Settings → Secrets and variables → Actions: add the secret `UPDATE_FEED_TOKEN` (the token) and the variable `UPDATE_FEED_REPO` (`YourName/screen-snap-updates`).
   4. Push. From the next build, new versions are published there and installed copies find them.
   5. **Do this before switching to private**, and let every installed copy update once first: a copy only reads the feed address it was built with, so copies installed from older builds keep looking at the old address.
2. **Your own web server.** Set the variable `UPDATE_FEED_URL` to the folder that holds `latest.yml`, and upload the files from each build there.
3. **Microsoft Store** (see *Removing the security warning*): the Store updates the app itself, so the feed isn't used.

**Moving the code to another host (for example Bitbucket):** only the build setup is tied to GitHub: `.github/workflows/build.yml` would have to be rewritten as a Bitbucket pipeline. Bitbucket's hosted runners are Linux only, so the Windows build and the real-Windows tests (and the macOS build) need self-hosted runners there. The app itself and its tests (`npm test`) don't depend on GitHub. The update feed has to live somewhere public as described above.

## Removing the security warning

Windows SmartScreen ("Windows protected your PC") and macOS Gatekeeper warn about any app that isn't **code-signed** by a verified publisher. Only a signing certificate removes the warning. The build is already set up for it: add the secrets below under **GitHub → Settings → Secrets and variables → Actions**, push, and the next build is signed automatically.

### Windows (pick one)

| Option | Cost (approx., check current pricing) | Notes |
| --- | --- | --- |
| **Microsoft Store** | Free for individual developers | Microsoft signs Store apps, so there's no warning at all, plus automatic updates. The build already makes the Store package; follow [store/README.md](store/README.md). |
| **Azure Trusted Signing** | ~US$10 / month | Cheapest signing for direct downloads. Microsoft must verify your identity; check that your country and account type are eligible. |
| **OV code-signing certificate** (e.g. SSL.com, Sectigo, Certum) | ~US$100–400 / year | The certificate lives on a hardware token or in a cloud HSM. SmartScreen can still warn for the first weeks while the certificate builds reputation. |

Secrets for **Azure Trusted Signing**: `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET` (an app registration with the *Trusted Signing Certificate Profile Signer* role), `AZURE_SIGN_ENDPOINT` (e.g. `https://eus.codesigning.azure.net/`), `AZURE_SIGN_ACCOUNT`, `AZURE_SIGN_PROFILE`.

Secrets for a **.pfx certificate**: `WIN_CSC_LINK` (the .pfx file, base64-encoded) and `WIN_CSC_KEY_PASSWORD`.

### macOS

Join the **Apple Developer Program** (US$99 / year), create a **Developer ID Application** certificate, export it as a .p12, and add:

- `MAC_CSC_LINK`: the .p12, base64-encoded (`base64 -i cert.p12 | pbcopy`)
- `MAC_CSC_KEY_PASSWORD`: the .p12 password
- `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` (create one at appleid.apple.com), `APPLE_TEAM_ID`

The build then signs with the hardened runtime and notarises with Apple, so the app opens with no warning.

## Development

Requires Node.js 22.18 or newer.

```bash
npm install
npm run dev        # run the app with hot reload
npm test           # unit tests + real FFmpeg encode tests
npm run dist       # build the Windows installer into dist/
```

| Path | Purpose |
| --- | --- |
| `src/main/args.ts` | Builds the FFmpeg capture/encode commands |
| `src/main/recorder.ts` | Runs FFmpeg, handles progress, stop and crash recovery |
| `src/main/ffmpeg.ts` | Locates FFmpeg; detects GPU encoders (incl. 4:4:4 support) and `ddagrab` |
| `src/main/displays.ts` | Maps each monitor to its DXGI adapter/output for Desktop Duplication |
| `src/main/audio.ts` | Computer-sound + mic capture, streamed to FFmpeg over a named pipe |
| `src/main/editor.ts` | Review window: added files, waveform / timeline pictures, brand fonts, save / save as / discard |
| `src/shared/auto-zoom.ts` | Turns the clicks made while recording into zooms on the timeline, and says when a ring shows |
| `src/main/clicks.ts`, `click-times.ts` | Notices the clicks, and shortcuts when that is switched on (Windows: the helper listens; only shortcuts ever leave it, never typing), and gives each its time and place in the video |
| `src/shared/key-labels.ts` | Turns the shortcuts into pieces of text on the timeline |
| `src/shared/words.ts`, `word-cuts.ts`, `src/renderer/editor/word-list.ts` | When every word begins and ends (from the speech engine and the sound itself), what has to go when words are deleted, and the list to do it in |
| `src/main/share/` , `src/renderer/editor/share-view.ts` | *Get a link*: signing in (in the browser, with PKCE), sending in pieces that survive a hiccup, making and taking back the link |
| `src/shared/runs.ts` | Which neighbouring pieces can be saved as one stream, so hundreds of cuts stay light |
| `src/shared/guide.ts`, `src/main/guide-doc.ts`, `src/renderer/editor/guide-view.ts` | The written guide: clicks into steps, the web page / Word files (the PDF is printed from the web page), and its window |
| `src/shared/upright.ts`, `src/renderer/editor/upright-view.ts` | The upright version: where its window is all through the video, captions made for it, and its window |
| `src/shared/howto.ts`, `src/shared/howto-pictures.ts`, `src/renderer/howto*`, `src/main/howto.ts`, `tools/howto` | "How to use Screen Snap": its words, its pictures with the places to click (made by the app itself, see `tools/howto/README.md`), its window, and the frame round what is pointed out |
| `src/shared/backdrop.ts` | The sizes of the coloured background, for the preview and the saved video alike |
| `src/main/windows.ts`, `window-list.ts` | The open windows, for recording one of them (Windows) |
| `src/main/project-export.ts` | Turns an edited project (clips, fades, comments, blur, zoom, picture-in-picture, music) into one FFmpeg command, for every save format |
| `src/shared/project.ts` | The editor's project model: clips, overlays, music, and the cut / trim / insert rules |
| `src/main/mac-helper.ts`, `native/mac/MacHelper.swift` | macOS helper: display order for AVFoundation and computer sound via ScreenCaptureKit |
| `src/main/index.ts` | Electron app: windows, tray, hotkey, region selection |
| `src/renderer/` | Control panel, region overlay, audio capture page |
| `src/renderer/editor/` | The editor: player, timeline, stage interaction, side panels, drawing, brand kit |
