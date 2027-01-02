# Take the iOS app through App Review

Apple's reviewer signs in to the app with a demo account, on a device that has never signed in to Tiddly. Clerk emails a code when someone signs in with a password on a new device, and the reviewer cannot read that email. Clerk's App review account setting skips the code for one user, so each demo account has it turned on and every other user still gets the code.

The app also shows the FAQ, known issues, terms and privacy policy that tiddly.me serves at that moment, so a change to the website changes what the reviewer reads.

Each change to production needs Shane's approval for that change. Jeremy builds the app and submits it.

## Set up once

1. Declare the EU trader status in App Store Connect, under Business, Agreements, Compliance, Digital Services Act. Apple requires the declaration before a new app can be submitted, including an app that is not distributed in the EU.
2. Create two demo accounts on tiddly.me, each with an email address and a long random password. Use addresses whose mail Shane can read, because Clerk emails a code during sign-up. Production has Clerk's Test mode off, so a `+clerk_test` address does not skip that code there. Add sample content that contains nobody's real data: a few bookmarks to public pages, a note, a prompt template, some tags and one shared item.
3. Turn on App review account for both accounts. In the Clerk dashboard, select the Production instance, open the user, select the Settings tab, and turn on "App review account" under User permissions. [Clerk's app review guide](https://clerk.com/docs/ios/guides/development/deployment/app-review) describes the setting.
4. Give the email addresses and passwords to Jeremy through a password manager. He enters them in App Store Connect. **Never write the addresses or the passwords in this repository.** Anyone who has an address can lock the account by entering wrong passwords.
5. Test the deletion that a reviewer will try. In a private browser window, sign in to one demo account and delete it at `https://tiddly.me/app/delete-account`. Submitting the form deletes the account at once. Clerk can ask the user to prove who they are again first, and the App review account setting does not change which proofs Clerk accepts. **If Clerk asks for anything other than the password, stop**, because the reviewer could not complete the deletion. Afterwards, sign up again with the same email address and password, add the sample content, and turn on App review account for the new account.

## Before every submission

Do these steps before the first submission, before a resubmission after a rejection, and before each app update.

1. Ask Jeremy to confirm each of the following for the build he is about to submit, and to record the date and the build number in the release checklist in the iOS repository:
   - Analytics is off until the user agrees to it at first launch. A toggle in Settings turns it off again and clears the analytics data on the device.
   - A network capture shows no Firebase traffic before the user agrees.
   - The app does not include the Crashlytics SDK.
   - The App Privacy answers in App Store Connect match what the Firebase SDK collects.
   - The app shows no pricing, Pro, upgrade or AI features.
   - Delete Account opens `https://tiddly.me/app/delete-account` in the default browser, and the app then offers "Clear this phone and sign out".
   - A relative link such as `/privacy` in the terms, the privacy policy or the FAQ opens that page on tiddly.me.
   - The app hides each FAQ entry that has a `platforms` list without `ios`.
   - The "Last Updated" dates on the terms and the privacy policy come from `GET /consent/versions`.
   - A network capture shows that the app sends `If-None-Match` when it refreshes cached content.
   - The app has no code that handles an HTTP 451 response.
   - The release build does not contain the debug sample data (`mock_*.json`).
2. Read the notes that Jeremy wrote for Apple's reviewer in App Store Connect. They must say all of the following:
   - The app is free, has no purchases and is available only in the US. Every account has Pro at no charge during the beta.
   - The reviewer may delete one of the two demo accounts, and which one.
   - Delete Account opens the deletion page, `https://tiddly.me/app/delete-account`, in the browser.
   - Anyone who has the link can open a public share page. A share link opens in the browser, never in the app.
   - A Tiddly file is an item that one person sends directly to another, for example by AirDrop. It has no public URL, and opening it saves the item to the recipient's account.
   - Every shared page has a "Report this page" link, reports go to `support@tiddly.me`, and Tiddly deletes an account that abuses sharing a second time. Apple's guideline 1.2 asks how an app handles reports and abusive users.

   The notes must not say that an abuser is banned or blocked from signing up again, because Clerk's free plan, which Tiddly uses, has neither a blocklist nor user bans.
3. Check the text that the app loads from tiddly.me. Run these commands from the root of a checkout of the latest `main`.

   Compare the four live files with `main`. The command prints nothing when all four match:

   ```sh
   for f in data/faq.json data/known-issues.json prose/terms.md prose/privacy.md; do
     curl -s "https://tiddly.me/$f" | cmp -s - "frontend/src/content/$f" || echo "$f differs"
   done
   ```

   List the FAQ entries that the app hides. The output must include "How do I delete my account?" and every entry about pricing, subscription tiers, Tiddly's AI features, MCP or Skills:

   ```sh
   curl -s https://tiddly.me/data/faq.json | jq -r '.. | objects | select(has("question") and .platforms != null and (.platforms | index("ios") | not)) | .question'
   ```

   List the entries that the app shows and that mention pricing, AI or account deletion:

   ```sh
   curl -s https://tiddly.me/data/faq.json | jq -r '.. | objects | select(has("question") and (.platforms == null or (.platforms | index("ios")))) | select((.question + " " + .answer) | test("\\bPro\\b|\\bAI\\b|pricing|upgrade|tier|suggestion|delete my account"; "i")) | .question'
   ```

   Two entries are expected: "How do I delete my account from the iOS app?" and "What are prompt templates with variables?", which says that an AI agent fills in a template's variables. **If the first is missing, do not submit.** Read any other entry in the output. If it describes pricing, tiers or Tiddly's AI features, tag it `"platforms": ["web"]` in `frontend/src/content/data/faq.json` and deploy before submitting.

   Confirm that the two dates the API returns equal the constants in `backend/src/core/policy_versions.py`:

   ```sh
   curl -s https://api.tiddly.me/consent/versions
   ```

4. Sign in to both demo accounts in a new private browser window, and in the app on a device with a fresh install. No sign-in may ask for an emailed code. If a reviewer deleted an account, sign up again with the same email address and password, add the sample content, and turn on App review account for it. The new account is a new Clerk user, which has the setting off.
5. Tell Jeremy to submit the build with manual release selected, so that the app goes live only when he releases it.

## After Apple's decision

If Apple rejects the build, fix what Apple reported and repeat [Before every submission](#before-every-submission). If Apple approves it, continue with [Finish the iOS release after Apple approves the app](app-store-release.md).

Keep both demo accounts, their passwords and the App review account setting, because Apple reviews every update.
