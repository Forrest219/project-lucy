// Read-only inside the isolated PR demo. Never export arguments, answers,
// credentials, raw session identifiers or operation identifiers.
const {createHash}=require("node:crypto");
const hash=v=>v?createHash("sha256").update(String(v)).digest("hex"):null;
function parseServerCleanup(raw){
  if(!raw||typeof raw!=="object")return undefined;
  return {
    inflight:Number.isInteger(raw.sessionInflight)?raw.sessionInflight:undefined,
    released:typeof raw.released==="boolean"?raw.released:undefined,
    leaked:typeof raw.leaked==="boolean"?raw.leaked:undefined,
    releaseFailed:typeof raw.releaseFailed==="boolean"?raw.releaseFailed:undefined,
    sessionDeleted:typeof raw.sessionDeleted==="boolean"?raw.sessionDeleted:undefined
  };
}
function collectLedger(access,security,start,end){
  const events=security.prepare("SELECT phase,created_at,result_summary FROM security_events WHERE operation_id=? ORDER BY seq");
  const frames=security.prepare("SELECT operation_id,phase,COUNT(*) AS n FROM security_events WHERE substr(operation_id,1,length(?))=? GROUP BY operation_id,phase");
  const rows=access.prepare("SELECT ts,tool,outcome,operation_id,error_category FROM access_log "+
    "WHERE user_id='uat_compat_schema_mysql' AND ts>=? AND ts<=? ORDER BY id").all(start,end);
  return rows.map(row=>{
    const ops=events.all(row.operation_id);
    const details=phase=>{
      try{return JSON.parse(ops.find(op=>op.phase===phase)?.result_summary||"{}");}
      catch{return null;}
    };
    const receivedDetails=details("received");
    const failedDetails=details("response_failed");
    const deliveredDetails=details("response_delivered");
    const prefix=row.operation_id+".event.";
    const parts=row.tool==="GET"?frames.all(prefix,prefix):[];
    const counts={};
    for(const part of parts)counts[part.phase]=(counts[part.phase]??0)+part.n;
    const frameConflict=Object.values(Object.groupBy(parts,x=>x.operation_id)).some(group=>
      group.some(x=>x.n!==1)||!["request_admitted","response_prepared","response_delivered"]
        .every(phase=>group.some(x=>x.phase===phase)));
    const phaseConflict=ops.filter(x=>["response_delivered","response_failed"].includes(x.phase)).length>1;
    const serverCleanup=parseServerCleanup(failedDetails?.cleanup??deliveredDetails?.cleanup);
    return {tool:row.tool,outcome:row.outcome,category:row.error_category,operation:hash(row.operation_id),
      sid:hash(receivedDetails?.session_id),
      clientTrace:hash(receivedDetails?.client_trace_id),
      received:ops.find(x=>x.phase==="received")?.created_at,
      terminal:ops.at(-1)?.phase,preparedStatus:details("response_prepared")?.status,
      reason:failedDetails?.reason,phaseConflict,frameConflict,
      ...(serverCleanup?{serverCleanup}:{}),
      frames:Object.entries(counts).map(([phase,n])=>({phase,n}))};
  });
}
module.exports={collectLedger};
if(process.argv[1]==="-"){
  const Database=require("/app/webui/node_modules/better-sqlite3");
  const open=name=>new Database("/data/lucy/.ktx-ui/"+name+".sqlite",{readonly:true,fileMustExist:true});
  const access=open("audit"),security=open("security");
  try{process.stdout.write(JSON.stringify(collectLedger(access,security,...process.argv.slice(2))));}
  finally{access.close();security.close();}
}
