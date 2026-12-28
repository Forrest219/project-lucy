// Follow-up audit for the fixed active_rows segment only. This never modifies a replay.
import {conditionalReference} from "./mip-agent-conditional-returns.mjs";
import {returnReference} from "./mip-agent-return-proof.mjs";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {isDeepStrictEqual as same} from "node:util";
import {evaluate} from "./mip-agent-replay.mjs";
import {digest} from "./mip-agent-oracle.mjs";
import {salesChangeFragments,roundedChange} from "./mip-agent-supplement.mjs";
import {schemaFixtureFingerprint} from "./mip-schema-fixture.mjs";

const metrics="ROUND(SUM(o.sales),4) AS total_sales,COUNT(DISTINCT o.order_id) AS order_count,ROUND(SUM(o.profit),4) AS total_profit,ROUND(SUM(o.profit)/NULLIF(SUM(o.sales),0),8) AS profit_margin";
const orders=" FROM superstore_orders o";
const people=" LEFT JOIN superstore_people p ON o.region=p.region";
const returns=" LEFT JOIN superstore_returns r ON o.order_id=r.order_id";
const active=" WHERE o.is_deleted=0";
const nov=" AND o.order_date>='2025-11-01' AND o.order_date<'2025-12-01'";
const dec=" AND o.order_date>='2025-12-01' AND o.order_date<'2026-01-01'";
const manager="o.region,p.regional_manager";
const queries={
  total:"SELECT "+metrics+orders+active,
  november:"SELECT "+metrics+orders+active+nov,
  december:"SELECT "+metrics+orders+active+dec,
  region:"SELECT o.region,"+metrics+orders+active+nov+" GROUP BY o.region",
  manager:"SELECT "+manager+","+metrics+orders+people+active+" GROUP BY "+manager,
  returns:"SELECT r.returned,COUNT(DISTINCT o.row_id) AS line_count,"+metrics+orders+returns+active+" AND r.returned='是' GROUP BY r.returned",
  return_manager:"SELECT "+manager+",r.returned,"+metrics+orders+people+returns+active+" GROUP BY "+manager+",r.returned"
};

export function owner(){
  const sql=readFileSync("examples/docker-demo/mysql/01-init.sql","utf8");
  const db=new DatabaseSync(":memory:");
  try{
    db.exec(sql.replaceAll(" ON UPDATE CURRENT_TIMESTAMP",""));
    const data=Object.fromEntries(Object.entries(queries).map(([key,q])=>[key,db.prepare(q).all()]));
    const counts=Object.values(data).map(rows=>rows.length);
    // The owner fixture is one-to-one between managers and regions. This
    // is required before accepting manager-only return status projections.
    const unique=new Set(data.manager.map(r=>r.regional_manager)).size===data.manager.length;
    if(!same(counts,[1,1,1,4,4,1,8])||!unique)throw Error("owner_scope_changed");
    const statuses=db.prepare("SELECT DISTINCT returned,is_deleted FROM superstore_returns").all();
    if(statuses.length!==1||statuses[0].returned!=="是"||statuses[0].is_deleted!==0)throw Error("return_scope_changed");
    data.returnReference=returnReference(db);
    data.conditionalReturns=conditionalReference(db);
    data.margin=data.region;
    data.sales=data.total;
    return {seedSha256:digest(sql),activeQueriesSha256:digest(JSON.stringify(queries)),counts,data};
  }finally{db.close();}
}

const expr={
  line_count:"count(distinctcasewhensuperstore_orders.is_deleted=0thensuperstore_orders.row_idend)",
  total_sales:"sum(casewhensuperstore_orders.is_deleted=0thensuperstore_orders.salesend)",
  total_profit:"sum(casewhensuperstore_orders.is_deleted=0thensuperstore_orders.profitend)",
  order_count:"count(distinctcasewhensuperstore_orders.is_deleted=0thensuperstore_orders.order_idend)"
};
expr.profit_margin=expr.total_profit+"/nullif("+expr.total_sales+",0)";
const matches=(n,v)=>v!=null&&/^-?\d+(?:\.\d+)?$/.test(String(v))&&Math.abs(Number(v)-n)<1e-7;
export function activeQuery(p,key,truth) {
  let expected=truth[key];
  const {headers:h,rows}=p;
  if(p.connectionId!=="demo-mysql"||!Array.isArray(h)||new Set(h).size!==h.length||
    !Array.isArray(rows)||p.totalRows!==undefined&&p.totalRows!==rows.length||
    rows.some(r=>!Array.isArray(r)||r.length!==h.length))return false;
  const s=String(p.sql).replace(/[\s\x60]/g,"").toLowerCase().replaceAll("dataforai.","");
  if(!s.startsWith("select")||/;|--|union|\/\*|\(select/.test(s))return false;
  const people=key==="manager"||key==="return_manager";
  const returns=key==="returns"||key==="return_manager";
  const sources=[...s.matchAll(/(?:from|join)(superstore_\w+?)(?=as|on|leftjoin|innerjoin|where|groupby|limit|$)/g)].map(m=>m[1]);
  const tables=["superstore_orders",...people?["superstore_people"]:[],...returns?["superstore_returns"]:[]];
  if(!same(sources.sort(),tables.sort()))return false;
  if(people&&(!h.includes("regional_manager")||!s.includes("superstore_people.regional_managerasregional_manager")||
    !/superstore_orders\.region=superstore_people\.region|superstore_people\.region=superstore_orders\.region/.test(s)))return false;
  if(returns&&(
    !/superstore_orders\.order_id=superstore_returns\.order_id|superstore_returns\.order_id=superstore_orders\.order_id/.test(s)))return false;
  const onlyReturned=key==="return_manager"&&rows.length===truth.manager.length;
  if(onlyReturned){
    // Either start with the return relation or explicitly require a matching
    // return. A WHERE on the right side of a LEFT JOIN excludes NULL rows.
    if(!s.includes("fromsuperstore_returns")&&
      !/where[^;]*(?:superstore_returns\.returned='是'|superstore_returns\.is_deleted=0)/.test(s))return false;
    expected=expected.filter(r=>r.returned==="是");
  }
  if(rows.length!==expected.length)return false;
  if(returns&&(!onlyReturned&&!h.includes("returned")||
    h.includes("returned")&&!s.includes("superstore_returns.returnedasreturned")))return false;
  if((returns||people||key==="region"||key==="margin")&&!s.includes("groupby"))return false;
  if(["manager","region","margin"].includes(key)&&!h.includes("region"))return false;
  if(h.includes("region")&&!/superstore_(people|orders)\.regionasregion/.test(s))return false;
  const month=key==="december"?"12":["november","region","margin"].includes(key)?"11":null;
  if(month){
    const last=month==="11"?"2025-11-30":"2025-12-31";
    const end=month==="11"?"2025-12-01":"2026-01-01";
    if(!s.includes("order_date>='2025-"+month+"-01'")||
      !(s.includes("order_date<='"+last+"'")||s.includes("order_date<'"+end+"'")))return false;
  }else if(s.includes("order_date"))return false;
  // Names may be aliased. Match the full projected expression first,
  // then bind the cells to the independent reference by metric.
  const keys=h.map(header=>{
    if(["region","regional_manager","returned","order_date_month"].includes(header))return header;
    if(typeof header!=="string"||!/^[_\p{L}\p{N}]+$/u.test(header))return undefined;
    return Object.keys(expr).find(k=>["select",","].some(start=>[",","from"].some(end=>
      s.includes(start+expr[k]+"as"+header.toLowerCase()+end))));
  });
  if(keys.includes(undefined)||new Set(keys).size!==keys.length||!keys.includes("total_sales")||
    key==="total"&&!keys.includes("order_count")||key==="margin"&&!keys.includes("profit_margin"))return false;
  const remaining=[...rows];
  for(const target of expected){
    const i=remaining.findIndex(row=>keys.every((key,j)=>{
      if(key==="order_date_month")return month!=null&&row[j]==="2025-"+month+"-01T00:00:00.000Z";
      if(!Object.hasOwn(target,key))return false;
      return typeof target[key]==="number"?matches(target[key],row[j]):row[j]===target[key];
    }));
    if(i<0)return false;
    remaining.splice(i,1);
  }
  return !remaining.length;
}

export function signedMoM(text,nov,dec){
  const change=(dec/nov-1)*100;
  return salesChangeFragments(text).some(line=>/销售|环比/.test(line)&&!/上升|增加|上浮|上涨/.test(line)&&
    [...line.matchAll(/(?<![.\d])[-−](\d+\.\d)[%％]/g)].some(m=>
       Math.abs(-Number(m[1])-change)<=Math.min(0.05,Math.max(0.01,Math.abs(change)*0.0005))));
}
const plans={"QB-BIZ-01":["total"],"QB-FOLLOW-01":["november","december","mom"],
  "QB-FOLLOW-02":["november","region","margin"],"QB-FOLLOW-03":["sales","returns","return_manager"],
  "QB-JOIN-01":["manager"]};
function inspect(){
  const prior=readFileSync(process.argv[4],"utf8");
  const {data,...metadata}=owner(),samples=[];
  const report=evaluate(({scenarioId,sample,questionRef},turns,discovery,verdict)=>{
    const equivalents=[];
    for(const [i,key] of plans[questionRef].entries()){
      if(key==="mom"){
        const nov=data.november[0].total_sales,dec=data.december[0].total_sales;
        if(verdict.failures.includes("mom_answer")&&
          (roundedChange(turns[i].answer,nov,dec)||signedMoM(turns[i].answer,nov,dec)))equivalents.push("mom_answer");
      }else if(verdict.failures.includes(key+"_query")&&turns[i].payloads.some(p=>activeQuery(p,key,data))){
        equivalents.push(key+"_query");
      }
    }
    const unresolved=verdict.failures.filter(k=>!equivalents.includes(k)).concat(verdict.absent);
    samples.push({scenarioId,sample,original:verdict.outcome,equivalents,unresolved});
  });
  if(!same(report,JSON.parse(prior))||report.seedSha256!==metadata.seedSha256||
    report.fixtureDigest!==schemaFixtureFingerprint||samples.length!==15)throw Error("cannot_bind_prior");
  return {scope:"active_rows_supplement_only",...metadata,fixtureDigest:report.fixtureDigest,
    candidate:report.candidate,originalStatus:report.status,originalReplaySha256:digest(prior),samples};
}

if(process.argv[1]===fileURLToPath(import.meta.url))try{
  console.log(JSON.stringify(inspect(),null,2));
}catch{
  console.error(JSON.stringify({status:"BLOCKED",reason:"cannot_bind_active_rows"}));
  process.exitCode=2;
}

// Only the canonical November projection can omit the separate sales column.
// Keep the same active-row expressions and per-cell precision as activeQuery.
export function activeMarginOnly(p,truth){
  if(p.connectionId!=="demo-mysql"||!same(p.headers,["region","profit_margin"])||
      p.rows.length!==truth.region.length||p.totalRows!==p.rows.length)return false;
  const sql=p.sql.replace(/[\s\x60]/g,"").toLowerCase();
  const projection="selectsuperstore_orders.regionasregion,"+expr.profit_margin+"asprofit_margin"+
    "fromdataforai.superstore_ordersassuperstore_orderswheresuperstore_orders.order_date>='2025-11-01'"+
    "andsuperstore_orders.order_date<'2025-12-01'groupbysuperstore_orders.region";
  return [projection,projection+"orderbyprofit_margindesclimit100"].includes(sql)&&
    truth.region.every(r=>p.rows.some(row=>row.length===2&&row[0]===r.region&&matches(r.profit_margin,row[1])));
}
