# Install HomeDocker Trakt Bridge v1.6.4

[Home](../README.md) · [Configuration](CONFIGURATION.md) · [Operations](OPERATIONS.md)

## 1. Prepare

You need Docker Engine and Compose on Linux, an existing AIOStreams installation supporting watch_state v2, a Trakt account/API application and a trusted HTTPS reverse proxy. This guide is for a **new installation**; use Operations for upgrades.

```bash
git clone --branch main https://github.com/olivergiangvu/homedocker-trakt-bridge.git
cd homedocker-trakt-bridge
cp .env.example .env
chmod 600 .env
cp compose.example.yml compose.yml
nano .env
```

## 2. Configure

Create or review your application at [Trakt API apps](https://app.trakt.tv/settings/apps/api). Use its own client ID and secret. Set these values privately:

```env
TRAKT_BRIDGE_IMAGE=ghcr.io/olivergiangvu/homedocker-trakt-bridge@sha256:20846943de9c737539d2df5f299a8ca27b909abac800eb80959e0697ca92a31b
PUBLIC_BASE_URL=https://trakt.example.com
TRAKT_CLIENT_ID=YOUR_CLIENT_ID
TRAKT_CLIENT_SECRET=YOUR_CLIENT_SECRET
BRIDGE_SECRET_KEY=YOUR_FIRST_RANDOM_SECRET
ADMIN_KEY=YOUR_SECOND_RANDOM_SECRET
PULL_IDENTITY_MODE=trakt
JELLYFIN_GATEWAY_ENABLED=false
```

Generate the two secrets independently with openssl rand -hex 32. Use your actual HTTPS origin and match the OAuth redirect configuration to the Bridge callback shown by setup. Keep all other defaults initially. Use the immutable v1.6.4 digest above, verified in the [v1.6.4 GitHub Release](https://github.com/olivergiangvu/homedocker-trakt-bridge/releases/tag/v1.6.4). The mutable latest tag can point to a different version.

## 3. Start

```bash
docker compose config -q
docker compose pull
docker compose up -d
docker compose ps
curl -fsS http://127.0.0.1:7000/health
```

The Bridge backend is loopback-only. Health should report version 1.6.4.

## 4. Configure HTTPS

Point your host reverse proxy's dedicated trusted HTTPS hostname at http://127.0.0.1:7000. Preserve the correct host and forwarded HTTPS scheme. For host nginx, a typical proxy location is:

```nginx
location / {
    proxy_pass http://127.0.0.1:7000;
    proxy_set_header Host $http_host;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

Use your own TLS certificate, test nginx -t before reload and ensure PUBLIC_BASE_URL matches the reachable external origin. A containerized proxy requires a separate verified host route. Never directly expose port 7000. Keep token-bearing URLs out of access logs and avoid sharing screenshots of setup.

## 5. Connect Trakt

Open https://YOUR-HOST/setup?key=YOUR_ADMIN_KEY privately. Create a profile if needed and complete Trakt authorization. Verify:

```bash
curl -fsS http://127.0.0.1:7000/readiness
```

A configured instance should report ready=true. Before a profile is connected, readiness may be 503.

## 6. Connect AIOStreams

In the profile dashboard, find **AIOStreams Connection → Manifest URL**, click Copy and install that private URL in AIOStreams. Wait for the first authoritative sync. Keep Trakt as the single external watched/resume read authority; for AIOMetadata sharing the same ecosystem, see [Integrations](INTEGRATIONS.md) and the This server only tracker setting.

Open a client and check a known watched title and resume position. Do not add another writer to the same history just to test synchronization.

## Optional features

Start with the core Bridge. Read [native identity and correction](identity-v160.md) before opting into any identity mode. Keep `/aio-data` and `/run/identity` read-only; never add writer groups or enable a legacy SQL writer. For NextUp/refresh features, review [Gateway setup](V1.5-INPLACE.md) and [Configuration](CONFIGURATION.md). Keep the listener and notify flags off until the user/profile mapping and exact routes are verified. Never point a whole client at Gateway port 7101.

Next: [Operations](OPERATIONS.md) · [Troubleshooting](TROUBLESHOOTING.md).
