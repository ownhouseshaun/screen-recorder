# The page of Screen Snap in the Microsoft Store

Everything here is typed or uploaded in Partner Center. `npm test` holds it against Microsoft's limits (Store Policies 7.20 and the documentation of December 2026).
The name has to be the one that was reserved.

## Short description

Record your screen, then let the app do the boring part: it takes out every "um", quiets the TV behind you, zooms in where you clicked and even writes the step-by-step guide. All on your own computer.

## Description

Screen Snap records your screen and makes a finished video of it. No timeline skills needed, nothing is uploaded, and no account is needed.

Good to know before you install: the optional helper "Ask AI" uses live generative AI from a service you choose, and needs your own account with that service. It is off until you switch it on. Everything else works without it. For transcripts the app downloads a speech model once (190 MB).

Try it first: for 15 days everything works, with nothing left out and no watermark. After that Screen Snap opens again when you have bought it. You pay once; it is not a subscription. Videos and pictures you have saved are yours and always stay in your own folders. Recordings you have not saved, and projects, stay on your computer, but you can only open them again after buying the app, so save the videos you want to keep before the 15 days are over.

RECORD
• The whole screen, a part of it, or one window, on any monitor
• Razor-sharp: every pixel of your screen, up to 4K and 120 frames a second
• Your microphone, the sound of the computer and your camera, each with its own switch
• Click a spot and press Z, and the video zooms in right there
• The app itself is never in your recording

EDIT WITHOUT BEING AN EDITOR
• The app writes down what you say. Take a word out of the text, and it is out of the video
• One button takes out every "um" and "uh", another shortens the long pauses
• One switch takes out the noise behind you: a fan, typing, even a TV
• Captions on the video, or as a file for YouTube
• Comments, arrows, numbered steps, a spotlight, and blur for what nobody may see
• Titles, music that goes quieter when you speak, backgrounds, and your own colours and fonts
• Cut, trim, freeze, speed up, and as many videos, pictures and sounds as you like. Undo brings everything back

FINISH
• MP4 that plays everywhere, and other formats when you need them
• An upright copy for TikTok, Reels and Shorts that follows your clicks
• A written step-by-step guide from your clicks, as PDF, Word or a web page
• Your projects are kept, so you can change something later

ALSO A SCREENSHOT TOOL
Take a picture of anything, draw arrows on it, and paste it straight into an e-mail or a chat.

PRIVATE
Your recordings stay on your computer. Transcripts, the removal of "ums" and the removal of noise all happen there too. We receive nothing: no videos, no usage data. There is no advertising.

EASY TO LEARN
A guide in the app shows every task on real pictures and lets you try it yourself. Nothing can go wrong there.

Screen Snap needs Windows 10 (version 2004 or newer) or Windows 11, and a processor with AVX2 (nearly every PC since 2013). It is in English; transcripts work in many languages, and "ums" are found best in English.

## Features (one per line)

Record the whole screen, a part of it, or one window
Sharp up to 4K and 120 frames a second
Microphone, computer sound and camera
Click and press Z to zoom in
Take out every "um" with one button
Remove background noise, even a TV
Cut the video by deleting words
Transcripts and captions, made on your own computer
Blur or hide private things
Comments, arrows, numbered steps and a spotlight
Titles, music, backgrounds and your own colours
Upright copy for TikTok, Reels and Shorts
Step-by-step guide as PDF, Word or web page
Screenshots with arrows, text and highlighter
Optional Ask AI (generative AI, with your own account): say what you want, see the plan, press Apply
New pictures made from your description, with your own OpenAI or OpenRouter account
Nothing is uploaded, no account needed

## Search terms (at most 7, one per line)

screen recorder
record screen with sound
video editor
screenshot
remove background noise
captions
step by step guide

## Pictures (in this order, with the words under them)

| File | Words |
| --- | --- |
| 1-record.png | Choose the whole screen, a part of it or one window, and press the red button |
| 2-ums.png | One button takes out every "um", from the sound and the picture |
| 3-noise.png | One switch quiets the TV, the fan and the typing behind you |
| 4-comments.png | Point something out with a comment, an arrow or numbered steps |
| 5-zoom.png | Zoom in on what matters |
| 6-captions.png | Captions, made on your own computer |
| 7-upright.png | An upright copy for TikTok, Reels and Shorts that follows your clicks |
| 8-guide.png | A step-by-step guide that writes itself from your clicks |
| 9-screenshot.png | Screenshots, with arrows and text |
| 10-how-to.png | A guide in the app shows every task and lets you try it |

## Properties

- **Category:** Photo & video
- **Does the app access, collect or transmit personal information?** Yes (the microphone and the camera can be used). Privacy policy: the text of [privacy-policy.md](privacy-policy.md) can be pasted as it is; a web page is not needed for the Store.
- **This product incorporates generative AI features:** yes, tick it (Ask AI).
- **This product allows users to make purchases, but does not use the Microsoft Store commerce system:** no, as long as nothing is sold inside the app.
- **Windows can include this product's data in automatic backups to OneDrive:** untick it (recordings are large and private).
- **System requirements:** 8 GB of memory recommended; microphone and camera optional.

## Restricted capability justification (runFullTrust)

Screen Snap is a desktop (Win32, Electron) application packaged with MSIX. It needs runFullTrust for its main function, recording the screen: it captures the screen with the Desktop Duplication API and GDI, runs the encoder that comes with it (FFmpeg) and the speech recogniser that comes with it (whisper.cpp) as child processes, captures the sound of the computer, and registers global shortcuts for starting and stopping a recording. While a recording is running it notes mouse clicks, to zoom in on them or to make a step of them in a written guide; every such use can be switched off in Settings. It installs no driver and no service, changes no Windows setting, and does not update itself: updates come from the Store.

## Notes for certification

No account or sign-in is needed. To try the main function: press the red button, wait a few seconds, press Stop on the small bar at the top of the screen; the editor opens. Press Save; the video is in Videos\Screen Snap. The button "? How to" at the top right shows every other function.

The recorder's own windows (the small bar, the countdown, the editor) are left out of recordings on purpose, so other screen recorders and remote-desktop tools may show them as black or not at all.

Ask AI (Settings, AI) is optional and off. It uses generative AI from a service the customer chooses, with the customer's own account key; the key is encrypted by Windows and sent to that service only. No part of the main function needs it. With an account at OpenAI or OpenRouter it can also make a new picture from a description, after a separate button is pressed. Under every answer there is a link to report it to us. Transcripts, removing "um" and removing background noise use small models that run on the computer itself.

The first transcript downloads a speech model (data, no program) from huggingface.co.
