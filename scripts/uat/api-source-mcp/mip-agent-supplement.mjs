// Sidecar to a preserved replay. It can confirm equivalent representations,
// but never changes any sample outcome, timing or original failure.
import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { fileURLToPath } from "node:url";
import { digest } from "./mip-agent-oracle.mjs";
import { evaluate } from "./mip-agent-replay.mjs";

// P1-54 §4 QB-FOLLOW-01 requires the independently computed change and
// direction. Require both rounding to the displayed precision and the
// checkTurnOracle numeric tolerance. One decimal only, as a percentage.
export function roundedChange(answer,nov,dec) {
  const change=(dec/nov-1)*100;
  if(!Number.isFinite(change)||!/(环比|上月)/.test(answer))return false;
  return answer.split(/[，。；\n]/).some(line=>{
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
