# From public to private

The code and the downloads are public on GitHub, and installed copies get their updates from there. Before the app is sold that has to end, without an installed copy losing its way to
updates. The owner agrees to every step before it is done.

**Found on 28 December 2026.** Copies on GitHub: none; stars: none; one visitor in two weeks. Nothing secret was ever in the code. 184 old installers (21 GB) can be downloaded.
`package.json` said MIT, so whoever took a copy before now may use that copy under the MIT licence; that can't be taken back.

| Step | What | When | Can it be undone? |
| --- | --- | --- | --- |
| 1a | Licence: "all rights reserved" instead of MIT (`LICENSE`, `package.json`) | done, 28 December 2026 | yes |
| 1b | The old installers are deleted: the owner deletes the release `latest-build` on GitHub (the next build makes it again, with the newest files only); the release `updates`, which installed copies read, stays as it is | the owner, any time | no |
| 2 | Tested on Windows: somebody who has the Setup version and installs the Store version keeps settings and projects | before the Store | - |
| 3 | A last update of the Setup version says that Screen Snap now comes from the Store | when it is in the Store | yes |
| 4 | The owner's computer moves to the Store version | after 3 | yes |
| 5 | The repository becomes private. The update page is closed with it | after 4 | yes |

**What changes after that.** Updates go through Microsoft's check (up to three working days) instead of 30 minutes. Tests on Windows are free for public code only: for private code GitHub asks
0.010 dollars a minute for Windows after the free minutes of the month; one update is about 150 minutes here, and more on the slower computers that private code gets.

**The other way,** not chosen: a second public place with nothing but the installer, so that updates stay as fast as now. The switch is there (`UPDATE_FEED_REPO` in `build.yml`), but whoever finds the
place has the app for free, unless it asks for a key, which would have to be built.
