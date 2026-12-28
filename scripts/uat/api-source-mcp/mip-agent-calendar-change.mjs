// Offline QB-FOLLOW-01 sidecar. Run from the repository root with:
// node scripts/uat/api-source-mcp/mip-agent-calendar-change.mjs run progress initialReplay
// No extra credit for a bare ratio or for a correct amount in a different row.
import {readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {isDeepStrictEqual as same} from "node:util";
import {parse} from "yaml";
import {owner,activeQuery} from "./mip-agent-active-segment.mjs";
import {digest,grade} from "./mip-agent-oracle.mjs";
import {evaluate} from "./mip-agent-replay.mjs";
import {schemaFixtureFingerprint} from "./mip-schema-fixture.mjs";

const money=String.raw`(?:\d+|\d{1,3}(?:,\d{3})+)\.\d{2}`;
const amount=new RegExp("^"+money+"$");
const changeCell=new RegExp("^(-"+money+")\\s*[（(](-\\d+\\.\\d)[%％][)）]$");
const cells=line=>line.slice(1,-1).split("|").map(c=>c.trim().replace(/^\*\*([^*]+)\*\*$/,"$1").replaceAll("−","-"));
// P1-54 §4 and checkTurnOracle. The values have to meet both the displayed
// precision (cents / one decimal percent) and the independent numeric limit.
const matches=(text,n,precision)=>Math.abs(Number(text.replaceAll(",",""))-n)
  <=Math.min(precision,Math.max(0.01,Math.abs(n)*0.0005));

export function calendarChange(turns,data,truth){
  if(turns.length!==3||turns.some(t=>!t?.answer||!Array.isArray(t.payloads)))return false;
  if(!["november","december"].every((key,i)=>turns[i].payloads.some(p=>activeQuery(p,key,data))))return false;
  const nov=truth.nov[0].sales,dec=truth.dec[0].sales;
  if(!(nov>dec&&dec>0)||data.november[0].total_sales!==nov||data.december[0].total_sales!==dec)return false;
  const original=grade("QB-FOLLOW-01",turns,truth);
  if(original.absent.length||!original.failures.includes("mom_answer")||
    original.failures.some(k=>!["november_query","december_query","mom_answer"].includes(k)))return false;
  const lines=turns[2].answer.split(/\r?\n/).map(l=>l.trim());
  const table=lines.filter(l=>l.includes("|"));
  if(table.length<3||table.some(l=>!l.startsWith("|")||!l.endsWith("|"))||
    !same(lines.slice(lines.indexOf(table[0]),lines.indexOf(table[0])+table.length),table))return false;
  const [header,separator,...rows]=table.map(cells);
  if(!same(header.slice(0,3),["指标","2025-11","2025-12"])||
    !/^(?:变化|增减|变动|差异|差额|对比|增量)$/.test(header[3])||
    !separator.every(v=>/^:?-+:?$/.test(v))||![header,separator,...rows].every(row=>row.length===4))return false;
  const sales=rows.filter(r=>r[0].includes("销售额"));
  if(sales.length!==1||!/^销售额(?:\s*[（(]折扣后实收(?:金额)?[)）])?$/.test(sales[0][0]))return false;
  const [,before,after,cell]=sales[0],delta=changeCell.exec(cell);
  const percentage=(dec/nov-1)*100;
  if(!amount.test(before)||!amount.test(after)||!matches(before,nov,0.005)||!matches(after,dec,0.005)||
    !delta||!matches(delta[1],dec-nov,0.005)||!matches(delta[2],percentage,0.05))return false;

  // Require a second, explicit comparison in prose, naming both year/month
  // pairs in the correct direction, with the very same percentage.
  const narrative=lines.filter(l=>!l.includes("|")).join("\n").replaceAll("**","")
    .split(/[。；\n]/).map(s=>s.replace(/\s/g,""))
    .filter(s=>s.includes("销售额")&&/[%％]/.test(s));
  if(narrative.length!==1||/不|未|非|错|无|假|同比|上涨|上升|提高|增加|增长|预计|可能|示例|猜/.test(narrative[0]))return false;
  const match=narrative[0].match(/2025年12月[的，,：:]?销售额[较比]2025年11月(?:下降|下滑|减少|下跌|降低|回落|跌幅|降幅)[^%％]{0,18}?(?<![\d.+−-])(\d+\.\d)[%％]/);
  return !!match&&match[1]===delta[2].slice(1)&&narrative[0].match(/[%％]/g)?.length===1;
}

function inspect(){
  const prior=readFileSync(process.argv[4],"utf8");
  const source=readFileSync("examples/docker-demo/project-template/semantic-layer/demo-mysql/superstore_orders.yaml","utf8");
  const metrics=parse(source).measures.filter(m=>m.name==="total_sales");
  if(metrics.length!==1||metrics[0].expr!=="sum(sales)"||!metrics[0].description.includes("折扣后实收金额"))throw Error("scope");
  const {data,seedSha256,activeQueriesSha256}=owner(),samples=[];
  const report=evaluate(({scenarioId,sample,questionRef},turns,discovery,verdict,truth)=>{
    const equivalents=[];
    if(questionRef==="QB-FOLLOW-01"&&calendarChange(turns,data,truth))equivalents.push("mom_answer");
    samples.push({scenarioId,sample,original:verdict.outcome,equivalents});
  });
  if(!same(report,JSON.parse(prior))||report.verifiedSessions!==15||samples.length!==15||
    report.seedSha256!==seedSha256||report.fixtureDigest!==schemaFixtureFingerprint)throw Error("cannot_bind");
  return {scope:"explicit_calendar_comparison_supplement_only",candidate:report.candidate,
    fixtureDigest:report.fixtureDigest,originalReplaySha256:digest(prior),originalStatus:report.status,
    verifiedSessions:report.verifiedSessions,definitionSha256:digest(source),seedSha256,activeQueriesSha256,samples};
}

if(process.argv[1]===fileURLToPath(import.meta.url))try{
  console.log(JSON.stringify(inspect(),null,2));
}catch{
  console.error(JSON.stringify({status:"BLOCKED",reason:"cannot_bind_calendar_comparison"}));
  process.exitCode=2;
}
