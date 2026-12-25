import path from 'node:path';

export const APP_NAME = 'HomeDocker Trakt Bridge';
export const APP_VERSION = '1.6.4';

function requireEnv(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

function intEnv(name, fallback, min, max) {
  const value = Number(process.env[name] || fallback);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}`);
  }
  return value;
}

function intEnvCompat(primary, legacy, fallback, min, max) {
  const raw = process.env[primary] ?? (legacy ? process.env[legacy] : undefined) ?? fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    const suffix = legacy ? ` (legacy ${legacy} is also accepted)` : '';
    throw new Error(`${primary} must be an integer between ${min} and ${max}${suffix}`);
  }
  return value;
}

function enumEnv(name, fallback, allowed) {
  const value = (process.env[name] || fallback).trim().toLowerCase();
  if (!allowed.includes(value)) {
    throw new Error(`${name} must be one of: ${allowed.join(', ')}`);
  }
  return value;
}

function boolEnv(name, fallback = false) {
  const raw = process.env[name];
  if (raw == null || raw.trim() === '') return fallback;
  const value = raw.trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(value)) return true;
  if (['0', 'false', 'no', 'off'].includes(value)) return false;
  throw new Error(`${name} must be a boolean`);
}

export function loadConfig() {
  const publicBaseUrl = requireEnv('PUBLIC_BASE_URL').replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(publicBaseUrl)) {
    throw new Error('PUBLIC_BASE_URL must start with http:// or https://');
  }

  const requestedIdentityMode = enumEnv('IDENTITY_MODE', 'off', ['off','shadow','apply','project','detect','correct']);
  if (requestedIdentityMode === 'apply') {
    console.warn(JSON.stringify({component:'identity',policy:'shadow',hold:'direct_write_disabled'}));
  }
  const dataDir = (process.env.DATA_DIR || '/app/data').trim();
  const port = intEnv('PORT', 7000, 1, 65535);
  const pullCacheTtlSeconds = intEnvCompat('PULL_CACHE_TTL_SECONDS', 'PULL_TTL_SECONDS', 60, 15, 3600);
  const pullHintSeconds = intEnvCompat('PULL_HINT_SECONDS', null, pullCacheTtlSeconds, 15, 3600);

  return {
    publicBaseUrl,
    redirectUri: `${publicBaseUrl}/oauth/callback`,
    traktClientId: requireEnv('TRAKT_CLIENT_ID'),
    traktClientSecret: requireEnv('TRAKT_CLIENT_SECRET'),
    bridgeSecret: requireEnv('BRIDGE_SECRET_KEY'),
    adminKey: requireEnv('ADMIN_KEY'),
    dataDir,
    dbPath: path.join(dataDir, 'bridge.db'),
    port,
    logLevel: (process.env.LOG_LEVEL || 'info').toLowerCase(),
    displayTimeZone: (process.env.DISPLAY_TIMEZONE || 'Asia/Ho_Chi_Minh').trim(),
    pullCacheTtlSeconds,
    pullHintSeconds,
    // Compatibility alias for older tests/local tooling. Runtime code uses the
    // split cache TTL + manifest hint fields above.
    pullTtlSeconds: pullCacheTtlSeconds,
    pullStaleIfErrorSeconds: intEnv('PULL_STALE_IF_ERROR_SECONDS', 3600, 60, 86400),
    pullMaxPages: intEnv('PULL_MAX_PAGES', 500, 1, 1000),
    bulkSingleDedupeSeconds: intEnv('BULK_SINGLE_DEDUPE_SECONDS', 300, 30, 1800),
    historyDedupeSeconds: intEnv('HISTORY_DEDUPE_SECONDS', 300, 0, 1800),
    pullIdentityMode: enumEnv('PULL_IDENTITY_MODE', 'trakt', ['trakt', 'aiostreams']),
    // Entirely HomeDocker-owned adapter; NO edits, pinning or restart of AIO.
    // Disabled until explicit nginx location-level canary and user mapping.
    jellyfinGatewayEnabled: boolEnv('JELLYFIN_GATEWAY_ENABLED', false),
    jellyfinGatewayPort: intEnv('JELLYFIN_GATEWAY_PORT', 7101, 1024, 65535),
    // Conservative default; canary-only opt-in after upstream latency measurements.
    jellyfinGatewayNextUpTimeoutMs: intEnv('JELLYFIN_GATEWAY_NEXTUP_TIMEOUT_MS', 8000, 8000, 20000),
    // StartIndex=0 may be projected only for a demonstrably short complete page.
    // Never rewrite full or later pages; AIO pagination remains authoritative.
    jellyfinGatewayFirstPageMode: enumEnv('JELLYFIN_GATEWAY_FIRST_PAGE_MODE', 'short_first_page_only', ['off', 'short_first_page_only']),
    // One explicitly mapped Jellyfin-compatible upstream per listener. AIO is primary.
    // Remux or native Jellyfin may be selected separately after same-user API validation.
    jellyfinGatewaySourceKind: enumEnv('JELLYFIN_GATEWAY_SOURCE_KIND', 'aiostreams', ['aiostreams', 'remux', 'jellyfin']),
    jellyfinGatewayUpstreamUrl: (process.env.JELLYFIN_GATEWAY_UPSTREAM_URL || '').trim(),
    // Generic Jellyfin source user ID; historical AIO-specific env remains an alias.
    jellyfinGatewayUserId: ((process.env.JELLYFIN_GATEWAY_USER_ID ?? process.env.JELLYFIN_GATEWAY_AIO_USER_ID) || '').trim(),
    jellyfinGatewayProfileId: (process.env.JELLYFIN_GATEWAY_PROFILE_ID || '').trim(),
    // Opt-in raw Resume response passthrough; no identity normalization.
    jellyfinGatewayResumePassThrough: boolEnv('JELLYFIN_GATEWAY_RESUME_PASSTHROUGH', false),
    // v1.5: one opt-in WS route on the EXISTING Gateway listener, no new writer.
    jellyfinGatewayWsNotifyEnabled: boolEnv('JELLYFIN_GATEWAY_WS_NOTIFY_ENABLED', false),
    // Old RC6 proof import is never automatic in a normal Bridge deploy.
    jellyfinGatewayLegacyImport: enumEnv('JELLYFIN_GATEWAY_LEGACY_IMPORT', 'off', ['off', 'preview', 'apply']),
    identityMode: requestedIdentityMode === 'apply' ? 'shadow' : requestedIdentityMode,
    resumeAudit: boolEnv('RESUME_AUDIT', false),
    aioReconcilerMode: enumEnv('AIO_RECONCILER_MODE', 'off', ['off', 'detect', 'compare']),
    aioDbPath: (process.env.AIO_DB_PATH || '/aio-data/db.sqlite').trim(),
    aioUnplayedEchoGuard: boolEnv('AIO_UNPLAYED_ECHO_GUARD', false),
    aioHistoryEchoGuard: boolEnv('AIO_HISTORY_ECHO_GUARD', false),
    aioHistoryEvidenceIntervalMs: intEnv('AIO_HISTORY_EVIDENCE_INTERVAL_MS', 1000, 250, 5000),
    aioHistoryEvidenceLookbackSeconds: intEnv('AIO_HISTORY_EVIDENCE_LOOKBACK_SECONDS', 120, 10, 3600),
    aioHistoryEvidenceMaxRows: intEnv('AIO_HISTORY_EVIDENCE_MAX_ROWS', 500, 10, 5000),
    aioHistoryCohortWindowMs: intEnv('AIO_HISTORY_COHORT_WINDOW_MS', 10000, 500, 30000),
    aioHistoryCohortMinItems: intEnv('AIO_HISTORY_COHORT_MIN_ITEMS', 3, 2, 100),
    canonicalHistoryMaxAgeSeconds: intEnv('CANONICAL_HISTORY_MAX_AGE_SECONDS', 900, 60, 86400),
    canonicalOnDemandVerify: boolEnv('CANONICAL_ON_DEMAND_VERIFY', false),
    canonicalVerifyMinIntervalSeconds: intEnv('CANONICAL_VERIFY_MIN_INTERVAL_SECONDS', 120, 30, 3600),
    aioReconcileIntervalSeconds: intEnv('AIO_RECONCILE_INTERVAL_SECONDS', 15, 5, 3600),
    aioReconcileGraceSeconds: intEnv('AIO_RECONCILE_GRACE_SECONDS', 30, 5, 3600),
    aioReconcileQuietSeconds: intEnv('AIO_RECONCILE_QUIET_SECONDS', 300, 60, 7200),
    aioReconcileCoverageLookbackSeconds: intEnv('AIO_RECONCILE_COVERAGE_LOOKBACK_SECONDS', 180, 15, 3600),
    aioReconcilePositionToleranceMs: intEnv('AIO_RECONCILE_POSITION_TOLERANCE_MS', 2000, 0, 30000),
    aioReconcileSinkName: (process.env.AIO_RECONCILE_SINK_NAME || 'homedocker-trakt-bridge').trim(),
    aioReconcileSinkInstanceId: (process.env.AIO_RECONCILE_SINK_INSTANCE_ID || '').trim() || null,
    aioReconcileMaxRows: intEnv('AIO_RECONCILE_MAX_ROWS', 100, 1, 5000),
    userAgent: (process.env.USER_AGENT || `${APP_NAME.replaceAll(' ', '-')}/${APP_VERSION}`).trim(),
  };
}
