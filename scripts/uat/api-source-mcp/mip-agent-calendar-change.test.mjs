import test from "node:test";
import assert from "node:assert/strict";
import {owner} from "./mip-agent-active-segment.mjs";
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
