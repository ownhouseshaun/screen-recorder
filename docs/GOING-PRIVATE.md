# From public to private

The code and the downloads are public on GitHub, and installed copies get their updates from there. Before the app is sold that has to end, without an installed copy losing its way to
updates. The owner agrees to every step before it is done.

**Found on 28 December 2026.** Copies on GitHub: none; stars: none; one visitor in two weeks. Nothing secret was ever in the code. 184 old installers (21 GB) can be downloaded.
`package.json` said MIT, so whoever took a copy before now may use that copy under the MIT licence; that can't be taken back.

**Decided by the owner on 30 December 2026:** all of this waits until the app is in the Store, deleting the old installers too. Nothing was deleted.

**Measured that day.** `latest-build` holds 206 files (24 GB, from 1.0.0 on); the app, its updates and the tests need none of the older ones. One release with all its tests takes about 250 Windows
minutes: about $2.50 for private code at $0.010 a minute, more on the slower computers private code gets, and GitHub's free use of the month comes off first. Two views of the page by one visitor in two
weeks, no copies (forks).

| Step | What | When | Can it be undone? |
| --- | --- | --- | --- |
| 1a | Licence: "all rights reserved" instead of MIT (`LICENSE`, `package.json`) | done, 28 December 2026 | yes |
| 1b | The old installers are deleted: the owner deletes the release `latest-build` on GitHub (the next build makes it again, with the newest files only); the release `updates`, which installed copies read, stays as it is | the owner, any time | no |
| 2 | Tested on Windows: somebody who has the Setup version and installs the Store version keeps settings and projects | done, 28 December 2026 | - |
| 3 | A last update of the Setup version says that Screen Snap now comes from the Store | when it is in the Store | yes |
| 4 | The owner's computer moves to the Store version | after 3 | yes |
| 5 | The repository becomes private. The update page is closed with it | after 4 | yes |

**What has to stay public.** FFmpeg is under the GPL: whoever has the app may have the source code of the FFmpeg in it. That is on the page `ffmpeg-9.0.2-1` of this repository
(`THIRD_PARTY_NOTICES.md` points there), and would be closed with it. The same goes for the program that finds the person in front of a camera (page `person-1`, `scripts/person.cjs`). So before step 5 those files get a small public place of their own, and
`scripts/ffmpeg.cjs`, `scripts/person.cjs`, `tools/person/README.txt` and the notices point to that.
Nothing of Screen Snap itself is in them.

**What changes after that.** Updates go through Microsoft's check (up to three working days) instead of 30 minutes. Tests on Windows are free for public code only: for private code GitHub asks
0.010 dollars a minute for Windows after the free minutes of the month; one update is about 150 minutes here, and more on the slower computers that private code gets.

**The other way,** not chosen: a second public place with nothing but the installer, so that updates stay as fast as now. The switch is there (`UPDATE_FEED_REPO` in `build.yml`), but whoever finds the
place has the app for free, unless it asks for a key, which would have to be built.

## What step 2 showed

`test/e2e/store-switch.cjs` (`[store] [switch]` in the commit message), on two Windows computers, 46 of 46 on each: from the published 1.1.259, and from the version of this branch.

- Settings, projects, a recording that wasn't saved yet, the speech model and the locked key are all there in the Store version, can be changed and deleted, and stay so after opening it
  again, going back to the old version for a moment, taking the old version off, and an update of the Store version.
- When `%APPDATA%\Screen Snap` exists already, Windows lets the Store version work in it, new files too. Only on a computer that never had the Setup version are its files kept apart
  (`%LOCALAPPDATA%\Packages\...`), and there Windows deletes them, projects included, when the app is taken off. Saved videos stay in either case.
- Both versions are never open together: whichever is open comes to the front. So while the old one is open, the Store version's tile brings up the **old** one.
- Taking the old version off closes every `Screen Snap.exe`, the Store version too. The words of step 3 have to say: finish your recording, close Screen Snap, take the old one off, then open
  the new one.
- Not tested: Windows 10, and a download from the real Store (the package was signed for the test computer).
