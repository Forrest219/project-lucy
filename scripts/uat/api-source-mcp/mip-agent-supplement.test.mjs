import { unpack } from "./mip-agent-replay.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { roundedChange, monthRow, directMargin, returnGroups } from "./mip-agent-supplement.mjs";

test("MoM with one decimal must satisfy both rounding and the owner tolerance with the right direction",()=>{
  assert.equal(roundedChange("环比下降 30.1%",100,69.91),true);
  assert.equal(roundedChange("环比增长 30.1%",100,69.91),false);
  assert.equal(roundedChange("环比下降 30.1%",100,69.94),false);
  assert.equal(roundedChange("环比下降 30.2%",100,69.91),false);
  assert.equal(roundedChange("环比下降 30.1",100,69.91),false);
  // 12 月在前、11 月在后的中文对比语序正例与负控反例
  assert.equal(roundedChange("2025 年 12 月销售额 24,344.77，较 11 月的 35,850.19 减少 11,505.42，环比下降约 32.1%",35850.19,24344.77),true);
  assert.equal(roundedChange("12 月比 11 月销售额环比下降 32.1%",35850.19,24344.77),true);
  assert.equal(roundedChange("12 月相比 11 月销售额环比下降 32.1%",35850.19,24344.77),true);
  assert.equal(roundedChange("与 11 月相比，12 月销售额环比下降 32.1%",35850.19,24344.77),true);
  // 交换 11/12 月顺序、对比对象非 11 月、或增减方向相反/矛盾必须拒绝
  assert.equal(roundedChange("2025 年 11 月销售额 35,850.19，较 12 月的 24,344.77 减少 11,505.42，环比下降约 32.1%",35850.19,24344.77),false);
  assert.equal(roundedChange("11 月较 12 月销售额环比下降 32.1%",35850.19,24344.77),false);
  assert.equal(roundedChange("11 月比 12 月销售额环比下降 32.1%",35850.19,24344.77),false);
  assert.equal(roundedChange("与 12 月相比，11 月销售额环比下降 32.1%",35850.19,24344.77),false);
  assert.equal(roundedChange("12 月较 10 月销售额环比下降 32.1%",35850.19,24344.77),false);
  assert.equal(roundedChange("2025 年 12 月销售额 24,344.77，较 11 月的 35,850.19 增加 11,505.42，环比上升约 32.1%",35850.19,24344.77),false);
  assert.equal(roundedChange("2025 年 12 月销售额 24,344.77，较 11 月的 35,850.19 增加 11,505.42，环比下降约 32.1%",35850.19,24344.77),false);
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

test("direct regional margin must use the declared window, ratio and all region values",()=>{
  const truth={region:[{region:"East",margin:0.42},{region:"West",margin:-0.1}]};
  const p={connectionId:"demo-mysql",headers:["region","profit_margin"],rows:[["West",-0.1],["East",0.42]],
    sql:"SELECT superstore_orders.region AS region, SUM(superstore_orders.profit)/NULLIF(SUM(superstore_orders.sales),0) AS profit_margin "+
      "FROM superstore_orders WHERE order_date>='2025-11-01' AND order_date<'2025-12-01' GROUP BY region"};
  assert.ok(directMargin(p,truth));
  for(const mutate of [p=>p.rows.pop(),p=>p.rows[0][1]=0.1,p=>p.sql=p.sql.replace("SUM","AVG"),
    p=>p.sql=p.sql.replace("2025-11","2024-11")]){
    const copy=structuredClone(p);
    mutate(copy);
    assert.equal(directMargin(copy,truth),false);
  }
});

test("declared returns and manager joins require both return states and unambiguous manager keys",()=>{
  const truth={returned:[{sales:100}],join:[{region:"East",manager:"A",sales:300}],path:[{region:"East",manager:"A",sales:100}]};
  const select="SELECT superstore_returns.returned AS returned,SUM(superstore_orders.sales) AS sales";
  const key="superstore_returns.order_id=superstore_orders.order_id";
  const first={connectionId:"demo-mysql",headers:["returned","sales"],rows:[["是",100]],
    sql:select+" FROM superstore_returns LEFT JOIN superstore_orders ON "+key+" GROUP BY returned"};
  const last={connectionId:"demo-mysql",headers:["returned","sales","regional_manager"],rows:[["是",100,"A"],[null,200,"A"]],
    sql:select+",superstore_people.regional_manager AS regional_manager FROM superstore_people "+
      "LEFT JOIN superstore_orders ON superstore_people.region=superstore_orders.region "+
      "LEFT JOIN superstore_returns ON "+key+" GROUP BY regional_manager,returned"};
  assert.ok(returnGroups(first,truth,false));
  assert.ok(returnGroups(last,truth,true));
  for(const mutate of [p=>p.rows.pop(),p=>p.rows[1][1]=199,p=>p.rows[1][0]="是",p=>p.rows[0][2]="B",
    p=>p.sql=p.sql.replace(key,"1=1"),p=>p.sql=p.sql.replace("superstore_orders.region","superstore_orders.id")]){
    const copy=structuredClone(last);
    mutate(copy);
    assert.equal(returnGroups(copy,truth,true),false);
  }
  assert.equal(returnGroups({...first,rows:[[null,100]]},truth,false),false);
});
