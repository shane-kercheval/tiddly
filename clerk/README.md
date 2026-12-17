# Clerk instance configuration (config-as-code)

`config.dev.json` is the committed snapshot of the **development** Clerk instance's configuration (auth strategies, session-token claims, session settings, sign-up mode, etc.). `clerk config pull` returns the literal string `REDACTED` for a connection with a stored secret, such as Apple's, and can return empty strings for connections without custom credentials. It does not return the actual secrets or the Clerk publishable and secret keys.

The normalization omits two fields from `connection_oauth_apple`.

- `client_secret`. Omitting the field prevents the file from supplying a value that could overwrite the stored Apple private key.
- `apple_email_source`. The private email relay sender address stays out of the public repository. Clerk returns this field on a pull and rejects it in a patch.

All other fields are recorded as returned, with keys sorted for clean diffs. This includes the Apple Services ID, Team ID, Key ID and bundle ID, as well as empty `client_secret` fields for other connections. The Apple private key is entered in the Clerk dashboard. Instance and application IDs are kept in local environment configuration and a private note.

Part of the Auth0 → Clerk migration (see `docs/implementation_plans/2026-07-02-clerk-migration.md`).

## Update it when the dev instance config changes

When the dev instance's configuration changes, run the following from the root of any checkout of this repository. The script runs `clerk config pull --instance dev` from the checkout containing the script and writes the normalized config there. The Clerk CLI resolves the linked application through the repository's git remote. Review the diff for sensitive values before committing.

```sh
python3 clerk/config_dev.py pull
```

## Drift check (is the live instance still what we committed?)

```sh
python3 clerk/config_dev.py diff
```

The script uses the same normalization for the live pull and the file refresh. An empty diff means the normalized live dev config matches the committed file. A non-empty diff means the live instance or committed file has changed. Reconcile the difference before relying on the file. Changes to the omitted Apple fields are outside this drift check. Check the Apple relay source in the dashboard and test sign-in and relay delivery after changing the Apple credentials.

## Not covered by `config pull`: instance OAuth application settings

`clerk config pull` does **not** include the instance's `oauth_application_settings`. Enabling dynamic client registration produced no diff on re-pull, so these settings are recorded here. Check the live values with the following command.

```sh
clerk api /instance/oauth_application_settings --instance dev   # or --instance prod
```

Intended state (last verified 2026-07-15):

| Setting | dev | prod | Why |
|---|---|---|---|
| `dynamic_oauth_client_registration` | `true` | `true` (flips as part of the MCP-OAuth deploy) | Lets MCP OAuth clients (ChatGPT, Claude connectors) self-register |
| `oauth_jwt_access_tokens` | `true` | `true` | Required — opaque access tokens would 401 at the API |

## Promotion to production

Promote only the settings you intend to change. Production has its own domain and OAuth credentials, which a whole-instance replacement could overwrite. Run these steps from any checkout of this repository.

1. Capture `clerk config pull --instance prod` in a private file outside the repository before changing the instance.
2. Prepare a JSON patch containing only the named settings, with the production values. Preview it with `clerk config patch --instance prod --file <patch-file> --dry-run` and review the proposed changes. Apply the approved patch with `clerk config patch --instance prod --file <patch-file>`.
3. Capture `clerk config pull --instance prod` again in a separate private file. Compare the two pulls and confirm that only the intended settings and the config revision changed.

For an Apple promotion, scope the patch to `connection_oauth_apple` and omit `client_secret` and `apple_email_source`. Enter the `.p8` private key in the Clerk dashboard. See [Step 6 of the deployment guide](../README_DEPLOY.md#step-6-configure-clerk) for the Apple-side prerequisites and the production verification procedure.

Never use `clerk config put` or `clerk deploy` to promote settings to an existing production instance. Use `clerk deploy` only for the initial creation of the production instance as described in Step 6a of the deployment guide.
