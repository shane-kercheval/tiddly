# Take down a public share

The operator decides whether to take down a shared page under the [Acceptable Use section of the Terms of Service](../../frontend/src/content/prose/terms.md#acceptable-use). Reports to `support@tiddly.me` arrive in the operator's iCloud inbox. Check Junk too. Inbox controls are the only limit on report volume. Tiddly has no content filter for public shares.

## First offense

1. After Shane approves the connection, run this command from a terminal linked to the Tiddly Railway project. Use a current Railway CLI, a registered Railway SSH key, and local `psql`. The CLI opens `psql` through an SSH tunnel to the private Postgres service. [Railway database shell documentation](https://docs.railway.com/cli/connect)

   ```sh
   PSQL_HISTORY=/dev/null railway connect Postgres-production --environment production --ssh
   ```

   To prove the route without writing data, run this in the resulting `psql` session. The query must return `1`.

   ```sql
   \set route_check 1
   BEGIN READ ONLY;
   SELECT :route_check;
   ROLLBACK;
   ```

   A production write requires approval for that specific change. Show the exact command and obtain approval before running it.
2. Take the type and token from `https://tiddly.me/shared/{bookmarks|notes|prompts}/{token}`. Use `bookmarks`, `notes`, or `prompts` as the table name, according to the type in the URL. The token goes into production SQL. Continue only if the token is exactly 43 characters and each is a letter, digit, `-`, or `_`. The generator, `secrets.token_urlsafe(32)`, uses ASCII letters and digits.

   ```sql
   SELECT id, user_id, is_public, deleted_at FROM <table> WHERE public_token = '<token>';
   ```

   If a row matches, proceed to step 3 regardless of `is_public` and `deleted_at`. Unpublishing through the share controls keeps `public_token`, so republishing can restore a URL that already returns `404`. Restoring an item from Trash clears `deleted_at` and keeps the sharing fields, so the URL can also come back after a restore. If no row matches but the share page still loads, stop because the session is connected to the wrong database. If no row matches and the share page is unavailable, the table no longer has the reported token, as when it has been rotated or cleared, so the URL cannot come back.

3. After approval, unpublish the item and clear the token in one statement. The `ck_bookmark_public_requires_token`, `ck_note_public_requires_token`, and `ck_prompt_public_requires_token` constraints require a token while the item is public. This write leaves `updated_at` alone and creates no version-history entry, as with the owner-side share endpoints. If the owner republishes, Tiddly issues a new token and the reported URL stays invalid.

   ```sql
   UPDATE <table> SET is_public = false, public_token = NULL WHERE public_token = '<token>';
   ```

4. Confirm the update affected one row. As a signed-out visitor, confirm `GET /public/<type>/<token>` returns `404` from the API and the original share page says "This shared item isn't available". Successful public API reads carry `Cache-Control: public, max-age=0, must-revalidate`, so a browser revalidates a cached response on the next request.
5. If the owner should be notified, use the row's `user_id` to find `users.external_auth_id` and look up their email in Clerk. `users.email` can be null. Write from `support@tiddly.me` because the backend has no outbound email integration.

## Apparent child sexual abuse material

Unpublish the share with step 3, and do not delete the item or the account. Report it to NCMEC's CyberTipline (https://report.cybertip.org/) as soon as reasonably possible, and keep the content and the account's data for at least one year after the report. US law requires this of a provider that learns of it (18 U.S.C. 2258A, subsections (a) and (h)).

1. **Copy the account before unpublishing.** After Shane approves the connection, open `psql` from a terminal linked to the Tiddly Railway project as in First offense step 1. Keep that session open through step 3.

   ```sh
   PSQL_HISTORY=/dev/null railway connect Postgres-production --environment production --ssh
   ```

   Use [First offense](#first-offense) step 2 to find the item table, item ID, and internal user ID for the reported URL. Use the internal ID to find the Clerk ID.

   ```sql
   \set hold_user_id '<verified internal user UUID>'
   SELECT external_auth_id FROM public.users WHERE id = :'hold_user_id'::uuid;
   ```

   In a second terminal, run the Clerk export from the repository root so the Clerk CLI finds the linked application's key. Export the Clerk user record, which includes email addresses and linked identities even when `users.email` is null. The loop fetches every page of sessions Clerk still returns for the user. Both endpoints are read-only. [Clerk user records](https://clerk.com/docs/guides/users/managing) · [Clerk session listing](https://clerk.com/docs/reference/backend/sessions/get-session-list)

   ```sh
   SHARE_HOLD_DIR=$(umask 077; mktemp -d)
   clerk_user_id='<Clerk user ID from external_auth_id>'
   (
     umask 077
     if ! clerk api --instance prod -X GET "/users/$clerk_user_id" > "$SHARE_HOLD_DIR/user.json" ||
        ! jq -e --arg id "$clerk_user_id" '.id == $id' "$SHARE_HOLD_DIR/user.json" > /dev/null; then
       printf 'null\n' > "$SHARE_HOLD_DIR/user.json"
       echo 'Clerk user export failed. Record the reason.'
     fi

     offset=0
     while true; do
       page="$SHARE_HOLD_DIR/sessions-$offset.json"
       if ! clerk api --instance prod -X GET "/sessions?user_id=$clerk_user_id&paginated=true&limit=500&offset=$offset" > "$page" ||
          ! page_length=$(jq -e '.data | if type == "array" then length else error("Expected a sessions array") end' "$page"); then
         rm -f -- "$page"
         echo "Clerk session export failed at offset $offset. Record the reason."
         break
       fi
       offset=$((offset + page_length))
       if [ "$page_length" -lt 500 ]; then
         break
       fi
     done

     if [ -f "$SHARE_HOLD_DIR/sessions-0.json" ]; then
       jq -cs '[.[].data[]]' "$SHARE_HOLD_DIR"/sessions-*.json > "$SHARE_HOLD_DIR/sessions.json"
     else
       printf 'null\n' > "$SHARE_HOLD_DIR/sessions.json"
     fi
   )
   echo "$SHARE_HOLD_DIR"
   ```

   If either export fails, record why in `hold_clerk_export_notes` below. The commands above retain the pages that succeeded and use JSON `null` for an export with no successful response. Return to the original `psql` session and use the absolute directory path printed by `echo` in the two file-reading variables.

   Generate a new report UUID. Name the schema `share_hold_` followed by the UUID's 32 lowercase hexadecimal characters without hyphens. `CREATE SCHEMA` fails if that name already exists. Keep the schema out of the app and migration search paths.

   The API, `ai-usage-flush`, and `cleanup` use the same database role as this session and can technically read the schema. No app or cron query names it. Record the names of the people who can open the production database in `hold_readers`.

   Set the report variables and run the read-only JSON check before starting the transaction. Replace the export-notes placeholder with the failure reason or the empty string `''` if both exports succeeded. The check must return `object` or `null` for the user and `array` or `null` for sessions. Stop and correct the export files if the check errors or returns other types.

   ```sql
   \set ON_ERROR_STOP on
   \set hold_user_id '<verified internal user UUID>'
   \set hold_schema 'share_hold_<report UUID without hyphens>'
   \set hold_reported_url '<reported share URL>'
   \set hold_item_table '<bookmarks, notes, or prompts>'
   \set hold_item_id '<verified item UUID>'
   \set hold_clerk_user `jq -c . "<absolute export directory>/user.json"`
   \set hold_clerk_sessions `jq -c . "<absolute export directory>/sessions.json"`
   \set hold_clerk_export_notes '<reason the Clerk export failed, or empty>'
   \set hold_readers '<names of people who can open the production database>'
   SELECT jsonb_typeof(:'hold_clerk_user'::jsonb), jsonb_typeof(:'hold_clerk_sessions'::jsonb);
   ```

   Show Shane the full copy and check blocks from steps 1 and 2 with their values filled in and obtain one approval for both blocks before running them. The copy uses one repeatable-read transaction. `CREATE TABLE ... AS SELECT` copies all columns and makes tables independent of the live tables. The copy includes Trash, archived items, and content history. Leave out `deleted_identities`, which contains deletion markers, and `alembic_version`, which tracks migrations.

   ```sql
   BEGIN ISOLATION LEVEL REPEATABLE READ;
   CREATE SCHEMA :"hold_schema";

   CREATE TABLE :"hold_schema".report (
     reported_url text NOT NULL,
     item_table text NOT NULL,
     item_id uuid NOT NULL,
     clerk_user jsonb,
     clerk_sessions jsonb,
     clerk_export_notes text,
     row_counts jsonb,
     readers text,
     cybertip_report_id text,
     submitted_on date
   );
   INSERT INTO :"hold_schema".report (
     reported_url, item_table, item_id, clerk_user, clerk_sessions, clerk_export_notes, readers
   ) VALUES (
     :'hold_reported_url', :'hold_item_table', :'hold_item_id'::uuid,
     :'hold_clerk_user'::jsonb, :'hold_clerk_sessions'::jsonb, NULLIF(:'hold_clerk_export_notes', ''), :'hold_readers'
   );

   CREATE TABLE :"hold_schema".users AS
     SELECT * FROM public.users WHERE id = :'hold_user_id'::uuid;
   CREATE TABLE :"hold_schema".bookmarks AS
     SELECT * FROM public.bookmarks WHERE user_id = :'hold_user_id'::uuid;
   CREATE TABLE :"hold_schema".notes AS
     SELECT * FROM public.notes WHERE user_id = :'hold_user_id'::uuid;
   CREATE TABLE :"hold_schema".prompts AS
     SELECT * FROM public.prompts WHERE user_id = :'hold_user_id'::uuid;
   CREATE TABLE :"hold_schema".content_history AS
     SELECT * FROM public.content_history WHERE user_id = :'hold_user_id'::uuid;
   CREATE TABLE :"hold_schema".tags AS
     SELECT * FROM public.tags WHERE user_id = :'hold_user_id'::uuid;
   CREATE TABLE :"hold_schema".bookmark_tags AS
     SELECT * FROM public.bookmark_tags AS bt WHERE EXISTS (
       SELECT 1 FROM public.bookmarks AS b WHERE b.id = bt.bookmark_id AND b.user_id = :'hold_user_id'::uuid
     );
   CREATE TABLE :"hold_schema".note_tags AS
     SELECT * FROM public.note_tags AS nt WHERE EXISTS (
       SELECT 1 FROM public.notes AS n WHERE n.id = nt.note_id AND n.user_id = :'hold_user_id'::uuid
     );
   CREATE TABLE :"hold_schema".prompt_tags AS
     SELECT * FROM public.prompt_tags AS pt WHERE EXISTS (
       SELECT 1 FROM public.prompts AS p WHERE p.id = pt.prompt_id AND p.user_id = :'hold_user_id'::uuid
     );
   CREATE TABLE :"hold_schema".content_filters AS
     SELECT * FROM public.content_filters WHERE user_id = :'hold_user_id'::uuid;
   CREATE TABLE :"hold_schema".filter_groups AS
     SELECT * FROM public.filter_groups AS g WHERE EXISTS (
       SELECT 1 FROM public.content_filters AS f WHERE f.id = g.filter_id AND f.user_id = :'hold_user_id'::uuid
     );
   CREATE TABLE :"hold_schema".filter_group_tags AS
     SELECT * FROM public.filter_group_tags AS gt WHERE EXISTS (
       SELECT 1 FROM public.filter_groups AS g
       JOIN public.content_filters AS f ON f.id = g.filter_id
       WHERE g.id = gt.group_id AND f.user_id = :'hold_user_id'::uuid
     );
   CREATE TABLE :"hold_schema".content_relationships AS
     SELECT * FROM public.content_relationships WHERE user_id = :'hold_user_id'::uuid;
   CREATE TABLE :"hold_schema".user_settings AS
     SELECT * FROM public.user_settings WHERE user_id = :'hold_user_id'::uuid;
   CREATE TABLE :"hold_schema".ai_usage AS
     SELECT * FROM public.ai_usage WHERE user_id = :'hold_user_id'::uuid;
   CREATE TABLE :"hold_schema".api_tokens AS
     SELECT * FROM public.api_tokens WHERE user_id = :'hold_user_id'::uuid;
   ```

2. **Verify and commit the copy.** Run this in the same transaction to record the copied row counts in the report table.

   ```sql
   UPDATE :"hold_schema".report
   SET row_counts = jsonb_build_object(
     'users', (SELECT count(*) FROM :"hold_schema".users),
     'bookmarks', (SELECT count(*) FROM :"hold_schema".bookmarks),
     'notes', (SELECT count(*) FROM :"hold_schema".notes),
     'prompts', (SELECT count(*) FROM :"hold_schema".prompts),
     'content_history', (SELECT count(*) FROM :"hold_schema".content_history),
     'tags', (SELECT count(*) FROM :"hold_schema".tags),
     'bookmark_tags', (SELECT count(*) FROM :"hold_schema".bookmark_tags),
     'note_tags', (SELECT count(*) FROM :"hold_schema".note_tags),
     'prompt_tags', (SELECT count(*) FROM :"hold_schema".prompt_tags),
     'content_filters', (SELECT count(*) FROM :"hold_schema".content_filters),
     'filter_groups', (SELECT count(*) FROM :"hold_schema".filter_groups),
     'filter_group_tags', (SELECT count(*) FROM :"hold_schema".filter_group_tags),
     'content_relationships', (SELECT count(*) FROM :"hold_schema".content_relationships),
     'user_settings', (SELECT count(*) FROM :"hold_schema".user_settings),
     'ai_usage', (SELECT count(*) FROM :"hold_schema".ai_usage),
     'api_tokens', (SELECT count(*) FROM :"hold_schema".api_tokens)
   )
   RETURNING row_counts->>'users' AS copied_users, jsonb_pretty(row_counts) AS copied_rows;

   SELECT count(*) AS copied_reported_items
   FROM (
     SELECT id FROM :"hold_schema".bookmarks
     UNION ALL SELECT id FROM :"hold_schema".notes
     UNION ALL SELECT id FROM :"hold_schema".prompts
   ) AS items
   JOIN :"hold_schema".report AS r ON r.item_id = items.id;
   ```

   If either `copied_users` or `copied_reported_items` is anything other than `1`, run `ROLLBACK;` and investigate. Otherwise show Shane the results and obtain his approval for `COMMIT;`, then run it in the same session. After the commit succeeds or if you abandon the attempt, run this in the second terminal to delete the temporary Clerk export directory.

   ```sh
   rm -rf -- "$SHARE_HOLD_DIR"
   ```

3. **Unpublish and report.** As soon as the copy commits, unpublish with First offense step 3, confirm with step 4, and report to the CyberTipline as soon as reasonably possible. Skip First offense step 5. When the report is filed, set a calendar reminder for the submission date plus one year and include the hold schema name and CyberTipline confirmation ID. Show Shane the filled-in statement and obtain his approval before recording the CyberTipline confirmation ID and submission date together.

   ```sql
   \set hold_schema 'share_hold_<report UUID without hyphens>'
   \set cybertip_report_id '<CyberTipline confirmation ID>'
   \set submitted_on '<submission date as YYYY-MM-DD>'
   UPDATE :"hold_schema".report
   SET cybertip_report_id = :'cybertip_report_id', submitted_on = :'submitted_on'::date;
   ```

4. **Drop the schema after the retention period.** After Shane approves the connection, open a new `psql` session with the Railway command in step 1. Use the schema name from the reminder to read the report's submission date and check that the report ID matches the confirmation ID in the reminder.

   ```sql
   \set ON_ERROR_STOP on
   \set hold_schema 'share_hold_<report UUID without hyphens>'
   SELECT cybertip_report_id, submitted_on, (submitted_on + interval '1 year')::date AS drop_on_or_after
   FROM :"hold_schema".report;
   ```

   Proceed only if the report ID matches, the date is present, and the date in `drop_on_or_after` has arrived. Show Shane the exact drop transaction with the schema name filled in and obtain his approval before running it. An unexpected dependency or additional table blocks the drop.

   ```sql
   BEGIN;
   DROP TABLE :"hold_schema".users, :"hold_schema".bookmarks, :"hold_schema".notes,
              :"hold_schema".prompts, :"hold_schema".content_history, :"hold_schema".tags,
              :"hold_schema".bookmark_tags, :"hold_schema".note_tags, :"hold_schema".prompt_tags,
              :"hold_schema".content_filters, :"hold_schema".filter_groups, :"hold_schema".filter_group_tags,
              :"hold_schema".content_relationships, :"hold_schema".user_settings,
              :"hold_schema".ai_usage, :"hold_schema".api_tokens, :"hold_schema".report;
   DROP SCHEMA :"hold_schema";
   COMMIT;
   ```

## Repeat abuse

The repeat-abuse deletion procedure excludes cases involving [apparent child sexual abuse material](#apparent-child-sexual-abuse-material).

Delete the user in Clerk after obtaining approval for that change. [The Terms of Service allow suspension or termination for violations](../../frontend/src/content/prose/terms.md#by-us). The `user.deleted` webhook deletes the Tiddly account, shares, and personal access tokens. After the webhook commits and evicts the auth cache, the deletion marker in `deleted_identities` makes a still-valid Clerk session, CLI, or connector token receive `401` with `error_code: "account_deleted"`. A deleted personal access token receives `401` with "Invalid or expired token". A new signup receives a new Clerk user ID, so the same email can sign up again while the blocklist is off.

Verify that Clerk's webhook log shows a successful delivery. `SELECT 1 FROM users WHERE external_auth_id = '<clerk user id>'` must return no row, and the same `external_auth_id` must exist in `deleted_identities`. Use [step 6f of the deployment guide](../../README_DEPLOY.md#6f-webhook-endpoint--account-deletion-both-instances) if the delivery failed. To verify the two `401` responses, rehearse on development with a throwaway account's still-valid session or CLI token and a deleted personal access token.

## Blocklist for repeat abuse

The blocklist requires Clerk Pro and is off at launch. Clerk listed Pro at $25 per month or $20 per month billed annually on November 29, 2026. Shane decides whether to upgrade. Clerk's development instances can exercise Pro features, so a successful development rehearsal establishes behavior only for that instance. [Clerk pricing](https://clerk.com/pricing)

Before enabling the blocklist in production, enable `auth_access_control.blocklist_enabled` in development, add a throwaway email, and attempt Google signup with that email. Use the result to establish whether the blocklist covers Google signup.

If Shane declines to enable the blocklist in production, turn it back off in development. If he approves the production change, enable it in production first, then re-pull and commit `clerk/config.dev.json` from development with the blocklist enabled. [Step 6c of the deployment guide](../../README_DEPLOY.md#6c-instance-configuration-both-instances--promoted-from-the-committed-dev-config) can apply that file to production, so committing `true` early could turn on the production blocklist during a later promotion. [Clerk config workflow](../../clerk/README.md#update-it-when-the-dev-instance-config-changes)

Once the production blocklist is enabled, obtain approval for each subsequent repeat abuser, add their email to the blocklist, and then delete the Clerk account. [Clerk's guide to restricting access](https://clerk.com/docs/guides/secure/restricting-access)

## Preserve data during a dispute

Use this procedure only after Shane approves a Clerk Pro upgrade and the development rehearsal below passes. A Clerk ban revokes sessions and keeps the account and any linked Google or Apple identity occupied. The backend verifies CLI access tokens against Clerk's public keys, so an already-issued token can remain valid for up to 24 hours and can call `POST /tokens/`. [Clerk's ban-user reference](https://clerk.com/docs/reference/backend/user/ban-user)

1. Rehearse in development. Sign in to the CLI with a throwaway account, ban it, force a token refresh, and try `POST /tokens/`. If Clerk still refreshes the token, require revocation of the user's OAuth grants and rehearse again. Drop this procedure if grant revocation cannot close that path.
2. Once the rehearsal passes and you have approval, ban the user in Clerk. Match the Clerk user ID against `users.external_auth_id` to get the internal `users.id` for `<user_id>` below. Show the exact statements and obtain approval for each production write before deleting personal access tokens and clearing all share tokens for the user.

   ```sql
   DELETE FROM api_tokens WHERE user_id = '<user_id>';
   UPDATE bookmarks SET is_public = false, public_token = NULL WHERE user_id = '<user_id>' AND public_token IS NOT NULL;
   UPDATE notes SET is_public = false, public_token = NULL WHERE user_id = '<user_id>' AND public_token IS NOT NULL;
   UPDATE prompts SET is_public = false, public_token = NULL WHERE user_id = '<user_id>' AND public_token IS NOT NULL;
   ```

3. After 24 hours plus the backend's five-second clock leeway, obtain approval for each production write again and repeat all four statements. This deletes any personal access tokens the user created and revokes any shares they published during that window.
