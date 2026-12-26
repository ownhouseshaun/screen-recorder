# A link to share, through the person's own Google Drive or OneDrive

Last step of the list the owner agreed to: share links "via the customer's own Google Drive / OneDrive", so there is no server of ours, no cost and no copy of
anybody's video in our hands.

- After saving a video (also the upright one) there is **Get a link**. The first time the person chooses Google Drive or OneDrive and signs in, in their own browser.
- The video goes straight from the computer to a folder *Screen Snap* in their own storage; anyone with the link can watch it. The link is copied and shown.
  *Stop sharing* takes the link back (the file stays), *Delete it there* removes the file.
- Signing in is OAuth 2 for desktop apps: the answer comes back to an address on this computer (127.0.0.1) that is only open for that moment, with PKCE and a state.
  The app never sees a password. What it may do is as little as each service offers: Google `drive.file` (only files the app itself made), Microsoft `Files.ReadWrite`.
- What it keeps is a key to renew the sign-in, locked by the operating system, never in settings.json, never handed to a page. *Disconnect* forgets it (and tells Google).
- Uploads go in pieces, go on after a hiccup of the internet, can be cancelled, and a cancelled one leaves nothing behind.
- A company can forbid links for everyone. Then the link is for people in the company, and the app says so.
- The app needs to be registered once with Google and once with Microsoft, by the owner. Without the two registrations in the build the buttons are not there at all.
- Decided here: no list of everything that was ever shared (it is in their own Drive), no passwords or end dates on links.
