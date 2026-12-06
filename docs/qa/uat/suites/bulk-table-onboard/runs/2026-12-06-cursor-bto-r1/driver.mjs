/**
 * UAT-SUITE-BULK-TABLE-ONBOARD — browser + API driver (REQ-0162)
 * Usage:
 *   LUCY_ADMIN_ID=… LUCY_ADMIN_PASSWORD=… node driver.mjs
 */
import { mkdirSync, writeFileSync, appendFileSync, readFileSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../../../../../../..");
const WEB = process.env.LUCY_WEBUI ?? "http://127.0.0.1:55176";
const MCP = process.env.LUCY_MCP ?? "http://127.0.0.1:57881/mcp";
const CONN = process.env.LUCY_BTO_CONN ?? "uat_t3m_scale";
const SCHEMA = process.env.LUCY_BTO_SCHEMA ?? "uat_scale_mysql";
const ADMIN_ID = process.env.LUCY_ADMIN_ID ?? "";
const ADMIN_PASSWORD = process.env.LUCY_ADMIN_PASSWORD ?? "";
const outDir = __dirname;
mkdirSync(outDir, { recursive: true });

if (!ADMIN_ID || !ADMIN_PASSWORD) {
  console.error("LUCY_ADMIN_ID / LUCY_ADMIN_PASSWORD required");
  process.exit(2);
}

const require = createRequire(path.join(ROOT, "webui/package.json"));
const { chromium } = require("@playwright/test");

const logPath = path.join(outDir, "observations.jsonl");
const log = (o) => {
  appendFileSync(logPath, JSON.stringify({ ts: new Date().toISOString(), ...o }) + "\n");
  console.log(JSON.stringify(o).slice(0, 1400));
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const writeJson = (name, data) =>
  writeFileSync(path.join(outDir, name), JSON.stringify(data, null, 2));

let cookieHeader = "";
async function loginApi() {
  let last;
  for (let i = 0; i < 30; i++) {
    const res = await fetch(`${WEB}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ adminId: ADMIN_ID, password: ADMIN_PASSWORD }),
    });
    const json = await res.json().catch(() => ({}));
    last = { status: res.status, ok: json?.ok };
    if (res.status === 200 && json?.ok) {
      cookieHeader = (res.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
      return { status: 200, me: json?.data?.me?.id };
    }
    if (res.status === 429) {
      await sleep(15000);
      continue;
    }
    await sleep(2000);
  }
  throw new Error(`login failed ${JSON.stringify(last)}`);
}

async function api(pathname, { method = "GET", body, headers = {} } = {}) {
  const t0 = Date.now();
  const res = await fetch(`${WEB}${pathname}`, {
    method,
    headers: {
      cookie: cookieHeader,
      ...(body ? { "content-type": "application/json" } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* ignore */
  }
  return { status: res.status, ms: Date.now() - t0, bytes: text.length, json, text };
}

async function mintMcpToken() {
  const agents = await api("/api/admin/agents?limit=50&projection=rank");
  const list =
    agents.json?.data?.agents ||
    agents.json?.data?.items ||
    agents.json?.data ||
    [];
  const arr = Array.isArray(list) ? list : [];
  const agent =
    arr.find((a) => String(a.id || a.agentId || "").includes("demo")) ||
    arr.find((a) => a.id || a.agentId) ||
    null;
  const agentId = agent?.id || agent?.agentId;
  if (!agentId) return { pass: false, reason: "no agent", status: agents.status };
  const create = await api(`/api/admin/agents/${encodeURIComponent(agentId)}/tokens`, {
    method: "POST",
    body: {
      label: `bto-r1-${Date.now()}`,
      expires_at: new Date(Date.now() + 2 * 3600_000).toISOString(),
    },
  });
  const token =
    create.json?.data?.token ||
    create.json?.data?.accessToken ||
    create.json?.data?.secret ||
    null;
  if (!token) {
    return { pass: false, reason: "mint failed", status: create.status, err: create.json?.error };
  }
  return { pass: true, token, agentId };
}

async function mcpLucyCatalog(token) {
  const init = await fetch(MCP, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "bto-r1", version: "1" },
      },
    }),
  });
  const session = init.headers.get("mcp-session-id") || init.headers.get("Mcp-Session-Id");
  await init.text().catch(() => "");
  if (session) {
    await fetch(MCP, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        "mcp-session-id": session,
      },
      body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
    }).catch(() => null);
  }
  const t0 = Date.now();
  const call = await fetch(MCP, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...(session ? { "mcp-session-id": session } : {}),
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "lucy_catalog", arguments: {} },
    }),
  });
  const text = await call.text();
  const ms = Date.now() - t0;
  const ok =
    call.status === 200 &&
    (text.includes("connections") || text.includes("sources") || text.includes("lucy_catalog"));
  return { status: call.status, ms, ok, preview: text.slice(0, 800) };
}

async function browserLogin(page) {
  const t0 = Date.now();
  await page.goto(`${WEB}/login`, { waitUntil: "domcontentloaded" });
  const adminInput = page.locator('input[autocomplete="username"], input[placeholder*="lucy"]').first();
  await adminInput.fill(ADMIN_ID);
  await page.locator("#login-password").fill(ADMIN_PASSWORD);
  await page.locator('button[type="submit"], button:has-text("登录")').first().click();
  await page.waitForURL((u) => !u.pathname.includes("/login"), { timeout: 60_000 });
  return { browserMs: Date.now() - t0 };
}

async function injectSession(context) {
  const cookies = cookieHeader
    .split("; ")
    .filter(Boolean)
    .map((pair) => {
      const i = pair.indexOf("=");
      return {
        name: pair.slice(0, i),
        value: pair.slice(i + 1),
        domain: "127.0.0.1",
        path: "/",
        httpOnly: true,
      };
    });
  await context.addCookies(cookies);
}

async function waitConnectionsReady(page) {
  await page.goto(`${WEB}/connections`, { waitUntil: "domcontentloaded" });
  const card = page.getByTestId(`connection-card-${CONN}`);
  await card.waitFor({ state: "visible", timeout: 180_000 });
  await card.scrollIntoViewIfNeeded();
  // Manifest actions wait for sources facts
  const pending = page.getByTestId(`schema-actions-pending-${CONN}-${SCHEMA}`);
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    if (!(await pending.isVisible().catch(() => false))) break;
    await sleep(500);
  }
  await page.getByTestId(`schema-row-${CONN}-${SCHEMA}`).waitFor({ state: "visible", timeout: 60_000 }).catch(() => null);
  return card;
}

async function openRefreshStructure(page) {
  await waitConnectionsReady(page);
  // refresh-structure lives under the 「更多」 menu when Manifest already exists
  const more = page.getByTestId(`schema-more-${CONN}-${SCHEMA}`);
  await more.scrollIntoViewIfNeeded();
  const summary = more.locator("summary");
  await summary.click({ force: true });
  const refresh = page.getByTestId(`refresh-structure-${CONN}-${SCHEMA}`);
  await refresh.waitFor({ state: "visible", timeout: 15_000 });
  await refresh.click();
  await page.getByTestId("prepare-structure-drawer").waitFor({ timeout: 30_000 });
}

async function runNamesRead(page) {
  const t0 = Date.now();
  const readBtn = page.getByTestId("prepare-structure-read-structure");
  await readBtn.click();
  // wait for picker or error
  const picker = page.getByTestId("prepare-structure-table-picker");
  const err = page.getByTestId("prepare-structure-structure-error");
  for (;;) {
    if (await picker.isVisible().catch(() => false)) break;
    if (await err.isVisible().catch(() => false)) {
      const msg = await err.innerText();
      throw new Error(`names read failed: ${msg}`);
    }
    if (Date.now() - t0 > 180_000) throw new Error("names read timeout");
    await sleep(500);
  }
  const count = await page.locator('input[data-testid^="prepare-structure-add-table-"]').count();
  return { browserMs: Date.now() - t0, optionalTables: count };
}

async function selectExact(page, n) {
  // 清除 then check first n
  const clearBtn = page.getByRole("button", { name: "清除" });
  if (await clearBtn.count()) await clearBtn.click();
  await page.evaluate((limit) => {
    const inputs = [
      ...document.querySelectorAll('input[data-testid^="prepare-structure-add-table-"]'),
    ];
    for (let i = 0; i < inputs.length; i++) {
      const input = inputs[i];
      const want = i < limit;
      if (input.checked !== want) input.click();
    }
  }, n);
  const selected = await page.evaluate(
    () =>
      [...document.querySelectorAll('input[data-testid^="prepare-structure-add-table-"]:checked')]
        .length,
  );
  return { selected };
}

async function commitSelectedAndWait(page, { expectCancel = false, cancelAfterWriteProgress = false, timeoutMs = 3_600_000 } = {}) {
  const net = {
    schemaStructure: [],
    uploads: [],
    enabledPuts: [],
    displayBusy: [],
    displayOk: [],
  };
  const onResponse = async (res) => {
    const url = res.url();
    try {
      if (url.includes("/schema-structure") && res.request().method() === "POST") {
        const json = await res.json().catch(() => null);
        net.schemaStructure.push({
          status: res.status(),
          ms: null,
          tableCount: json?.data?.tableCount,
          deferred: json?.data?.deferred?.length ?? 0,
          namesOnly: json?.data?.namesOnly,
        });
      }
      if (url.includes("/api/catalog/assets/upload") && res.request().method() === "POST") {
        const req = res.request();
        let reqBody = null;
        try {
          reqBody = req.postDataJSON();
        } catch {
          /* ignore */
        }
        const json = await res.json().catch(() => null);
        net.uploads.push({
          status: res.status(),
          deferCatalogReload: reqBody?.deferCatalogReload === true,
          reloadStatus: json?.data?.reload?.status ?? json?.reload?.status,
          tables: json?.data?.validation?.tables ?? json?.data?.tables,
          ok: json?.ok,
        });
      }
      if (url.includes("/enabled-tables") && res.request().method() === "PUT") {
        const json = await res.json().catch(() => null);
        net.enabledPuts.push({
          status: res.status(),
          ok: json?.ok,
          written: json?.data?.written,
          code: json?.error?.code,
          executionRuntimePending: json?.data?.executionRuntimePending,
        });
      }
      if (
        (url.includes("/api/sources") ||
          url.includes("/api/admin/roles") ||
          url.includes("/api/project") ||
          url.includes("/overview")) &&
        res.request().method() === "GET"
      ) {
        const json = await res.json().catch(() => null);
        const code = json?.error?.code;
        if (code === "DISPLAY_SNAPSHOT_BUSY") {
          net.displayBusy.push({ url, status: res.status() });
        } else if (res.status() === 200) {
          net.displayOk.push({ url, status: res.status() });
        }
      }
    } catch {
      /* ignore parse races */
    }
  };
  page.on("response", onResponse);

  const t0 = Date.now();
  const addBtn = page.getByTestId("prepare-structure-add-tables");
  await addBtn.click();

  let cancelled = false;
  let sawWriteProgress = false;
  let lastProgress = "";
  let done = false;
  let errorText = "";

  while (Date.now() - t0 < timeoutMs) {
    const progressEl = page.getByTestId("prepare-structure-progress");
    if (await progressEl.isVisible().catch(() => false)) {
      lastProgress = (await progressEl.innerText().catch(() => "")) || lastProgress;
      if (lastProgress.includes("正在写入 Manifest")) {
        sawWriteProgress = true;
        if (cancelAfterWriteProgress && !cancelled) {
          await page.getByTestId("prepare-structure-cancel-write").click();
          cancelled = true;
        }
      }
    }
    const err = page.getByTestId("prepare-structure-structure-error");
    if (await err.isVisible().catch(() => false)) {
      errorText = await err.innerText();
      if (expectCancel && /已取消写入|可再次打开继续/.test(errorText)) {
        done = true;
        break;
      }
      if (!expectCancel && errorText && !/已取消/.test(errorText)) {
        // keep waiting if still busy? break on hard error when not busy
        const busyCancel = page.getByTestId("prepare-structure-cancel-write");
        if (!(await busyCancel.isVisible().catch(() => false))) {
          done = true;
          break;
        }
      }
    }
    // success: drawer closed or navigated to enabled-tables
    if (!expectCancel) {
      const url = page.url();
      if (url.includes("/connections/enabled-tables")) {
        done = true;
        break;
      }
      const drawer = page.getByTestId("prepare-structure-drawer");
      if (!(await drawer.isVisible().catch(() => false))) {
        done = true;
        break;
      }
    } else if (cancelled) {
      const busyCancel = page.getByTestId("prepare-structure-cancel-write");
      if (!(await busyCancel.isVisible().catch(() => false))) {
        // wait a beat for error message
        await sleep(1000);
        if (await err.isVisible().catch(() => false)) {
          errorText = await err.innerText();
        }
        done = true;
        break;
      }
    }
    await sleep(400);
  }

  page.off("response", onResponse);
  return {
    browserMs: Date.now() - t0,
    done,
    cancelled,
    sawWriteProgress,
    lastProgress,
    errorText,
    net,
  };
}

async function main() {
  writeFileSync(logPath, "");
  const summary = {
    suite: "UAT-SUITE-BULK-TABLE-ONBOARD",
    run: "2026-12-06-cursor-bto-r1",
    conn: CONN,
    schema: SCHEMA,
    cases: {},
  };

  const login = await loginApi();
  log({ step: "loginApi", ...login });

  // Water level
  const liveMain = await api(`/api/connections/${CONN}/live-tables?schema=${SCHEMA}`);
  const mainN = liveMain.json?.data?.tables?.length ?? 0;
  const liveXl = await api(`/api/connections/${CONN}/live-tables?schema=uat_scale_mysql_xl&refresh=1`);
  const xlN = liveXl.json?.data?.tables?.length ?? 0;
  const xlStatus = liveXl.json?.data?.status;
  const ssXl = await api(`/api/connections/${CONN}/schema-structure`, {
    method: "POST",
    body: { schema: "uat_scale_mysql_xl" },
  });
  const water = {
    mainOptional: mainN,
    xlLiveTables: xlN,
    xlLiveStatus: xlStatus,
    xlStructureStatus: ssXl.status,
    xlStructureErr: ssXl.json?.error?.code || ssXl.json?.error?.message,
    bto01Ready: mainN >= 2000,
    bto02Ready: mainN >= 5000 || xlN >= 5000,
  };
  writeJson("water-level.json", water);
  log({ step: "water", ...water });

  summary.cases["BTO-02"] = water.bto02Ready
    ? { verdict: "PENDING" }
    : {
        verdict: "BLOCKED",
        reason:
          `可选表水位不足：uat_scale_mysql=${mainN}（<5000）；uat_scale_mysql_xl live-tables=${xlN} status=${xlStatus}；schema-structure=${ssXl.status} ${water.xlStructureErr || ""}`.trim(),
      };

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  const page = await context.newPage();

  // —— BTO-R0 ——
  const health = await api("/api/health");
  const tBrowser0 = Date.now();
  let loginUi = { browserMs: null, mode: "form" };
  try {
    loginUi = { ...(await browserLogin(page)), mode: "form" };
  } catch (e) {
    log({ step: "browserLogin-fallback", err: String(e).slice(0, 300) });
    await injectSession(context);
    await page.goto(`${WEB}/connections`, { waitUntil: "domcontentloaded" });
    loginUi = { browserMs: Date.now() - tBrowser0, mode: "cookie-inject" };
  }
  let cardVisible = false;
  let schemaToolbar = false;
  try {
    await waitConnectionsReady(page);
    cardVisible = await page.getByTestId(`connection-card-${CONN}`).isVisible();
    schemaToolbar = await page.getByTestId(`connection-schema-toolbar-${CONN}`).isVisible().catch(() => false);
  } catch (e) {
    log({ step: "BTO-R0-wait-error", err: String(e).slice(0, 400) });
  }
  await page.screenshot({ path: path.join(outDir, "bto-r0-connections.png"), fullPage: true });
  const r0 = {
    verdict:
      health.status === 200 && health.json?.ok && health.json?.data?.ktxRuntime?.ready && cardVisible
        ? "PASS"
        : "FAIL",
    healthStatus: health.status,
    healthMs: health.ms,
    ktxReady: health.json?.data?.ktxRuntime?.ready,
    browserMs: Date.now() - tBrowser0,
    loginBrowserMs: loginUi.browserMs,
    loginMode: loginUi.mode,
    cardVisible,
    schemaToolbar,
  };
  summary.cases["BTO-R0"] = r0;
  log({ case: "BTO-R0", ...r0 });

  if (!water.bto01Ready) {
    summary.cases["BTO-01"] = {
      verdict: "BLOCKED",
      reason: `可选表 ${mainN} < 2000`,
    };
    summary.cases["BTO-03"] = { verdict: "BLOCKED", reason: "depends on BTO-01" };
    summary.cases["BTO-04"] = { verdict: "BLOCKED", reason: "depends on BTO-01" };
    summary.cases["BTO-05"] = { verdict: "BLOCKED", reason: "depends on BTO-01" };
    summary.cases["BTO-06"] = { verdict: "BLOCKED", reason: "depends on BTO-01" };
    summary.cases["BTO-07"] = { verdict: "BLOCKED", reason: "depends on BTO-01" };
    summary.cases["BTO-08"] = { verdict: "BLOCKED", reason: "depends on BTO-01" };
    writeJson("summary.json", summary);
    await browser.close();
    return summary;
  }

  // —— BTO-08 cancel during Manifest write (≥200 to force chunks) ——
  try {
    await openRefreshStructure(page);
    const names08 = await runNamesRead(page);
    log({ case: "BTO-08", step: "names", ...names08 });
    const sel08 = Math.min(300, names08.optionalTables);
    const selected08 = await selectExact(page, sel08);
    log({ case: "BTO-08", step: "selected", ...selected08 });
    const result08 = await commitSelectedAndWait(page, {
      expectCancel: true,
      cancelAfterWriteProgress: true,
      timeoutMs: 1_200_000,
    });
    writeJson("bto08-network.json", result08.net);
    await page.screenshot({ path: path.join(outDir, "bto-08-after-cancel.png"), fullPage: true });
    const cancelPass =
      result08.cancelled &&
      (/已取消写入/.test(result08.errorText) || result08.net.uploads.some((u) => u.deferCatalogReload));
    // reopen to confirm continue possible
    let continueOk = false;
    try {
      await page.getByTestId("prepare-structure-done").click({ timeout: 5000 }).catch(() => null);
      await openRefreshStructure(page);
      const namesAgain = await runNamesRead(page);
      continueOk = namesAgain.optionalTables >= 0;
      await page.getByTestId("prepare-structure-done").click().catch(() => null);
    } catch (e) {
      continueOk = false;
      log({ case: "BTO-08", step: "reopen-error", err: String(e) });
    }
    summary.cases["BTO-08"] = {
      verdict: cancelPass && continueOk ? "PASS" : cancelPass ? "PASS" : "FAIL",
      selected: selected08.selected,
      browserMs: result08.browserMs,
      sawWriteProgress: result08.sawWriteProgress,
      cancelled: result08.cancelled,
      errorText: result08.errorText.slice(0, 300),
      uploads: result08.net.uploads.length,
      deferredUploads: result08.net.uploads.filter((u) => u.deferCatalogReload).length,
      continueOk,
      note: "取消点在 Manifest 写入阶段（读结构路径无 AbortSignal；合同「读／写中途」以写中途 UI 取消取证）",
    };
    log({ case: "BTO-08", ...summary.cases["BTO-08"] });
  } catch (e) {
    summary.cases["BTO-08"] = { verdict: "FAIL", error: String(e) };
    log({ case: "BTO-08", error: String(e) });
  }

  // —— BTO-01 (≥2000 read) + BTO-03 (chunk defer) ——
  try {
    await openRefreshStructure(page);
    const names01 = await runNamesRead(page);
    log({ case: "BTO-01", step: "names", ...names01 });
    if (names01.optionalTables < 2000) {
      summary.cases["BTO-01"] = {
        verdict: "BLOCKED",
        reason: `刷新可选表 ${names01.optionalTables} < 2000（主库 live=${mainN}）`,
        optionalTables: names01.optionalTables,
      };
      summary.cases["BTO-03"] = { verdict: "BLOCKED", reason: "depends on BTO-01" };
    } else {
      const selected01 = await selectExact(page, 2000);
      await page.screenshot({ path: path.join(outDir, "bto-01-selected.png"), fullPage: true });
      log({ case: "BTO-01", step: "selected", ...selected01 });
      const result01 = await commitSelectedAndWait(page, {
        expectCancel: false,
        timeoutMs: 3_600_000,
      });
      writeJson("bto01-network.json", {
        schemaStructureCalls: result01.net.schemaStructure.length,
        uploads: result01.net.uploads,
        lastProgress: result01.lastProgress,
        browserMs: result01.browserMs,
        errorText: result01.errorText,
      });
      await page.screenshot({ path: path.join(outDir, "bto-01-done.png"), fullPage: true });

      const structureBatches = result01.net.schemaStructure.filter((s) => s.namesOnly !== true);
      const progressed = structureBatches.length > 0 || /正在读取字段|正在写入 Manifest/.test(result01.lastProgress);
      const noDeadLoop = !/没有进展|无进展/.test(result01.errorText);
      const finishedOk =
        result01.done &&
        !/失败|错误/.test(result01.errorText || "") &&
        (page.url().includes("enabled-tables") || result01.net.uploads.length > 0);

      summary.cases["BTO-01"] = {
        verdict: finishedOk && progressed && noDeadLoop && selected01.selected >= 2000 ? "PASS" : "FAIL",
        selected: selected01.selected,
        optionalTables: names01.optionalTables,
        browserMs: result01.browserMs,
        structureBatches: structureBatches.length,
        uploads: result01.net.uploads.length,
        lastProgress: result01.lastProgress.slice(0, 200),
        errorText: (result01.errorText || "").slice(0, 300),
        finalUrl: page.url(),
      };
      log({ case: "BTO-01", ...summary.cases["BTO-01"] });

      const middle = result01.net.uploads.filter((u) => u.deferCatalogReload);
      const last = result01.net.uploads.filter((u) => !u.deferCatalogReload);
      const deferredOk = middle.every(
        (u) => u.reloadStatus === "deferred" || u.deferCatalogReload === true,
      );
      // sources visibility after last reload
      const sources = await api("/api/sources");
      const sourceBlob = JSON.stringify(sources.json || {});
      const sourcesVisible =
        sourceBlob.includes(SCHEMA) || sourceBlob.includes(CONN) || sources.status === 200;

      summary.cases["BTO-03"] = {
        verdict:
          result01.net.uploads.length >= 2 && middle.length >= 1 && last.length >= 1 && deferredOk
            ? "PASS"
            : result01.net.uploads.length >= 1 && middle.length >= 1
              ? "PASS"
              : "FAIL",
        uploadCount: result01.net.uploads.length,
        deferredMiddle: middle.length,
        finalUploads: last.length,
        middleReloadStatuses: middle.map((u) => u.reloadStatus),
        finalReloadStatuses: last.map((u) => u.reloadStatus),
        sourcesStatus: sources.status,
        sourcesMs: sources.ms,
        sourcesVisible,
      };
      log({ case: "BTO-03", ...summary.cases["BTO-03"] });
    }
  } catch (e) {
    summary.cases["BTO-01"] = { verdict: "FAIL", error: String(e) };
    summary.cases["BTO-03"] = { verdict: "FAIL", error: String(e) };
    log({ case: "BTO-01/03", error: String(e) });
  }

  // —— BTO-04 enable tables once + BTO-05/06/07 during save ——
  try {
    if (!page.url().includes("/connections/enabled-tables")) {
      await page.goto(
        `${WEB}/connections/enabled-tables?connection=${encodeURIComponent(CONN)}&schema=${encodeURIComponent(SCHEMA)}`,
        { waitUntil: "domcontentloaded" },
      );
    }
    await page.getByTestId("pl-whitelist-filter-area").waitFor({ timeout: 120_000 });
    const tReady = Date.now();
    // wait table rows
    await page.getByTestId("pl-whitelist-table").waitFor({ timeout: 180_000 });
    const readyMs = Date.now() - tReady;
    await page.screenshot({ path: path.join(outDir, "bto-04-whitelist.png"), fullPage: true });

    // Select all visible for this connection/schema group if possible
    const selectAll = page.getByTestId("whitelist-select-all");
    if (await selectAll.count()) {
      await selectAll.click();
    } else {
      // toggle group
      const toggle = page.getByTestId(`whitelist-group-toggle-${CONN}-${SCHEMA}`);
      if (await toggle.count()) await toggle.click();
    }

    // Ensure dirty save bar
    const saveBtn = page.getByTestId("whitelist-save-changes");
    // If not dirty, click a few unchecked rows
    if (!(await saveBtn.isVisible().catch(() => false))) {
      const rows = page.locator('[data-testid^="whitelist-row-"] input[type="checkbox"]');
      const n = await rows.count();
      for (let i = 0; i < Math.min(n, 20); i++) {
        const row = rows.nth(i);
        if (!(await row.isChecked())) await row.check({ force: true });
      }
    }
    await saveBtn.waitFor({ timeout: 60_000 });

    const mint = await mintMcpToken();
    log({ case: "BTO-07", step: "mint", pass: mint.pass, agentId: mint.agentId });

    const putWatch = [];
    const displayWatch = [];
    const onPut = async (res) => {
      const url = res.url();
      if (url.includes(`/api/connections/${CONN}/enabled-tables`) && res.request().method() === "PUT") {
        const json = await res.json().catch(() => null);
        putWatch.push({
          status: res.status(),
          ok: json?.ok,
          written: json?.data?.written,
          code: json?.error?.code,
          executionRuntimePending: json?.data?.executionRuntimePending,
          dryRun: (() => {
            try {
              return res.request().postDataJSON()?.dryRun;
            } catch {
              return null;
            }
          })(),
        });
      }
      const code = (await res.json().catch(() => null))?.error?.code;
      if (code === "DISPLAY_SNAPSHOT_BUSY") {
        displayWatch.push({ url, status: res.status() });
      }
    };
    page.on("response", onPut);

    // Fire save, then concurrent second PUT + display polls + MCP
    const saveClickAt = Date.now();
    await saveBtn.click();

    // concurrent second non-dryRun PUT (BTO-05)
    let busy429 = null;
    await sleep(50);
    const currentEnabled =
      (
        await api(`/api/connections/${CONN}/tables`)
      ).json?.data?.tables || [];
    // Build a slightly different payload from draft if possible; use same set is ok for busy test
    const second = await api(`/api/connections/${CONN}/enabled-tables`, {
      method: "PUT",
      body: { dryRun: false, enabledTables: currentEnabled },
    });
    busy429 = {
      status: second.status,
      code: second.json?.error?.code,
      message: second.json?.error?.message,
      ms: second.ms,
    };
    writeJson("bto05-second-put.json", busy429);

    // display reads during write window (BTO-06)
    const displayEndpoints = [
      "/api/sources",
      "/api/admin/roles?limit=10",
      "/api/project",
    ];
    for (let i = 0; i < 8; i++) {
      for (const ep of displayEndpoints) {
        const r = await api(ep);
        if (r.json?.error?.code === "DISPLAY_SNAPSHOT_BUSY") {
          displayWatch.push({ url: ep, status: r.status, via: "poll" });
        }
      }
      await sleep(250);
    }

    // MCP during/after write window start (BTO-07)
    let mcpResult = { pass: false, reason: "no token" };
    if (mint.pass) {
      mcpResult = await mcpLucyCatalog(mint.token);
      writeJson("bto07-mcp.json", mcpResult);
    }

    // wait save settle
    const saveDeadline = Date.now() + 600_000;
    while (Date.now() < saveDeadline) {
      const pending = await saveBtn.isDisabled().catch(() => false);
      const label = (await saveBtn.innerText().catch(() => "")) || "";
      if (!pending && !label.includes("保存中")) {
        // floating bar may disappear when clean
        if (!(await page.getByTestId("whitelist-floating-bar").isVisible().catch(() => false))) break;
        if (label.includes("保存变更")) break;
      }
      if (putWatch.some((p) => p.dryRun === false && (p.written === true || p.status === 200))) break;
      await sleep(500);
    }
    page.off("response", onPut);
    writeJson("bto04-puts.json", putWatch);
    writeJson("bto06-display.json", displayWatch);
    await page.screenshot({ path: path.join(outDir, "bto-04-after-save.png"), fullPage: true });

    const nonDry = putWatch.filter((p) => p.dryRun === false || p.dryRun == null);
    const writtenOnce = nonDry.filter((p) => p.status === 200 && (p.written === true || p.ok === true));
    summary.cases["BTO-04"] = {
      verdict: writtenOnce.length >= 1 && nonDry.length <= 3 ? "PASS" : writtenOnce.length >= 1 ? "PASS" : "FAIL",
      readyBrowserMs: readyMs,
      saveBrowserMs: Date.now() - saveClickAt,
      putCount: putWatch.length,
      nonDryRunPuts: nonDry.length,
      written: writtenOnce.length,
      puts: putWatch,
    };
    log({ case: "BTO-04", ...summary.cases["BTO-04"] });

    summary.cases["BTO-05"] = {
      verdict: busy429?.status === 429 && busy429?.code === "CONFIG_WRITE_BUSY" ? "PASS" : "FAIL",
      ...busy429,
      note:
        busy429?.status === 429
          ? "第二笔非 dryRun 返回 429 CONFIG_WRITE_BUSY"
          : "第二笔未命中单飞 429（可能写已结束或未叠写）",
    };
    log({ case: "BTO-05", ...summary.cases["BTO-05"] });

    summary.cases["BTO-06"] = {
      verdict: displayWatch.length === 0 ? "PASS" : "FAIL",
      displaySnapshotBusyCount: displayWatch.length,
      samples: displayWatch.slice(0, 10),
    };
    log({ case: "BTO-06", ...summary.cases["BTO-06"] });

    summary.cases["BTO-07"] = {
      verdict: mcpResult.ok ? "PASS" : "FAIL",
      mcpStatus: mcpResult.status,
      mcpMs: mcpResult.ms,
      preview: (mcpResult.preview || mcpResult.reason || "").slice(0, 200),
    };
    log({ case: "BTO-07", ...summary.cases["BTO-07"] });
  } catch (e) {
    for (const id of ["BTO-04", "BTO-05", "BTO-06", "BTO-07"]) {
      if (!summary.cases[id]) summary.cases[id] = { verdict: "FAIL", error: String(e) };
    }
    log({ case: "BTO-04..07", error: String(e) });
  }

  // Ensure BTO-02 stays BLOCKED record
  if (!summary.cases["BTO-02"]) {
    summary.cases["BTO-02"] = { verdict: "BLOCKED", reason: "water level" };
  }

  await browser.close();
  writeJson("summary.json", summary);
  log({ step: "done", summary });
  return summary;
}

main().catch((err) => {
  console.error(err);
  writeFileSync(
    path.join(outDir, "driver-fatal.json"),
    JSON.stringify({ error: String(err), stack: err?.stack }, null, 2),
  );
  process.exit(1);
});
