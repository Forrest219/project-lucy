import { test } from "node:test";
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { matchesHostClock, readinessInput, readinessEvent, readyInvocation, checkReadiness } from "../lib/mcp-inquiry-performance-readiness.mjs";

const response = (id,status,name="lucy") => JSON.stringify({type:"control_response",response:{
  request_id:id, subtype:"success",response:{mcpServers:[{name,status}]}
}});
function rig() {
  const stdin = new PassThrough(), writes=[];
  stdin.on("data",b=>writes.push(JSON.parse(b.toString())));
  const gate = readinessInput(stdin,"original", {interval:10,deadline:500});
  gate.observe(response("lucy-start","connected"));
  return {gate,writes};
}
test("pending, unrelated replies and another server cannot dispatch a question", async () => {
  const {gate,writes}=rig();
  try {
    gate.observe(response("other","connected"));
    const one=writes.at(-1).request_id;
    gate.observe(response(one,"pending"));
    assert.equal(writes.some(w=>w.type==="user"),false);
    await new Promise(r=>setTimeout(r,25));
    const next=writes.at(-1).request_id;
    assert.notEqual(one,next);
    gate.observe(response(one,"connected"));
    assert.equal(writes.some(w=>w.type==="user"),false);
    gate.observe(response(next,"connected"));
    gate.observe(response(next,"connected"));
    assert.deepEqual(writes.filter(w=>w.type==="user").map(w=>w.message.content),["original"]);
    assert.equal(gate.sent,true);
  } finally {gate.close();}
  const bad=rig();
  bad.gate.observe(response(bad.writes.at(-1).request_id,"connected","other"));
  bad.gate.close();
  assert.equal(bad.gate.sent,false);
});
test("timeout never submits a fallback or accepts a late reply",async()=>{
  const stdin=new PassThrough(),writes=[];
  stdin.on("data",b=>writes.push(JSON.parse(b.toString())));
  const gate=readinessInput(stdin,"original",{interval:5,deadline:15});
  await new Promise(r=>setTimeout(r,35));
  gate.observe(response(writes.at(-1).request_id,"connected"));
  assert.equal(gate.sent,false);
  assert.equal(stdin.writableEnded,true);
});
test("keep continuation, require original same-session discovery and ordered timestamps",()=>{
  const inv=readyInvocation({args:["-p","q","-c","--model","same"]},"q");
  assert.deepEqual(inv.args,["-p","--input-format","stream-json","-c","--model","same"]);
  const e=readinessEvent({type:"system",subtype:"init",session_id:"one",mcp_servers:[{name:"lucy",status:"connected"}],
    tools:["data_schema_get","mcp__lucy__data_schema_get","mcp__lucy__data_catalog_list","mcp__lucy__data_query_run"]});
  const ack={type:"handshake",reason:"connected",sent:1,polls:1,atMs:4};
  const valid=[ack,{...e,atMs:5},{type:"tool",sessionId:"one",atMs:6}];
  assert.equal(checkReadiness(valid,"one",3,8),true);
  for(const args of [[valid,"two",3,8],[valid,"one",null,8],[valid,"one",6,8],[[valid[1],valid[0]],"one",3,8],
    [[ack,{...valid[1],status:"pending"}],"one",3,8],[[ack,{...valid[1],schema:false}],"one",3,8],
    [[ack,{...valid[1],count:0}],"one",3,8],[[...valid,{type:"tool_result",atMs:7,sessionId:"two"}],"one",3,8]]) {
    assert.equal(checkReadiness(...args),false);
  }
});

test("reject initialization errors, shifted traces and forged clocks",()=>{
  const stdin=new PassThrough(), facts=[];
  const gate=readinessInput(stdin,"q",{record:e=>facts.push(e)});
  gate.observe(JSON.stringify({type:"control_response",response:{request_id:"lucy-start",subtype:"error"}}));
  gate.observe(response("lucy-status-1","connected"));
  assert.equal(gate.sent,false);
  assert.deepEqual(facts,[{type:"handshake",reason:"control_failed",sent:0,polls:0}]);
  const events=[{type:"tool",atMs:4,name:"read"},{type:"delta",atMs:6},{type:"final",atMs:7}];
  const turn={turnIndex:1,questionStartedAt:2,turnEndedAt:9,turnWallClockMs:7,firstTokenMs:4,finalAnswerMs:5};
  const trace=[{...events[0],turnIndex:1}];
  assert.equal(matchesHostClock(events,turn,trace),true);
  for (const key of ["firstTokenMs","finalAnswerMs","turnWallClockMs","turnIndex"]) {
    assert.equal(matchesHostClock(events,{...turn,[key]:3},trace),false);
  }
});

import { businessInvocation, businessDigest, verifyBusinessProfile, verifyBusinessTurn, attributeTurn } from "../lib/mcp-inquiry-performance-business.mjs";

test("REQ-0348 uses one fixed role, no built-ins, no case-specific objects or question edits", () => {
  const host = { binaryPath:"/bin/kscc", clientFingerprint:"kscc:1.3.8", modelFingerprint:"model:glm-5.3-flash" };
  const launch = {workDir:"/tmp/w",prepared:{mcpConfigPath:"/tmp/w/mcp.json"}};
  const inv = q => ({command:host.binaryPath,cwd:launch.workDir,args:["-p",q,"--output-format","stream-json","--verbose",
    "--mcp-config",launch.prepared.mcpConfigPath,"--strict-mcp-config","--model","glm-5.3-flash",
    "--tools","","--allowedTools","mcp__lucy__*","--include-partial-messages"]});
  const prompt = q => businessInvocation(inv(q),q,host,launch);
  const first = prompt("one");
  assert.deepEqual(first.args, prompt("another").args);
  assert.equal(first.args[first.args.indexOf("--tools")+1], "");
  assert.equal(first.args.filter(arg => arg === "--tools").length, 1);
  assert.equal(first.args.filter(arg => arg === "--system-prompt").length, 1);
  assert.doesNotMatch(first.args.join(" "), /superstore_|demo-mysql|QB-|2025|SELECT |order_id|returned|one|another/);
  assert.throws(()=>businessInvocation(inv("one"),"one",{...host,clientFingerprint:"other"},launch));
  assert.throws(()=>businessInvocation(inv("one"),"one",{...host,modelFingerprint:"other"},launch));
  assert.throws(()=>first.beforeSpawn({...first,command:"different"}));
  assert.throws(()=>first.beforeSpawn({...first,args:["-c",...first.args]}));
  first.beforeSpawn(first);
  const pipe = new PassThrough();
  const marks = [];
  const gate = first.openInput(pipe, e => marks.push(e));
  gate.observe(response("lucy-start","connected"));
  gate.observe(response("lucy-status-1","connected"));
  assert.equal(marks[0].profile, businessDigest);
  assert.equal(JSON.parse(pipe.read().toString().trim().split("\n").at(-1)).message.content, "one");
  first.args[first.args.length-1] = "different";
  assert.throws(() => first.beforeSpawn(first));
  verifyBusinessProfile([{events:marks}], businessDigest, host);
  verifyBusinessTurn(marks[0],"one",0);
  assert.throws(() => verifyBusinessTurn(marks[0],"changed",0));
  assert.throws(() => verifyBusinessTurn(marks[0],"one",1));
  const injected = inv("one");
  injected.args.push("--append-system-prompt","injected");
  assert.throws(()=>businessInvocation(injected,"one",host,launch), /unexpected PR host invocation/);
  const following = inv("two");
  following.args.splice(following.args.indexOf("--model"),0,"-c");
  const follow = businessInvocation(following,"two",host,{...launch,continueSession:true});
  follow.beforeSpawn(follow);
  const next = follow.openInput(new PassThrough(),e=>marks.push(e));
  next.observe(response("lucy-start","connected"));
  next.observe(response("lucy-status-1","connected"));
  verifyBusinessProfile(marks.map(e => ({events:[e]})),businessDigest,host);
  verifyBusinessTurn(marks[1],"two",1);
  assert.throws(()=>verifyBusinessTurn(marks[1],"two",0), assert.AssertionError);
  assert.throws(()=>businessInvocation(inv("two"),"one",host,launch));
  const unsafe = inv("one");
  unsafe.args[unsafe.args.indexOf("--tools")+1] = "default";
  assert.throws(()=>businessInvocation(unsafe,"one",host,launch));
  const mixed = inv("one");
  mixed.args.splice(2,0,"--system-prompt","unexpected");
  assert.throws(()=>businessInvocation(mixed,"one",host,launch));
});

test("REQ-0348 binds each launch and exact input to its receipt, no old/new mixing", () => {
  const r = {type:"handshake", profile:businessDigest, sent:1};
  const rows = [{events:[r]}, {events:[r]}];
  const host = {clientFingerprint:"kscc:1.3.8", modelFingerprint:"model:glm-5.3-flash"};
  verifyBusinessProfile(rows,businessDigest,host);
  for (const bad of [{}, {profile:"other"}, {...r,type:"other"}]) {
    assert.throws(()=>verifyBusinessProfile([rows[0],{events:[bad]}],businessDigest,host), assert.AssertionError);
  }
  assert.throws(()=>verifyBusinessProfile(rows,"old"));
  assert.throws(()=>verifyBusinessProfile([],businessDigest,host), assert.AssertionError);
});

test("REQ-0348 diagnoses separately without changing verdicts or disclosing content", () => {
  const events=[{type:"tool",name:"mcp__lucy__data_query_run",input:{dimensions:[{field:"private.order_date"}]}}];
  const classify=(reason,ev=events,extra={})=>attributeTurn({events:ev,reason,ready:true,integrity:true,...extra});
  assert.equal(classify("unverified_dimension"), "date_as_group");
  assert.equal(classify("unverified_dimension",[{...events[0],input:{dimensions:[{field:"private.order_id"}]}}]),"key_as_group");
  assert.equal(classify("unverified_dimension",events,{ready:false}),"discovery_unverified");
  assert.equal(classify("independent_tool_and_answer_match",events,{integrity:false}),"integrity_gap");
  assert.equal(classify("no_tool_on_legal_path",[]),"required_call_missing");
  assert.equal(classify("incorrect_comparison",[]),"arithmetic");
  assert.equal(classify("previous_turn_unverified"),"dependency_gap");
  assert.equal(classify("incomplete_join_groups"),"group_loss");
  assert.equal(classify("query_not_bound"),"receipt_gap");
  const preview = { type:"tool_result", hostToolId:"q", result:"<persisted-output>preview</persisted-output>" };
  assert.equal(classify("query_not_bound", [{ ...events[0], hostToolId:"q" }, preview]),"host_preview_only");
  assert.equal(classify("query_not_bound", [preview]),"receipt_gap");
  assert.equal(classify("incorrect_tool_result"),"tool_result_mismatch");
  assert.equal(classify("incorrect_final_answer"),"answer_mismatch");
  assert.equal(classify("private.value"),"unclassified");
  assert.equal(events[0].input.dimensions[0].field,"private.order_date");
});
