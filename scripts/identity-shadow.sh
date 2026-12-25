#!/usr/bin/env bash
# Run from the verified RC checkout on the Docker host. No automatic apply.
set -euo pipefail
cd "$(dirname "$0")/.."
dir=$PWD
image=homedocker-trakt-bridge:1.6.0-rc.1
mode=${1:-check}
[[ $mode == check || $mode == shadow ]] || exit 2
sudo -v
mapfile -t ids < <(sudo docker ps -q --filter volume=homedocker-trakt-bridge_trakt_bridge_data)
[[ ${#ids[@]} == 1 ]] || { echo 'HOLD ambiguous Bridge'; exit 1; }
cid=${ids[0]}
for timer in hd-w02-match.timer hd-identity-discovery43.timer; do
  if systemctl is-active --quiet "$timer" || systemctl is-enabled --quiet "$timer"; then echo "HOLD $timer"; exit 1; fi
done
sudo docker volume inspect aiostreams_data homedocker-trakt-bridge_trakt_bridge_data >/dev/null
sudo docker build -t "$image" .
sudo docker run --rm --network none -v "$dir/test:/app/test:ro" -v "$dir/scripts:/app/scripts:ro" \
  "$image" node --test test/identity-native.test.mjs
secrets=/etc/homedocker-identity-160
sudo install -d -o root -g 1000 -m 0750 "$secrets"
sudo install -o root -g 1000 -m 0440 /etc/hd-identity44/session "$secrets/session"
sudo install -o root -g 1000 -m 0440 /var/backups/homedocker-media/identity-v1/baseline.json "$secrets/baseline.json"
sudo docker run --rm --network none -v "$dir/scripts:/app/scripts:ro" \
  -v "$secrets:/run/identity:ro" -v aiostreams_data:/aio-data:ro \
  -v homedocker-trakt-bridge_trakt_bridge_data:/app/data:ro \
  "$image" node scripts/identity-preflight.mjs
[[ $mode == shadow ]] || exit 0
label() { sudo docker inspect -f "{{ index .Config.Labels \"com.docker.compose.$1\" }}" "$cid"; }
project=$(label project)
file=$(label project.config_files)
[[ $project == homedocker-trakt-bridge && $(label service) == trakt-bridge && $file == /* && $file != *,* && -f $file && -r $file ]] || { echo 'HOLD use original stack manager'; exit 1; }
if systemctl is-active --quiet hd-identity44.service; then echo 'RC4.4-D writer retained'; else echo 'HOLD check original writer'; exit 1; fi
old=$(sudo docker inspect -f '{{.Image}}' "$cid")
sudo docker image tag "$old" "homedocker-trakt-bridge:before-${cid}"
base=(sudo docker compose -p "$project" -f "$file")
target=("${base[@]}" -f "$dir/compose.identity-shadow.yml")
"${target[@]}" config -q
"${target[@]}" config --format json | python3 -c '
import json,sys
service=json.load(sys.stdin)["services"]["trakt-bridge"]
mounts={m["target"]:m for m in service["volumes"]}
if not (mounts["/aio-data"].get("read_only") and mounts["/run/identity"].get("read_only") and
        mounts["/app/data"]["source"]=="trakt_bridge_data" and service["environment"]["IDENTITY_MODE"]=="shadow"):
    raise SystemExit("HOLD unexpected mounts or mode")
'
backup=$(sudo mktemp -d /var/backups/bridge-160.XXXXXXXX)
sudo python3 - "$backup" <<'PY'
import sqlite3,sys
src=sqlite3.connect("file:/var/lib/docker/volumes/homedocker-trakt-bridge_trakt_bridge_data/_data/bridge.db?mode=ro",uri=True)
dst=sqlite3.connect(sys.argv[1]+"/bridge.db")
src.backup(dst)
if dst.execute("PRAGMA quick_check").fetchone()!=("ok",):raise SystemExit("HOLD backup")
dst.close()
PY
printf 'Backup %s. Previous image %s\n' "$backup" "$old"
printf 'services:\n  trakt-bridge:\n    image: homedocker-trakt-bridge:before-%s\n    pull_policy: never\n' "$cid" | sudo tee "$backup/rollback.yml" >/dev/null
rollback() { "${base[@]}" -f "$backup/rollback.yml" up -d --no-deps --no-build --pull never trakt-bridge; }
trap rollback ERR
"${target[@]}" up -d --no-deps --no-build --pull never --wait --wait-timeout 100 trakt-bridge
"${target[@]}" exec -T trakt-bridge node -e 'if(process.env.IDENTITY_MODE!=="shadow"||require("./package.json").version!=="1.6.0-rc.1")process.exit(1)'
trap - ERR
echo 'SHADOW active. RC4.4-D remains the sole writer. No apply.'
