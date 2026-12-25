import { representableMetaIds } from './media-ids.mjs';
export function guard(ok, reason) {
  if (!ok) throw Object.assign(new Error(reason), { hold: reason });
}
export function providers(ids) {
  const keys = representableMetaIds(Object.fromEntries(Object.entries(ids).filter(([,v]) => v != null)));
  guard(keys.length && keys.every(x => /^(tt\d{7,12}|(tmdb|tvdb):[1-9]\d{0,14})$/.test(x)), 'provider');
  return keys;
}

// Only use show IDs confirmed by Trakt. A title can nominate a candidate, never prove it.
export async function resolve(job, graph, peerKeys, lookup) {
  const { ids, source } = job;
  const root = String(ids.trakt);
  const primary = providers(ids);
  guard(primary.length >= 2 && /^[1-9]\d*$/.test(root), 'weak_identity');
  const keys = new Set(primary);
  const known = graph.shows?.[root];
  if (known) {
    const old = providers({ ...known, imdb: known.canonicalImdb });
    guard(old.every(k => keys.has(k)), 'changed_owner');
    for (const k of known.aliases) {
      guard(/^tt\d{7,12}$/.test(k), 'invalid_alias');
      keys.add(k);
    }
  }
  const extra = [...new Set([source, ...peerKeys])].filter(k => !keys.has(k));
  guard(extra.length <= 3 && extra.every(k => /^tt\d{7,12}$/.test(k)) && (!extra.length || ids.imdb), 'unknown_owner');
  if (extra.length) {
    for (const k of [...primary, ...extra]) {
      const other = await lookup(k);
      guard(String(other.trakt) === root && providers(other).join() === primary.join(), 'reverse_lookup');
      keys.add(k);
    }
  }
  guard(keys.size <= 16 && !(graph.conflicts || []).some(c => keys.has(c.id) || String(c.observedShow) === root), 'quarantine');
  for (const [t, row] of Object.entries(graph.shows || {})) {
    if (t !== root) guard(![...providers({ ...row, imdb: row.canonicalImdb }), ...row.aliases].some(k => keys.has(k)), 'collision');
  }
  return [...keys];
}

export function plan(job, keys, rows, now) {
  const slots = new Map(), clocks = new Map(), inbound = new Set(), seen = new Set();
  for (const r of rows) {
    const e = r.episode;
    const key = keys.find(x => r.item_key === 'e|' + x + ':' + job.season + ':' + e);
    guard(key && r.season === job.season && Number.isSafeInteger(e) && e > 0 &&
      r.kind === 'episode' && r.media_type === 'series' && !seen.has(r.item_key), 'physical_key');
    seen.add(r.item_key);
    const verified = keys.includes(r.base_id) || (r.origin === 'local' && key.startsWith('tmdb:') &&
      r.base_id === 'tch:series:' + key.slice(5) && r.match_key === null);
    guard(verified && r.series_key === 's|' + r.base_id, 'unverified_base');
    if (r.match_key && r.match_key !== r.item_key) inbound.add(r.match_key);
    if (!clocks.has(r.sort_at)) clocks.set(r.sort_at, new Set());
    clocks.get(r.sort_at).add(e);
    if (!slots.has(e)) slots.set(e, []);
    slots.get(e).push({ ...r, key });
  }
  const active = (slots.get(job.episode) || []).filter(r => r.origin === 'local');
  guard(active.length === 1 && active[0].position_ms === job.ms && (job.ms > 0 || active[0].played === 1)
    && active[0].updated_at >= job.at - 90000 && active[0].updated_at <= Math.min(now + 500, job.at + 30000), 'local_confirmation');
  const mode = job.ms ? (active[0].played === 1 ? 'rewatch' : 'resume') : 'completion';
  const candidates = [];
  const trusted = r => r.sink_id === job.sink || job.peerSinks?.includes(r.sink_id);
  const batch = [];
  const anchors = (a, b) => [1,2].every(offset => {
    const group = slots.get(a.episode - offset);
    const x = group?.find(r => r.key === a.key);
    const y = group?.find(r => r.key === b.key);
    return x && y && x.match_key === y.item_key && !y.match_key &&
      x.sink_id === a.sink_id && y.sink_id === b.sink_id && y.sort_at === b.sort_at &&
      group.every(r => r.origin === 'import' && r.played === 1 && r.position_ms === 0);
  });
  const roots = new Set(rows.filter(r => r.match_key && r.match_key !== r.item_key)
    .map(r => keys.find(k => r.match_key === 'e|' + k + ':' + job.season + ':' + r.episode)));
  guard(roots.size <= 1 && !roots.has(undefined), 'mixed_targets');
  const preferred = [...roots][0] || keys.find(k => rows.some(r => r.item_key.startsWith('e|' + k + ':' + job.season + ':') && r.episode !== job.episode));
  for (const [e, group] of slots) {
    if (e === job.episode || group.length < 2 || group.some(r => r.played !== 1 || r.position_ms !== 0 ||
      !Number.isSafeInteger(r.sort_at) || r.sort_at < 1e12)) continue;
    const local = group.filter(r => r.origin === 'local');
    if (local.length > 1 || (local.length && group.length !== 2)) continue;
    const target = local[0] || group.find(r => r.key === preferred);
    if (!target || (target.match_key !== null && target.match_key !== target.item_key) ||
        (roots.size && !roots.has(target.key))) continue;
    for (const a of group) {
      if (a === target || a.origin !== 'import' || !trusted(a) ||
          inbound.has(a.item_key) || (a.match_key !== null && a.match_key !== target.item_key)) continue;
      if (clocks.get(a.sort_at).size !== 1) continue;
      if (clocks.get(target.sort_at).size !== 1) {
        if (!local.length && !a.match_key && target.origin === 'import' &&
            target.sink_id === job.sink && anchors(a,target)) batch.push([a.item_key,target.item_key]);
        continue;
      }
      if (local.length) {
        if (Math.abs(a.sort_at - target.sort_at) > 60000 || group.some(r =>
          !Number.isSafeInteger(r.updated_at) || Math.abs(r.updated_at - r.sort_at) > 300000 ||
          Math.max(r.updated_at, r.sort_at) > now - 600000)) continue;
      } else if (target.origin !== 'import' || !trusted(target) || a.sort_at !== target.sort_at) continue;
      candidates.push({ a, target, local: !!local.length });
    }
  }
  const pairs = candidates.filter(({ a, target, local }) => a.match_key === null &&
    candidates.some(c => c.local === local && c.a.key === a.key && c.target.key === target.key &&
      c.a.episode !== a.episode && (!local || Math.abs(c.a.sort_at - a.sort_at) >= 300000)))
    .map(({ a, target }) => [a.item_key, target.item_key]);
  pairs.push(...batch);
  guard(pairs.length <= 30 && !pairs.some(([x]) => pairs.some(([, y]) => x === y)), 'unsafe_batch');
  return { mode, pairs };
}
