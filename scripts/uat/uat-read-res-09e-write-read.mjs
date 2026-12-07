#!/usr/bin/env node
/**
 * P1-75 UAT-READ-RES-09-E 跑器（写后首读）。
 *
 * 合同：docs/qa/uat/suites/interactive-read-resilience/cases.md §UAT-READ-RES-09（09-E）
 *   每个可写对象至少 5 次「有效保存 → 首读」；首响应 200 且显示本次提交。
 *
 * 用法（demo 栈，纯备注轻量对象）：
 *   LUCY_UAT_PASSWORD=<pwd> node scripts/uat/uat-read-res-09e-write-read.mjs \
 *     --base-url http://127.0.0.1:55176 --admin-id xingchen --rounds 5 --headed=0 \
 *     --out inbox/uat-096-wave2-09e-<date>
 *
 * 流程：登录 → 读 `demo_agent` 的 role → POST 创建临时 Agent `uat-irre-<nonce>` →
 *   每轮 PATCH note=`UAT-IRRE-<nonce>-<i>` → 新 context 冷读 `/admin/agents` →
 *   页面文本含标记 + roster API 含标记 → 判定 → 结束 DELETE 清理（建出来的才清）。
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function arg(argv, name, def) {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : def;
}

function flag(argv, name) {
  return argv.includes(`--${name}`);
}

export function buildMarker(nonce, round) {
  return `UAT-IRRE-${nonce}-${round}`;
}

/** 单轮判定：写 200 且非 dryRun 语义、导航成功、页面与 roster 均可见本轮标记。 */
export function judgeRound(result) {
  if (!result.writeOk) return false;
  if (result.navError) return false;
  if (!result.pageShowsMarker) return false;
  if (!result.rosterShowsMarker) return false;
  return true;
}

export function judgeWriteRead(results) {
  const passed = results.filter((r) => judgeRound(r)).length;
  return {
    verdict: results.length > 0 && passed === results.length ? "PASS" : "FAIL",
    passed,
    total: results.length
  };
}

async function apiFetch(baseUrl, cookiePair, method, api, body) {
  // DELETE 无 body 时不能带 JSON content-type（Fastify 会拒绝空体）。
  const headers = body === undefined
    ? { cookie: cookiePair }
    : { "content-type": "application/json", cookie: cookiePair };
  return fetch(`${baseUrl}${api}`, {
    method,
    headers,
    ...(body ? { body: JSON.stringify(body) } : {})
  });
}

function parseCookiePair(pair) {
  const eq = pair.indexOf("=");
  return { name: pair.slice(0, eq), value: decodeURIComponent(pair.slice(eq + 1)) };
}

async function main(argv) {
  const baseUrl = arg(argv, "base-url", "http://127.0.0.1:55176").replace(/\/$/, "");
  const adminId = arg(argv, "admin-id", "uat_runner");
  const password = process.env.LUCY_UAT_PASSWORD ?? arg(argv, "password", "");
  const rounds = Number(arg(argv, "rounds", "5"));
  const outDir = arg(argv, "out", path.join(ROOT, "inbox", `uat-096-wave2-09e-${new Date().toISOString().slice(0, 10)}`));
  const headed = !flag(argv, "headed=0");
  const reuseAgentId = arg(argv, "agent-id", "");

  const nonce = Math.random().toString(16).slice(2, 10);
  const runId = `uat-096-09e-${nonce}`;
  mkdirSync(outDir, { recursive: true });

  const loginResp = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ adminId, password })
  });
  const setCookie = loginResp.headers.get("set-cookie");
  if (!loginResp.ok || !setCookie) {
    console.error(`login failed: ${loginResp.status}`);
    return 2;
  }
  const cookiePair = setCookie.split(";")[0];
  console.log(`login ok as ${adminId}`);

  const require = createRequire(import.meta.url);
  const { chromium } = require(path.join(ROOT, "webui/node_modules/playwright"));
  const browser = await chromium.launch({ headless: !headed, slowMo: 0 });

  let targetId = reuseAgentId;
  let cleanup = null;
  const receipts = [];
  let seq = 0;
  const pushReceipt = (entry) => {
    seq += 1;
    receipts.push({ id: `e-${seq}`, logicalId: `e-${seq}`, attempt: 1, agentId: "uat-runner-browser", role: "lucy_admin", ...entry });
  };

  try {
    if (!targetId) {
      const ref = await apiFetch(baseUrl, cookiePair, "GET", "/api/admin/agents/demo_agent");
      const refJson = await ref.json();
      const roles = refJson?.data?.agent?.roles ?? [];
      if (!Array.isArray(roles) || roles.length === 0) {
        console.error("cannot resolve a source role for the temp agent");
        await browser.close();
        return 2;
      }
      targetId = `uat-irre-${nonce}`;
      const created = await apiFetch(baseUrl, cookiePair, "POST", "/api/admin/agents", {
        dryRun: false,
        agent: { id: targetId, name: `UAT IRR-E ${nonce}`, note: "", roles }
      });
      if (!created.ok) {
        console.error(`create agent failed: ${created.status} ${(await created.text()).slice(0, 200)}`);
        await browser.close();
        return 2;
      }
      console.log(`created temp agent ${targetId}`);
    }

    const cookie = parseCookiePair(cookiePair);
    const results = [];
    for (let round = 1; round <= rounds; round += 1) {
      const marker = buildMarker(nonce, round);
      const sentMs = Date.now();
      // name 与 note 都写入：name 是名册页可见字段（AgentList 渲染 agent.name），note 供 roster 摘要核对。
      const patched = await apiFetch(baseUrl, cookiePair, "PATCH", `/api/admin/agents/${targetId}`, { dryRun: false, patch: { name: marker, note: marker } });
      const patchDoneMs = Date.now();
      const writeOk = patched.ok;

      const context = await browser.newContext({ bypassCSP: false });
      await context.addCookies([{ name: cookie.name, value: cookie.value, url: baseUrl }]);
      const page = await context.newPage();
      const navStart = Date.now();
      let navError = null;
      try {
        await page.goto(`${baseUrl}/admin/agents`, { waitUntil: "load", timeout: 20_000 });
      } catch (err) {
        navError = String(err?.message ?? err).slice(0, 160);
      }
      let primaryReadyMs = null;
      try {
        const t0 = Date.now();
        await page.waitForLoadState("networkidle", { timeout: 10_000 });
        primaryReadyMs = Date.now() - t0;
      } catch {
        await page.waitForTimeout(2_000);
        primaryReadyMs = Date.now() - navStart;
      }
      let pageText = "";
      try {
        pageText = await page.locator("body").innerText({ timeout: 5_000 });
      } catch { /* record empty */ }
      const rosterResp = await context.request.get(`${baseUrl}/api/admin/agents?view=roster&projection=summary`, { timeout: 15_000 });
      const rosterText = await rosterResp.text();
      await context.close();

      const pageShowsMarker = pageText.includes(marker);
      const rosterShowsMarker = rosterText.includes(marker);
      const result = {
        round,
        targetId,
        marker,
        writeOk,
        writeStatus: patched.status,
        navError,
        primaryReadyMs,
        pageShowsMarker,
        rosterShowsMarker,
        rosterStatus: rosterResp.status()
      };
      result.pass = judgeRound(result);
      results.push(result);

      pushReceipt({
        step: `${targetId}:patch:${round}`,
        syncPoint: "09-E",
        connection: "/admin/agents",
        sentMs,
        clientDoneMs: patchDoneMs,
        httpStatus: patched.status,
        expected: { allow: true },
        observed: { allowed: writeOk, marker }
      });
      pushReceipt({
        step: `${targetId}:roster:${round}`,
        syncPoint: "09-E",
        connection: "/admin/agents",
        sentMs: patchDoneMs,
        clientDoneMs: Date.now(),
        httpStatus: rosterResp.status(),
        expected: { allow: true, markerVisible: true },
        observed: { allowed: rosterResp.ok, markerVisible: rosterShowsMarker, marker }
      });

      console.log(`round ${round} marker=${marker} patch=${patched.status} nav=${navError ?? "ok"} ready=${primaryReadyMs} page=${pageShowsMarker} roster=${rosterShowsMarker} → ${result.pass ? "PASS" : "FAIL"}`);
    }

    if (!reuseAgentId) {
      const deleted = await apiFetch(baseUrl, cookiePair, "DELETE", `/api/admin/agents/${targetId}`);
      cleanup = { agentId: targetId, status: deleted.status, body: (await deleted.text()).slice(0, 200) };
      console.log(`cleanup delete ${targetId}: ${deleted.status}`);
    }

    const verdict = judgeWriteRead(results);
    const summary = { runId, targetId, rounds, verdict, results, cleanup };
    writeFileSync(path.join(outDir, "summary.json"), JSON.stringify(summary, null, 2));
    writeFileSync(path.join(outDir, "receipts.json"), JSON.stringify({ schema: "irr-receipts/1", runId, window: { baseUrl, window: "09-E" }, plan: {}, receipts }, null, 2));
    console.log(`verdict=${verdict.verdict} passed=${verdict.passed}/${verdict.total}`);
    return verdict.verdict === "PASS" ? 0 : 1;
  } finally {
    await browser.close();
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }).catch((err) => {
    console.error(err);
    process.exitCode = 3;
  });
}
