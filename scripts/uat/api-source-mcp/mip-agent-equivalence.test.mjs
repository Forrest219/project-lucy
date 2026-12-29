import test from "node:test";
import assert from "node:assert/strict";
import {owner} from "./mip-agent-active-segment.mjs";
import {independentTruth} from "./mip-agent-oracle.mjs";
import {managerTable,monthPair} from "./mip-agent-equivalence.mjs";

const truth=independentTruth("examples/docker-demo/mysql/01-init.sql").data;
const data=owner().data;
const sales="SUM(CASE WHEN superstore_orders.is_deleted = 0 THEN superstore_orders.sales END)";
const count="COUNT(DISTINCT CASE WHEN superstore_orders.is_deleted = 0 THEN superstore_orders.order_id END)";
const bucket="DATE(DATE_FORMAT(superstore_orders.order_date, '%Y-%m-01'))";
const series={
  connectionId:"demo-mysql",headers:["order_date_month","total_sales","order_count"],totalRows:2,
  sql:`SELECT ${bucket} AS order_date_month, ${sales} AS total_sales, ${count} AS order_count
    FROM dataforai.superstore_orders AS superstore_orders
    WHERE superstore_orders.order_date >= '2025-11-01' AND superstore_orders.order_date < '2026-01-01'
    GROUP BY ${bucket} ORDER BY 1 LIMIT 100`,
  rows:[data.november[0],data.december[0]].map((r,i)=>[
    `2025-${11+i}-01T00:00:00.000Z`,String(r.total_sales),r.order_count])
};

test("two complete active months with a unique key and exact measures only",()=>{
  assert.equal(monthPair(series,data,truth),true);
  for(const change of [
    p=>p.connectionId="other",p=>p.totalRows++,p=>p.headers.reverse(),p=>p.rows.pop(),
    p=>p.rows.push(p.rows[1]),p=>p.rows[0][0]=p.rows[1][0],p=>p.rows.reverse(),
    p=>p.rows[1][1]=p.rows[0][1],p=>p.rows[1][1]=null,p=>p.rows[0][2]++,p=>p.rows[1][2]++,
    p=>p.sql=p.sql.replace("2025-11","2025-10"),p=>p.sql=p.sql.replace("< ","<= "),
    p=>p.sql=p.sql.replaceAll("%Y","%y"),p=>p.sql=p.sql.replace("DISTINCT ",""),
    p=>p.sql=p.sql.replace("sales END","profit END"),p=>p.sql=p.sql.replace("is_deleted = 0","is_deleted = 1"),
    p=>p.sql=p.sql.replace("GROUP BY","AND 1=0 GROUP BY"),p=>p.sql=p.sql.replace("100","1"),
    p=>p.sql+="; SELECT 1",p=>p.sql+=" --"
  ]){
    const copy=structuredClone(series);
    change(copy);
    assert.equal(monthPair(copy,data,truth),false);
  }
  const alternate=structuredClone(truth);
  alternate.nov[0].sales++;
  assert.equal(monthPair(series,data,alternate),false);
});

const headers=["regional_manager","returned","total_sales","order_count"];
const payload={
  connectionId:"demo-mysql",headers,
  sql:`SELECT superstore_people.regional_manager AS regional_manager, superstore_returns.returned AS returned,
    ${sales} AS total_sales, ${count} AS order_count FROM superstore_orders
    LEFT JOIN superstore_people ON superstore_people.region=superstore_orders.region
    LEFT JOIN superstore_returns ON superstore_returns.order_id=superstore_orders.order_id
    GROUP BY regional_manager,returned`,
  rows:data.return_manager.map(r=>headers.map(k=>r[k]))
};
const format=n=>n.toFixed(4);
const pairs=truth.path.map(g=>g.region+"–"+g.manager);
const fixture=[
  "|区域经理|已退货销售额|","|---|---:|",...truth.path.map(g=>"|"+g.manager+"|"+format(g.sales)+"|"),
  "|合计|"+format(truth.returned[0].sales)+"|","区域与经理："+[...pairs].reverse().join("、")
];
const answer=lines=>[{}, {}, {payloads:[structuredClone(payload)],answer:lines.join("\n")}];

test("explicit region and manager pairs can be joined to the correct money column without changing turns",()=>{
  const turns=answer(fixture),before=structuredClone(turns);
  assert.equal(managerTable(turns,data,truth),true);
  assert.equal(JSON.stringify(turns)===JSON.stringify(before),true);
  const reversed=structuredClone(fixture);
  [reversed[2],reversed[3]]=[reversed[3],reversed[2]];
  assert.equal(managerTable(answer(reversed),data,truth),true);
});

test("missing, ambiguous, mislabelled or ungrounded manager evidence remains unresolved",()=>{
  const [a,b]=truth.path;
  for(const change of [
    t=>t.pop(),t=>t.push(t.at(-1)),t=>t[7]=t[7].replace(pairs[0],pairs[1]),
    t=>t[7]=t[7].replace(pairs[0],a.region+"–"+b.manager),
    t=>t[7]="错误示例"+t[7],t=>t[7]=t[7].replace("–"," "),
    t=>t[0]=t[0].replace("已退货","未退货"),t=>t[0]=t[0].replace("区域经理","部门"),
    t=>t.splice(2,1),t=>t[2]=t[3],t=>t[2]=t[2].replace(format(a.sales),format(b.sales)),
    t=>t[2]=t[2].replace(format(a.sales),format(a.sales)+"%"),t=>t[2]=t[2].replace(format(a.sales),"-1"),
    t=>t[6]="|合计|0|",t=>t[6]="|合计|0|"+format(truth.returned[0].sales)+"|",
    t=>t.push("其他对应："+a.region+"–"+b.manager)
  ]){
    const copy=[...fixture];
    change(copy);
    assert.equal(managerTable(answer(copy),data,truth),false);
  }
  for(const change of [
    t=>t[2].payloads=[],t=>t[2].payloads[0].sql=payload.sql.replace("superstore_returns.order_id","other.id"),
    t=>t[2].payloads[0].rows[0][2]++,t=>t[2].payloads[0].rows.pop()
  ]){
    const turns=answer(fixture);
    change(turns);
    assert.equal(managerTable(turns,data,truth),false);
  }
});
