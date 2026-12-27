#!/usr/bin/env node
// CM-01/04/05/06. Isolated, seeded, loopback fixture only. No deployment or seeding.
// Supply REQ0328_ADMIN_ID and REQ0328_PASSWORD_FILE. Example:
// node scripts/uat/req0328-call-monitor.mjs --base http://127.0.0.1:55555 --sha <40hex> \
//   --expected 1h=458,24h=458,7d=66706,30d=100000 --headed --out inbox/cm.json
import { readFile, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import { webuiRequire } from "./page-trend/registry.mjs";
import {
  captureProcessContinuityHttp, evaluateProcessContinuity, resolveEffectiveSinceMs
} from "./lib/process-continuity-gate.mjs";

const windows = { "1h": [12, "5m"], "24h": [24, "hour"], "7d": [7, "day"], "30d": [30, "day"] };
const ranges = Object.keys(windows);
const checks = ["livez", "readyz", "health"];
const budget = 20_000;
const probeBudget = 1_800;
const monitor = "/api/ops/call-monitor?range=";
const now = () => performance.timeOrigin + performance.now();
const count = n => Number.isSafeInteger(n) && n >= 0;
const duration = entry => entry.endMs - entry.startMs;
const shaPattern = /^[0-9a-f]{40}$/;

export function parameters(argv) {
  const str = { type: "string" };
  const { values: v } = parseArgs({ args: argv, options: {
    base: str, sha: str, expected: str, out: str, headed: { type: "boolean" }
  } });
  if (!/^http:\/\/127\.0\.0\.1:[1-9]\d{3,4}$/.test(v.base) || new URL(v.base).origin !== v.base ||
      !shaPattern.test(v.sha) || !v.out || !v.headed) throw Error("fixture");
  const entries = v.expected.split(",").map(x => x.split("="));
  if (entries.length !== ranges.length || entries.some(([key,n,...extra]) =>
    !ranges.includes(key) || !/^\d+$/.test(n) || extra.length)) throw Error("expected");
  const expected = Object.fromEntries(entries.map(([key,n]) => [key, Number(n)]));
  if (!validFixture(expected)) throw Error("volume");
  return { ...v, expected };
}

function validFixture(t) {
  return ranges.every(r => count(t?.[r])) && t["1h"] <= t["24h"] &&
    t["24h"] === 458 && t["7d"] >= 66_706 && t["30d"] > t["7d"];
}

// Historical errors and denials are *data*. Check their contribution to the
// totals without recording user IDs, request IDs, tool names or failure text.
export function summarize(range, body) {
  const { window: w, traffic, series } = body?.data ?? {};
  const [length, bucket] = windows[range];
  const keys = ["businessCalls","okCalls","errorCalls","deniedCalls"];
  const balanced = t => keys.every(k => count(t?.[k])) &&
    t.okCalls + t.errorCalls + t.deniedCalls === t.businessCalls;
  const valid = body?.ok === true && w?.range === range && w.timeZone === "Asia/Shanghai" &&
    w.bucket === bucket && w.bucketCount === length && Array.isArray(series) &&
    series.length === length && balanced(traffic) && series.every(balanced) &&
    keys.every(k => series.reduce((sum,b) => sum + b[k], 0) === traffic[k]);
  return { valid, calls: count(traffic?.businessCalls) ? traffic.businessCalls : null };
}

async function json(url, options = {}, limit = budget) {
  const result = { startMs: now(), status: 0 };
  try {
    const res = await fetch(url, { ...options, redirect: "error", signal: AbortSignal.timeout(limit) });
    result.status = res.status;
    if (!res.headers.get("content-type")?.includes("application/json")) {
      await res.body?.cancel();
      return result;
    }
    result.body = await res.json();
  } catch { /* status zero denotes transport failure. Do not log raw exceptions. */ }
  finally { result.endMs = now(); }
  return result;
}

export function healthy(name, status, body) {
  return status === 200 && body?.ok === true && (name === "livez" ||
    (body.data?.status === "ok" && body.data.ktxRuntime?.ready === true));
}

// Start one group immediately for each measured request. Keep sampling during
// a long read, without piling up probes behind a blocked server.
function sample(base, row) {
  let stopped = false, timer, active;
  function tick() {
    const group = {};
    row.probes.push(group);
    active = Promise.all(checks.map(async name => {
      const { startMs, endMs, status, body } = await json(base + "/api/" + name, {}, probeBudget);
      group[name] = { startMs, endMs, status, ok: healthy(name,status,body) };
    })).then(() => {
      if (!stopped) timer = setTimeout(tick, 200);
    });
  }
  tick();
  return async () => { stopped = true; clearTimeout(timer); await active; };
}

async function direct(base, cookie, range) {
  const row = { id: "api:" + range, probes: [] };
  const request = json(base + monitor + range, { headers: { cookie } });
  const stop = sample(base,row);
  const { startMs, endMs, status, body } = await request;
  await stop();
  return { ...row, startMs, endMs, status, ...summarize(range, body) };
}

async function visit(page, base, range, expected) {
  const row = { id: "page:" + range, probes: [], requests: 0, foreground: false };
  const url = base + monitor + range;
  let stop, target;
  const observe = request => {
    if (request.url() !== url || request.method() !== "GET") return;
    if (++row.requests !== 1) return;
    target = request;
    row.startMs = now();
    stop = sample(base,row);
  };
  page.on("request", observe);
  row.actionMs = now();
  try {
    const response = page.waitForResponse(r => r.request() === target, { timeout: budget });
    const action = range === "1h"
      ? page.goto(base + "/ops/calls?range=1h", { waitUntil: "domcontentloaded", timeout: budget })
      : page.getByTestId("call-monitor-range-" + range).click({ timeout: budget });
    const [res] = await Promise.all([response, action]);
    row.status = res.status();
    const body = await res.json();
    row.endMs = now();
    Object.assign(row, summarize(range,body));
    // Prefer the browser's network interval, excluding event dispatch and DOM wait.
    const timing = target.timing();
    if (timing.startTime > 0 && timing.responseEnd > 0) {
      row.startMs = timing.startTime;
      row.endMs = timing.startTime + timing.responseEnd;
    }
    if (!row.valid || row.status !== 200) return row;
    const frame = await page.waitForFunction(({ range, expected }) => {
      const el = id => document.querySelector('[data-testid="' + id + '"]');
      const visible = node => Boolean(node?.getClientRects().length && getComputedStyle(node).visibility === "visible");
      const volume = el("call-monitor-kpi-volume-value");
      if (location.pathname !== "/ops/calls" || new URL(location.href).searchParams.get("range") !== range ||
          el("call-monitor-range-" + range)?.getAttribute("aria-selected") !== "true" ||
          visible(el("call-monitor-error")) || !visible(volume)) return false;
      if (expected === 0 ? !visible(el("call-monitor-empty")) :
          volume.innerText.trim() !== String(expected) || visible(el("call-monitor-empty"))) return false;
      return { foreground: document.hasFocus() && document.visibilityState === "visible", calls: expected };
    }, { range, expected }, { timeout: Math.max(1, budget - (now() - row.actionMs)) });
    const state = await frame.jsonValue();
    row.readyMs = now();
    row.domCalls = state.calls;
    row.foreground = state.foreground;
  } catch { row.failed = true; }
  finally {
    page.off("request", observe);
    await stop?.();
  }
  return row;
}

// Re-evaluate the recorded observations, never a producer's previous verdict.
// Missing records block acceptance; retain a measured failure even if the
// following attempt or some unrelated check has incomplete evidence.
export function verify(report = {}, { legacyComparison = false } = {}) {
  // Only for replaying old comparisons: Chrome network and Node DOM timestamps
  // can differ by a fraction of a millisecond. Live runs always use strict order.
  const clockSlop = legacyComparison && !report?.timingSource ? 1 : 0;
  const missing = new Set(), failures = new Set();
  const rows = Array.isArray(report?.rows) ? report.rows : [];
  const start = report?.startedMs, end = report?.endedMs;
  const instant = n => Number.isFinite(n) && n >= start && n <= end + 1;
  const interval = x => instant(x?.startMs) && instant(x?.endMs) && duration(x) > 0;
  if (!shaPattern.test(report?.sha) || report?.identity !== true || !validFixture(report?.expected) ||
      !Number.isSafeInteger(start) || !(start > 0) || !Number.isSafeInteger(end) || end <= start) missing.add("fixture");
  if (report?.stage !== "complete" || report?.interrupted) missing.add("incomplete");
  if (report?.denied === false) failures.add("unauthorized");
  if (report?.denied !== true || report?.logout !== true) missing.add("auth");
  if (!Array.isArray(report?.errors)) missing.add("errors");
  else report.errors.forEach(code => failures.add(code));
  const c = report?.continuity;
  if (!Array.isArray(c?.rules)) missing.add("continuity");
  else for (const rule of c.rules) {
    (/missing|unverified/.test(rule) ? missing : failures).add(rule);
  }
  if (![c?.before,c?.after,c?.startedAt,c?.endedStart].every(x => typeof x === "string" && x.trim()) ||
      !count(c?.unclean)) missing.add("continuity");
  if ((c?.before && c.after && c.before !== c.after) ||
      (c?.startedAt && c.endedStart && c.startedAt !== c.endedStart) || c?.unclean > 0) failures.add("process");

  const required = new Set(["api","page"].flatMap(mode => ranges.map(range => mode + ":" + range)));
  if (rows.length !== required.size) missing.add("row_count");
  for (const row of rows) {
    const id = row?.id;
    if (!required.delete(id)) missing.add("unexpected_or_duplicate");
    if (!row || typeof id !== "string") continue;
    const [mode,range] = id.split(":");
    if (row.failed || row.status != null && row.status !== 200 || row.valid === false ||
        count(row.calls) && count(report.expected?.[range]) && row.calls !== report.expected[range] ||
        duration(row) > budget) failures.add(id);
    if (!interval(row) || row.status == null || row.valid !== true || !count(row.calls)) missing.add("evidence:" + id);
    if (mode === "page") {
      if (row.foreground !== true) missing.add("focus:" + id);
      if (!instant(row.actionMs) || !instant(row.readyMs) ||
          !(row.actionMs <= row.startMs && row.startMs < row.endMs &&
            row.startMs < row.readyMs && row.endMs <= row.readyMs + clockSlop) ||
          !count(row.domCalls) || !count(row.requests)) missing.add("browser:" + id);
      if (row.requests > 1 || count(row.domCalls) && row.domCalls !== row.calls ||
          row.readyMs - row.actionMs > budget) failures.add("browser:" + id);
      if (row.requests === 0) missing.add("no_request:" + id);
    }
    if (!Array.isArray(row.probes) || !row.probes.length) {
      missing.add("probes:" + id);
      continue;
    }
    for (const name of checks) {
      const samples = row.probes.map(tick => tick?.[name]);
      const key = id + ":" + name;
      if (samples.some(p => p?.ok === false || p?.status != null && p.status !== 200 ||
          p && duration(p) > probeBudget)) failures.add("probe:" + key);
      if (samples.some(p => !interval(p) || p.ok !== true || p.status !== 200)) missing.add("incomplete:" + key);
      if (range !== "7d" && range !== "30d") continue;
      const overlaps = samples.filter(p => interval(p) &&
        Math.max(p.startMs,row.startMs) < Math.min(p.endMs,row.endMs));
      if (!overlaps.length || overlaps[0].startMs - row.startMs > 1_000 ||
          row.endMs - overlaps.at(-1).endMs > 1_000 ||
          overlaps.some((p,i) => i > 0 && p.startMs - overlaps[i-1].endMs > 1_000)) {
        missing.add("overlap:" + key);
      }
    }
  }
  for (const id of required) missing.add("absent:" + id);
  return { verdict: failures.size ? "FAIL" : missing.size ? "BLOCKED" : "PASS",
    failures: [...failures], missing: [...missing] };
}

// Preserve a measured 5xx even if initial identity checks prevent the run
// from continuing or teardown leaves the rest of the evidence incomplete.
export function supportingHttp(base, report) {
  function record(name, status) {
    if (status >= 500 && status < 600) report.errors.push(name + ":http_" + status);
  }
  return {
    async get(path, options) {
      const result = await json(base + path, options);
      record(path.split("?")[0], result.status);
      return result;
    },
    async post(ctx, action, data) {
      const path = "/api/auth/" + action;
      const response = await ctx.request.post(base + path, { data, maxRedirects: 0, timeout: budget });
      record(path, response.status());
      return response;
    },
    async snapshot(cookie, sinceMs, phase) {
      const result = await captureProcessContinuityHttp({
        baseUrl: base, cookie, sinceMs,
        fetchFn: (url, options) => fetch(url, { ...options, redirect: "error" })
      });
      record(phase + ":runtime-summary", result.summaryStatus);
      record(phase + ":causal", result.causalStatus);
      return result;
    }
  };
}

async function measure({ base, sha, expected }, report) {
  const http = supportingHttp(base, report);
  report.stage = "version";
  const version = async () => {
    const r = await http.get("/api/version");
    return r.status === 200 && r.body?.ok === true && r.body.data?.gitSha === sha && r.body.data.gitDirty === false;
  };
  if (!await version()) return;
  report.stage = "authentication";
  const anonymous = await http.get(monitor + "24h");
  report.denied = anonymous.status === 401 && anonymous.body?.error?.code === "AUTH_REQUIRED" &&
    anonymous.body.ok === false && !anonymous.body.data;
  if (!report.denied) return;
  const adminId = process.env.REQ0328_ADMIN_ID;
  const password = (await readFile(process.env.REQ0328_PASSWORD_FILE,"utf8")).trimEnd();
  if (!adminId || !password) return;
  const { chromium } = webuiRequire().require("playwright");
  report.stage = "chrome";
  const browser = await chromium.launch({ channel: "chrome", headless: false });
  try {
    const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, serviceWorkers: "block" });
    const page = await ctx.newPage();
    await page.bringToFront();
    report.stage = "login";
    const login = await http.post(ctx, "login", { adminId, password });
    if (login.status() !== 200 || !(await login.json()).ok) return;
    const cookie = (await ctx.cookies(base)).map(c => c.name + "=" + c.value).join("; ");
    try {
      const owner = async () => {
        const r = await http.get("/api/auth/me", { headers: { cookie } });
        const me = r.body?.data?.me;
        return r.status === 200 && r.body?.ok === true && r.body.data?.mode === "required" &&
          me?.id === adminId && me.role === "owner" && me.enabled === true;
      };
      report.stage = "identity";
      if (!cookie || !await owner()) return;
      const sinceMs = Date.now();
      report.stage = "baseline";
      const before = await http.snapshot(cookie, sinceMs, "baseline");
      if (!before.processRunId || !before.serverNowMs || !before.startedAt || before.uncleanExitCount == null) return;
      report.identity = true;
      try {
        report.stage = "api";
        for (const range of ranges) report.rows.push(await direct(base,cookie,range));
        report.stage = "browser";
        await page.route("**/*", route => {
          const req = route.request(), url = new URL(req.url());
          if (url.origin === base && (["GET","HEAD"].includes(req.method()) ||
              (req.method() === "POST" && url.pathname === "/api/admin/ui-usage/page-view"))) {
            return route.continue();
          }
          report.errors.push("blocked_request");
          return route.abort();
        });
        page.on("pageerror", () => report.errors.push("page_error"));
        page.on("requestfailed", () => report.errors.push("request_failed"));
        page.on("response", r => { if (r.status() >= 400) report.errors.push("http_" + r.status()); });
        for (const range of ranges) report.rows.push(await visit(page,base,range,expected[range]));
        report.stage = "recovery";
        if (!await version() || !await owner()) { report.errors.push("identity_changed"); return; }
        report.stage = "complete";
      } finally {
        const after = await http.snapshot(cookie, resolveEffectiveSinceMs(before,sinceMs), "recovery");
        const result = evaluateProcessContinuity(before,after,{ sinceMs });
        report.continuity = {
          before: before.processRunId, after: after.processRunId,
          startedAt: before.startedAt, endedStart: after.startedAt,
          unclean: after.uncleanExitCount, rules: result.violations.map(v => v.rule)
        };
      }
    } finally {
      const logout = await http.post(ctx, "logout");
      report.logout = logout.status() === 200 && (await logout.json()).data?.loggedOut === true;
    }
  } finally { await browser.close(); }
}

export async function run(args) {
  const options = parameters(args);
  const report = { timingSource: "strict-v1", sha: options.sha, expected: options.expected, rows: [], errors: [], startedMs: Date.now() };
  try { await measure(options,report); }
  catch { report.interrupted = true; }
  report.endedMs = Date.now();
  Object.assign(report,verify(report));
  await writeFile(options.out, JSON.stringify(report,null,2) + "\n", { flag: "wx", mode: 0o600 });
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { verdict, stage, failures, missing } = await run(process.argv.slice(2));
    console.log(JSON.stringify({ verdict, stage, failures, missing }));
    process.exitCode = verdict === "PASS" ? 0 : verdict === "FAIL" ? 1 : 2;
  } catch {
    console.error("BLOCKED: invalid isolated fixture arguments or unwritable/new evidence path required");
    process.exitCode = 2;
  }
}
