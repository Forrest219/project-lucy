// Offline sidecar only. Usage from the repo root: node <script> run progress initialReplay
// Never execute host SQL, log free text, mutate turns or replace the initial replay.
import {readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {isDeepStrictEqual as same} from "node:util";
import {conditionalReturns} from "./mip-agent-conditional-returns.mjs";
import {returnProjection} from "./mip-agent-return-proof.mjs";
import {activeQuery,owner} from "./mip-agent-active-segment.mjs";
import {digest,grade} from "./mip-agent-oracle.mjs";
import {evaluate} from "./mip-agent-replay.mjs";
import {schemaFixtureFingerprint} from "./mip-schema-fixture.mjs";

// QB-FOLLOW-01. Only this exact active_rows projection, two complete months,
// ascending by month. Keep case in DATE_FORMAT (%Y and %y are different).
const bucket="DATE(DATE_FORMAT(superstore_orders.order_date, '%Y-%m-01'))";
const monthlySql=`SELECT ${bucket} AS order_date_month,
  SUM(CASE WHEN superstore_orders.is_deleted = 0 THEN superstore_orders.sales END) AS total_sales,
  COUNT(DISTINCT CASE WHEN superstore_orders.is_deleted = 0 THEN superstore_orders.order_id END) AS order_count
  FROM dataforai.superstore_orders AS superstore_orders
  WHERE superstore_orders.order_date >= '2025-11-01' AND superstore_orders.order_date < '2026-01-01'
  GROUP BY ${bucket} ORDER BY 1`;
const normalize=sql=>sql.replace(/\x60([a-z_]+)\x60/g,"$1").replace(/\s+/g," ").trim();
const exact=(value,n)=>/^-?\d+(?:\.\d+)?$/.test(String(value))&&Math.abs(Number(value)-n)<1e-7;

export function monthPair(p,data,truth){
  if(p?.connectionId!=="demo-mysql"||typeof p.sql!=="string"||
    !same(p.headers,["order_date_month","total_sales","order_count"])||
    !Array.isArray(p.rows)||p.rows.length!==2||p.totalRows!==undefined&&p.totalRows!==2)return false;
  const query=normalize(p.sql);
  const limit=query.match(/ LIMIT ([1-9]\d*)$/);
  if(!limit||!Number.isSafeInteger(Number(limit[1]))||Number(limit[1])<2||
    query.slice(0,limit.index)!==normalize(monthlySql))return false;
  return ["november","december"].every((key,i)=>{
    const row=p.rows[i],active=data[key][0],baseline=truth[i?"dec":"nov"][0];
    return Array.isArray(row)&&row.length===3&&row[0]===`2025-${11+i}-01T00:00:00.000Z`&&
      active.total_sales===baseline.sales&&exact(row[1],active.total_sales)&&exact(row[2],active.order_count);
  });
}

const cells=line=>line.slice(1,-1).split("|").map(c=>c.trim().replace(/^\*\*([^*]+)\*\*$/,"$1"));
const money=s=>/^-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(s);

// QB-FOLLOW-03. The labels and the money must all be present in the same
// answer. Never fill in a missing region from the fixture or from a tool.
// Require a unique explicit region–manager key and one exact table per turn.
export function managerTable(turns,data,truth){
  const turn=turns[2];
  if(!turn?.answer||!turn.payloads.some(p=>activeQuery(p,"return_manager",data)))return false;
  const expected=truth.path;
  if(!expected.length||new Set(expected.map(g=>g.manager)).size!==expected.length||
    new Set(expected.map(g=>g.region)).size!==expected.length||
    !expected.every(g=>data.return_manager.some(r=>r.returned==="是"&&r.region===g.region&&
      r.regional_manager===g.manager&&r.total_sales===g.sales)))return false;
  const lines=turn.answer.split(/\r?\n/).map(l=>l.trim());
  const keys=lines.filter(l=>l.includes("–")&&expected.some(g=>
    l.includes(g.region)||l.includes("–"+g.manager)||l.includes(g.manager+"–")));
  if(keys.length!==1)return false;
  const split=keys[0].lastIndexOf("：");
  const prefix=keys[0].slice(0,split);
  if(split<1||!prefix.includes("区域")||!prefix.includes("经理")||
    /不|非|错|假|未|否|无法|无效|示例|举例|可能|猜|缺失|禁止|忽略|作废|存疑|参考|模糊|仅供/.test(prefix))return false;
  const pairs=keys[0].slice(split+1).split("、").map(t=>t.split("–"));
  if(pairs.length!==expected.length||!expected.every(g=>pairs.some(p=>same(p,[g.region,g.manager]))))return false;
  const table=lines.filter(l=>l.includes("|"));
  if(table.length!==expected.length+3||!table.every(l=>l.startsWith("|")&&l.endsWith("|"))||
    !same(lines.slice(lines.indexOf(table[0]),lines.indexOf(table[0])+table.length),table))return false;
  const [headers,rule,...rows]=table.map(cells);
  if(new Set(headers).size!==headers.length||!headers.includes("区域经理")||!headers.includes("已退货销售额")||
    !rule.every(c=>/^:?-+:?$/.test(c))||![rule,...rows].every(r=>r.length===headers.length))return false;
  const who=headers.indexOf("区域经理"),amount=headers.indexOf("已退货销售额"),sum=rows.pop();
  if(sum[who]!=="合计"||!money(sum[amount])||!rows.every(r=>money(r[amount])))return false;
  const mapped=[headers[amount]];
  for(const pair of pairs){
    const matching=rows.filter(r=>r[who]===pair[1]);
    if(matching.length!==1)return false;
    mapped.push(pair.join("–")+" "+matching[0][amount]);
  }
  // Invoke the original same-line guard and numeric precision rules on just
  // the observed key/value cells. The aggregate must also pass its own guard.
  const fails=grade("QB-FOLLOW-03",[null,
    {payloads:[],answer:headers[amount]+" "+sum[amount]},
    {payloads:[],answer:mapped.join("\n")}],truth).failures;
  return !fails.includes("return_manager_answer")&&!fails.includes("returns_answer");
}

function inspect(){
  const prior=readFileSync(process.argv[4],"utf8");
  const {data,seedSha256,activeQueriesSha256}=owner(),samples=[];
  const report=evaluate(({scenarioId,sample,questionRef},turns,discovery,verdict,truth)=>{
    const equivalents=[];
    if(!verdict.absent.length&&questionRef==="QB-FOLLOW-01"&&verdict.failures.includes("december_query")&&
      !verdict.failures.includes("december_answer")&&turns[1].payloads.some(p=>monthPair(p,data,truth))){
      equivalents.push("december_query");
    }
    if(!verdict.absent.length&&questionRef==="QB-FOLLOW-03"&&verdict.failures.includes("return_manager_answer")&&
      managerTable(turns,data,truth))equivalents.push("return_manager_answer");
    if(!verdict.absent.length&&questionRef==="QB-FOLLOW-03"&&verdict.failures.includes("returns_query")&&
      !verdict.failures.includes("returns_answer")&&turns[1].payloads.some(p=>returnProjection(p,data,truth)))
      equivalents.push("returns_query");
    if(!verdict.absent.length&&questionRef==="QB-FOLLOW-03"){
      for(const [i,key] of [[1,"returns"],[2,"return_manager"]]){
        if(verdict.failures.includes(key+"_query")&&!verdict.failures.includes(key+"_answer")&&
          !equivalents.includes(key+"_query")&&turns[i].payloads.some(p=>
            conditionalReturns(p,data.conditionalReturns,truth,i===2)))equivalents.push(key+"_query");
      }
    }
    samples.push({scenarioId,sample,original:verdict.outcome,equivalents});
  });
  if(!same(report,JSON.parse(prior))||report.verifiedSessions!==15||samples.length!==15||
    report.seedSha256!==seedSha256||report.fixtureDigest!==schemaFixtureFingerprint)throw Error("cannot_bind");
  const {candidate,fixtureDigest,agentSha256,progressSha256,questionBankSha256,scenarioSha256,queriesSha256}=report;
  return {scope:"month_pair_manager_table_and_return_projection_supplement_only",candidate,fixtureDigest,
    originalReplaySha256:digest(prior),originalStatus:report.status,verifiedSessions:report.verifiedSessions,
    seedSha256,queriesSha256,activeQueriesSha256,agentSha256,progressSha256,questionBankSha256,scenarioSha256,samples};
}

if(process.argv[1]===fileURLToPath(import.meta.url))try{
  console.log(JSON.stringify(inspect(),null,2));
}catch{
  console.error(JSON.stringify({status:"BLOCKED",reason:"cannot_bind_equivalence"}));
  process.exitCode=2;
}
