import test from "node:test";
import assert from "node:assert/strict";
import {owner} from "./mip-agent-active-segment.mjs";
import {stepProof} from "./mip-agent-step-proof.mjs";

const {data,seedSha256}=owner();
const R="superstore_returns",P="superstore_people",O="superstore_orders";
const payload=(sql,headers,rows)=>({connectionId:"demo-mysql",sql,headers,rows,totalRows:rows.length});
const status=payload("SELECT "+R+".returned AS returned, COUNT("+R+".id) AS row_cnt, COUNT(DISTINCT "+
  R+".order_id) AS order_cnt FROM dataforai."+R+" AS "+R+" WHERE "+R+".is_deleted = 0 GROUP BY "+
  R+".returned ORDER BY 1 LIMIT 100",["returned","row_cnt","order_cnt"],
  [["是",data.returnReference.orders,data.returnReference.orders]]);
const mapping=payload("SELECT "+P+".region AS region, "+P+".regional_manager AS regional_manager, COUNT("+P+
  ".region) AS row_cnt FROM dataforai."+P+" AS "+P+" WHERE "+P+".is_deleted = 0 GROUP BY "+
  P+".region, "+P+".regional_manager ORDER BY 1, 2 LIMIT 100",["region","regional_manager","row_cnt"],
  data.manager.map(r=>[r.region,r.regional_manager,1]));
const query=payload("SELECT "+P+".regional_manager AS regional_manager, SUM("+O+".sales) AS total_sales, "+
  "COUNT(DISTINCT "+O+".order_id) AS order_count, SUM("+O+".profit) AS total_profit FROM dataforai."+P+
  " AS "+P+" LEFT JOIN dataforai."+O+" AS "+O+" ON "+P+".region = "+O+".region LEFT JOIN dataforai."+R+
  " AS "+R+" ON "+O+".order_id = "+R+".order_id WHERE "+O+".is_deleted = 0 AND "+P+".is_deleted = 0 AND "+
  R+".is_deleted = 0 GROUP BY "+P+".regional_manager ORDER BY total_sales DESC LIMIT 100",
  ["regional_manager","total_sales","order_count","total_profit"],data.return_manager.filter(r=>r.returned==="是")
    .map(r=>[r.regional_manager,r.total_sales,r.order_count,r.total_profit]));
const turn=(...payloads)=>({sessionId:"same",complete:true,seedSha256,payloads,
  queryOrder:new Map(payloads.map((p,i)=>[p,{sent:i*2,received:i*2+1}]))});
const check=(a=status,b=mapping,c=query,change={})=>stepProof(
  [turn(),{...turn(a),...change},turn(b,c)],2,c,data,seedSha256);
test("earlier full status and mapping prove the same aggregate only in a bound journey",()=>{
  assert.equal(check(),true);
  for(const change of [{sessionId:"other"},{seedSha256:"other"},{seedSha256:null},{complete:false}])
    assert.equal(check(status,mapping,query,change),false);
  assert.equal(stepProof([turn(),turn(status),turn(query,mapping)],2,query,data,seedSha256),false);
  const concurrent=turn(mapping,query);
  concurrent.queryOrder.get(mapping).received=3;
  assert.equal(stepProof([turn(),turn(status),concurrent],2,query,data,seedSha256),false);
});
test("mixed returns, duplicates, incomplete or filtered status do not prove equivalence",()=>{
  for(const rows of [[["否",60,60]],[["是",60,59]],[["是",60,60],["否",1,1]],[]])
    assert.equal(check({...status,rows,totalRows:rows.length}),false);
  assert.equal(check({...status,sql:status.sql.replace("WHERE ","WHERE "+R+".returned = '是' AND ")}),false);
  assert.equal(check({...status,connectionId:"other"}),false);
});
test("names alone, ambiguous mappings and borrowed numeric cells do not prove the split",()=>{
  for(const rows of [mapping.rows.slice(1),mapping.rows.with(1,mapping.rows[0]),
      mapping.rows.map(([region])=>[region,"same",1]),mapping.rows.map(([r,m])=>[r,m,2])])
    assert.equal(check(status,{...mapping,rows,totalRows:rows.length}),false);
  for(const bad of [{sql:query.sql.replace(".order_id = ",".row_id = ")},
    {rows:query.rows.with(0,query.rows[1])},{rows:query.rows.map(([m,s,n,p])=>[m,s+1,n,p])},
    {rows:query.rows.map(([m,s,n,p])=>[m,s,n+1,p])},{totalRows:1}])
    assert.equal(check(status,mapping,{...query,...bad}),false);
});
