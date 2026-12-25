import test from 'node:test';
import assert from 'node:assert/strict';
import { forgetSlot, proofFor, saveProof, loadProofs, projectNextUp } from '../src/import-identity.mjs';
import { TraktClient } from '../src/trakt.mjs';
import { buildWatchedState } from '../src/pull-state.mjs';

const ids={imdb:'tt1234567',tmdb:11,trakt:99}, alt='tt7654321';
const graph={shows:{},conflicts:[]};
const keys=[ids.imdb,'tmdb:11',alt];
const job={ids,source:alt,season:1,episode:6,ms:0,graph,at:Date.now()};
const evidence=[ids.imdb,alt].map(series=>({series,season:1,episode:7,keys:[series]}));
const current={rows:[{item_key:'e|'+alt+':1:6',origin:'local',episode:6,played:1,position_ms:0}]};
const decision={mode:'completion',pairs:[],current};
const proof=proofFor(job,keys,evidence,decision);
const shows=[ids.imdb,alt].map(imdb=>({show:{ids:{...ids,imdb}},seasons:[{number:1,episodes:[{number:6,plays:2}]}],next_episode:{season:1,number:7}}));
const watched=buildWatchedState([],shows);
function cache(){
  const m=new Map([['identity-graph:v1:p',graph]]);
  return {cachePeek:k=>m.get(k),cacheGet:k=>m.get(k),cacheSet:(k,v)=>m.set(k,v)};
}
test('fresh verified slot, isolated by profile, time and graph',()=>{
  const db=cache();
  saveProof(db,'p',proof);
  assert.deepEqual(loadProofs(db,'p',true),[proof]);
  forgetSlot(db,'p',ids.trakt);
  assert.deepEqual(loadProofs(db,'p',true),[]);
  saveProof(db,'p',proof);
  assert.deepEqual(loadProofs(db,'other',true),[]);
  assert.deepEqual(loadProofs(db,'p',false),[]);
  assert.deepEqual(loadProofs(db,'p',true,job.at+86400000),[]);
  db.cacheSet('identity-graph:v1:p',{...graph,conflicts:[{id:alt}]});
  assert.deepEqual(loadProofs(db,'p',true),[]);
});
test('missing, incomplete or contradictory evidence stays inert',()=>{
  for(const rows of [[],evidence.slice(1),[...evidence,{...evidence[0],season:2}]]){
    assert.equal(proofFor(job,keys,rows,decision),undefined);
  }
  assert.equal(proofFor({...job,ms:1},keys,evidence,decision),undefined);
  assert.equal(proofFor(job,keys,evidence,{...decision,current:{rows:[]}}),undefined);
});
test('progress, real short rewatch, conflicting identities, completed slot and absent hints stay intact',()=>{
  const run=(w=watched,s=shows,i=[],p=[])=>projectNextUp(w,s,i,[proof],p);
  for(const ms of [1,37744,350917])assert.equal(run(watched,shows,[{metaId:alt,type:'series',positionMs:ms}]),watched);
  assert.equal(run(watched,shows,[],[{show:{ids:{trakt:99}}}]),watched);
  assert.equal(run(watched,[...shows,{show:{ids:{...ids,trakt:333}}}]),watched);
  for(const w of [{...watched,nextUp:undefined},{...watched,episodes:[ids.imdb+':1:7']},
    {...watched,nextUp:[{...watched.nextUp[0],episode:8}]}])assert.equal(run(w),w);
});
test('Bridge pull coalesces verified IMDb aliases while preserving both history keys, counts and playback',async()=>{
  const db=cache();
  saveProof(db,'p',proof);
  const client=new TraktClient({identityMode:'project',pullIdentityMode:'trakt'},db);
  client.request=async()=>({});
  client.requestAllPages=async(_,path)=>path.startsWith('/sync/watched/shows')?shows:[];
  const result=await client.pullState('p');
  assert.deepEqual(result.watched,{...watched,nextUp:[watched.nextUp.find(x=>x.metaId===alt)]});
  assert.deepEqual(result.items,[]);
  assert.deepEqual((await client.pullState('p')).watched,result.watched);
  client.config.identityMode='shadow';
  assert.deepEqual((await client.pullState('p')).watched,watched);
});
