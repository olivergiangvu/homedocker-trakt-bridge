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
work=$(label project.working_dir)
envfiles=$(label project.environment_file)
hold() { echo "HOLD $*" >&2; exit 1; }
[[ $project == homedocker-trakt-bridge && $(label service) == trakt-bridge ]] || hold 'unexpected project/service'
printf 'Compose working dir %s\nCompose files %s\n' "$work" "$file"
[[ $work == /* && $work != /data/compose/* ]] && sudo test -d "$work" || hold 'working directory unavailable or managed by Portainer'
[[ -n $file && $file != *, && $file != ,* && $file != *,,* ]] || hold 'missing Compose file list'
base=(sudo docker compose -p "$project" --project-directory "$work")
if [[ -n $envfiles && $envfiles != '<no value>' ]]; then
  IFS=, read -ra envpaths <<< "$envfiles"
  for path in "${envpaths[@]}"; do
    [[ $path == /* ]] && sudo test -f "$path" && sudo test -r "$path" || hold 'environment file unavailable'
    base+=(--env-file "$path")
  done
fi
IFS=, read -ra files <<< "$file"
for path in "${files[@]}"; do
  [[ $path == /* && $path != /data/compose/* ]] && sudo test -f "$path" && sudo test -r "$path" || hold "Compose file unavailable: $path"
  [[ $path != */compose.identity-shadow.yml ]] || hold 'shadow overlay already present, check running version'
  base+=(-f "$path")
done
systemctl is-active --quiet hd-identity44.service || hold 'check original writer'
sudo docker exec "$cid" node -e 'if(require("./package.json").version!=="1.5.1") process.exit(1)' || hold 'unexpected base version'
target=("${base[@]}" -f "$dir/compose.identity-shadow.yml")
"${target[@]}" config -q
"${target[@]}" config --format json | python3 -c '
import json,subprocess,sys
def require(ok,why):
    if not ok: raise SystemExit("HOLD "+why)
doc=json.load(sys.stdin)
service=doc["services"]["trakt-bridge"]
live=json.loads(subprocess.check_output(["sudo","docker","inspect",sys.argv[1]]))[0]
mounts={m["target"]:m for m in service["volumes"]}
env=service["environment"]
require(service["image"]=="homedocker-trakt-bridge:1.6.0-rc.1" and
        env["IDENTITY_MODE"]=="shadow" and env["RESUME_AUDIT"]=="true" and
        env["JELLYFIN_GATEWAY_ENABLED"]=="false","unexpected image or mode")
require(mounts["/aio-data"].get("read_only") and mounts["/run/identity"].get("read_only")
        and mounts["/aio-data"]["source"]=="/var/lib/docker/volumes/aiostreams_data/_data"
        and mounts["/run/identity"]["source"]=="/etc/homedocker-identity-160","unsafe mounts")
data=mounts["/app/data"]
require(data["type"]=="volume" and not data.get("read_only") and
        doc["volumes"][data["source"]]["name"]=="homedocker-trakt-bridge_trakt_bridge_data","wrong data volume")
old=dict(s.split("=",1) for s in live["Config"]["Env"] if "=" in s)
for k in ["PUBLIC_BASE_URL","TRAKT_CLIENT_ID","TRAKT_CLIENT_SECRET","BRIDGE_SECRET_KEY","ADMIN_KEY"]:
    require(old.get(k) and old[k]==env.get(k),"runtime mismatch "+k)
require(old.get("JELLYFIN_GATEWAY_ENABLED","false").lower() in ("false","0","off"),"gateway active")
print("PASS Compose project, read-only mounts, data volume and Bridge credentials")
' "$cid"
old=$(sudo docker inspect -f '{{.Image}}' "$cid")
sudo docker image tag "$old" "homedocker-trakt-bridge:before-${cid}"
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
new=$("${target[@]}" ps -q trakt-bridge)
sudo docker inspect "$new" | python3 -c '
import json,sys
c,=json.load(sys.stdin)
mounts={v["Destination"]:v for v in c["Mounts"]}
if (c["State"]["Health"]["Status"]!="healthy" or mounts["/aio-data"]["RW"]
    or mounts["/run/identity"]["RW"] or mounts["/app/data"]["Name"]!="homedocker-trakt-bridge_trakt_bridge_data"):
    raise SystemExit("HOLD runtime mount or health mismatch")
'
systemctl is-active --quiet hd-identity44.service
trap - ERR
echo 'SHADOW active. RC4.4-D remains the sole writer. No apply.'
