#!/bin/sh
# Install or update the OSAI chat stack on mgmweb: rootless Podman under user osaichat,
# Postgres + stock Mattermost Team Edition in one pod, published on loopback only.
# Usage (as ds, from a clean checkout of origin/main): osai/deploy/install.sh bench|prod
# Secrets are generated into /var/lib/osaichat/secrets (0600, osaichat) and never printed.
set -eu
env=${1:?bench or prod}
case "$env" in
  bench) port=18872 ;;
  prod)  port=8872 ;;
  *) echo "usage: $0 bench|prod" >&2; exit 2 ;;
esac
here=$(cd "$(dirname "$0")" && pwd)
. "$here/VERSIONS"
home=/var/lib/osaichat
uid=$(id -u osaichat)
asuser() { sudo -u osaichat XDG_RUNTIME_DIR=/run/user/$uid sh -c "cd $home && $1"; }
cd /

# Settings (no secrets): copied from the checkout.
sudo install -d -o osaichat -g osaichat -m 0755 "$home/deploy/$env"
sudo install -o osaichat -g osaichat -m 0644 "$here/env/common.env" "$here/env/$env.env" "$home/deploy/$env/"

# Secrets: created once, kept on later installs.
sudo install -d -o osaichat -g osaichat -m 0700 "$home/secrets"
db="$home/secrets/$env-db.env"
app="$home/secrets/$env-app.env"
if ! sudo test -e "$db"; then
  pw=$(openssl rand -hex 24)
  printf 'POSTGRES_USER=mmuser\nPOSTGRES_PASSWORD=%s\nPOSTGRES_DB=mattermost\n' "$pw" | sudo install -o osaichat -g osaichat -m 0600 /dev/stdin "$db"
  printf 'MM_SQLSETTINGS_DATASOURCE=postgres://mmuser:%s@localhost:5432/mattermost?sslmode=disable&connect_timeout=10\n' "$pw" | sudo install -o osaichat -g osaichat -m 0600 /dev/stdin "$app"
  unset pw
fi
if [ "$env" = prod ] && ! sudo grep -q '^MM_EMAILSETTINGS_SMTPPASSWORD=' "$app"; then
  sudo sh -c "printf 'MM_EMAILSETTINGS_SMTPPASSWORD=%s\n' \"\$(cat /home/ds/wiki-smtp-password)\" >> '$app'"
fi

# Quadlet units.
q="$home/.config/containers/systemd"
sudo install -d -o osaichat -g osaichat -m 0755 "$home/.config" "$home/.config/containers" "$q"
put() { sudo install -o osaichat -g osaichat -m 0644 /dev/stdin "$q/$1"; }
put "osaichat-$env.pod" <<EOF
# OSAI chat ($env): Mattermost on 127.0.0.1:$port only; Postgres stays inside the pod.
[Unit]
Description=OSAI chat $env pod

[Pod]
PodName=osaichat-$env
PublishPort=127.0.0.1:$port:8065

[Install]
WantedBy=default.target
EOF
put "osaichat-$env-db.container" <<EOF
[Unit]
Description=OSAI chat $env Postgres

[Container]
ContainerName=osaichat-$env-db
Image=$PG_IMAGE
Pod=osaichat-$env.pod
EnvironmentFile=$db
Volume=osaichat-$env-pgdata:/var/lib/postgresql/data
PodmanArgs=--memory=2g --cpus=2

[Service]
Restart=always

[Install]
WantedBy=default.target
EOF
put "osaichat-$env-app.container" <<EOF
[Unit]
Description=OSAI chat $env Mattermost Team Edition (stock)
Requires=osaichat-$env-db.service
After=osaichat-$env-db.service

[Container]
ContainerName=osaichat-$env-app
Image=$MM_IMAGE
Pod=osaichat-$env.pod
EnvironmentFile=$home/deploy/$env/common.env
EnvironmentFile=$home/deploy/$env/$env.env
EnvironmentFile=$app
Volume=osaichat-$env-config:/mattermost/config
Volume=osaichat-$env-data:/mattermost/data
Volume=osaichat-$env-logs:/mattermost/logs
Volume=osaichat-$env-plugins:/mattermost/plugins
Volume=osaichat-$env-client-plugins:/mattermost/client/plugins
PodmanArgs=--memory=4g --cpus=4

[Service]
Restart=always
TimeoutStartSec=600

[Install]
WantedBy=default.target
EOF

asuser "systemctl --user daemon-reload && systemctl --user restart osaichat-$env-app.service"
for i in $(seq 1 120); do
  if curl -fsS "http://127.0.0.1:$port/api/v4/system/ping" 2>/dev/null | grep -q '"status":"OK"'; then
    echo "osaichat-$env up on 127.0.0.1:$port"; exit 0
  fi
  sleep 5
done
echo "osaichat-$env did not answer /api/v4/system/ping within 10 minutes" >&2
exit 1
