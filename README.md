# OSAI Defense Chat: integration repo

This branch does not hold Mattermost source. OSAI Defense Chat runs the **stock**
Mattermost Team Edition 11.7.16 ESR image, pinned by digest in `osai/deploy/VERSIONS`,
plus our plugins. Fork history from upstream stays untouched on `master`.

Upstream source for the exact release we run:
https://github.com/mattermost/mattermost/tree/v11.7.16 (commit `b1f8b32ed31722283fd5835bdb68c7efd694de7b`).

| Path | What |
|---|---|
| `osai/SSO-CONTRACT.md` | Sign-in/out trip, OAuth client endpoints, profile sync contract for the forum and website |
| `osai/plugins/sso/` | `org.osaidefense.sso`: sign-in trip, sign-out everywhere, account page, profile sync, OSAI theme |
| `osai/plugins/public-reader/` | `org.osaidefense.public-reader`: logged-out read-only view of public channels |
| `osai/deploy/` | Quadlet install (`install.sh bench|prod`), provisioning (`provision.py`), Mattermost settings, nginx vhost |

Deploy (as `ds` on mgmweb, from a clean checkout of `origin/main`):

```sh
osai/plugins/sso/build.sh                 # -> osai/plugins/sso/dist/org.osaidefense.sso-<v>.tar.gz
osai/plugins/public-reader/build.sh
osai/deploy/install.sh prod               # Mattermost on 127.0.0.1:8872
osai/deploy/provision.py prod osai/plugins/sso/dist/*.tar.gz osai/plugins/public-reader/dist/*.tar.gz
```

Secrets live only in `/var/lib/osaichat/secrets/` and `/home/ds/osai-sso/` (0600), never in git.
