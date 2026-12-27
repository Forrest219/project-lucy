import test from "node:test";
import assert from "node:assert/strict";
import {activeQuery,owner,signedMoM} from "./mip-agent-active-segment.mjs";

const truth=owner().data;
const order="superstore_orders",people="superstore_people",returns="superstore_returns";
const sales="SUM(CASE WHEN superstore_orders.is_deleted=0 THEN superstore_orders.sales END)";
const count="COUNT(DISTINCT CASE WHEN superstore_orders.is_deleted=0 THEN superstore_orders.order_id END)";
const profit="SUM(CASE WHEN superstore_orders.is_deleted=0 THEN superstore_orders.profit END)";
const declarations={
  region:order+".region",regional_manager:people+".regional_manager",returned:returns+".returned",
  total_sales:sales,order_count:count,profit_margin:profit+"/NULLIF("+sales+",0)"
};
function sample(key,headers,query){
  const sql="SELECT "+headers.map(k=>declarations[k]+" AS "+k).join(", ")+" FROM "+query;
  const rows=truth[key].map(t=>headers.map(k=>t[k]));
  return {connectionId:"demo-mysql",sql,headers,rows};
}
const peopleJoin=" LEFT JOIN superstore_people ON superstore_people.region=superstore_orders.region";
const returnsJoin=" LEFT JOIN superstore_returns ON superstore_orders.order_id=superstore_returns.order_id";
const month=" WHERE superstore_orders.order_date>='2025-11-01' AND superstore_orders.order_date<'2025-12-01'";
const base=sample("total",["order_count","total_sales"],order);
const reg=sample("margin",["region","profit_margin","total_sales","order_count"],order+month+" GROUP BY region");
const all=sample("return_manager",["region","regional_manager","returned","total_sales","order_count"],
  order+peopleJoin+returnsJoin+" GROUP BY region,regional_manager,returned");
const checks=[
  ["total",base,[p=>p.sql=p.sql.replace("DISTINCT",""),p=>p.sql=p.sql.replaceAll("is_deleted=0","is_deleted=1"),
    p=>p.sql=p.sql.replace("sales END","profit END"),p=>p.sql=p.sql.replace("SUM(","1+SUM("),p=>p.rows[0].reverse(),p=>p.connectionId="other"]],
  ["margin",reg,[p=>p.sql=p.sql.replace("2025-11","2025-10"),p=>p.sql=p.sql.replace("SUM(","AVG("),
    p=>p.rows[1][1]*=-1,p=>p.rows[2]=p.rows[0],p=>p.rows.pop()]],
  ["return_manager",all,[p=>p.sql=p.sql.replace(returnsJoin,""),p=>p.sql=p.sql.replace(peopleJoin,""),
    p=>p.sql=p.sql.replace("superstore_returns.order_id","superstore_returns.id"),
    p=>p.rows.find(r=>r[2]===null)[2]="是",p=>p.rows[0][1]="other",p=>p.rows[0][4]++,p=>p.rows.pop()]]
];
for(const [key,p,mutations]of checks){
  test(key+" requires every independent result, the correct active segment and declared edges",()=>{
    assert.equal(activeQuery(p,key,truth),true);
    for(const mutate of mutations){
      const copy=structuredClone(p);
      mutate(copy);
      assert.equal(activeQuery(copy,key,truth),false);
    }
  });
}

test("signed change must use sales context, the correct sign and meet both numeric tolerances",()=>{
  assert.ok(signedMoM("环比销售 -30.1%",100,69.91));
  assert.equal(signedMoM("环比销售 30.1%",100,69.91),false);
  assert.equal(signedMoM("环比销售 -30.1%",100,69.94),false);
  assert.equal(signedMoM("环比销售上升 -30.1%",100,69.91),false);
  assert.equal(signedMoM("销售 -30.1%",100,69.91),false);
});

test("active return subset requires all managers, an explicit subset or return anchor, and both join edges",()=>{
  const filtered=truth.return_manager.filter(row=>row.returned==="是");
  const p=sample("return_manager",["regional_manager","total_sales","order_count"],
    order+peopleJoin+returnsJoin+" WHERE superstore_returns.returned='是' GROUP BY regional_manager");
  p.rows=filtered.map(row=>p.headers.map(key=>row[key]));
  p.headers=["regional_manager","returned_sales","returned_orders"];
  p.sql=p.sql.replace("AS total_sales","AS returned_sales").replace("AS order_count","AS returned_orders");
  const check=x=>activeQuery(x,"return_manager",truth);
  assert.ok(check(p));
  const noFilter=p.sql.replace(" WHERE superstore_returns.returned='是'","");
  assert.ok(check({...p,sql:p.sql.replace("superstore_returns.returned='是'","superstore_returns.is_deleted=0")}));
  const anchored=noFilter.replace(order+peopleJoin+returnsJoin,
    returns+" LEFT JOIN superstore_orders ON superstore_returns.order_id=superstore_orders.order_id"+peopleJoin);
  assert.ok(check({...p,sql:anchored}));
  for(const mutate of [p=>p.rows.pop(),p=>p.rows[0][2]++,p=>p.rows[0][1]++,p=>p.rows[0]=p.rows[1],
    p=>p.sql=noFilter,p=>p.sql=p.sql.replace(peopleJoin,""),p=>p.sql=p.sql.replace(returnsJoin,""),
    p=>p.headers.reverse(),p=>p.sql=p.sql.replace("returned_sales","unknown")]){
    const copy=structuredClone(p);
    mutate(copy);
    assert.equal(check(copy),false);
  }
});

test("extra projected distinct lines must agree with the independent fixture",()=>{
  const p=sample("returns",["returned","total_sales","order_count"],
    order+returnsJoin+" WHERE superstore_returns.returned='是' GROUP BY returned");
  p.headers.push("lines");
  p.rows[0].push(truth.returns[0].line_count);
  p.sql=p.sql.replace(" FROM ",", "+count.replace(".order_id",".row_id")+" AS lines FROM ");
  assert.ok(activeQuery(p,"returns",truth));
  p.rows[0][3]++;
  assert.equal(activeQuery(p,"returns",truth),false);
});
