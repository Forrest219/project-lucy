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
