/**
 * UAT-SUITE-BULK-TABLE-ONBOARD r2 — full real foreground Chromium (1920x1080) + API/MCP driver
 * Targets isolated target-10k (2C/4Gi) stack (`lucy-b4-0162-t10k`).
 * Sequence:
 *   1. BTO-R0: health/readyz + real Chromium login + Connections card ready
 *   2. Add uat_scale_mysql_xl via AddSchemaDrawer + BTO-03 (350 tables, 3 chunks: 2 deferred + 1 final reload)
 *   3. BTO-08: Read-cancel (600 tables) + Write-cancel (600 new / 950 total, cancel after >=450 written) + Reopen resume check
 *   4. BTO-01: 2,000 tables real foreground column read (40 batches) + Manifest chunked write
 *   5. BTO-02: 5,000 tables real foreground column read (100 batches) + Manifest chunked write
 *   6. BTO-04..07: Enable newly onboarded XL tables in single PUT + 429 CONFIG_WRITE_BUSY + 0x DISPLAY_SNAPSHOT_BUSY + MCP lucy_catalog
 */
import { mkdirSync, writeFileSync, appendFileSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../../../../../../..");
const WEB = process.env.LUCY_WEBUI ?? "http://127.0.0.1:55486";
const MCP = process.env.LUCY_MCP ?? "http://127.0.0.1:57986/mcp";
const CONN = process.env.LUCY_BTO_CONN ?? "uat_t3m_scale";
const SCHEMA_XL = process.env.LUCY_BTO_SCHEMA ?? "uat_scale_mysql_xl";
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
  for (let i = 0; i < 30; i += 1) {
    const t0 = Date.now();
    const res = await fetch(`${WEB}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ adminId: ADMIN_ID, password: ADMIN_PASSWORD }),
    });
    const json = await res.json().catch(() => ({}));
    if (res.status === 200 && json?.ok) {
      cookieHeader = (res.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
      return { status: 200, apiMs: Date.now() - t0, me: json?.data?.me?.id };
    }
    if (res.status === 429) {
      await sleep(15_000);
      continue;
    }
    await sleep(2_000);
  }
  throw new Error("loginApi failed after retries");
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
  return { status: res.status, ms: Date.now() - t0, bytes: text.length, json };
}

async function mintMcpToken(agentId = "demo_agent") {
  const create = await api(`/api/admin/agents/${encodeURIComponent(agentId)}/tokens`, {
    method: "POST",
    body: {
      label: `bto-r2-${Date.now()}`,
      expires_at: new Date(Date.now() + 2 * 3600_000).toISOString(),
    },
  });
  const token =
    create.json?.data?.token ||
    create.json?.data?.accessToken ||
    create.json?.data?.secret ||
    null;
  if (!token) {
    return { ok: false, reason: "mint failed", status: create.status, apiMs: create.ms };
  }
  return { ok: true, token, agentId, mintMs: create.ms };
}

async function mcpLucyCatalog(token) {
  const tInit = Date.now();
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
        clientInfo: { name: "bto-r2", version: "1" },
      },
    }),
  });
  const session = init.headers.get("mcp-session-id") || init.headers.get("Mcp-Session-Id");
  await init.text().catch(() => "");
  const initMs = Date.now() - tInit;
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
  return { status: call.status, initMs, ms, ok, preview: text.slice(0, 600) };
}

async function browserLogin(page) {
  const t0 = Date.now();
  await page.goto(`${WEB}/login`, { waitUntil: "domcontentloaded" });
  const adminInput = page.locator('input[autocomplete="username"], input[placeholder*="lucy"]').first();
  await adminInput.waitFor({ state: "visible", timeout: 30_000 });
  await adminInput.fill(ADMIN_ID);
  await page.locator("#login-password").fill(ADMIN_PASSWORD);
  await page.locator('button[type="submit"], button:has-text("登录")').first().click();
  await page.waitForURL((u) => !u.pathname.includes("/login"), { timeout: 60_000 });
  return { browserMs: Date.now() - t0 };
}

async function waitConnectionsReady(page, schemaToWait = "uat_scale_mysql") {
  const t0 = Date.now();
  await page.goto(`${WEB}/connections`, { waitUntil: "domcontentloaded" });
  const card = page.getByTestId(`connection-card-${CONN}`);
  await card.waitFor({ state: "visible", timeout: 180_000 });
  await card.scrollIntoViewIfNeeded();
  const pending = page.getByTestId(`schema-actions-pending-${CONN}-${schemaToWait}`);
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    if (!(await pending.isVisible().catch(() => false))) break;
    await sleep(300);
  }
  await page
    .getByTestId(`schema-row-${CONN}-${schemaToWait}`)
    .waitFor({ state: "visible", timeout: 60_000 })
    .catch(() => null);
  return { browserMs: Date.now() - t0 };
}

async function openAddSchemaPrep(page, schema) {
  await waitConnectionsReady(page, "uat_scale_mysql");
  const addBtn = page.getByTestId(`add-schema-${CONN}`);
  await addBtn.scrollIntoViewIfNeeded();
  await addBtn.click();
  await page.getByTestId("add-schema-drawer").waitFor({ state: "visible", timeout: 30_000 });
  const select = page.getByTestId("add-schema-select");
  await page
    .locator(`select[data-testid="add-schema-select"] option[value="${schema}"]`)
    .waitFor({ state: "attached", timeout: 60_000 });
  await select.selectOption(schema);
  await page.getByTestId("add-schema-preview-btn").click();
  const confirm = page.getByTestId("add-schema-confirm-btn");
  await confirm.waitFor({ state: "visible", timeout: 60_000 });
  await confirm.click();
  await page.getByTestId("add-schema-success-message").waitFor({ state: "visible", timeout: 60_000 });
}

async function openRefreshStructure(page, schema) {
  await waitConnectionsReady(page, schema);
  const more = page.getByTestId(`schema-more-${CONN}-${schema}`);
  await more.scrollIntoViewIfNeeded();
  await more.locator("summary").click({ force: true });
  const refresh = page.getByTestId(`refresh-structure-${CONN}-${schema}`);
  await refresh.waitFor({ state: "visible", timeout: 15_000 });
  await refresh.click();
  await page.getByTestId("prepare-structure-drawer").waitFor({ state: "visible", timeout: 30_000 });
}

async function runNamesRead(page, idPrefix) {
  const t0 = Date.now();
  await page.getByTestId(`${idPrefix}-read-structure`).click();
  const picker = page.getByTestId(`${idPrefix}-table-picker`);
  const err = page.getByTestId(`${idPrefix}-structure-error`);
  for (;;) {
    if (await picker.isVisible().catch(() => false)) break;
    if (await err.isVisible().catch(() => false)) {
      const msg = await err.innerText();
      throw new Error(`names read failed (${idPrefix}): ${msg}`);
    }
    if (Date.now() - t0 > 180_000) throw new Error(`names read timeout (${idPrefix})`);
    await sleep(250);
  }
  const count = await page.locator(`input[data-testid^="${idPrefix}-add-table-"]`).count();
  return { browserMs: Date.now() - t0, optionalTables: count };
}

async function selectExact(page, idPrefix, n) {
  const t0 = Date.now();
  const picker = page.getByTestId(`${idPrefix}-table-picker`);
  const clearBtn = picker.getByRole("button", { name: "清除" });
  await clearBtn.click();
  let checked = 0;
  while (checked < n) {
    const end = Math.min(n, checked + 100);
    await page.evaluate(
      ({ prefix, start, stop }) => {
        const inputs = document.querySelectorAll(`input[data-testid^="${prefix}-add-table-"]`);
        for (let i = start; i < stop && i < inputs.length; i += 1) {
          if (!inputs[i].checked) inputs[i].click();
        }
      },
      { prefix: idPrefix, start: checked, stop: end }
    );
    checked = end;
    await sleep(5);
  }
  const selected = await page.evaluate(
    (prefix) =>
      document.querySelectorAll(`input[data-testid^="${prefix}-add-table-"]:checked`).length,
    idPrefix
  );
  return { selected, selectBrowserMs: Date.now() - t0 };
}

function attachNetworkRecorder(page) {
  const reqTimes = new Map();
  const events = {
    schemaStructure: [],
    uploads: [],
    enabledPuts: [],
  };
  const onReq = (req) => {
    reqTimes.set(req, Date.now());
  };
  const onRes = async (res) => {
    const req = res.request();
    const url = res.url();
    const apiMs = reqTimes.has(req) ? Date.now() - reqTimes.get(req) : null;
    try {
      if (url.includes("/schema-structure") && req.method() === "POST") {
        let reqBody = null;
        try {
          reqBody = req.postDataJSON();
        } catch {
          /* ignore */
        }
        const json = await res.json().catch(() => null);
        events.schemaStructure.push({
          status: res.status(),
          apiMs,
          requestedTables: Array.isArray(reqBody?.tables) ? reqBody.tables.length : 0,
          namesOnly: json?.data?.namesOnly === true,
          tableCount: json?.data?.tableCount ?? null,
          columnCount: json?.data?.columnCount ?? null,
          deferred: json?.data?.deferred?.length ?? 0,
          rejections: json?.data?.rejections?.length ?? 0,
          errCode: json?.error?.code ?? null,
        });
      }
      if (url.includes("/api/catalog/assets/upload") && req.method() === "POST") {
        let reqBody = null;
        try {
          reqBody = req.postDataJSON();
        } catch {
          /* ignore */
        }
        const json = await res.json().catch(() => null);
        events.uploads.push({
          status: res.status(),
          apiMs,
          deferCatalogReload: reqBody?.deferCatalogReload === true,
          reloadStatus: json?.data?.reload?.status ?? null,
          tables: json?.data?.validation?.tables ?? null,
          ok: json?.ok === true,
        });
      }
      if (url.includes("/enabled-tables") && req.method() === "PUT") {
        let dryRun = null;
        try {
          dryRun = req.postDataJSON()?.dryRun;
        } catch {
          /* ignore */
        }
        const json = await res.json().catch(() => null);
        events.enabledPuts.push({
          status: res.status(),
          apiMs,
          dryRun,
          ok: json?.ok === true,
          written: json?.data?.written === true,
          code: json?.error?.code ?? null,
        });
      }
    } catch {
      /* ignore */
    }
  };
  page.on("request", onReq);
  page.on("response", onRes);
  return {
    events,
    detach: () => {
      page.off("request", onReq);
      page.off("response", onRes);
    },
  };
}

async function runCommitLoop(
  page,
  idPrefix,
  { cancelMode = "none", minWrittenBeforeCancel = 450, timeoutMs = 1_800_000 } = {}
) {
  const rec = attachNetworkRecorder(page);
  const t0 = Date.now();
  await page.getByTestId(`${idPrefix}-add-tables`).click();

  let cancelled = false;
  let sawReadProgress = false;
  let sawWriteProgress = false;
  const readSamples = [];
  const writeSamples = [];
  let errorText = "";
  let done = false;
  const drawerTestId = idPrefix === "add-schema" ? "add-schema-drawer" : "prepare-structure-drawer";

  while (Date.now() - t0 < timeoutMs) {
    const progressEl = page.getByTestId(`${idPrefix}-progress`);
    if (await progressEl.isVisible().catch(() => false)) {
      const txt = (await progressEl.innerText().catch(() => "")) || "";
      if (txt.includes("正在读取字段")) {
        sawReadProgress = true;
        if (readSamples.length === 0 || readSamples[readSamples.length - 1] !== txt) {
          if (readSamples.length < 20) readSamples.push(txt);
        }
        if (cancelMode === "read" && !cancelled) {
          await page.getByTestId(`${idPrefix}-cancel-write`).click().catch(() => null);
          cancelled = true;
        }
      }
      if (txt.includes("正在写入 Manifest")) {
        sawWriteProgress = true;
        if (writeSamples.length === 0 || writeSamples[writeSamples.length - 1] !== txt) {
          if (writeSamples.length < 20) writeSamples.push(txt);
        }
        const m = txt.match(/正在写入 Manifest\s+(\d+)\//);
        const writtenSoFar = m ? Number(m[1]) : 0;
        if (cancelMode === "write" && !cancelled && writtenSoFar >= minWrittenBeforeCancel) {
          await page.getByTestId(`${idPrefix}-cancel-write`).click().catch(() => null);
          cancelled = true;
        }
      }
    }

    const errEl = page.getByTestId(`${idPrefix}-structure-error`);
    if (await errEl.isVisible().catch(() => false)) {
      errorText = await errEl.innerText();
      const cancelBtnVisible = await page
        .getByTestId(`${idPrefix}-cancel-write`)
        .isVisible()
        .catch(() => false);
      if (!cancelBtnVisible) {
        done = true;
        break;
      }
    }

    if (cancelMode === "none") {
      if (page.url().includes("/connections/enabled-tables")) {
        done = true;
        break;
      }
      const drawerVisible = await page.getByTestId(drawerTestId).isVisible().catch(() => false);
      if (!drawerVisible) {
        done = true;
        break;
      }
    } else if (cancelled) {
      const cancelBtnVisible = await page
        .getByTestId(`${idPrefix}-cancel-write`)
        .isVisible()
        .catch(() => false);
      if (!cancelBtnVisible) {
        await sleep(300);
        if (await errEl.isVisible().catch(() => false)) {
          errorText = await errEl.innerText();
        }
        done = true;
        break;
      }
    }
    await sleep(50);
  }

  rec.detach();
  return {
    browserMs: Date.now() - t0,
    done,
    cancelled,
    sawReadProgress,
    sawWriteProgress,
    readSamples,
    writeSamples,
    errorText,
    net: rec.events,
  };
}

function summarizeStructureEvents(list) {
  const colReads = list.filter((e) => !e.namesOnly && e.requestedTables > 0);
  const okReads = colReads.filter((e) => e.status === 200);
  const failReads = colReads.filter((e) => e.status !== 200);
  const lat = okReads.map((e) => e.apiMs).filter((x) => typeof x === "number").sort((a, b) => a - b);
  return {
    totalBatchCalls: colReads.length,
    okBatches: okReads.length,
    failedBatches: failReads.length,
    totalReadTables: okReads.reduce((a, b) => a + (b.tableCount || 0), 0),
    totalDeferred: okReads.reduce((a, b) => a + (b.deferred || 0), 0),
    totalRejections: okReads.reduce((a, b) => a + (b.rejections || 0), 0),
    minApiMs: lat[0] ?? null,
    p50ApiMs: lat.length ? lat[Math.floor(lat.length / 2)] : null,
    p95ApiMs: lat.length ? lat[Math.floor(lat.length * 0.95)] : null,
    maxApiMs: lat.length ? lat[lat.length - 1] : null,
    sumApiMs: lat.reduce((a, b) => a + b, 0),
  };
}

async function main() {
  writeFileSync(logPath, "");
  const summary = {
    suite: "UAT-SUITE-BULK-TABLE-ONBOARD",
    run: "2026-12-07-cursor-bto-r2",
    conn: CONN,
    schemaXl: SCHEMA_XL,
    viewport: "1920x1080",
    headless: false,
    cases: {},
  };

  const loginRes = await loginApi();
  log({ step: "loginApi", ...loginRes });

  const health = await api("/api/health");
  const readyz = await api("/api/readyz");
  writeJson("health-pre.json", { health, readyz });

  const liveSchemas = await api(`/api/connections/${CONN}/live-schemas`);
  const liveXl = await api(`/api/connections/${CONN}/live-tables?schema=${SCHEMA_XL}&refresh=1`);
  const ssXlNames = await api(`/api/connections/${CONN}/schema-structure`, {
    method: "POST",
    body: { schema: SCHEMA_XL },
  });
  const water = {
    xlLiveTables: liveXl.json?.data?.tables?.length ?? 0,
    xlLiveStatus: liveXl.json?.data?.status,
    xlReadChannel: liveXl.json?.data?.readChannel,
    xlLiveMs: liveXl.ms,
    xlStructureStatus: ssXlNames.status,
    xlStructureNamesOnly: ssXlNames.json?.data?.namesOnly,
    xlStructureTableCount: ssXlNames.json?.data?.tableCount,
    xlStructureMs: ssXlNames.ms,
    schemasCount: (liveSchemas.json?.data?.schemas || []).length,
    bto01Ready: (liveXl.json?.data?.tables?.length ?? 0) >= 2000,
    bto02Ready: (liveXl.json?.data?.tables?.length ?? 0) >= 5000,
  };
  writeJson("water-level.json", water);
  log({ step: "water", ...water });
  if (!water.bto01Ready || !water.bto02Ready) {
    throw new Error(`Water level insufficient: ${JSON.stringify(water)}`);
  }

  const browser = await chromium.launch({ headless: false });
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  const page = await context.newPage();

  // —— 1. BTO-R0 ——
  const tR0 = Date.now();
  const loginUi = await browserLogin(page);
  const connUi = await waitConnectionsReady(page, "uat_scale_mysql");
  const cardVisible = await page.getByTestId(`connection-card-${CONN}`).isVisible();
  const schemaToolbar = await page
    .getByTestId(`connection-schema-toolbar-${CONN}`)
    .isVisible()
    .catch(() => false);
  await page.screenshot({ path: path.join(outDir, "bto-r0-connections.png"), fullPage: true });
  summary.cases["BTO-R0"] = {
    verdict:
      health.status === 200 &&
      health.json?.ok &&
      readyz.status === 200 &&
      health.json?.data?.ktxRuntime?.ready &&
      cardVisible
        ? "PASS"
        : "FAIL",
    browserMs: Date.now() - tR0,
    loginBrowserMs: loginUi.browserMs,
    connectionsBrowserMs: connUi.browserMs,
    healthApiMs: health.ms,
    readyzApiMs: readyz.ms,
    ktxReady: health.json?.data?.ktxRuntime?.ready,
    cardVisible,
    schemaToolbar,
  };
  log({ case: "BTO-R0", ...summary.cases["BTO-R0"] });

  // —— 2. Add XL Schema + BTO-03 (350 tables, 3 chunks: 2 deferred + 1 final reload) ——
  await openAddSchemaPrep(page, SCHEMA_XL);
  const names03 = await runNamesRead(page, "add-schema");
  log({ case: "BTO-03", step: "names", ...names03 });
  const sel03 = await selectExact(page, "add-schema", 350);
  const bto03Res = await runCommitLoop(page, "add-schema", { cancelMode: "none" });
  const sourcesAfter03 = await api("/api/sources");
  const xlSources03 = (sourcesAfter03.json?.data?.tables || []).filter(
    (t) => t.conn === CONN && t.schema === SCHEMA_XL
  ).length;
  await page.screenshot({ path: path.join(outDir, "bto-03-done.png"), fullPage: true });
  writeJson("bto03-network.json", {
    names03,
    sel03,
    stats: summarizeStructureEvents(bto03Res.net.schemaStructure),
    uploads: bto03Res.net.uploads,
    writeSamples: bto03Res.writeSamples,
    xlSourcesAfter: xlSources03,
  });

  const midUploads03 = bto03Res.net.uploads.filter((u) => u.deferCatalogReload);
  const finalUploads03 = bto03Res.net.uploads.filter((u) => !u.deferCatalogReload);
  summary.cases["BTO-03"] = {
    verdict:
      bto03Res.done &&
      !bto03Res.errorText &&
      midUploads03.length >= 2 &&
      finalUploads03.length === 1 &&
      midUploads03.every((u) => u.ok && u.reloadStatus === "deferred") &&
      finalUploads03[0]?.ok &&
      finalUploads03[0]?.reloadStatus === "success" &&
      xlSources03 === 350
        ? "PASS"
        : "FAIL",
    selected: sel03.selected,
    selectBrowserMs: sel03.selectBrowserMs,
    browserMs: bto03Res.browserMs,
    uploadsCount: bto03Res.net.uploads.length,
    deferredMiddleCount: midUploads03.length,
    finalReloadStatus: finalUploads03[0]?.reloadStatus ?? null,
    uploadApiMsMax: Math.max(...bto03Res.net.uploads.map((u) => u.apiMs || 0)),
    uploadApiMsFinal: finalUploads03[0]?.apiMs ?? null,
    sourcesApiMs: sourcesAfter03.ms,
    xlSourcesAfter: xlSources03,
  };
  log({ case: "BTO-03", ...summary.cases["BTO-03"] });

  // —— 3. BTO-08: Read-cancel + Write-cancel + Reopen Resume ——
  await openRefreshStructure(page, SCHEMA_XL);
  const names08 = await runNamesRead(page, "prepare-structure");
  log({ case: "BTO-08", step: "names", ...names08 });

  // Part A: Read cancel (600 tables)
  const selReadCancel = await selectExact(page, "prepare-structure", 600);
  const readCancelRes = await runCommitLoop(page, "prepare-structure", { cancelMode: "read" });
  await page.screenshot({ path: path.join(outDir, "bto-08-after-read-cancel.png"), fullPage: true });
  log({ case: "BTO-08", step: "readCancel", selReadCancel, cancelled: readCancelRes.cancelled, msg: readCancelRes.errorText });

  // Part B: Write cancel (600 new -> 900 merged -> cancel after >=250 chunk tables written, i.e. 300 existing + ~300 new)
  const selWriteCancel = await selectExact(page, "prepare-structure", 600);
  const writeCancelRes = await runCommitLoop(page, "prepare-structure", {
    cancelMode: "write",
    minWrittenBeforeCancel: 250,
  });
  await page.screenshot({ path: path.join(outDir, "bto-08-after-write-cancel.png"), fullPage: true });
  writeJson("bto08-network.json", {
    names08,
    readCancel: readCancelRes,
    writeCancel: writeCancelRes,
  });

  const manifestAfter08 = await api(
    `/api/catalog/assets/schema-manifest?connectionId=${encodeURIComponent(CONN)}&schema=${encodeURIComponent(SCHEMA_XL)}`
  );
  const writtenIn08 =
    (manifestAfter08.json?.data?.content || "").match(/^\s{2}[a-zA-Z0-9_]+:/gm)?.length ?? 0;

  const closeDrawerBtn = page.locator('[data-testid="prepare-structure-drawer"] button[aria-label="关闭"]');
  if (await closeDrawerBtn.isVisible().catch(() => false)) {
    await closeDrawerBtn.click();
    await page.getByTestId("prepare-structure-drawer").waitFor({ state: "hidden", timeout: 10_000 }).catch(() => null);
  }
  await openRefreshStructure(page, SCHEMA_XL);
  const namesAfter08 = await runNamesRead(page, "prepare-structure");

  const bto08Pass =
    readCancelRes.cancelled &&
    /已取消读取/.test(readCancelRes.errorText || "") &&
    writeCancelRes.cancelled &&
    writeCancelRes.sawWriteProgress &&
    /已取消写入/.test(writeCancelRes.errorText || "") &&
    writtenIn08 >= 450 &&
    writtenIn08 < 900 &&
    namesAfter08.optionalTables === 12000 - writtenIn08;

  summary.cases["BTO-08"] = {
    verdict: bto08Pass ? "PASS" : "FAIL",
    readCancelBrowserMs: readCancelRes.browserMs,
    readCancelMsg: readCancelRes.errorText,
    writeCancelBrowserMs: writeCancelRes.browserMs,
    writeCancelMsg: writeCancelRes.errorText,
    writeCancelUploads: writeCancelRes.net.uploads.length,
    deferredInCancel: writeCancelRes.net.uploads.filter((u) => u.deferCatalogReload).length,
    partialManifestTables: writtenIn08,
    reopenRemainingTables: namesAfter08.optionalTables,
    reopenNamesBrowserMs: namesAfter08.browserMs,
    manifestCheckApiMs: manifestAfter08.ms,
  };
  log({ case: "BTO-08", ...summary.cases["BTO-08"] });

  // —— 4. BTO-01: 2,000 tables real foreground read + Manifest write ——
  const sel01 = await selectExact(page, "prepare-structure", 2000);
  await page.screenshot({ path: path.join(outDir, "bto-01-selected.png"), fullPage: true });
  log({ case: "BTO-01", step: "selected", ...sel01 });

  const bto01Res = await runCommitLoop(page, "prepare-structure", { cancelMode: "none" });
  const bto01Stats = summarizeStructureEvents(bto01Res.net.schemaStructure);
  const sourcesAfter01 = await api("/api/sources");
  const xlSources01 = (sourcesAfter01.json?.data?.tables || []).filter(
    (t) => t.conn === CONN && t.schema === SCHEMA_XL
  ).length;
  await page.screenshot({ path: path.join(outDir, "bto-01-done.png"), fullPage: true });
  writeJson("bto01-network.json", {
    sel01,
    bto01Stats,
    uploadsCount: bto01Res.net.uploads.length,
    midDeferredCount: bto01Res.net.uploads.filter(
      (u) => u.deferCatalogReload && u.reloadStatus === "deferred"
    ).length,
    finalReload: bto01Res.net.uploads.filter((u) => !u.deferCatalogReload),
    readSamples: bto01Res.readSamples,
    writeSamples: bto01Res.writeSamples,
    xlSourcesAfter: xlSources01,
  });

  summary.cases["BTO-01"] = {
    verdict:
      bto01Res.done &&
      !bto01Res.errorText &&
      sel01.selected === 2000 &&
      bto01Stats.okBatches === 40 &&
      bto01Stats.failedBatches === 0 &&
      bto01Stats.totalReadTables === 2000 &&
      bto01Res.sawReadProgress &&
      xlSources01 >= 2450
        ? "PASS"
        : "FAIL",
    selected: sel01.selected,
    selectBrowserMs: sel01.selectBrowserMs,
    browserMs: bto01Res.browserMs,
    ...bto01Stats,
    uploadsCount: bto01Res.net.uploads.length,
    xlSourcesAfter: xlSources01,
    sourcesApiMs: sourcesAfter01.ms,
    errorText: bto01Res.errorText,
  };
  log({ case: "BTO-01", ...summary.cases["BTO-01"] });

  // —— 5. BTO-02: 5,000 tables on remaining >= 9,050 XL optional tables ——
  await openRefreshStructure(page, SCHEMA_XL);
  const names02 = await runNamesRead(page, "prepare-structure");
  log({ case: "BTO-02", step: "names", ...names02 });
  const sel02 = await selectExact(page, "prepare-structure", 5000);
  await page.screenshot({ path: path.join(outDir, "bto-02-selected.png"), fullPage: true });
  log({ case: "BTO-02", step: "selected", ...sel02 });

  const bto02Res = await runCommitLoop(page, "prepare-structure", { cancelMode: "none" });
  const bto02Stats = summarizeStructureEvents(bto02Res.net.schemaStructure);
  const sourcesAfter02 = await api("/api/sources");
  const xlSources02 = (sourcesAfter02.json?.data?.tables || []).filter(
    (t) => t.conn === CONN && t.schema === SCHEMA_XL
  ).length;
  await page.screenshot({ path: path.join(outDir, "bto-02-done.png"), fullPage: true });
  writeJson("bto02-network.json", {
    names02,
    sel02,
    bto02Stats,
    uploadsCount: bto02Res.net.uploads.length,
    midDeferredCount: bto02Res.net.uploads.filter(
      (u) => u.deferCatalogReload && u.reloadStatus === "deferred"
    ).length,
    finalReload: bto02Res.net.uploads.filter((u) => !u.deferCatalogReload),
    readSamples: bto02Res.readSamples,
    writeSamples: bto02Res.writeSamples,
    xlSourcesAfter: xlSources02,
  });

  summary.cases["BTO-02"] = {
    verdict:
      bto02Res.done &&
      !bto02Res.errorText &&
      names02.optionalTables >= 5000 &&
      sel02.selected === 5000 &&
      bto02Stats.okBatches === 100 &&
      bto02Stats.failedBatches === 0 &&
      bto02Stats.totalReadTables === 5000 &&
      xlSources02 >= 7450
        ? "PASS"
        : "FAIL",
    optionalTablesAvailable: names02.optionalTables,
    selected: sel02.selected,
    selectBrowserMs: sel02.selectBrowserMs,
    browserMs: bto02Res.browserMs,
    ...bto02Stats,
    uploadsCount: bto02Res.net.uploads.length,
    xlSourcesAfter: xlSources02,
    sourcesApiMs: sourcesAfter02.ms,
    errorText: bto02Res.errorText,
  };
  log({ case: "BTO-02", ...summary.cases["BTO-02"] });

  // —— 6. BTO-04..07: Enable newly onboarded XL tables in single PUT + concurrent write busy + display + MCP ——
  const tNav04 = Date.now();
  await page.goto(
    `${WEB}/connections/enabled-tables?connection=${encodeURIComponent(CONN)}&schema=${encodeURIComponent(SCHEMA_XL)}`,
    { waitUntil: "domcontentloaded" }
  );
  await page.getByTestId("pl-whitelist-filter-area").waitFor({ state: "visible", timeout: 180_000 });
  await page.getByTestId("pl-whitelist-table").waitFor({ state: "visible", timeout: 180_000 });
  await page.waitForFunction(
    () => {
      const el = document.querySelector('[data-testid="pl-whitelist-selection-summary"]');
      if (!el) return false;
      const m = (el.textContent || "").match(/\/\s*(\d+)/);
      return m ? Number(m[1]) >= 7450 : false;
    },
    null,
    { timeout: 180_000 }
  );
  const readyBrowserMs04 = Date.now() - tNav04;

  await page.locator('select[aria-label="状态筛选"]').selectOption("all");
  await sleep(300);
  const beforeSummary = await page.getByTestId("pl-whitelist-selection-summary").innerText();
  await page.getByTestId("whitelist-select-all").click();
  await sleep(300);
  const afterSummary = await page.getByTestId("pl-whitelist-selection-summary").innerText();
  log({ step: "BTO-04-select-all", beforeSummary, afterSummary });

  const saveBtn = page.getByTestId("whitelist-save-changes");
  await saveBtn.waitFor({ state: "visible", timeout: 30_000 });
  await page.screenshot({ path: path.join(outDir, "bto-04-before-save.png"), fullPage: true });

  const preConn = await api("/api/connections");
  const currentEnabled =
    (preConn.json?.data?.connections || []).find((c) => c.id === CONN)?.enabledTables || [];
  const preEnabledCount = currentEnabled.length;

  const rec04 = attachNetworkRecorder(page);
  let putDispatched = false;
  const onPutDispatch = (req) => {
    if (req.url().includes("/enabled-tables") && req.method() === "PUT") {
      putDispatched = true;
    }
  };
  page.on("request", onPutDispatch);
  const saveAt = Date.now();
  await saveBtn.click();
  const waitReqDeadline = Date.now() + 5_000;
  while (!putDispatched && Date.now() < waitReqDeadline) await sleep(15);
  page.off("request", onPutDispatch);
  await sleep(30);

  // BTO-05: Concurrent second non-dryRun PUT while save is in flight
  const secondPut = await api(`/api/connections/${CONN}/enabled-tables`, {
    method: "PUT",
    body: { dryRun: false, enabledTables: currentEnabled },
  });
  const busy429 = {
    status: secondPut.status,
    code: secondPut.json?.error?.code,
    message: secondPut.json?.error?.message,
    apiMs: secondPut.ms,
  };
  writeJson("bto05-second-put.json", busy429);

  // BTO-06: Poll display reads during the write window
  const displayReads = [];
  for (let i = 0; i < 10; i += 1) {
    for (const ep of ["/api/sources", "/api/admin/roles?limit=10", "/api/project"]) {
      const r = await api(ep);
      displayReads.push({
        ep,
        status: r.status,
        apiMs: r.ms,
        code: r.json?.error?.code ?? null,
      });
    }
    await sleep(150);
  }
  const displayBusy = displayReads.filter((r) => r.code === "DISPLAY_SNAPSHOT_BUSY");
  writeJson("bto06-display.json", {
    totalPolls: displayReads.length,
    busyCount: displayBusy.length,
    samples: displayReads.slice(0, 12),
  });

  // BTO-07: Same-window authorized MCP lucy_catalog
  const mint = await mintMcpToken("demo_agent");
  const mcpRes = mint.ok ? await mcpLucyCatalog(mint.token) : mint;
  writeJson("bto07-mcp.json", { agentId: "demo_agent", mintMs: mint.mintMs ?? null, ...mcpRes });

  // Wait for primary UI PUT completion
  const saveDeadline = Date.now() + 600_000;
  while (Date.now() < saveDeadline) {
    if (
      rec04.events.enabledPuts.some(
        (p) => (p.dryRun === false || p.dryRun == null) && p.status === 200 && p.written
      )
    ) {
      break;
    }
    const barVisible = await page
      .getByTestId("whitelist-floating-bar")
      .isVisible()
      .catch(() => false);
    if (!barVisible && Date.now() - saveAt > 1500) break;
    await sleep(250);
  }
  const saveBrowserMs = Date.now() - saveAt;
  rec04.detach();
  await page.screenshot({ path: path.join(outDir, "bto-04-after-save.png"), fullPage: true });
  writeJson("bto04-puts.json", rec04.events.enabledPuts);

  const postConn = await api("/api/connections");
  const postEnabledCount =
    (postConn.json?.data?.connections || []).find((c) => c.id === CONN)?.enabledTables?.length ?? 0;

  const nonDryPuts = rec04.events.enabledPuts.filter((p) => p.dryRun === false || p.dryRun == null);
  const writtenPuts = nonDryPuts.filter((p) => p.status === 200 && p.written);

  summary.cases["BTO-04"] = {
    verdict:
      nonDryPuts.length === 1 &&
      writtenPuts.length === 1 &&
      postEnabledCount > preEnabledCount + 5000
        ? "PASS"
        : "FAIL",
    readyBrowserMs: readyBrowserMs04,
    saveBrowserMs,
    putApiMs: writtenPuts[0]?.apiMs ?? null,
    nonDryRunPutCount: nonDryPuts.length,
    written: writtenPuts.length,
    preEnabledCount,
    postEnabledCount,
    beforeSummary,
    afterSummary,
  };
  summary.cases["BTO-05"] = {
    verdict:
      busy429.status === 429 &&
      busy429.code === "CONFIG_WRITE_BUSY" &&
      postEnabledCount > preEnabledCount + 5000
        ? "PASS"
        : "FAIL",
    ...busy429,
    secondNotPersisted: postEnabledCount > preEnabledCount + 5000,
  };
  summary.cases["BTO-06"] = {
    verdict: displayBusy.length === 0 && displayReads.every((r) => r.status === 200) ? "PASS" : "FAIL",
    totalPolls: displayReads.length,
    displaySnapshotBusyCount: displayBusy.length,
    maxDisplayApiMs: Math.max(...displayReads.map((r) => r.apiMs)),
  };
  summary.cases["BTO-07"] = {
    verdict: mcpRes.ok ? "PASS" : "FAIL",
    mcpStatus: mcpRes.status,
    mcpInitMs: mcpRes.initMs,
    mcpApiMs: mcpRes.ms,
    mintApiMs: mint.mintMs ?? null,
    preview: (mcpRes.preview || mcpRes.reason || "").slice(0, 200),
  };

  for (const c of ["BTO-04", "BTO-05", "BTO-06", "BTO-07"]) {
    log({ case: c, ...summary.cases[c] });
  }

  const allCases = Object.values(summary.cases);
  summary.overallVerdict = allCases.every((c) => c.verdict === "PASS") ? "PASS" : "FAIL";
  writeJson("summary.json", summary);
  log({ step: "done", overallVerdict: summary.overallVerdict });

  await browser.close();
  if (summary.overallVerdict !== "PASS") process.exit(1);
}

main().catch((err) => {
  console.error(err);
  writeJson("driver-fatal.json", { error: String(err), stack: err?.stack });
  process.exit(1);
});
