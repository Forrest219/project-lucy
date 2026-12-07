const Database=require('/app/webui/node_modules/better-sqlite3');
const {randomUUID}=require('node:crypto');
const db=new Database('/data/lucy/.ktx-ui/audit.sqlite', {timeout:5000});
const count=()=>db.prepare('SELECT (SELECT COUNT(*) FROM trace_events)+(SELECT COUNT(*) FROM evidence_events) AS n').get().n;
const mode=process.argv[2];
const before=count();
if (mode==='topup' && before<550000) {
  const now=new Date().toISOString();
  const batch=randomUUID();
  const ins=db.prepare('INSERT INTO trace_events(trace_id,span_id,span_type,actor_kind,status,started_at,artifact_hashes_json,metadata_json,created_at) VALUES (?,?,?,?,?,?,?,?,?)');
  db.transaction(()=>{
    for(let i=0;i<550000-before;i++) ins.run('uat-wrc03-'+batch+'-'+i,'span-'+i,'uat_seed','system','ok',now,'[]','{"seed":"uat-target-3m"}',now);
  })();
}
console.log(JSON.stringify({before,after:count()}));
db.close();
