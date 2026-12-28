// Sidecar to a preserved replay. It can confirm equivalent representations,
// but never changes any sample outcome, timing or original failure.
import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { fileURLToPath } from "node:url";
import { digest } from "./mip-agent-oracle.mjs";
import { evaluate } from "./mip-agent-replay.mjs";

// A short-form percentage has to belong to the same sales statement. When
// months are rows, only calendarChange can bind the percentage to its column.
// Preserve the original comma-level matching inside eligible statements.
export function salesChangeFragments(answer){
  // A multi-metric sales arrow must pass the full dated comparison.
  if(/[→←]/.test(answer)&&/销售额/.test(answer))return [];
  if(!/环比|上月/.test(answer)||/^\s*\|\s*(?:\*\*)?(?:月份|\d{4}-\d{2})(?:\*\*)?\s*\|/m.test(answer))return [];
  // A new named metric ends the current statement, but commas inside
  // "sales amount, absolute decrease, rate" do not change its subject.
  const candidates=answer.split(/[。；;\n]|，(?=\s*\**(?:订单数|订单量|客单价|平均|单均|每单|利润|销售额))/).filter(statement=>{
    if(!/[%％]/.test(statement)||/同比|并未|不是|并非|没有|预计|可能|示例/.test(statement))return false;
    if(/订单数|订单量|客单价|每单|单均|平均|利润|退货|数量|占比/.test(statement))return false;
    const dates=[...statement.matchAll(/(?:(\d{4})\s*年\s*)?(\d{1,2})\s*月/g)];
    if(dates.some(([,year])=>year&&year!=="2025")||dates.length>2)return false;
    if(dates.length===1&&dates[0][2]!=="12")return false;
    if(dates.length===2){
      const [[m0,m1]]=[[dates[0][2],dates[1][2]]];
      const before=statement.slice(0,dates[0].index);
      const between=statement.slice(dates[0].index+dates[0][0].length,dates[1].index);
      const decVsNov=m0==="12"&&m1==="11"&&/(?:较|相比|比)/.test(between)&&!/(?:与|和|同|跟)\s*$/.test(before);
      const novToDec=m0==="11"&&m1==="12"&&(!/(?:较|相比|比)/.test(between)||/(?:与|和|同|跟|按上月|较|相比|比)/.test(before));
      if(!decVsNov&&!novToDec)return false;
    }
    if([...statement.matchAll(/\b\d{4}-\d{2}\b/g)].some(([month])=>month!=="2025-12"))return false;
    if(/上升|增加|增长|涨幅|提高|上浮|上涨/.test(statement)&&(/[-−]\d+\.\d[%％]/.test(statement)||/下降|减少|下跌|下降幅度|跌幅|降幅|下滑|降低/.test(statement)))return false;
    return /销售/.test(statement)||/^\s*环比/.test(statement);
  });
  if(candidates.length!==1||candidates[0].match(/[%％]/g).length!==1)return [];
  return candidates[0].split("，");
}

// P1-54 §4 QB-FOLLOW-01 requires the independently computed change and
// direction. Require both rounding to the displayed precision and the
// checkTurnOracle numeric tolerance. One decimal only, as a percentage.
export function roundedChange(answer,nov,dec) {
  const change=(dec/nov-1)*100;
  if(!Number.isFinite(change))return false;
  return salesChangeFragments(answer).some(line=>{
    const down=/(下降|减少|下跌|下降幅度|跌幅|降幅|下滑|降低)/.test(line);
    const up=/(上升|增加|增长|涨幅|提高)/.test(line);
    if(down===up||down!==(change<0))return false;
    return [...line.matchAll(/(?<![.\d+−-])(\d+\.\d)[%％]/g)].some(m=>{
      const delta=Math.abs(Number(m[1])-Math.abs(change));
      return delta<=Math.min(0.05,Math.max(0.01,Math.abs(change)*0.0005));
    });
  });
}

// P1-54 §4 QB-FOLLOW-01/02 require the correct month. Accept one exact
// target row of an order-month series, no duplicate or missing target key.
// The original answer and the other turns are still checked separately.
export function monthRow(payload,month,expected) {
  const {sql,headers,rows,totalRows,connectionId}=payload;
  if(connectionId!=="demo-mysql"||!Array.isArray(rows)||!Array.isArray(headers)||
    rows.length<2||totalRows!==undefined&&totalRows!==rows.length)return false;
  const query=String(sql).replace(/[\s\x60]/g,"").toLowerCase();
  if(!query.includes("date_format(superstore_orders.order_date,'%y-%m-01')")||
    !query.includes("asorder_date_month")||!query.includes("groupby")||
    !/from(?:dataforai\.)?superstore_orders/.test(query)||/;|--|join|union|\/\*/.test(query))return false;
  const key=headers.indexOf("order_date_month");
  const metric=headers.findIndex(header=>typeof header==="string"&&/^[\p{L}\p{N}_]+$/u.test(header)&&
    [",","from"].some(end=>query.includes("sum(superstore_orders.sales)as"+header.toLowerCase()+end)));
  if(key<0||metric<0||key===metric)return false;
  const seen=new Set();
  let matched=false;
  for(const row of rows){
    if(!Array.isArray(row)||row.length!==headers.length||seen.has(row[key])||
      !/^\d{4}-(?:0[1-9]|1[0-2])-01T00:00:00\.000Z$/.test(row[key]))return false;
    seen.add(row[key]);
    if(row[key]===month+"-01T00:00:00.000Z"){
      matched=row[metric]!=null&&Math.abs(Number(row[metric])-expected)<1e-6;
    }
  }
  return matched;
}

// Direct margin projection and grouping by return status are both valid
// forms of the owner queries. Match every group, including non-returns.
function checkedSql(p){
  if(p.connectionId!=="demo-mysql"||!Array.isArray(p.headers)||!Array.isArray(p.rows)||
    p.totalRows!==undefined&&p.totalRows!==p.rows.length||
    !p.rows.every(r=>Array.isArray(r)&&r.length===p.headers.length))return "";
  const sql=String(p.sql).replace(/[\s\x60]/g,"").toLowerCase().replaceAll("dataforai.","");
  return sql.includes("groupby")&&!/;|--|union|\/\*/.test(sql)?sql:"";
}
const equalNumber=(a,b)=>a!=null&&Math.abs(Number(a)-b)<1e-6;
export function directMargin(p,truth) {
  const sql=checkedSql(p);
  if(!sql.includes("fromsuperstore_orders")||sql.includes("join")||
    !sql.includes("order_date>='2025-11-01'")||
    !(sql.includes("order_date<='2025-11-30'")||sql.includes("order_date<'2025-12-01'"))||
    !sql.includes("superstore_orders.regionasregion")||
    !sql.includes("sum(superstore_orders.profit)/nullif(sum(superstore_orders.sales),0)asprofit_margin"))return false;
  const region=p.headers.indexOf("region"),margin=p.headers.indexOf("profit_margin");
  return p.rows.length===truth.region.length&&truth.region.every(t=>
    p.rows.some(r=>r[region]===t.region&&equalNumber(r[margin],t.margin)));
}

export function returnGroups(p,truth,byManager) {
  const sql=checkedSql(p);
  if(!sql.includes("superstore_returns.returnedasreturned")||!sql.includes("joinsuperstore_orders")||
    !/superstore_returns\.order_id=superstore_orders\.order_id|superstore_orders\.order_id=superstore_returns\.order_id/.test(sql))return false;
  const sales=p.headers.findIndex(h=>typeof h==="string"&&/^[\p{L}\p{N}_]+$/u.test(h)&&
    [",","from"].some(end=>sql.includes("sum(superstore_orders.sales)as"+h.toLowerCase()+end)));
  const returned=p.headers.indexOf("returned"),manager=p.headers.indexOf("regional_manager");
  if(!byManager)return sql.includes("fromsuperstore_returns")&&!sql.includes("superstore_people")&&
    p.rows.length===1&&p.rows[0][returned]==="是"&&equalNumber(p.rows[0][sales],truth.returned[0].sales);
  if(!sql.includes("fromsuperstore_people")||!sql.includes("joinsuperstore_returns")||
    !sql.includes("superstore_people.regional_managerasregional_manager")||
    !/superstore_people\.region=superstore_orders\.region|superstore_orders\.region=superstore_people\.region/.test(sql))return false;
  // Only this seed has one distinct manager per region. If that changes,
  // a manager-only dimension no longer suffices to reconstruct the groups.
  if(new Set(truth.join.map(t=>t.manager)).size!==truth.join.length||p.rows.length!==2*truth.join.length)return false;
  return truth.join.every(all=>{
    const subset=truth.path.find(r=>r.region===all.region&&r.manager===all.manager);
    return subset&&[["是",subset.sales],[null,all.sales-subset.sales]].every(([state,total])=>
      p.rows.some(r=>r[manager]===all.manager&&r[returned]===state&&equalNumber(r[sales],total)));
  });
}

function run() {
  const prior=readFileSync(process.argv[4],"utf8");
  const samples=[];
  const report=evaluate(({scenarioId,sample,questionRef},turns,discovery,verdict,truth)=>{
    const equivalents=[];
    if(questionRef==="QB-FOLLOW-01"&&verdict.failures.includes("mom_answer")&&
      roundedChange(turns[2].answer,truth.nov[0].sales,truth.dec[0].sales))equivalents.push("mom_one_decimal");
    if(["QB-FOLLOW-01","QB-FOLLOW-02"].includes(questionRef)&&verdict.failures.includes("november_query")&&
      turns[0].payloads.some(p=>monthRow(p,"2025-11",truth.nov[0].sales)))equivalents.push("november_grouped_row");
    if(questionRef==="QB-FOLLOW-01"&&verdict.failures.includes("december_query")&&
      turns[1].payloads.some(p=>monthRow(p,"2025-12",truth.dec[0].sales)))equivalents.push("december_grouped_row");
    if(questionRef==="QB-FOLLOW-02"&&verdict.failures.includes("margin_query")&&
      turns[2].payloads.some(p=>directMargin(p,truth)))equivalents.push("direct_margin");
    if(questionRef==="QB-FOLLOW-03"&&verdict.failures.includes("returns_query")&&
      turns[1].payloads.some(p=>returnGroups(p,truth,false)))equivalents.push("returned_group");
    if(questionRef==="QB-FOLLOW-03"&&verdict.failures.includes("return_manager_query")&&
      turns[2].payloads.some(p=>returnGroups(p,truth,true)))equivalents.push("manager_return_groups");
    samples.push({scenarioId,sample,discovery,equivalents});
  },process.argv[5]);
  if(!isDeepStrictEqual(report,JSON.parse(prior))||samples.length!==15)throw Error("prior_mismatch");
  return {scope:"diagnostic_only",originalReplaySha256:digest(prior),originalStatus:report.status,samples};
}
if(process.argv[1]===fileURLToPath(import.meta.url))try{
  console.log(JSON.stringify(run(),null,2));
}catch{
  console.error(JSON.stringify({status:"BLOCKED",reason:"cannot_bind_prior"}));
  process.exitCode=2;
}
