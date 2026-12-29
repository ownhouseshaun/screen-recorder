# Publishing to the Microsoft Store

Read in December 2026: Store Policies 7.20, the publishing documentation, and what the Windows App Certification Kit says about the package.

Apps from the Store are signed by Microsoft, so nobody sees the "Windows protected your PC" warning. The Store also updates them.

## What the owner decides first

| Question | What is known |
| --- | --- |
| **Which account?** | *Decided on 29 December 2026:* **individual**. The app is made on the side, under the owner's own name. Microsoft's rule (policy 10.14 and the page about preparing an account): *individual* when publishing isn't related to one's business, trade or profession; *company* when it is, also for a freelancer, and when the name looks like that of a business. Whether money is asked doesn't matter. An individual account can't be changed into a company account later. Some individual developers report that they couldn't fill in payout and tax details, so that comes first (step 2). |
| **Which name?** | It has to be unique in the Store and free of advertising words. Partner Center says at once whether "Screen Snap" is free; a name can be reserved up to three months ahead. |
| **How do people pay?** | *Decided on 28 December 2026:* through Microsoft, once (no subscription), after a free trial. In **Pricing and availability**: choose the base price; **Free trial → Time-limited → 15 days** (there is only 1, 7, 15 or 30). The Store does the rest by itself: when the trial is over the app doesn't open any more, and Windows offers to buy it. Policy 10.8 wants people to be told beforehand that they can't get at their projects then: that is at the beginning of the description. Microsoft keeps 15 % and handles the payments. |
| **An address for help** | Shown in the Store, and needed for reports about answers of Ask AI (policy 11.16). It goes into `src/shared/support.ts`; as long as it is empty the app offers no way to report, and must not go to the Store with Ask AI. |
| **The public code and downloads** | Whoever looks for it can now download the app for free. The steps to change that, without breaking updates, are in [docs/GOING-PRIVATE.md](../docs/GOING-PRIVATE.md). |

## Steps in Partner Center

1. Open an **individual** account at <https://storedeveloper.microsoft.com> (with a personal Microsoft account; an identity document and a selfie).
2. **Account settings → Payout and tax profile:** can it be filled in? If not, nothing can be sold with this account: ask Microsoft before doing anything else. The tax form for the United States belongs to it; without it up to 30 % of what is sold there is held back.
3. **Apps and games → New product → MSIX or PWA app:** reserve the name.
4. **Product identity:** copy the three values, and add them in GitHub under **Settings → Secrets and variables → Actions → Variables**:

   | Variable | Value |
   | --- | --- |
   | `STORE_IDENTITY_NAME` | Package/Identity/Name |
   | `STORE_PUBLISHER` | Package/Identity/Publisher |
   | `STORE_PUBLISHER_DISPLAY_NAME` | Package/Properties/PublisherDisplayName |
   | `STORE_DISPLAY_NAME` | the name that was reserved |

   The next build then makes `screen-snap-microsoft-store`, the file to upload.
5. Fill in the submission with [listing.md](listing.md) (texts, features, search terms, pictures from [images](images), notes for certification, the reason for runFullTrust, the declarations) and [privacy-policy.md](privacy-policy.md) (the text can be pasted; a web page of one's own is not needed).
6. **Age ratings:** the questionnaire. Nothing in the app is objectionable; people can't share anything with each other in it; it uses the internet.
7. Submit. Microsoft looks at it for up to three working days and answers by e-mail.

## Before every submission

- The commit message `[store]` on `editor-v3` runs the **Store check**: the package is made, installed on a real Windows computer, used there, taken off again, and tested with Microsoft's own kit.
- `npm test` holds the texts and pictures against Microsoft's limits.
- Pictures again when the app looks different: `node tools/howto/store.cjs <folder of the lanes>` (see `tools/howto/README.md`).
