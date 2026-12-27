import assert from "node:assert/strict";
import test from "node:test";
import { healthy, parameters, summarize, supportingHttp, verify } from "../req0328-call-monitor.mjs";

const sha = "b".repeat(40);
const expected = { "1h": 0, "24h": 458, "7d": 66706, "30d": 99000 };
const base = "http://127.0.0.1:57418";
const options = ["--out","inbox/x.json","--headed","--sha",sha,"--expected","1h=0,24h=458,7d=66706,30d=99000"];

test("CM-01 limits targets and requires foreground plus independent truth for all four ranges", () => {
  assert.deepEqual(parameters([...options,"--base",base]).expected,expected);
  for (const bad of ["http://site:1234","http://127.0.0.1:1234/path",base+"@example.invalid",base+"?x"]) {
    assert.throws(() => parameters([...options,"--base",bad]));
  }
  for (const bad of ["1h=0,24h=458,7d=12,30d=99000","1h=0,24h=458,7d=66706,30d=66706","24h=458"]) {
    assert.throws(() => parameters([...options.slice(0,-1),bad,"--base",base]));
  }
  assert.throws(() => parameters([...options.filter(v => v !== "--headed"),"--base",base]));
});

test("CM-06 check business envelopes, ranges, bucket and traffic sums, allowing historical failures", () => {
  const empty = { businessCalls:0, okCalls:0, errorCalls:0, deniedCalls:0 };
  const traffic = { businessCalls:66706, okCalls:66703, errorCalls:2, deniedCalls:1 };
  const body = { ok:true, data:{
    window:{ range:"7d", bucketCount:7, bucket:"day", timeZone:"Asia/Shanghai" },
    traffic, series:[traffic,...Array(6).fill(empty)]
  }};
  assert.deepEqual(summarize("7d",body),{valid:true,calls:66706});
  assert.equal(summarize("7d",{ ...body,ok:false }).valid,false);
  assert.equal(summarize("30d",body).valid,false);
  body.data.series[0] = empty;
  assert.equal(summarize("7d",body).valid,false);
  const ok = {ok:true,data:{status:"ok",ktxRuntime:{ready:true}}};
  assert.equal(healthy("livez",503,ok),false);
  assert.equal(healthy("health",200,ok),true);
  assert.equal(healthy("readyz",200,{ok:false}),false);
  ok.data.ktxRuntime.ready = false;
  assert.equal(healthy("health",200,ok),false);
});

function proof() {
  const sample = { startMs:301, endMs:320, status:200, ok:true };
  const rows = [];
  for (const [range,calls] of Object.entries(expected)) for (const mode of ["api","page"]) {
    rows.push({ id:mode+":"+range, startMs:300, endMs:400, status:200, valid:true, calls,
      requests:1, actionMs:280, readyMs:420, domCalls:calls, foreground:true,
      probes:[{ livez:{...sample}, readyz:{...sample}, health:{...sample} }] });
  }
  return { sha, expected, startedMs:200, endedMs:30000, stage:"complete", errors:[], rows, identity:true, denied:true, logout:true,
    continuity:{before:"a",after:"a",startedAt:"boot",endedStart:"boot",unclean:0,rules:[]} };
}

test("CM-04/05 reject gaps or adjacent samples, hidden page, unverified identity and missing evidence", () => {
  assert.equal(verify(proof()).verdict,"PASS");
  for (const mutation of [
    r => r.rows[4].probes[0].health = { startMs:270, endMs:300, status:200, ok:true },
    r => r.rows[7].probes[0].readyz = { startMs:400, endMs:450, status:200, ok:true },
    r => r.rows[4].endMs = 1500,
    r => r.rows[7].foreground = false,
    r => r.rows.pop(),
    r => r.rows.push(r.rows[2]),
    r => r.rows[6].probes = [],
    r => r.continuity.after = null,
    r => r.continuity.unclean = null,
    r => r.interrupted = true,
    r => delete r.rows,
    r => delete r.rows[1].probes,
    r => delete r.rows[1].probes[0].livez,
    r => delete r.rows[2].probes[0].readyz.endMs,
    r => delete r.rows[0].calls,
    r => delete r.continuity.rules,
    r => delete r.continuity.startedAt,
    r => delete r.endedMs,
    r => delete r.errors,
    r => r.identity = false
  ]) {
    const r = proof();
    mutation(r);
    assert.equal(verify(r).verdict,"BLOCKED",String(mutation));
  }
});

test("CM-06 first failure survives a later success even if other evidence is unavailable", () => {
  for (const mutation of [
    r => r.rows[5].probes.unshift({ ...r.rows[5].probes[0], livez:{startMs:301,endMs:320,status:503,ok:false} }),
    r => r.rows[6].probes[0].health.endMs += 1800,
    r => r.rows[7].probes[0].readyz.ok = false,
    r => r.rows[4].status = 503,
    r => r.rows[5].domCalls = 0,
    r => r.rows[6].calls--,
    r => r.rows[7].valid = false,
    r => r.rows[5].readyMs += 20000,
    r => r.continuity.after = "b",
    r => r.continuity.unclean = 1,
    r => r.rows.push({...r.rows[0],status:503}),
    r => r.denied = false
  ]) {
    const r = proof();
    mutation(r);
    r.identity = false;
    assert.equal(verify(r).verdict,"FAIL",String(mutation));
  }
});

test("CM-05 page action and DOM readiness must bracket the measured request", () => {
  const r = proof(), row = r.rows[5];
  assert.equal(row.id,"page:7d");
  for (const [actionMs,readyMs] of [[280,290],[310,420],[280,399.5],[280,300]]) {
    Object.assign(row,{actionMs,readyMs});
    assert.equal(verify(r).verdict,"BLOCKED");
  }
  Object.assign(row,{actionMs:300,readyMs:400});
  assert.equal(verify(r).verdict,"PASS");
  const replay = { legacyComparison:true };
  row.readyMs = 398.99;
  assert.equal(verify(r,replay).verdict,"BLOCKED");
  row.readyMs = 399;
  assert.equal(verify(r,replay).verdict,"PASS");
  r.timingSource = "strict-v1";
  assert.equal(verify(r,replay).verdict,"BLOCKED");
});

test("CM-06 supporting HTTP 5xx override incomplete login, diagnostics or cleanup", async t => {
  t.mock.method(globalThis, "fetch", async () => new Response("",{status:503}));
  const ctx = {request:{post:async () => ({status:() => 503})}};
  for (const path of ["/api/version","/api/auth/me","/api/auth/login","/api/auth/logout","baseline","recovery"]) {
    const r = proof();
    r.identity = r.logout = false;
    const http = supportingHttp(base,r);
    if (path === "baseline" || path === "recovery") {
      await http.snapshot("",0,path);
      assert.deepEqual(r.errors,[path+":runtime-summary:http_503",path+":causal:http_503"]);
    } else {
      if (path.endsWith("login") || path.endsWith("logout")) await http.post(ctx,path.split("/").at(-1));
      else await http.get(path);
      assert.deepEqual(r.errors,[path+":http_503"]);
    }
    assert.equal(verify(r).verdict,"FAIL",path);
  }
});
