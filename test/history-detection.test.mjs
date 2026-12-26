import test from 'node:test';
import assert from 'node:assert/strict';
import {historyDetection} from '../src/history-detection.mjs';
import {TraktClient} from '../src/trakt.mjs';
const keys=['tt1234567','tt7654321'];
const job={source:keys[0],ms:0,season:1,episode:4};
const cards=keys.map(id=>({series:id,keys:[id],season:1,episode:5,played:false,ticks:0}));
const rows=keys.map((id,i)=>({item_key:'e|'+id+':1:4',origin:i?'import':'local',played:1,position_ms:0,episode:4,sink_id:i}));
const run=(e=cards,r=rows)=>historyDetection(job,keys,e,{mode:'completion',current:{id:1,peerSinks:[],rows:r}});
test('two verified IMDb spellings, one slot and two anchors',()=>{
  assert.equal(run().status,'duplicate_detected');
  assert.equal(run(cards.slice(0,1)).status,'single');
  assert.equal(run([],rows).status,'hold');
  assert.equal(run(cards,rows.slice(0,1)).status,'hold');
});
for(const [name,delta] of Object.entries({ticks:{ticks:1},unknown:{ticks:undefined},rewatch:{played:true},episode:{episode:6},season:{season:2},collision:{keys:[keys[0]]}})){
  test('protect '+name,()=>assert.equal(run([cards[0],{...cards[1],...delta}]).status,'hold'));
}
test('progress, wrong sink and unplayed anchor excluded',()=>{
  for(const delta of [{position_ms:1},{sink_id:3},{played:0}]){
    assert.equal(run(cards,[rows[0],{...rows[1],...delta}]).status,'hold');
  }
});
test('detect returns original Trakt pull with and without next_episode',async()=>{
  for(const hinted of [true,false]){
    const pull=async mode=>{
      const db={cacheGet:()=>null,cacheSet:()=>{},cachePeek:()=>{throw Error('no proof cache')}};
      const client=new TraktClient({identityMode:mode,pullIdentityMode:'trakt'},db);
      client.request=async()=>({});
      client.requestAllPages=async(_,path)=>path.startsWith('/sync/watched/shows')?
        keys.map(imdb=>({show:{ids:{imdb}},seasons:[{number:1,episodes:[{number:4,plays:2}]}],
          ...(hinted?{next_episode:{season:1,number:5}}:{})})):[];
      return client.pullState('p');
    };
    const result=await pull('detect');
    assert.deepEqual(result,await pull('off'));
    assert.equal(result.watched.episodes.length,2);
  }
});
