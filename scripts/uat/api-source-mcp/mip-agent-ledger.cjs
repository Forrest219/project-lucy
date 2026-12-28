// Read-only inside the isolated PR demo. Never export arguments, answers,
// credentials, raw session identifiers or operation identifiers.
const Database=require("/app/webui/node_modules/better-sqlite3");
const {createHash}=require("node:crypto");
const hash=v=>v?createHash("sha256").update(String(v)).digest("hex"):null;
const open=name=>new Database("/data/lucy/.ktx-ui/"+name+".sqlite",{readonly:true,fileMustExist:true});
const access=open("audit"),security=open("security");
const events=security.prepare("SELECT phase,created_at,result_summary FROM security_events WHERE operation_id=? ORDER BY seq");
const frames=security.prepare("SELECT phase,COUNT(*) AS n FROM security_events WHERE substr(operation_id,1,length(?))=? GROUP BY phase");
const rows=access.prepare(`SELECT ts,tool,outcome,operation_id,error_category
  FROM access_log WHERE user_id='uat_compat_schema_mysql' AND ts>=? AND ts<=? ORDER BY id`).all(...process.argv.slice(2));
const result=rows.map(row=>{
  const ops=events.all(row.operation_id);
  const details=phase=>JSON.parse(ops.find(op=>op.phase===phase)?.result_summary||"{}");
  const prefix=row.operation_id+".event.";
  return {tool:row.tool,outcome:row.outcome,category:row.error_category,operation:hash(row.operation_id),
    sid:hash(details("received")?.session_id),received:ops[0]?.created_at,terminal:ops.at(-1)?.phase,
    preparedStatus:details("response_prepared")?.status,reason:details("response_failed")?.reason,
    frames:row.tool==="GET"?frames.all(prefix,prefix):[]};
});
access.close(); security.close();
process.stdout.write(JSON.stringify(result));
