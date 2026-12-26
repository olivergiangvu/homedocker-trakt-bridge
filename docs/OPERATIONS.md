# Operations — Trakt Bridge

[Home](../README.md) · [Setup](SETUP.md) · [Troubleshooting](TROUBLESHOOTING.md)

## Health and dashboard

```bash
docker compose ps
curl -fsS http://127.0.0.1:7000/health
curl -fsS http://127.0.0.1:7000/readiness
```

Health checks the process; readiness also checks database/profile configuration. In the dashboard, inspect connection state, last authoritative sync and recent active errors. Cached/stale results are not new authoritative syncs. Historical failed events are not necessarily active failures.

## Backup

Keep a consistent SQLite online backup of /app/data/bridge.db with the existing private .env (including BRIDGE_SECRET_KEY), Compose files/overlays and reverse-proxy configuration. Losing the encryption key can make restored OAuth credentials unusable. Do not copy a WAL-active SQLite database as an assumed consistent backup.

## Update

Review [release notes](releases/v1.6.4.md). Identify the current Compose owner and keep its existing overlays, volume, profile mapping and settings. Record the old image ID and take a protected backup. Change only TRAKT_BRIDGE_IMAGE to the selected reviewed version/digest. For a standard Compose installation:

```bash
docker compose config -q
docker compose pull trakt-bridge
docker compose up -d --no-deps trakt-bridge
```

Use the original Compose project and every original -f file if you use overlays. Check health/readiness and watched/resume behavior. Verify optional Gateway listener, exact client routes and WebSocket refresh separately. Do not run a second Bridge writer or delete volumes. Use the version-specific image for the selected published release; see [Setup](SETUP.md) and the corresponding GitHub Release for its immutable digest. The mutable latest alias was deliberately not changed.

## Existing native deployments

Use the Compose project labels to locate all active overlays before moving a checkout. Keep the production overlays in the stack directory and preserve the gateway settings, identity mode, read-only session mount, and Bridge data volume. Explicitly require `/aio-data:ro` and `/run/identity:ro`; `/app/data` remains writable. Remove obsolete writer-group overrides from any planned deployment, not by changing AIOStreams ownership. Check the rendered Compose configuration privately because it contains credentials. Recreate only the Bridge. Confirm health and readiness, verify the image digest and keep the previous image for rollback.

Archive superseded QA helpers only after checking for references from Docker and systemd. Preserve the session, baseline, receipts, database backups, credentials and disabled legacy recovery units. Do not schedule discovery scans or start another identity writer. The old apply/RC4.4-D writer and timers are retired for this topology. Do not run historical host installers against current production.

## Bridge-only correction validation

With qualified `IDENTITY_MODE=correct`, inspect privacy-safe identity events (`phase=import_evidence`, `phase=new_echo`, `phase=next_up`). The latter two report a correction only when an echo was prevented or a duplicate hint was collapsed; zero eligible groups is no correction evidence. Retain ordinary watch history, resume, real rewatch and existing profile settings. Use passive monitoring; do not induce duplicates or edit SQLite. See [release scope](releases/v1.6.4.md).

## Rollback

Restore the prior image selector and recreate only the Bridge under the same Compose project. Keep the current data if schema-compatible; a database restore can discard newer viewing history and should be intentional. Keep the previously accepted read-only image and exact Compose wrapper (HomeDocker v1.6.2 local rollback, or published v1.6.1 for installations using it) and protected backup until acceptance is complete. Never roll back to an active SQL writer or restore stale databases over ongoing playback. Do not change AIOStreams or Trakt directly.

## Upstream and optional features

AIOStreams is an independently versioned upstream; update it separately and verify the watch_state contract. Do not rewrite history or purge state on an upstream update. For optional Gateway/refresh features see [v1.5 guide](V1.5-INPLACE.md). The old RC2/v1.4 migration helpers are historical, not normal maintenance.

## Logs

```bash
docker compose logs --tail=100 trakt-bridge
```

Redact private manifest URLs, API keys, Trakt tokens and profile identifiers before reporting. Avoid broad Docker prune commands. [Troubleshooting](TROUBLESHOOTING.md).
