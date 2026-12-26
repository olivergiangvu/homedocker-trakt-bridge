# Troubleshooting

## Web/Desktop does not refresh after Trakt history changes

First confirm the new state has actually been imported by AIOStreams. The optional v1.5 WebSocket relay sends refresh hints **after** import; it is not an instant Trakt push. Check the exact user/profile mapping, read-only AIO mount, Gateway/notify flags and the actual authenticated WebSocket route. See [optional refresh guide](V1.5-INPLACE.md). Do not broaden the proxy route or add a second writer.

This guide focuses on production symptoms rather than implementation internals.

## Dashboard shows `Attention`

The dashboard only treats **recent active errors** as operational attention.

Historical failures remain in the database for diagnostics but should not keep the service unhealthy indefinitely.

Check:

```text
Active errors · 30m
Latest poll
Last authoritative sync
Recent events -> Errors
```

Then inspect raw detail only if needed.

## Continue Watching shows duplicate cards

First determine whether the duplicate exists in AIOStreams state or only in the client.

### 1. Check AIOStreams watch state

If two different provider identities exist for the same title, identify which sink created each row. **Compare `series_key` and `base_id`, not only `item_key`**: an episode can be keyed under `e|tmdb:...:S:E` while its parent is `s|tt...`. A query matching only `e|ttOLD:%` can miss an entire local AIO history timeline.

If a title has multiple provider identities, investigate them read-only; do not automatically drop or delete records. Use the [advanced identity diagnostics](DEVELOPMENT.md) only if needed.

HomeDocker production should have one external watched/resume read authority:

```text
Trakt -> Trakt Bridge -> AIOStreams
```

AIOMetadata should use:

```text
Trackers = This server only
```

### 2. Check pull identity mode

Recommended:

```env
PULL_IDENTITY_MODE=trakt
```

This is required when clients may read native Trakt and AIOStreams in parallel.

### 3. Check Bridge-only correction evidence

On v1.6.4 with qualified `IDENTITY_MODE=correct`, check `phase=import_evidence` for eligible cases, `phase=new_echo` for a prevented echo and `phase=next_up` for collapsed duplicate hints. Zero eligible groups or a zero collapse is not proof of a correction. Existing AIO-only cards can remain visible. Keep `/aio-data` read-only and do not delete rows, change permissions, force imports or restart services merely to create a test case. See [v1.6.4 limits](releases/v1.6.4.md).

### 4. Check the client only after server state is clean

If AIOStreams returns one identity but a client still shows two cards, investigate the client's cached state or independently combined tracker inputs.

Do not delete AIOStreams state blindly to fix a client cache symptom.

The historical dual-IMDb case is documented in [DEVELOPMENT.md](DEVELOPMENT.md).

## v1.4 Gateway listener is healthy, but NextUp is unchanged

Separate three independent states: (1) **listener provisioned** with exact source/user/profile mapping, (2) **effective Identity Filter** AUTO ON or persistent manual OFF, and (3) an **authorized client actually routed to that exact NextUp-only endpoint**.

- The public `.env.example` defaults to `JELLYFIN_GATEWAY_ENABLED=false`. The Gateway is not activated simply by installing v1.4.
- A ready listener or dashboard `ON` state is not evidence that Odin, Remux, Trellis, Strand, Desktop, nginx or QuickConnect uses it.
- The filter only handles **eligible short first-page TV-series alias collisions** in `GET /Shows/NextUp` after authenticated same-user verification. Full/paginated/unknown-count requests, unsupported query selectors, movies, `/UserItems/Resume`, ambiguous aliases or competing playback resumes are deliberately passed through.
- A known Desktop `userId`/`Limit=24`/`EnableResumable=false` query shape is not covered by the RC2 policy. Do not remove query parameters or broaden routing just to force a match.
- Off-window NextUp item insertion is **not** shipped; related PRs are research-only. Do not delete watched records or force Trakt resync to make a missing shelf item appear.

Troubleshoot read-only: check the authenticated dashboard's listener/filter/source mapping, compare the original AIO NextUp response with the requested client route (without publishing tokens), then review [v1.4 operations](STABLE-V1.4-OPERATIONS.md) and [release limitations](releases/v1.4.0.md). Never point a whole Jellyfin client at Gateway port `7101`.

## The same viewing appears twice in Trakt history

This is different from duplicate Continue Watching cards. A duplicate Trakt history entry means Trakt recorded two viewing events for the same media item.

The first check is whether more than one component can write playback to Trakt, for example a client's native Trakt integration plus AIOStreams -> Trakt Bridge. AIOMetadata or another tracker integration may add another write path depending on configuration.

Do not assume the Bridge is the cause from the duplicate count alone. Compare timestamps and isolate writers one at a time before changing dedupe behavior.

This remains a non-blocking post-v1.0 investigation for the HomeDocker deployment because watched/resume state, identity and client sync remain correct. See the integration caveat in [INTEGRATIONS.md](INTEGRATIONS.md).

## Trakt returns HTTP 422 for `/scrobble/pause`

AIOStreams can emit pause/unfinished-stop events at `0%` progress.

Trakt rejects sub-1% scrobbles.

Since v0.3.7 the bridge handles this locally:

```text
progress < 1%
  start / pause / unfinished stop -> ignored + acknowledged
  explicit played stop           -> history add
```

If you see old `422` rows in event history, check their timestamp. They may be historical rows retained from before the guard was deployed.

## AIOStreams shows old `failed` watch deliveries

AIOStreams delivery state has three meanings:

```text
pending    = outstanding / retryable work
delivered  = terminal success
failed     = terminal failure retained for diagnostics
```

When checking whether the Bridge has an active handoff backlog, inspect **`pending`** rows and the sink status. Historical `failed` rows are not themselves pending work and are not retried indefinitely.

A healthy steady state should have:

```text
Bridge sink status = connected
pending deliveries = 0
```

Keep terminal `failed` rows for diagnostics unless you have a separate retention policy. For the HomeDocker v1.0 qualification, two old pre-guard sub-1% `pause/stop` HTTP 422 rows remained as terminal failures while the sink was connected with zero pending deliveries.

## Watched movie/episode counts show `—`

A cache-only poll does not necessarily include the full watched/watchlist payload.

The dashboard separates:

```text
Latest poll             = most recent pull request, including cache responses
Last authoritative sync = most recent full pull carrying watched/watchlist state
```

Use the authoritative counts for health interpretation.

## `/health` works but `/readiness` returns 503

`/health` only proves the process is alive.

`/readiness` also requires:

- working DB access
- supported schema
- at least one profile with usable Trakt credentials

Inspect the JSON body for:

```text
database
schemaVersion
schemaExpected
connectedProfiles
status
```

If `status=setup_required` after the service had previously been connected, inspect authenticated `/status` for:

```text
profile.connectionState
profile.reconnectRequired
```

## Trakt profile requires reconnect

v0.5.0 treats Trakt OAuth `invalid_grant` as a credential-state transition rather than a generic retryable failure.

Expected behavior:

```text
invalid_grant
  -> unusable local OAuth tokens are cleared
  -> profile.connectionState = reconnect_required
  -> profile.reconnectRequired = true
  -> /readiness = setup_required
```

Open the profile dashboard and complete **Connect/Reconnect Trakt**. A successful OAuth callback stores fresh tokens and returns the profile state to `connected`.

Do not restore the rejected token values from an old `.env` or manual DB edit. OAuth tokens live in `bridge.db` and are encrypted with `BRIDGE_SECRET_KEY`.

If OAuth cannot complete, verify:

- `PUBLIC_BASE_URL`
- Trakt app redirect URI
- reverse proxy HTTPS routing
- `TRAKT_CLIENT_ID`
- `TRAKT_CLIENT_SECRET`

## Trakt profile is manually disconnected

A manual disconnect is different from `reconnect_required`:

```text
profile.connectionState = disconnected
profile.reconnectRequired = false
```

Use the profile setup page to connect again when desired.

## Manifest does not work in AIOStreams

Use the **Manifest URL** displayed on the profile dashboard.

Do not manually reconstruct it.

Verify:

- profile still exists
- bridge secret has not changed unexpectedly
- public HTTPS URL is reachable
- manifest URL has not been truncated when copied

The manifest URL is a credential. If it is exposed, rotate the relevant bridge secret/profile credentials rather than publishing the URL in logs or screenshots.

## Pulls are repeatedly served from stale cache

Stale cache is only used for bounded fallback on transient Trakt failures such as rate limiting or upstream 5xx.

Inspect Recent Events -> Pull and the raw detail for:

```text
source
cacheLayer
ageSeconds
upstreamError
retryAfter
```

Persistent stale fallback indicates the upstream issue is not recovering.

Authentication/reconnect failures do not use stale fallback as a substitute for valid credentials.

## DB schema mismatch

The bridge fails closed if the DB schema is newer than the binary understands.

Do not force `PRAGMA user_version` manually.

Use the matching application version or restore the matching pre-upgrade DB backup.
