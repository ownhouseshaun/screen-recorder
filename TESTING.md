# Testing checklist

Download the latest build from **GitHub → Actions → Build apps → newest run → Artifacts**: `screen-snap-windows` for Windows, `screen-snap-mac` for macOS (arm64 = Apple Silicon M1 or later, x64 = Intel).

If anything fails, send a screenshot plus the newest file from the logs folder. The **Open logs** link under any error opens it, or find it here:
- Windows: `%APPDATA%\Screen Snap\logs`
- macOS: `~/Library/Logs/Screen Snap`

## What the machines check by themselves

On real Windows computers, before anything goes near the live app (`.github/workflows/windows-check.yml`, a commit with `[windows]`):

- `test/e2e/run.cjs`: everything in this list, with the finished files looked at one by one
- `test/e2e/cut-off.cjs`: the app is killed and closed in the middle of a recording, its sound breaks down, its files are broken, a folder isn't there, a video that is replaced fails half way: nothing recorded may get lost, and the screen stays on
- `test/e2e/two-people.cjs`: two people are signed in on one computer: the second one tries to open every file of the first, and opens the app too
- `test/e2e/security.cjs`: a page that has been taken over, a false video, another program, another person who listens; and everything the app asks of the internet
- What people install can't be looked into from outside (`scripts/after-pack.cjs`); a test opens that lock in its own copy first (`test/e2e/let-in.cjs`)
- `test/e2e/as-people-get-it.cjs`: the very installer that people get, used from the outside only: opened, a recording with the keyboard, three updates while somebody keeps clicking the shortcut
- `test/e2e/bar.cjs`, `update-notice.cjs`, `background.cjs`; and with `[windows] [soak]` a recording of 40 minutes, once more with the camera

## First launch

- [ ] **Windows:** SmartScreen warns (expected until the app is published to the Microsoft Store). Click **More info → Run anyway**.
- [ ] **macOS:** opening is blocked the first time (expected until the app is signed). Open **System Settings → Privacy & Security** and click **Open Anyway**. If macOS says the app "is damaged", run `xattr -cr "/Applications/Screen Snap.app"` in Terminal.
- [ ] **macOS:** on the first recording, allow **Screen & System Audio Recording**, then quit and reopen the app.

## Recording

- [ ] **Whole screen, one monitor:** press Record. The 3-2-1 countdown shows, then recording starts.
- [ ] **Whole screen, two monitors:** press Record. Both screens dim; hover highlights a screen, and clicking the **second** screen records that screen.
- [ ] **Select region:** drag an area on either screen. Only that area is recorded.
- [ ] **App hidden from recordings:** the panel disappears while recording. The floating bar (timer + Stop) and the countdown must **not** appear in the saved video, even when they're on the recorded screen.
- [ ] **Timer on the right screen:** with two monitors, record the second one: the countdown **and** the timer bar appear on that screen (not the main one), and neither is in the video.
- [ ] **Cancel:** ✕ Cancel on the bar during the countdown cancels; the recording shortcut also cancels or stops.
- [ ] **Shortcuts:** Alt+Shift+R (Windows) / Control+Option+R (macOS) starts and stops recording from any app. In a browser, Ctrl/Cmd+Shift+R (hard refresh) and Ctrl+Shift+I (developer tools) still work normally.
- [ ] **Pause / resume:** while recording, click **Pause** on the bar (or press Alt+Shift+P / Control+Option+P, or use the tray icon). The timer stops and says *Paused*. Do something different on screen, then **Resume**: the timer carries on from where it stopped. Stop and play it back: the paused part is not in the video, the picture and sound carry on smoothly across the join. Also try Stop while paused.
- [ ] **Face camera:** switch on **Camera** in the main section (you should see yourself in the little preview; try another camera in the list if you have one). Record a short talk with the microphone on, pause and resume once, stop. In the review window your face is on the video, and the timeline has a **Face cam** row of its own, separate from the screen recording: drag the camera on the video, resize it, try Circle / Rounded / Square / Rectangle and the corners. Play it — your lips and voice should match (*Use this camera's microphone for my voice* is on by default; switch it off to hear the screen recording's microphone instead). Select just the camera bar and split it, drag it later, speed it up, delete it — the screen recording must stay as it was; select the screen recording and split it — the camera must stay whole. A ripple delete of a stretch takes that stretch out of both. Save and play the file back.
- [ ] **Settings → Shortcuts:** click a key box, press new keys; it works. *Off* turns one off; a combination another app already uses shows "unavailable".

## Audio

- [ ] **Computer sound only:** play a YouTube video while recording; it's audible in the saved file. On macOS this needs macOS 13 or later.
- [ ] **Microphone only:** your voice is audible, and the mic list shows your headset.
- [ ] **Both:** voice and computer sound are mixed at the volumes set in Settings → Audio.
- [ ] **Test** button in Settings → Audio: the level meters move.

## Review and save

- [ ] After Stop, the review window opens and the video plays.
- [ ] **Cut:** move the playhead, press *Split here* (or **S**), click a piece and press *Delete*. The gap closes and the saved file is shorter. Drag the ends of a piece to trim it. *Undo* / *Redo* (Ctrl+Z / Ctrl+Y) work.
- [ ] **Comments:** *Comments → Add a comment*, type words, drag it on the video, change colour and size. It shows only between its start and end (change these in the side panel or by dragging it on the timeline). Play the video and save: it is in the saved file in the same place.
- [ ] **Shapes:** arrow, highlight box, numbered step, spotlight, blur / pixels (hide a name on screen) and zoom (drag its box over a part of the screen — the saved video glides in and back out).
- [ ] **Nothing missing:** start a recording and do something the moment the timer shows; do something else and press Stop at once. Both are in the video, and it is as long as the timer said. Also with another recorder or a video call running.
- [ ] **Zoom:** while recording, click a spot and press **Z** straight away; the bar says *Zoom ✓*. Do that in two places, and click in a few others without Z. The editor opens with *Zoom in* pieces only where you pressed Z, and a ring at every click. No “z” was typed in the program you clicked in. Then type a word with a z in it: that is typed as always. Move a zoom, delete one, try *Very close*, *Remove them all*, *Zoom in at every click* and *Undo*. The saved video glides smoothly and looks like the preview. With both switches off in the main window (*Zoom in when I click and press Z*, *Show a ring where I click*) nothing is added.
- [ ] **Background:** the tool *Background*: pick a colour, drag both sliders, switch the shadow off and on. The saved video looks like the preview and the recording in it is as sharp as before. *Use for new recordings too* puts it round the next one.
- [ ] **Shortcuts:** switch on *Settings → Video → Show the shortcuts I press*, record, press Ctrl + C and Ctrl + Z three times, and type a sentence. The video shows *Ctrl + C* and *Ctrl + Z ×3*, and nothing of the sentence. Switched off, nothing is shown.
- [ ] **Make a guide:** record while clicking on a few buttons and boxes, then press *Make a guide* at the top of the editor. There is a step for each click, with a ring on the spot and a line such as *Click “Save”*. Change a line, move a step, delete one, press *Whole picture*, and save as PDF, Word and web page; all three open and look the same. With *Note what I click, for written guides* off (main window), the lines say *Click here*.
- [ ] **Get a link** (only in a build that has the registrations): save a video, press *Get a link*, connect Google Drive, sign in in the browser. The link is copied; open it in a private window: the video is there. *Stop sharing*: the private window can't open it any more. The same with OneDrive. Switch the internet off for a few seconds while a big video is being sent: it goes on by itself.
- [ ] **Upright version:** press *Upright version*, then *Watch it first*: the picture is tall and goes to each click. *Save the upright video* puts an MP4 of 1080 × 1920 in your folder; the edit has not changed.
- [ ] **How to:** press *? How to* at the top right of the start window. A page with a list on the left opens. Open *Take out the "ums"*: a mouse shows it by itself; *Try it yourself* lets you do it; below, *Before* and *After* can be heard. *Show me in the app* opens the real window with a red frame round the real button.
- [ ] **One window:** choose *One window*, move over your open windows (they light up with their name) and click one that is partly covered. It comes to the front, and the video shows exactly that window.
- [ ] **Other video / pictures:** *Media → Add a video or picture* puts it into the video at the playhead; tick *Fade in from the piece before* for a cross-fade. *Add as picture-in-picture* shows it in a small window you can drag and resize.
- [ ] **Audio:** *Audio → Add audio files* and choose two or three songs/sounds at once. Each is its own bar: drag, trim the ends, **Split**, **Duplicate**; change volume, fades, *Repeat* and *Quieter while someone speaks*. Hear them all in the saved video.
- [ ] **Two sounds:** record while playing a video (computer sound) and speaking (microphone). In the review window click the recording: *Sound from the recording* offers Everything / Computer sound only / My microphone only — play each. With the face camera on, check your voice comes from the webcam while the video's sound stays.
- [ ] **Speed:** in the save bar choose *Speed* 2× and 0.5×; save and check the length and that the voice keeps its normal pitch.
- [ ] **Separate the sound:** click a video piece (or the recording) → *Separate the sound*. The piece goes silent and a blue sound bar appears under it; move it, cut it, turn it down. Try *Save video only…* and *Save sound only…* (MP3/WAV/M4A) and play the saved files.
- [ ] **Title card:** *Titles* → pick a style → change the words; it is in the saved video.
- [ ] **Brand:** *Your brand colours & fonts…* → add a colour and a font file; they appear in the colour rows and font lists.
- [ ] **Crop:** crop to 16:9; the saved file has the cropped size.
- [ ] **Save / Save as… / Discard** all work; Discard asks for confirmation first.
- [ ] Nothing is saved to your folder until you click Save.

## Freeze frame, colour look and saved projects

- [ ] **Freeze frame:** click the timeline where a screen recording is moving, press **❄ Freeze frame**. The piece is cut, a still of that moment appears between the halves for 2 s (the length is in a piece's settings), the video is 2 s longer, comments after it moved later, and music (if any) plays straight through. Undo takes it away.
- [ ] **Colour look:** click a piece → Look. *Black & white* turns the preview grey, *Warm* / *Cool* tint it, the sliders move it; *Reset look* puts it back. Save and play the video: the colours match the preview. A picture in a corner window and the round face camera can have a look too.
- [ ] **Saved projects:** save a video and press Finish. The start window shows **Saved projects**: click it, and the list has the window to itself, with your video's name, date, length, size and a small picture; **Done** brings the start window back. **Open** shows every cut, comment, sound, effect and the file name as you left them. Save again: the same project is updated (no copy). Close the editor without saving: it is still listed. Trash → *Delete project* removes it and its files (the videos you saved stay). With *Settings → Saving → Keep my recordings* off, nothing is kept after you finish.
- [ ] **A recording you never saved** still waits under *Waiting for review*: restart the app, press *Review & save*, and your edit is still there.

## Transcript

- [ ] **First use:** open the **Transcript** tool (left). There is one thing to do: press **Transcribe** next to the microphone (or any sound). The first time, the speech model is downloaded by itself (190 MB); a bar shows how far it is, with a **Stop** button. Then a bar for the listening, and the words appear. All of this has to be in sight whatever was folded away with the last video.
- [ ] **Cut by words:** record yourself talking for a minute the way you do when you think while you talk: slowly, with long “ummm”s, some running into the next word, and a long silence. Press **Transcribe**. The words appear with the “um”s marked. Click a word, drag over several, press **▶ Hear**, then **Delete**: a window asks whether the words go from the audio too. *Yes*: that part of the video is gone and the rest runs on without a click in the sound. *Only from the transcript*: the text changes, the video doesn't. *Cancel*: nothing happens. *Undo* brings it back. **Take out N “ums”** removes them all at once, **Shorten long pauses** the silences (not where you clicked something). **Fix spelling** changes what is written; when you delete a word there, it asks the same. (Only the buttons for all the “um”s and for the pauses don't ask.) Press play in the editor: no trace of what was cut, no word chopped off, and it plays on to the end, also with more than eight cuts. Watch *Preview final video* and the saved file.
- [ ] **Remove background noise.** Record yourself with a TV or a fan on. In the editor open **Audio** and switch **Remove background noise** on. A bar shows how far it is. Then play: only your voice is left, as loud as before; where you say nothing it is quiet, also when the TV was as loud as you. While you speak a loud TV can still be heard very softly. **Hear it without** switches back and forth while it plays. If the TV had been written down in the transcript, its words are gone from there too, and come back when the switch is off. When it says that other voices were taken out and one of them should be heard, switch *Also a TV or people further away* off. Switched off, everything is as it was recorded.
- [ ] **Recording again while the last video is still being saved.** Save a long video, and make a new recording before it is done. The editor goes on to the new recording and can be used at once; Save says that the last video is still being saved. The old one is saved whole, what was changed last in it is kept, and the new one is not cleared away.
- [ ] **A long silence first:** record for two minutes, say nothing for the first one and then talk. Everything you say is in the transcript, nothing was made up for the silence, and it took no longer than for a minute of talking.
- [ ] **Transcripts from before:** a recording that was transcribed with an earlier version still shows its lines, and says to press *Redo* to cut by words.
- [ ] **Lines:** each line has a time. Clicking a time jumps the video there; the line being spoken is highlighted while playing. Click the words, change them, press Enter: the new words stay (Esc undoes). Cut or move the piece: the words follow it.
- [ ] **Captions:** *Add as captions* puts the lines on the picture near the bottom, each while it is spoken. Save the video and play it: the captions are in it. *Update captions* replaces them (your own comments stay); *Remove captions* takes them away.
- [ ] **Files:** *Save as…* → *Subtitles (.srt)* → open the file in a player next to the saved video: the words match the speech. *.txt* is plain text.
- [ ] **Other languages:** pick the language (or leave *Auto-detect*) and transcribe a recording in it.
- [ ] **A processor that is too old** (no AVX2) says so plainly instead of crashing.

## Ask AI (optional)

- [ ] **Off at first:** the *Ask AI* tool in the video editor says it is off, and *Turn it on in Settings* opens Settings → AI.
- [ ] **Set up:** turn it on, choose the service, paste your own key and press **Test**: *Connected* and *Can follow the plan format* are ticked. The key is never shown again.
- [ ] **Ask:** in the video editor type "cut the first 2 seconds and add a title" and press **Ask**. A plan appears, the cut is striped on the timeline, and the video itself has not changed.
- [ ] **Apply and undo:** untick a step, press **Apply**: only the ticked steps happen. One *Undo* brings everything back.
- [ ] **With a transcript:** transcribe first, then ask to cut the long pauses and add captions.
- [ ] **Hide private things:** record a page with an email address that appears halfway, press *Hide private things*, **Ask**. The panel says still pictures are sent and what it costs. The address gets a dashed box; after **Apply** it is squares in the editor and in the saved file, from its first moment to its last, also while it scrolls.
- [ ] **Make it a tutorial:** the numbered steps and arrows point at the right things, also while the picture is zoomed in. One *Undo* takes it all back.
- [ ] **Many things at once:** add a song with *Add audio* and delete it from the timeline, then ask "cut the last 3 seconds, add a title, put my song under it, hold the picture at 0:05 for two seconds and give it a blue background". All of it happens at the right moments, and one *Undo* takes it all back.
- [ ] **Change what is there:** with two comments on the video, ask "make my comments blue and take the second one away".
- [ ] **A new picture** (OpenAI or OpenRouter key; OpenAI may first want the account verified): ask "make a picture of a rocket and show it for 3 seconds at the start". Nothing is made before *Make the picture* is pressed; the button says who charges for it. Then it can be seen in the plan and on the video, *Make another one* makes a different one, and after *Apply* it is a normal piece.
- [ ] **A new picture with Anthropic chosen:** the plan says that Anthropic makes none, and what to do. With an OpenAI key saved as well, OpenAI makes it.
- [ ] **Not allowed to look:** untick *Let it look at the video*: the two buttons go grey, and asking to hide something gives a plain answer instead.
- [ ] **A wrong key** says so plainly, and nothing in the video changes.
- [ ] **Screenshot, private things:** take a screenshot with an email address in it, press **✦ Ask AI**, type "blur the email addresses", **Ask**. Dashed boxes appear over them and nothing has changed yet. **Apply**, then **Save**: in the saved file the addresses can't be read, and nothing next to them is smudged.
- [ ] **Screenshot, pointing:** "point an arrow at the … button and crop to the window": the arrow ends on the button. Untick a step to leave it out; one *Undo* takes everything back.

- [ ] **Screenshot, drawing:** "circle the error, highlight the name and put a picture of a gold star at the top right": all three show on the picture before *Apply*.

## Quality and playback

- [ ] With **Maximum** quality, the saved MP4 plays in **Windows Media Player** / **QuickTime**, on a phone, and in a browser.
- [ ] Small text in the recording is as sharp as on screen.
- [ ] The info line in the review window shows your screen's full resolution (e.g. 1920×1080 or 3840×2160).
- [ ] Recording for 2–3 minutes shows no yellow "encoding slower than real time" warning on the bar or panel.

## Screenshots

- [ ] **Screenshot tab → Select region:** every screen freezes and dims; drag an area on either screen. The review window opens with exactly that area, at full pixel size.
- [ ] **Whole screen:** with two monitors, click the screen you want; with one monitor the picture is taken straight away.
- [ ] **Nothing from Screen Snap** (the panel, review windows, the 3-2-1 countdown) is in the picture, even with a delay of 3 or 5 s.
- [ ] **Copy** puts the picture on the clipboard (paste it into Paint / Mail); **Save**, **Save as…** and **Discard** work, and nothing is saved before you press one.
- [ ] **Editing:** Crop, Pen, Highlighter, Arrow, Text, Undo and Redo work and are in the saved picture.
- [ ] **Formats:** PNG is the default with no warning; WebP and JPEG show a notice and save correctly.
- [ ] **Esc** cancels the selection and the panel comes back.
- [ ] **macOS:** allow **Screen & System Audio Recording** if asked, then quit and reopen the app.

## Save formats

- [ ] The default is **MP4 · H.264** with no warning, and it plays in Windows Media Player / QuickTime.
- [ ] Choosing MKV, MOV, H.265, WebM or GIF shows a notice; **Use MP4 (recommended)** puts it back.
- [ ] A saved MKV / MOV of an unedited recording is the same quality (no re-encode) and opens in VLC; H.265, WebM and GIF open in VLC (Windows Media Player may need an extra codec).
- [ ] The default can be changed in **Settings → Saving**.

## Settings window

- [ ] Open Settings: it has the window to itself, and each name at the top (Record … Updates) shows only its own settings; the window keeps its size. **Done** brings the start window back.
- [ ] With Settings open, start a recording with the shortcut and stop it: the start window is there again, not Settings. Close Screen Snap with Settings open and start it again: the same.

## Updates

- [ ] **First install:** install with the **Setup** file (the Portable file can't update itself). Settings → Updates shows the version number.
- [ ] **Check now:** says "You're up to date." when there is nothing newer.
- [ ] **App left open:** leave Screen Snap open while a newer build is published; within an hour (or as soon as you click back into its window after 15+ minutes) the update is found without pressing Check now.
- [ ] **A newer build exists:** after a few seconds the green dot appears on the Settings header and on its Updates button, and Settings → Updates shows "Downloading version X… N%"; when it is done the line says "Version X is ready to install." with a **Restart to update** button (no banner at the top of the panel). Click it: the app closes, a small “Updating Screen Snap” window appears while the installer works (clicking the shortcut meanwhile does no harm: no error message, no terminal), and it starts again by itself, with the video that was open, and Settings → Updates shows the new version. Your settings and any recordings waiting for review are still there. Windows shows one notice (click it: Screen Snap opens). With *Download and install updates automatically* switched off the line says "Version X is available." with **Update now**.
- [ ] **Not during a recording:** with the banner showing, start a recording; the app must not restart. Finish the recording, then restart works.
- [ ] **macOS (until the app is code-signed):** Settings → Updates says a new version is available and the button opens the download page; the update itself is installed by hand.

- [ ] **Tracks:** in the review window press **+ Video track** and **+ Audio track** (small buttons in the left column of the timeline). Add two or three videos, pictures and audio files: they go on the row that has room, or on a new one. Slide a piece up and down between rows and along a row (it snaps to the playhead and to other pieces). Try **Duplicate** (the copy appears on a row above and can be dragged before the original), the **hide / mute / lock** buttons on a row, and **Delete** versus **Shift+Delete**.
- [ ] **Speed and fades per piece:** click a piece, set its **Speed** (¼×–4×) and watch it get shorter or longer on the timeline; set **Fade in from** black/white/see-through and **Fade out to** a colour. Play it, then **Preview final video** and check the picture and the sound follow.
- [ ] **Folding:** click ▾ **Timeline** and ▾ **File name & save** — the picture should grow, Save / Split / Undo stay visible; click again to open them. Click *Preview final video* and start a save: nothing of the timeline, the camera window or the selected bars may show over those windows.
- [ ] **Volume / visibility over time:** add a song, then a voice (a recording or voice-over). Select the song, put the playhead where the voice starts and click **＋ Dip here** in *Volume over time*: the music should drop for a few seconds and come back (yellow line on its bar). Try **Fade out from here**, dragging points, and **Record while playing** (play, move the *Level* slider). Select the face camera bar and **＋ Dip here** under *Show over time*: just the picture fades away and returns. Play it, then save and check the music dips and the camera vanishes at the same moments.
- [ ] **Layout:** drag the bars between the picture, the timeline and the side panels on a small window; double-click a bar to reset it.
- [ ] **Keep editing:** save, then press **Keep editing** and change something, save again; **Finish** removes the recording and leaves your saved videos.
