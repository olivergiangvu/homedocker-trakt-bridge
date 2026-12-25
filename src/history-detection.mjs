// Pure evidence classifier. The worker has already checked the profile,
// provider ownership, graph conflicts and the indexed read-only snapshot.
export function historyDetection(job, keys, evidence, decision) {
  const hold = reason => ({phase:'history_cw',status:'hold',reason,written:0});
  if (job.ms!==0 || decision.mode!=='completion') return hold('playback');
  const rows = decision.current.rows;
  const active = rows.filter(r=>r.episode===job.episode && r.origin==='local');
  const key = id=>'e|'+id+':'+job.season+':'+job.episode;
  if (active.length!==1 || active[0].item_key!==key(job.source) ||
      active[0].played!==1 || active[0].position_ms!==0) return hold('local_confirmation');
  const related=evidence.filter(r=>r.keys.some(k=>keys.includes(k)));
  if (!related.length) return hold('outside_cw');
  const slots=new Set(related.map(r=>r.series));
  if (slots.size===1) return {phase:'history_cw',status:'single',written:0};
  if (related.length!==slots.size || slots.size>3 ||
      related.some(r=>r.keys.some(k=>!keys.includes(k)) ||
        r.season!==job.season || r.episode!==job.episode+1)) return hold('ambiguous_slot');
  if (related.some(r=>r.played!==false || r.ticks!==0) ||
      rows.some(r=>r.position_ms>0 || (r.episode===job.episode+1 && r.played===1))) return hold('progress_or_rewatch');
  const candidates=rows.filter(r=>r.episode===job.episode);
  if (candidates.some(r=>r.played!==1 || r.position_ms!==0 || r.dropped ||
      (r.origin!=='local' && (r.origin!=='import' ||
       ![decision.current.id,...decision.current.peerSinks].includes(r.sink_id))))) return hold('anchor_state');
  const anchors=related.map(r=>r.keys.filter(k=>candidates.some(a=>a.item_key===key(k))));
  // One distinct history spelling per visible card. Identical provider
  // metadata across opaque IDs cannot establish two independent anchors.
  if (anchors.some(a=>a.length!==1) || new Set(anchors.flat()).size!==slots.size ||
      !anchors.flat().includes(job.source)) return hold('ambiguous_anchors');
  return {phase:'history_cw',status:'duplicate_detected',cards:slots.size,
    season:job.season,episode:job.episode+1,written:0};
}
