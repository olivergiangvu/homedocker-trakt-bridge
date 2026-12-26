import { createHash } from 'node:crypto';
import { providers } from './identity-plan.mjs';
import { representableMetaIds } from './media-ids.mjs';

const prefix = 'cw-projection:v1:';
const ttl = 86400;
const digest = obj => createHash('sha256').update(JSON.stringify(obj)).digest('hex');
export const graphStamp = graph => digest(graph);

// A proof names one real NextUp slot, never a series-wide alias.
export function proofFor(job, keys, evidence, first) {
  if (job.ms !== 0 || first.mode !== 'completion') return;
  const active = first.current.rows.filter(r => r.episode === job.episode && r.origin === 'local');
  if (active.length !== 1 || active[0].item_key !== 'e|'+job.source+':'+job.season+':'+job.episode ||
      active[0].played !== 1 || active[0].position_ms !== 0) return;
  if (evidence.some(r => r.keys.some(k=>keys.includes(k)) &&
    (r.season!==job.season || r.episode!==job.episode+1 || !r.keys.every(k=>keys.includes(k))))) return;
  const rows = evidence.filter(r => r.season === job.season && r.episode === job.episode+1 &&
    r.keys.some(k => keys.includes(k)) && r.keys.every(k => keys.includes(k)));
  if (!rows.some(r => r.keys.includes(job.source))) return;
  const aliases = [...new Set(rows.flatMap(r => r.keys))].sort();
  const primary = providers(job.ids);
  if (aliases.length < 2 || !aliases.includes(primary[0])) return;
  // Either distinct live cards or two independently corroborated completed pairs.
  const both = new Set(rows.map(r => r.series)).size >= 2;
  const anchors = first.pairs.filter(pair => pair.every(key =>
    [job.source,primary[0]].some(id => key.startsWith('e|'+id+':'+job.season+':'))));
  if (!both && (job.source === primary[0] || anchors.length < 2)) return;
  if (first.current.rows.some(r => r.episode === job.episode+1 && (r.position_ms > 0 || r.played === 1))) return;
  return { root:String(job.ids.trakt), primary, aliases, preferred:job.source,
    season:job.season, episode:job.episode+1, graph:graphStamp(job.graph), at:job.at };
}

export function forgetSlot(db, profile, root) {
  const key = prefix+profile;
  const old = db.cachePeek(key);
  if (Array.isArray(old) && old.some(p=>p.root===String(root))) {
    db.cacheSet(key,old.filter(p=>p.root!==String(root)),ttl);
  }
}

export function saveProof(db, profile, proof) {
  const key = prefix+profile;
  const old = db.cachePeek(key) || [];
  if (old.some(p => p.root === proof.root && p.at >= proof.at)) return;
  db.cacheSet(key,[proof,...old.filter(p => p.root !== proof.root)].slice(0,48),ttl);
}

export function loadProofs(db, profile, enabled, now=Date.now()) {
  if (!enabled) return [];
  try {
    const list = db.cachePeek(prefix+profile);
    if (!Array.isArray(list) || !list.length) return [];
    const graph = db.cachePeek('identity-graph:v1:'+profile);
    if (!graph?.shows || !Array.isArray(graph.conflicts)) return [];
    const stamp = graphStamp(graph);
    const valid = list.filter(p => p.graph === stamp && p.at <= now && now-p.at < ttl*1000 &&
      p.aliases.includes(p.preferred) && p.primary.length >= 2 && p.aliases.includes(p.primary[0]));
    return valid.filter(p => !valid.some(q => q!==p && (q.root===p.root || q.aliases.some(k=>p.aliases.includes(k)))));
  } catch { return []; }
}
export const proofVersion = list => list.length ? ':cw:'+digest(list) : '';

// Projection on the wire only. Do not mutate canonical watched episodes, counts,
// next-up data held by callers, the playback list, or watchlist identifiers.
export function projectNextUp(watched, showRows, items, proofs, playback=[]) {
  if (!proofs.length || !watched.nextUp?.length) return watched;
  let next = watched.nextUp;
  for (const p of proofs) {
    const owns = id => p.aliases.includes(id);
    const overlaps = id => owns(id) || p.primary.includes(id);
    if (items.some(i => i.type==='series' && overlaps(i.metaId)) ||
        playback.some(r => String(r?.show?.ids?.trakt)===p.root ||
          representableMetaIds(r?.show?.ids || {}).some(overlaps))) continue;
    const related = showRows.filter(r => String(r.show?.ids?.trakt)===p.root ||
      representableMetaIds(r.show?.ids || {}).some(overlaps));
    if (!related.length || related.some(r => {
      const ids=r.show.ids;
      const keys=representableMetaIds(ids);
      return String(ids.trakt)!==p.root || !owns(keys[0]) ||
        !keys.every(k=>p.primary.includes(k)||owns(k)) ||
        !keys.some(k=>p.primary.includes(k) && k!==p.primary[0]);
    })) continue;
    const group=next.filter(r=>owns(r.metaId));
    if (!group.length || group.some(r=>r.season!==p.season || r.episode!==p.episode ||
      r.videoId!==r.metaId+':'+p.season+':'+p.episode)) continue;
    const target=p.preferred+':'+p.season+':'+p.episode;
    if ([...p.aliases,...p.primary].some(k=>watched.episodes.includes(k+':'+p.season+':'+p.episode))) continue;
    if (group.length===1 && group[0].metaId===p.preferred) continue;
    next=next.flatMap(r=>!owns(r.metaId)?[r]:r===group[0]?[{...r,metaId:p.preferred,videoId:target}]:[]);
  }
  return next===watched.nextUp ? watched : {...watched,nextUp:next};
}
