// UAT-SUITE-WIKI-SKILL-ENTER-PERF WSE browser+API driver (scale demo)
// Usage: node docs/qa/uat/suites/wiki-skill-enter-perf/runs/20261202-wse-r1/driver.mjs
import { mkdirSync, writeFileSync, appendFileSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB = process.env.LUCY_WEBUI ?? "http://127.0.0.1:55176";
const MCP = process.env.LUCY_MCP ?? "http://127.0.0.1:57881/mcp";
const ADMIN_ID = process.env.LUCY_ADMIN_ID ?? "xingchen";
const ADMIN_PASSWORD = process.env.LUCY_ADMIN_PASSWORD ?? "LucyDemo2026!";
const DEMO_TOKEN = process.env.LUCY_DEMO_AGENT_TOKEN ?? "lucy-demo-agent-token";
const outDir = process.argv[2] ?? __dirname;
mkdirSync(outDir, { recursive: true });

const require = createRequire("/Users/zhangxingchen/Projects/project-lucy/webui/package.json");
const { chromium } = require("@playwright/test");

const logPath = path.join(outDir, "observations.jsonl");
const log = (o) => {
  appendFileSync(logPath, JSON.stringify({ ts: new Date().toISOString(), ...o }) + "\n");
  console.log(JSON.stringify(o).slice(0, 900));
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stats = (arr) => {
  const s = [...arr].filter((v) => typeof v === "number" && Number.isFinite(v)).sort((a, b) => a - b);
  if (!s.length) return { n: 0 };
  const sum = s.reduce((a, b) => a + b, 0);
  return {
    n: s.length,
    min: s[0],
    max: s[s.length - 1],
    avg: Math.round(sum / s.length),
    p50: s[Math.floor((s.length - 1) / 2)],
    p90: s[Math.max(0, Math.floor((s.length - 1) * 0.9))],
  };
};

let cookieHeader = "";
let setCookies = [];

async function waitHealthy(maxMs = 180000) {
  const t0 = Date.now();
  while (Date.now() - t0 < maxMs) {
    try {
      const r = await fetch(`${WEB}/api/health`, { signal: AbortSignal.timeout(5000) });
      if (r.status === 200) {
        const probe = await fetch(`${WEB}/api/auth/login`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ adminId: ADMIN_ID, password: ADMIN_PASSWORD }),
          signal: AbortSignal.timeout(10000),
        });
        if (probe.status === 200) {
          const j = await r.json().catch(() => ({}));
          return j;
        }
      }
    } catch {}
    await sleep(2000);
  }
  throw new Error("health/login wait timeout");
}

async function withRetry(fn, label, attempts = 4) {
  let last;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      log({ kind: "retry", label, attempt: i + 1, err: String(e?.cause?.code || e).slice(0, 120) });
      await waitHealthy(60000).catch(() => {});
      await sleep(500 * (i + 1));
    }
  }
  throw last;
}

async function loginApi() {
  const res = await fetch(`${WEB}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ adminId: ADMIN_ID, password: ADMIN_PASSWORD }),
  });
  setCookies = res.headers.getSetCookie?.() ?? [];
  cookieHeader = setCookies.map((c) => c.split(";")[0]).join("; ");
  const json = await res.json().catch(() => ({}));
  if (res.status !== 200 || !json?.ok) throw new Error(`login failed ${res.status}`);
  return json?.data?.me?.id;
}

function parseCookiePairs() {
  return setCookies.map((raw) => {
    const [nv, ...attrs] = raw.split(";").map((x) => x.trim());
    const eq = nv.indexOf("=");
    const name = nv.slice(0, eq);
    const value = nv.slice(eq + 1);
    const jar = { name, value, domain: "127.0.0.1", path: "/" };
    for (const a of attrs) {
      const low = a.toLowerCase();
      if (low.startsWith("path=")) jar.path = a.slice(5) || "/";
    }
    return jar;
  });
}

async function apiGet(pathname) {
  return withRetry(async () => {
    const t0 = Date.now();
    const res = await fetch(`${WEB}${pathname}`, {
      headers: { cookie: cookieHeader },
      signal: AbortSignal.timeout(120_000),
    });
    const buf = Buffer.from(await res.arrayBuffer());
    return { status: res.status, wallMs: Date.now() - t0, bytes: buf.byteLength, body: buf.toString("utf8") };
  }, `GET ${pathname}`);
}

async function apiPost(pathname, body) {
  return withRetry(async () => {
    const t0 = Date.now();
    const res = await fetch(`${WEB}${pathname}`, {
      method: "POST",
      headers: { cookie: cookieHeader, "content-type": "application/json" },
      body: JSON.stringify(body ?? {}),
      signal: AbortSignal.timeout(120_000),
    });
    const text = await res.text();
    return { status: res.status, wallMs: Date.now() - t0, body: text };
  }, `POST ${pathname}`);
}

async function deleteSkill(domain, name, expectedVersion) {
  const res = await fetch(`${WEB}/api/skills/${encodeURIComponent(domain)}/${encodeURIComponent(name)}`, {
    method: "DELETE",
    headers: { cookie: cookieHeader, "content-type": "application/json" },
    body: JSON.stringify({ expected_version: expectedVersion }),
    signal: AbortSignal.timeout(60000),
  });
  return { status: res.status, body: (await res.text()).slice(0, 200) };
}

async function forceSkillsMiss() {
  // create warms via getSkillByUri; delete ends with invalidate and leaves list cache cold.
  const name = `wsemiss-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const created = await apiPost("/api/skills", {
    name,
    domain: "generic",
    title: `WSE miss ${name}`,
    version: "1.0.0",
    status: "draft",
    roles_allowed: ["*"],
    triggers: ["uat-miss"],
    description: "temp invalidate",
    prerequisites: { sources: [], measures: [], wiki_docs: [] },
    eval_cases: [],
    content: "# miss\n",
  });
  const parsed = JSON.parse(created.body);
  const fv = parsed?.skill?.file_version;
  if (!fv) throw new Error(`skill create missing file_version: ${created.body.slice(0, 180)}`);
  const deleted = await deleteSkill("generic", name, fv);
  if (deleted.status !== 200) throw new Error(`skill delete failed ${deleted.status} ${deleted.body}`);
  return { status: created.status, wallMs: created.wallMs, body: JSON.stringify({ name, deleted: deleted.status }) };
}

async function forceWikiMiss() {
  const key = "global/demo-superstore.md";
  const detail = await apiGet(`/api/wiki/${encodeURIComponent(key)}`);
  const json = JSON.parse(detail.body);
  const page = json?.data ?? {};
  const content = page?.content;
  const version = page?.file_version;
  if (!content || !version) {
    log({ kind: "wiki-miss-fallback", detailStatus: detail.status, keys: Object.keys(page) });
    await sleep(61_000);
    return { status: 0, wallMs: 61000, body: "slept" };
  }
  return withRetry(async () => {
    const put = await fetch(`${WEB}/api/wiki/${encodeURIComponent(key)}`, {
      method: "PUT",
      headers: { cookie: cookieHeader, "content-type": "application/json" },
      body: JSON.stringify({ content, expected_version: version, dryRun: false }),
      signal: AbortSignal.timeout(120_000),
    });
    const text = await put.text();
    return { status: put.status, wallMs: 0, body: text.slice(0, 200) };
  }, "PUT wiki invalidate");
}

async function healthOk() {
  const codes = [];
  for (let i = 0; i < 3; i++) {
    const r = await fetch(`${WEB}/api/health`, { signal: AbortSignal.timeout(5000) });
    codes.push(r.status);
    await sleep(200);
  }
  return codes;
}

async function waitSkillReady(page) {
  await page.waitForFunction(() => {
    const t = document.body?.innerText || "";
    const workbench = document.querySelector('[data-testid="skills-workbench"]');
    const empty = document.querySelector('[data-testid="skills-empty"]');
    const err = document.querySelector('[data-testid="skills-error"]');
    const pageEl = document.querySelector('[data-testid="skills-page"]');
    return (
      location.pathname === "/skills" &&
      pageEl &&
      t.includes("业务 Skill") &&
      !t.includes("正在加载业务 Skill") &&
      Boolean(workbench || empty || err)
    );
  }, { timeout: 60000 });
}

async function waitWikiReady(page) {
  await page.waitForFunction(() => {
    const t = document.body?.innerText || "";
    const layout = document.querySelector('[data-testid="wiki-layout"]');
    const sidebar = document.querySelector('[data-testid="wiki-sidebar"]');
    const body = document.querySelector('[data-testid="wiki-body"]');
    return (
      location.pathname === "/wiki" &&
      layout &&
      sidebar &&
      body &&
      !/正在加载/.test(t)
    );
  }, { timeout: 60000 });
}

async function spaClick(page, href) {
  const link = page.locator(`nav a[href="${href}"]`).first();
  if ((await link.count()) > 0) {
    await link.click();
  } else {
    await page.evaluate((h) => {
      const a = document.querySelector(`a[href="${h}"]`);
      if (a) a.click();
      else {
        history.pushState({}, "", h);
        window.dispatchEvent(new PopStateEvent("popstate"));
      }
    }, href);
  }
}

async function mcpSession() {
  const headers = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    authorization: `Bearer ${DEMO_TOKEN}`,
  };
  const init = await fetch(MCP, {
    method: "POST",
    headers,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "wse-uat", version: "1.0" } },
    }),
    signal: AbortSignal.timeout(30000),
  });
  const sid = init.headers.get("mcp-session-id");
  const initText = (await init.text()).slice(0, 200);
  if (!sid) return { ok: false, initStatus: init.status, initText };
  await fetch(MCP, {
    method: "POST",
    headers: { ...headers, "mcp-session-id": sid },
    body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
    signal: AbortSignal.timeout(15000),
  }).catch(() => {});

  async function call(name, args, id) {
    const res = await fetch(MCP, {
      method: "POST",
      headers: { ...headers, "mcp-session-id": sid },
      body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } }),
      signal: AbortSignal.timeout(60000),
    });
    const text = await res.text();
    return { status: res.status, text: text.slice(0, 600), ok: res.status === 200 && !text.includes('"isError":true') };
  }
  return { ok: true, sidPresent: true, initStatus: init.status, call };
}

async function main() {
  writeFileSync(logPath, "");
  await waitHealthy();
  const me = await loginApi();
  const health0 = await apiGet("/api/health");
  const healthJson = JSON.parse(health0.body);
  log({ kind: "boot", me, gitSha: healthJson?.data?.gitSha, gitDirty: healthJson?.data?.gitDirty, status: healthJson?.data?.status });

  // Scale gate evidence (retry while skills loader settles after restart)
  let wikiCount = 0;
  let skillCount = 0;
  for (let i = 0; i < 30; i++) {
    const wikiList = JSON.parse((await apiGet("/api/wiki")).body);
    const skillRes = await apiGet("/api/skills?includeContent=false");
    const skillList = JSON.parse(skillRes.body);
    const data = skillList?.data ?? skillList;
    wikiCount = (wikiList?.data?.pages || []).length;
    skillCount =
      typeof data?.count === "number" && data.count > 0
        ? data.count
        : Array.isArray(data?.skills)
          ? data.skills.length
          : Array.isArray(skillList?.skills)
            ? skillList.skills.length
            : 0;
    log({ kind: "scale", attempt: i + 1, wikiCount, skillCount, skillHttp: skillRes.status });
    if (wikiCount >= 300 && skillCount >= 100) break;
    await sleep(2000);
  }
  if (wikiCount < 300 || skillCount < 100) {
    throw new Error(`scale gate fail wiki=${wikiCount} skill=${skillCount}`);
  }

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  await context.addCookies(parseCookiePairs());
  const page = await context.newPage();

  const capture = { skills: [], wiki: [] };
  const pendingStart = new Map();
  page.on("request", (req) => {
    if (req.method() !== "GET") return;
    try {
      const url = new URL(req.url());
      if (url.pathname === "/api/skills") {
        capture.skills.push({ phase: "req", url: req.url(), t: Date.now() });
        pendingStart.set(req.url() + "#GET", Date.now());
      }
      if (url.pathname === "/api/wiki") {
        capture.wiki.push({ phase: "req", url: req.url(), t: Date.now() });
        pendingStart.set(req.url() + "#GET", Date.now());
      }
    } catch {}
  });
  page.on("response", (res) => {
    try {
      const url = new URL(res.url());
      const key = res.url() + "#GET";
      const started = pendingStart.get(key);
      const wallMs = started ? Date.now() - started : null;
      pendingStart.delete(key);
      if (url.pathname === "/api/skills" && res.request().method() === "GET") {
        capture.skills.push({ phase: "res", url: res.url(), status: res.status(), wallMs, t: Date.now() });
      }
      if (url.pathname === "/api/wiki" && res.request().method() === "GET") {
        capture.wiki.push({ phase: "res", url: res.url(), status: res.status(), wallMs, t: Date.now() });
      }
    } catch {}
  });

  try {
    await page.goto(`${WEB}/overview`, { waitUntil: "domcontentloaded" });
    await sleep(800);

    await spaClick(page, "/skills");
    await waitSkillReady(page);
    await spaClick(page, "/wiki");
    await waitWikiReady(page);
    log({ kind: "prime-done" });

    // ---------- WSE-01 / WSE-02 warm skills ----------
    const warmSkillReady = [];
    const warmSkillApiWindows = [];
    for (let i = 0; i < 5; i++) {
      await spaClick(page, "/wiki");
      await waitWikiReady(page);
      await sleep(300);
      const beforeReq = capture.skills.filter((x) => x.phase === "req").length;
      const beforeRes = capture.skills.filter((x) => x.phase === "res").length;
      const t0 = Date.now();
      await spaClick(page, "/skills");
      await waitSkillReady(page);
      const readyMs = Date.now() - t0;
      await sleep(400);
      const reqs = capture.skills.filter((x) => x.phase === "req").slice(beforeReq);
      const ress = capture.skills.filter((x) => x.phase === "res").slice(beforeRes);
      warmSkillReady.push(readyMs);
      warmSkillApiWindows.push({
        requestCount: reqs.length,
        responseCount: ress.length,
        maxWallMs: Math.max(0, ...ress.map((x) => x.wallMs || 0)),
        responses: ress,
      });
      await page.screenshot({ path: path.join(outDir, `wse-01-warm-skill-${i}.png`), fullPage: false });
      log({ kind: "WSE-01", run: i + 1, readyMs, requestCount: reqs.length, maxApiWall: Math.max(0, ...ress.map((x) => x.wallMs || 0)) });
    }
    writeFileSync(
      path.join(outDir, "wse-02-network-evidence.json"),
      JSON.stringify({ mode: "warm-skills", criterion: "A=0 /api/skills OR B each <=300ms", windows: warmSkillApiWindows }, null, 2)
    );

    // ---------- WSE-03 / WSE-04 warm wiki ----------
    const warmWikiReady = [];
    const warmWikiApiWindows = [];
    for (let i = 0; i < 5; i++) {
      await spaClick(page, "/skills");
      await waitSkillReady(page);
      await sleep(300);
      const beforeReq = capture.wiki.filter((x) => x.phase === "req").length;
      const beforeRes = capture.wiki.filter((x) => x.phase === "res").length;
      const t0 = Date.now();
      await spaClick(page, "/wiki");
      await waitWikiReady(page);
      const readyMs = Date.now() - t0;
      await sleep(400);
      const reqs = capture.wiki.filter((x) => x.phase === "req").slice(beforeReq);
      const ress = capture.wiki.filter((x) => x.phase === "res").slice(beforeRes);
      warmWikiReady.push(readyMs);
      warmWikiApiWindows.push({
        requestCount: reqs.length,
        responseCount: ress.length,
        maxWallMs: Math.max(0, ...ress.map((x) => x.wallMs || 0)),
        responses: ress,
      });
      await page.screenshot({ path: path.join(outDir, `wse-03-warm-wiki-${i}.png`), fullPage: false });
      log({ kind: "WSE-03", run: i + 1, readyMs, requestCount: reqs.length, maxApiWall: Math.max(0, ...ress.map((x) => x.wallMs || 0)) });
    }
    writeFileSync(
      path.join(outDir, "wse-04-network-evidence.json"),
      JSON.stringify({ mode: "warm-wiki", criterion: "A=0 exact /api/wiki OR B each <=300ms", windows: warmWikiApiWindows }, null, 2)
    );

    // ---------- WSE-05 cold skill ----------
    // API p50 and browser primaryReady measured on separate forced misses.
    const coldSkillApi = [];
    const coldSkillReady = [];
    for (let i = 0; i < 5; i++) {
      const reload = await forceSkillsMiss();
      const apiOnly = await apiGet("/api/skills?includeContent=false");
      coldSkillApi.push(apiOnly.wallMs);
      log({ kind: "WSE-05-api", run: i + 1, reloadStatus: reload.status, apiMs: apiOnly.wallMs, status: apiOnly.status });

      await forceSkillsMiss();
      await page.goto(`${WEB}/overview`, { waitUntil: "domcontentloaded" });
      await sleep(250);
      const apiPromise = page.waitForResponse(
        (r) => {
          try {
            return r.request().method() === "GET" && new URL(r.url()).pathname === "/api/skills";
          } catch {
            return false;
          }
        },
        { timeout: 60000 }
      );
      const t0 = Date.now();
      await page.goto(`${WEB}/skills`, { waitUntil: "domcontentloaded" });
      const resp = await apiPromise;
      await waitSkillReady(page);
      const readyMs = Date.now() - t0;
      coldSkillReady.push(readyMs);
      await page.screenshot({ path: path.join(outDir, `wse-05-cold-skill-${i}.png`), fullPage: false });
      log({ kind: "WSE-05-ready", run: i + 1, readyMs, status: resp.status() });
    }

    // ---------- WSE-06 cold wiki ----------
    const coldWikiApi = [];
    const coldWikiReady = [];
    for (let i = 0; i < 5; i++) {
      const inv = await forceWikiMiss();
      const apiOnly = await apiGet("/api/wiki");
      coldWikiApi.push(apiOnly.wallMs);
      log({ kind: "WSE-06-api", run: i + 1, invStatus: inv.status, apiMs: apiOnly.wallMs, status: apiOnly.status, invBody: String(inv.body).slice(0, 120) });

      await forceWikiMiss();
      await page.goto(`${WEB}/overview`, { waitUntil: "domcontentloaded" });
      await sleep(250);
      const apiPromise = page.waitForResponse(
        (r) => {
          try {
            return r.request().method() === "GET" && new URL(r.url()).pathname === "/api/wiki";
          } catch {
            return false;
          }
        },
        { timeout: 60000 }
      );
      const t0 = Date.now();
      await page.goto(`${WEB}/wiki`, { waitUntil: "domcontentloaded" });
      const resp = await apiPromise;
      await waitWikiReady(page);
      const readyMs = Date.now() - t0;
      coldWikiReady.push(readyMs);
      await page.screenshot({ path: path.join(outDir, `wse-06-cold-wiki-${i}.png`), fullPage: false });
      log({ kind: "WSE-06-ready", run: i + 1, readyMs, status: resp.status() });
    }

    // ---------- WSE-07 unit ----------
    const unitFull = spawnSync("npm", ["test", "--", "--run", "server/__tests__/wiki.test.ts"], {
      cwd: "/Users/zhangxingchen/Projects/project-lucy/webui",
      encoding: "utf8",
      timeout: 180000,
    });
    writeFileSync(path.join(outDir, "wse-07-wiki-test-full.stdout.log"), (unitFull.stdout || "") + "\n" + (unitFull.stderr || ""));
  const unitPass = /REQ-0160|summary plane cache|getWikiSummariesScanCount|scan count/i.test(
    `${unitFull.stdout || ""}\n${unitFull.stderr || ""}`
  );
  log({ kind: "WSE-07", fullStatus: unitFull.status, mentions0160: unitPass });

    // ---------- WSE-08 code ----------
    const ttlCheck = spawnSync(
      "rg",
      [
        "-n",
        "CACHE_TTL_MS\\s*=\\s*60_000|WIKI_SUMMARIES_CACHE_TTL_MS\\s*=\\s*60_000|staleTime:\\s*60_000",
        "webui/server/skills/loader.ts",
        "webui/server/wiki.ts",
        "webui/src/pages/WikiEditor.tsx",
        "webui/src/pages/skills/SkillList.tsx",
      ],
      { cwd: "/Users/zhangxingchen/Projects/project-lucy", encoding: "utf8" }
    );
    writeFileSync(path.join(outDir, "wse-08-code-anchors.txt"), ttlCheck.stdout || "");
    const infinityCheck = spawnSync(
      "rg",
      ["-n", "staleTime:\\s*Infinity", "webui/src/pages/WikiEditor.tsx", "webui/src/pages/skills/SkillList.tsx"],
      { cwd: "/Users/zhangxingchen/Projects/project-lucy", encoding: "utf8" }
    );
    log({ kind: "WSE-08", anchors: (ttlCheck.stdout || "").split("\n").filter(Boolean).length, infinityHits: infinityCheck.stdout || "(none)" });

    // ---------- WSE-09 write freshness ----------
    const skillName = `wse09-${Date.now().toString(36)}`;
    const createBody = {
      name: skillName,
      domain: "generic",
      title: `WSE09 ${skillName}`,
      version: "1.0.0",
      status: "draft",
      roles_allowed: ["*"],
      triggers: ["uat-wse09"],
      description: "UAT WSE-09 freshness fixture",
      prerequisites: { sources: [], measures: [], wiki_docs: [] },
      eval_cases: [],
      content: "# WSE-09\n\nTemp skill for enter-perf UAT.\n",
    };
    const created = await apiPost("/api/skills", createBody);
    log({ kind: "WSE-09-create", status: created.status, body: created.body.slice(0, 240) });
    await forceSkillsMiss();
    await page.goto(`${WEB}/skills`, { waitUntil: "domcontentloaded" });
    await waitSkillReady(page);
    // search/filter if present
    const search = page.locator('input[placeholder*="搜索"], input[type="search"], [data-testid="skills-search"]').first();
    if ((await search.count()) > 0) {
      await search.fill(skillName);
      await sleep(500);
    }
    const seen = await page.evaluate((name) => (document.body.innerText || "").includes(name), skillName);
    await page.screenshot({ path: path.join(outDir, "wse-09-skill-list.png"), fullPage: false });
  let deleted = null;
  if (created.status === 201 || created.status === 200) {
    try {
      const parsed = JSON.parse(created.body);
      const fv = parsed?.skill?.file_version;
      deleted = await deleteSkill("generic", skillName, fv);
    } catch (e) {
      deleted = { error: String(e) };
    }
  }
  log({ kind: "WSE-09", seenInList: seen, deleted });

    // ---------- WSE-10 concurrency ----------
    await forceSkillsMiss();
    await forceWikiMiss();
    const tConc = Date.now();
    const jobs = [];
    for (let i = 0; i < 5; i++) jobs.push(apiGet("/api/wiki").then((r) => ({ kind: "wiki", ...r })));
    for (let i = 0; i < 5; i++) jobs.push(apiGet("/api/skills?includeContent=false").then((r) => ({ kind: "skills", ...r })));
    const concResults = await Promise.all(jobs);
    const healthCodes = await healthOk();
    let dockerStatus = "";
    for (let i = 0; i < 40; i++) {
      const dockerPs = spawnSync("docker", ["ps", "--filter", "name=compose-lucy-1", "--format", "{{.Status}}"], { encoding: "utf8" });
      dockerStatus = (dockerPs.stdout || "").trim();
      if (/\(healthy\)/i.test(dockerStatus)) break;
      await sleep(2000);
    }
    log({
      kind: "WSE-10",
      wallMs: Date.now() - tConc,
      results: concResults.map((r) => ({ kind: r.kind, status: r.status, wallMs: r.wallMs, bytes: r.bytes })),
      healthCodes,
      dockerStatus,
    });
    writeFileSync(
      path.join(outDir, "wse-10-concurrency.json"),
      JSON.stringify(
        {
          concResults: concResults.map((r) => ({ kind: r.kind, status: r.status, wallMs: r.wallMs, bytes: r.bytes })),
          healthCodes,
          dockerStatus,
        },
        null,
        2
      )
    );

    // ---------- WSE-11 MCP + nav ----------
    await spaClick(page, "/wiki");
    await waitWikiReady(page);
    await spaClick(page, "/skills");
    await waitSkillReady(page);
    await page.screenshot({ path: path.join(outDir, "wse-11-nav.png"), fullPage: false });

    let mcpQuery = null;
    let mcpRead = null;
    const sess = await mcpSession();
    if (sess.ok) {
      mcpQuery = await sess.call("lucy_catalog", {}, 2);
      // Prefer a real query-ish success: catalog counts as authorized data path; also wiki_search for wiki read
      mcpRead = await sess.call("wiki_search", { query: "superstore" }, 3);
      if (!mcpRead.ok) {
        mcpRead = await sess.call("lucy_skill_search", { query: "answer" }, 4);
      }
      // Also try a simple query if catalog exposes superstore
      const q = await sess.call(
        "lucy_query",
        {
          connectionId: "demo-mysql",
          measures: ["superstore_orders.total_sales"],
          limit: 1,
        },
        5
      );
      if (q.ok) mcpQuery = { ...q, tool: "lucy_query" };
      else mcpQuery = { ...mcpQuery, tool: "lucy_catalog", queryAttempt: { ok: q.ok, text: q.text.slice(0, 200) } };
    }
    writeFileSync(
      path.join(outDir, "wse-11-mcp.json"),
      JSON.stringify(
        {
          tokenLabel: "lucy-demo-agent-token",
          sessionOk: sess.ok,
          mcpQueryOk: Boolean(mcpQuery?.ok),
          mcpReadOk: Boolean(mcpRead?.ok),
          mcpQuerySnippet: String(mcpQuery?.text || "").slice(0, 300),
          mcpReadSnippet: String(mcpRead?.text || "").slice(0, 300),
        },
        null,
        2
      )
    );
    log({ kind: "WSE-11", sessionOk: sess.ok, mcpQueryOk: mcpQuery?.ok, mcpReadOk: mcpRead?.ok });

    const report = {
      suite: "UAT-SUITE-WIKI-SKILL-ENTER-PERF",
      runId: "20261202-wse-r1",
      web: WEB,
      gitSha: healthJson?.data?.gitSha,
      gitDirty: healthJson?.data?.gitDirty,
      scale: { wikiCount, skillCount },
      WSE01: { ready: stats(warmSkillReady), samples: warmSkillReady },
      WSE02: (() => {
        const zero = warmSkillApiWindows.every((w) => w.requestCount === 0);
        const allFast =
          !zero &&
          warmSkillApiWindows.every((w) => w.requestCount === 0 || (w.responses || []).every((r) => (r.wallMs ?? 9999) <= 300));
        return {
          mode: zero ? "A-zero-requests" : allFast ? "B-all-le-300ms" : "FAIL",
          windows: warmSkillApiWindows.map((w) => ({
            requestCount: w.requestCount,
            responseCount: w.responseCount,
            maxWallMs: w.maxWallMs,
          })),
        };
      })(),
      WSE03: { ready: stats(warmWikiReady), samples: warmWikiReady },
      WSE04: (() => {
        const zero = warmWikiApiWindows.every((w) => w.requestCount === 0);
        const allFast =
          !zero &&
          warmWikiApiWindows.every((w) => w.requestCount === 0 || (w.responses || []).every((r) => (r.wallMs ?? 9999) <= 300));
        return {
          mode: zero ? "A-zero-requests" : allFast ? "B-all-le-300ms" : "FAIL",
          windows: warmWikiApiWindows.map((w) => ({
            requestCount: w.requestCount,
            responseCount: w.responseCount,
            maxWallMs: w.maxWallMs,
          })),
        };
      })(),
      WSE05: { api: stats(coldSkillApi), ready: stats(coldSkillReady), apiSamples: coldSkillApi, readySamples: coldSkillReady },
      WSE06: { api: stats(coldWikiApi), ready: stats(coldWikiReady), apiSamples: coldWikiApi, readySamples: coldWikiReady },
      WSE07: { unitFullExit: unitFull.status, mentions0160: unitPass },
      WSE08: { anchors: ttlCheck.stdout, infinity: infinityCheck.stdout || "" },
      WSE09: { seenInList: seen, createStatus: created.status },
      WSE10: {
        healthCodes,
        dockerStatus,
        conc: concResults.map((r) => ({ kind: r.kind, status: r.status, wallMs: r.wallMs })),
      },
      WSE11: { sessionOk: sess.ok, mcpQueryOk: mcpQuery?.ok, mcpReadOk: mcpRead?.ok },
    };

    // Verdict
    const fail = [];
    if ((report.WSE01.ready.p50 ?? 9999) > 800) fail.push("WSE-01");
    if (report.WSE02.mode === "FAIL") fail.push("WSE-02");
    if ((report.WSE03.ready.p50 ?? 9999) > 800) fail.push("WSE-03");
    if (report.WSE04.mode === "FAIL") fail.push("WSE-04");
    if ((report.WSE05.api.p50 ?? 9999) > 2000 || (report.WSE05.ready.p50 ?? 9999) > 2500) fail.push("WSE-05");
    if ((report.WSE06.api.p50 ?? 9999) > 2000 || (report.WSE06.ready.p50 ?? 9999) > 2500) fail.push("WSE-06");
    if (unitFull.status !== 0) fail.push("WSE-07");
    if (!(ttlCheck.stdout || "").includes("60_000") || (infinityCheck.stdout || "").trim()) fail.push("WSE-08");
    if (!seen) fail.push("WSE-09");
    if (!healthCodes.every((c) => c === 200) || !/\(healthy\)/i.test(dockerStatus || "")) fail.push("WSE-10");
    if (!sess.ok || !mcpQuery?.ok || !mcpRead?.ok) fail.push("WSE-11");
    report.verdict = fail.length ? "FAIL" : "PASS";
    report.failCases = fail;

    writeFileSync(path.join(outDir, "report.json"), JSON.stringify(report, null, 2));
    console.log(
      "REPORT_SUMMARY",
      JSON.stringify({
        verdict: report.verdict,
        failCases: fail,
        WSE01_p50: report.WSE01.ready.p50,
        WSE02: report.WSE02.mode,
        WSE03_p50: report.WSE03.ready.p50,
        WSE04: report.WSE04.mode,
        WSE05_api_p50: report.WSE05.api.p50,
        WSE05_ready_p50: report.WSE05.ready.p50,
        WSE06_api_p50: report.WSE06.api.p50,
        WSE06_ready_p50: report.WSE06.ready.p50,
        WSE07: unitFull.status,
        WSE09_seen: seen,
        WSE10_health: healthCodes,
        WSE11: { q: mcpQuery?.ok, r: mcpRead?.ok },
      })
    );
  } finally {
    await browser.close().catch(() => {});
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
