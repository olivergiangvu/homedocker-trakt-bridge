import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { mkdtempSync, writeFileSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { plan, resolve } from '../src/identity-plan.mjs';
import { inspect } from '../src/identity-store.mjs';
import { run, visible } from '../src/identity-worker.mjs';
import { playbackMonitor } from '../src/playback-audit.mjs';
import { TraktClient } from '../src/trakt.mjs';
import { buildPlaybackItems } from '../src/pull-state.mjs';

const now = Date.now();
const ids = { trakt:123, imdb:'tt1234567', tmdb:101, tvdb:102 };
const keys = [ids.imdb,'tmdb:101','tvdb:102'];
const graph = { shows:{}, conflicts:[] };
const job = { at:now, profile:'p', ids, source:keys[1], graph, season:2, episode:9, ms:500, sink:1 };
function row(e,k,origin='import',pos=0) {
  const stamp = e === 9 ? now : now - 4000000 + e*400000;
  return { uuid:'u',persona:'',kind:'episode',media_type:'series',item_key:'e|'+k+':2:'+e,
    series_key:'s|'+k,base_id:k,episode:e,season:2,sort_at:stamp,updated_at:stamp,
    played:1,position_ms:pos,origin,sink_id:origin === 'import'?1:null,match_key:null };
}
function rows() {
  return [row(9,keys[1],'local',500),row(9,keys[0]), ...[1,2].flatMap(e => [row(e,keys[0]),row(e,keys[1])])];
}
test('short real rewatch, protected entire episode',()=>{
  const result=plan(job,keys,rows(),now);
  assert.equal(result.mode,'rewatch');
  assert.equal(result.pairs.length,2);
  assert.ok(result.pairs.every(pair=>pair.every(x=>!x.endsWith(':9'))));
});
for (const [name,change] of Object.entries({
  progress:r=>r[3].position_ms=1, unfinished:r=>r[2].played=0, otherSink:r=>r[3].sink_id=3,
  batch:r=>r[3].sort_at=r[4].sort_at, gap:r=>r[2].sort_at++,
  missing:r=>r.pop()
})) test(name+' cannot support a merge',()=>{
  const r=rows();change(r);assert.deepEqual(plan(job,keys,r,now).pairs,[]);
});
test('verified mixed local base and independent timed evidence',()=>{
  const r=rows();
  for(const i of [0,3,5]) Object.assign(r[i],{origin:'local',base_id:'tch:series:101',series_key:'s|tch:series:101'});
  assert.equal(plan(job,keys,r,now).pairs.length,2);
  r[0].base_id='tch:series:666';
  assert.throws(()=>plan(job,keys,r,now),/unverified/);
});
test('completion and resume exclude active episode',()=>{
  const r=rows();r[0].position_ms=0;
  assert.equal(plan({...job,ms:0},keys,r,now).mode,'completion');
  r[0].played=0;r[0].position_ms=500;
  assert.equal(plan(job,keys,r,now).mode,'resume');
  assert.throws(()=>plan(job,keys,r.slice(1),now),/local_confirmation/);
  r[0].updated_at-=95000;
  assert.throws(()=>plan(job,keys,r,now),/local_confirmation/);
});
test('IMDb reverse verification, ambiguous and conflicting providers',async()=>{
  const alias='tt7654321';
  assert.ok((await resolve(job,graph,[alias],async()=>ids)).includes(alias));
  await assert.rejects(resolve(job,graph,[alias],async()=>({...ids,trakt:44})),/reverse/);
  await assert.rejects(resolve(job,{...graph,conflicts:[{id:ids.imdb}]},[]),/quarantine/);
  await assert.rejects(resolve(job,graph,['tvdb:999']),/unknown_owner/);
});
test('CW membership required before opening data',async()=>{
  await assert.rejects(visible(job,async()=>[]),/outside_cw/);
});
function fixture(t) {
  const dir=mkdtempSync(join(tmpdir(),'native-'));
  const path=join(dir,'db.sqlite');
  const db=new DatabaseSync(path);
  t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true});});
  const schema='CREATE TABLE watch_state('+Object.keys(rows()[0]).join(',')+',primary key(uuid,persona,item_key))';
  db.exec(schema+";CREATE TABLE watch_sinks(uuid,persona,id,addon_name,retired_at);INSERT INTO watch_sinks VALUES('u','',1,'homedocker-trakt-bridge',null)");
  for(const r of rows())db.prepare('INSERT INTO watch_state VALUES('+Object.keys(r).map(()=>'?').join(',')+')').run(...Object.values(r));
  const baseline=[JSON.stringify([schema]),'["u", ""]','"p"'].map(x=>createHash('sha256').update(x).digest('hex'));
  writeFileSync(join(dir,'baseline.json'),JSON.stringify(baseline));
  writeFileSync(join(dir,'session'),JSON.stringify({base:'https://example.invalid',token:'fake',user:'u',device:'a'.repeat(32)}));
  return {dir,path,db,baseline};
}
test('atomic write, CW recheck, idempotence, no progress mutation',async t=>{
  const {dir,path,db}=fixture(t);
  const sid='1'.repeat(32);
  const calls=[];
  t.mock.method(globalThis,'fetch',async url=>{
    calls.push(url.pathname);
    const items=url.pathname==='/Items'?[{Type:'Series',Id:sid,ProviderIds:{Tmdb:101}}]:
      [{Type:'Episode',SeriesId:sid,ParentIndexNumber:2,IndexNumber:9,UserData:{PlaybackPositionTicks:5000000}}];
    return Response.json({Items:items});
  });
  const execute=mode=>run(job,{path,dataDir:dir,mode},()=>true,new AbortController().signal,dir);
  assert.equal((await execute('shadow')).written,0);
  assert.equal((await execute('apply')).written,2);
  assert.equal(calls.filter(x=>x==='/UserItems/Resume').length,3);
  assert.equal((await execute('apply')).written,0);
  assert.equal(readdirSync(dir).filter(x=>x.startsWith('identity-')).length,1);
  assert.deepEqual(db.prepare('SELECT * FROM watch_state ORDER BY rowid').all().map(r=>({...r,match_key:null})),rows());
});
test('changed playback and disarm roll back all links',t=>{
  const {path,dir,db,baseline}=fixture(t);
  const before=inspect(path,job,keys,baseline);
  let n=0;
  assert.throws(()=>inspect(path,job,keys,baseline,before,dir,()=>++n<2),/expired/);
  db.exec('UPDATE watch_state SET position_ms=5 WHERE episode=1');
  assert.throws(()=>inspect(path,job,keys,baseline,before,dir,()=>true),/changed/);
  assert.equal(db.prepare('SELECT count(*) n FROM watch_state WHERE match_key IS NOT NULL').get().n,0);
  assert.throws(()=>inspect(path,job,keys,[]),/baseline/);
});
test('real client scrobble and subsequent pull have same anonymous ref, no attribution by inference',async()=>{
  const logs=[];
  const db={cacheGet:()=>null,cacheSet:()=>{}};
  const client=new TraktClient({},db);
  client.monitor=playbackMonitor({bridgeSecret:'secret',resumeAudit:true},db,r=>logs.push(r));
  const media={episode:{ids:{trakt:882},season:2,number:3,runtime:39},show:{ids},action:'pause'};
  client.requestDetailed=async()=>({status:201,data:media});
  const event={id:'private-id',scope:'episode',event:'pause',at:now,metaId:ids.imdb,season:2,episode:3,positionMs:37744};
  await client.applyEvent('p',event,{kind:'scrobble',progress:1.613,action:'pause'});
  const playback=[{...media,progress:1.613,paused_at:new Date(now).toISOString()}];
  const previous=structuredClone(playback);
  for(let i=0;i<2;i++)client.monitor.pull('p',[],playback);
  assert.equal(logs.length,2);
  assert.equal(logs[0].ref,logs[1].ref);
  assert.equal(logs[1].writer,'unknown');
  assert.ok(!JSON.stringify(logs).includes('private-id'));
  assert.deepEqual(playback,previous);
  assert.equal(buildPlaybackItems([],playback)[0].positionMs,37744);
});
test('cross episode inbound link quarantines the group',()=>{
  const r=rows();
  r[0].match_key=r[3].item_key;
  assert.throws(()=>plan(job,keys,r,now),/mixed_targets/);
});
test('batch continuation needs two completed anchors and the same verified secondary sink',()=>{
  const r=[row(9,keys[1],'local',500)];
  for(const e of [1,2,3]){
    const root=row(e,keys[1]);
    root.sort_at=now-3000000;
    const peer=row(e,keys[2]);
    peer.sink_id=42;
    if(e<3)peer.match_key=root.item_key;
    r.push(root,peer);
  }
  const scoped={...job,peerSinks:[42]};
  assert.deepEqual(plan(scoped,keys,r,now).pairs,[[r[6].item_key,r[5].item_key]]);
  assert.equal(plan(job,keys,r,now).pairs.length,0);
  r[2].position_ms=10;
  assert.equal(plan(scoped,keys,r,now).pairs.length,0);
});
test('project verifies duplicate CW twice without touching SQLite',async t=>{
  const {dir,path,db}=fixture(t);
  db.exec('UPDATE watch_state SET position_ms=0 WHERE episode=9');
  const read=()=>db.prepare('SELECT * FROM watch_state ORDER BY rowid').all();
  const before=read();
  const series=['a'.repeat(32),'b'.repeat(32)];
  let queries=0;
  t.mock.method(globalThis,'fetch',async url=>{
    if(url.pathname==='/Items')return Response.json({Items:series.map((Id,i)=>({Type:'Series',Id,ProviderIds:i?{Tmdb:101}:{Imdb:ids.imdb}}))});
    assert.equal(url.pathname,'/Shows/NextUp');
    queries++;
    return Response.json({Items:series.map(SeriesId=>({SeriesId,Type:'Episode',ParentIndexNumber:2,IndexNumber:10}))});
  });
  const result=await run({...job,ms:0},{mode:'project',path,dataDir:dir},()=>true,new AbortController().signal,dir);
  assert.equal(result.written,0);
  assert.equal(result.proof.preferred,job.source);
  assert.equal(queries,2);
  assert.deepEqual(read(),before);
});

test('detect reads two history-driven Next Up cards without a Trakt progress hint',async t=>{
  const {dir,path,db}=fixture(t);
  db.exec('UPDATE watch_state SET position_ms=0 WHERE episode=9');
  const before=db.prepare('SELECT * FROM watch_state').all();
  const series=['a'.repeat(32),'b'.repeat(32)];
  let checks=0, change=false;
  t.mock.method(globalThis,'fetch',async url=>{
    if(url.pathname==='/Items')return Response.json({Items:series.map((Id,i)=>({Type:'Series',Id,ProviderIds:i?{Tmdb:101}:{Imdb:ids.imdb}}))});
    assert.equal(url.pathname,'/Shows/NextUp');
    checks++;
    return Response.json({Items:series.map(SeriesId=>({SeriesId,Type:'Episode',ParentIndexNumber:2,IndexNumber:10,
      UserData:{Played:false,PlaybackPositionTicks:change && checks===4?1:0}}))});
  });
  const execute=()=>run({...job,ms:0},{mode:'detect',path,dataDir:dir},()=>true,new AbortController().signal,dir);
  assert.deepEqual(await execute(),{phase:'history_cw',status:'duplicate_detected',cards:2,season:2,episode:10,written:0});
  change=true;
  await assert.rejects(execute(),/changed_cw/);
  assert.equal(checks,4);
  assert.deepEqual(db.prepare('SELECT * FROM watch_state').all(),before);
});

test('correct produces a private Bridge proof for existing history and new imports with no DB writes',async t=>{
  const {dir,path,db}=fixture(t);
  db.exec('UPDATE watch_state SET position_ms=0 WHERE episode=9');
  const before=db.prepare('SELECT * FROM watch_state').all();
  const series=['a'.repeat(32),'b'.repeat(32)];
  t.mock.method(globalThis,'fetch',async url=>{
    if(typeof url==='string')return Response.json([{type:'show',show:{ids}}]);
    if(url.pathname==='/Items')return Response.json({Items:series.map((Id,i)=>({Type:'Series',Id,ProviderIds:i?{Tmdb:101}:{Imdb:ids.imdb}}))});
    assert.equal(url.pathname,'/Shows/NextUp');
    return Response.json({Items:series.map((SeriesId,i)=>({SeriesId,Id:String(i).repeat(32),SeriesName:'Example',Type:'Episode',ParentIndexNumber:2,IndexNumber:10,
      UserData:{Played:false,PlaybackPositionTicks:0}}))});
  });
  for(const reason of ['existing','import','completion']){
    const result=await run({...job,reason},{mode:'correct',path,dataDir:dir},()=>true,new AbortController().signal,dir);
    assert.equal(result.rules.length,1);
    assert.equal(result.rules[0].aliases.length,2);
    assert.equal(result.rules[0].preferred,job.source);
    assert.equal(result.written,0);
  }
  assert.deepEqual(db.prepare('SELECT * FROM watch_state').all(),before);
});

test('correct verifies a single fresh card before first import, never erases an existing episode',async t=>{
 const {dir,path,db}=fixture(t);
 db.exec("UPDATE watch_state SET position_ms=0 WHERE episode=9; DELETE FROM watch_state WHERE episode=9 AND origin='import'");
 const series='a'.repeat(32);
 t.mock.method(globalThis,'fetch',async url=>Response.json({Items:url.pathname==='/Items'?
   [{Id:series,Type:'Series',ProviderIds:{Tmdb:101}}]:
   [{SeriesId:series,Type:'Episode',ParentIndexNumber:2,IndexNumber:10,UserData:{Played:false,PlaybackPositionTicks:0}}]}));
 const execute=()=>run({...job,reason:'completion',event:{source:job.source,ids,season:2,episode:9,at:job.at}},
   {mode:'correct',path,dataDir:dir},()=>true,new AbortController().signal,dir);
 const first=await execute();
 assert.equal(first.rules.length,1);
 assert.equal(first.rules[0].event.source,job.source);
 db.exec("UPDATE watch_state SET position_ms=1 WHERE episode=9");
 assert.deepEqual((await execute()).rules,[]);
});
