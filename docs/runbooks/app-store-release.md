# Finish the iOS release after Apple approves the app

Do these steps once Jeremy has released the approved app. Each change to production needs Shane's approval for that change.

1. Open `https://apps.apple.com/us/app/id6847700421`. It shows the app's page once the app is live, and returns 404 before that.
2. Announce the app on tiddly.me, in one pull request:
   - Add the App Store badge to `frontend/src/pages/LandingPage.tsx`, linked to the page in step 1.
   - Add an entry to `frontend/src/content/data/changelog.json` that includes the line "Built by Jeremy Kercheval". To tag the entry `ios`, first add `ios` to the `ChangelogTag` type and to `VALID_TAGS` in `frontend/src/content/data/changelog.ts`, and to `tagConfig` in `frontend/src/pages/changelog/Changelog.tsx`. The changelog fails to load when an entry has a tag that `VALID_TAGS` lacks.
   - Move "Mobile app" to the "Shipped" section of `frontend/src/content/data/roadmap.json`, and set its `date` to the release month, such as `2027-01`.
   - If the site says that the app is coming soon, replace that text with the App Store link.
3. Ask each TestFlight tester to open the old app, wait for it to sync, and then install the App Store version. The old app has a different bundle ID, so iOS installs the new app beside it, and edits that the old app has not synced do not reach the new one.
4. After every tester has installed the App Store version, remove the old app from Clerk. Google sign-in in the old app stops working once Clerk no longer lists it. In the Clerk dashboard, open Native applications on the Development instance and then on the Production instance. On each, delete the application whose bundle ID is not `me.tiddly.ios` and the mobile redirect URL that does not start with `me.tiddly.ios://`.

   Confirm that each instance lists only `me.tiddly.ios://callback`:

   ```sh
   clerk api --instance dev /redirect_urls < /dev/null | jq -r '.[].url'
   clerk api --instance prod /redirect_urls < /dev/null | jq -r '.[].url'
   ```

   Confirm that production's app association file lists one app. The command prints 2 before the removal and 1 after it:

   ```sh
   curl -s https://clerk.tiddly.me/.well-known/apple-app-site-association | jq '.webcredentials.apps | length'
   ```

5. Make the iOS repository public once all of the following are true:
   - Jeremy and Shane have agreed in writing who owns the app's code.
   - The iOS repository has a license. The Tiddly repository uses the Elastic License 2.0.
   - A secret scan of the full git history finds nothing.
   - The repository contains no Clerk instance or application IDs.
   - Shane and Jeremy have checked the Firebase configuration file and the planning documents in the iOS repository for anything that should stay private.
6. Decide whether version 1.1 adds either of the two things that 1.0 lacks:
   - Deleting an account does not revoke its Sign in with Apple authorization. The Delete account page tells the user how to remove it.
   - The app has no screen for accepting new terms. It needs one only if a change to the terms requires users to accept them again.
