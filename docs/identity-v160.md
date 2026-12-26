# Native episode identity and Continue Watching — v1.6.x

## Current safety boundary

From v1.6.1 onward the native worker must remain read-only to AIOStreams. The old `apply` setting maps to `shadow`; the legacy SQL writer is retired. v1.6.4 adds optional correction in outgoing Watch State v2 import responses, not in the upstream database. No new service, listener, timer, route or AIOStreams code change is necessary.

| Mode | Behavior |
| --- | --- |
| `off` | Default, normal Bridge sync |
| `shadow` | Read-only evaluation of qualified playback evidence |
| `project` | v1.6.2: align verified explicit Next Up hints |
| `detect` | v1.6.3: observe Next Up without changing imports |
| `correct` | v1.6.4: prevent qualified fresh first-play import echoes and coalesce proven duplicate explicit hints |
| `apply` | Deprecated; interpreted as shadow, never activate an older writer |

## Prerequisites and staged setup

Use the same existing, verified single-profile session, baseline, provider identity graph and original Compose owner. Do not infer a profile from titles or change AIOStreams permissions. In an already qualified deployment, retain the following mount boundaries:

- AIOStreams database directory -> `/aio-data:ro`.
- Restricted identity session/baseline directory -> `/run/identity:ro`.
- Bridge's persistent state -> `/app/data` (read/write).

Set `PULL_IDENTITY_MODE=trakt`; leave `JELLYFIN_GATEWAY_ENABLED=false` and `AIO_RECONCILER_MODE=off` for the Bridge-only topology. Start with `IDENTITY_MODE=shadow` or `detect` for a new qualification. Use `IDENTITY_MODE=correct` only when the complete profile mapping and read access are verified. Optional `RESUME_AUDIT=true` records categorized playback evidence; keep logs private. If read-only access fails, hold rather than granting write permissions or running as root. No supplemental writer group is needed.

Use [Operations](OPERATIONS.md) for any approved Bridge-only recreation and preserve the current Compose stack, profile, credentials and backups. The historical v1.6.0 shadow installer and its overlay are frozen references for an old deployment, **not** current install or cutover recipes. Keep all legacy writers and timers disabled.

## Correction and monitoring

The observer checks up to 50 visible Next Up entries on startup, confirmed completion or changed episode activity during ordinary imports. It requires matching provider ownership, profile, history anchors and repeat shelf/SQLite evidence. Ambiguity, active progress, rewatch or access failure preserves ordinary imports. Proofs expire or invalidate; the reads and upstream import are not atomic. Scope is consecutive same-season episodes, not cross-season/specials cleanup.

Inspect `phase=import_evidence` for observed groups and eligible echoes, `phase=new_echo` for a prevented new echo and `phase=next_up` for collapsed explicit hints. A zero collapsed count is alignment only. No opportunity in normal playback is not evidence of a successful correction. Cards that AIOStreams independently computes from existing rows may still remain duplicated. Do not delete history or reset user state to force a case.

## Safe rollback

Restore the approved prior read-only Bridge configuration/image using the original Compose project; preserve all volumes and credentials. Keep the live AIO database untouched. Use passive monitoring of normal playback, history, resume, rewatch and completion, rather than a synthetic duplicate on production.

See [v1.6.4 release scope and qualification](releases/v1.6.4.md), [configuration](CONFIGURATION.md) and [troubleshooting](TROUBLESHOOTING.md).
