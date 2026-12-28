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

// Month rows need both the column binding and the time axis: a rate under
// "订单数" or in an earlier month cannot substantiate the December sales claim.
const currency=new RegExp("^[¥￥]?("+money+")$");
const comparison=new RegExp(
  "^(?:按上月[（(](?:2025年)?11月[）)]比较|与(?:2025年)?11月相比)[，,]"+
  "(?:2025年)?12月(?:的)?销售额为[¥￥]?("+money+")"+
  "[，,](?:下降|减少|下滑|下跌)[¥￥]?("+money+")[，,](?:降幅|跌幅)为(-\\d+\\.\\d)[%％]$"
);
// A separate dated headline and a dated amount/rate clause may corroborate
// a monthly table without a rate column. Never borrow an adjacent metric's rate.
const salesHeadline=/^(?:2025年)?12月相比(?:2025年)?11月[：:]销售额环比下降(\d+\.\d)[%％]$/;
const salesDetail=new RegExp("^(?:2025年)?12月较(?:2025年)?11月[：:]销售额减少("+money+")[（(]下降("+String.raw`\d+\.\d`+")[%％][）)]$");
function datedSalesSummary(lines,header,separator,rows,nov,dec){
  if(!same(header.slice(0,2),["月份","销售额"])||new Set(header).size!==header.length||
    !header.slice(2).every(h=>["订单数","客单价","利润"].includes(h))||
    !separator.every(v=>/^:?-+:?$/.test(v))||![separator,...rows].every(row=>row.length===header.length)||
    !same(rows.map(r=>r[0]),["2025-10","2025-11","2025-12"]))return false;
  if(![nov,dec].every((value,i)=>{
    const parsed=currency.exec(rows[i+1][1]);
    return parsed&&matches(parsed[1],value,0.005);
  }))return false;

  let headline,detail;
  for(const line of lines.filter(l=>!l.includes("|"))){
    const prose=line.replaceAll("**","").replace(/^[-*] +/,"").replace(/\s/g,"");
    if(!prose)continue;
    const title=salesHeadline.exec(prose);
    if(title){
      if(headline)return false;
      headline=title[1];
      continue;
    }
    for(const clause of prose.split(/[。；;！!？?]/)){
      if(!clause)continue;
      const claim=salesDetail.exec(clause);
      if(claim){
        if(detail||!matches(claim[1],nov-dec,0.005))return false;
        detail=claim[2];
        continue;
      }
      // A separate comparison for the preceding interval has no bearing
      // on December. Never ignore a second target-period sales assertion.
      if(/^11月较10月[：:]销售额增长\d+\.\d[%％](?:，订单数增长\d+\.\d[%％])?$/.test(clause))continue;
      // A month number alone is not a competing sales value. Percentages
      // attributed to profit before a comma must not attach to later prose.
      if(/环比|同比|降幅|跌幅/.test(clause))return false;
      if(clause.includes("销售额")){
        const metric=clause.slice(clause.indexOf("销售额"));
        if(/[\d%％]|上升|上涨|增长|增加|并未|未降|持平|没有|不降/.test(metric))return false;
        if(/[\d.]+[%％][^，,：:]*销售额/.test(clause))return false;
      }
    }
  }
  return !!headline&&detail===headline&&matches("-"+headline,(dec/nov-1)*100,0.05);
}

function monthlySalesChange(lines,header,separator,rows,nov,dec){
  const prefix=["月份","销售额","环比变化"];
  if(!same(header.slice(0,3),prefix)||new Set(header).size!==header.length||
    !header.slice(3).every(name=>["订单数","客单价"].includes(name))||
    !separator.every(v=>/^:?-+:?$/.test(v))||
    ![separator,...rows].every(row=>row.length===header.length))return false;
  const months=rows.map(row=>row[0]);
  if(!same(months.slice(-2),["2025-11","2025-12"])||
    months.some((m,i)=>!/^\d{4}-(?:0[1-9]|1[0-2])$/.test(m)||i>0&&m<=months[i-1]))return false;
  const before=currency.exec(rows.at(-2)[1]),after=currency.exec(rows.at(-1)[1]);
  const rate=/^(-\d+\.\d)[%％]$/.exec(rows.at(-1)[2]);
  if(!before||!after||!rate||!matches(before[1],nov,0.005)||!matches(after[1],dec,0.005)||
    !matches(rate[1],(dec/nov-1)*100,0.05))return false;

  // Keep clause boundaries. Verify the amounts between the metric and its
  // percentage instead of joining unrelated fragments after stripping commas.
  const statements=lines.filter(l=>!l.includes("|")).join("\n").replaceAll("**","")
    .replaceAll("−","-").split(/[。；;\n]/).map(s=>s.replace(/\s/g,""))
    .filter(s=>s.includes("销售额")&&/[%％]/.test(s));
  if(statements.length!==1)return false;
  const claim=comparison.exec(statements[0]);
  return !!claim&&matches(claim[1],dec,0.005)&&matches(claim[2],nov-dec,0.005)&&claim[3]===rate[1];
}

// Multi-metric lists carry two separate sales claims. Neither a percentage
// from a neighbouring metric nor the headline alone proves the comparison.
const arrowTitle=/^(?:和|与)上月[（(]2025年11月[）)]相比[，,](?:2025年)?12月销售额(?:下滑|下降)约?(\d+\.\d)[%％][，,]具体对比如下[：:]$/;
const arrowSales=new RegExp("^销售额[：:]("+money+")→("+money+")[，,]减少("+money+")[（(](-\\d+\\.\\d)[%％][）)]$");
const arrowDecline=new RegExp("^销售额[：:]("+money+")→("+money+")[，,]减少("+money+")[，,]下降约?(\\d+\\.\\d)[%％]$");
function arrowComparison(lines,nov,dec){
  const [heading,...body]=lines.filter(Boolean).map(line=>line.replaceAll("**","")
    .replace(/^[-*] +/,"").replace(/\s/g,"").replaceAll("−","-"));
  const title=arrowTitle.exec(heading);
  if(!title&&!/^2025年12月环比(?:2025年)?11月呈双降[：:]$/.test(heading))return false;
  const seen=new Set();
  let sales;
  for(const line of body){
    const row=(title?arrowSales:arrowDecline).exec(line);
    if(row){
      if(sales)return false;
      sales=row;
      continue;
    }
    const sibling=/^(订单数|(?:平均)?客单价(?:[（(]销售额\/订单数[）)])?)[：:][\d,.]+→[\d,.]+[单元]?(?:[，,]减少[\d,.]+[单元]?)?(?:[（(]-\d+\.\d[%％][）)]|[，,]下降约?\d+\.\d[%％])$/.exec(line);
    if(sibling){
      const key=sibling[1]==="订单数"?"orders":"unit";
      if(seen.has(key))return false;
      seen.add(key);
      continue;
    }
    const context=line.replace(/^(?:可见|因此)?销售额(?:下滑|下降)(?=(?:既)?来自|源于)/,"");
    // Non-numeric context and data completeness caveats cannot supply
    // evidence. Reject additional sales, date, direction or rate claims.
    if(/销售|环比|同比|→|[%％]|增加|增长|上涨|上升|持平|没有|并未|不降|反之|错误|不对|更正|有误|反转|撤回|不成立/.test(context)||
      /\d/.test(line.replace(/12月数据/g,"")))return false;
  }
  return !!sales&&seen.size>0&&(!title||sales[4]==="-"+title[1])&&matches(sales[1],nov,0.005)&&
    matches(sales[2],dec,0.005)&&matches(sales[3],nov-dec,0.005)&&matches(title?sales[4]:"-"+sales[4],(dec/nov-1)*100,0.05);
}

export function calendarChange(turns,data,truth){
  if(turns.length!==3||turns.some(t=>!t?.answer||!Array.isArray(t.payloads)))return false;
  if(!["november","december"].every((key,i)=>turns[i].payloads.some(p=>activeQuery(p,key,data))))return false;
  const nov=truth.nov[0].sales,dec=truth.dec[0].sales;
  if(!(nov>dec&&dec>0)||data.november[0].total_sales!==nov||data.december[0].total_sales!==dec)return false;
  const original=grade("QB-FOLLOW-01",turns,truth);
  if(original.absent.length||!original.failures.includes("mom_answer")||
    original.failures.some(k=>!["november_query","december_query","mom_answer"].includes(k)))return false;
  const lines=turns[2].answer.split(/\r?\n/).map(l=>l.trim());
  if(!lines.some(l=>l.includes("|"))&&lines.some(l=>l.includes("→")))return arrowComparison(lines,nov,dec);
  const table=lines.filter(l=>l.includes("|"));
  if(table.length<3||table.some(l=>!l.startsWith("|")||!l.endsWith("|"))||
    !same(lines.slice(lines.indexOf(table[0]),lines.indexOf(table[0])+table.length),table))return false;
  const [header,separator,...rows]=table.map(cells);
  if(header[0]==="月份"&&header[2]!=="环比变化")return datedSalesSummary(lines,header,separator,rows,nov,dec);
  if(header[0]==="月份")return monthlySalesChange(lines,header,separator,rows,nov,dec);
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

// A change and a level ratio have different signs and denominators. Once
// both are claimed the generic one-number matcher must not override either.
const dualChange=new RegExp(
  "^2025年12月较(?:2025年)?11月[：:]\\n"+
  "环比变化量[：:]减少("+money+")\\n"+
  "环比变化率[：:]下降(\\d+\\.\\d)[%％][（(]12月销售额是11月的约?(\\d+\\.\\d)[%％][）)]\\n"+
  "对比基准[：:]11月("+money+")→12月("+money+")"+
  "(?:[（(]同一统计口径[：:]折扣后实收金额[，,]排除逻辑删除行[）)])?$"
);
export function dualRateVerdict(answer,nov,dec){
  if(!/环比变化率/.test(answer)||!(/对比基准/.test(answer)||answer.split(/[%％]/).length>2))return null;
  const lines=answer.split(/\r?\n/).map(line=>line.trim().replace(/^[-•]\s+/,"")
    .replace(/\*\*|[ \t]/g,"")).filter(Boolean);
  const match=dualChange.exec(lines.join("\n"));
  if(!match||!(nov>dec&&dec>0))return "unknown";
  const [,delta,drop,ratio,prior,current]=match;
  return matches(prior,nov,0.005)&&matches(current,dec,0.005)&&matches(delta,nov-dec,0.005)&&
    matches(drop,(1-dec/nov)*100,0.05)&&matches(ratio,dec/nov*100,0.05)&&
    Math.round(+drop*10)+Math.round(+ratio*10)===1000?"correct":"wrong";
}
