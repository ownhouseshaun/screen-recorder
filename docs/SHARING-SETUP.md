# Turning on "Get a link"

The app puts a video in the person's **own** Google Drive or OneDrive. For that, Google and Microsoft each want to know the app once. The owner of Screen Snap
does this; people who use the app never see any of it. Until it is done, the button isn't in the app. One of the two is enough to begin with.

## Google Drive (about 10 minutes, free)

1. Open <https://console.cloud.google.com>, sign in, and make a **new project** called *Screen Snap*.
2. Search for **Google Drive API** at the top and press **Enable**.
3. Open **Google Auth Platform** and press **Get started**. App name *Screen Snap*, your email address, audience **External**, your email address again, and agree.
4. Under **Data access** choose **Add or remove scopes**, tick `…/auth/drive.file` (only files the app itself makes) and save.
5. Under **Clients** choose **Create client**, type **Desktop app**, name *Screen Snap*. Keep the **Client ID** and **Client secret** it shows.
6. Under **Audience** press **Publish app**.

## OneDrive (about 10 minutes, free)

1. Open <https://entra.microsoft.com> and sign in. (Microsoft may ask you to make a free Azure account first.)
2. **App registrations → New registration**. Name *Screen Snap*.
3. Who can use it: **Accounts in any organizational directory and personal Microsoft accounts**.
4. Redirect URI: choose **Public client/native** and type `http://localhost`. Press **Register**.
5. Keep the **Application (client) ID** it shows.
6. Under **API permissions** add, for **Microsoft Graph**, delegated: `Files.ReadWrite` and `offline_access`.

## Putting them in the app

In the GitHub repository: **Settings → Secrets and variables → Actions**.

| Kind | Name | Value |
| --- | --- | --- |
| Variable | `SHARE_GOOGLE_ID` | Google's Client ID |
| Secret | `SHARE_GOOGLE_SECRET` | Google's Client secret |
| Variable | `SHARE_MICROSOFT_ID` | Microsoft's Application (client) ID |

The next build has the button. Google's "secret" isn't really one for a desktop app (Google says so itself), but there is no reason to show it around.
