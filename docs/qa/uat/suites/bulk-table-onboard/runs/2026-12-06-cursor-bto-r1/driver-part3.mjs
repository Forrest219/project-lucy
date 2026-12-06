/**
 * BTO part3 — BTO-04..07 enable-tables write window (dirty via 未启用→全选)
 */
import { writeFileSync, appendFileSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../../../../../../..");
const WEB = process.env.LUCY_WEBUI ?? "http://127.0.0.1:55176";
const MCP = process.env.LUCY_MCP ?? "http://127.0.0.1:57881/mcp";
const CONN = "uat_t3m_scale";
const SCHEMA = "uat_scale_mysql";
const ADMIN_ID = process.env.LUCY_ADMIN_ID ?? "";
const ADMIN_PASSWORD = process.env.LUCY_ADMIN_PASSWORD ?? "";
const outDir = __dirname;

const require = createRequire(path.join(ROOT, "webui/package.json"));
const { chromium } = require("@playwright/test");
const logPath = path.join(outDir, "observations-part3.jsonl");
const log = (o) => {
  appendFileSync(logPath, JSON.stringify({ ts: new Date().toISOString(), ...o }) + "\n");
  console.log(JSON.stringify(o).slice(0, 1400));
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const writeJson = (name, data) => writeFileSync(path.join(outDir, name), JSON.stringify(data, null, 2));

let cookieHeader = "";
async function loginApi() {
  const res = await fetch(`${WEB}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ adminId: ADMIN_ID, password: ADMIN_PASSWORD }),
  });
  const json = await res.json();
  cookieHeader = (res.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
  if (!json?.ok) throw new Error("login failed");
}

async function api(pathname, { method = "GET", body } = {}) {
  const t0 = Date.now();
  const res = await fetch(`${WEB}${pathname}`, {
    method,
    headers: {
      cookie: cookieHeader,
      ...(body ? { "content-type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, ms: Date.now() - t0, json };
}

async function mintAndMcp() {
  const agents = await api("/api/admin/agents?limit=50&projection=rank");
  const list = agents.json?.data?.agents || agents.json?.data?.items || agents.json?.data || [];
  const arr = Array.isArray(list) ? list : [];
  const agent = arr.find((a) => a.id);
  if (!agent?.id) return { ok: false, reason: "no agent" };
  const create = await api(`/api/admin/agents/${encodeURIComponent(agent.id)}/tokens`, {
    method: "POST",
    body: {
      label: `bto-r1-p3-${Date.now()}`,
      expires_at: new Date(Date.now() + 2 * 3600_000).toISOString(),
    },
  });
  const token = create.json?.data?.token || create.json?.data?.accessToken;
  if (!token) return { ok: false, reason: "mint failed", status: create.status };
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
        clientInfo: { name: "bto-r1-p3", version: "1" },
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
  return {
    ok: call.status === 200 && /connection|source|catalog/i.test(text),
    status: call.status,
    ms: Date.now() - t0,
    preview: text.slice(0, 500),
  };
}

async function main() {
  writeFileSync(logPath, "");
  await loginApi();
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  await context.addCookies(
    cookieHeader.split("; ").filter(Boolean).map((pair) => {
      const i = pair.indexOf("=");
      return {
        name: pair.slice(0, i),
        value: pair.slice(i + 1),
        domain: "127.0.0.1",
        path: "/",
        httpOnly: true,
      };
    }),
  );
  const page = await context.newPage();
  const tNav = Date.now();
  await page.goto(
    `${WEB}/connections/enabled-tables?connection=${encodeURIComponent(CONN)}&schema=${encodeURIComponent(SCHEMA)}`,
    { waitUntil: "domcontentloaded" },
  );
  await page.getByTestId("pl-whitelist-filter-area").waitFor({ timeout: 180_000 });
  await page.getByTestId("pl-whitelist-table").waitFor({ timeout: 180_000 });
  const readyMs = Date.now() - tNav;

  // Filter to 未启用 then 全选 → dirty
  await page.locator('select[aria-label="状态筛选"]').selectOption("disabled");
  await sleep(500);
  const summaryBefore = await page.getByTestId("pl-whitelist-selection-summary").innerText().catch(() => "");
  log({ step: "filter-disabled", summaryBefore });
  const selectAll = page.getByTestId("whitelist-select-all");
  if (await selectAll.count()) {
    await selectAll.click();
  } else {
    // fallback: check first 50 unchecked boxes across pages
    const boxes = page.locator('[data-testid^="whitelist-row-"] input[type="checkbox"]');
    const n = await boxes.count();
    for (let i = 0; i < n; i++) {
      const b = boxes.nth(i);
      if (!(await b.isChecked())) await b.check({ force: true });
    }
  }
  await sleep(300);
  const summaryAfter = await page.getByTestId("pl-whitelist-selection-summary").innerText().catch(() => "");
  log({ step: "after-select", summaryAfter });

  // If still not dirty, invert twice on all filter
  let saveBtn = page.getByTestId("whitelist-save-changes");
  if (!(await saveBtn.isVisible().catch(() => false))) {
    await page.locator('select[aria-label="状态筛选"]').selectOption("all");
    await sleep(300);
    const invert = page.getByTestId("whitelist-invert");
    if (await invert.count()) {
      await invert.click();
      await sleep(200);
      await invert.click();
    }
    // uncheck one then check to force dirty
    const boxes = page.locator('[data-testid^="whitelist-row-"] input[type="checkbox"]');
    const n = await boxes.count();
    if (n > 0) {
      const b = boxes.first();
      if (await b.isChecked()) {
        await b.uncheck({ force: true });
        await b.check({ force: true });
      } else {
        await b.check({ force: true });
      }
    }
  }

  await saveBtn.waitFor({ state: "visible", timeout: 30_000 });
  await page.screenshot({ path: path.join(outDir, "bto-04-before-save.png"), fullPage: true });

  const putWatch = [];
  const onRes = async (res) => {
    if (!(res.url().includes("/enabled-tables") && res.request().method() === "PUT")) return;
    const json = await res.json().catch(() => null);
    let dryRun = null;
    try {
      dryRun = res.request().postDataJSON()?.dryRun;
    } catch {
      /* ignore */
    }
    putWatch.push({
      status: res.status(),
      ok: json?.ok,
      written: json?.data?.written,
      code: json?.error?.code,
      dryRun,
      executionRuntimePending: json?.data?.executionRuntimePending,
    });
  };
  page.on("response", onRes);

  const saveAt = Date.now();
  await saveBtn.click();

  await sleep(40);
  const tablesNow = (await api(`/api/connections/${CONN}/tables`)).json?.data?.tables || [];
  const second = await api(`/api/connections/${CONN}/enabled-tables`, {
    method: "PUT",
    body: { dryRun: false, enabledTables: tablesNow },
  });
  const busy429 = {
    status: second.status,
    code: second.json?.error?.code,
    message: second.json?.error?.message,
    ms: second.ms,
  };
  writeJson("bto05-second-put.json", busy429);

  const displayBusy = [];
  for (let i = 0; i < 12; i++) {
    for (const ep of ["/api/sources", "/api/admin/roles?limit=10", "/api/project"]) {
      const r = await api(ep);
      if (r.json?.error?.code === "DISPLAY_SNAPSHOT_BUSY") displayBusy.push({ ep, status: r.status });
    }
    await sleep(200);
  }
  writeJson("bto06-display.json", displayBusy);

  const mcp = await mintAndMcp();
  writeJson("bto07-mcp.json", mcp);

  const saveDeadline = Date.now() + 600_000;
  while (Date.now() < saveDeadline) {
    if (putWatch.some((p) => (p.dryRun === false || p.dryRun == null) && p.status === 200 && (p.written === true || p.ok)))
      break;
    await sleep(400);
  }
  page.off("response", onRes);
  writeJson("bto04-puts.json", putWatch);
  await page.screenshot({ path: path.join(outDir, "bto-04-after-save.png"), fullPage: true });

  const nonDry = putWatch.filter((p) => p.dryRun === false || p.dryRun == null);
  const written = nonDry.filter((p) => p.status === 200 && (p.written === true || p.ok === true));
  const bto04 = {
    verdict: written.length >= 1 ? "PASS" : "FAIL",
    readyBrowserMs: readyMs,
    saveBrowserMs: Date.now() - saveAt,
    putCount: putWatch.length,
    nonDryRunPuts: nonDry.length,
    written: written.length,
    puts: putWatch,
    summaryAfter,
  };
  const bto05 = {
    verdict: busy429.status === 429 && busy429.code === "CONFIG_WRITE_BUSY" ? "PASS" : "FAIL",
    ...busy429,
  };
  const bto06 = {
    verdict: displayBusy.length === 0 ? "PASS" : "FAIL",
    displaySnapshotBusyCount: displayBusy.length,
    samples: displayBusy.slice(0, 10),
  };
  const bto07 = {
    verdict: mcp.ok ? "PASS" : "FAIL",
    mcpStatus: mcp.status,
    mcpMs: mcp.ms,
    preview: (mcp.preview || mcp.reason || "").slice(0, 200),
  };
  log({ case: "BTO-04", ...bto04 });
  log({ case: "BTO-05", ...bto05 });
  log({ case: "BTO-06", ...bto06 });
  log({ case: "BTO-07", ...bto07 });
  writeJson("summary-part3.json", { BTO_04: bto04, BTO_05: bto05, BTO_06: bto06, BTO_07: bto07 });
  await browser.close();
}

main().catch((e) => {
  console.error(e);
  writeFileSync(path.join(outDir, "driver-part3-fatal.json"), JSON.stringify({ error: String(e) }, null, 2));
  process.exit(1);
});
