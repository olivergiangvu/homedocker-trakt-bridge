// Run in the candidate image, with the existing volumes mounted read-only.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { snapshot } from '../src/identity-store.mjs';
import { guard } from '../src/identity-plan.mjs';
import { APP_VERSION } from '../src/config.mjs';
const json = name => JSON.parse(readFileSync('/run/identity/'+name,'utf8'));
try {
  guard(APP_VERSION === '1.6.0-rc.1','version');
  const session = json('session');
  guard(new URL(session.base).protocol === 'https:' && session.token && session.user && /^[a-f0-9]{32}$/.test(session.device),'session');
  const db = new DatabaseSync('/app/data/bridge.db',{readOnly:true});
  const profiles = db.prepare('SELECT id FROM profiles WHERE access_token_enc IS NOT NULL LIMIT 2').all();
  guard(profiles.length === 1,'profile');
  const profile=profiles[0].id;
  const row=db.prepare("SELECT payload_json FROM media_cache WHERE cache_key=? AND expires_at>unixepoch()").get('identity-graph:v1:'+profile);
  guard(row && JSON.parse(row.payload_json).shows,'graph');
  const aio = new DatabaseSync('/aio-data/db.sqlite',{readOnly:true});
  // Only probe the index with a non-media key. Never enumerate the library.
  snapshot(aio,{profile,season:1},['preflight'],json('baseline.json'));
  aio.close();
  db.close();
  console.log('PASS version, session shape, single profile, graph, account, schema, index. Live playback not tested.');
} catch(e) {
  console.error('HOLD',e.hold || e.code || 'preflight');
  process.exitCode=1;
}
