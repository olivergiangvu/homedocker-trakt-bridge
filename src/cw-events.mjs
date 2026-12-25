export function shelfEvents(db,queue,emit){
  let last;
  return (reason,profile,version,event)=>{
    try{
      const profiles=db.db.prepare('SELECT id FROM profiles WHERE access_token_enc IS NOT NULL LIMIT 2').all();
      if(profiles.length!==1 || (profile && profiles[0].id!==profile))throw Error();
      const id=profiles[0].id;
      if(reason==='import' && last===id+'|'+version)return;
      const graph=db.cachePeek('identity-graph:v1:'+id);
      if(!graph?.shows || !Array.isArray(graph.conflicts))throw Error();
      queue({reason,profile:id,at:Date.now(),graph,event});
      if(reason==='import')last=id+'|'+version;
    }catch{emit({component:'identity',policy:'correct',hold:'scope_or_graph'});}
  };
}

// Stable evidence must not advance the Trakt cursor on every identical pull.
export function sameSlot(a,b){
 return a && a.root===b.root && a.season===b.season && a.episode===b.episode &&
    a.preferred===b.preferred && a.graph===b.graph &&
    JSON.stringify(a.primary)===JSON.stringify(b.primary) &&
    JSON.stringify(a.aliases)===JSON.stringify(b.aliases) &&
    JSON.stringify(a.event)===JSON.stringify(b.event);
}
