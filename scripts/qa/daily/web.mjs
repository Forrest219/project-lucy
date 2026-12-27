// REQ-0327. A trusted controller calls this after admission. No CLI or ambient credentials.
import { createRequire } from "node:module";
import { setTimeout as delay } from "node:timers/promises";
import {
  ORIGIN, LIMIT, TURN, manifest, manifestHash, navigation, expectedPages,
  CheckError, must, auditPlan, auditResult, apiLabel, checkRequest, identity, assertPage, checkCoverage
} from "./web-policy.mjs";

const requireUI = createRequire(new URL("../../../webui/package.json", import.meta.url));
const options = { timeout: LIMIT, maxRedirects: 0, maxRetries: 0 };
const meta = { serviceWorkers: "block", ignoreHTTPSErrors: false,
  viewport: { width: 1920, height: 1080 }, timezoneId: "Asia/Shanghai" };
const safe = e => e instanceof CheckError ? e :
  new CheckError(e?.name === "TimeoutError" ? "timeout" : "browser-or-network");
const ms = t => Math.ceil(performance.now() - t);
const control = (p, s) => p.locator(s.replace(/^xpath:/, "xpath="));
const selectors = ids => ids.split(" ").map(id => id.endsWith("*")
  ? '[data-testid^="' + id.slice(0, -1) + '"]' : '[data-testid="' + id + '"]').join(",");

async function budget(work, remaining, code) {
  let timer;
  try {
    return await Promise.race([work, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new CheckError(code)), Math.max(0, remaining));
    })]);
  } finally { clearTimeout(timer); }
}

async function request(ctx, path, data, expectedStatus = 200) {
  const result = data
    ? await ctx.request.post(ORIGIN + path, { ...options, data, headers: { Origin: ORIGIN } })
    : await ctx.request.get(ORIGIN + path, options);
  try {
    must(result.status() === expectedStatus, "auth-status");
    const body = await result.json();
    must(body?.ok === (expectedStatus === 200), "auth-envelope");
    return body;
  } finally { await result.dispose(); }
}

async function me(ctx, user, role) {
  const { data } = await request(ctx, "/api/auth/me");
  must(data?.mode === "required" && data.me?.id === user.adminId &&
    data.me.enabled === true && data.me.role === role, "wrong-account");
}

async function operatorDenial(browser, user, check) {
  const ctx = await browser.newContext(meta);
  let logged = false;
  try {
    await check();
    await request(ctx, "/api/auth/login", { adminId: user.adminId, password: user.password });
    logged = true;
    await check();
    await me(ctx, user, "operator");
    await check();
    const body = await request(ctx, "/api/admin/notifications/status", null, 403);
    must(body.error?.code === "OWNER_REQUIRED", "denial-code");
  } finally {
    try { if (logged) await request(ctx, "/api/auth/logout", {}); }
    finally { await ctx.close(); }
  }
}

// Direct requests never use the UI fallback, arbitrary URLs, or caller supplied query strings.
export async function runAudits(ctx, plan, checkpoint, report) {
  for (const test of plan) {
    await checkpoint();
    const item = { id: "trace:" + test.id, hours: test.params.hours, since: test.params.since,
      until: test.params.until, traceSchema: 1, accessClass: test.params.accessClass, ok: false };
    report.checks.push(item);
    const start = performance.now();
    let response;
    try {
      const url = new URL(TURN, ORIGIN);
      url.search = new URLSearchParams(test.params);
      checkRequest(url, "GET");
      response = await ctx.request.get(url.href, options);
      item.status = response.status();
      const body = await response.json();
      const code = body?.error?.code;
      if (["AUDIT_QUERY_BUSY","AUDIT_TRACE_READ_TIMEOUT","AUDIT_TRACE_READ_OVERLOADED"].includes(code)) item.code = code;
      must(item.status === 200, "audit-http");
      auditResult(test, body);
      item.rows = body.data.entries.length;
      item.total = body.data.total;
      item.ok = true;
    } finally {
      item.ms = ms(start);
      await response?.dispose();
    }
    await checkpoint();
    report.completedAudits++;
  }
}

// API payloads and full URLs stay in memory. Disallow redirects *before* the browser follows one.
async function observe(ctx, page, check, owner, calibrated) {
  const state = { pending: new Map(), row: { id: "login", apis: [] }, login: false, last: 0 };
  const reads = new Map();
  const original = new Set(), live = new Set();
  const probed = new Set();
  // Probe cardinality is derived from real project data. Never copy connection identifiers into evidence.
  state.connections = { original, live, probed };
  let sequence = Promise.resolve();
  const fail = e => { state.fault ??= safe(e); };
  page.on("pageerror", () => fail(new CheckError("pageerror")));
  page.on("console", m => { if (m.type() === "error") fail(new CheckError("console-error")); });
  page.on("requestfailed", () => fail(new CheckError("failed-resource")));
  page.on("popup", p => { fail(new CheckError("popup")); void p.close().catch(() => {}); });
  await ctx.routeWebSocket("**/*", ws => { fail(new CheckError("websocket", "BLOCKED")); return ws.close(); });
  await ctx.route("**/*", async route => {
    const req = route.request(), start = performance.now();
    const url = new URL(req.url());
    const item = { key: apiLabel(url), ok: false };
    const api = url.pathname.startsWith("/api/");
    const row = state.row;
    if (api) {
      state.pending.set(req, item.key);
      row.apis.push(item);
    }
    let r, unlock;
    try {
      const login = req.method() === "POST" && url.href === ORIGIN + "/api/auth/login" && state.login;
      let body;
      try { body = req.postDataJSON(); } catch { /* no JSON */ }
      if (login) {
        state.login = false;
        must(body?.adminId === owner.adminId && body.password === owner.password, "unexpected-login");
      } else checkRequest(url, req.method(), body, reads, calibrated);
      const list = url.pathname === TURN || (url.pathname === "/api/admin/audit" && !url.searchParams.has("includeSummary"));
      if (list) {
        item.schema = url.searchParams.get("traceSchema") === "1" ? "trace" : "legacy";
        item.hours = url.searchParams.get("hours");
        item.accessClass = url.searchParams.get("accessClass");
        item.since = url.searchParams.get("since");
        item.until = url.searchParams.get("until");
        // An automatic fallback is evidence, never an instruction to issue an unsafe second query.
        must(item.schema === "trace", "unexpected-fallback");
      }
      if (url.pathname.startsWith("/api/admin/audit")) {
        const previous = sequence;
        sequence = new Promise(resolve => { unlock = resolve; });
        await previous;
      }
      if (state.fault) throw state.fault;
      await check();
      r = await route.fetch(options);
      item.status = r.status();
      must(r.ok(), "resource-http");
      if (api && r.headers()["content-type"]?.includes("json")) {
        const payload = await r.json();
        must(payload?.ok !== false, "api-error");
        if (item.key !== "other") must(payload?.ok === true && payload.data != null, "api-envelope");
        if (item.key === "health") identity(payload.data, state.sha);
        if (item.key === "diff") must(Array.isArray(payload.data.files), "diff-body");
        if (item.key === "semantic-assets/releases") must(Array.isArray(payload.data.records), "releases-body");
        if (item.key === "project" && row.id === "direct:/connections") {
          must(Array.isArray(payload.data.connections), "project-body");
          for (const connection of payload.data.connections.filter(c => c.origin !== "hive")) {
            must(typeof connection.id === "string" && connection.id, "connection-id");
            original.add(connection.id);
          }
        }
        if (item.key.startsWith("connections/*/")) {
          const id = decodeURIComponent(url.pathname.split("/")[3]);
          if (item.key.endsWith("/test")) {
            must(payload.data.status === "ok", "probe-status");
            probed.add(id);
          } else {
            must(payload.data.connectionId === id && Array.isArray(payload.data.schemas), "probe-body");
            if (item.key.endsWith("/live-schemas")) must(payload.data.status === "ok", "schema-status");
            live.add(id + item.key);
          }
        }
        if (list) {
          const read = payload.data.traceRead;
          must(Array.isArray(payload.data.entries) && Number.isSafeInteger(payload.data.total) &&
            typeof read?.readToken === "string" && read.readToken && read.filters, "list-trace");
          reads.set(read.readToken, { view: url.pathname === TURN ? "turns" : "calls", filters: read.filters });
        }
      } else if (api && item.key !== "other") throw new CheckError("api-non-json");
      if (login) state.logged = true;
      await route.fulfill({ response: r });
      item.ok = true;
    } catch (e) {
      fail(e);
      await route.abort().catch(() => {});
    } finally {
      unlock?.();
      if (api) {
        item.ms = ms(start);
        state.last = performance.now();
        state.pending.delete(req);
      }
      await r?.dispose().catch(() => {});
    }
  });
  return state;
}

function inspect({ href, selector }) {
  const target = new URL(href, location.origin);
  const visible = s => Array.from(document.querySelectorAll(s))
    .some(n => n.getClientRects().length && getComputedStyle(n).visibility !== "hidden");
  const failed = visible('main [role=alert],main .pl-error,.pl-async-region--error,[data-testid="audit-summary-degraded-notice"],[data-testid="audit-summary-error-notice"],[data-testid="ops-service-health-critical"]');
  const busy = visible('main [aria-busy=true],[data-testid=async-region-pending],[data-testid=governance-stats-loading]');
  const statuses = [...document.querySelectorAll(".pl-connection-health-status")].map(n => n.innerText.trim());
  return {
    focus: document.visibilityState === "visible" && document.hasFocus(),
    routeOK: location.pathname === target.pathname && [...target.searchParams].every(([k,v]) => new URL(location.href).searchParams.get(k) === v),
    error: failed || location.pathname === "/login" || statuses.some(s => /^(不可用|不通)/.test(s)),
    visible: visible(selector),
    ready: !busy && !statuses.some(s => s.startsWith("探测中")) &&
      (target.pathname === "/publish/workbench" ? visible('[data-testid=workbench-refresh]:not(:disabled)') :
        visible('main :is(button,a[href],select,input):not(:disabled), [aria-current=page]')),
  };
}

async function menu(page, route) {
  const link = page.locator('nav.pl-nav a[href="' + route + '"]');
  if (!(await link.isVisible())) await link.locator("xpath=ancestor::section[1]").locator("button[aria-expanded]").click();
  await link.click();
}

async function sweep(p, state, input, checkpoint, report) {
  const verify = () => { if (state.fault) throw state.fault; };
  async function action(id, href, trigger, selector, required = [], selected) {
    await checkpoint();
    verify();
    must(!state.pending.size, "prior-request-pending");
    const row = state.row = { id, apis: [], pending: [], ready: false };
    report.checks.push(row);
    state.connections.probed.clear();
    state.connections.live.clear();
    const start = performance.now();
    try {
      await budget((async () => {
        await trigger();
        let stable = 0;
        while (ms(start) <= LIMIT) {
          verify();
          const view = await p.evaluate(inspect, { href, selector });
          must(view.focus && !view.error, "page-error-or-focus");
          if (view.routeOK && view.visible) row.visibleMs ??= ms(start);
          const active = !selected || await selected.getAttribute("aria-selected") === "true";
          if (view.visible && view.routeOK && view.ready && active && !state.pending.size &&
            performance.now() - Math.max(start, state.last) >= 350) {
            if (++stable >= 2) {
              if (href === "/admin/version") {
                const sha = await p.getByTestId("version-info-sha").getAttribute("title");
                must(sha === input.sha, "wrong-dom-sha");
                row.domSha = sha;
              }
              row.readyMs = ms(start);
              Object.assign(row, view);
              return;
            }
          } else stable = 0;
          await delay(60);
        }
        throw new CheckError("page-deadline");
      })(), LIMIT, "page-deadline");
    } finally {
      if (!row.ready) state.fault ??= new CheckError("unfinished-page");
      row.pending = [...state.pending.values()];
      row.elapsedMs = ms(start);
    }
    verify();
    assertPage(row, required);
    if (href === "/connections") {
      const { original, live, probed } = state.connections;
      must(original.size > 0, "no-testable-connections", "BLOCKED");
      for (const id of original) {
        must(probed.has(id) && live.has(id + "connections/*/live-schemas") &&
          live.has(id + "connections/*/table-diff"), "connection-check-missing", "BLOCKED");
      }
      row.connections = original.size;
    }
    await checkpoint();
    if (!id.startsWith("away:")) report.completedPages++;
  }

  for (const [route, [ids, ...required]] of Object.entries(manifest.pages)) {
    await action("direct:" + route, route, async () => {
      const doc = await p.goto(ORIGIN + route, { waitUntil: "domcontentloaded" });
      must(doc?.status() === 200, "navigation-http");
    }, selectors(ids), required);
    if (!navigation.includes(route)) continue;
    const away = route === "/overview" ? "/admin/version" : "/overview";
    for (const mode of ["menu", "return"]) {
      await action("away:" + mode + route, away, () => menu(p, away), selectors(manifest.pages[away][0]));
      await action(mode + ":" + route, route, () => menu(p, route), selectors(ids));
    }
    const detail = manifest.details[route];
    let here = route;
    if (detail) {
      here = input.oracle.details[route];
      const link = p.locator(detail.link).and(p.locator('a[href="' + here + '"]'));
      must(await link.count() === 1, "missing-detail-seed", "BLOCKED");
      await action("detail:" + route, here, () => link.click(), detail.ready);
    }
    for (const group of manifest.tabs.filter(t => (t.owner || t.detailOf) === route && t.mode === "measure")) {
      const tabs = [...group.tabs];
      if (await control(p, tabs[0].select).getAttribute("aria-selected") === "true") tabs.push(tabs.shift());
      for (const tab of tabs) {
        const tabControl = control(p, tab.select);
        const selector = tab.panel || (detail ? detail.ready : selectors(ids));
        const target = route === "/admin/audit" ? '[data-testid="audit-' + tab.key + '-table"]' : selector;
        await action(["tab",route,group.tablist,tab.key].join(":"), here, async () => {
          must(await tabControl.getAttribute("aria-selected") !== "true", "tab-no-transition");
          await tabControl.click();
        }, target, [], tabControl);
      }
    }
  }
  verify();
  checkCoverage(report.checks.map(c => c.id).filter(id => !id.startsWith("away:") && id !== "login"));
}

const positive = x => Number.isSafeInteger(x) && x > 0;
const valid = (x, re) => typeof x === "string" && re.test(x);

export async function runWeb(input = {}) {
  const { runId, sha, generation, attempt, credentials, oracle, signal } = input;
  const report = {
    runId: valid(runId, /^[a-zA-Z0-9_-]{1,80}$/) ? runId : null,
    sha: valid(sha, /^[0-9a-f]{40}$/) ? sha : null,
    generation: valid(generation, /^[A-Za-z0-9_-]{1,80}$/) ? generation : null, attempt: positive(attempt) ? attempt : null,
    manifestHash, expectedPages: expectedPages.length, completedPages: 0,
    expectedAudits: 6, completedAudits: 0, checks: [], verdict: "BLOCKED", reason: "admission"
  };
  const start = performance.now();
  let browser, ctx, page, state, logged = false;
  const stop = () => { void browser?.close().catch(() => {}); };
  const check = async () => {
    if (state?.fault) throw state.fault;
    must(!signal?.aborted && ms(start) < 25 * 60000, "interrupted", "BLOCKED");
    const gate = await budget(Promise.resolve(input.guard()), 1800, "guard-timeout");
    must(gate?.authorized === true, "no-admission", "BLOCKED");
    must(gate.healthy === true && gate.generation === generation && gate.sha === sha, "probe-or-generation");
    must(!signal?.aborted, "interrupted", "BLOCKED");
    if (state?.fault) throw state.fault;
  };
  const record = e => {
    const { message, verdict } = safe(e);
    report.verdict = verdict;
    report.reason = message;
  };
  try {
    must(report.runId && report.sha && report.generation && report.attempt && typeof input.guard === "function",
      "invalid-run", "BLOCKED");
    await check();
    for (const user of [credentials?.owner, credentials?.operator]) {
      must(typeof user?.adminId === "string" && user.adminId.trim() &&
        typeof user.password === "string" && user.password, "credentials", "BLOCKED");
    }
    must(credentials.owner.adminId !== credentials.operator.adminId, "same-account", "BLOCKED");
    must(oracle?.sha === sha && oracle.runId === runId && oracle.attempt === attempt &&
      oracle.generation === generation && oracle.manifestHash === manifestHash &&
      oracle.ownerId === credentials.owner.adminId, "unbound-oracle", "BLOCKED");
    const plan = auditPlan(oracle);
    for (const base of Object.keys(manifest.details)) {
      const detail = oracle.details?.[base];
      must(typeof detail === "string", "unsafe-seed", "BLOCKED");
      const tail = detail.slice(base.length + 1).split("/");
      must(detail?.startsWith(base + "/") && tail.length === (base === "/catalog" ? 3 : 1) &&
        tail.every(x => /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,100}$/.test(x)), "unsafe-seed", "BLOCKED");
    }
    let chromium = input.chromium;
    if (!chromium) {
      try { chromium = requireUI("@playwright/test").chromium; }
      catch { throw new CheckError("playwright-unavailable", "BLOCKED"); }
    }
    await check();
    signal?.addEventListener("abort", stop, { once: true });
    browser = await chromium.launch({ headless: false, timeout: LIMIT,
      args: ["--disable-background-networking", "--disable-sync"] });
    await check();
    ctx = await browser.newContext(meta);
    identity((await request(ctx, "/api/health")).data, sha);
    page = await ctx.newPage();
    page.setDefaultTimeout(LIMIT);
    state = await observe(ctx, page, check, credentials.owner, oracle.calibratedNonAudit === true);
    state.sha = sha;
    await page.bringToFront();
    const login = ORIGIN + "/login";
    must((await page.goto(login, { waitUntil: "domcontentloaded" }))?.status() === 200 && page.url() === login,
      "login-route");
    await check();
    await page.locator("input[autocomplete=username]").fill(credentials.owner.adminId);
    await page.locator("#login-password").fill(credentials.owner.password);
    state.login = true;
    await Promise.all([page.waitForURL(u => u.origin === ORIGIN && u.pathname !== "/login"),
      page.locator("form button[type=submit]").click()]);
    logged = true;
    must(!state.login, "login-missing");
    await check();
    await me(ctx, credentials.owner, "owner");
    await check();
    await operatorDenial(browser, credentials.operator, check);
    report.operatorDenied = true;
    while (state.pending.size || performance.now() - state.last < 350) {
      await check();
      must(ms(start) < 90000, "landing-timeout");
      await delay(60);
    }
    await sweep(page, state, input, check, report);
    await check();
    must(!state.pending.size, "pending-at-end");
    await page.close();
    await me(ctx, credentials.owner, "owner");
    await runAudits(ctx, plan, check, report);
    await check();
    must(report.completedPages === expectedPages.length && report.completedAudits === 6, "incomplete", "BLOCKED");
    report.verdict = "PASS";
    report.reason = "complete";
  } catch (e) {
    record(state?.fault || e);
  } finally {
    signal?.removeEventListener("abort", stop);
    const cleanup = async fn => {
      try { await budget(fn(), LIMIT, "cleanup-timeout"); }
      catch (e) {
        report.cleanupFailed = true;
        if (report.verdict === "PASS") record(e);
      }
    };
    if (logged || state?.logged)
      await cleanup(() => request(ctx, "/api/auth/logout", {}));
    if (ctx) await cleanup(() => ctx.close());
    if (browser) await cleanup(() => browser.close());
    report.elapsedMs = ms(start);
  }
  return report;
}
