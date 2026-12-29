// Audit the five unmodified PR cases using fixed queries against the owner seed.
// Neither answers nor SQL from the host are ever executed or written to evidence.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

export const digest = data => createHash("sha256").update(data).digest("hex");
const orders = "FROM superstore_orders o";
const people = "LEFT JOIN superstore_people p ON p.region=o.region";
const returns = "LEFT JOIN superstore_returns r ON r.order_id=o.order_id";
const nov = "WHERE o.order_date>='2025-11-01' AND o.order_date<'2025-12-01'";
const dec = "WHERE o.order_date>='2025-12-01' AND o.order_date<'2026-01-01'";
const sales = "ROUND(SUM(o.sales),4) AS sales";
const queries = {
  full: "SELECT COUNT(DISTINCT o.order_id) AS orders, "+sales+" "+orders,
  nov: "SELECT "+sales+" "+orders+" "+nov,
  dec: "SELECT "+sales+" "+orders+" "+dec,
  region: "SELECT o.region, "+sales+", ROUND(SUM(o.profit),4) AS profit, ROUND(SUM(o.profit)/SUM(o.sales),8) AS margin "+orders+" "+nov+" GROUP BY o.region ORDER BY o.region",
  join: "SELECT o.region, p.regional_manager AS manager, "+sales+" "+orders+" "+people+" GROUP BY o.region,p.regional_manager ORDER BY o.region",
  returned: "SELECT "+sales+" "+orders+" "+returns+" WHERE r.returned IS NOT NULL",
  path: "SELECT o.region,p.regional_manager AS manager, "+sales+" "+orders+" "+people+" "+returns+" WHERE r.returned IS NOT NULL GROUP BY o.region,p.regional_manager ORDER BY o.region"
};
export function independentTruth(seed) {
  const sql = readFileSync(seed,"utf8");
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(sql.replaceAll(" ON UPDATE CURRENT_TIMESTAMP", ""));
    return {
      seedSha256: digest(sql), queriesSha256: digest(JSON.stringify(queries)),
      data:Object.fromEntries(Object.entries(queries).map(([key, query])=>[key,db.prepare(query).all()]))
    };
  } finally { db.close(); }
}

// MySQL runs only this constant batch inside the demo database. Match by key,
// including every group and preserving multiplicity. Its locale may sort regions differently.
export const readOnlySql = "START TRANSACTION READ ONLY;\n"+
  Object.values(queries).join(";\n")+";\nROLLBACK;\n";
export function verifySnapshot(data, stdout) {
  const lines=stdout.trimEnd().split(/\r?\n/);
  for(const field of Object.keys(queries)){
    const expected=data[field];
    const observed=lines.splice(0,expected.length).map(line=>line.split("\t"));
    for(const row of expected){
      const values=Object.values(row);
      const at=observed.findIndex(list=>list.length===values.length&&values.every((value,i)=>
        typeof value==="number" ? /^-?\d+(?:\.\d+)?$/.test(list[i]) && Math.abs(Number(list[i])-value)<1e-8 : list[i]===value));
      if(at<0)return false;
      observed.splice(at,1);
    }
  }
  return lines.length===0;
}

function numberIn(text, expected, percent=false){
  const cleaned=text.replaceAll("**","").replace(/(?<=\d),(?=\d{3}(?:[,.]|\D|$))/g,"");
  for(const m of cleaned.matchAll(/(?<![.\d+−-])([-−+]?\d+(?:\.\d+)?)([％%]?)(?![\d万亿%％])/gu)){
    if(Boolean(m[2])!==percent)continue;
    const places=m[1].split(".")[1]?.length??0;
    if(!Number.isInteger(expected)&&places<2)continue;
    if(cleaned.slice(m.index+m[0].length).match(/^\.\d/))continue;
    const n=Number(m[1].replace("−","-"));
    const tol=0.5*10**(-places)+1e-8;
    if(Math.abs(n-expected)<=tol)return true;
  }
  return false;
}
function table(answer, expected, {manager=false, margin=false}={}){
  const lines=answer.split(/\r?\n/);
  return expected.every(row=>lines.some(line=>line.includes(row.region)&&
    !expected.some(other=>other!==row&&(line.includes(other.region)||(manager&&line.includes(other.manager))))&&
    (!manager||line.includes(row.manager))&&
    (margin ? numberIn(line,row.margin*100,true) : numberIn(line,row.sales))));
}

const normalized=sql=>String(sql??"").toLowerCase().replace(/[\s\x60]/g,"");
const sumSales="sum(superstore_orders.sales)";
function usable(p) {
  return p?.connectionId==="demo-mysql"&&typeof p.sql==="string"&&
    Array.isArray(p.headers)&&Array.isArray(p.rows)&&p.rows.length>0&&
    p.rows.every(row=>Array.isArray(row)&&row.length===p.headers.length)&&
    (p.totalRows===undefined||p.totalRows===p.rows.length);
}
function metric(p,expr) {
  // Bind a numeric cell to its KTX expression via the emitted column alias,
  // so a matching value in a different dimension/measure cannot satisfy it.
  const sql=normalized(p.sql);
  return p.headers.findIndex(header=>{
    const alias=normalized(header);
    return /^[\p{L}\p{N}_]+$/u.test(alias)&&[",","from"].some(end=>sql.includes(expr+"as"+alias+end));
  });
}
function projection(p, expected, {month,region=false,manager=false,margin=false,returned=false,orders=false}={}){
  const sql=normalized(p.sql).replaceAll("dataforai.","");
  if(!sql.startsWith("select")||/;|\/\*|--|unionselect/.test(sql))return false;
  // KTX may select people as the anchor and join orders in reverse. Check
  // both declared edges and the exact set of tables, independent of order.
  const sources=[...sql.matchAll(/(?:from|join)(superstore_\w+?)(?=as|on|leftjoin|innerjoin|where|groupby|limit|$)/g)].map(m=>m[1]);
  if(!sources.includes("superstore_orders")||sources.length!==1+Number(manager)+Number(returned))return false;
  if(!month&&sql.includes("order_date"))return false;
  if(month){
    const end=month==="11"?"2025-12-01":"2026-01-01";
    const last=month==="11"?"2025-11-30":"2025-12-31";
    if(!sql.includes("order_date>='2025-"+month+"-01'")||
        !(sql.includes("order_date<'"+end+"'")||sql.includes("order_date<='"+last+"'")))return false;
  }
  const returnsJoin=/superstore_orders\.order_id=superstore_returns\.order_id|superstore_returns\.order_id=superstore_orders\.order_id/;
  const managerJoin=/superstore_orders\.region=superstore_people\.region|superstore_people\.region=superstore_orders\.region/;
  if(returned && !(returnsJoin.test(sql)&&sources.includes("superstore_returns")&&
    /superstore_returns\.returned(?:='是'|in\('是'\)|isnotnull)/.test(sql)))return false;
  if(manager && !(managerJoin.test(sql)&&sources.includes("superstore_people")))return false;
  if(region&&!sql.includes("groupby"))return false;
  if((!manager&&sql.includes("superstore_people"))||(!returned&&sql.includes("superstore_returns")))return false;
  if(p.rows.length!==expected.length)return false;
  const iRegion=p.headers.indexOf("region"), iManager=p.headers.indexOf("regional_manager");
  const iSales=metric(p,sumSales), iProfit=metric(p,"sum(superstore_orders.profit)");
  const countAt=["count(distinctsuperstore_orders.order_id)","count(superstore_orders.order_id)","count(*)"]
    .map(expr=>metric(p,expr)).filter(i=>i!==-1);
  const matches=(value,n)=>value!=null&&Number.isFinite(Number(value))&&Math.abs(Number(value)-n)<1e-6;
  return expected.every(truth=>p.rows.some(row=>
    (!region||row[iRegion]===truth.region)&&(!manager||row[iManager]===truth.manager)&&
    matches(row[iSales],truth.sales)&&(!orders||countAt.some(i=>matches(row[i],truth.orders)))&&
    (!margin||matches(row[iProfit],truth.profit)||matches(row[metric(p,"sum(superstore_orders.profit)/"+sumSales)],truth.margin))));
}

// Separate content failures from missing execution evidence. The same-session
// chain includes the entire order -> return -> manager path in its final turn.
export function grade(id, turns, truth) {
  const failures=[], absent=[];
  const check=(index,key,answerMatches,queryMatches)=>{
    const turn=turns[index];
    if(!turn?.answer){absent.push(key+"_missing_answer");return;}
    if(!answerMatches(turn.answer))failures.push(key+"_answer");
    if(queryMatches&&!turn.payloads.filter(usable).some(queryMatches))failures.push(key+"_query");
  };
  const amount=rows=>s=>numberIn(s,rows[0].sales);
  const full=truth.full[0];
  const total=p=>projection(p,truth.full);
  const november=()=>check(0,"november",amount(truth.nov),p=>projection(p,truth.nov,{month:"11"}));
  switch(id){
    case "QB-BIZ-01":
      check(0,"total",s=>amount(truth.full)(s)&&numberIn(s,full.orders),
        p=>projection(p,truth.full,{orders:true}));
      break;
    case "QB-FOLLOW-01": {
      november();
      check(1,"december",amount(truth.dec),p=>projection(p,truth.dec,{month:"12"}));
      const change=(truth.dec[0].sales/truth.nov[0].sales-1)*100;
      check(2,"mom",s=>/环比|上月/.test(s)&&(numberIn(s,change,true)||
        (change<0&&s.split(/[\n，。；]/).some(line=>/(下降|减少|降低|下滑|下跌|降幅|跌幅)/.test(line)&&numberIn(line,-change,true)))));
      break;
    }
    case "QB-FOLLOW-02":
      november();
      check(1,"region",s=>table(s,truth.region),p=>projection(p,truth.region,{month:"11",region:true}));
      check(2,"margin",s=>table(s,truth.region,{margin:true}),
        p=>projection(p,truth.region,{month:"11",region:true,margin:true}));
      break;
    case "QB-FOLLOW-03":
      check(0,"sales",amount(truth.full),total);
      check(1,"returns",s=>s.includes("退货")&&amount(truth.returned)(s),p=>projection(p,truth.returned,{returned:true}));
      check(2,"return_manager",s=>s.includes("退货")&&table(s,truth.path,{manager:true}),
        p=>projection(p,truth.path,{region:true,manager:true,returned:true}));
      break;
    case "QB-JOIN-01":
      check(0,"manager",s=>table(s,truth.join,{manager:true}),
        p=>projection(p,truth.join,{region:true,manager:true}));
      break;
    default:absent.push("unsupported_reference");
  }
  return {outcome:failures.length?"FAIL":absent.length?"BLOCKED":"matched",failures,absent};
}
