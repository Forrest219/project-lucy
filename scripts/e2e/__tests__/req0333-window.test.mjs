import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parse } from "yaml";
const driver = readFileSync(new URL("../../uat/run-req0333-audit-month-window.mjs", import.meta.url), "utf8");
test("REQ-0346 stack and disposable probes share explicit Compose lifecycle and budgets", () => {
  assert.doesNotMatch(driver, /\[\s*"run",\s*"--rm"/);
  const services = parse(readFileSync(new URL("../../uat/lib/req0333-window.yml",import.meta.url),"utf8")).services;
  assert.deepEqual(Object.keys(services),["window-probe"]);
  assert.equal(services["window-probe"].cpus,2);
  assert.equal(services["window-probe"].mem_limit,"4g");
  assert.deepEqual(services["window-probe"].profiles,["uat"]);
  assert.match(driver, /"run", "--rm", "--no-deps"/);
  assert.match(driver, /compose\(\["down"\]/);
  assert.match(driver, /"quiescence.json"/);
  assert.match(driver, /function dockerAsync[^]*?env: options.env \?\? composeEnv\(\)/);
  assert.match(driver, /p99Ms <= 50/);
  assert.match(driver, /maxMs <= 200/);
  assert.match(driver, /maxMs <= 5_000/);
});

import { checkProject, verifyAbort, verifyMatrix, verifySentinel, verifyStackWindow } from "../../uat/lib/req0333-window.mjs";

const original = new URL("../../../docs/qa/uat/suites/req0333-audit-trace-month-window/runs/2026-12-28-local-docker-2c4gi-r10/",import.meta.url);
const read = file => readFileSync(new URL(file,original),"utf8");
const lines = file => read(file).split("\n").filter(line=>line.startsWith("{")).map(line=>JSON.parse(line));

test("R10 covers all arms, duplicates, missing measurements and partial replies fail",()=>{
  for(const [mode,file] of [["daily","daily-month"],["site","site-scale-month"],["pair","site-scale-pair"]]){
    const rows=lines("probe-"+file+".log").filter(r=>r.answer);
    verifyMatrix(rows,mode);
    assert.throws(()=>verifyMatrix([...rows.slice(1),rows[1]],mode));
    assert.throws(()=>verifyMatrix(rows.filter(r=>r.window!=="month"),mode));
    assert.throws(()=>verifyMatrix([{...rows[0],maxLagMs:undefined},...rows.slice(1)],mode));
    rows[0].answer[0].status=503;
    assert.throws(()=>verifyMatrix(rows,mode));
  }
  const row=JSON.parse(read("summary.json")).results[1].detail.stackScale720h.cold;
  verifyStackWindow(row);
  for(const bad of [{totalExact:false},{partialScan:true},{ms:5001}])assert.throws(()=>verifyStackWindow({...row,...bad}));
});
test("sentinel evidence must be current, complete and within budget",()=>{
  const data=JSON.parse(read("sentinel-summary.json")),ticks=lines("sentinel.jsonl");
  const from=Date.parse(data.startedAt),to=Date.parse(data.endedAt);
  verifySentinel(data,ticks,from,to,from,to);
  assert.throws(()=>verifySentinel(data,ticks,from+1,to,from,to));
  assert.throws(()=>verifySentinel(data,ticks.slice(1),from,to,from,to));
  const longEnd=from+600000,short={...data,sampleCount:2};
  assert.throws(()=>verifySentinel({...short,endedAt:new Date(from+1100).toISOString()},
    ticks.slice(0,2),from,longEnd,from,longEnd));
  assert.throws(()=>verifySentinel({...short,endedAt:new Date(longEnd).toISOString()},
    [ticks[0],{...ticks[1],ts:new Date(longEnd-1000).toISOString()}],from,longEnd,from,longEnd));
  assert.throws(()=>verifySentinel({...data,metrics:{maxObservedEventLoopMs:1001}},ticks,from,to,from,to));
});
test("refuse existing projects and distinguish disconnect from a received 503",()=>{
  const empty={project:"lucy-uat-window",volumes:"",containers:""};
  checkProject(empty);
  assert.throws(()=>checkProject({...empty,containers:"existing"}));
  assert.throws(()=>checkProject({...empty,volumes:"persisted"}));
  checkProject({...empty,volumes:"persisted",reuse:empty.project});
  const cancel=lines("probe-cancel.log").find(r=>r.phase==="cancel");
  verifyAbort(cancel);
  assert.throws(()=>verifyAbort({...cancel,observedStatus:503}));
  assert.throws(()=>verifyAbort({...cancel,aborted:false}));
});
