# Operations — Trakt Bridge v1.5.0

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

Review [release notes](releases/v1.5.0.md). Identify the current Compose owner and keep its existing overlays, volume, profile mapping and settings. Record the old image ID and take a protected backup. Change only TRAKT_BRIDGE_IMAGE to the selected reviewed version/digest. For a standard Compose installation:

```bash
docker compose config -q
docker compose pull trakt-bridge
docker compose up -d --no-deps trakt-bridge
```

Use the original Compose project and every original -f file if you use overlays. Check health/readiness and watched/resume behavior. Verify optional Gateway listener, exact client routes and WebSocket refresh separately. Do not run a second Bridge writer or delete volumes. The v1.5 image is available at ghcr.io/olivergiangvu/homedocker-trakt-bridge:1.5.0; see [Setup](SETUP.md) for its immutable digest. The mutable latest alias was deliberately not changed.

## Rollback

Restore the prior image selector and recreate only the Bridge under the same Compose project. Keep the current data if schema-compatible; a database restore can discard newer viewing history and should be intentional. Keep the prior image and protected backup until acceptance is complete.

## Upstream and optional features

AIOStreams is an independently versioned upstream; update it separately and verify the watch_state contract. Do not rewrite history or purge state on an upstream update. For optional Gateway/refresh features see [v1.5 guide](V1.5-INPLACE.md). The old RC2/v1.4 migration helpers are historical, not normal maintenance.

## Logs

```bash
docker compose logs --tail=100 trakt-bridge
```

Redact private manifest URLs, API keys, Trakt tokens and profile identifiers before reporting. Avoid broad Docker prune commands. [Troubleshooting](TROUBLESHOOTING.md).
