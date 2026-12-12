# Mattermost on Cloudflare

This package runs the pinned Mattermost Team Edition image with the OSAI SSO and public-reader plugins. A single Durable Object named `primary` starts a single basic container. That keeps WebSocket events and presence on one Mattermost process. The instance can stop after six idle hours and starts again on demand. Container replacement can disconnect sockets. Mattermost clients reconnect. Startup waits up to 75 seconds for the Mattermost ping and both signed plugin routes. Failure returns 503 and logs the pending checks. The Worker forwards each user request at most once.

The Worker is unrouted by default. It accepts the canonical and legacy origins exactly, preserves the request host for Mattermost, and forwards WebSocket upgrades directly. Test both hosts before enabling any routes. The Zapto hostname requires a separate authorized DNS and TLS plan. Keep its original service until this compatibility plan has passed.

## Image inputs

Place the two reviewed `org.osaidefense.*-1.1.0.tar.gz` bundles, their same-name detached OpenPGP signatures ending in `.tar.gz.sig`, and the armored verification key `osai-plugins.asc` in the ignored `release/` directory. Sign the reviewed archives with a release key outside the Docker build. Only the public key, archives, and detached signatures enter the image. Keep the signing key private. The server verifies the prepackaged signatures and installs the enabled plugins when a container starts.

From this directory, install dependencies with `npm ci`. Run `npx wrangler deploy --dry-run` to validate packaging without publishing. For isolated runtime verification, run `npx wrangler dev --local` with private synthetic bindings and a local Docker engine.

## Runtime settings

Set the Worker secrets `OSAI_MM_CONFIG_JSON` and, if the PostgreSQL provider requires a separate CA, `OSAI_MM_POSTGRES_CA_PEM`. The latter is written to `/mattermost/config/postgres-ca.pem`. Supply the compact Mattermost configuration through the approved private channel. Workers allow at most 5 KB per binding. Reconcile live settings with `../env/common.env` and the live configuration before preparing that file. Keep databases, objects, mail credentials, and runtime secrets out of the image and repository. Console configuration changes to the container's local configuration are lost when replaced, so record persistent changes in the private configuration supplied at startup.

- Set `ServiceSettings.SiteURL` to `https://mm.osaid.io`. Bind `ListenAddress` to `:8065`. Trust only the Worker's `X-Real-IP` on this private app port. Set the exact legacy origin in `AllowCorsFrom` if needed for legacy WebSocket origin checks. Retain the current signup, visibility, attachment size, and reset-mail settings.
- Use one PostgreSQL datasource with a role that can own and migrate the application's schema. Use the keyword DSN with `sslmode=verify-full` and the provider CA or trusted public CA bundle. Start with `SqlSettings.MaxOpenConns=8` and `MaxIdleConns=4`. Keep the original `AtRestEncryptKey` exactly so encrypted data can still be read. On a replacement, keep the same key and state.
- Use a private R2 Standard bucket, bucket-scoped read/write credentials, and Mattermost's `FileSettings.DriverName=amazons3`. Set the R2 account endpoint without the scheme, `AmazonS3Region=auto`, `AmazonS3SSL=true`, and Signature V4. Keep file keys and organization prefixes intact in migration. Keep R2's public access disabled.
- In `PluginSettings`, enable plugins and automatic prepackaged installation, set `SignaturePublicKeyFiles` to include `/mattermost/config/osai-plugins.asc`, and set `PluginStates` for `org.osaidefense.sso` and `org.osaidefense.public-reader` to `{"Enable":true}`. Keep remote marketplace and uploads disabled for this packaged configuration. Preserve existing legacy SSO settings and the profile client allowlist. Add the agreed v2 origins and clients only when each corresponding app is ready. Set all five public-reader origins when enabling its canonical navigation.

## Migration and acceptance

Rehearse the source PostgreSQL 16 restore on a separate PostgreSQL 17 database with the actual managed role. Keep existing application identities, IDs and history through full logical backup and restore, including OAuth registrations, plugin KV state, account credentials and existing sessions. Use matching file object keys and verify files, profiles, brand assets and private-channel access in the restored environment. Use the stock application, provider and R2 endpoint to verify TLS, a real upload/download, file access controls, both plugins, browser WebSocket delivery on both allowed origins, and reconnect after replacement. Inspect CPU, memory, DB connection usage and startup with representative traffic. The previous stack remains the rollback target until the new stores are proven, and a rollback after accepting writes needs an explicit reconciliation plan.

Local Workerd returned 503 on the first forwarded request after roughly 32 idle seconds, including ordinary GETs and OAuth. A minimal HTTP container reproduced the closure without a process or proxy restart. Its request counter showed it handled the GET once, so the response was lost in forwarding. A protected Cloudflare test must verify first-request OAuth redirects after idle, with no request replay, before cutover.

Do not publish public routes or activate the v2 trip until the migration and new-client checks pass and the owner authorizes cutover.
