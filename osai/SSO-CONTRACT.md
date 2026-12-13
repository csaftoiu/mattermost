# OSAI single sign-on contract (v1)

Origins (one per role; the demo's values shown; setup steps in osai/README.md):
  CHAT=https://osai-defense-chat.zapto.org      Mattermost: the identity provider, the only place to sign up
  FORUM=https://osai-defenders.zapto.org        WWW=https://osai-defense.zapto.org
  ROCKET=https://osai-defense-rocket.zapto.org  (optional fourth site, section 4a)
An origin is exact: scheme https, lowercase host, and the port if not 443 (a bench uses e.g. :18443).
CHAT is Mattermost Team 11.7.16 (stock) with the org.osaidefense.sso plugin. Server-to-server calls go to
CHAT_BACKEND: the public CHAT origin, or a loopback address when the app runs on the same machine.
Identity key everywhere = Mattermost user id (26 chars, immutable). Never key or bind on email.

## 0. Rules for every site
- Anonymous reading never redirects. Sign-in only on an explicit click.
- Return-URL check (each hop, each site): absolute URL whose origin is exactly one of the configured
  origins (CHAT, FORUM, WWW, and ROCKET when it is part of the trip), no userinfo, no control
  chars/backslashes, <= 2048 chars. Otherwise use your own "/".
- All cookies host-only (no Domain attribute), Secure, HttpOnly, SameSite=Lax.
- Never log tokens, codes, secrets or cookies.

## 1. Links every site renders
(CHAT/sso/ is the provider's nginx alias of CHAT/plugins/org.osaidefense.sso/, see deploy/nginx/chat.conf.)
- Sign in:        CHAT/sso/signin?return=<urlencoded current page>
- Create account: CHAT/sso/signup?return=<urlencoded current page>
- Sign out:       CHAT/sso/signout?return=<urlencoded current page>
- Account/profile: CHAT/sso/account   (opens Mattermost profile settings; names change there only)

## 2. Sign-in trip (one top-level trip)
CHAT/sso/signin -> (Mattermost login or signup if no chat session) -> 302
FORUM/auth/osai/login?return=enc(WWW/auth/osai/login?return=enc(<original>)) -> FORUM OAuth -> 302
WWW/auth/osai/login?return=enc(<original>) -> WWW OAuth -> 302 <original>.
Native chat login/signup on CHAT runs the same trip once per chat session (chat plugin triggers it;
skipped in the desktop/mobile apps).

## 3. Endpoints FORUM and WWW implement (server side, confidential client)
GET /auth/osai/login?return=R
  validate R; state=32 random bytes b64url; PKCE verifier (43-128 chars), challenge=S256;
  keep {state, verifier, R} server-side or in an encrypted/signed cookie (host-only, Path=/auth/osai, Max-Age=600);
  302 CHAT/oauth/authorize?response_type=code&client_id=<ID>&redirect_uri=<enc(SITE/auth/osai/callback)>
      &state=<state>&code_challenge=<challenge>&code_challenge_method=S256
  (Trusted client: no consent screen; with a chat session it returns at once.)
GET /auth/osai/callback?code&state
  constant-time state check;
  POST CHAT_BACKEND/oauth/access_token  (application/x-www-form-urlencoded)
      grant_type=authorization_code&code&redirect_uri&client_id&client_secret&code_verifier
  GET  CHAT_BACKEND/api/v4/users/me      Authorization: Bearer <access_token>
  POST CHAT_BACKEND/api/v4/users/logout  Authorization: Bearer <access_token>   (revokes it; then forget both tokens)
  reject if delete_at != 0.
  mm_user_id = id; username = username; display_name = trim(nickname), or username if that is empty (chat hides full names, so it shows the same).
  upsert local user BY mm_user_id; overwrite local username + display name with these.
  admin iff mm_user_id == OSAI_ADMIN_MM_ID (env). No other admin path via SSO.
  set your own session cookie; 302 R. On any error: 302 R signed-out (no loop), log reason without secrets.
GET /auth/osai/logout?return=R
  clear your session; 302 R (validated).

## 4. Sign-out trip
CHAT/sso/signout?return=R -> revoke chat session + clear chat cookies -> 302
FORUM/auth/osai/logout?return=enc(WWW/auth/osai/logout?return=enc(R)) -> WWW -> R.
Native chat "Log out" runs the same trip (chat plugin).

## 4a. Rocket.Chat (fourth site, off until ready)
While the chat plugin setting RocketOrigin is empty, sections 2 and 4 are exactly as written.
Once it is set (https://osai-defense-rocket.zapto.org), ROCKET is a valid return target and the
last hop of both trips: ... -> WWW/auth/osai/<step>?return=enc(ROCKET/auth/osai/<step>?return=enc(R)) -> R.
ROCKET must then serve /auth/osai/login and /auth/osai/logout as in section 3, and must not keep the
Mattermost access token (it is a full chat session): revoke it right after /users/me.
Set RocketOrigin only together with OSAI_ROCKET_URL on the forum and website, and the
"Mattermost" + "Rocket.Chat" nav labels on every site, in one coordinated change.
Trusted client: OSAI_WITH_ROCKET=1 osai/deploy/provision.py ... (callback ROCKET/_oauth/osai, rocket.env).
Switch on: OSAI_WITH_ROCKET=1 OSAI_ROCKET_LIVE=1 osai/deploy/provision.py ... sets RocketOrigin on the
sign-in plugin (trip + account-page nav, reached from chat's main menu) and the public reader (nav).

## 5. Profile sync (pull, every 60 s, plus on every login)
GET CHAT_BACKEND/plugins/org.osaidefense.sso/api/v1/profiles?since=<cursor>   (cursor 0 the first time)
  Authorization: Basic base64(client_id:client_secret)
  200 {"cursor": <int ms>, "users": [{"mm_user_id","username","display_name","active": bool}]}
Apply to users you already know (by mm_user_id); inactive -> end their local sessions; store cursor.

## 6. Credentials and settings per site
Secrets: OSAI_SSO_CLIENT_ID, OSAI_SSO_CLIENT_SECRET (from the provider's operator, out of band only:
a private channel or a 0600 file on a shared host; never in git, issues, chat, URLs or command lines).
Settings: OSAI_CHAT_URL (CHAT), OSAI_CHAT_BACKEND_URL (CHAT_BACKEND), OSAI_FORUM_URL, OSAI_WWW_URL,
OSAI_ROCKET_URL (only once Rocket.Chat is in the trip), OSAI_ADMIN_MM_ID (the one Mattermost user id that
gets admin on the site; omit if the site grants no admin through sign-in).

## 7. Shared authentication on osaid.io (v2)

The new browser entry points are `https://auth.osaid.io/sso/signin`,
`/sso/signup`, `/sso/signout` and `/sso/account`. The auth host redirects
these exact paths to the corresponding `https://mm.osaid.io/sso/v2/<action>`;
its root opens the shared account. Mattermost owns the only provider session.
Its native browser sign-in, signup and sign-out hooks use v2 on the new host.

The plugin sends one top-level request at a time to
`https://forum.osaid.io`, `https://osaid.io`, and `https://chat.osaid.io`,
in that order. On each host it calls `/auth/osai/login` or
`/auth/osai/logout`. The app uses the exact supplied short continuation on
`https://mm.osaid.io/sso/v2/next` after completing its local operation.
The provider's encrypted, host-only continuation cookie expires after
ten minutes. The exact final return URL stays in that cookie, including
its original path, query and fragment. Mattermost authorizes users at
`/oauth/authorize` and serves the existing OAuth token and profile APIs.
Each new app uses its own exact registered callback. Rocket's native callback
is `https://chat.osaid.io/_oauth/osai`.

Configure `LegacyChatOrigin` explicitly before changing Mattermost's
canonical `SiteURL`. Keep the old vhosts, callbacks, and host-only sessions.
Configure both provider hosts as exact WebSocket origins by setting
`AllowCorsFrom` to the other host; Mattermost includes the canonical
`SiteURL` in its WebSocket allowlist. Verify both logins and WebSockets with
the same preserved Host and HTTPS forwarding that production will use.

Install the plugin with all four `V2*Origin` values empty until each new
app completes sign-in and server-side sign-out in a private bench. Install
each dedicated OAuth client and add the needed client IDs to the profile
allowlist before publishing the shared auth routes. Enable all four v2
origins together with `LegacyChatOrigin`, then admit traffic. If a
dependency fails during rollout, close public auth ingress and clear the four
v2 settings together; leave the legacy provider and registrations in service.

At the single-Rocket canonical cutover, remove only `RocketOrigin` from the
legacy trip. Old shared logout continues to cover old Mattermost, Forum and
Website. V2 logout covers all four new sites. Public old Rocket links may
redirect to the new host; never redirect an in-flight legacy OAuth callback
or forward its code or state.

### Private client registration and release sequence

- Build the SSO and public reader plugins at the reviewed clean main commit.
  Deploy the auth front door from `osai/deploy/auth-worker` only after private
  browser readiness. Its only backend operation is a fixed browser redirect;
  it needs no credential bindings.
- Run `python3 osai/deploy/provision_v2_oauth.py` to print the three exact
  callback URLs without contacting Mattermost. With authorized provider
  access, use `--apply --operator-json <restricted-file> --output-dir
  <restricted-directory>`. The protected JSON contains `login_id`,
  `password`, and `expected_admin_mm_id` from the existing provider operator
  and current Forum admin configuration. The helper registers the new apps
  only, then emits separate 0600 JSON maps. Run one operator process against
  the dedicated output directory. Review before retry if an app was created
  but its file could not be saved; the helper refuses silent replacement.
- For the forum-first phase, run
  `python3 osai/deploy/provision_v2_oauth.py --incumbent --client forum`
  to preview the existing Zapto provider and the sole callback
  `https://forum.osaid.io/auth/osai/callback`. After authorization, add the
  same apply flags and use the restricted `forum-oauth.json` for direct
  Forum OAuth. This creates the same `OSAI v2 Forum` app the canonical
  provisioner expects. When the same provider database moves to the canonical
  host, retain its app row and credential file for that provisioner to
  verify. Leave existing registrations and provider settings in place.
  Append the new client ID to `ProfileClientIDs` only after reading the
  incumbent settings and confirming existing entries are preserved. For a
  forum-first rollback, disable the new Forum OAuth entry point first, then
  remove only its added allowlist entry and revoke only its dedicated client
  if authorized.
- For a separate Website phase, preview with
  `python3 osai/deploy/provision_v2_oauth.py --incumbent --client www`.
  After authorization, the same apply flags provision only `OSAI v2 Website`
  with `https://osaid.io/auth/osai/callback` and save `www-oauth.json`.
  Keep its registration and credential map for canonical reuse. Preserve the
  incumbent Website registration and its callback. The incumbent mode
  requires an explicit Forum or Website selection.
- Hand the Forum, Website, and Rocket JSON files to their owners through a
  private pipe. Use Worker config for public origins. Append only dedicated
  client IDs required by profile readers to the existing comma-separated
  `ProfileClientIDs` list, preserving existing IDs and plugin settings.
  Registration leaves this list unchanged.
- Verify the signed-in account page and anonymous reader on both hosts.
  After the new auth front door is ready and all v2 hops have passed,
  configure the public reader's `V2ChatOrigin`, `V2AuthOrigin`, `V2WWWOrigin`,
  `V2ForumOrigin`, and `V2RocketOrigin` for the canonical sites; the old
  host keeps the original navigation. The script-free reader can include
  the request path and query in a sign-in link; URL fragments stay in the
  browser until a client starts an explicit continuation.
- For rollback, close the hosted auth front door, clear only the v2 plugin
  and reader origin settings, and route through the known-good legacy
  endpoints. Revoke the three new registrations and remove their allowlist
  entries only if separately authorized. Preserve the old clients, immutable
  admin mapping, store, and accounts. Existing v1 Rocket behavior can be
  restored only if the legacy Rocket app callback origin is restored too.
