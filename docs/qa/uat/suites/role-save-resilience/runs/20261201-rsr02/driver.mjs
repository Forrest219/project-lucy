// RSR-02 三子臂驱动（候选栈）— RACS 对象版本协议版。
// 写协议：GET baseObjectVersion → PATCH dryRun:true 取 previewToken → PATCH dryRun:false 带
// {patch, baseObjectVersion, previewToken, operationId:UUID}。legacy（无版本字段）不登记操作 ID。
// 用法：node runs/20261201-rsr02/driver.mjs <outDir>
import { mkdirSync, readFileSync, appendFileSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";

const WEB = process.env.RSR_WEB ?? "http://127.0.0.1:55396";
const SECRET_DIR = process.env.RSR_SECRET_DIR ?? "/private/tmp/lucy-rsr-private";
const ROLE_ID = "rsr_role_edited";
const BASE_TOOLS = ["lucy_catalog", "lucy_query", "lucy_read_source"];
const TARGET_TOOLS = [...BASE_TOOLS, "lucy_freshness"];
const outDir = process.argv[2] ?? path.join("docs/qa/uat/suites/role-save-resilience/runs/20261201-rsr02");
mkdirSync(outDir, { recursive: true });
const log = (o) => { appendFileSync(path.join(outDir, "observations.jsonl"), JSON.stringify(o) + "\n"); console.log(JSON.stringify(o).slice(0, 550)); };

const require = createRequire("/Users/zhangxingchen/Projects/project-lucy/webui/package.json");
const { chromium } = require("@playwright/test");
const cred = JSON.parse(readFileSync(path.join(SECRET_DIR, "admin.json"), "utf8"));

let cookie = "";
async function relogin() {
  const l = await fetch(`${WEB}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ adminId: cred.adminId, password: cred.password }) });
  if (l.status !== 200) throw new Error(`重登失败 ${l.status}`);
  cookie = (l.headers?.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
}
async function api(p, m = "GET", body, retried = false) {
  const res = await fetch(`${WEB}${p}`, {
    method: m,
    headers: { cookie, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(120_000),
  });
  if (res.status === 401 && !retried) { await relogin(); return api(p, m, body, true); }
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = undefined; }
  return { status: res.status, json, textHead: text.slice(0, 300) };
}
await relogin();

async function getRole() {
  const r = await api(`/api/admin/roles/${ROLE_ID}`);
  return { status: r.status, role: r.json?.data?.role, baseObjectVersion: r.json?.data?.baseObjectVersion, textHead: r.textHead };
}
function allowWith(allow, tools) { const a = JSON.parse(JSON.stringify(allow)); a.tools = tools; return a; }
async function dryRun(allow, baseObjectVersion) {
  const r = await api(`/api/admin/roles/${ROLE_ID}`, "PATCH", { patch: { allow }, dryRun: true, baseObjectVersion });
  return { status: r.status, preview: r.json?.data, head: r.textHead.slice(0, 200) };
}
async function commit(allow, baseObjectVersion, previewToken, opId, patchOverride) {
  const body = { patch: { allow: patchOverride ?? allow }, dryRun: false, baseObjectVersion, previewToken, operationId: opId };
  const started = Date.now();
  const r = await api(`/api/admin/roles/${ROLE_ID}`, "PATCH", body);
  const d = r.json?.data ?? {};
  return { status: r.status, ms: Date.now() - started, written: d.written, statusField: d.status, errCode: r.json?.error?.code, errMsg: (r.json?.error?.message ?? "").slice(0, 120), opId, head: r.textHead.slice(0, 200) };
}
async function opStatus(opId) {
  const r = await api(`/api/admin/access-write-status/${opId}`);
  return { status: r.status, data: r.json?.data, head: r.textHead.slice(0, 220) };
}
async function ensureBase() {
  const now = await getRole();
  if (JSON.stringify(now.role?.allow?.tools) !== JSON.stringify(BASE_TOOLS)) {
    const d = await dryRun(BASE_TOOLS, now.baseObjectVersion);
    const rv = await commit(BASE_TOOLS, now.baseObjectVersion, d.preview?.previewToken, randomUUID());
    log({ step: "ensure-base-revert", rv });
  }
}

// ——— 子臂 A：前台勾选+dryRun 预览不确认 → API 唯一生效提交 ———
async function armA(browser) {
  log({ arm: "A", step: "start" });
  await ensureBase();
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await loginBrowser(page);
  await openToolsTabAndCheck(page);
  const dryResp = page.waitForResponse((res) => res.request().method() === "PATCH" && (res.request().postData() ?? "").includes('"dryRun":true'), { timeout: 30_000 }).catch(() => null);
  await page.locator('[data-testid="role-dirty-bar"] button', { hasText: /保存权限配置/ }).first().click({ timeout: 10_000 });
  const dry = await dryResp;
  log({ arm: "A", step: "browser-dryrun-preview-not-confirmed", status: dry?.status() ?? null });
  const before = await getRole();
  const previewDidNotChange = JSON.stringify(before.role?.allow?.tools?.slice().sort()) === JSON.stringify(BASE_TOOLS.slice().sort());
  const d = await dryRun(allowWith(before.role.allow, TARGET_TOOLS), before.baseObjectVersion);
  const opA = randomUUID();
  const submit = await commit(allowWith(before.role.allow, TARGET_TOOLS), before.baseObjectVersion, d.preview?.previewToken, opA);
  const after = await getRole();
  const fieldsUnchanged = JSON.stringify({ c: after.role?.allow?.connections, t: after.role?.allow?.tableSelectors }) === JSON.stringify({ c: before.role?.allow?.connections, t: before.role?.allow?.tableSelectors });
  log({ arm: "A", step: "result", previewDidNotChange, apiOnlyEffectiveWrite: submit.written === true, submit, afterTools: after.role?.allow?.tools, fieldsUnchanged, statusAfter: await opStatus(opA) });
  await page.close();
  await ensureBase();
}

// ——— 子臂 B：pre-commit hold 造「处理中」窗口 ———
async function armB() {
  log({ arm: "B", step: "start" });
  await ensureBase();
  const hold = await api("/api/admin/ops-step-uat/role-save-hold", "POST", { holdMs: 8000 });
  log({ arm: "B", step: "hold-armed", status: hold.status, head: hold.textHead.slice(0, 100) });
  const before = await getRole();
  const d = await dryRun(allowWith(before.role.allow, TARGET_TOOLS), before.baseObjectVersion);
  const opB = randomUUID();
  const patchPromise = commit(allowWith(before.role.allow, TARGET_TOOLS), before.baseObjectVersion, d.preview?.previewToken, opB);
  await new Promise((r) => setTimeout(r, 2500));
  const midStatus = await opStatus(opB);
  log({ arm: "B", step: "mid-status-query", ...midStatus });
  const midDuplicate = await commit(allowWith(before.role.allow, TARGET_TOOLS), before.baseObjectVersion, d.preview?.previewToken, opB);
  log({ arm: "B", step: "mid-duplicate-resubmit-same-id", ...midDuplicate });
  const b2 = await getRole();
  const d2 = await dryRun(allowWith(before.role.allow, BASE_TOOLS), b2.baseObjectVersion ?? before.baseObjectVersion);
  const midIndependent = await commit(allowWith(before.role.allow, BASE_TOOLS), b2.baseObjectVersion ?? before.baseObjectVersion, d2.preview?.previewToken, randomUUID());
  log({ arm: "B", step: "mid-independent-resubmit", ...midIndependent });
  const commitResult = await patchPromise;
  log({ arm: "B", step: "commit", ...commitResult });
  const finalStatus = await opStatus(opB);
  log({ arm: "B", step: "final-status-query", ...finalStatus });
  const b3 = await getRole();
  // 过期基线复试：用 commit 前的 baseObjectVersion（已被消费）→ 期望明确冲突
  const d3 = await dryRun(allowWith(before.role.allow, BASE_TOOLS), b3.baseObjectVersion);
  const staleRetry = await commit(allowWith(before.role.allow, BASE_TOOLS), before.baseObjectVersion, d3.preview?.previewToken, randomUUID());
  log({ arm: "B", step: "stale-baseline-retry", ...staleRetry });
  await ensureBase();
}

// ——— 子臂 C：扣留浏览器回执 ———
async function armC(browser) {
  log({ arm: "C", step: "start" });
  await ensureBase();
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  let heldOpId = null, heldBody = null, release = null;
  const held = new Promise((r) => { release = r; });
  await context.route(`**/api/admin/roles/${ROLE_ID}`, async (route) => {
    const post = route.request().postData() ?? "";
    if (route.request().method() === "PATCH" && post.includes('"dryRun":false')) {
      try { heldBody = JSON.parse(post); heldOpId = heldBody.operationId ?? null; } catch {}
      const resp = await route.fetch();
      log({ arm: "C", step: "server-committed-receipt-withheld", heldOpId, upstreamStatus: resp.status() });
      await held;
      await route.fulfill({ response: resp });
      log({ arm: "C", step: "receipt-released" });
    } else await route.continue();
  });
  const page = await context.newPage();
  await loginBrowser(page);
  await openToolsTabAndCheck(page);
  const t0 = Date.now();
  await page.locator('[data-testid="role-dirty-bar"] button', { hasText: /保存权限配置/ }).first().click({ timeout: 10_000 });
  await page.getByRole("button", { name: "确认保存" }).first().click({ timeout: 15_000 });
  await new Promise((r) => setTimeout(r, 3000));
  const statusDuringWait = heldOpId ? await opStatus(heldOpId) : { head: "no-op-id" };
  log({ arm: "C", step: "status-during-browser-wait", ...statusDuringWait });
  if (heldOpId && heldBody) {
    const replaySame = await api(`/api/admin/roles/${ROLE_ID}`, "PATCH", heldBody);
    log({ arm: "C", step: "replay-same-id-same-semantics", status: replaySame.status, head: replaySame.textHead.slice(0, 220) });
    const diffBody = { ...heldBody, patch: { allow: allowWith(heldBody.patch.allow, BASE_TOOLS) } };
    const replayDiff = await api(`/api/admin/roles/${ROLE_ID}`, "PATCH", diffBody);
    log({ arm: "C", step: "replay-same-id-different-payload", status: replayDiff.status, errCode: replayDiff.json?.error?.code, head: replayDiff.textHead.slice(0, 220) });
  }
  release();
  await page.waitForTimeout(4000);
  const uiText = await page.locator("body").innerText();
  const idx = uiText.search(/已保存|保存成功|Role 已保存/);
  await page.screenshot({ path: path.join(outDir, "armC-after-receipt.png") });
  log({ arm: "C", step: "browser-receipt-rendered", uiShowsResult: idx >= 0, elapsedMs: Date.now() - t0, snippet: idx >= 0 ? uiText.slice(Math.max(0, idx - 40), idx + 60) : uiText.slice(0, 150) });
  await context.close();
  await ensureBase();
}

async function loginBrowser(page) {
  await page.goto(`${WEB}/`, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await page.waitForSelector("input", { timeout: 5000 }).catch(() => {});
  if ((await page.locator("input[type=password], input[name=password]").count()) > 0) {
    await page.fill("input[type=password], input[name=password]", cred.password);
    if ((await page.locator("input[id*=admin], input[name=adminId], input[type=text]").count()) > 0)
      await page.fill("input[id*=admin], input[name=adminId], input[type=text]", cred.adminId);
    else await page.locator("input").first().fill(cred.adminId);
    await page.keyboard.press("Enter");
    await page.waitForLoadState("networkidle", { timeout: 60_000 }).catch(() => {});
  }
}
async function openToolsTabAndCheck(page) {
  await page.goto(`${WEB}/admin/roles/${ROLE_ID}`, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await page.waitForTimeout(2000);
  await page.locator("text=允许的 MCP 工具").first().click();
  await page.waitForTimeout(800);
  const cb = page.locator("label", { hasText: "lucy_freshness" }).locator("input[type=checkbox]").first();
  if (!(await cb.isChecked())) await cb.check();
  await page.waitForTimeout(500);
}

const browser = await chromium.launch({ headless: false, channel: "chrome" });
try {
  await armA(browser);
  await armB();
  await armC(browser);
} finally {
  await browser.close();
}
console.log("DONE", outDir);
