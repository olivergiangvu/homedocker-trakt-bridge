import {confirmShelf,readAnchors} from './cw-correction.mjs';
import {slotProof} from './cw-correction.mjs';
import { historyDetection } from './history-detection.mjs';
import { proofFor } from './import-identity.mjs';
import { parentPort, workerData } from 'node:worker_threads';
import { readFileSync } from 'node:fs';
import { guard, providers, resolve } from './identity-plan.mjs';
import { inspect } from './identity-store.mjs';
import { setTimeout as delay } from 'node:timers/promises';

async function get(url, headers, signal) {
  const res = await fetch(url, { headers, signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]), redirect: 'error' });
  guard(res.ok, 'http_' + res.status);
  const chunks = [];
  let size = 0;
  for await (const chunk of res.body) {
    guard((size += chunk.length) <= 8388608, 'payload');
    chunks.push(chunk);
  }
  const data = JSON.parse(Buffer.concat(chunks));
  const count = res.headers.get('X-Pagination-Item-Count');
  if (count !== null && Array.isArray(data)) guard(Number(count) === data.length, 'incomplete');
  return data;
}

export async function visible(job, api, evidence = []) {
  const lane = job.ms ? 'UserItems/Resume' : 'Shows/NextUp';
  const items = await api(lane, job.ms ? {MediaTypes:'Video'} : {EnableResumable:'false'});
  const matches = items.filter(r => r.Type === 'Episode' && /^[a-f0-9-]{32,36}$/i.test(r.SeriesId) &&
    (!job.ms || (r.ParentIndexNumber === job.season && r.IndexNumber === job.episode &&
      Number.isSafeInteger(r.UserData?.PlaybackPositionTicks) && Math.floor(r.UserData.PlaybackPositionTicks / 10000) === job.ms)));
  guard(matches.length > 0 && matches.length <= 48, 'outside_cw');
  const names = new Set(matches.map(r => r.SeriesName).filter(Boolean));
  const related = items.filter(r => matches.includes(r) || (r.Type === 'Episode' && names.has(r.SeriesName) && /^[a-f0-9-]{32,36}$/i.test(r.SeriesId)));
  const ids = [...new Set(related.map(r => r.SeriesId))];
  const shows = await api('Items', { Ids: ids.join(',') });
  const candidates = [];
  for (const r of shows) {
    if (r.Type !== 'Series' || !ids.includes(r.Id) || !r.ProviderIds) continue;
    const fields = Object.fromEntries(Object.entries(r.ProviderIds).map(([k,v]) => [k.toLowerCase(), v]));
    if (!fields.imdb && !fields.tmdb && !fields.tvdb) continue;
    const keys = providers(fields);
    for (const m of matches.filter(m=>m.SeriesId===r.Id)) {
      evidence.push({series:r.Id,season:m.ParentIndexNumber,episode:m.IndexNumber,keys,played:m.UserData?.Played,ticks:m.UserData?.PlaybackPositionTicks});
    }
    candidates.push({ keys, active: matches.some(m => m.SeriesId === r.Id), name: related.find(m => m.SeriesId === r.Id)?.SeriesName });
  }
  const seeds = new Set([job.source, ...providers(job.ids)]);
  const hits = candidates.filter(c => c.keys.some(k => seeds.has(k)));
  guard(hits.some(c => c.active) && hits.length <= 3, 'outside_cw');
  const peers = candidates.filter(c => hits.includes(c) || (c.name && hits.some(h => h.name === c.name)));
  guard(peers.length <= 3, 'ambiguous');
  return [...new Set(peers.flatMap(c => c.keys))].sort();
}

export async function run(job, config, valid, signal, directory = '/run/identity') {
  const session = JSON.parse(readFileSync(directory + '/session','utf8'));
  const baseline = JSON.parse(readFileSync(directory + '/baseline.json','utf8'));
  const base = new URL(session.base);
  guard(base.protocol === 'https:' && !base.username && !base.password && !base.search && !base.hash &&
    session.token && session.user && /^[a-f0-9]{32}$/.test(session.device), 'session');
  const api = async (path, args) => {
    const url = new URL(session.base + '/' + path);
    url.search = new URLSearchParams({ ...args, Limit:config.mode==='correct'?50:48, UserId:session.user, EnableUserData:true, Fields:'ProviderIds' });
    const data = await get(url, {'X-Emby-Token':session.token, Authorization:'MediaBrowser Client="HD Identity", Device="HomeDocker", DeviceId="'+session.device+'", Version="1.6"'},signal);
    return data.Items;
  };
  const lookup = async k => {
    const [p,v] = k.startsWith('tt') ? ['imdb',k] : k.split(':');
    const found = await get('https://api.trakt.tv/search/'+p+'/'+v+'?type=show',
      {'trakt-api-key':config.client,'trakt-api-version':'2'},signal);
    guard(found.length === 1 && found[0].type === 'show', 'ambiguous_lookup');
    return found[0].show.ids;
  };
  if(config.mode==='correct'){
    const slots=await confirmShelf(api,lookup,(keys,season)=>
      readAnchors(config.path,job.profile,keys,season,baseline),job.graph,valid,job.event);
    guard(valid(),'expired');
    return {phase:'import_evidence',trigger:job.reason,written:0,rules:slots.map(s=>slotProof(s,job))};
  }
  const evidence = [];
  const peers = await visible(job,api,evidence);
  const keys = await resolve(job,job.graph,peers,lookup);
  const first = inspect(config.path,job,keys,baseline);
  guard(valid(),'expired');
  const result = { mode:first.mode, candidates:first.pairs.length, written:0 };
  if (config.mode === 'detect') {
    const firstResult=historyDetection(job,keys,evidence,first);
    if (firstResult.status!=='duplicate_detected') return firstResult;
    const second=[];
    const checked=await visible(job,api,second);
    guard(valid() && JSON.stringify(checked)===JSON.stringify(peers) &&
      JSON.stringify(second)===JSON.stringify(evidence),'changed_cw');
    const last=inspect(config.path,job,keys,baseline);
    guard(valid() && JSON.stringify(last.current)===JSON.stringify(first.current),'changed');
    return historyDetection(job,keys,second,last);
  }
  if (config.mode === 'project' && !job.ms) {
    const proof=proofFor(job,keys,evidence,first);
    if (proof) {
      const again=[];
      await visible(job,api,again);
      guard(valid() && JSON.stringify(again)===JSON.stringify(evidence),'changed_cw');
      const last=inspect(config.path,job,keys,baseline);
      guard(valid() && JSON.stringify(first.current)===JSON.stringify(last.current),'changed');
      result.proof=proof;
    }
  }
  if (first.pairs.length && config.mode === 'apply') {
    guard(JSON.stringify(await visible(job,api)) === JSON.stringify(peers),'changed_cw');
    const committed = inspect(config.path,job,keys,baseline,first,config.dataDir,valid);
    result.receipt = committed.receipt;
    result.written = committed.pairs.length;
  }
  return result;
}

if (parentPort && workerData?.identity) {
  // The running worker can only inspect candidates. Treat storage faults as
  // a local circuit breaker. Normal sync and resume audit stay online.
  const runtime = { ...workerData, mode:['project','detect','correct'].includes(workerData.mode)?workerData.mode:'shadow' };
  let previous;
  let storageFault = false;
  parentPort.on('message', async job => {
    if (storageFault) return;
    previous?.abort();
    previous = new AbortController();
    const signal = AbortSignal.any([previous.signal, AbortSignal.timeout(90000)]);
    const valid = () => !signal.aborted && Date.now() - job.at < 110000 &&
      Atomics.load(workerData.generation,0) === job.serial;
    for (const wait of (runtime.mode==='correct'?[150,2000,8000]:[1200,4000,12000,35000])) {
      try {
        await delay(wait,undefined,{signal});
        if (!valid()) return;
        const result = await run(job,runtime,valid,signal);
        if(runtime.mode==='correct' && job.reason!=='existing' && !result.rules.length && wait!==8000) {
          // Allow a late sink import to settle without a polling timer.
          continue;
        }
        // Two bounded retries for delayed imports on this event only.
        if (runtime.mode==='detect' && [1200,4000].includes(wait) &&
            (result.status==='single' || result.reason==='ambiguous_anchors')) continue;
        parentPort.postMessage({serial:job.serial,...result});
        return;
      } catch (err) {
        if (!valid()) return;
        if (['ERR_SQLITE_ERROR','EACCES','EPERM','EROFS'].includes(err.code) || err.hold === 'database') {
          storageFault = true;
          parentPort.postMessage({serial:job.serial,hold:'storage_fault',written:0});
          parentPort.close();
          return;
        }
        const reason = err.hold || 'unavailable';
        if (wait === 35000 || wait===8000 || !['outside_cw','local_confirmation','unavailable'].includes(reason)) {
          parentPort.postMessage({serial:job.serial,hold:reason});
          return;
        }
      }
    }
  });
}
