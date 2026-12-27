import {test} from "node:test";
import assert from "node:assert/strict";
import {category,denial,observedFetch,summarize} from "./r1-diagnostics.mjs";

const url="http://127.0.0.1:57207/mcp";
const canary="PRIVATE-CANARY";
const packet=i=>({id:"tools/call",method:"tools/call",params:{name:"lucy_query",
  arguments:{field:canary,...(i?{contractProbe:"concurrency-"+i}:{})}}});

test("unknown, scoped, structured and driver-specific denials cannot leak response text",()=>{
  assert.equal(denial("table_forbidden:"+canary),"table_forbidden");
  assert.equal(denial(canary),"other");
  assert.equal(denial("table_forbidden"+canary),"other");
  const data=JSON.stringify({id:canary,result:{isError:true,content:[{text:"SQLITE_READONLY_VIOLATION "+canary}]}});
  assert.deepEqual(summarize(200,"event: message\ndata: "+data+"\n",canary),{
    http:200,category:"tool",reason:"SQLITE_READONLY_VIOLATION"
  });
  const rpc=JSON.stringify({error:{data:{reason:"invalid_arguments:"+canary},message:canary}});
  assert.deepEqual(summarize(400,rpc),{http:400,category:"http",reason:"invalid_arguments"});
  assert.deepEqual(summarize(502,canary),{http:502,category:"invalid_json",reason:null});
  assert.equal(summarize(200,data,"other").category,"unmatched_id");
  assert.equal(category(new Error("fetch failed "+canary)),"transport");
  assert.equal(category(new Error("TIMEOUT "+canary)),"timeout");
  assert.equal(category(new Error(canary)),"other");
  assert.equal(category({cause:{code:"UND_ERR_SOCKET",message:canary}}),"connection_closed");
  assert.equal(category({cause:{code:canary}}),"other");
});
for (const mode of ["original","unique_parallel"]) {
  test(mode+" preserves responses and only the unique control changes overlapping IDs",async()=>{
    const sent=[],events=[];
    const mock=async(url,options)=>{
      const rpc=JSON.parse(options.body);
      sent.push(rpc);
      return new Response(JSON.stringify({id:rpc.id,result:{content:[{text:canary}]}}));
    };
    const send=observedFetch(mock,mode,e=>events.push(e));
    await Promise.all([0,1,2].map(async i=>{
      const response=await send(url,{method:"POST",body:JSON.stringify(packet(i))});
      const value=JSON.parse(await response.text());
      assert.equal(value.result.content[0].text,canary);
      assert.equal(value.id,sent[i].id);
      assert.deepEqual({...sent[i],id:"tools/call"},packet(i));
    }));
    assert.equal(sent[0].id,"tools/call");
    assert.equal(new Set(sent.map(s=>s.id)).size,mode==="original"?1:3);
    assert.equal(events.length,3);
    assert.ok(events.every(e=>e.http===200&&!e.category&&!e.reason));
    assert.ok(!JSON.stringify(events).includes(canary));
    await assert.rejects(send("http://invalid.test",{method:"POST"}));
    assert.equal(sent.length,3);
  });
}
test("a transport error rethrows the original error but reports only its class",async()=>{
  const events=[];
  const failure=Error("ECONNRESET "+canary);
  const send=observedFetch(async()=>{throw failure;},"original",e=>events.push(e));
  await assert.rejects(send(url,{method:"POST",body:JSON.stringify(packet(0))}),e=>e===failure);
  assert.equal(events[0].category,"transport");
  assert.ok(!JSON.stringify(events).includes(canary));
});
