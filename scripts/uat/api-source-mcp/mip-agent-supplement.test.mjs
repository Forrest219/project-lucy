import { unpack } from "./mip-agent-replay.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { roundedChange, monthRow } from "./mip-agent-supplement.mjs";

test("MoM with one decimal must satisfy both rounding and the owner tolerance with the right direction",()=>{
  assert.equal(roundedChange("环比下降 30.1%",100,69.91),true);
  assert.equal(roundedChange("环比增长 30.1%",100,69.91),false);
  assert.equal(roundedChange("环比下降 30.1%",100,69.94),false);
  assert.equal(roundedChange("环比下降 30.2%",100,69.91),false);
  assert.equal(roundedChange("环比下降 30.1",100,69.91),false);
});

test("grouped month evidence requires a unique, exact key and metric on the same row",()=>{
  const base={
    connectionId:"demo-mysql",headers:["order_date_month","sales"],
    rows:[["2025-10-01T00:00:00.000Z",200],["2025-11-01T00:00:00.000Z",300]],
    sql:"SELECT DATE_FORMAT(superstore_orders.order_date,'%Y-%m-01') AS order_date_month, "+
      "SUM(superstore_orders.sales) AS sales FROM superstore_orders GROUP BY order_date_month"
  };
  const check=p=>monthRow(p,"2025-11",300);
  assert.ok(check(base));
  for(const mutate of [
    p=>p.rows.push(p.rows[1]),p=>p.rows[1][0]="2026-11-01T00:00:00.000Z",
    p=>p.rows[1][1]=200,p=>p.totalRows=3,p=>p.sql=p.sql.replace("sales","profit"),
    p=>p.sql=p.sql.replace("order_date","ship_date"),p=>p.connectionId="other"
  ]){
    const copy=structuredClone(base);
    mutate(copy);
    assert.equal(check(copy),false);
  }
});
test("discovery counters distinguish legacy-only hints, canonical hints and actual schema calls",()=>{
  const records=[];
  const add=(type,content)=>records.push(JSON.stringify({type,timestamp:new Date(500).toISOString(),
    sessionId:"x",message:{model:"fixed",content,stop_reason:"end_turn"}}));
  add("user","request");
  const call=(name,content,is_error=false)=>{
    const id="t"+records.length;
    add("assistant",[{type:"tool_use",name:"mcp__lucy__"+name,id}]);
    add("user",[{type:"tool_result",content,is_error,tool_use_id:id}]);
  };
  call("data_catalog_list","lucy_read_source");
  call("data_catalog_list","lucy_read_source / data_schema_get");
  call("data_query_run","lucy_read_source",true);
  call("data_schema_get","ok");
  add("assistant",[{type:"text",text:"answer"}]);
  assert.deepEqual(unpack(records.join("\n"),{turns:[{text:"request"}]},"model:fixed",0,1000,4).discovery,
    {catalogCalls:2,schemaCalls:1,legacyOnlyCatalogHints:1,legacyOnlyQueryErrorHints:1});
});
