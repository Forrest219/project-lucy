import test from "node:test";
import assert from "node:assert/strict";
import {owner} from "./mip-agent-active-segment.mjs";
import {DatabaseSync} from "node:sqlite";
import {returnReference,returnProjection} from "./mip-agent-return-proof.mjs";
import {grade,independentTruth} from "./mip-agent-oracle.mjs";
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

// Two fixed compiler shapes. Expected values always come from the independent seed.
const ref=data.returnReference;
const grouped={
  connectionId:"demo-mysql",headers:["returned", "is_deleted", "total_sales", "order_count"],totalRows:1,
  sql:`SELECT superstore_returns.returned AS returned, superstore_returns.is_deleted AS is_deleted, SUM(CASE WHEN
    superstore_orders.is_deleted = 0 THEN superstore_orders.sales END) AS total_sales, COUNT(DISTINCT CASE
    WHEN superstore_orders.is_deleted = 0 THEN superstore_orders.order_id END) AS order_count FROM
    dataforai.superstore_returns AS superstore_returns LEFT JOIN dataforai.superstore_orders AS
    superstore_orders ON superstore_returns.order_id = superstore_orders.order_id GROUP BY
    superstore_returns.returned, superstore_returns.is_deleted ORDER BY 1, 2 LIMIT 100`,
  rows:[["是",0,ref.sales,ref.orders]]
};
const cte={
  connectionId:"demo-mysql",headers:["returned", "total_sales", "order_count", "returned_order_count"],totalRows:1,
  sql:`WITH superstore_orders_agg AS (SELECT superstore_returns.returned AS returned, SUM(CASE WHEN
    superstore_orders.is_deleted = 0 THEN superstore_orders.sales END) AS total_sales, COUNT(DISTINCT CASE
    WHEN superstore_orders.is_deleted = 0 THEN superstore_orders.order_id END) AS order_count FROM
    dataforai.superstore_orders AS superstore_orders JOIN dataforai.superstore_returns AS superstore_returns
    ON superstore_returns.order_id = superstore_orders.order_id GROUP BY superstore_returns.returned),
    superstore_returns_agg AS (SELECT superstore_returns.returned AS returned, COUNT(DISTINCT
    superstore_returns.order_id) AS returned_order_count FROM dataforai.superstore_returns AS
    superstore_returns GROUP BY superstore_returns.returned) SELECT COALESCE(superstore_orders_agg.returned,
    superstore_returns_agg.returned) AS returned, superstore_orders_agg.total_sales,
    superstore_orders_agg.order_count, superstore_returns_agg.returned_order_count FROM
    superstore_orders_agg LEFT JOIN superstore_returns_agg ON superstore_orders_agg.returned =
    superstore_returns_agg.returned UNION ALL SELECT COALESCE(superstore_orders_agg.returned,
    superstore_returns_agg.returned) AS returned, superstore_orders_agg.total_sales,
    superstore_orders_agg.order_count, superstore_returns_agg.returned_order_count FROM
    superstore_orders_agg RIGHT JOIN superstore_returns_agg ON superstore_orders_agg.returned =
    superstore_returns_agg.returned WHERE NOT EXISTS(SELECT 1 FROM superstore_orders_agg WHERE
    superstore_orders_agg.returned = superstore_returns_agg.returned) ORDER BY 1 LIMIT 100`,
  rows:[["是",ref.sales,ref.orders,ref.orders]]
};

test("only complete active return groups and both exact CTE arms match the seed",()=>{
  for(const p of [grouped,cte]){
    assert.equal(returnProjection(p,data,truth),true);
    for(const mutate of [
      x=>x.connectionId="other",x=>x.totalRows++,x=>x.rows.push(x.rows[0]),x=>x.headers.reverse(),
      x=>x.rows[0][0]="否",x=>x.rows[0][1]++,x=>x.rows[0][2]++,x=>x.rows[0][3]++,
      x=>x.rows[0][3]=[ref.orders],x=>x.rows[0].pop(),x=>x.sql+="; SELECT 1",x=>x.sql+=" --"
    ]){
      const copy=structuredClone(p);
      mutate(copy);
      assert.equal(returnProjection(copy,data,truth),false);
    }
    const sql=p.sql.replace(/\s+/g," ");
    const mutations=[
      ["superstore_returns.order_id =","superstore_returns.id ="],
      ["is_deleted = 0","is_deleted = 1"],["COUNT(DISTINCT","COUNT("],
      ["SUM(CASE WHEN superstore_orders.is_deleted = 0 THEN superstore_orders.sales END)","SUM(superstore_orders.sales)"],
      ["GROUP BY","WHERE 0 GROUP BY"],["LIMIT 100","LIMIT 0"],
      ...p===cte ? [["UNION ALL","UNION"],["WHERE NOT EXISTS","WHERE EXISTS"],
        ["RIGHT JOIN","LEFT JOIN"],["COUNT(DISTINCT superstore_returns.order_id)","COUNT(*)"],
        ["= superstore_returns_agg.returned","= superstore_returns_agg.returned_order_count"]] :
        [[", superstore_returns.is_deleted ORDER BY"," ORDER BY"]]
    ];
    for(const [from,to] of mutations){
      const changed=sql.replace(from,to);
      assert.notEqual(changed,sql);
      assert.equal(returnProjection({...p,sql:changed},data,truth),false,from);
    }
    const alternate=structuredClone(truth);
    alternate.returned[0].sales*=2;
    assert.equal(returnProjection(p,data,alternate),false);
  }
});

test("duplicate, deleted, unmatched or mixed return records cannot certify the single status projection",()=>{
  const db=new DatabaseSync(":memory:");
  try{
    db.exec(`CREATE TABLE superstore_orders(order_id,sales,is_deleted);
      CREATE TABLE superstore_returns(order_id,returned,is_deleted);
      INSERT INTO superstore_orders VALUES(1,10,0),(2,20,0);
      INSERT INTO superstore_returns VALUES(1,'是',0),(2,'是',0)`);
    assert.equal(returnReference(db).sales,30);
    for(const sql of ["INSERT INTO superstore_returns VALUES(1,'是',0)",
      "UPDATE superstore_returns SET returned='否' WHERE order_id=1",
      "UPDATE superstore_returns SET is_deleted=1 WHERE order_id=1",
      "UPDATE superstore_orders SET is_deleted=1 WHERE order_id=2",
      "INSERT INTO superstore_returns VALUES(3,'是',0)"]){
      db.exec("BEGIN;"+sql);
      assert.throws(()=>returnReference(db),/return_keys_or_status_changed/);
      db.exec("ROLLBACK");
    }
  }finally{db.close();}
});

test("a manager name alone cannot identify two regions, even with matching sales",()=>{
  const alt=structuredClone(truth);
  alt.path[1].manager=alt.path[0].manager;
  const missing=alt.path.map(g=>g.manager+" "+format(g.sales)).join("\n");
  const turns=answer(["退货",missing]);
  assert.equal(managerTable(turns,data,alt),false);
  assert.ok(grade("QB-FOLLOW-03",turns,alt).failures.includes("return_manager_answer"));
});
