# Keep one account's data out of another account's session in the web app

> **How to read this plan.** Agents wrote and reviewed this plan. A person approved the direction and the decisions raised to them, not each detail. The agents settled the rest. Treat the details as working assumptions: challenge one when you find new evidence, as described under working assumptions, and don't treat it as settled because it is written here.

**Status**: Reviewed and approved to build. No code is written.
**Date**: 2026-12-08
**Scope**: `frontend/` and the docs that describe it. No backend, CLI, Chrome extension, or MCP server change.
**Branch**: the remote branch `web-account-isolation`, based on `origin/delete-account-page` at `cd8b31b`. The local branch in the working checkout has a different name, so every push is `git push origin HEAD:refs/heads/web-account-isolation`. The pull request opens after the Delete account page's pull request (`delete-account-page`) has merged to `main`.

## The problem and the fix

Tiddly's web app keeps one account's data in three places and checks the owner in none of them: API requests that are waiting to be sent, the memory of the loaded page, and the browser's `localStorage`.

A person meets it like this. Account A has a note open and A's Clerk session expires, so the app shows its "Your session expired" dialog on top of A's editor. If account B signs in through that dialog:

- A save of A's that was waiting for sign-in is sent with B's token, and A's note is created in B's account.
- A's editor stays on screen, and its Save button now writes to B's account.
- B sees A's cached lists, tags, filters, and sidebar until each is fetched again.

Separately, after any sign-out, the next account to sign in on that browser is offered A's unsaved draft, and can use and display A's stored AI provider API key.

The fix gives the web app an account boundary in each of the three places:

1. **Requests.** Each loaded page belongs to the first account that signs in on it. The API client refuses to send an authenticated request with any other account's token. This covers every request to Tiddly's API made through the `api` client. Clerk's own requests, such as sign-in and token refresh, do not pass through that client.
2. **The running page.** When a different account signs in on a page, the app shows a screen with no account data and loads a new page for that account. Sign-out also ends the page. The same account signing back in keeps today's behavior: the editor stays and the waiting save is sent. Two things the browser can hand to a later page in the same tab are covered too: a note or prompt kept in a history entry is read only by the account that wrote it, and a page the browser kept in memory for the Back button is reloaded, not resumed.
3. **Browser storage.** Drafts and AI provider keys are stored under the account's user ID and are read only for that account.

## Before you start

**The base.** This checkout holds the plan's commits and a merge of `cd8b31b`, with one uncommitted file, `frontend/src/components/SessionExpiredDialog.test.tsx`. `cd8b31b` was the head of `origin/delete-account-page` when this checkout merged it on the evening of 2026-12-08. That branch is still moving: it gained another commit within the hour. Another checkout of this repository, on the `delete-account-page` branch, belongs to other agents: you may read it and must never write in it. Your brief gives its path.

Do this first:

1. Run `git ls-remote origin delete-account-page`. If the head is not `cd8b31b`, merge the remote's latest into this branch with the uncommitted test file in place.
2. Run the five test files below and confirm that exactly the three tests named in the next paragraph fail. At the merge of `cd8b31b` the result was 3 failed and 82 passed. This plan's author ran it.

   ```sh
   cd frontend && npx vitest run src/components/SessionExpiredDialog.test.tsx src/components/ProtectedRoute.test.tsx src/components/AuthProvider.test.tsx src/services/api.test.ts src/stores/sessionExpiryStore.test.ts
   ```
3. If the head moved, reread `utils/accountDeletedTeardown.ts`, `utils/accountDeletionAttempt.ts`, and `pages/DeleteAccountPage.tsx` before changing them. This plan describes all code as it is at `cd8b31b`.

**The three failing tests.** `SessionExpiredDialog.test.tsx` has three uncommitted tests. Milestone 1 makes them pass. Do not remove, skip, or weaken them, and commit the file with Milestone 1. You may add setup or cleanup to that file, and this plan needs none there:

- `does not submit a parked note save under a different account after re-auth`
- `does not expose an unsaved editor from the previous account after an external sign-in`
- `does not retry a late 401 under the new account before parking`

**Prerequisites the user has not supplied yet.** The browser runs in each milestone need all of these. Ask for them before the first browser run, not at the end.

- A root `.env` for the development Clerk instance with `VITE_CLERK_PUBLISHABLE_KEY`, `CLERK_FRONTEND_API`, `CLERK_AUTHORIZED_PARTIES`, and `CORS_ORIGINS` set, `VITE_DEV_MODE` off, `CLERK_JIT_CREATE_ENABLED` on, and `DATABASE_URL` pointing at a local database. Never print the file or any value in it.
- Four disposable accounts in the development Clerk instance: A and B, and two that the deletion scenarios use up, one in each milestone. Each needs a sign-in method you can complete. The second deletion account can be the one that Milestone 1's sign-up scenario creates. Creating an account is a write to a shared system, so the user creates them or approves your creating them first.
- You may be able to create the accounts yourself with Clerk's test email addresses. Clerk's documentation says that every development instance has test mode on by default, that any address with the `+clerk_test` subaddress is then a test address to which Clerk sends no email, and that the verification code for it is `424242` ([Clerk: test emails and phones](https://clerk.com/docs/guides/development/testing/test-emails-and-phones), read 2026-12-08). The development instance's committed configuration fits that: `clerk/config.dev.json` has public sign-up, sign-in by email code, and `block_email_subaddresses` off. Two things were not checked: whether test mode is still on in this instance, because that file has no key for it, and whether the instance's bot protection (`captcha_enabled` is true) stops a sign-up made through the browser tool.
- A way to end A's session while A's page is open. Revoking the session in the Clerk Dashboard is a write to a shared system, so the user does it or approves the exact action first.
- For the AI key scenario in Milestone 2, the accounts that store a key need a tier that shows the key field. `SettingsAI.tsx` shows it only when `useAIAvailability()` reports AI as available, which today means the Pro tier. Set the tier in the local database only.
- For the dev-mode scenario in Milestone 2, two runs of the app in dev mode: one with `VITE_DEV_MODE=true`, which `AGENTS.md` describes, and one with `VITE_DEV_MODE` off and the Clerk publishable key empty. Neither needs a Clerk account. Restore the settings for real sign-in before any other scenario.

## Open decisions

None are open. Shane's answers are items 5 to 14 under "Decided".

## Decided

Who decided each item is marked. Items decided by Shane or the orchestrator are not changed by this plan. New evidence against one goes in the milestone report and waits for an answer.

**Shane, 2026-12-08:**

1. **All three parts are built now, in one pull request.** Reason: a problem is fixed at its cause when it is found, and no part is left for a later pull request that may not happen.
2. **Drafts and AI keys that are already stored in browsers, with no recorded owner, go to whichever account is signed in when the updated app first loads.** Reason: for a browser that one account uses, which is nearly every browser, that account is the correct owner, and nobody has to enter an AI key again. For a shared browser, it gives that account nothing it cannot already see today. The builder's investigation recommended not reading those entries at all. The decision stands, and the investigation's technical points are built in as constraints (Milestone 2, step 4).
3. **The "Your session expired" dialog names the account whose session ended and says that signing in with a different account closes the page without saving.** No message is shown after the page reloads. Reason: the person reads the line in time to sign in as the right account.
4. **The work is planned as two milestones, each reviewed separately, before any code is written.**
5. **The "Your session expired" dialog and the three neutral screens use the wording in Milestone 1, step 8.** The dialog's last sentence is "If you sign in with a different account, this page closes and the pending save is not sent." The version that ended "this page closes without saving" was not chosen.
6. **The Delete account page's message to a newly active account is dropped.** When another account becomes active during a deletion, the page closes and nothing about the deletion is shown to that account. The base branch already removed the message at `cd8b31b` (Milestone 1, step 9), so this plan removes nothing for it. Carrying the message into the new account's page was not chosen.
7. **Settings and the docs say that a stored AI key stays in the browser after sign-out.** The sentence in Milestone 2, step 7 is approved as worded and goes into `SettingsAI.tsx` and `frontend/src/content/prose/ai-features.md`.
8. **This fix gets no entry in `frontend/src/content/data/changelog.json`.**
9. **Log out signs out at once, and each editor with unsaved changes writes its draft first.** Log out does not ask for confirmation when an editor has unsaved changes.
10. **Nothing carries a deliberate sign-out into the next page.** After a sign-out, Back to an app URL shows what any signed-out visitor to that URL sees, which is the landing page with the sign-in prompt open. Storing the `deliberateLogout` flag so that Back shows the plain landing page, as it does today, was not chosen.
11. **The sign-out screen offers "Go to the home page" only after Clerk's sign-out settles.** When it has not settled after 10 seconds, the screen adds "Sign-out is taking longer than expected and has not been confirmed. You may still be signed in on this browser." and a "Leave anyway" link. Milestone 1, step 8 has the screen's states.
12. **The draft key in `Note.tsx` and `Prompt.tsx` is fixed in this pull request, as its own commit with its own review.** Milestone 1, step 11.
13. **The browser run may copy `.env` from the base branch's checkout into the builder's worktree, without printing its values, and may create four throwaway accounts on the development Clerk instance with Clerk `+clerk_test` email addresses.** The builder ends a session by signing out in a second tab or by clearing its own browser's Clerk cookies. Nothing is changed in the Clerk Dashboard.
14. **Shane runs browser scenario 8 in Safari himself, after the builder's Chrome run passes.**

**Orchestrator:**

1. **One owner per loaded page is the primary rule.** The page records the Clerk user ID it first signs in as, and the API client refuses to send any authenticated request whose token's subject is not that owner. Reason: a check per request cannot cover a write that has not become a request yet, such as a react-query mutation paused offline or the sidebar's delayed save, and the page-owner check can. The per-request sender stamp (`_senderUserId`) stays for what it is used for now, the handling of late responses during account deletion.
2. **When a different account signs in on an owned page, the app shows a neutral screen and then loads the document again for the new account.** A's editor and lists are never rendered under B, not even for one render. Reason: a full document load cannot miss a store, and a list of reset calls goes out of date whenever someone adds a store.
3. **When the same account signs back in, nothing changes from today.** The editor stays and held requests are sent. Accounts are compared by Clerk user ID, not by email, session ID, or token.
4. **Account data in `localStorage` is stored under the account's user ID.** The Chrome extension's `cache-ownership.js` is followed where it fits.
5. **A stored AI key is not removed at sign-out.** It stays in the browser under its owner's ID and is not read for any other account. Reason: removing it would make people enter the key at every sign-in.
6. **The Delete account page's flows keep working while the deleting account is the only account on the page.** When another account takes the page over, the page closes like any other page. A's recovery screen for a deletion that could not be confirmed ends there: nothing is carried into the new account's page, and A finds out what happened by signing in again. Account deletion removes only the deleted account's drafts and AI configuration, and it removes them wherever a page holds the confirmation, including after another account has taken the page over. Reason: removing one account's keys cannot touch another account's, so it needs no takeover check. Decision 18 covers the shared reading-mode memory.
7. **Milestone 1 is requests and the running page, including the guard on navigation state. Milestone 2 is browser storage.** Each leaves the app working and `make frontend-verify` passing. Reason for the guard's place: `NoteDetail` and `PromptDetail` render a note or prompt from a history entry without fetching it, so Milestone 1's outcome would be false without the guard.
8. **An unowned draft that appears after the claim goes to the claimant, and no other account reads or deletes any unowned entry.** The claimant is the one account that received this browser's unowned entries (Milestone 2, step 4). Reason: it follows the reason Shane gave for his decision 2, since code from before this change shows the same entry to every account today, and the alternative deletes a person's own draft. Decision 17 covers an AI configuration that appears after the claim.
9. **The claim records its claimant before any entry moves, moves one key at a time, and uses no lock.** Reason: Clerk allows one signed-in account per browser, so two tabs that claim at the same moment are in nearly every case signed in as the same account. `localStorage` has no lock, so the claim is not exclusive and can lose a write. Milestone 2, step 4 says which.
10. **An owned page is never resumed from the browser's back/forward cache.** It covers itself when the browser sets it aside and reloads when it comes back. The cover is a CSS rule on the document, so it also hides what is added to the page afterward. Reason: a reload has no check that can fail or answer late. The cost is a full page load when the owner leaves for another site in the same tab and presses Back. That path is uncommon because bookmark links open in a new tab.
11. **A stored per-filter choice is read, written, and reset only when the filter exists for the current account.** The preference stores stay shared between accounts, and the filter and collection IDs in them stay in the browser after an account is deleted, as they do today.
12. **The AI key header stays on a request that is sent with no session.** Reason: removing it would turn the replayed request into a call on the platform's key. No other account is involved, because Tiddly's API rejects the request at authentication and a closed page sends nothing.
13. **The request gate is installed for the life of the document and does not depend on a mounted `AuthProvider`.** When no provider has registered a way to get a token, the gate refuses every request in production mode. Milestone 1, step 2 has the one case in which a request that had already passed the gate's checks is still dispatched. Reason: Axios keeps running a response handler after its interceptor is removed, so a retry issued while `AuthProvider` is unmounted would otherwise leave with a token that nothing checked (item 24 under "What the code does today"). The gate adds no check inside the Axios adapter: a request that passed the interceptor's checks and is dispatched after the page has closed carries the owner's token and left a page that was open when it was checked, which is the same as a request sent just before the page closed, and the closed page rejects its response.
14. **When a page closes, every open editor with unsaved changes writes its draft first, under the page owner's key.** This applies to all three reasons a page closes, and never to an editor that unmounts on an open page. Reason: a closing page unmounts or reloads the editor without asking, and a page the browser kept in memory would otherwise have resumed with the text intact.
15. **The page an account change loads is always `/app/content`.** That includes a sign-in that was going somewhere else, such as "Sign in to save" on a public shared page. Reason: the old URL can name A's item, and a destination taken from the sign-in would make what B's new page loads depend on the order of Clerk's navigation and the boundary's render. The cost is in Milestone 1's limitations.
16. **Nobody who runs dev mode by setting `VITE_DEV_MODE=true` loses stored keys or drafts through this change.** The claim of Milestone 2 runs for `dev-user` in that case only. A build that is in dev mode only because its Clerk publishable key is missing records `dev-user` as the page owner and claims nothing. Reasons: the public landing page offers dev mode as the way to self-host without Clerk, and `dev-user` is the only account such a browser has. A deployment that loses its Clerk key also runs in dev mode (`README_DEPLOY.md` says so), and a claim there would move each visitor's unowned entries under `dev-user`, after which no real account could claim them.
17. **An unowned AI configuration that appears after the claim never replaces a configuration the claimant already has stored, and one with no key and no model clears the claimant's keys.** The claimant adopts it only when it has none stored. Reason: a stored AI configuration carries no time, so the claim cannot tell an older one from a newer one. The two results to prevent are an older key replacing a key the person stored later, and a key the person cleared coming back. The cost is in Milestone 2's limitations.
18. **The reading-mode memory stays shared between accounts, at its current key, with today's behavior.** `tiddly:reading-mode` holds item IDs and the time each was last used in reading mode, and nothing else. Reason: item IDs do not collide between accounts, so one account's entries never change what another account sees, and decision 11 leaves filter and collection IDs shared for the same reason. Account deletion keeps doing what it does today: the teardown removes the whole entry for the browser, for every account that used it.
19. **A page is not covered from a Clerk listener, and a page that is already closed is not covered again.** The previous account's page, which was already on screen, stays visible from Clerk's switch until React's next render, normally a few milliseconds. Reason: that render replaces the page with the neutral screen, and in the window before it the request gate already refuses the new account's token, because it compares each token with an owner held outside React. A cover on a closed page adds nothing, because the neutral screen is already showing, and on a page that is signing out its reload would skip the wait for Clerk's sign-out.

**This plan (overridable).** Each rests on the code read described under "What the code does today".

- **P1. The page's state lasts as long as the document.** It is kept at module level, and only the test setup resets it. Reason: `AuthProvider` can unmount and mount again inside one document, after a route error for example, and a state kept in the provider would then accept another account as the first owner of a document that still holds A's data. Making recovery from a route error load a new document was the alternative. It covers only the ways of remounting that someone has thought of.
- **P2. The gate is in the request interceptor, and both interceptors are added once, when `services/api.tsx` loads.** `setupAuthInterceptor` keeps its name and its arguments and becomes the provider's registration of how to get a token (Milestone 1, step 2). The response handler gains only what that step lists. The existing `_senderUserId` and `deletingUserId` logic is not touched.
- **P3. Sign-out loads a new document at once.** It does not wait for the next sign-in. Reasons and the alternative are in Milestone 1, step 4.
- **P4. Closing or reloading a page leaves `history.state` as it is.** React Router keeps its position in the tab's history in that object, next to the app's payload, and a page that cleared the object made React Router report a Back as six steps forward (Milestone 1, step 6). The orchestrator allowed two ways to keep the position: remove only the app's payload, or leave the whole object. Leaving it needs no code, and the owner stamp (P6) already keeps another account from reading the payload. It also keeps `returnTo` and a create page's pre-filled fields for the owner when a set-aside page reloads.
- **P5. Nothing carries a deliberate sign-out into the next page.** The in-memory `deliberateLogout` flag stays as it is and ends with the document. After a sign-out, Back to an app URL shows what any signed-out visitor to that URL sees, and no item of another account loads for whoever signs in there. Shane decided this (his decision 10), so it is not overridable like the other items in this list.
- **P6. Navigation state is stamped with the page owner and read through one hook.** Milestone 1, step 5.
- **P7. Only drafts and the AI configuration are account data.** Layout preferences stay shared between accounts, and so does the reading-mode memory (orchestrator decision 18). Milestone 2, step 1 has the full table and the reason.
- **P8. Unowned entries are moved, not copied, and an old key is emptied only after its entry is stored under the claimant.** Milestone 2, step 4.
- **P9. The dialog's label is the owner's primary email, held in page memory only.** With no email, the dialog uses wording that names no account.
- **P10. In dev mode the page owner is the constant `dev-user`, recorded by `main.tsx` before the first render.** There is no Clerk and no token, and on an open page the API client checks nothing, as today. `main.tsx` records the owner through the same function the boundary uses, so in Milestone 2 a dev-mode page has account storage like any account, and it claims unowned entries when dev mode was set with `VITE_DEV_MODE=true` (orchestrator decision 16). The page-state module, the account storage module, and the AI store do not read `config`, because the test setup loads the first of them (Milestone 1, step 1).
- **P11. A closed page never asks "Leave site?".** The editors' `beforeunload` handlers skip the prompt on a closed page, as they already do while the document is replaced after an account deletion.

## Working assumptions

Everything under "Decided" and every step below is a working assumption with its reason. Challenge one only with new evidence: something in the code, a test result, or an outside requirement that this plan did not have, and that makes the assumption wrong or forces a workaround. Report what you found, why it matters, and what you would do instead, and wait for an answer before departing from the plan. Do not challenge one over a preference, and do not quietly build around one.

Three rules apply to every step:

- **Tests come before the code they cover**, using your `my-tdd` skill. A new test counts only after you have seen it fail for the right reason.
- **Never delete, skip, or weaken an existing test to make the suite pass.** Each milestone names the existing tests it expects to change and how. If any other existing test's expectation contradicts this plan, stop and report it with the test's name.
- **Commit and push only after the milestone has been reviewed and the user approves.** Stop at the end of each milestone.

## Terms

- **Page**: one loaded document, from the browser loading `index.html` until it loads another document or the tab closes. Navigation inside the app through React Router stays on the same page, so Zustand stores, the React Query cache, and component state all survive it. A reload or `window.location.replace` to another URL starts a new page with empty memory.
- **Page owner**: the Clerk user ID that a page first signed in as. A page has no owner until someone signs in on it, and it keeps its owner for as long as the document lives.
- **Closed page**: a page that has stopped working for every account. The request gate refuses its requests and rejects its responses, it renders no account data, and it is on its way to being replaced by a new page. Milestone 1, step 2 has the one case in which a request that had already passed the gate's checks is still dispatched. Closing is permanent. A page closes for one of three reasons: the account changed, the owner signed out, or the browser set the page aside in its back/forward cache.
- **Neutral screen**: a full-page message with no account data, shown on a closed page until the new page loads.
- **Exit**: the routine that replaces a closed page with a new document. Its destination depends on the reason the page closed.
- **Held request**: an API request that got a 401 with no session to refresh from and is waiting in `sessionExpiryStore.pending` to be sent again after sign-in. The code calls this "parked".
- **Request gate**: the check in the API client's request interceptor that enforces the page-owner rule. It is installed for the life of the document.
- **Registration**: the three functions a mounted `AuthProvider` gives the API client through `setupAuthInterceptor`: how to get a token, what to do when an account is deleted, and how to read the active user ID. With no registration the gate refuses every request in production mode. Milestone 1, step 2 has the one case in which a request that had already passed the gate's checks is still dispatched.
- **Account storage**: the `localStorage` keys that hold one account's data, all under the prefix `tiddly:u:<userId>:`. Milestone 2.
- **Unowned entry**: a draft or an AI configuration stored under a key from before this change, with no account in the key.
- **Claimant**: the one account, recorded in a marker key, that receives a browser's unowned entries. Milestone 2.

## What the code does today

Each item says whether it was read or run. "Read" means this plan's author read the code at `cd8b31b` unless the item names another source. Most items were first read one commit earlier, at `5f4d8fc`. `cd8b31b` changes six files and no others, and every statement about those six was checked again: `AuthProvider.tsx`, `DeleteAccountPage.tsx`, `accountDeletionAttempt.ts`, `App.test.tsx`, `AuthProvider.test.tsx`, and `DeleteAccountPage.test.tsx`. "Ran" means this plan's author ran it.

1. **The API client attaches whichever token Clerk returns now.** In `setupAuthInterceptor` (`services/api.tsx`) the request interceptor calls `getToken()` on every pass and stamps `_senderUserId` from that token's `sub`. On a 401 it fetches a fresh token with `skipCache: true` and retries with it, without comparing its subject to the request's sender. With no session it holds the request, and the held retry runs `delete requestConfig.headers?.Authorization` and calls `api.request` again. Read. The three failing tests show the result, and were run: a held save and a late 401 are both sent again with B's token.
2. **After its token refresh, the 401 handler rechecks only the deletion hold.** It then retries or holds whatever the page's state has become. A refresh that starts before A signs back in and returns no token afterward holds the request after `resumeAll()` has already run, so nothing sends it. Read.
3. **The held queue does not remember who sent a request.** `parkRequest` takes the sender only to check the deletion hold. `resumeAll` sends everything. Read.
4. **The dialog resumes on any sign-in.** `SessionExpiryGuardInner` compares `isSignedIn` before and after, as booleans, and calls `resumeAll()`. Read.
5. **The interceptors are installed in a passive effect and removed when `AuthProvider` unmounts.** `AuthInterceptorSetup` calls `setupAuthInterceptor` in `useEffect`, and the effect's cleanup ejects both interceptors. React runs a child's passive effects before its parent's, so a request sent from a child's first effect leaves before either interceptor exists. Read.
6. **Clerk registers the router functions once.** The comment on `routerPush` and `routerReplace` in `AuthProvider.tsx` says clerk-js keeps the functions it was given at initialization. Read. Clerk's browser code is loaded from a CDN and is not in `node_modules`, so this was not confirmed in Clerk's source.
7. **`ProtectedRoute` keeps the page mounted through a mid-use sign-out and after whoever signs in next.** While `useAuthStatus()` reports loading, `ProtectedRoute` replaces its outlet with a spinner labeled "Authenticating...", and `LandingPage` shows a spinner too. Read.
8. **Sign-out stays on the same page, and does not ask about unsaved changes.** `logout()` resets deletion feedback (item 14), clears the React Query cache, rejects held requests, sets `deliberateLogout`, and calls `clerk.signOut({ redirectUrl: window.location.origin })`. It checks nothing first. Clerk's redirect goes through the router functions, which call React Router's `navigate`. No Zustand store is reset. Read. `deliberateLogout` is a boolean in `sessionExpiryStore`, in memory only, and `SessionExpiredDialog.tsx` clears it at the next sign-in. While it is set, `ProtectedRoute` does not treat the signed-out state as an expired session, and it sends a signed-out visit to an app URL to `/` with `replace`, where it would otherwise send it to `/?returnTo=<that URL>` with the state that opens the sign-in prompt. `LandingPage` does not open the sign-in prompt while the flag is set, and replaces an entry that has a `returnTo` or that state with `/`. So today, Back to an app URL after a sign-out shows the plain landing page, until the next sign-in or the next document load. Read. Clerk's `signOut` ends the session with `await this.client.removeSessions()`, then reports its loading state and calls its `navigate` in the same synchronous run, and reports "signed out" after that. Read in clerk-js 5.128.3, the version the builder's investigation cites. The app loads clerk-js from Clerk's CDN, so the running version can differ. With that order, `ProtectedRoute` replaces a dirty editor with its spinner while Clerk reports loading and redirects to `/` once Clerk reports signed out, so the person is not asked and cannot stay. Whether the editor's "You have unsaved changes" dialog shows for a moment in between was not run.
9. **Work can start after the account changes, with no earlier request to compare against.** The sidebar sends `PUT /settings/sidebar` 300 ms after a reorder and cancels that timer only on unmount (`components/sidebar/Sidebar.tsx`). Read. A react-query mutation started offline pauses before its first attempt and runs on reconnect. The builder ran that against the installed QueryClient. It was not rerun for this plan.
10. **Drafts are keyed by item, not by account.** `draftKey` (`utils/drafts.ts`) builds `tiddly:draft:<type>:<id>`, and a new item of each type uses `new` as its ID. `useDraftAutosave` reads the stored draft in a `useState` initializer on the editor's first render. While the form is dirty it writes the draft every 2 seconds with a new `savedAt`, whether or not the text changed, so `savedAt` is the time of the last write and not of the last edit. A write that throws is ignored. The hook's cleanup stops the interval and writes nothing, so text typed in the last 2 seconds before an editor unmounts is not in the stored draft. `Note.tsx`, `Bookmark.tsx`, and `Prompt.tsx` all use the hook. Leaving an editor through "Discard changes" or the "You have unsaved changes" dialog removes nothing: the draft the interval last wrote stays, and the editor offers it the next time that item is opened. Reverting the form in place, saving, and the draft prompt's Discard remove the stored draft. Read.
11. **The AI configuration is one browser-wide entry.** `stores/aiStore.ts` persists every use case's key and model under `ai-config` and hydrates when the module is created, before Clerk has loaded. `SettingsAI.tsx` puts the full stored key in an input that "Show API key" switches to plain text, reads `model` and `apiKey` from the row of every use case in `ALL_USE_CASES`, and calls `Object.values` on the stored `useCaseConfigs`, which throws when that value is null. Only the `suggestions` row can be edited today. The other three show "Coming soon". `services/aiApi.ts` sends the key as `X-LLM-Api-Key`. Read. Zustand's `persist` writes on every `set` with no error handling, and its `rehydrate()` keeps the state already in memory when storage has nothing. Ran, against the installed Zustand 5 with a storage adapter that points at one account's key: a reset made after the adapter pointed at the key wrote the defaults over the stored key, and a reset made before did not. The stored value is `{ "state": { "useCaseConfigs": ... }, "version": 0 }`, nothing is written until the first `set`, and hydration replaces the whole `useCaseConfigs` map with the stored one: a stored map with only a `suggestions` row left the other three rows undefined. Ran, against the installed Zustand.
12. **History entries can carry a whole note or prompt, and React Router keeps its own position in the same object.** After a create, `NoteDetail.tsx` and `PromptDetail.tsx` navigate with `replace: true` and `state: { note: createdNote, ... }` or `state: { prompt: createdPrompt, ... }`. On a later visit to that entry they render the item from `location.state` without fetching it when its ID matches the URL. Other entries carry tag names, a pasted URL, and a linked item's ID and title (`useQuickCreateLinked.ts`). `useReturnNavigation` forwards every state key except `returnTo` when it navigates back. Read. React Router writes `{ usr, key, idx }` to `window.history.state`: `usr` is `location.state` and `idx` is the entry's position. When an entry has no `idx`, React Router starts counting at 0. On a Back or Forward it reports the difference between the two entries' `idx` values, and the unsaved-changes blocker undoes a blocked move with `history.go` of minus that difference. Read in the installed React Router. In headless Chrome, `location.reload()` kept `history.state` and the URL's fragment and reported the navigation type `reload`, and after a reload at the last of three entries made with `pushState`, Back fired `popstate` in the reloaded document. It did not load a document. Ran.
13. **The session email is gone after sign-out.** `userEmail` in the auth seam comes from `useUser()`, which returns no user once Clerk has signed the account out. Read.
14. **Account deletion replaces the document, and has its own handling for a second account and for a new session.** `runAccountDeletedTeardown` clears the query cache, all AI keys (`clearAllKeys()`), all drafts, and the reading-mode cache for the whole browser, then calls `replaceLocation('/account-deleted')`, a page that says "Your Tiddly account has been deleted." It returns before doing any of that when another account is active. `runDeletionAttempt` (`accountDeletionAttempt.ts`) stops waiting for evidence once another account has taken over. With evidence that the target is deleted, it calls the teardown only if no other account has taken over, and it settles as deleted either way. It publishes no status to the page when the target is deleted, when another account has taken over, when the session has changed since the attempt started, or when a refusal arrives after sign-out, so `DeleteAccountPage.tsx` shows a new account nothing about the old account's attempt. `resetDeletionFeedbackSession()` marks a session boundary. It ends the period in which attempts that are already running may publish, which also ends a recovery screen's wait, and it clears the stored status unless that attempt still holds the deletion hold. A request that was already sent keeps running. It has two callers: `logout()`, and a layout effect in `AuthSeamProviderProd` that calls it when Clerk is loaded and signed in with a session ID different from the one the effect last saw, which includes the same account signing back in. The editors' `beforeunload` handlers in `Note.tsx`, `Prompt.tsx`, and `Bookmark.tsx` skip the prompt when `isLeavingDeletedAccount()` is true. `DeleteAccountPage.test.tsx` renders the page without `AuthProvider`. Read.
15. **Three things outside the routes show account data.** `usePageTitle` sets `document.title` in a passive effect and resets it in the passive cleanup. `main.tsx` mounts React Query Devtools above `AuthProvider`, and its production export renders nothing. `Modal.tsx`, `DropdownPortal.tsx`, and `Tooltip.tsx` render through a React portal into `document.body`, outside the root element. Read.
16. **Bookmark links open in a new tab.** Every link to a bookmark's URL in `BookmarkCard.tsx` and `InlineEditableUrl.tsx` has `target="_blank"`, and every programmatic open of one uses `window.open(url, '_blank', ...)`: `BookmarkCard.tsx`, `AllContent.tsx`, `CommandPalette.tsx`, `useLinkedNavigation.ts`, and the link handlers in `MilkdownEditor.tsx` and `markdownStyleExtension.ts`. External links in docs, tips, the footer, and the sidebar do the same. From an owned page, the same tab leaves the document through the address bar, through the Apple Support link on the Delete account page, and through plain links that load another Tiddly document: the `/pricing` links in the quota and rate-limit toasts and the reload link on the deletion recovery screen. Read.
17. **Replacing a page's own URL does not always load a new document.** Ran, in headless Chrome. `location.replace()` with the page's own URL loaded a new document when the URL had no fragment, and kept `history.state`. With a fragment in both the current URL and the target it loaded nothing: the old document and its state stayed. From a URL with a fragment, `location.replace()` to the same path with no fragment loaded a new document with no state.
18. **Nothing in Tiddly's own code is known to keep its pages out of the back/forward cache.** `frontend/Caddyfile` serves the document with `Cache-Control: no-cache`, and `frontend/src` registers no `unload` listener. Read. Whether Chrome reports the page as eligible is not known, because Clerk's script and open connections also count.
19. **A route error mounts `AuthProvider` again in the same document.** `App.tsx` puts `AuthProvider` in the root route's element and defines no `errorElement`. React Router gives the root route its default error boundary, which renders in place of the root element when any route throws while rendering, and which clears the error on the next navigation. Read in the installed React Router. The reviewer ran it.
20. **React subscribes to an external store in a passive effect.** On a component's first mount, a store change made in a layout effect comes before the subscription, and React picks it up in its passive-effect check, which can run after the browser has painted. Read in the installed `react-dom`.
21. **Clerk allows one signed-in account per browser.** `single_session_mode` is on in both the production and the development Clerk instance. Source: the orchestrator's brief of 2026-12-08. This plan's author did not read the setting, and `clerk/config.dev.json` in this repository has no such key.
22. **Four shared entries contain item, filter, or collection IDs.** `tiddly:reading-mode` is one map from item ID to the time the item was last used in reading mode, capped at 100 items (`utils/readingModeCache.ts`). `CodeMirrorEditor` reads it for the item it opens and writes it when reading mode is toggled, and `clearReadingModeCache()` removes the whole entry. `content-type-filter` and `ui-preferences` use `filter:<id>` and `list:<id>` as keys, and `sidebar-storage` lists collapsed collection IDs. When the route names a filter the account does not have, `AllContent.tsx` shows "Filter not found", still reads the stored content-type selection and sort override for that ID, and still writes them: `handleContentTypeToggle`, `handleResetFilters`, and `useEffectiveSort`'s `setSort` and `clearOverride` use the ID from the URL. Read. The IDs are UUIDv7, which contain their creation time (`AGENTS.md`).
23. **How the existing tests reach this code.** `api.test.ts` calls `setupAuthInterceptor(` 20 times and `DeleteAccountPage.test.tsx` 4 times. Most API tests call the response handler directly and replace `api.request` with a spy, so they do not pass through the request interceptor. `src/test/setup.ts` runs before every test file, mocks `useAuthStatus` with the user ID `test-user-id`, and registers no `beforeEach`. Six test files name bare storage keys. Four of them store drafts and are listed in Milestone 2. The other two, `readingModeCache.test.ts` and `CodeMirrorEditorReadingModePersistence.test.tsx`, name only `tiddly:reading-mode`, which this plan does not change. Searched and read. Three more facts constrain the new code:
    - Twelve test files mock `config`. A module that the setup file loads keeps the real `config` in such a file: in a temporary Vitest project with the installed Vitest, a spec that mocked `config` got the mocked value from its own import and the real value from a module the setup file had loaded first. Ran.
    - Six test files dispatch a plain `pagehide` event, whose `persisted` is undefined: `App.test.tsx`, `Note.test.tsx`, `Bookmark.test.tsx`, `Prompt.test.tsx`, `AuthProvider.test.tsx`, and `DeleteAccountPage.test.tsx`. Searched.
    - `api.test.ts` passes plain objects as `headers` when it calls a handler directly, and its test `returns a cleanup that ejects the interceptor (no stacking on re-setup)` expects no response handler after the cleanup. Read.
24. **Axios keeps running a response handler after its interceptor is ejected.** Axios builds a request's interceptor chain when the request is dispatched. With the installed Axios 1.18.0, a response handler that was waiting on a token refresh kept running after both interceptors were ejected. Its retry was sent with the `Authorization` header the handler had set from the refreshed token, and passed through no request interceptor. Ran.

## Prove it works

These rules apply to both milestones. Each milestone lists only its own checks.

- Run the changed behavior the way a person would, in a real browser, and look at what it does. Passing unit tests are not the result.
- Check side effects, not only what is on screen: the requests in the Network panel with the account each was sent as, the rows in each account's list, and the keys in `localStorage`.
- Read the real value. Read `localStorage` in the browser's developer tools, not a store's in-memory copy.
- When a check fails unexpectedly, suspect the check first. When it passes too easily, suspect it too.
- A new test counts only after you have seen it fail on the unfixed code.
- A check says what wrong result it would catch, and its expected value comes from the scenario, not from the code's own output. "No request carrying A's title was sent with B's token" is such a check.
- Prefer a check you can rerun. Put the command and the lines that show its result in the milestone report.
- Never use a real AI provider key in a test or a browser run. Use an obviously fake string.

## Milestone 1: requests and the running page

### Goal and outcome

A loaded page works for one account only. Another account signing in, or the owner signing out, ends the page.

- A's session expires, A signs back in through the dialog: the editor is still there and the held save completes in A's account. This is today's behavior.
- A's session expires, B signs in through the dialog, or someone creates a new account through it: nothing of A's is sent as the new account. That account sees a short neutral screen and then its own workspace at `/app/content`. A's editor, lists, and tab title never appear under it.
- The dialog names A's account and says that signing in with a different account closes the page without saving.
- A signs out: the browser loads a new page at `/`. Whoever signs in next starts with empty memory, with no tags, filters, sidebar, or tokens of A's.
- Whenever a page closes, each editor with unsaved changes has written its draft first, so the text is offered again by the draft prompt.
- A save that A's page tries to send after B is active, from a retry, a paused mutation, or a timer, is refused before it leaves the browser.
- After an account change, the Back button does not show A's note, prompt, tags, or linked item, neither from a history entry nor from a page the browser kept in memory.
- The Delete account page's flows behave as before while the deleting account is the only account on the page. When another account arrives, the page closes (orchestrator decision 6).

After this milestone alone, B is still offered A's draft and can still use A's AI key. Milestone 2 closes those. Do not deploy Milestone 1 without Milestone 2: when a page closes, step 7 writes A's latest text to a draft key that every account shares until Milestone 2.

### Implementation outline

**1. Keep the page's state for the life of the document, and put a boundary in `AuthProvider`.**

The page's state is: the owner's user ID, the owner's email for the dialog, whether the page is closed and for which of the three reasons, and whether the exit has started. Keep it in one module, at module level, so that it lasts as long as the document (P1). `AuthProvider` cannot hold it: a route error unmounts `AuthProvider` and the next navigation mounts it again in the same document, with the stores and the query cache still holding A's data.

- Code outside React reads the state at the moment it runs, never through a value captured at render: the request gate (step 2), `routerPush` and `routerReplace`, `logout()`, and the page-event handlers of step 6. clerk-js keeps the router functions from its initialization, so a closure over React state would stay at its first value.
- React reads the state with `useSyncExternalStore`. Change it only from a layout effect or an event handler. The installed `eslint-plugin-react-hooks` 7 preset reports an error for a ref written during render (`react-hooks/refs`) and for `setState` called in an effect (`react-hooks/set-state-in-effect`). This plan's author loaded the preset and read its rule list.
- A hook, called `usePageOwner()` below, returns the owner's ID and email from the state. It needs no provider, so a component rendered alone gets "no owner". Do not add the owner to `useAuthStatus()`: the dialog's existing tests render `SessionExpiryGuard` with no provider, and that test file unmocks `useAuthStatus`, so a call to it there throws.
- The state calls its listeners synchronously when the page closes. Step 7 uses this.
- The module exports a reset that only tests call. Add a `beforeEach` to `src/test/setup.ts` that calls it, so that every test starts on a page with no owner. The reset also undoes what the module writes outside its own variables: the attribute and the static element of step 6. `SessionExpiredDialog.test.tsx` then needs no change, although its three tests share one module registry. A test that needs an owner without mounting `AuthProvider` sets one through a helper that only tests call.
- The module does not import `config`, and neither does anything else the setup file comes to load. A module that the setup file loads keeps the real `config` in the twelve test files that mock it (item 23 under "What the code does today"), so a dev-mode check inside this module would read the wrong value in those files. Dev mode is handled by its caller (step 10).

The boundary is a component inside `ClerkProvider`, below `AuthInterceptorSetup`, that wraps `children`. It must be in `AuthProvider`, above `SessionExpiryGuard` and above the routes, because two of the three failing tests render `AuthProvider` and `SessionExpiryGuard` with no `ProtectedRoute`. Its behavior:

| Page | Clerk reports | Result |
|---|---|---|
| No owner | Loading, signed out, or a sign-up that is still pending | No owner. Public pages work as today. |
| No owner | Signed in as A | `useAuthStatus()` reports loading with no user, and `children` stay mounted. A layout effect records A as the owner, and the render after that reports A. |
| Owned by A | Signed in as A | Normal. The owner's email is refreshed from `useUser()` while it is available. |
| Owned by A | Loading | Still A's page, and open. `ProtectedRoute` shows its spinner as today. |
| Owned by A | Signed out or a pending sign-up, and `logout()` was not called | Still A's page. The editor stays mounted and `ProtectedRoute` raises the dialog, as today. |
| Owned by A | Signed in as A again | As today: `SessionExpiryGuard` sends the held requests. |
| Owned by A | Signed in as B | The page closes with the reason "account changed". |
| Owned by A | The browser sets the page aside in its back/forward cache | The page closes with the reason "set aside" (step 6). |
| Open | `logout()` is called | The page closes with the reason "signed out". |
| Closed | Anything, including A again, `logout()`, or `AuthProvider` mounting again | Stays closed. `logout()` does nothing. |
| Owned by A | `AuthProvider` mounts again in the same document | Still A's page. The rows above apply to what Clerk reports. |

Constraints that the tests and React's ordering impose:

- **The render that first has B's user ID returns the neutral screen in place of `children`.** Derive that in render from the two IDs. A layout effect of the same commit marks the page closed, which keeps it closed when Clerk later reports signed out or A again. Deriving the neutral screen in an effect would leave one render of A's editor under B.
- **`useAuthStatus()` does not report an account before that account is the recorded owner.** That is the second table row. While the page waits, every route shows what it shows today while Clerk loads: `ProtectedRoute` and the landing page show their spinner, and other public pages show their content. The wait can last one painted frame, because React can pick up the store change after the browser paints, so it must never be an empty screen. With this, the gate has the owner before any component can send a request as that account, and Milestone 2 can prepare storage in the same layout effect before any editor mounts.
- **Whether the boundary renders `children` follows the page owner, never Clerk's current user ID.** On an owned page the boundary keeps rendering `children` while the owner is signed out or Clerk reports loading. `ProtectedRoute`'s own spinner during loading is not changed by this plan.
- **Recording an owner and closing a page both need `isSignedIn` true with a non-null user ID.** Clerk reports no user ID while it loads, and reports a session with a pending sign-up task as signed out. Neither state records an owner or closes a page. Read in Clerk's `resolveAuthState` during the plan's review, not rerun.
- **Identity comes only from `useAuth()` and `clerk.user`.** The three tests mock Clerk with `ClerkProvider`, `SignIn`, `useAuth`, `useClerk` (an object with only a `user` getter), `useSession`, and `useUser` (always `{ user: null }`). Code on the path those tests exercise cannot call `clerk.addListener`.

Compare accounts by user ID only.

**2. Install the request gate for the life of the document.**

Add both interceptors to `api` once, when `services/api.tsx` loads, and never eject them (orchestrator decision 13). A response handler that is already waiting on a token refresh keeps running after its interceptor is ejected, and the retry it issues passes through whatever interceptors exist at that moment. Interceptors installed by a mounted component are gone after a route error, in a document that A still owns (items 19 and 24 under "What the code does today").

`setupAuthInterceptor(getAccessToken, onAccountDeleted, getActiveUserId)` keeps its name, its three arguments, and its returned cleanup. It now stores those three functions as the registration, replacing any earlier one, and its cleanup removes the registration only if it is still the current one. The registration also owns the pending refresh promise and the `handledSubjects` set. Today `refreshPromise` is a module variable that the refresh's own `finally` sets to `null`, and `handledSubjects` is created by each `setupAuthInterceptor` call. With interceptors that are never ejected, a module-level promise would let a refresh started under an earlier registration clear a later registration's promise, and a module-level set would carry a handled deletion across `api.test.ts`'s 20 registrations. `AuthInterceptorSetup` stays above the boundary and calls it in a layout effect, not a passive one, so that the registration exists before any child's passive effect can send a request. In the app the registration changes only when `AuthProvider` mounts again: the effect's inputs keep one identity across renders, because `useAuth` builds `getToken` with `useCallback` over the Clerk instance (read in the installed `@clerk/clerk-react`). An input that changed on an ordinary render would make rules 3 and 8 below reject every request then waiting for a token.

The interceptors read the registration and the page state of step 1 at the moment they run, never through a value captured earlier. The page state is not an argument of `setupAuthInterceptor`: a test gives the page an owner through step 1's helper.

Rules 1 and 6 apply in both modes, because step 6 can close a dev-mode page. The other rules apply in production mode only: on an open page in dev mode, both interceptors pass every request and response through unchanged, which is what happens today.

In the request interceptor:

1. On a closed page, reject without sending. Check before the token fetch and again after it, because the page can close while the fetch is pending.
2. With no registration, reject without sending. Nothing can supply a token or handle a 401 then.
3. Fetch the token with the registered function. When the fetch returns, reject without sending if that registration is no longer the current one, because it was removed or replaced. Do not fetch again under a new registration. Send a token only when all three of these hold, read after the fetch returns: the page has an owner, the token's `sub` can be read, and the two are equal. Otherwise reject without sending. Write the three conditions separately. A page with no owner and a token with no readable subject are both `null`, and one equality would pass them.
4. Set `Authorization` from the token fetched in this pass. When there is no token, or the fetch throws, remove any `Authorization` header already on the config, in any letter case. The 401 handler writes a header before it calls `api.request` again, and that header must not go out unchecked. On a real request `config.headers` is an `AxiosHeaders` object, whose `delete` ignores case. The API tests that call the handler directly pass a plain object, which has no `delete` method, so the removal handles both.
5. With no token on an open page, send without credentials as today. The backend answers 401 and the request is held for the owner.

In the response interceptor:

6. On a closed page, reject every response, success or error, before the retry, the hold, and the deletion handling.
7. With no registration, reject a 401 with its original error. Do not fetch a token, hold the request, or run the deletion handling.
8. After `await refreshPromise`, check again whether the page is closed and whether the registration the handler started under is still the current one, and reject if either check fails. The handler awaits the refresh promise of the registration it started under, and it neither retries nor holds the request under a new registration. The existing `deletingUserId` check at that point stays.
9. Never hold a request on a closed page. Reject it with its original error.

The retry after a 401 and the replay of a held request both call `api.request`, so both pass through rules 1 to 4. That is what stops a late 401 from being retried as B, including when the refresh before the retry returned B's token and when `AuthProvider` unmounted and mounted again in between. It is also why the paused mutation and the sidebar's delayed save need no code of their own. Reject with an error that callers and tests can tell apart from a network failure.

The gate makes three checks on a request made through `api`: the token's subject is the page owner, the page is open, and in production mode a registration exists. One guarantee holds without exception: no request leaves with a token whose subject is not the page owner. The other two checks run at the request interceptor's last step, and Axios dispatches the request in the promise callback after that one (read in the installed Axios 1.18.0, `lib/core/Axios.js` and `lib/core/dispatchRequest.js`). A request that passed them can therefore still be dispatched when the page has closed or the registration has been removed in between. The gate adds no check inside the adapter (orchestrator decision 13). The gate does not compare Clerk's active account with the page owner. A request that carries the owner's token from an open page is sent as the owner, whatever Clerk reports.

If an existing test sends through `api` in production mode without calling `setupAuthInterceptor`, rule 2 now refuses its request. Register a token getter in that test's setup and name the test in the report.

**3. Close the page when a different account arrives, and leave through one exit.** The order matters, and it is:

1. Clerk starts returning B's tokens. From that moment rule 3 of step 2 refuses every send, before React has rendered anything.
2. The boundary's next render has B's user ID and returns the neutral screen in place of `children`. The neutral screen must not contain the text "Your session expired".
3. React commits. Everything under the boundary unmounts: editors, lists, the app's modals and dropdowns, the toaster, and the dialog. In a layout effect of that commit: mark the page closed, set `document.title` to the app's base title, and clear the React Query cache. The title is set directly because `usePageTitle` resets it only in a passive cleanup, which runs later. The cache is cleared here so that no list of A's survives the commit, including in React Query Devtools in a development build.
4. The exit runs from the neutral screen's passive effect, once per document. It rejects every held request with its original error (`sessionExpiryStore.reset()`) and calls `replaceLocation` from `utils/replaceLocation.ts` with the destination for the page's reason: `/app/content` after an account change (orchestrator decision 15) and `/` after sign-out. It does not touch `history.state` (P4). Neither destination has a fragment, so the browser loads a new document even when the page is already at that path (item 17 under "What the code does today"). React runs the passive cleanups of an unmounting tree before the passive effects of what replaces it, so by then the editors have written their drafts (step 7) and removed their `beforeunload` listeners, the draft autosave interval has stopped, and the sidebar's delayed save is cancelled.
5. The new page loads as B, with empty memory, and B becomes its owner.
6. If the browser does not navigate, the neutral screen stays. It shows a plain `<a>` link to the same destination so the person can finish the load. The page never reopens for anyone.

Make the editors' `beforeunload` handlers skip the prompt on a closed page (P11). `Note.tsx`, `Prompt.tsx`, and `Bookmark.tsx` each already skip it when `isLeavingDeletedAccount()` is true, so this is one more condition in each. Without it, a document load that starts while React has not yet unmounted a dirty editor shows the browser's "Leave site?" prompt and can leave the page on screen. Step 6 has such a load.

The exit must be safe to start twice, because React runs effects twice in a development build under `StrictMode`. Record in the page state that it has started.

`replaceLocation` is not mocked in the three failing tests. In jsdom, `window.location.replace` logs "Not implemented: navigation" and does nothing, so the tests must pass when no navigation happens.

Clerk's own modals, such as its sign-in and re-verification modals, are drawn by clerk-js outside the boundary. Whether one stays on screen above the neutral screen is not known. Browser scenario 2 records it.

Update the comment at the top of `AuthSeamProviderProd`, which says session expiry keeps the query cache and parked requests for re-authentication. That stays true when the same account returns and is false when a different account arrives.

**4. End the page at sign-out.**

`logout()` does nothing on a closed page. On an open page it closes the page first, with the reason "signed out", so the gate refuses requests at once, each editor with unsaved changes writes its draft (step 7), and the neutral screen replaces the app. It does not ask about unsaved changes (Shane's decision 9). It then does what it does today: reset deletion feedback, clear the query cache, reject held requests, set `deliberateLogout`, and call `clerk.signOut({ redirectUrl: window.location.origin })`. It keeps `signOut`'s promise in the page state. The exit of step 3 waits for that promise to settle, either way, before it calls `replaceLocation('/')`. Sign-out therefore leaves only after both the unmount and `signOut` have finished, whichever comes last.

If `signOut` failed, the new page loads still signed in as A and the landing page sends A back into the app, which shows the person that sign-out did not happen.

On a closed page, `routerPush` and `routerReplace` drop Clerk's navigation requests. The exit performs the one document load itself, so a closed page has exactly one destination.

Why the load happens at sign-out and not at the next sign-in (P3): A's stores leave memory when A signs out, so no public page has to be shown not to read them. The next sign-in then happens on a page with no owner and follows the ordinary first sign-in path, including `returnTo`. The alternative keeps a signed-out page alive that must show the landing page, host a sign-in, and still never serve the account that signs in. That is more states to build and test for the same result.

`logout()` keeps setting the in-memory `deliberateLogout` flag, and `ProtectedRoute` and `LandingPage` keep reading it. Neither file changes for it. The flag still keeps `ProtectedRoute` from treating a deliberate sign-out as an expired session, which the closed page now prevents as well.

The flag's other effect today ends with this step (P5). Today a sign-out stays in the same document, so the flag is still set when the person presses Back, and Back to an app URL shows the plain landing page (item 8 under "What the code does today"). A sign-out now loads a new document, where the flag is false. Back to an app URL after a sign-out therefore shows what any signed-out visitor to that URL sees: the landing page with the sign-in prompt open and that URL as the destination. Whoever signs in lands on that URL. No item of another account loads: its page shows "does not exist". Add nothing that carries the flag across the load (Shane's decision 10).

**5. Stamp navigation state with the page owner.**

- Writers add the page owner's user ID to the state object through one helper. At `cd8b31b` there are 14 call sites in 6 files: 3 in `components/sidebar/Sidebar.tsx`, 7 in `pages/AllContent.tsx`, and one each in `pages/NoteDetail.tsx`, `pages/PromptDetail.tsx`, `hooks/useQuickCreateLinked.ts`, and `hooks/useReturnNavigation.ts`, which forwards state when it navigates back.
- Readers use one hook that returns the state only when three things hold: the state has a stamp, the page has an owner from `usePageOwner()`, and the two are equal. Write the three conditions separately, for the reason given for the gate. The hook removes the stamp from what it returns, because `useReturnNavigation` forwards every key it is given and the helper adds a fresh stamp when it writes. The readers are `NoteDetail`, `PromptDetail`, `BookmarkDetail`, `useReturnNavigation`, and `AllContent`.
- Compare against the page owner, not `useAuthStatus().userId`. The live user ID is null while the owner is signed out behind the dialog, and a reader that lost its state then would drop the note it is showing.
- `ProtectedRoute`'s `autoOpenSignIn` flag and its reader in `LandingPage` are exempt. The flag is written while nobody is signed in and is a boolean.
- State with no stamp is ignored. That covers entries written before this release, so on the first reload after the release a detail page loses its `returnTo` and Close goes to `/app/content`. This happens once per old entry.
- Make the common ways of reading navigation state outside the hook fail the build. A `no-restricted-syntax` rule in `eslint.config.js` is one way. Match only a `.state` read on a location object and a `state` destructured from `useLocation()`, so that `useState` and store calls are untouched. A syntactic rule does not catch a renamed copy of the location object, such as `const loc = useLocation(); loc.state`. Give the rule its own config block: the existing `no-restricted-imports` block has an `ignores` list for the Clerk exception files, and this rule should not inherit it. If the rule is not a few lines, say so in the report instead of skipping it silently.

With this, `NoteDetail` and `PromptDetail` fetch the item when the stamp is not the page owner's, and the backend answers 404 for another account's item.

**6. Cover a page the browser sets aside, and reload it when it comes back.**

A browser can keep a page it navigated away from and bring it back, with its memory intact, when the person presses Back. If B signed in while A's page was kept, the restored page would show A's content. An owned page is therefore never resumed (orchestrator decision 10). Register the two listeners below once per document, together with the page state, not in a component's effect, so that they work while `AuthProvider` is unmounted.

On `pagehide` with `event.persisted === true`, an owned, open page does all of this in the handler, by writing to the DOM directly, because React cannot be relied on to render before the browser freezes the page. Compare `persisted` with `true`: six existing test files dispatch a plain `pagehide` event, and the handler must ignore those.

- It closes, with the reason "set aside". The gate refuses every request from then on, and each editor with unsaved changes writes its draft (step 7).
- It sets `document.title` to the base title.
- It sets an attribute on the `<html>` element. A rule in `src/index.css` hides every child of `body` except the cover while that attribute is present, for example `html[data-page-set-aside] > body > :not([data-page-cover]) { display: none !important; }`. The app's modals, dropdowns, and tooltips are rendered into `document.body`, and clerk-js draws its modals there too. Either can add one while a restored page waits for its reload, and the rule hides a child that is added then as well as the ones present when the page was set aside.
- It adds one static element that carries the cover's attribute: the third neutral screen of step 8, with a control that runs the reload below.

On `pageshow`, a page that closed with the reason "set aside" reloads, whatever `event.persisted` says, and does so again on every later `pageshow`. Nothing uncovers it. The reload is `location.reload()`, called in the handler itself. Do not use `replaceLocation` with the page's own URL here: when the URL has a fragment, the browser loads no new document. Put the reload in a function next to `replaceLocation` in `utils/replaceLocation.ts`, so that tests can replace it. The handler does not wait for React, which is why P11 is needed.

The reload leaves `history.state` as it is (P4). After a reload, Back to an earlier entry of the same visit is still a navigation inside the document, and React Router works out how far it moved from the `idx` values of the two entries (item 12 under "What the code does today"). An entry whose state was cleared starts again at 0, so Back from entry 7 to entry 6 would be reported as six steps forward, and the unsaved-changes blocker, which undoes a blocked Back by that amount, would move the wrong way.

On `pageshow` with `event.persisted === true`, a page that closed for another reason runs its exit's navigation again.

If React renders on a page that was set aside, the boundary shows the neutral screen in place of `children` as on any closed page, and the neutral screen's effect rejects the held requests. It does not navigate. Only the `pageshow` handler and the static element's control reload this page.

A page with no owner does nothing in either handler. No token is fetched and nothing is compared, so there is no result to wait for and no failure to handle. The handlers have no dev-mode case: a dev-mode page that the browser sets aside reloads when it comes back, like any owned page.

The owner who presses Back gets a normal page load at the same URL, with the entry's navigation state intact, so `returnTo` and a create page's pre-filled tags, URL, and linked item are still there. Unsaved text was written as a draft when the page was set aside, and the draft prompt offers it.

Three things are not confirmed and are checked in the browser run: whether Chrome reports Tiddly's pages as eligible for this cache (developer tools, Application, Back/forward cache), that a restored page shows the cover and nothing of A's before it reloads, including an element added to `body` after the page was set aside, and that Back after the reload moves one entry.

**7. Write unsaved text as a draft when the page closes.**

`useDraftAutosave` writes a dirty editor's draft every 2 seconds and writes nothing when the editor unmounts. A closing page unmounts every editor, or reloads without unmounting them, and does not ask first. So each open editor with unsaved changes writes its draft when the page closes (orchestrator decision 14). `Note.tsx`, `Bookmark.tsx`, and `Prompt.tsx` all use this hook, and the change is in the hook only.

- The interval, the page-close listener, and the effect cleanup each read one current snapshot at the moment they write: the draft key, the form data, and a flag that says whether a write is allowed. None of them writes a value it captured when its effect was set up. The hook already has the parts: `wasDirtyRef` holds the key and the flag, and `currentRef` holds the data. Both are updated in passive effects today. Update them, and register the close listener (step 1), in a layout effect, so that a `pagehide` that arrives before the passive effects run finds the latest text.
- The flag is the hook's existing dirty tracking in `wasDirtyRef`. It goes on when the form is rendered dirty and not read-only. `clearDraft()` after a save, and the hook's branch for a form that has returned to clean, turn it off at the moment they remove the stored draft, as both do today, and it stays off until the next render of a dirty form. After a save this matters, because an editor calls `clearDraft()` right after the save resolves (read in `Note.tsx`), before React has committed the clean form, while the effect that was set up for the dirty form is still in place.
- No write changes the flag, neither the interval's nor one made at a close. The branch for a form that has returned to clean removes the stored draft only when `wasDirtyRef` still says dirty for that key (`useDraftAutosave.ts:114`), so a write that turned the flag off would leave a stale draft in storage after a later revert.
- `clearDraft()` turns the flag off only when the snapshot's key is the key that `clearDraft()` was created for, and it still removes the stored draft at its own key. Today it overwrites `wasDirtyRef` whatever key the ref holds (`useDraftAutosave.ts:153`), so a save that resolves after the editor has moved to another item would otherwise stop that item's draft from being written.
- When the page closes, for any of the three reasons, the listener writes the draft at once if the flag is on and no close-time write has been made for that key, with the same `try`/`catch` as the interval's write, and records that it wrote. That record is a second marker, separate from `wasDirtyRef`, that only a close-time write sets. `logout()` and the `pagehide` handler close the page while the editors are still mounted, so this is the write that matters for them.
- The hook's effect cleanup does the same when the page is already closed. Keep it a passive cleanup. On an account change React removes the editors in the same commit whose layout effect closes the page: the listener is already removed when that effect runs, and passive cleanups run after it. The listener and the cleanup both check and set the close-time marker, so one close writes a draft at most once.
- The draft prompt's Discard removes the stored draft and leaves the flag as it is. The prompt is a banner inside the editor. When the person answers it without typing, the form is clean, the flag is off, and a close writes nothing. When the person typed first, the flag stays on, and that text is written by the next interval, as today, or by a close. It is the person's current edit, not the draft they discarded.
- The cleanup writes nothing on an open page. Leaving an editor through "Discard changes" or the "You have unsaved changes" dialog is an unmount on an open page, and it keeps doing what it does today: the stored draft stays as the interval last wrote it, and nothing typed after that is added. Reverting the form in place, saving, and the draft prompt's Discard still remove the stored draft.
- The write goes to the key the editor already uses. In this milestone that key is shared between accounts. Milestone 2 puts it under the page owner, and a page keeps its owner when another account signs in, so text A typed is stored under A's key even though Clerk already reports B.

**8. Make the dialog name the account.**

The heading stays exactly "Your session expired". Three tests in `SessionExpiredDialog.test.tsx` find the dialog by that exact text, and two of them are among the three uncommitted tests. Replace the paragraph under it with this wording (Shane's decision 5):

- With the owner's email: "Sign back in as **ada@example.com** to continue. Your work is saved as a draft, and any pending save will finish automatically. If you sign in with a different account, this page closes and the pending save is not sent."
- With no email: "Sign back in with the same account to continue. Your work is saved as a draft, and any pending save will finish automatically. If you sign in with a different account, this page closes and the pending save is not sent."

The neutral screens, each normally on screen for under a second (Shane's decisions 5 and 11):

| Reason the page closed | Text | Link or control |
|---|---|---|
| Account changed | "Switching accounts..." | "Continue to Tiddly" |
| Signed out, while Clerk's sign-out has not settled | "Signing out..." | None |
| Signed out, after Clerk's sign-out has settled, whether it succeeded or failed | "Signing out..." | "Go to the home page" |
| Signed out, with Clerk's sign-out still not settled after 10 seconds | "Signing out..." and, under it, "Sign-out is taking longer than expected and has not been confirmed. You may still be signed in on this browser." | "Leave anyway" |
| Set aside by the browser | "Reloading..." | "Reload Tiddly" |

Both sign-out links go to `/`. The sign-out screen offers no way to leave before Clerk's sign-out settles, because leaving can abort Clerk's sign-out request and keep the session. When the sign-out settles after the 10 seconds, "Go to the home page" replaces the warning and "Leave anyway". "Leave anyway" leaves without waiting, so its text says the person may still be signed in.

The label is the owner's primary email, falling back to the first email address as `DeleteAccountPage`'s `accountEmail` does. Capture it while the owner is signed in and keep it in page memory only (P9). Do not fall back to a name or username: only the email identifies the account to the person signing in. `SessionExpiryGuard` keeps its own resume effect. It needs no identity check, because the boundary unmounts it in the render that first has B, and the gate refuses anything it could replay.

**9. Keep account deletion working, and close the Delete account page like any other.**

In this milestone, change the deletion files in one way only: `runAccountDeletedTeardown` does nothing on a closed page. A closed page has one destination, and `/account-deleted` tells whoever lands there that their account was deleted. Adding the closed page to the conditions of `canTearDown()` is enough. `accountDeletionAttempt.ts` and `DeleteAccountPage.tsx` are not changed, and their own checks for another account taking over stay as a second line of defense. With the boundary above them:

- A is signed out while A's deletion is pending, or while A's "Deletion could not be confirmed" recovery screen is showing: A is still the owner and the page is open, so `ProtectedRoute` keeps the Delete account page mounted and the attempt finishes or recovers, as today. When A signs back in, the session is new, so the base branch's reset clears a settled message or the recovery screen, also as today.
- A's deletion is confirmed on A's open page: the teardown replaces the document with `/account-deleted`, as today.
- A late `account_deleted` 401 from A's request arrives on A's open page: handled as today.
- B becomes active during A's deletion or during A's recovery screen: the page closes and B gets `/app/content`. B is not signed out, cleared, or sent to A's confirmation. A's recovery ends here. Nothing about A's deletion is carried into B's page, and A finds out what happened by signing in again (orchestrator decision 6).
- "Not you? Sign out" calls `logout()` and follows step 4.
- A's deletion is confirmed on a page that sign-out has already closed: the teardown does nothing, and the page goes to `/` as it would have.

**The message to the new account.** Shane decided to drop the message that told a newly active account what happened to the old one (his decision 6), and the base branch already removed it at `cd8b31b`. `DeleteAccountPage.tsx` has no `taken-over` branch. `accountDeletionAttempt.ts` has no `taken-over` status or outcome and no `targetEmail` option, and `runDeletionAttempt` publishes nothing when another account has taken over. No test in `DeleteAccountPage.test.tsx` asserts the message's text, and the two tests that were named for it are now `replaces A's recovery message with B's form without carrying over A's result` and `does not carry an old attempt across successive account switches`. Nothing is left for this plan to remove. The deletion page's tests keep passing in this milestone, because they render the page without the boundary.

**Deletion feedback at a session change.** Keep both callers of `resetDeletionFeedbackSession()` (item 14 under "What the code does today"). They fit this milestone as follows:

- The same account signs back in on its open page: the page stays open, and the layout effect in `AuthSeamProviderProd` clears a settled message or the recovery screen, as it does today.
- A different account arrives: the page closes. Whether or not that layout effect also runs in the commit that closes the page, the result is the same, because a closed page renders nothing of the attempt and is replaced.
- `logout()` on an open page calls the reset as part of what it does today (step 4). On a closed page `logout()` does nothing, and no reset is needed there, because the new document starts with no attempt.

**10. Dev mode.**

`isDevMode` (`config.ts`) is true in two cases: `VITE_DEV_MODE` is `'true'`, or `VITE_CLERK_PUBLISHABLE_KEY` is missing or empty. In both there is no Clerk and no token. `main.tsx` records `dev-user` as the page owner before it renders, through the same function the boundary's layout effect calls, so `usePageOwner()` and navigation state work as they do for any owner (P10). `AuthInterceptorSetup` still registers nothing in dev mode, the interceptors pass everything through on an open page (step 2), no account can change, and `logout()` stays a no-op. Milestone 2 tells the two cases apart when it claims (Milestone 2, step 3). Decide dev mode from `isDevMode` only, and only in files the test setup does not load: `main.tsx`, `AuthProvider.tsx`, and `services/api.tsx`. A missing token in production mode must never select this path.

**11. Take the draft key from the item the form shows, in `Note.tsx` and `Prompt.tsx`. Not built yet.** This step is its own commit with its own review (Shane's decision 12).

What is wrong: `Note.tsx` passes `draftKey('note', note?.id ?? 'new')` to `useDraftAutosave`, so the key changes in the render in which the `note` prop changes. The form (`original` and `current`) changes one render later, because the effect that resets it for a switch from an edited note to New Note runs after that render. For one render the hook sees the new-note key with the edited note's dirty form, and in the next render the same key with a clean form, so its branch for a form that has returned to clean removes the stored draft at the new-note key. A switch from an edited note to New Note therefore deletes a stored new-note draft. The hook read that draft into memory when the key changed, so the draft prompt still offers it, and the text is lost if the person leaves New Note without restoring it. If the page closes in the one render between, step 7's close-time write would store the edited note's text under the new-note key. No test or browser run has reached that case. `Prompt.tsx` has the same code with `prompt`. `Bookmark.tsx` is not affected, because `BookmarkDetail` mounts a new `Bookmark` for each item (`key={bookmark?.id ?? 'new'}`), so its form and its key change in the same render.

The change:

- `Note.tsx` keeps the ID of the note the form shows in state, next to `original` and `current`, starting from `note?.id`, and builds the draft key from it: `draftKey('note', <that ID> ?? 'new')`.
- Each update that replaces the form sets that ID in the same update. `syncStateFromNote` sets it to the note's ID, and the effect that resets the form to create mode sets it to none. React renders state updates made in one effect together, so the hook receives the new key and the new form in the same render.
- Updates that change the form without replacing it, such as typing or a save's `setOriginal`, leave the ID as it is.
- `Prompt.tsx` gets the same change, in `syncStateFromPrompt` and its reset to create mode. `useDraftAutosave.ts` does not change.
- On the first save of a new note, the sync effect calls `syncStateFromNote` without resetting the editor, so the key moves from the new-note key to the note's ID in the same render as the form, and the editor keeps its cursor and undo history as it does today.

Tests, written first in `components/Note.test.tsx` and repeated for prompts in `components/Prompt.test.tsx`:

- With a stored new-note draft, edit a note, let the interval write its draft, and switch the same editor to New Note. Afterward both stored drafts are still in storage, unchanged, and the draft prompt offers the new-note draft. This fails today, because the new-note draft is removed.
- The first save of a new note: type in New Note, save, and render the created note with `fromCreate`. The content editor's element is the same node before and after, and the form keeps the typed text. The tests replace the editor with a mock (`vi.mock('./CodeMirrorEditor')`), so this checks that the editor is not mounted again, which is what keeps the cursor and the undo history. In the browser run, check the cursor and undo history themselves after a first save.
- The existing switch test, `keeps an edited note's draft when the same editor switches to New Note and the page then closes`, keeps its assertions.

**Where the reasons go.** One clause in a comment at the line each rule constrains, for example why the set-aside reload leaves `history.state` alone. The alternatives and the argument go in the commit message and the pull request description, not in the code.

### Definition of done

**Tests to write first.** Unit and component tests in the existing files next to the code.

The page state and the boundary:

- The three uncommitted tests pass unmodified.
- The same account returns: A, signed out, A again, with the real `AuthProvider`. The editor fixture keeps its text and the held save is sent once with A's token.
- A direct change from A to B with no signed-out state between them: the neutral screen is in that render, and no request is sent as B.
- A fixture child that records Clerk's user ID on every render never records B's ID. The second uncommitted test cannot show this, because `rerender` runs effects before the test looks, so a close made in an effect would pass it.
- First load: on a page with no owner where Clerk reports A, `useAuthStatus()` reports loading with no user and then A. `ProtectedRoute` shows its spinner in between, and the screen is never empty. A fixture child never sees A from `useAuthStatus()` while the page state has no owner.
- A fixture child that sends a request from the first passive effect in which `useAuthStatus()` reports A gets A's token attached and is not refused.
- An owned page whose Clerk state returns to loading keeps its owner and stays open. This test asserts the owner and the open page, not that the editor stays mounted, because `ProtectedRoute`'s spinner is unchanged.
- A pending sign-up on A's page does not close it. When Clerk then reports the new account's user ID, the page closes. A new account created through the dialog closes the page the same way.
- `AuthProvider` unmounts and mounts again in the same document: the owner is still A. With Clerk reporting B at the second mount, the boundary shows the neutral screen, never renders `children`, and records no new owner.
- The neutral screen replaces an open app modal and an open toast, sets `document.title` to the base title, and the React Query cache is empty in the same commit.
- The page stays closed when Clerk then reports signed out, or A again.
- The test reset: after a test that set the page aside and one that signed out, the next test starts with no owner, an open page, no attribute on `<html>`, and no static element.

The gate:

- Another account's token is refused and the adapter is never called.
- A token on a page with no owner is refused. A token with an unreadable subject is refused. A page with no owner and a token with an unreadable subject together are refused.
- The owner's token on a closed page is refused.
- In dev mode, a request on a closed page is refused, the adapter is never called, and a response is rejected. On an open page both pass through.
- With no token, an `Authorization` header already on the config is removed before sending, in either letter case, from an `AxiosHeaders` object and from a plain object.
- The page closes while the request interceptor's token fetch is pending: nothing is sent.
- The registration is removed while the request interceptor's token fetch is pending, and in a second case replaced by a new one: the request is rejected and the adapter is never called.
- The page closes while the 401 handler's refresh is pending: nothing is sent and nothing is held.
- A first-time request issued after B is active on A's page is refused. This stands for the paused mutation and the sidebar timer.
- The 401 handler on a closed page rejects without fetching a token, holding, or running the deletion teardown. A late success on a closed page is rejected.
- With no registration, a request is refused and the adapter is never called, and a 401 is rejected with its original error, with no token fetch, no hold, and no deletion handling.
- Calling `setupAuthInterceptor` twice leaves one request interceptor and one response interceptor on `api`. The cleanup of an earlier registration does not remove a later one.
- A refresh across an unmount: the 401 handler's refresh is pending when the registration is removed, and then returns a token. Nothing is sent, and the request is rejected.
- A refresh across an unmount and a remount: the registration is removed and a new one is made while the refresh is pending. Whichever token the refresh and the new token getter return, the owner's or another account's, the request is rejected, the adapter is never called, and nothing is held. The same holds when the old refresh returns no token or throws after the new registration exists. The old refresh settling does not clear a refresh that the new registration has pending.
- The last two again with the real `AuthProvider` unmounting and mounting, on a page that A owns.

Closing and sign-out:

- Account change: held requests are rejected with their original errors. `replaceLocation` is called once with `/app/content`, only after a fixture's `beforeunload` listener has been removed, and `history.state` is the same before and after. The neutral screen has a link to `/app/content`.
- Sign-out: requests are refused as soon as `logout()` is called. `signOut` is called with `{ redirectUrl: window.location.origin }` as the existing test asserts. `replaceLocation('/')` is called after `signOut` resolves, and after it rejects, and in both cases only after a fixture's `beforeunload` listener has been removed, including when `signOut` settles before React commits. `logout()` on a closed page does nothing. A Clerk navigation request on a closed page does not reach React Router.
- The sign-out screen: no link while Clerk's sign-out is pending; "Go to the home page" once it resolves and once it rejects; after 10 seconds still pending, the warning and "Leave anyway" with no call to `replaceLocation`; and "Go to the home page" in place of both when the sign-out settles after that. A page restored from the browser's cache that sign-out closed calls `replaceLocation('/')` only after the sign-out settles, and a page whose exit and restore both wait on the same sign-out leaves once per visit.
- A dirty editor's `beforeunload` handler does not ask on a closed page, and still asks on an open one.
- `logout()` still sets the in-memory `deliberateLogout` flag and writes nothing to `sessionStorage`.
- Set aside: `pagehide` with `persisted` true on an owned page closes it, resets the title, sets the attribute on `<html>`, and adds the static element with the cover's attribute. A `pagehide` event with no `persisted`, and one on a page with no owner, do nothing. A later `pageshow` calls the reload, with `persisted` true and with `persisted` false, and again on a second `pageshow`, and `history.state` is the same before and after each. The static element's control does the same. `pageshow` with `persisted` true on a page closed by an account change calls `replaceLocation` again. The CSS rule is checked in browser scenario 8, because jsdom does not load `index.css`.
- Back after a set-aside reload: move React Router's browser history to its eighth entry, set the page aside and bring it back with the reload replaced by a function that does nothing, create the router again on the same `window.history` as a reload would, and go back one entry. The reported delta is -1.

Drafts when the page closes:

- A dirty editor's stored draft holds the latest text right after `logout()` is called, right after `pagehide` with `persisted` true, and right after another account's ID first renders, in each case without advancing the 2-second timer.
- An editor that is not dirty writes nothing when the page closes, and neither does a read-only one.
- The page closes right after `clearDraft()` while the hook is still rendered dirty, which is the state between a save's success and React's next commit: storage holds no draft after `logout()`, after `pagehide` with `persisted` true, and after an unmount on a page that an account change closed.
- The page closes right after a revert in place: storage holds no draft.
- The page closes right after the prompt's Discard on a form with no edits: storage holds no draft. With text typed before the Discard, the close writes that text.
- One close writes once: after `logout()` has written a draft, remove it from storage and unmount the editor. Storage holds no draft.
- A `clearDraft()` that was created for a previous item's key and is called after the hook has moved to another item with unsaved changes does not stop that item's draft from being written when the page closes.
- An editor that unmounts on an open page writes nothing: text typed after the last interval write and then abandoned through "Discard changes" is not in storage. Reverting in place, saving, and the prompt's Discard still remove the stored draft.
- A draft write that throws when the page closes does not throw out of `logout()`, the `pagehide` handler, or the unmount.

Navigation state, the dialog, deletion, and dev mode:

- The reader returns nothing for another owner's stamp, for no stamp, and for a state with no stamp on a page with no owner. What it returns has no stamp. `NoteDetail` with another owner's `state.note` fetches and does not render it. `returnTo`, initial tags, linked items, and the selected index still work for the owner.
- One test of the guard uses the real `AuthProvider` and page state: the state is readable for the owner, stays readable while the owner is signed out behind the dialog, and is not readable on a page another account owns.
- The dialog shows the owner's email when it is known, the wording without an account when it is not, and renders with no provider.
- B arriving while A's deletion is pending, and while A's recovery screen is showing: the neutral screen, a replacement to `/app/content` and not to `/account-deleted`, and no teardown.
- The teardown on a closed page clears nothing and does not navigate.
- Dev mode: children render, a request is sent with no token and no owner check, and `logout()` is a no-op, as the existing test asserts. With `dev-user` recorded as the owner, navigation state written through the helper is readable.

**Existing tests this milestone changes.** Update the call or the fixture and keep the assertion. One test's expectation is reversed, and it is named below.

- `src/test/setup.ts` gains the `beforeEach` that resets the page state. It imports the page-state module and nothing that imports `config`.
- `services/api.test.ts` (20 calls) and `pages/DeleteAccountPage.test.tsx` (4 calls) keep their calls to `setupAuthInterceptor` as they are, because its signature does not change. Give each test that sends through the request interceptor an open page whose owner fits its scenario, through step 1's helper. `api.test.ts` also removes the registration after each test, so that a test that calls a handler directly never runs under a registration an earlier test left. The reset in `src/test/setup.ts` cannot do this, because the registration is in `services/api.tsx`, which imports `config`. The tests under "401s during and after account deletion" and "account_deleted terminal 401" describe a second account's response arriving on one page, which the gate now prevents. They still pass, because they call the response handler directly, and they stay as tests of the second line of defense.
- `services/api.test.ts`, `returns a cleanup that ejects the interceptor (no stacking on re-setup)`: this test expects no response handler after the cleanup, which orchestrator decision 13 reverses. Keep what it protects, that setting up twice does not stack interceptors, and replace the rest: after the cleanup both interceptors are still on `api`, a request is refused without being sent, and a second setup leaves one interceptor of each kind. Rename the test to say so. Its helpers `getErrorHandler()` and `getRequestHandler()` take the last handler in each list and keep working, because each list now has exactly one.
- Any test that sends through the request interceptor with a token that is not shaped like a JWT, such as `'test-token'`, now has that token refused. Replace it with `fakeJwt(<the owner>)` and compare against that value.
- Tests that build navigation state by hand set a page owner and add the owner's stamp through the helper. The six that test a writer or a reader are `components/sidebar/Sidebar.test.tsx`, `hooks/useReturnNavigation.test.ts`, `hooks/useQuickCreateLinked.test.ts`, `pages/NoteDetail.test.tsx`, `pages/PromptDetail.test.tsx`, and `pages/AllContent.test.tsx`.
- `components/AuthProvider.test.tsx`: `logout() owns ALL teardown: query cache and Clerk sign-out` keeps its assertions and gains the closed page and the replacement. The tests under `deletion feedback at the auth boundary` keep their assertions. They sign in again as the same account, so the page stays open, and the ones that call `logout()` assert only the deletion attempt store and the session expiry store. This plan's author read them and expects them to pass unchanged. Report it if one does not.

`make frontend-verify` passes.

**Browser run**, against the development Clerk instance. For each scenario, report what you did, what the Network panel showed, and what each account's list held afterward.

1. **The same account signs back in.** As A, open a new note and type a title. End A's session and wait for the dialog. Confirm it names A's email. Produce a held save by pressing the save shortcut while the dialog is up. The editors listen for it on `document`, and `Note.tsx` acts on it only when the note is valid, has unsaved changes, and is not already saving. This has not been tried. Confirm one `POST /notes/` got a 401 before you sign in. Sign in as A. Expected: the editor is still there with its text, the save completes once, and A's list has exactly one such note.
2. **A different account signs in through the dialog.** Repeat the setup with a held save, then sign in as B. Expected: the neutral screen, then `/app/content` as B. No request after B's sign-in carries A's title. B's list does not have the note. A's tags, filters, sidebar, and tab title never appear. Record whether any Clerk modal stayed on screen above the neutral screen. Then sign B out, sign in as A, and confirm that A's list does not have the note either, since the save was dropped.
3. **A new account is created through the dialog.** Repeat the setup of scenario 2. In the dialog, sign up as a new account with a test email address. Expected: the neutral screen, then `/app/content` as the new account, with nothing of A's sent or shown. If the dialog offers no way to sign up, say so in the report. This account can be Milestone 2's deletion account.
4. **Sign-out, then another account.** As A, visit two app pages, for example the content list and a settings page, and then sign out. Expected: a document request for `/` in the Network panel, not an in-app transition, and no "Leave site?" prompt. Sign in as B. Expected: B's workspace with no flash of A's tags, filters, or sidebar. Then the same with unsaved text: as A, type a sentence in a new note and click Log out within 2 seconds of the last keystroke, without saving. Record whether any dialog appeared. Expected: no "Leave site?" prompt and a document request for `/`. Sign in as A and open New note. Expected: the draft prompt offers the whole sentence, including its last words.
5. **Sign-out, then Back.** As A, visit two app pages and sign out. Press Back. Expected: a document request for the earlier app URL, and then what a signed-out visitor to that URL sees, which is the landing page with the sign-in prompt open. Nothing of A's is on screen. If the browser restores the closed document instead, the Network panel shows a document request for `/` and none for the app URL. Expected then: the "Signing out..." screen, and after it the landing page at `/` with no sign-in prompt, because a restored closed page runs its exit again (step 6). Report which of the two happened. Close the prompt and type an app URL such as `/app/settings/general` in the same tab. Expected: the sign-in prompt, and after sign-in, that page. The two pages matter because the sign-out replaces the current history entry, so Back needs an earlier app entry to land on.
6. **Back to A's note after an account change.** As A, create a note, so that its history entry carries the note, and close it to return to the list. End A's session, sign in as B through the dialog, and press Back until the URL is A's note. Expected: "This note does not exist", never A's note. A has to leave the note first because the account change replaces the current history entry.
7. **Two tabs.** With A signed in on two tabs, sign out on tab 2 and sign in there as B. Record what tab 1 shows and when, and then use tab 1. Expected: tab 1 never sends anything as B and never shows B's data inside A's page. It either shows the dialog naming A or closes and loads `/app/content` as B.
8. **A page the browser set aside.** Run every part below in Chrome. Shane runs it again in Safari, which also keeps pages for Back, after the Chrome run passes (his decision 14). Record whether Chrome reports the app page as eligible. In every part, in each browser, record the `persisted` value of the `pageshow` event that fires on return, for example with a listener added in the console before leaving. A part counts as a cache restore in that browser only when the value is `true`.
   - As A, open a note, add a fragment such as `#x` to the URL, and open one of the app's modals or dropdowns. In the console, add a `pageshow` listener that appends an element with visible text to `document.body`. Type another site's URL in the same tab. In a second tab, sign out and sign in as B. Return to the first tab and press Back. Expected: A's note, lists, modal, and tab title are not shown, not even briefly, and neither is the element the listener added. The Network panel shows a new document request, the URL keeps its fragment, and the page loads as B.
   - Repeat without changing accounts. Expected: A's page loads again and shows A's note.
   - Repeat, signing out in the second tab and not signing in. Expected: on Back, nothing of A's is shown, and the page loads signed out, which shows the landing page with the sign-in prompt for that URL.
   - Without changing accounts: as A, open the content list, then a filter that selects by tag, then New note from that filter, so that the note starts with the filter's tags. Type a sentence and, within 2 seconds, type another site's URL in the same tab. The editor has unsaved changes on an open page, so the browser may ask "Leave site?". Leave. If your browser tool cannot answer that prompt, skip the typing, check the rest, and say so in the report. Press Back. Expected: the page loads again, the draft prompt offers the whole sentence, and the filter's tags are still pre-filled. Restore the draft, save or discard it, and press Back once more. Expected: the filter page, reached inside the app with no document request, and one more Back reaches the content list.
9. **Delete account.** With the first deletion account, in this order, because the deletion uses the account up: a re-verification that is cancelled, "Not you? Sign out", and then a deletion that completes and lands on `/account-deleted`. Expected: as before this change, except that sign-out loads a new page. If the development instance does not ask for re-verification, say so in the report.

**Docs.** In `docs/architecture.md`, section 2 (Frontend) has one bullet that describes web auth, the per-request `getToken()` call, the single 401 retry, and holding requests for in-place sign-in. Extend that bullet with the page-owner rule, the request gate and the fact that it is installed when `services/api.tsx` loads and never removed, and the three ways a page ends. Section 16 is a flat list of one-paragraph entries. Add one saying that a page serves one account for the life of the document, that every authenticated request must go through `api` so the gate checks it, that nothing above the boundary in `AuthProvider` may render account data, and that navigation state is read only through the hook.

**Limitations recorded, not fixed here.**

- Drafts and AI keys are still shared between accounts until Milestone 2.
- The tab's history still holds the URLs A visited, as any browser history does, and a reloaded page keeps its URL. B pressing Back to an item of A's sees "does not exist". A search text of A's in a URL's query string appears in the search box of whoever loads that URL.
- If A's session ends while A's page is on a public page and B signs in there, B lands on `/app/content`, and whatever that sign-in was going to do next does not happen (orchestrator decision 15). One such sign-in loses an action: "Sign in to save" on a public shared page. The copy is not saved, no error is shown, and B has to open the share link again and save from there.
- Unsaved text survives a closing page only as a draft. When the browser cannot store the draft, because storage is full or blocked, the text is lost when the page closes. `useDraftAutosave` ignores a failed write, as it does today. For a page the browser set aside, this is a loss the app does not have today, because a page resumed from the browser's cache still has the text.
- When the owner leaves for another site in the same tab and presses Back, the page loads again instead of resuming. Scroll position, the cursor, and the editor's undo history are lost. `returnTo` and a create page's pre-filled tags, URL, and linked item are kept, because the reload keeps the entry's navigation state. Unsaved text is offered by the draft prompt, except in the storage case above.
- A save that was already sent when the page closed has an unknown result. The closed page rejects the response, and the draft stays because the editor never received the success. If the save did reach the server, restoring the draft and saving again creates a duplicate of a new item.
- A browser's swipe-to-go-back preview is an image the browser took before the page was covered. The app cannot change it.
- This plan does not change one case that exists today and is not about accounts: a token refresh that starts before the owner signs back in and returns no token afterward leaves a request held with nothing to send it. The dialog reappears over a signed-in page, and a reload with the draft is the way out.
- A's recovery screen for a deletion that could not be confirmed ends when another account signs in on that page.

## Milestone 2: browser storage

### Goal and outcome

The drafts and AI keys that the browser keeps between pages belong to one account and are read only for that account.

- A's unsaved draft is offered to A only. B opening the same editor on the same browser is offered nothing, and A is offered the draft again after signing back in.
- A's AI provider key is used and shown only on a page that belongs to A. It stays in the browser after A signs out.
- Drafts and keys stored before this change go to one account per browser: the account signed in when the updated app first loads with someone signed in. No other account reads them, then or later. With `VITE_DEV_MODE=true` that account is `dev-user`, so a browser that only ever ran dev mode keeps its drafts and keys.
- Deleting an account removes that account's drafts and AI configuration and nobody else's, including when another account has taken the page over before the deletion is confirmed.
- Under another account, a filter URL of A's shows "Filter not found" with default content-type and sort settings, and nothing done there changes A's stored choices.
- Layout preferences such as sidebar width and page size stay shared between accounts on the same browser, and so does the memory of which items were last open in reading mode.

### Implementation outline

**1. Classify every key.** These are all the browser-storage keys the app's own code reads or writes. `frontend/src` uses no IndexedDB. Clerk's own keys and cookies are Clerk's.

| Key | Written by | Holds | Class | Action |
|---|---|---|---|---|
| `tiddly:draft:<type>:<id>` | `useDraftAutosave` through `draftKey` | Unsaved title, body, tags, and other fields of a note, bookmark, or prompt | Account data | Scope |
| `ai-config` | `aiStore.ts` | AI provider API keys and model choices per use case | Account data, a credential | Scope |
| `tiddly:reading-mode` | `readingModeCache.ts` | Item IDs, each with the time it was last used in reading mode | Browser preference | Leave shared, at this key. Account deletion keeps removing the whole entry (orchestrator decision 18). |
| `ui-preferences` | `uiPreferencesStore.ts` | Full-width layout, page size, sort and view-filter choices per view | Browser preference | Leave shared |
| `sidebar-storage` | `sidebarStore.ts` | Sidebar collapsed state, expanded section names, collapsed collection IDs | Browser preference | Leave shared |
| `content-type-filter` | `contentTypeFilterStore.ts` | Selected content types per view | Browser preference | Leave shared |
| `right-sidebar-width`, `right-sidebar-panel`, `right-sidebar-maximized` | `rightSidebarStore.ts` | Panel width, open panel, maximized | Browser preference | Leave shared |
| `editor_wrap_text`, `editor_line_numbers`, `editor_mono_font` | `ContentEditor.tsx` | Editor display toggles | Browser preference | Leave shared |
| `note_draft_*`, `bookmark_draft_*`, `prompt_draft_*` | Nothing. The editors delete these leftovers from an old version on mount. | Old drafts | Not in use | Leave the cleanup as it is |
| React Query Devtools' own keys | The Devtools panel, in development builds only | The panel's display settings | Not account data | Leave. This plan's author expects the prefix `TanstackQueryDevtools.` from memory and did not find it by searching the installed bundle. Record the real keys in the browser run. |

Four shared entries contain identifiers: `ui-preferences` and `content-type-filter` have keys that embed a filter ID, `sidebar-storage` lists collapsed collection IDs, and `tiddly:reading-mode` lists item IDs. They stay shared (P7, orchestrator decisions 11 and 18). The IDs are UUIDv7, so each holds its creation time and no name or content, and the backend scopes every item, filter, and collection by user. An ID of one account never matches anything of another account's, so a reading-mode entry of A's changes nothing B sees. Scoping the preference stores would give every account default layout settings again on upgrade.

One change keeps a stored choice of one account away from another account's screen and controls. In `pages/AllContent.tsx`, a per-filter choice is read, written, and reset only when the filter is in the current account's fetched filter list, which is when `currentFilter` is defined. Use that one condition for all of these:

- The reads: the content-type selection from `getSelectedTypes('filter:<id>', ...)` and the sort override that `useEffectiveSort` reads for `list:<id>`. Without the filter, both use their defaults.
- The writes: `handleContentTypeToggle` and `useEffectiveSort`'s `setSort`.
- The resets: `clearTypes` and `clearSortOverride` in `handleResetFilters`, and `useEffectiveSort`'s `clearOverride`.

One way is to compute the storage key once, as "no key" when the filter is missing, and have every call skip the store when there is no key. The content query already waits for the filter list, so nothing is fetched with a default sort and then fetched again. Check that the filter's owner sees no change of sort control while the list loads, and report it if they do.

**2. Add one module for account storage.** Follow `chrome-extension/cache-ownership.js`: one function builds the key from a base name and the account, and with no account it returns no key, so nothing is read and nothing is written.

- Keys are `tiddly:u:<userId>:<base>`, with the bases `draft:<type>:<id>` and `ai-config`. Draft keys must not start with `tiddly:draft:`, because a tab still running the old code removes every key with that prefix when an account is deleted.
- The account is the page owner, read from Milestone 1's page state at every call. There is no second binding to keep in step with it. A page with no owner has no key. In dev mode the page owner is `dev-user` (Milestone 1, step 10), so the same rule gives `dev-user`'s keys. The module has no dev-mode case and no fallback account, and it does not import `config`.
- One function removes an account's entries. It takes the user ID as an argument and does not read the page owner, so a caller can remove the entries of an account it has verified from any page (step 6). It collects the names of the matching keys first, with `localStorage.length` and `localStorage.key(i)`, and removes them only after that, because a removal changes which key an index names.

Reading the owner at every call is needed because `aiApi.ts` and the AI store's persistence run outside React. It is safe because a page has one owner for the life of the document.

**3. Prepare storage before `useAuthStatus()` reports the account.** `useDraftAutosave` reads the stored draft in a `useState` initializer on the editor's first render. The editors are under `ProtectedRoute`, which renders its outlet only after `useAuthStatus()` reports an account.

Milestone 1's boundary records the owner in a layout effect, and `useAuthStatus()` reports the account only in the render after that. Do the storage work in that same layout effect. Put it in one function that takes the user ID and does these in order:

1. Run step 4 for the user ID that is about to become the owner.
2. Record the owner. Account storage now has a key.
3. Hydrate the AI store.

In dev mode, `main.tsx` calls the same function with `dev-user` before it renders (Milestone 1, step 10). The function takes a second argument that says whether to run its first step. The boundary always passes true. `main.tsx` passes true only when `VITE_DEV_MODE` is `'true'`, and false when dev mode comes only from a missing Clerk key, so that page gets its owner and its store and claims nothing (orchestrator decision 16). `config.ts` exports only `isDevMode`, which is true in both cases, so export the first condition from `config.ts` as a second constant for `main.tsx` to read.

Do not reset the AI store here. A document records its owner once, the store holds its defaults until then, and before then the storage adapter writes nothing. A reset made after the owner is recorded would be written over the stored configuration and erase the key (item 11 under "What the code does today"). When the function runs a second time, as it does in a development build under `StrictMode`, the owner is already recorded and it does nothing.

Tests:

- Milestone 1's global reset does not touch the AI store, and `src/test/setup.ts` does not import it. A module that the setup file loads is loaded before a test file's mocks apply (item 23 under "What the code does today"). The test files that use the store keep resetting it themselves, as `aiStore.test.ts`, `aiApi.test.ts`, `SettingsAI.test.tsx`, `AuthProvider.test.tsx`, and `DeleteAccountPage.test.tsx` do today.
- A store reset made on a page with no owner writes nothing, because the storage adapter has no key then. The global reset runs first, so the resets those files make in `beforeEach` are of this kind.
- A test that reads or writes account storage without mounting `AuthProvider` sets a page owner with Milestone 1's helper.
- A test that mounts the real `AuthProvider` after another test left a key in the store resets the store first. Hydration keeps what is in memory when storage has nothing.

**4. Give unowned entries to one account.** This builds Shane's decision 2 and orchestrator decisions 8, 9, 16, and 17. It runs when a page records its owner, so only when a user ID is known and never on a page with no owner. In dev mode it runs for `dev-user`, and only when dev mode was set with `VITE_DEV_MODE=true` (step 3). It is synchronous and uses no lock.

The marker key `tiddly:unowned-storage-claimed` holds the claimant's user ID.

1. Read the marker. If the read throws, stop: this load claims nothing.
2. If the marker is absent, write the user ID into it. If that write throws, stop. The next signed-in load tries again.
3. If the marker names a different account, stop. Read nothing at the old keys and delete nothing there.
4. Otherwise this account is the claimant. Go through the unowned keys in this order: `ai-config` first, because it holds a credential, then every `tiddly:draft:*` key. Collect the names of the draft keys first, with `localStorage.length` and `localStorage.key(i)`, and write or remove only after that, because a write or a removal changes which key an index names. The claim does not read, move, or remove `tiddly:reading-mode`. Handle each key in its own `try`/`catch`, so that one failure does not stop the rest. For each: decide what to store by the rules below. When there is something to store, write it under the account's key, and only after that write has succeeded remove the old key. If the write throws, leave the old entry where it is. The next time this account's page records its owner, rule 4 tries again.

Rule 4 runs every time one of the claimant's pages records its owner. That makes it the way an interrupted claim finishes and the way a later unowned entry is adopted. There is no separate "claim complete" state.

What to store:

- **AI configuration.** The value at `ai-config` is what Zustand's `persist` wrote: `{ "state": { "useCaseConfigs": { ... } }, "version": 0 }`, with one row per use case, each `{ apiKey, model }`. Read `state.useCaseConfigs`. A check of a top-level `useCaseConfigs` finds nothing and would discard every stored key. Check these four cases in this order and apply the first that fits:
  - **Unreadable.** The value does not parse, or `state.useCaseConfigs` is not a plain object, which includes null and an array, or the map is not well-formed and, once normalized, has no API key and no model, such as `{ suggestions: null }`. Remove it, store nothing, and leave the account's configuration as it is. A map is well-formed when every use case in `ALL_USE_CASES` has a row that is a plain object whose `apiKey` and `model` are each a string or `null`. The old store always writes such a map: its state starts with all four rows, and `clearApiKey` and `clearAllKeys` set a row to `{ apiKey: null, model: null }` and remove none.
  - **Empty.** The map is well-formed and, once normalized, no use case in it has an API key or a model. Store the default configuration under the account's key, replacing what is there, and remove the unowned value. This is the value the old code writes when a person clears their keys, and a cleared key must not stay stored for the account. The old code writes the same value when any account is deleted in that browser, and the claim cannot tell the two apart.
  - **The account has no configuration.** Nothing is stored at the account's key. Store the normalized configuration there and remove the unowned value.
  - **The account has a configuration.** A value is stored at the account's key, even one with no key in it. Keep the account's and remove the unowned value. The stored value carries no time, so the claim cannot tell which is newer, and a key the person stored through the new code must not be replaced by an older one.

  Normalizing builds a full map: for each use case in `ALL_USE_CASES`, take `apiKey` and `model` from the stored row when each is a string that is not empty and not only whitespace, use `null` otherwise, and drop rows for use cases the app does not know. The cases above look for a key or a model in the normalized map. Hydration replaces the whole map with the stored one, and `SettingsAI.tsx` reads every use case's row, so a stored map with a missing or malformed row would break that page (item 11 under "What the code does today"). Put the function next to `ALL_USE_CASES` in `aiStore.ts`.
- **Draft.** With no draft at the account's key, move the value unchanged. With one, the unowned draft replaces it only when the unowned draft's `savedAt` is readable and the account's is unreadable or earlier. A `savedAt` is readable when it is a finite number. So a readable draft beats an unreadable one on either side, and the account's draft stays when neither is readable.

For a draft, the later entry wins, by the time each carries. A draft's `savedAt` is the time of its last write, not of the last edit, and that is enough: a draft left at an old key by a failed move is older than any draft the account wrote after it, so it never replaces one. The AI configuration carries no time, which is why its rules do not compare.

The AI store's persisted shape and version stay as they are, so a moved `ai-config` value hydrates with no migration.

What the claim does and does not guarantee:

- **It is not exclusive, and it can lose a write.** `localStorage` has no lock. Code from before this change that writes an old key between the claimant's read of that key and its removal loses that write. Two tabs that record owners at the same moment are the same account in nearly every case, because Clerk allows one signed-in account per browser, but Clerk tells other tabs about a sign-out after the fact, so the marker's read and write are not atomic either.
- **An interrupted claim.** The marker is written first, so an account that signs in later is not the claimant and takes nothing. The claimant's next load moves what is left.
- **A browser with no room.** An entry that cannot be written under the account's key stays at its old key, where no account reads it, until a later load has room. An AI key left behind this way does not replace a key the person enters in the meantime, because the account then has a configuration, and a draft left behind does not replace a later draft. If the item was saved in the meantime, the account has no draft for it, so the older draft is moved and offered once, and the person can discard it.
- **A tab that was already open on the old code.** It still holds, in memory, the configuration it hydrated before the claim, and it shows and uses that until it is closed or reloaded. When that tab changes the configuration, it writes its whole state to `ai-config`, including a key the person has since replaced or cleared through the new code. The rules above keep that state away from a configuration the account already has: the claimant adopts it only when the account has none, and clears the account's keys when it holds no key and no model. Its editors write drafts to the old keys, which the claimant adopts by `savedAt`.
- **A fresh load of a reverted build.** The old keys are empty only in a browser where the claimant's move finished and no tab on the old code has written an old key since. There the reverted build shows no stored AI key and offers no earlier drafts. In any other browser it reads what is at the old keys. Whatever a person enters there is written to the old keys and is shared between accounts for as long as the reverted build runs, as it is today. When the new build returns, the claimant adopts the drafts. It adopts an AI configuration only if the account has none stored, so a key entered during the revert by a person whose account already had a stored configuration, including one left by clearing a key, is dropped, and the stored one is used. The entries under `tiddly:u:` stay untouched and are read again then. Do not copy account entries back to the old keys to soften a revert. Put this paragraph and the one before it in the pull request description.
- **Never remove the marker.** Removing it would hand whatever sits at the old keys to the next account that signs in.

**5. Move the two consumers onto account storage.**

- **Drafts.** `draftKey` builds the account's key. The three editors and `useDraftAutosave` handle a missing key by neither reading nor writing. The page keeps its owner while the owner is signed out, so autosave keeps running under the dialog, which the dialog's text promises.
- **AI configuration.** The store persists through a storage adapter that looks up the account's key on every call, reads nothing and writes nothing when the page has no owner, is synchronous, and catches the errors `localStorage` throws. Without the last, a full storage would throw out of `setApiKey`. The store does not hydrate when the module is created. It hydrates once, in step 3, in dev mode too. `aiStore.ts` does not import `config`. `aiApi.ts` and `SettingsAI.tsx` keep reading the store.

Delete `clearAllDrafts` and the comment in `drafts.ts` that describes browser-wide clearing as an accepted limitation. Replace the tests of the deleted function with tests of the per-account removal that assert at least as much. `readingModeCache.ts` keeps its key, its functions, and `clearReadingModeCache`. Only the comment at its top changes: it says that draft keys are not namespaced by user either and names `clearAllDrafts`, and both stop being true.

**6. Remove one account's entries when its deletion is confirmed.**

Removing an account's stored entries is one function, the one from step 2. It removes every key under that account's prefix, and if that account is the claimant, it also removes the unowned drafts and `ai-config` that are present and keeps the marker. It does not touch `tiddly:reading-mode`. It never throws. It has no check for another account being active, because it cannot touch another account's keys (orchestrator decision 6). Its caller passes a user ID it has verified as deleted. A caller that does not know the user ID removes nothing. Leaving the page, clearing the query cache, and signing out stay behind the existing takeover checks.

Call it from three places:

- **The teardown.** In `runAccountDeletedTeardown`, replace the two browser-wide clears of AI keys and drafts with: reset the AI store in memory, then call the function for `targetUserId`, in that order, because the reset writes through the store's persistence. When `targetUserId` is null, do neither. Leave the third clear as it is: `clearReadingModeCache()` removes the whole reading-mode entry every time the teardown runs, with a target or without one, which is what it does today (orchestrator decision 18). Replace the comment that says keys and drafts are browser-wide.
- **The attempt.** In `runDeletionAttempt`, call it for the target once the attempt has evidence that the target is deleted, before the `if (!tookOver())` that guards the call to `runAccountDeletedTeardown`, so that it also runs when another account has taken over. The attempt stops waiting for evidence once another account has taken over, so it can act only on evidence it has received by then.
- **The API client.** In the 401 handler, when the error code is `account_deleted` and the request's sender is known, call it for the sender before the checks that compare the sender with the active account. Do this on a closed page and on a page with no registration too, before the rejection of Milestone 1, step 2. In those two cases it is the only thing the handler does: the page does not reopen, nothing is published to the page, and the original error is rejected unchanged. The sender is always the page owner, because the gate sends nothing else.

Shane's decision 6 needs no change in this step: the base branch already removed the message (Milestone 1, step 9).

**7. Update the copy and the docs.**

- Add this sentence after the existing sentence about local storage in `SettingsAI.tsx` and in `frontend/src/content/prose/ai-features.md` (Shane's decision 7): "It stays in this browser after you sign out, and only your account can use it here. Remove it before you leave a shared computer."
- `docs/architecture.md`, section 16: account data in `localStorage` goes through the account storage module and never under a bare key, a new persisted store has to be classified as account data or browser preference, the reading-mode memory is shared between accounts on purpose, and the marker key must never be removed.
- `AGENTS.md`: one line under the frontend architecture notes for the same rules and Milestone 1's rule about navigation state, because it is the file agents read first.
- `.env.example` and `README.md` each say that an empty `VITE_CLERK_PUBLISHABLE_KEY` puts the frontend in dev mode: the comment above the variable in `.env.example`, and the variable's line in `README.md`'s list of key settings. Add one line at each place: drafts and AI keys stored in a browser before this change carry over to dev mode only when `VITE_DEV_MODE=true` is set.
- Checked and unchanged: `frontend/src/content/prose/privacy.md` says nothing about browser storage of drafts or keys, and this work changes neither what is sent to AI providers nor when. `frontend/src/content/data/faq.json` says nothing about where drafts or keys are stored. `tips.json` says keys live in browser `localStorage` only, which stays true.
- No backend code changes, so `backend/tests/security/` needs no update. Per `AGENTS.md`, still remind the user in the final report to run the deployed security tests after an auth change.

### Definition of done

**Tests to write first.**

- Account storage: a page with no owner gives no key, no read, and no write. The key format. Removing one account's entries leaves another's and the shared preferences.
- The AI key survives preparation: on a fresh page with a key already stored under the account, the key is in the store after the owner is recorded, and the stored value is unchanged. The same holds for a key the claim has just moved. The same holds when the layout effect runs, is cleaned up, and runs again, as under `StrictMode`.
- The claim, first load: an unowned draft and an unowned AI configuration move to the first account, the old keys are gone, and the marker holds that account's ID. `tiddly:reading-mode` is exactly as it was. Nothing happens on a page with no owner. Running it twice changes nothing. A malformed value does not throw.
- The claim in dev mode: the function of step 3, called with `dev-user`, moves an unowned draft and an unowned AI configuration under `tiddly:u:dev-user:`, and the store then holds the moved key. Called with `dev-user` and the claim turned off, it records the owner, moves nothing, and writes no marker.
- The stored shape: every claim test puts `ai-config` in storage as `{ state: { useCaseConfigs }, version: 0 }`, built by one fixture helper. One test pins that helper to the store: it sets a key through `useAIStore` on an owned page and asserts that the value in storage has the shape the helper builds.
- The claim, other accounts: an account that is not the claimant reads nothing and deletes nothing at the old keys, both right after the claim and for an old key written later.
- The claim, interrupted: after one key has moved and the rest have not, another account takes nothing, and the claimant's next load moves the rest.
- The claim, storage errors: a marker read that throws stops the claim and does not stop the page. A marker write that throws does the same. An entry write that throws leaves the old entry at its old key, still moves the other keys, and succeeds at the next load.
- Adoption for the claimant: an old draft key written after the claim moves to the claimant at its next load. The later draft wins in both directions. A draft whose `savedAt` is not a finite number loses to one whose `savedAt` is, on either side, and the account's draft stays when neither is.
- Listing keys: with several unowned drafts in storage, one load moves every one of them, and one call of the removal function removes every key under the account's prefix.
- AI configuration, unreadable: a value that does not parse, one with no `state`, one with a top-level `useCaseConfigs` and no `state`, one whose `state.useCaseConfigs` is null or an array, and one whose `state.useCaseConfigs` is `{ suggestions: null }` are each removed, with and without an existing account configuration, and an existing key survives.
- AI configuration, normalizing: a stored map with only a `suggestions` row, which holds a key, is stored for the account with all four rows. A row that is not an object, a key that is not a string, and a row for an unknown use case each come out as the default or are dropped. An `apiKey` or a `model` that is an empty or whitespace-only string comes out as `null`, and a well-formed map that holds only such strings clears the account's keys. `SettingsAI` renders after the store hydrates from the result.
- AI configuration, a key cleared in a tab on the old code: the account has a key, and the unowned value has no key and no model. After the next load the account's configuration is the default, the stored value under the account's key has no key, and the unowned value is gone. A later unowned value that holds the old key does not bring it back.
- AI configuration, a move that failed: the first load's write under the account's key throws, so the unowned value stays. A new key is then stored through `useAIStore`. After the next load the account still has the new key, and the unowned value is gone.
- AI configuration, an account deleted by the old code in another tab: storage holds what the old teardown leaves, which is an `ai-config` with no key and no model and no `tiddly:draft:` keys. After the claimant's next load its keys are cleared, its drafts under `tiddly:u:` are untouched, and nothing throws.
- AI configuration, a later value with a key: with no configuration stored for the account it is adopted, and with one stored it is removed and the account's stays.
- A store reset on a page with no owner changes nothing in `localStorage`, with entries present for `dev-user` and for another account.
- Drafts: A's new-note draft is not offered to B and is offered to A again. Autosave keeps writing while the owner is signed out behind the dialog.
- AI configuration: under B the store has no key of A's, `aiApi` sends no `X-LLM-Api-Key`, and `SettingsAI` shows none. Under A again the key is back. Nothing is read on a page with no owner. A `localStorage` write that throws does not throw out of `setApiKey`. Tier gating is unchanged: a Free account still sees the Pro message and no key field.
- The boundary with storage: the editor stays mounted, with its draft key unchanged, through A, signed out, A.
- Account deletion: A's entries are removed and B's stay. A deletion confirmed after B is active removes A's entries, leaves B's, does not clear the query cache, and does not navigate. An `account_deleted` 401 on a closed page removes the sender's entries, leaves the page closed, and rejects with the original error. An `account_deleted` 401 with no known sender, and a teardown with no target, remove no account's draft or AI configuration. The teardown still removes the shared reading-mode entry. Deleting the claimant also removes the unowned drafts and `ai-config` present and keeps the marker.
- The reading-mode memory: the removal function leaves `tiddly:reading-mode` in place. The teardown removes it, with a target and with none, as it does today.
- Per-filter choices: on a filter the account does not have, the content-type selection and the sort are the defaults even when the stores hold a choice for that ID, and toggling a content type, changing the sort, and resetting the filters there leave the stored choices for that ID unchanged. On the account's own filter the stored choices apply and the controls write them.

**Existing tests this milestone changes.** Four test files name bare draft keys and move to the account's keys: `utils/drafts.test.ts`, `hooks/useDraftAutosave.test.ts`, `components/AuthProvider.test.tsx`, and `pages/DeleteAccountPage.test.tsx`. A test that does not mount `AuthProvider` sets a page owner through Milestone 1's helper.

- In `AuthProvider.test.tsx`, the test `clears the deleted user's BYOK keys + drafts + reading-mode cache and navigates to the terminal page` calls `onAccountDeleted(null)` at line 336 and asserts that the key, the draft, and the reading-mode entry are gone. Under step 6 a null target removes no key and no draft. Pass the ID of the account whose entries the test stores, store the key and the draft under that account, and store a second account's key and draft beside them. If the test kept seeding a bare draft key, its "is gone" assertion could not tell a working removal from one that never ran. Its reading-mode assertion stays as it is, because the teardown still removes that entry. The two tests after it also pass `null` and assert nothing about stored keys or drafts, so they stay as they are.
- In `DeleteAccountPage.test.tsx`, the tests that assert a draft survives a takeover keep that assertion for an unconfirmed deletion.
- `components/Note.test.tsx`, `components/Bookmark.test.tsx`, and `components/Prompt.test.tsx` replace `window.localStorage` with a mock that has `getItem`, `setItem`, `removeItem`, and `clear` only. Code that lists keys finds none through that mock and reports no failure. Add `length` and `key` to the mock in any of these files whose tests come to run the claim or the removal.
- The three test files that cover only the reading-mode memory do not change: `utils/readingModeCache.test.ts`, `components/CodeMirrorEditorReadingModePersistence.test.tsx`, and `components/CodeMirrorEditorTocReadingMode.test.tsx`. That memory keeps its key and needs no page owner.

`make frontend-verify` passes.

**Browser run**, reading `localStorage` in developer tools each time.

1. **A draft seen from each account.** As A, type in a new note, wait 3 seconds, and sign out. As B, open New note. Expected: no restore prompt, and a key `tiddly:u:<A's ID>:draft:note:new` in storage. Sign out and in as A, open New note. Expected: the prompt offers A's text.
2. **An AI key seen from each account.** As A, save a fake key in Settings, AI Configuration, then sign out. As B, open the same page. Expected: no key, "Show API key" reveals nothing, and an AI suggestion request carries no `X-LLM-Api-Key` header. As A again, after a full page load: the key is there. Storage has `tiddly:u:<A's ID>:ai-config` with the key and no `ai-config`.
3. **The claim.** In a browser profile with the marker absent, signed out, create two entries by hand: a `tiddly:draft:note:new` entry in the old format, `{ data, savedAt }`, and an `ai-config` entry in the shape the app stores, `{"state":{"useCaseConfigs":{"suggestions":{"apiKey":"<fake key 1>","model":null},"transform":{"apiKey":null,"model":null},"auto_complete":{"apiKey":null,"model":null},"chat":{"apiKey":null,"model":null}}},"version":0}`. A value copied from `localStorage` in a browser that runs the code from before this change is the surest source of that shape. Load the app signed out. Expected: both untouched. Sign in as A. Expected: both are under A's prefix, the old keys are gone, the marker holds A's user ID, and Settings shows fake key 1. Sign out and in as B. Expected: B is offered nothing. Create `ai-config` again by hand with fake key 2, and reload as B. Expected: it stays where it is, and B's configuration is empty. Sign out and in as A. Expected: A's configuration still holds fake key 1, and the old key is gone. Create `ai-config` once more with every key and model `null`, and reload as A. Expected: Settings shows no key for A, the stored value under A's prefix has no key, and the old key is gone.
4. **A filter URL under another account.** As A, open a filter, change its sort and its content-type selection, and copy the URL. Sign out, sign in as B, and open the URL. Expected: "Filter not found" with default sort and content types. As B, toggle a content type and change the sort there. Sign out, sign in as A, and open the filter. Expected: A's sort and content-type selection are as A left them.
5. **Delete account.** Store a draft and a fake key for both the second deletion account and B, and open one item in reading mode as each, so that `tiddly:reading-mode` lists both. Delete the second deletion account. Expected: its draft and key are gone, and B's draft and key and the layout preferences remain. `tiddly:reading-mode` is gone for the whole browser, as it is after a deletion today.
6. **Dev mode.** With `VITE_DEV_MODE=true`, in a browser profile with the marker absent, create by hand the same two old-format entries as in scenario 3, and load the app. Expected: both are under `tiddly:u:dev-user:`, the old keys are gone, the marker holds `dev-user`, Settings shows the fake key, and New note offers the draft. Then run once more with `VITE_DEV_MODE` off and the Clerk publishable key empty, in a browser profile with the marker absent and the same two entries created by hand, and load the app. Expected: the app runs as `dev-user` with no sign-in, both entries are still at their old keys, the marker is absent, and no key in storage starts with `tiddly:u:dev-user:`. The API is not in dev mode in this run, so the app's requests fail, and the check is what `localStorage` holds. Give the frontend the empty key without printing or editing the root `.env`, for example on the command line that starts it. Vite's documentation says a variable set there takes priority over `.env`, which this plan's author recalls and did not check.
7. Rerun Milestone 1's scenarios 1, 2, and 6, since this milestone changes what happens when a page records its owner. In scenario 2, also open New note as B. Expected: no draft prompt. After signing back in as A, New note offers the draft with the title A typed.

**Limitations recorded, not fixed here.**

- This is a boundary inside the app, not encryption. An account's entries stay on disk under its ID, and anyone who can open the browser profile's developer tools can read them, including an AI key.
- On a shared browser, the claimant gets every unowned draft and key. That is Shane's decision 2. A draft for another account's existing item moves under the claimant's ID, is never offered because the item does not load for that account, and stays until the claimant is deleted in that browser.
- While code from before this change still runs in a browser, in a tab that was already open or after a revert, a draft it writes goes to the claimant, whoever wrote it (orchestrator decision 8). The entry sits at the old key until the claimant signs in on the new build. If the claimant's account is deleted, later entries of this kind are never adopted and never removed.
- An AI configuration that such code writes reaches an account that already has a stored configuration in one case only: with no key and no model, it clears the account's keys (orchestrator decision 17). So a key replaced or a model changed in an old tab or under a reverted build is dropped at the claimant's next load, the stored configuration is used, and the person makes the change again. On a shared browser, another account that clears its keys or is deleted in an old tab clears the claimant's stored keys, and the claimant enters them again.
- The claim is not exclusive and can lose a write, in the cases step 4 lists.
- On an origin that runs both in dev mode and with real sign-in, such as a developer's `localhost`, `dev-user` and the real account are different accounts. Whichever loads the updated app first, with real sign-in or with `VITE_DEV_MODE=true`, is the claimant, and the other starts with no drafts and no keys. A build that is in dev mode only because its Clerk key is missing, such as a deployment that lost the key, claims nothing: the unowned entries stay at the old keys, unread, until a load with real sign-in or with `VITE_DEV_MODE=true`. Whatever is typed or stored during such a build is under `dev-user`.
- An unowned entry that cannot be written under the claimant's key, because storage is full or blocked, stays at its old key and is not available to the claimant until a later load can write it.
- Deletion removes the stored entries once. Another open tab of the deleted account still has its editor mounted behind the sign-in dialog, and its autosave writes the draft again within 2 seconds, until that tab is closed or reloaded.
- A deleted account's entries also stay in the browser when the confirmation arrives after the closed page has been replaced, and when the account is deleted from another device. No other account can read them.
- Filter and collection IDs in the shared preference stores stay in the browser after an account is deleted, which is what the Delete account page does today.
- The reading-mode memory is shared between accounts (orchestrator decision 18). It lists the IDs of items that any account on the browser left in reading mode, with the time of each, and it stays after a sign-out. A confirmed account deletion on that browser removes all of it, so another account's items open in the default mode again. Both are what the app does today.
- While A's session is expired, an AI request from A's page still carries A's key to Tiddly's API, which rejects the request at authentication (orchestrator decision 12).

## Documentation to read before starting

Read these before Milestone 1. The first six are from the builder's investigation. This plan's author opened the third, for the order of steps in `signOut`, and the seventh. The last six were added from memory or from a reviewer's report and were not opened while writing this plan, so check that each says what the plan relies on.

- [Clerk's SignIn component reference](https://clerk.com/docs/react/reference/components/authentication/sign-in)
- [Clerk JS 5.128.3 sign-in component context source](https://github.com/clerk/javascript/blob/%40clerk/clerk-js%405.128.3/packages/clerk-js/src/ui/contexts/components/SignIn.ts)
- [Clerk JS 5.128.3 core source, with sign-out, navigation, and the cross-tab listeners](https://github.com/clerk/javascript/blob/%40clerk/clerk-js%405.128.3/packages/clerk-js/src/core/clerk.ts)
- [Clerk JS 5.128.3 token refresh source](https://github.com/clerk/javascript/blob/%40clerk/clerk-js%405.128.3/packages/clerk-js/src/core/auth/AuthCookieService.ts)
- [Clerk's session options and revocation guide](https://clerk.com/docs/guides/secure/session-options)
- [The HTML Standard on Web Storage](https://html.spec.whatwg.org/multipage/webstorage.html)
- [Clerk: test emails and phones](https://clerk.com/docs/guides/development/testing/test-emails-and-phones)
- [The HTML Standard on navigation, including navigation to a fragment](https://html.spec.whatwg.org/multipage/browsing-the-web.html#navigate)
- [web.dev's guide to the back/forward cache](https://web.dev/articles/bfcache)
- [MDN on the `pageshow` event](https://developer.mozilla.org/en-US/docs/Web/API/Window/pageshow_event)
- [MDN on the `pagehide` event](https://developer.mozilla.org/en-US/docs/Web/API/Window/pagehide_event)
- [Zustand's persist middleware reference](https://zustand.docs.pmnd.rs/middlewares/persist)
- [Vitest's `vi.mock` reference, for modules that a setup file has already loaded](https://vitest.dev/api/vi#vi-mock)

In this repository: `chrome-extension/cache-ownership.js` for the key-per-owner pattern, `docs/implementation_plans/2026-07-02-clerk-migration.md` for the session-expiry contract the dialog implements, and `docs/architecture.md` sections 2, 5, and 16.

## What each milestone report contains

- The tests added, and for each new test the failure you saw before the fix.
- The `make frontend-verify` result.
- Each browser scenario: what you did, what you observed, and the evidence (requests with the account each was sent as, list contents, storage keys). Say which scenarios you could not run and why.
- Every existing test you changed, with its name and what changed.
- Every working assumption you challenge, with the evidence, and anything in the code that this plan describes wrongly.
- For Milestone 1: whether the app page is eligible for the back/forward cache, the `persisted` value of each `pageshow` you recorded, whether a restored page showed anything of A's before it reloaded, whether Back after that reload moved one entry inside the app, what a second tab showed, whether a Clerk modal stayed above the neutral screen, whether the dialog offers sign-up, and what Log out did with unsaved text, including any dialog that appeared.
- For Milestone 2: the keys React Query Devtools wrote, whether the filter's owner saw the sort control change while the list loaded, and the result of the dev-mode run.
