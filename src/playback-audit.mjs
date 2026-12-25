import { forgetSlot, saveProof } from './import-identity.mjs';
import { Worker } from 'node:worker_threads';
import { createHmac } from 'node:crypto';
import { representableMetaIds } from './media-ids.mjs';
import { unixSeconds } from './pull-state.mjs';

// Never infer an upstream writer from paused_at, watched flags or duration.
export function playbackMonitor(config, db, emit = row => console.log(JSON.stringify(row))) {
  const seen = new Map();
  const generation = new Int32Array(new SharedArrayBuffer(4));
  const mode = config.identityMode;
  const signature = (...parts) => createHmac('sha256',config.bridgeSecret).update(JSON.stringify(parts)).digest('hex').slice(0,24);
  const log = row => emit({ component:'resume-audit', ...row });
  let worker, pending;
  if (['shadow','apply','project','detect'].includes(mode)) {
    worker = new Worker(new URL('./identity-worker.mjs',import.meta.url), { workerData:{
      identity:true, mode, generation, client:config.traktClientId, path:config.aioDbPath, dataDir:config.dataDir,
    }});
    worker.on('message', ({proof,...row}) => {
      if (proof && mode==='project' && pending?.serial===row.serial &&
          Atomics.load(generation,0)===row.serial && Date.now()-proof.at<110000) {
        try { saveProof(db,pending.profile,proof); row.projection='verified'; }
        catch { row.hold='projection_cache'; }
      }
      if (mode==='detect' && row.serial===pending?.serial) row.ref=pending.ref;
      emit({component:'identity',policy:mode,...row});
    });
    worker.on('error', () => emit({component:'identity',hold:'worker_error'}));
    worker.on('exit', () => { worker = null; });
    worker.unref();
  }
  const key = (profile, kind, id) => id ? signature(profile,kind,id) : null;
  return {
    stop() { Atomics.add(generation,0,1); worker?.terminate(); },
    pull(profile, movies, episodes) {
      if (!config.resumeAudit) return;
      for (const [kind,rows] of [['movie',movies],['episode',episodes]]) for (const row of rows) {
        const media = row?.[kind];
        const ref = key(profile,kind,media?.ids?.trakt);
        const pct = Number(row?.progress);
        if (!ref || !(pct > 0 && pct < 100)) continue;
        const at = unixSeconds(row.paused_at);
        const fingerprint = signature(at,pct,row.id);
        if (seen.get(ref) === fingerprint) continue;
        seen.set(ref,fingerprint);
        if (seen.size > 4096) seen.delete(seen.keys().next().value);
        log({source:'trakt_playback',writer:'unknown',ref,kind,at,pct,
          season:media.season,episode:media.number,observation:fingerprint});
      }
    },
    sent(profile,event,media,response,progress,action) {
      const kind = media?.kind;
      const entity = media?.[kind];
      const season = entity?.season, episode = entity?.number;
      const ref = key(profile,kind,entity?.ids?.trakt);
      const success = response.status >= 200 && response.status < 300;
      if (config.resumeAudit) log({ source:'bridge_scrobble',ref,kind,season,episode,
        at:unixSeconds(event.at),request:action,upstream:['start','pause','stop','scrobble'].includes(response.data?.action) ? response.data.action : 'unknown',status:response.status,
        eventRef:signature(profile,event.id),pct:progress,positionMs:Number(event.positionMs) });
      if (mode==='project' && success && kind==='episode' && media.show?.ids?.trakt) {
        forgetSlot(db,profile,media.show.ids.trakt);
      }
      if (worker && success) Atomics.add(generation,0,1);
      if (!worker || !success || !ref || kind !== 'episode' || !media.show?.ids?.trakt ||
          season !== Number(event.season) || episode !== Number(event.episode) ||
          !Number.isSafeInteger(season) || !Number.isSafeInteger(episode) || season <= 0 || episode <= 0) return;
      if (['project','detect'].includes(mode) && (response.data?.action!=='scrobble' || event.played!==true)) return;
      const at = unixSeconds(event.at)*1000;
      if (!Number.isFinite(at) || Date.now()-at > 90000 || at > Date.now()+2000) return;
      const ms = response.data?.action === 'scrobble' && event.played === true ? 0 : Number(event.positionMs);
      if (!Number.isSafeInteger(ms) || ms < 0 || (!ms && response.data?.action !== 'scrobble')) return;
      const profiles = db.db.prepare('SELECT id FROM profiles WHERE access_token_enc IS NOT NULL LIMIT 2').all();
      if (profiles.length !== 1 || profiles[0].id !== profile) return;
      const graph = db.cachePeek('identity-graph:v1:'+profile);
      if (!graph?.shows || !Array.isArray(graph.conflicts)) {
        emit({component:'identity',hold:'missing_graph'}); return;
      }
      const source = String(event.metaId || representableMetaIds(event.ids)[0] || '').replace(/^tch:series:/,'tmdb:');
      const serial = Atomics.load(generation,0);
      pending={serial,profile,ref};
      worker.postMessage({ serial, profile, at, ms, season, episode, source, ids:media.show.ids, graph });
      emit({component:'identity',policy:mode,serial,ref,season,episode,phase:'queued'});
    }
  };
}
