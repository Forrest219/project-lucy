// RSR-01 自然臂驱动 — 事故版本上按 RSR-02 操作顺序跑自然压力（3 轮）。
// 轮次：A（前台勾选不保存→API 补写）×2 + B（前台确认保存→等回执→API 补写/冲突复试）×1。
// 全程记录网络响应状态、耗时、回执；角色每轮结束后回滚基线工具。
// 用法：node runs/20261201-rsr01/driver-natural.mjs <outDir>
import { mkdirSync, readFileSync, writeFileSync, appendFileSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const WEB = process.env.RSR_WEB ?? "http://127.0.0.1:55406";
const SECRET_DIR = process.env.RSR_SECRET_DIR ?? "/private/tmp/lucy-rsr-private";
const ROLE_ID = "rsr_role_edited";
const BASE_TOOLS = ["lucy_catalog", "lucy_query", "lucy_read_source"];
const TARGET_TOOLS = [...BASE_TOOLS, "lucy_freshness"];
const outDir = process.argv[2] ?? path.join("docs/qa/uat/suites/role-save-resilience/runs/20261201-rsr01/natural");
mkdirSync(outDir, { recursive: true });
const observations = [];
const log = (o) => { observations.push(o); appendFileSync(path.join(outDir, "observations.jsonl"), JSON.stringify(o) + "\n"); console.log(JSON.stringify(o)); };

const require = createRequire("/Users/zhangxingchen/Projects/project-lucy/webui/package.json");
const { chromium } = require("@playwright/test");
const cred = JSON.parse(readFileSync(path.join(SECRET_DIR, "admin.json"), "utf8"));

// —— API 会话（另一管理员会话）——
let cookie = "";
async function api(p, m = "GET", body) {
  const res = await fetch(`${WEB}${p}`, {
    method: m,
    headers: { cookie, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(120_000),
  });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = undefined; }
  return { status: res.status, json, headers: res.headers, ms: 0, textHead: text.slice(0, 200) };
}
const login = await api("/api/auth/login", "POST", { adminId: cred.adminId, password: cred.password });
cookie = (login.headers?.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
if (login.status !== 200) throw new Error(`API 会话登录失败 ${login.status}`);

async function getRoleAllow() {
  const r = await api(`/api/admin/roles/${ROLE_ID}`);
  return { status: r.status, allow: r.json?.data?.role?.allow, bodyHead: r.textHead };
}
async function patchRole(allow, note) {
  const started = Date.now();
  const r = await api(`/api/admin/roles/${ROLE_ID}`, "PATCH", { patch: { allow }, dryRun: false, operationId: `rsr01-${note}-${Date.now()}` });
  return { note, status: r.status, ms: Date.now() - started, bodyHead: r.textHead, headers: { busy: r.headers.get("x-lucy-busy-reason"), state: r.headers.get("x-lucy-display-state"), serverTiming: r.headers.get("server-timing") } };
}

// —— 浏览器会话（前台勾选）——
const browser = await chromium.launch({ headless: false, channel: "chrome" });
const page = await (await browser.newContext({ viewport: { width: 1920, height: 1080 } })).newPage();
const netlog = [];
page.on("response", async (res) => {
  const url = res.url();
  if (url.includes("/api/admin/roles") || url.includes("/api/readyz")) {
    netlog.push({ at: Date.now(), url: url.replace(WEB, ""), status: res.status(), timing: res.headers()["server-timing"] ?? null });
  }
});
async function browserOpenAndCheck() {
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
  const t0 = Date.now();
  await page.goto(`${WEB}/admin/roles/${ROLE_ID}`, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await page.waitForTimeout(2000);
  const navMs = Date.now() - t0;
  await page.locator("text=允许的 MCP 工具").first().click();
  await page.waitForTimeout(800);
  const cb = page.locator("label", { hasText: "lucy_freshness" }).locator("input[type=checkbox]").first();
  const already = await cb.isChecked();
  if (!already) { const c0 = Date.now(); await cb.check(); log({ step: "browser-check-tool", navMs, checkMs: Date.now() - c0 }); }
  await page.waitForTimeout(500);
  return { navMs, already };
}

const rounds = [
  { variant: "A", label: "r1" },
  { variant: "B", label: "r2" },
  { variant: "A", label: "r3" },
];
for (const round of rounds) {
  log({ step: "round-start", variant: round.variant, label: round.label, at: new Date().toISOString() });
  const b = await browserOpenAndCheck();

  if (round.variant === "A") {
    // 前台只勾选，不保存。API 取当前 allow，验证预览未改变权限，再 API 提交同目标授权。
    const before = await getRoleAllow();
    const apiAllow = JSON.parse(JSON.stringify(before.allow));
    apiAllow.tools = TARGET_TOOLS;
    const submit = await patchRole(apiAllow, `A-${round.label}`);
    const after = await getRoleAllow();
    log({ step: "variant-A", browserChecked: !b.already, apiReadStatus: before.status, apiToolsUnchangedByPreview: JSON.stringify(before.allow.tools?.slice().sort()) === JSON.stringify(BASE_TOOLS.slice().sort()), submit, afterTools: after.allow?.tools, revert: await patchRole({ ...apiAllow, tools: BASE_TOOLS }, `A-${round.label}-revert`) });
  } else {
    // UI 两段式：保存权限配置（dryRun 预览）→ 「确认权限变更」Drawer → 确认保存（dryRun:false 正式提交）。
    const respPromiseCommit = page.waitForResponse((res) => res.request().method() === "PATCH" && res.url().includes(`/api/admin/roles/${ROLE_ID}`) && (res.request().postData() ?? "").includes('"dryRun":false'), { timeout: 45_000 }).catch(() => null);
    const dirtyBar = page.locator('[data-testid="role-dirty-bar"]');
    const saveBtn = dirtyBar.locator("button", { hasText: /保存权限配置/ }).first();
    const t0 = Date.now();
    await saveBtn.click({ timeout: 10_000 }).catch((e) => log({ step: "save-click-error", err: String(e).slice(0, 150) }));
    const confirmBtn = page.getByRole("button", { name: "确认保存" }).first();
    await confirmBtn.waitFor({ state: "visible", timeout: 15_000 }).catch((e) => log({ step: "confirm-wait-error", err: String(e).slice(0, 150) }));
    await confirmBtn.click({ timeout: 10_000 }).catch((e) => log({ step: "confirm-click-error", err: String(e).slice(0, 150) }));
    const resp = await respPromiseCommit;
    const receiptMs = resp ? Date.now() - t0 : null;
    const respStatus = resp ? resp.status() : null;
    let respBody = null;
    if (resp) { try { respBody = (await resp.text()).slice(0, 300); } catch {} }
    log({ step: "variant-B-browser-save", receiptMs, respStatus, respBody, serverTiming: resp?.headers()?.["server-timing"] ?? null });

    // 处理中/无回执 → API 查询 + 同语义补写；否则仅记录终态复用尝试
    if (!resp || respStatus !== 200) {
      const statusQuery = await api(`/api/admin/roles/${ROLE_ID}`);
      log({ step: "variant-B-status-query", status: statusQuery.status });
      const allow = statusQuery.json?.data?.role?.allow;
      const resubmit = await patchRole({ ...allow, tools: TARGET_TOOLS }, `B-${round.label}-resubmit`);
      log({ step: "variant-B-resubmit", resubmit });
    }
    const final = await getRoleAllow();
    log({ step: "variant-B-final", tools: final.allow?.tools });
    // 回滚
    const revert = await patchRole({ ...(final.allow ?? {}), tools: BASE_TOOLS }, `B-${round.label}-revert`);
    log({ step: "variant-B-revert", revert });
  }
  await page.waitForTimeout(2000);
}

await browser.close();
writeFileSync(path.join(outDir, "netlog.json"), JSON.stringify(netlog, null, 2));
console.log("DONE", outDir);
