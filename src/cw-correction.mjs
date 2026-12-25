// A correction applies to a single episode in one scope. Titles, artwork,
// similar timestamps and adjacent seasons are never identity evidence.
export function verifiedSlot(keys,cards,scope) {
  const hits=cards.filter(c=>c.keys.some(k=>keys.includes(k)));
  if (hits.length<2 || hits.length>3 || new Set(hits.map(c=>c.series)).size!==hits.length) return;
  const {season,episode}=hits[0];
  if (!Number.isSafeInteger(season) || season<=0 || !Number.isSafeInteger(episode) || episode<=1 ||
      hits.some(c=>c.season!==season || c.episode!==episode || c.ticks!==0 || c.played!==false ||
        c.keys.some(k=>!keys.includes(k)))) return;
  const rows=scope.rows.filter(r=>r.season===season);
  if(rows.some(r=>r.position_ms!==0 || r.dropped || r.episode>=episode)) return;
  const anchors=rows.filter(r=>r.episode===episode-1);
  const sinks=[scope.id,...scope.peerSinks];
  if(anchors.length!==hits.length || anchors.some(r=>r.played!==1 ||
    r.kind!=='episode' || r.media_type!=='series' ||
    r.uuid!==scope.uuid || r.persona!==scope.persona ||
    !(r.origin==='local' || (r.origin==='import' && sinks.includes(r.sink_id)))))return;
  const pairs=[];
  for(const card of hits){
    const owners=anchors.filter(r=>card.keys.some(k=>r.item_key==='e|'+k+':'+season+':'+(episode-1)));
    if(owners.length!==1 || pairs.some(p=>p.row===owners[0]))return;
    pairs.push({card,row:owners[0]});
  }
  const locals=pairs.filter(p=>p.row.origin==='local');
  if(locals.length>1)return;
  const keep=locals[0] || pairs.find(p=>p.row.sink_id===scope.id);
  if(!keep)return;
  return {season,episode,keep,others:pairs.filter(p=>p!==keep)};
}

import {resolve,providers} from './identity-plan.mjs';
import {snapshot} from './identity-store.mjs';
import {DatabaseSync} from 'node:sqlite';

export function readAnchors(path,profile,keys,season,baseline){
  const db=new DatabaseSync(path,{readOnly:true,timeout:150});
  try{
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; BEGIN');
    return snapshot(db,{profile,season},keys,baseline);
  }finally{db.close();}
}

// A title may nominate a pair for verification. It never proves equivalence.
export async function findSlots(cards,graph,lookup,read){
  const results=[], visited=new Set();
  const owners=new Map(), conflicts=new Set();
  for(const [root,row] of Object.entries(graph.shows)){
    for(const id of [...providers({...row,imdb:row.canonicalImdb}),...row.aliases]){
      if(owners.has(id)&&owners.get(id)!==root) conflicts.add(id);
      owners.set(id,root);
    }
  }
  for(const a of cards){
    if(visited.has(a.series))continue;
    const group=cards.filter(b=>a.season===b.season && a.episode===b.episode &&
      ((a.title && a.title===b.title) || a.keys.some(k=>b.keys.some(v=>k===v ||
        (owners.has(k)&&owners.get(k)===owners.get(v))))));
    if(group.length<2 || group.length>3)continue;
    const peers=[...new Set(group.flatMap(c=>c.keys))].sort();
    if(peers.length<2 || peers.some(k=>conflicts.has(k)))continue;
    try{
      const ids=await lookup(peers[0]);
      const primary=providers(ids);
      if(primary.length<2)continue;
      for(const k of peers.slice(1)){
        const other=await lookup(k);
        if(String(other.trakt)!==String(ids.trakt)||providers(other).join()!==primary.join())throw Error('owner');
      }
      const keys=await resolve({ids,source:peers[0]},graph,peers,lookup);
      const scope=read(keys,a.season);
      const slot=verifiedSlot(keys,cards,scope);
      if(!slot || [slot.keep,...slot.others].some(p=>visited.has(p.card.series)))continue;
      for(const p of [slot.keep,...slot.others])visited.add(p.card.series);
      results.push({keys,scope,slot,ids});
    }catch(e){if(e.code || e.name==='AbortError')throw e;}
  }
  return results;
}

export async function observeShelf(api){
  const items=await api('Shows/NextUp',{EnableResumable:'false'});
  if(!Array.isArray(items)||items.length>50)throw Error('cw_shape');
  const usable=items.filter(x=>x.Type==='Episode'&&/^[a-f0-9-]{32,36}$/i.test(x.SeriesId));
  if(!usable.length)return [];
  const ids=[...new Set(usable.map(x=>x.SeriesId))];
  const series=await api('Items',{Ids:ids.join(',')});
  const cards=[];
  for(const x of usable){
    const rows=series.filter(s=>s.Id===x.SeriesId && s.Type==='Series');
    if(rows.length!==1||!rows[0].ProviderIds)continue;
    const obj=Object.fromEntries(Object.entries(rows[0].ProviderIds).map(([k,v])=>[k.toLowerCase(),v]));
    if(!obj.imdb&&!obj.tvdb&&!obj.tmdb)continue;
    let keys;
    try {keys=providers(obj);}catch{continue;}
    cards.push({series:x.SeriesId,item:x.Id,season:x.ParentIndexNumber,episode:x.IndexNumber,
      title:String(x.SeriesName||'').normalize('NFKC').toLowerCase().trim(),
      ticks:x.UserData?.PlaybackPositionTicks,played:x.UserData?.Played,keys});
  }
  return cards.sort((a,b)=>a.series.localeCompare(b.series));
}

export async function confirmShelf(api,lookup,read,graph,valid,event){
  const first=await observeShelf(api);
  if(!valid())throw Error('expired');
  const cache=new Map();
  const memo=k=>{
    if(!cache.has(k)){
      if(cache.size>=12 || !valid())throw Error('budget');
      cache.set(k,lookup(k));
    }
    return cache.get(k);
  };
  const result=await findSlots(first,graph,memo,read);
  if(event && !result.some(r=>String(r.ids.trakt)===String(event.ids.trakt))){
    const related=first.filter(c=>c.keys.includes(event.source));
    if(related.length===1){
      const card=related[0];
      if(card.season===event.season && card.episode===event.episode+1 && card.ticks===0 && card.played===false){
        const keys=await resolve(event,graph,card.keys,memo);
        if(first.filter(c=>c.keys.some(k=>keys.includes(k))).length===1){
          const scope=read(keys,event.season);
          if(freshLocal(scope,event))result.push({keys,scope,ids:event.ids,slot:{season:card.season,episode:card.episode,
            keep:{row:scope.rows.find(r=>r.episode===event.episode),card},others:[]},event});
        }
      }
    }
  }
  if(!result.length)return [];
  const again=await observeShelf(api);
  if(!valid() || JSON.stringify(first)!==JSON.stringify(again))throw Error('changed_cw');
  for(const {keys,scope,slot} of result){
    if(JSON.stringify(scope)!==JSON.stringify(read(keys,slot.season)) || !valid())throw Error('changed_state');
  }
  return result;
}

import {graphStamp} from './import-identity.mjs';
export function slotProof({keys,slot,ids,event},job){
  const primary=providers(ids);
  const aliases=[...new Set([...slot.keep.card.keys,...slot.others.flatMap(p=>p.card.keys),primary[0]])].sort();
  const preferred=keys.find(k=>slot.keep.row.item_key==='e|'+k+':'+slot.season+':'+(slot.episode-1));
  return {root:String(ids.trakt),primary,preferred,aliases,season:slot.season,episode:slot.episode,
    graph:graphStamp(job.graph),at:job.at,...(event?{event,keys}:{})};
}
export function freshLocal(scope,event){
  if(!Number.isSafeInteger(event.season)||event.season<1||!Number.isSafeInteger(event.episode)||event.episode<1)return false;
  const rows=scope.rows;
  if(rows.some(r=>r.position_ms!==0||r.dropped||r.episode>event.episode||r.match_key!=null))return false;
  const current=rows.filter(r=>r.episode===event.episode);
  if(current.length!==1)return false;
  const r=current[0];
  return r.origin==='local' && r.played===1 && r.item_key==='e|'+event.source+':'+event.season+':'+event.episode &&
    r.kind==='episode' && r.media_type==='series' && r.season===event.season &&
    Number.isSafeInteger(r.updated_at) && Math.abs(r.updated_at-event.at)<=90000;
}

// Suppress only a first-play echo that has no physical row at the
// destination. AIO treats an omitted existing import as a deletion.
export function avoidNewEcho(watched,shows,playback,proofs,read){
  const omit=new Set();
  for(const p of proofs){
    const e=p.event;
    if(!e || !Number.isSafeInteger(e.at) || !p.keys.includes(p.primary[0]) ||
        !p.keys.includes(e.source) || p.primary.length<2 ||
        providers(e.ids).join()!==p.primary.join() || e.source===p.primary[0] || e.source!==p.preferred ||
        String(e.ids.trakt)!==p.root || e.season!==p.season || e.episode+1!==p.episode)continue;
    const related=r=>String(r?.show?.ids?.trakt)===p.root ||
      providers(r.show.ids).some(k=>p.keys.includes(k));
    if(playback.some(related))continue;
    const matches=shows.filter(related);
    if(matches.length!==1)continue;
    const show=matches[0];
    if(String(show.show.ids.trakt)!==p.root || providers(show.show.ids).join()!==p.primary.join())continue;
    if(show.next_episode && (show.next_episode.season!==p.season || show.next_episode.number!==p.episode))continue;
    const eps=show.seasons.filter(s=>s.number===e.season).flatMap(s=>s.episodes);
    const played=eps.filter(r=>r.number===e.episode);
    if(played.length!==1 || played[0].plays!==1 || eps.some(r=>r.number>e.episode && r.plays>0))continue;
    const when=Date.parse(played[0].last_watched_at);
    if(!Number.isFinite(when)|| Math.abs(when-e.at)>60000)continue;
    const suffix=':'+e.season+':'+e.episode;
    const incoming=p.primary[0]+suffix;
    if(!watched.episodes.includes(incoming) || watched.episodes.some(k=>k!==incoming &&
       p.keys.some(id=>k===id+suffix)))continue;
    const scope=read(p.keys,e.season);
    if(!freshLocal(scope,e))continue;
    omit.add(incoming);
  }
  return omit.size?{...watched,episodes:watched.episodes.filter(k=>!omit.has(k))}:watched;
}
