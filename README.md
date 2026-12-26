# HomeDocker Trakt Bridge

Keep watched history, resume progress and watchlists in sync between AIOStreams and Trakt. Use Trakt as the canonical history while continuing to watch in your preferred Jellyfin-compatible client.

[![Stable](https://img.shields.io/badge/Stable-v1.6.4-blue)](https://github.com/olivergiangvu/homedocker-trakt-bridge/releases/tag/v1.6.4) [![CI](https://github.com/olivergiangvu/homedocker-trakt-bridge/actions/workflows/ci.yml/badge.svg)](https://github.com/olivergiangvu/homedocker-trakt-bridge/actions/workflows/ci.yml)

[Install](docs/SETUP.md) · [Configuration](docs/CONFIGURATION.md) · [Operations](docs/OPERATIONS.md) · [Troubleshooting](docs/TROUBLESHOOTING.md) · [Release notes](docs/releases/v1.6.4.md)

## v1.6.4 — Bridge-only identity correction

This Stable adds opt-in protection against verified first-play import echoes and duplicate explicit Next Up hints, building on v1.6.1 read-only identity safety. It does not modify AIOStreams code, SQLite, ownership, routes, or gateway settings. Existing cards calculated by AIOStreams can remain duplicated. See [scope and qualification](docs/releases/v1.6.4.md) and [identity configuration](docs/identity-v160.md).

See the [v1.6.4 GitHub Release](https://github.com/olivergiangvu/homedocker-trakt-bridge/releases/tag/v1.6.4) for the verified immutable registry digest and explicit qualification limits.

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
TRAKT_BRIDGE_IMAGE=ghcr.io/olivergiangvu/homedocker-trakt-bridge@sha256:20846943de9c737539d2df5f299a8ca27b909abac800eb80959e0697ca92a31b
```

```bash
docker compose config -q
docker compose pull
docker compose up -d
curl -fsS http://127.0.0.1:7000/health
```

Follow [Setup](docs/SETUP.md) to configure HTTPS, connect Trakt and copy your profile's private addon manifest into AIOStreams. The example pins the verified immutable v1.6.4 digest; leave an existing production stack unchanged until a separate deployment is approved.

## Everyday use

Watch through AIOStreams as usual. In the Bridge dashboard, check connection, last authoritative sync and active errors. Avoid multiple independent tracker writers recording the same playback.

Optional Gateway features stay off until the exact source/user/profile and client routes are configured. They do not require a second Bridge and are not a general-purpose Jellyfin proxy.

[Configuration](docs/CONFIGURATION.md) · [Integrations](docs/INTEGRATIONS.md) · [Operations](docs/OPERATIONS.md) · [Optional Gateway and refresh guide](docs/V1.5-INPLACE.md).

## About

MIT license. Independent self-hosted project. Keep Trakt credentials, private manifest URLs and database encryption keys out of issues. [Documentation index](docs/README.md) · [Security](SECURITY.md) · [Changelog](CHANGELOG.md).
