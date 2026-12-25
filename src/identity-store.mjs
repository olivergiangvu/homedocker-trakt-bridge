import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { openSync, writeFileSync, fsyncSync, closeSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { guard, plan } from './identity-plan.mjs';

const hash = x => createHash('sha256').update(x).digest('hex');
export function snapshot(db, job, keys, baseline) {
  const scopes = db.prepare("SELECT uuid,persona,id FROM watch_sinks WHERE addon_name='homedocker-trakt-bridge' AND retired_at IS NULL LIMIT 2").all();
  guard(scopes.length === 1, 'scope');
  const { uuid, persona, id } = scopes[0];
  const schema = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='watch_state'").get().sql;
  // Match the RC4.4-D Python JSON digest of the schema tuple and account tuple.
  guard(hash(JSON.stringify([schema])) === baseline[0] &&
    hash('[' + JSON.stringify(uuid) + ', ' + JSON.stringify(persona) + ']') === baseline[1] &&
    hash(JSON.stringify(job.profile)) === baseline[2], 'baseline');
  guard(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='trigger' AND tbl_name='watch_state'").get(), 'trigger');
  const sql = 'SELECT * FROM watch_state WHERE uuid=? AND persona=? AND item_key>=? AND item_key<? ORDER BY item_key LIMIT 2001';
  const read = db.prepare(sql);
  const rows = [];
  for (const key of keys) {
    const prefix = 'e|' + key + ':' + job.season;
    const args = [uuid, persona, prefix + ':', prefix + ';'];
    guard(db.prepare('EXPLAIN QUERY PLAN ' + sql).all(...args).some(r => /SEARCH.*item_key>/.test(r.detail)), 'no_index');
    rows.push(...read.all(...args));
    guard(rows.length <= 2000, 'scope_limit');
  }
  const peerSinks = db.prepare("SELECT id FROM watch_sinks WHERE uuid=? AND persona=? AND addon_name='AIOMetadata SH' AND retired_at IS NULL ORDER BY id").all(uuid,persona).map(r=>r.id);
  guard(peerSinks.length <= 1, 'ambiguous_sink');
  return { uuid, persona, id, peerSinks, rows };
}

export function inspect(path, job, keys, baseline, before, receiptDir, valid) {
  guard(statSync(path).isFile(), 'database');
  const db = new DatabaseSync(path, { readOnly: !before, timeout: 150 });
  try {
    db.exec('PRAGMA trusted_schema=OFF');
    db.exec(before ? 'BEGIN IMMEDIATE' : 'BEGIN');
    const current = snapshot(db, job, keys, baseline);
    const { uuid, persona, id, rows } = current;
    const decision = plan({ ...job, sink: id, peerSinks:current.peerSinks }, keys, rows, Date.now());
    if (!before) return { ...decision, current };
    guard(valid() && JSON.stringify(current) === JSON.stringify(before.current) &&
      decision.pairs.length && JSON.stringify(decision.pairs) === JSON.stringify(before.pairs), 'changed');
    const write = db.prepare("UPDATE watch_state SET match_key=? WHERE uuid=? AND persona=? AND item_key=? AND match_key IS NULL AND origin='import' AND sink_id=? AND played=1 AND position_ms=0 AND episode<>?");
    for (const [from, to] of decision.pairs) {
      guard(write.run(to, uuid, persona, from, rows.find(r => r.item_key === from).sink_id, job.episode).changes === 1, 'write_count');
      rows.find(r => r.item_key === from).match_key = to;
    }
    guard(db.prepare('SELECT total_changes() n').get().n === decision.pairs.length &&
      JSON.stringify(snapshot(db, job, keys, baseline)) === JSON.stringify(current), 'verification');
    const receipt = randomUUID();
    const fd = openSync(join(receiptDir, 'identity-' + receipt + '.json'), 'wx', 0o600);
    try {
      writeFileSync(fd, JSON.stringify({ baseline, preparedAt: Date.now(), changes: decision.pairs.map(([from,to]) =>
        ({ from, to, previous: null, expected: hash(JSON.stringify(rows.find(r => r.item_key === from))) })) }));
      fsyncSync(fd);
    } finally { closeSync(fd); }
    guard(valid(), 'expired');
    db.exec('COMMIT');
    return { ...decision, receipt };
  } finally { db.close(); }
}
