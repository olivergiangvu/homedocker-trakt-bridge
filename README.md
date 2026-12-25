# HomeDocker Trakt Bridge

Keep watched history, resume progress and watchlists in sync between AIOStreams and Trakt. Use Trakt as the canonical history while continuing to watch in your preferred Jellyfin-compatible client.

[![Stable](https://img.shields.io/badge/Stable-v1.6.0-blue)](https://github.com/olivergiangvu/homedocker-trakt-bridge/releases/tag/v1.6.0) [![CI](https://github.com/olivergiangvu/homedocker-trakt-bridge/actions/workflows/ci.yml/badge.svg)](https://github.com/olivergiangvu/homedocker-trakt-bridge/actions/workflows/ci.yml)

[Install](docs/SETUP.md) · [Configuration](docs/CONFIGURATION.md) · [Operations](docs/OPERATIONS.md) · [Troubleshooting](docs/TROUBLESHOOTING.md) · [Release notes](docs/releases/v1.6.0.md)

## v1.6.4 candidate

[Bridge-only import correction](docs/releases/v1.6.4.md) handles verified first-play echoes and duplicate Next Up hints. Existing cards generated entirely by AIOStreams can remain visible.

## v1.6.3 candidate

[Read-only duplicate detection](docs/releases/v1.6.3.md) checks the AIO Next Up shelf after completion. Use `IDENTITY_MODE=detect` to log evidence and keep standard imports.

## v1.6.2 candidate

[Optional Next Up deduplication](docs/releases/v1.6.2.md) runs on Bridge imports with AIOStreams mounted read-only.

## v1.6.1 safety update

[Native identity runs read-only](docs/releases/v1.6.1.md). Remove old apply overrides and mount `/aio-data` read-only. Trakt synchronization continues. Automatic SQL merging is suspended.

## Features

- [Native episode identity and resume audit](docs/identity-v160.md), both opt-in.
- Trakt watched history, resume, scrobbling and watchlist integration using AIOStreams watch_state v2.
- OAuth account profiles, dashboard and delivery diagnostics.
- Retry and deduplication guards for playback/history events.
- Optional read-only Jellyfin NextUp identity projection.
- Optional authenticated WebSocket refresh hints after an AIOStreams state import.

```mermaid
flowchart LR
  C[Playback clients] <--> A[AIOStreams]
  A <-->|Watch State v2| B[Trakt Bridge]
  B <-->|History / progress| T[Trakt]
  B -.-> G[Optional NextUp / refresh gateway]
  G -.-> A
```

## Quick start

**Requirements:** Linux with Docker Compose, a Trakt API application, existing AIOStreams and an HTTPS reverse proxy.

```bash
git clone --branch main https://github.com/olivergiangvu/homedocker-trakt-bridge.git
cd homedocker-trakt-bridge
cp .env.example .env
chmod 600 .env
cp compose.example.yml compose.yml
```

Edit .env with your own Trakt app credentials, HTTPS origin and independent generated secrets. Set the image to the stable version explicitly:

```env
TRAKT_BRIDGE_IMAGE=ghcr.io/olivergiangvu/homedocker-trakt-bridge@sha256:04c02dd91b0cea8f4222447f1145924423ff63008128c6b062e58ac8e0fd707b
```

```bash
docker compose config -q
docker compose pull
docker compose up -d
curl -fsS http://127.0.0.1:7000/health
```

Follow [Setup](docs/SETUP.md) to configure HTTPS, connect Trakt and copy your profile's private addon manifest into AIOStreams. Pin the published v1.6.0 image digest for reproducible deployments.

## Everyday use

Watch through AIOStreams as usual. In the Bridge dashboard, check connection, last authoritative sync and active errors. Avoid multiple independent tracker writers recording the same playback.

Optional Gateway features stay off until the exact source/user/profile and client routes are configured. They do not require a second Bridge and are not a general-purpose Jellyfin proxy.

[Configuration](docs/CONFIGURATION.md) · [Integrations](docs/INTEGRATIONS.md) · [Operations](docs/OPERATIONS.md) · [Optional Gateway and refresh guide](docs/V1.5-INPLACE.md).

## About

MIT license. Independent self-hosted project. Keep Trakt credentials, private manifest URLs and database encryption keys out of issues. [Documentation index](docs/README.md) · [Security](SECURITY.md) · [Changelog](CHANGELOG.md).
