// One isolated identity, sequential turns. Bind by ledger ingress, unique
// operation, transport session and exact tool multiset, not by finish time.
import {createHash} from "node:crypto";
import {canonical} from "./mip-agent-journey.mjs";
const names={data_query_run:"lucy_query",data_schema_get:"lucy_read_source",
  data_session_begin:"lucy_begin_question",data_catalog_list:"lucy_catalog"};
const digest=v=>createHash("sha256").update(JSON.stringify(v)).digest("hex");
const mapped=name=>names[canonical(name)]??canonical(name);
const success=x=>x.outcome==="ok"&&x.terminal==="response_delivered"&&
  Number.isInteger(x.preparedStatus)&&x.preparedStatus>=200&&x.preparedStatus<300;

export function auditJourney({runId,attemptId,turns,rows,legacy=false}){
  const failed=[],missing=[],used=new Set(),sessionIds=new Set(),operations=new Set();
  const receipts=[];
  if(!runId||!attemptId||!turns.length)missing.push("attempt_identity");
  if(legacy)missing.push("legacy_operation_ids");
  for(const row of rows){
    if(!row.operation||operations.has(row.operation))missing.push("operation_binding");
    operations.add(row.operation);
  }
  for(const [index,turn] of turns.entries()){
    const fail=k=>failed.push(index+":"+k), gap=k=>missing.push(index+":"+k);
    const within=r=>r.received>=turn.start&&r.received<=turn.end;
    if(!turn.sessionId||turn.sessionId!==turns[0].sessionId||!turn.complete)gap("host_binding");
    const init=rows.filter(r=>r.tool==="initialize"&&within(r));
    const sessions=rows.filter(r=>r.tool==="notifications/initialized"&&within(r));
    const sid=sessions[0]?.sid;
    if(init.length!==1||sessions.length!==1||!sid||sessionIds.has(sid))gap("session_binding");
    sessionIds.add(sid);
    const batch=rows.filter(r=>sid&&r.sid===sid||init.includes(r));
    const tools=batch.filter(r=>r.tool.startsWith("lucy_"));
    if(digest(tools.map(r=>r.tool).sort())!==digest(turn.calls.map(mapped).sort()))gap("call_binding");
    if(batch.filter(x=>x.tool==="tools/list").length!==1)gap("tool_list");
    for(const row of batch){
      if(used.has(row)||!within(row)&&!["DELETE","GET"].includes(row.tool))gap("operation_window");
      used.add(row);
      if(!["GET","DELETE"].includes(row.tool)){
        if(row.outcome==="error"||row.outcome==="denied"||row.terminal==="response_failed")fail(row.tool);
        else if(!success(row))gap(row.tool);
      }
    }
    const deletes=batch.filter(r=>r.tool==="DELETE"),streams=batch.filter(r=>r.tool==="GET");
    if(deletes.length!==1)gap("delete_binding");
    for(const op of deletes){
      if(op.outcome==="ok"&&op.terminal==="response_failed"||
          op.terminal==="response_delivered"&&!success(op))fail("delete_mismatch");
      else if(!success(op))gap("delete_unverified");
    }
    for(const stream of streams)if(!success(stream))gap("subscription_unverified");
    receipts.push({index,operations:batch.map(x=>x.operation),session:sid});
  }
  if(used.size!==rows.length)missing.push("extra_operation");
  return {failedCallsThisTurn:failed.length,reconciled:missing.length===0,required:true,
    failed,missing:[...new Set(missing)],evidenceDigest:digest({runId,attemptId,turns,receipts,rows})};
}
