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

function checkClose(op,turn,legacy,fail,gap,counters){
  const stream=op.tool==="GET";
  const key=stream?"subscription":"delete";
  const proof=op.cleanup;
  const delivered=success(op);
  if(!delivered)counters[key+"Undelivered"]++;
  if(op.outcome==="ok"&&op.terminal==="response_failed"||
      op.terminal==="response_delivered"&&!delivered){
    fail(key+"_mismatch");
    return;
  }
  if(proof?.leaked||proof?.releaseFailed||proof?.released===false||proof?.inflight>0||op.outcome==="denied"){
    fail(key+"_cleanup_failed");
    return;
  }
  if(stream){
    if(!Array.isArray(op.frames))gap("frame_evidence");
    else {
      const totals=Object.fromEntries(op.frames.map(x=>[x.phase,x.n]));
      if(op.frames.length&&(!Number.isInteger(totals.request_admitted)||totals.request_admitted<=0||
        totals.request_admitted!==totals.response_prepared||totals.response_prepared!==totals.response_delivered||
        totals.response_failed||op.frames.length!==3))fail("frame_incomplete");
    }
  }
  if(op.frameConflict)fail("frame_conflict");
  if(delivered)return;
  if(op.terminal!=="response_failed")return gap(key+"_terminal");
  if(legacy&&stream&&op.reason==="subscription_closed_before_finish")return gap("legacy_close_cause");
  const cancelled=op.category==="cancelled"&&(stream?op.reason==="subscription_client_closed":
    ["client_closed","delete_closed_before_dispatch"].includes(op.reason));
  if(!cancelled||op.requiredDelivery===true||op.preparedStatus>=400)return fail(key+"_interrupted");
  // Transport remains failed even when cancellation is independently proven.
  if(!legacy&&turn.complete&&op.operation&&proof?.operation===op.operation&&
      proof.cancelRequested===true&&proof.taskComplete===true&&proof.inflight===0&&proof.released===true){
    counters.expectedCancellations++;
    return;
  }
  gap(key+"_unverified");
}

export function auditJourney({runId,attemptId,turns,rows,legacy=false}){
  const failed=[],missing=[],used=new Set(),sessionIds=new Set(),operations=new Set();
  // Keep the original audit in encounter order. Attribute at the operation,
  // before equally named issues on GET/DELETE and tools are deduplicated.
  const scopes={execution:{failed:[],missing:[]},cleanup:{failed:[],missing:[]}};
  const record=(kind,code,scope)=>{
    (kind==="failed"?failed:missing).push(code);
    for(const key of Object.keys(scopes))
      if(scope==="both"||scope===key)scopes[key][kind].push(code);
  };
  const owner=row=>["GET","DELETE"].includes(row.tool)?"cleanup":"execution";
  const receipts=[],counters={subscriptionUndelivered:0,deleteUndelivered:0,expectedCancellations:0};
  if(!runId||!attemptId||!turns.length)record("missing","attempt_identity","both");
  if(legacy)record("missing","legacy_operation_ids","cleanup");
  for(const row of rows){
    if(!legacy&&(!row.operation||operations.has(row.operation)))record("missing","operation_binding",owner(row));
    operations.add(row.operation);
  }
  for(const [index,turn] of turns.entries()){
    const fail=(k,scope="execution")=>record("failed",index+":"+k,scope);
    const gap=(k,scope="execution")=>record("missing",index+":"+k,scope);
    const within=r=>r.received>=turn.start&&r.received<=turn.end;
    if(!turn.sessionId||turn.sessionId!==turns[0].sessionId||!turn.complete)gap("host_binding");
    const init=rows.filter(r=>r.tool==="initialize"&&within(r));
    const sessions=rows.filter(r=>r.tool==="notifications/initialized"&&within(r));
    const sid=sessions[0]?.sid;
    if(init.length!==1||sessions.length!==1||!sid||sessionIds.has(sid))gap("session_binding","both");
    sessionIds.add(sid);
    const batch=rows.filter(r=>sid&&r.sid===sid||init.includes(r));
    const tools=batch.filter(r=>r.tool.startsWith("lucy_"));
    if(digest(tools.map(r=>r.tool).sort())!==digest(turn.calls.map(mapped).sort()))gap("call_binding");
    if(batch.filter(x=>x.tool==="tools/list").length!==1)gap("tool_list");
    for(const row of batch){
      if(used.has(row)||!within(row))gap("operation_window",owner(row));
      used.add(row);
      if(row.phaseConflict)fail("terminal_conflict",owner(row));
      if(!["GET","DELETE"].includes(row.tool)){
        if(!["initialize","notifications/initialized","tools/list"].includes(row.tool)&&!tools.includes(row))gap("unexpected_tool");
        if(row.outcome==="error"||row.outcome==="denied"||row.terminal==="response_failed"||row.preparedStatus>=400)fail(tools.includes(row)?"tool_failure":"required_delivery");
        else if(!success(row))gap("response_unverified");
      }
    }
    const deletes=batch.filter(r=>r.tool==="DELETE"),streams=batch.filter(r=>r.tool==="GET");
    if(deletes.length!==1)gap("delete_binding","cleanup");
    if(streams.length!==1)gap("subscription_binding","cleanup");
    for(const op of [...deletes,...streams]){
      const scope=op.requiredDelivery===true&&!success(op)?"both":"cleanup";
      checkClose(op,turn,legacy,k=>fail(k,scope),k=>gap(k,scope),counters);
    }
    receipts.push({index,operations:batch.map(x=>x.operation),session:sid});
  }
  if(used.size!==rows.length)record("missing","extra_operation","both");
  for(const row of rows)if(!used.has(row)&&row.tool.startsWith("lucy_")&&
    (["error","denied"].includes(row.outcome)||row.terminal==="response_failed"))record("failed","extra_tool_failure","execution");
  return {scopes,counters,failedCallsThisTurn:failed.length,reconciled:missing.length===0,required:true,
    failed,missing:[...new Set(missing)],evidenceDigest:digest({runId,attemptId,turns,receipts,rows})};
}
