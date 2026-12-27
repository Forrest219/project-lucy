// No Playwright installation, secrets, remote services or DNS are used.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ORIGIN, TURN, manifest, manifestHash, assertPage, auditPlan, auditResult,
  checkCoverage, expectedPages, checkRequest, identity } from "./web-policy.mjs";
import { runWeb, runAudits } from "./web.mjs";

const sha = "a".repeat(40);
const gate = { authorized: true, healthy: true, generation: "gen-42", sha };
const credentials = { owner: { adminId: "fixture", password: "never-log-this" },
  operator: { adminId: "read", password: "never-log-this" } };
const stamp = { runId: "web-1", generation: "gen-42", sha, attempt: 1 };
const oracle = {
  ...stamp, ownerId: "fixture", manifestHash, until: "2026-12-24T13:00:00.000Z",
  details: { "/admin/roles": "/admin/roles/example", "/admin/agents": "/admin/agents/example",
    "/catalog": "/catalog/a/b/c" },
  windows: Object.fromEntries(["13","24","168"].flatMap(h =>
    ["interactive","all"].map(c => [h + ":" + c, { total: 1, ids: ["fixture-row"] }])))
};
const good = { ...stamp, credentials, oracle, guard: () => gate };
const health = { status: "ok", gitSha: sha, gitDirty: false, ktxRuntime: { ready: true } };
const body = { ok: true, data: { entries: [{ id: "fixture-row", startedAt: "2026-12-24T12:59:59.000Z" }],
  total: 1, traceRead: { readToken: "watermark" } } };

test("independent page, navigation, detail and tab inventory", () => {
  assert.equal(expectedPages.length, 124);
  assert.equal(expectedPages.filter(id => id.startsWith("tab:")).length, 35);
  assert.equal(manifest.tabs.filter(t => t.mode === "deferred").flatMap(t => t.tabs).length, 9);
  checkCoverage(expectedPages);
  for (const route of ["/connections", "/publish/workbench"]) {
    for (const mode of ["direct","menu","return"]) assert.ok(expectedPages.includes(mode + ":" + route));
  }
  assert.throws(() => checkCoverage(expectedPages.slice(1)), /coverage/);
  assert.throws(() => checkCoverage([...expectedPages.slice(1), expectedPages[1]]), /coverage/);
});

test("TQ-19/23 stale SHA, degraded, error and unknown or necessary requests", () => {
  identity(health, sha);
  for (const d of [{ gitSha: sha.slice(0,39)+"b" }, { gitDirty: true }, { status: "degraded" },
                   { ktxRuntime: { ready: false } }]) {
    assert.throws(() => identity({ ...health, ...d }, sha));
  }
  const row = { focus:true, routeOK:true, ready:true, visible:true, pending:[], visibleMs:200,
    readyMs:700, apis:[{ key:"diff", ok:true, status:200, ms:550 }] };
  assertPage(row, ["diff"]);
  for (const d of [{ focus:false }, { visible:false }, { ready:false }, { routeOK:false },
    { error:true }, { readyMs:20540, pending:Array(6).fill("other") }, { pending:["diff"] },
    { apis:[] }, { apis:[{key:"diff", ok:false, status:200, ms:550}] }]) {
    assert.throws(() => assertPage({ ...row, ...d }, ["diff"]));
  }
});

test("TQ-21 exact UTC spans, explicit reference hours, independent totals, keys and order", () => {
  const plan = auditPlan(oracle);
  assert.equal(plan.length, 6);
  for (const row of plan) {
    const { hours, since, until } = row.params;
    assert.equal(Date.parse(until) - Date.parse(since), Number(row.id.split(":")[0])*3600000);
    assert.equal(hours, row.id.startsWith("168:") ? "168" : "24");
    checkRequest(new URL(ORIGIN + TURN + "?" + new URLSearchParams(row.params)), "GET");
    auditResult(row, body);
    for (const d of [{total:2}, {entries:[]}, {entries:[{id:"other",startedAt:until}]},
      { entries:[{id:"fixture-row",startedAt:"2020-01-01"}] }, {traceRead:null}]) {
      assert.throws(() => auditResult(row,{...body,data:{...body.data,...d}}));
    }
  }
  assert.throws(() => auditPlan({...oracle, windows:{}}), /oracle/);
  assert.throws(() => auditPlan({...oracle, windows:Object.fromEntries(Object.keys(oracle.windows)
    .map(k=>[k,{total:0,ids:[]}]))}), /empty-fixture/);
});

test("TQ-21 block cross-site, mutations, 720h, disguised broad windows, unbound facets", () => {
  const safe = new URL(ORIGIN + TURN + "?" + new URLSearchParams(auditPlan(oracle)[0].params));
  for (const href of ["https://other.invalid", "http://lucy.cauchyworks.com:8443",
    safe.href.replace("hours=24","hours=13"), safe.href.replace("hours=24","hours=720"),
    safe.href+"&hours=720", safe.href+"&range=30d", safe.href.replace("2026-12-24","2026-10-24"),
    ORIGIN + "/api/admin/audit?hours=720", ORIGIN+"/api/admin/audit/facets?readToken=unknown",
    ORIGIN+"/api/admin/%61udit/turns?hours=720", ORIGIN+"/api/admin/audit/turns/export",
    ORIGIN+"/api/other?range=30d"]) {
    assert.throws(()=>checkRequest(new URL(href),"GET",null,new Map(),true));
  }
  for (const method of ["PUT","POST","DELETE"]) assert.throws(()=>checkRequest(safe,method));
  const url = new URL(ORIGIN+"/api/admin/access-map?window=720h");
  assert.throws(()=>checkRequest(url,"GET"));
  checkRequest(url,"GET",null,null,true);
  const facets = new URL(ORIGIN+"/api/admin/audit/facets?readToken=x&view=turns&facet=tool&traceSchema=1&hours=24");
  checkRequest(facets,"GET",null,new Map([["x",{view:"turns",filters:{hours:24}}]]));
});

test("TQ-21 stop at first fault, preserve HTTP status, no retries or downgrade", async () => {
  for (const status of [200, 499, 502, 503, 504]) {
    let requests = 0, inflight = 0;
    const ctx = { request:{ get:async (href,opts)=>{
      assert.equal(opts.maxRedirects,0);
      assert.equal(opts.maxRetries,0);
      assert.equal(++inflight,1);
      const url = new URL(href);
      assert.equal(url.origin,ORIGIN);
      assert.equal(url.pathname,TURN);
      assert.equal(url.searchParams.get("traceSchema"),"1");
      requests++;
      return {status:()=>status,json:async()=>status===200?body:{ok:false,error:{code:"AUDIT_QUERY_BUSY"}},
        dispose:async()=>{inflight--;}};
    } } };
    const report={checks:[],completedAudits:0};
    const work=runAudits(ctx,auditPlan(oracle),async()=>{},report);
    if (status===200) await work;
    else await assert.rejects(work,/audit-http/);
    assert.equal(requests,status===200?6:1);
    assert.equal(report.completedAudits,status===200?6:0);
    assert.equal(report.checks[0].status,status);
    assert.equal(inflight,0);
    assert.ok(!JSON.stringify(report).includes("watermark"));
  }
});

test("TQ-19 invalid identities, admission, generation, stop and unknown truth cannot launch", async () => {
  assert.equal((await runWeb()).verdict,"BLOCKED");
  let launched = false;
  const chromium={launch:async()=>{launched=true;}};
  const abort = AbortSignal.abort();
  for (const diff of [{generation:2},{generation:'g/'},{attempt:0},{attempt:2},{sha:"bad"},{credentials:null},{signal:abort},
    {guard:()=>({...gate,authorized:false})},{guard:()=>({...gate,generation:"gen-43"})},
    {guard:()=>({...gate,healthy:false})},{oracle:{...oracle,details:{}}},
    {oracle:{...oracle,manifestHash:"bad"}},{oracle:{...oracle,ownerId:"other"}}]) {
    const report=await runWeb({...good,chromium,...diff});
    assert.notEqual(report.verdict,"PASS");
    assert.equal(report.completedPages,0);
    assert.ok(!JSON.stringify(report).includes("never-log-this"));
  }
  assert.equal(launched,false);
});

test("TQ-19 wrong runtime blocks before login, closes isolated context", async () => {
  let closed=0;
  const ctx={request:{ get:async (url)=>{
    assert.equal(url,ORIGIN+"/api/health");
    return { status:()=>200,json:async()=>({ok:true,data:{...health,status:"degraded"}}),dispose:async()=>{} };
  }},close:async()=>{closed++;}};
  const chromium={launch:async options=>{
    assert.equal(options.headless,false);
    return {newContext:async o=>{assert.equal(o.ignoreHTTPSErrors,false);return ctx;},close:async()=>{closed++;}};
  }};
  const report=await runWeb({...good,chromium});
  assert.equal(report.verdict,"FAIL");
  assert.equal(report.reason,"identity-or-degraded");
  assert.equal(report.attempt,1);
  assert.equal(closed,2);
});
