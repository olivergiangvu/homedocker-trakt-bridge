import test from 'node:test';
import assert from 'node:assert/strict';
import {verifiedSlot} from '../src/cw-correction.mjs';
const ids=['tt1111111','tt2222222'];
const cards=ids.map((id,i)=>({series:String(i).repeat(32),season:1,episode:8,ticks:0,played:false,keys:[id]}));
const rows=ids.map((id,i)=>({uuid:'u',persona:'p',item_key:'e|'+id+':1:7',kind:'episode',media_type:'series',season:1,episode:7,position_ms:0,played:1,origin:i?'local':'import',sink_id:i?null:1}));
const check=(r=rows,c=cards)=>verifiedSlot(ids,c,{rows:r,uuid:'u',persona:'p',id:1,peerSinks:[2]});
test('one local and one verified import prefer local regardless of ordering',()=>{
  assert.equal(check().keep.row,rows[1]);
  assert.equal(check([...rows].reverse(),[...cards].reverse()).keep.row,rows[1]);
  assert.equal(check([rows[0],{...rows[1],origin:'import',sink_id:2}]).keep.row,rows[0]);
});
for(const delta of [{persona:'q'},{position_ms:1},{position_ms:37744},{played:0},{episode:6},{sink_id:3},{origin:'local'},{dropped:1}]){
  test('preserve anchor '+JSON.stringify(delta),()=>assert.equal(check([{...rows[0],...delta},rows[1]]),undefined));
}
for(const delta of [{season:2},{episode:9},{ticks:1},{ticks:null},{played:true},{keys:ids},{keys:['tt3333333']}]){
  test('preserve card '+JSON.stringify(delta),()=>assert.equal(check(rows,[{...cards[0],...delta},cards[1]]),undefined));
}
import {findSlots} from '../src/cw-correction.mjs';
test('matching titles require unique reverse ownership of both alternate IMDb IDs',async()=>{
 const graph={shows:{},conflicts:[]};
 const screen=cards.map(c=>({...c,title:'same'}));
 const read=()=>({rows,uuid:'u',persona:'p',id:1,peerSinks:[]});
 const ids={trakt:123,imdb:cards[0].keys[0],tmdb:10};
 assert.equal((await findSlots(screen,graph,async()=>ids,read)).length,1);
 assert.deepEqual(await findSlots(screen,graph,async k=>({...ids,trakt:k===ids.imdb?123:555}),read),[]);
 assert.deepEqual(await findSlots(screen,{...graph,conflicts:[{id:ids.imdb}]},async()=>ids,read),[]);
});
import {confirmShelf} from '../src/cw-correction.mjs';
test('two reads required, delayed rewatch and concurrent history change cancel correction',async()=>{
  const graph={shows:{},conflicts:[]};
  let n=0, reads=0, change=false, progress=false;
  const api=async path=>{
    if(path==='Items')return cards.map((c,i)=>({Id:c.series,Type:'Series',ProviderIds:{Imdb:ids[i]}}));
    n++;
    return cards.map((c,i)=>({Type:'Episode',SeriesId:c.series,SeriesName:'Example',Id:String(i+2).repeat(32),
      ParentIndexNumber:1,IndexNumber:8,UserData:{Played:false,PlaybackPositionTicks:progress&&n%2===0?1:0}}));
  };
  const read=()=>({id:1,uuid:'u',persona:'p',peerSinks:[],rows:change&&++reads>1?[]:rows});
  const execute=()=>confirmShelf(api,async()=>({imdb:ids[0],trakt:1,tmdb:22}),read,graph,()=>true);
  assert.equal((await execute()).length,1);
  progress=true;
  await assert.rejects(execute(),/changed_cw/);
  progress=false;change=true;
  await assert.rejects(execute(),/changed_state/);
});
import {shelfEvents} from '../src/cw-events.mjs';
test('duplicate import version is coalesced, no timer',()=>{
 const events=[];
 const db={db:{prepare:()=>({all:()=>[{id:'p'}]})},cachePeek:()=>({shows:{},conflicts:[]})};
 const trigger=shelfEvents(db,j=>events.push(j.reason),()=>{});
 trigger('existing');trigger('import','p','a');trigger('import','p','a');trigger('completion','p');trigger('import','q','b');
 assert.deepEqual(events,['existing','import','completion']);
});
import {avoidNewEcho} from '../src/cw-correction.mjs';
test('only an absent first-play echo with recent local confirmation may be skipped',()=>{
 const now=Date.now();
 const event={source:ids[1],ids:{trakt:10,imdb:ids[0],tmdb:2},at:now,season:1,episode:7};
 const proof={event,preferred:ids[1],keys:[...ids,'tmdb:2'],primary:[ids[0],'tmdb:2'],root:'10',season:1,episode:8};
 const watched={episodes:[ids[0]+':1:7','other:2:1'],counts:{x:1}};
 const canonical=structuredClone(watched);
 const shows=[{show:{ids:event.ids},seasons:[{number:1,episodes:[{number:7,plays:1,last_watched_at:new Date(now).toISOString()}]}]}];
 const local={...rows[1],updated_at:now};
 const run=(r=[local],p=[],s=shows)=>avoidNewEcho(watched,s,p,[proof],()=>({rows:r}));
 assert.deepEqual(run().episodes,['other:2:1']);
 assert.deepEqual(watched,canonical);
 assert.equal(run([local,rows[0]]),watched);
 assert.equal(run([local],[{show:{ids:event.ids},progress:0.01}]),watched);
 for(const delta of [{position_ms:1},{played:0},{match_key:'other'},{updated_at:1},{dropped:1}]){
   assert.equal(run([{...local,...delta}]),watched);
 }
 shows[0].seasons[0].episodes[0].plays=2;
 assert.equal(run(),watched);
});
