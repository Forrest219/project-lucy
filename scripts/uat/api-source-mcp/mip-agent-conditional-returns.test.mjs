import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { conditionalReference, conditionalReturns } from "./mip-agent-conditional-returns.mjs";

const seed=readFileSync(new URL("./mip-mixed-returns.sql",import.meta.url),"utf8");
const truth={returned:[{sales:71}],path:[{region:"A",manager:"X",sales:21},{region:"B",manager:"Y",sales:50}]};
const fields=`SUM(CASE WHEN superstore_orders.is_deleted = 0 THEN superstore_orders.sales END) AS total_sales,
  SUM(CASE WHEN superstore_orders.is_deleted = 0 THEN CASE WHEN superstore_returns.returned = '是' AND superstore_returns.is_deleted = 0 THEN superstore_orders.sales END END) AS returned_order_sales,
  SUM(CASE WHEN superstore_orders.is_deleted = 0 THEN CASE WHEN superstore_returns.returned = '是' AND superstore_returns.is_deleted = 0 THEN NULL ELSE superstore_orders.sales END END) AS net_sales,
  COUNT(DISTINCT CASE WHEN superstore_orders.is_deleted = 0 THEN CASE WHEN superstore_returns.returned = '是' AND superstore_returns.is_deleted = 0 THEN superstore_orders.order_id END END) AS returned_order_count`;
const compiled = grouped => "SELECT "+(grouped ? "superstore_orders.region AS region, superstore_people.regional_manager AS regional_manager, " : "")+
  fields+" FROM dataforai.superstore_orders AS superstore_orders"+
  (grouped ? " LEFT JOIN dataforai.superstore_people AS superstore_people ON superstore_orders.region = superstore_people.region" : "")+
  " LEFT JOIN dataforai.superstore_returns AS superstore_returns ON superstore_orders.order_id = superstore_returns.order_id"+
  (grouped ? " GROUP BY superstore_orders.region, superstore_people.regional_manager ORDER BY 1, 2" : "")+" LIMIT 100";
function fixture(t){
  const db=new DatabaseSync(":memory:");
  t.after(()=>db.close());
  db.exec(seed);
  return db;
}
// Only test-owned SQL constants are executed.
function result(db,grouped){
  const sql=compiled(grouped);
  const rows=db.prepare(sql.replaceAll("dataforai.","")).all();
  return {sql,connectionId:"demo-mysql",headers:Object.keys(rows[0]),rows:rows.map(Object.values),totalRows:rows.length};
}
test("mixed status, deleted and unmatched keys, multiple lines and manager splits",t=>{
  const db=fixture(t),ref=conditionalReference(db);
  assert.deepEqual(result(db,false).rows,[[161,71,90,2]]);
  assert.deepEqual(result(db,true).rows,[["A","X",71,21,50,1],["B","Y",90,50,40,1]]);
  for(const group of [false,true]){
    const p=result(db,group);
    assert.ok(conditionalReturns(p,ref,truth,group));
    for(const [before,after] of [
      ["superstore_returns.returned = '是'","NOT superstore_returns.order_id IS NULL"],
      ["'是'","'否'"],["superstore_returns.is_deleted = 0","1 = 1"],
      ["superstore_orders.is_deleted = 0","1 = 1"],["COUNT(DISTINCT","COUNT("],
      ["LEFT JOIN","JOIN"],[" LIMIT 100"," LIMIT 100;"],[" LIMIT 100"," WHERE 1 = 1 LIMIT 100"]
    ]) assert.equal(conditionalReturns({...p,sql:p.sql.replaceAll(before,after)},ref,truth,group),false,before);
    assert.equal(conditionalReturns({...p,headers:p.headers.toReversed()},ref,truth,group),false);
    assert.equal(conditionalReturns({...p,connectionId:"other"},ref,truth,group),false);
    assert.equal(conditionalReturns({...p,totalRows:0},ref,truth,group),false);
    for(let i=0;i<p.headers.length;i++){
      const changed=structuredClone(p);
      changed.rows[0][i]=i<2&&group ? "Z" : changed.rows[0][i]+0.01;
      assert.equal(conditionalReturns(changed,ref,truth,group),false,p.headers[i]);
    }
  }
  const p=result(db,true);
  assert.equal(conditionalReturns({...p,rows:[p.rows[1],p.rows[1]]},ref,truth,true),false);
  const shadow=compiled(false).replaceAll("dataforai.","").replaceAll("superstore_returns.returned = '是'","NOT superstore_returns.order_id IS NULL");
  assert.equal(db.prepare(shadow).get().returned_order_sales,91);
});
test("an extra return event cannot inflate the reference or justify a raw join",t=>{
  const db=fixture(t),p=result(db,false);
  db.exec("INSERT INTO superstore_returns VALUES (1,'是',0)");
  const ref=conditionalReference(db);
  assert.equal(ref.total[0].returned_order_sales,71);
  assert.equal(ref.total[0].returned_order_count,2);
  assert.equal(result(db,false).rows[0][1],92);
  assert.equal(conditionalReturns(p,ref,truth,false),false);
});
test("ambiguous, missing or deleted manager mappings do not prove a split",t=>{
  const db=fixture(t),p=result(db,true);
  for(const edit of ["INSERT INTO superstore_people VALUES ('B','Z',0)",
    "DELETE FROM superstore_people WHERE region='B'","UPDATE superstore_people SET is_deleted=1 WHERE region='B'"]){
    db.exec("SAVEPOINT scope;"+edit);
    assert.equal(conditionalReturns(p,conditionalReference(db),truth,true),false);
    db.exec("ROLLBACK TO scope; RELEASE scope");
  }
});
test("same-name managers in two regions retain separate affirmative totals",t=>{
  const db=fixture(t);
  db.exec("UPDATE superstore_people SET regional_manager='X'");
  const ref=conditionalReference(db),p=result(db,true);
  const expected={...truth,path:truth.path.map(r=>({...r,manager:"X"}))};
  assert.deepEqual(p.rows,[["A","X",71,21,50,1],["B","X",90,50,40,1]]);
  assert.ok(conditionalReturns(p,ref,expected,true));
  const merged={...p,sql:p.sql.replace("GROUP BY superstore_orders.region, ","GROUP BY "),
    rows:[["A","X",161,71,90,2]],totalRows:1};
  assert.equal(conditionalReturns(merged,ref,expected,true),false);
});
