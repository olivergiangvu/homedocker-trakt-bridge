# Native episode identity 1.6.0

The existing Dockerfile includes the worker in the Bridge image. No new listeners, services, Python runtime or identity timers. The optional host installer uses Python only for an online SQLite backup. Keep the legacy gateway off. The independent history guard is unchanged.

## Behavior

A successful Bridge scrobble for an episode with a recent at timestamp and canonical Trakt IDs submits work. Imports, bulk marks and unrelated WebSocket messages cannot submit work. External players that only update Trakt will be observed on pull but cannot trigger a merge. New eligible events supersede pending work. Delays are bounded to four attempts per event, with a 90 second deadline.

The worker requires an exact local position, verified show IDs, season and episode, and live CW membership within the first 48 Resume items or Next Up on completion. Unknown IMDb aliases require unique reverse lookups. Only the indexed season for the verified aliases is read. The RC4.4-D pinned account, schema and profile are required. Ambiguity leaves rows untouched. Existing identity graph and match keys remain in place. Compared with RC4.4-D, this conservative implementation holds isolated and unsupported three-way batch evidence. It does not run the old discovery cache or rewrite active episodes.

Shadow uses read-only SQLite. Apply can change only an unlinked completed import's match_key. It rechecks CW and the entire scoped snapshot under a write lock, verifies the delta and saves a private prepared receipt in the Bridge data volume before commit. A receipt alone does not prove commit. Check the written count and actual row before attempting recovery. Never clear resume or history to undo an identity link.

## Rollout

Identity and resume audit default to off. Existing apply deployments should preserve the supplemental database group, the SQLite directory and WAL/SHM access, the read-only session mount and all original Compose overlays. The shadow installer targets an existing 1.5.1 instance. Do not run it over an active native writer.

Use the pinned checkout on the Ubuntu Docker host. Run bash scripts/identity-shadow.sh check to build, run isolated fixtures and verify the deployed volumes read-only. The script stages copies of session and baseline for container GID 1000. Restrict membership and rotate these copies together with the source credentials. If UID 1000 cannot read SQLite and WAL files, stop and review mount permissions. Do not run the Bridge as root.

For a single local Compose file, run bash scripts/identity-shadow.sh shadow during a playback break. This recreates only the Bridge and keeps the RC4.4-D writer. For Portainer, use the same overlay settings in the original stack and retain all existing secrets and networks. Check Docker logs for identity and resume-audit. On rollback use the original Compose file and the recorded rollback.yml override with the original project name. Never remove volumes. Keep the checkout and overlay for subsequent Compose operations.

Before a separate apply cutover, verify real pause, short rewatch, completion, next episode, duplicate event, unrelated show, stale input and conflicting aliases. Capture shadow counts and compare with RC4.4-D. Stop and disable hd-identity44.service before enabling any native writes. Leave both old timers disabled. Only after validation, mount the AIO directory writable and set IDENTITY_MODE=apply. Revert to shadow and read-only before restoring any old writer. Retain backups until real playback passes.

## Separate investigation of S04E06

The pause is newer than the watched event. Originating client remains unknown. No duration heuristic, exception or cleanup. RESUME_AUDIT=true records structured Docker logs for Bridge requests and upstream responses and for first or changed Trakt playback observations per process. A keyed media ref correlates these events within a profile. A pull is not a writer attribution. Logs contain sensitive playback times and episode numbers. Restrict access and rotate them. No raw tokens, titles, URLs or account IDs are required.
