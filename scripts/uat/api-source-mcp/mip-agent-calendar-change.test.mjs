import test from "node:test";
import assert from "node:assert/strict";
import {roundedChange} from "./mip-agent-supplement.mjs";
import {owner,signedMoM} from "./mip-agent-active-segment.mjs";
import {independentTruth} from "./mip-agent-oracle.mjs";
import {calendarChange} from "./mip-agent-calendar-change.mjs";

const data=owner().data;
const truth=independentTruth("examples/docker-demo/mysql/01-init.sql").data;
const nov=truth.nov[0].sales,dec=truth.dec[0].sales;
const pct=((dec/nov-1)*100).toFixed(1),delta=(dec-nov).toFixed(2);
const fmt=v=>v.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2});
const monthly=(n,start,end)=>({
  answer:fmt(n),payloads:[{
    connectionId:"demo-mysql",headers:["total_sales"],rows:[[n]],
    sql:`SELECT SUM(CASE WHEN superstore_orders.is_deleted=0 THEN superstore_orders.sales END) AS total_sales
      FROM superstore_orders WHERE superstore_orders.order_date>='${start}' AND superstore_orders.order_date<'${end}'`
  }]
});
const make=()=>[
  monthly(nov,"2025-11-01","2025-12-01"),monthly(dec,"2025-12-01","2026-01-01"),
  {payloads:[],answer:[
    "|指标|2025-11|2025-12|变化|","|---|---:|---:|---:|",
    `|销售额|${fmt(nov)}|${fmt(dec)}|**${delta} (${pct}%)**|`,
    "",`2025 年 12 月的销售额比 2025 年 11 月下降 ${pct.slice(1)}%。`
  ].join("\n")}
];

test("requires amounts, signed difference and rate, plus the same dated comparison in prose",()=>{
  const turns=make(),before=structuredClone(turns);
  assert.equal(calendarChange(turns,data,truth),true);
  assert.equal(JSON.stringify(turns)===JSON.stringify(before),true);
  turns[2].answer=turns[2].answer.replace("销售额|","销售额（折扣后实收）|").replace(pct,pct.replace("-","−"));
  assert.equal(calendarChange(turns,data,truth),true);
});

test("does not accept reversed dates, conflicting direction, approximations or unrelated metrics",()=>{
  for(const [from,to] of [
    ["2025-11|2025-12","2025-12|2025-11"],["2025-11","2024-11"],["变化","同比"],
    ["销售额|","退货销售额|"],["销售额|","销售额（折扣前）|"],[fmt(nov),fmt(dec)],[fmt(dec),fmt(nov)],
    [delta,delta.slice(1)],[delta,(Number(delta)+0.01).toFixed(2)],[pct,pct.slice(1)],
    [pct,(Number(pct)+0.1).toFixed(1)],[pct+"%",pct],["下降","上升"],["下降","并未下降"],
    ["下降",""],["12 月","11 月"],["11 月","10 月"],["2025 年","2024 年"],
    [pct.slice(1)+"%。","0.0%。"],["%)**","%)**|"],["销售额|","销售额（万元）|"]
  ]){
    const t=make();
    const altered=t[2].answer.replace(from,to);
    assert.equal(altered!==t[2].answer,true);
    t[2].answer=altered;
    assert.equal(calendarChange(t,data,truth),false);
  }
  for(const mutate of [
    t=>t[2].answer=t[2].answer.split("\n").slice(0,3).join("\n"),
    t=>t[2].answer+="\n"+t[2].answer.split("\n").at(-1),
    t=>t[2].answer=t[2].answer.replace("\n\n","\n"+t[2].answer.split("\n")[2]+"\n\n")
  ]){
    const turns=make();
    mutate(turns);
    assert.equal(calendarChange(turns,data,truth),false);
  }
});

test("no credit if either earlier turn lacks a matching monthly execution and amount",()=>{
  for(const index of [0,1])for(const mutate of [
    t=>t.answer="0.00",t=>t.payloads=[],t=>t.payloads[0].rows[0][0]++,
    t=>t.payloads[0].sql=t.payloads[0].sql.replace("is_deleted=0","is_deleted=1"),
    t=>t.payloads[0].connectionId="other"
  ]){
    const turns=make();
    mutate(turns[index]);
    assert.equal(calendarChange(turns,data,truth),false);
  }
});

// The host can orient its comparison by month instead of by metric. Keep the
// other rates in the answer: a global search for the expected percent is unsafe.
const byMonth=()=>{
  const turns=make();
  turns[2].answer=[
    `按上月（11 月）比较，**12 月销售额为 ¥${fmt(dec)}，下降 ¥${fmt(nov-dec)}，降幅为 ${pct}%**；订单数降幅为 -18.5%。`,
    "",
    "| 月份 | 销售额 | 环比变化 | 订单数 | 客单价 |",
    "| --- | --- | --- | --- | --- |",
    "| 2025-10 | ¥1,000.00 | — | 10 | ¥100.00 |",
    `| 2025-11 | ¥${fmt(nov)} | +17.3% | 27 | ¥1,000.00 |`,
    `| 2025-12 | ¥${fmt(dec)} | ${pct}% | 22 | ¥900.00 |`,
    "", "订单数减少（-18.5%）和客单价走低（-16.7%）。"
  ].join("\n");
  return turns;
};

test("month rows bind the sales header, target months, delta and signed rate across commas",()=>{
  const turns=byMonth(),before=structuredClone(turns);
  assert.equal(calendarChange(turns,data,truth),true);
  assert.deepEqual(turns,before);
  turns[2].answer=turns[2].answer.replaceAll("-"+pct.slice(1)+"%","−"+pct.slice(1)+"％")
    .replaceAll("，",", ").replaceAll("¥","￥").replace("按上月（11 月）比较","与2025年11月相比");
  assert.equal(calendarChange(turns,data,truth),true);
});

test("month rows cannot borrow rates from another metric, month, direction or invalid query",()=>{
  const original=byMonth()[2].answer;
  for(const [from,to] of [
    ["11 月","10 月"],["12 月","11 月"],["上月","去年同期"],["按上月","不按上月"],
    ["12 月销售额","12 月订单数"],["下降","上升"],["下降","并未下降"],["降幅为","涨幅为"],
    [fmt(dec),fmt(nov)],[fmt(nov-dec),fmt(nov-dec+0.01)],
    [pct+"%",pct.slice(1)+"%"],[pct+"%","+"+pct.slice(1)+"%"],
    [pct+"%","-18.5%"],["销售额 | 环比变化","订单数 | 环比变化"],
    ["环比变化","订单数环比"],["环比变化","同比变化"],["2025-11","2024-11"],
    ["2025-12","2025-11"],["2025-10","2025-12"],["2025-12","2026-12"],
    ["¥"+fmt(nov)+" |","¥"+fmt(nov+0.01)+" |"],["¥"+fmt(dec)+" |","¥"+fmt(nov)+" |"],
    [pct+"% | 22","-18.5% | 22"],[pct+"% | 22","+"+pct.slice(1)+"% | 22"],
    ["订单数降幅为","销售额降幅为"],["订单数减少","12 月销售额上升"],
    ["| 订单数 |","| 环比变化 |"],["| 22 |","| 22 | 42 |"]
  ]){
    const turns=byMonth();
    turns[2].answer=original.replace(from,to);
    assert.notEqual(turns[2].answer,original,from);
    assert.equal(calendarChange(turns,data,truth),false,from);
    assert.equal(signedMoM(turns[2].answer,nov,dec),false,from);
    assert.equal(roundedChange(turns[2].answer,nov,dec),false,from);
  }
  for(const index of [0,1]){
    const turns=byMonth();
    turns[index].payloads[0].sql=turns[index].payloads[0].sql.replace("is_deleted=0","is_deleted=1");
    assert.equal(calendarChange(turns,data,truth),false);
  }
});

test("wrong one-decimal sales rate fails even if the same rate occurs on orders",()=>{
  const turns=byMonth();
  turns[2].answer=turns[2].answer.replaceAll(pct+"%","-32.2%").replaceAll("-18.5%",pct+"%");
  assert.equal(calendarChange(turns,data,truth),false);
  assert.equal(signedMoM(turns[2].answer,nov,dec),false);
  assert.equal(roundedChange(turns[2].answer,nov,dec),false);
});

test("the short-form checks cannot take a different metric, month or contradictory direction",()=>{
  assert.ok(signedMoM("销售额环比 "+pct+"%，订单数环比 -18.5%",nov,dec));
  assert.ok(roundedChange("销售额环比下降 "+pct.slice(1)+"%，订单数环比下降 18.5%",nov,dec));
  for(const text of [
    "订单数环比 "+pct+"%", "客单价环比下降 "+pct.slice(1)+"%",
    "销售额环比下降 9.5%，订单数环比 "+pct+"%",
    "销售额环比 -10.0%；平均每单销售额环比 "+pct+"%",
    "销售额同比下降 "+pct.slice(1)+"%，环比待定",
    "销售额环比并未下降 "+pct.slice(1)+"%", "11 月销售额环比 "+pct+"%",
    "2025-11 销售额环比 "+pct+"%", "2024 年 12 月销售额环比 "+pct+"%", "销售额环比增长，环比 "+pct+"%",
    "销售额环比下降 32.2%，订单数降幅为 "+pct.slice(1)+"%"
  ]){
    assert.equal(signedMoM(text,nov,dec),false,text);
    assert.equal(roundedChange(text,nov,dec),false,text);
  }
});

test("a valid one-decimal rounding still fails outside the independent numeric tolerance",()=>{
  // Both 30.09% and 30.06% display as 30.1%. Only the first meets the tighter limit.
  for(const [after,expected] of [[69.91,true],[69.94,false]]){
    const amounts=structuredClone(truth),active=structuredClone(data);
    amounts.nov[0].sales=active.november[0].total_sales=100;
    amounts.dec[0].sales=active.december[0].total_sales=after;
    const turns=[
      monthly(100,"2025-11-01","2025-12-01"),monthly(after,"2025-12-01","2026-01-01"),
      {payloads:[],answer:[
        `与11月相比，12月销售额为${fmt(after)}，减少${fmt(100-after)}，降幅为-30.1%。`,
        "|月份|销售额|环比变化|","|---|---|---|","|2025-11|100.00|—|",
        `|2025-12|${fmt(after)}|-30.1%|`
      ].join("\n")}
    ];
    assert.equal(calendarChange(turns,active,amounts),expected);
  }
});

const withSummary=()=>{
  const turns=make();
  turns[2].answer=[
    `**12 月相比 11 月：销售额环比下降 ${pct.slice(1)}%**`,
    "|月份|销售额|订单数|客单价|利润|","|---|---|---|---|---|",
    "|2025-10|30,568.58|24|1,273.69|5,394.58|",
    `|2025-11|${fmt(nov)}|27|1,327.78|7,551.76|`,
    `|2025-12|${fmt(dec)}|22|1,106.58|5,922.47|`,
    "- 11 月较 10 月：销售额增长 17.3%，订单数增长 12.5%。",
    `- 12 月较 11 月：销售额减少 ${fmt(nov-dec)}（下降 ${pct.slice(1)}%）；订单数减少 5 单（下降 18.5%），客单价下降 221.20（下降 16.7%）。`,
    "- 12 月利润较 11 月下降 21.6%。利润率从 21.1% 升至 24.3%，销售额与单量同步收缩。",
    "需要进一步分析 12 月销售额下滑的来源？"
  ].join("\n");
  return turns;
};
test("dated summary and dated sales delta must agree with both monthly rows and query proofs",()=>{
  const t=withSummary(),copy=structuredClone(t);
  assert.ok(calendarChange(t,data,truth));
  assert.deepEqual(t,copy);
  for(const i of [0,1]){
    const bad=withSummary();bad[i].payloads=[];
    assert.equal(calendarChange(bad,data,truth),false);
  }
});
test("monthly summary rejects shifted columns, borrowed rates, ambiguous periods and conflicting claims",()=>{
  for(const [a,b] of [
    ["12 月相比 11 月","11 月相比 12 月"],["12 月较 11 月","12 月较 10 月"],
    ["12 月相比","2024年12 月相比"],["2025-11","2025-10"],["2025-12","2024-12"],
    ["销售额|订单数","订单数|销售额"],["销售额环比","利润环比"],["环比下降","同比下降"],
    ["环比下降","环比并未下降"],["销售额减少","订单数减少"],["（下降","（增加"],
    ["（下降 32.1%）","；订单数下降 32.1%"],["32.1%","32.2%"],["32.1%","-32.1%"],
    [fmt(nov),fmt(nov+0.02)],[fmt(dec),fmt(dec-0.02)],[fmt(nov-dec),fmt(nov-dec+0.02)],
    ["下降 32.1%）","下降 32.2%）"],["12 月利润","12 月销售额"]
  ]){
    const t=withSummary();t[2].answer=t[2].answer.replace(a,b);
    assert.equal(calendarChange(t,data,truth),false,a);
  }
  for(const extra of ["12月销售额增长32.1%。","销售额下降31.9%。","销售额增长。","12月销售额持平。","利润率为24%，销售额下降7%。","12月相比11月：销售额环比下降32.1%"]){
    const t=withSummary();t[2].answer+="\n"+extra;
    assert.equal(calendarChange(t,data,truth),false,extra);
  }
  const rounded=withSummary();rounded[2].answer=rounded[2].answer.replaceAll("32.1%","32.2%");
  assert.equal(calendarChange(rounded,data,truth),false);
});

test("arrow lists bind both months, amounts, signed rate and sales difference to one row",()=>{
  const t=make();
  const title=`和上月（2025 年 11 月）相比，12 月销售额**下滑约 ${pct.slice(1)}%**，具体对比如下：`;
  const difference=fmt(nov-dec);
  const row=`- 销售额：${fmt(nov)} → ${fmt(dec)}，减少 ${difference}（**${pct}%**）`;
  const line="- 订单数：27 → 22，减少 5（**-18.5%**）";
  const other="- 客单价（销售额/订单数）：1,327.79 → 1,106.58，减少 221.21（**-16.7%**）";
  const check=(parts,expected=false)=>{
    t[2].answer=parts.join("\n");
    assert.equal(roundedChange(t[2].answer,nov,dec),false);
    assert.equal(signedMoM(t[2].answer,nov,dec),false);
    assert.equal(calendarChange(t,data,truth),expected,parts.join(" "));
  };
  check([title,"",row,line,other,"12 月数据截止期未校验，实际降幅可能小于此值。"],true);
  check([title,row,line,other.replace("，减少 221.21","")],true);
  const comparison="2025 年 12 月环比 11 月呈双降：";
  const decline=row.split("（")[0]+",下降约 "+pct.slice(1)+"%";
  check([comparison,decline,line],true);
  check([comparison,decline.replace("下降","增长"),line]);
  check([comparison,decline.replace("32.1","32.2"),line]);
  check([title,line,row.replace(pct,pct.replace("-","−"))],true);
  for(const bad of [title.replace("11 月","10 月"),title.replace("2025","2024"),
    title.replace("12 月","11 月"),title.replace("下滑","上升"),title.replace("下滑","并未下滑"),
    title.replace(pct.slice(1),"32.2")])check([bad,row,line]);
  for(const bad of [row.replace(fmt(nov),fmt(dec)),row.replace(fmt(dec),fmt(nov)),
    row.replace(difference,fmt(nov-dec+0.01)),row.replace("减少","增加"),row.replace(pct,pct.slice(1)),
    row.replace(pct,"-32.2"),row.replace("销售额","客单价"),row.replace("→","←")])check([title,bad,line]);
  check([title,line.replace("-18.5",pct),other]);
  check([title,row,line,row]);
  check([title,row,line,"更正，销售额上涨 3%。"]);
  check([title.replace("32.1","32.2"),row.replace("-32.1","-32.2"),line]);
  t[0].payloads=[];
  check([title,row,line]);
});
