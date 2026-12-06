/**
 * BTO part2 — after BTO-01 timeout-storm stop: finish BTO-03 (complete ≥200 chunk write)
 * and BTO-04..07 enable-tables write-window arms.
 */
import { mkdirSync, writeFileSync, appendFileSync, readFileSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../../../../../../..");
const WEB = process.env.LUCY_WEBUI ?? "http://127.0.0.1:55176";
const MCP = process.env.LUCY_MCP ?? "http://127.0.0.1:57881/mcp";
const CONN = "uat_t3m_scale";
const SCHEMA = "uat_scale_mysql";
const ADMIN_ID = process.env.LUCY_ADMIN_ID ?? "";
const ADMIN_PASSWORD = process.env.LUCY_ADMIN_PASSWORD ?? "";
const outDir = __dirname;
mkdirSync(outDir, { recursive: true });

const require = createRequire(path.join(ROOT, "webui/package.json"));
const { chromium } = require("@playwright/test");

const logPath = path.join(outDir, "observations-part2.jsonl");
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
  return json.data.me.id;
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

async function mintMcpToken() {
  const agents = await api("/api/admin/agents?limit=50&projection=rank");
  const list = agents.json?.data?.agents || agents.json?.data?.items || agents.json?.data || [];
  const arr = Array.isArray(list) ? list : [];
  const agent = arr.find((a) => a.id) || null;
  if (!agent?.id) return null;
  const create = await api(`/api/admin/agents/${encodeURIComponent(agent.id)}/tokens`, {
    method: "POST",
    body: { label: `bto-r1-p2-${Date.now()}`, expires_at: new Date(Date.now() + 2 * 3600_000).toISOString() },
  });
  return create.json?.data?.token || create.json?.data?.accessToken || null;
}

async function mcpCatalog(token) {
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
        clientInfo: { name: "bto-r1-p2", version: "1" },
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
    status: call.status,
    ms: Date.now() - t0,
    ok: call.status === 200 && /connection|source|catalog/i.test(text),
    preview: text.slice(0, 500),
  };
}

async function main() {
  writeFileSync(logPath, "");
  const me = await loginApi();
  log({ step: "login", me });

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  const cookies = cookieHeader.split("; ").filter(Boolean).map((pair) => {
    const i = pair.indexOf("=");
    return { name: pair.slice(0, i), value: pair.slice(i + 1), domain: "127.0.0.1", path: "/", httpOnly: true };
  });
  await context.addCookies(cookies);
  const page = await context.newPage();

  // —— BTO-03: complete ≥200 chunked Manifest write (no cancel) ——
  const uploads = [];
  page.on("response", async (res) => {
    if (!res.url().includes("/api/catalog/assets/upload")) return;
    if (res.request().method() !== "POST") return;
    let reqBody = null;
    try {
      reqBody = res.request().postDataJSON();
    } catch {
      /* ignore */
    }
    const json = await res.json().catch(() => null);
    uploads.push({
      status: res.status(),
      deferCatalogReload: reqBody?.deferCatalogReload === true,
      reloadStatus: json?.data?.reload?.status,
      ok: json?.ok,
    });
  });

  let bto03 = { verdict: "FAIL" };
  try {
    await page.goto(`${WEB}/connections`, { waitUntil: "domcontentloaded" });
    await page.getByTestId(`connection-card-${CONN}`).waitFor({ state: "visible", timeout: 180_000 });
    await page.getByTestId(`connection-card-${CONN}`).scrollIntoViewIfNeeded();
    const pending = page.getByTestId(`schema-actions-pending-${CONN}-${SCHEMA}`);
    const deadline = Date.now() + 120_000;
    while (Date.now() < deadline && (await pending.isVisible().catch(() => false))) await sleep(400);
    await page.getByTestId(`schema-more-${CONN}-${SCHEMA}`).locator("summary").click({ force: true });
    await page.getByTestId(`refresh-structure-${CONN}-${SCHEMA}`).click();
    await page.getByTestId("prepare-structure-drawer").waitFor();
    await page.getByTestId("prepare-structure-read-structure").click();
    await page.getByTestId("prepare-structure-table-picker").waitFor({ timeout: 180_000 });
    const optional = await page.locator('input[data-testid^="prepare-structure-add-table-"]').count();
    const n = Math.min(250, optional);
    await page.getByRole("button", { name: "清除" }).click();
    await page.evaluate((limit) => {
      const inputs = [...document.querySelectorAll('input[data-testid^="prepare-structure-add-table-"]')];
      for (let i = 0; i < inputs.length; i++) {
        const want = i < limit;
        if (inputs[i].checked !== want) inputs[i].click();
      }
    }, n);
    log({ case: "BTO-03", step: "selected", n, optional });
    const t0 = Date.now();
    await page.getByTestId("prepare-structure-add-tables").click();
    // wait finish up to 40 min
    let errorText = "";
    let done = false;
    while (Date.now() - t0 < 2_400_000) {
      const err = page.getByTestId("prepare-structure-structure-error");
      if (await err.isVisible().catch(() => false)) {
        errorText = await err.innerText();
        const busy = await page.getByTestId("prepare-structure-cancel-write").isVisible().catch(() => false);
        if (!busy) {
          done = true;
          break;
        }
      }
      if (page.url().includes("enabled-tables")) {
        done = true;
        break;
      }
      if (!(await page.getByTestId("prepare-structure-drawer").isVisible().catch(() => false))) {
        done = true;
        break;
      }
      await sleep(500);
    }
    const browserMs = Date.now() - t0;
    writeJson("bto03-network.json", { uploads, browserMs, errorText, done, selected: n });
    await page.screenshot({ path: path.join(outDir, "bto-03-done.png"), fullPage: true });
    const middle = uploads.filter((u) => u.deferCatalogReload);
    const last = uploads.filter((u) => !u.deferCatalogReload);
    const sources = await api("/api/sources");
    bto03 = {
      verdict:
        done &&
        uploads.length >= 2 &&
        middle.length >= 1 &&
        last.length >= 1 &&
        middle.every((u) => u.reloadStatus === "deferred" || u.deferCatalogReload) &&
        !/失败|错误|取消/.test(errorText || "")
          ? "PASS"
          : "FAIL",
      selected: n,
      browserMs,
      uploads: uploads.length,
      deferredMiddle: middle.length,
      finalUploads: last.length,
      middleReload: middle.map((u) => u.reloadStatus),
      finalReload: last.map((u) => u.reloadStatus),
      sourcesStatus: sources.status,
      sourcesMs: sources.ms,
      errorText: (errorText || "").slice(0, 300),
      finalUrl: page.url(),
      done,
    };
  } catch (e) {
    bto03 = { verdict: "FAIL", error: String(e) };
  }
  log({ case: "BTO-03", ...bto03 });

  // —— BTO-04..07 ——
  let bto04 = { verdict: "FAIL" };
  let bto05 = { verdict: "FAIL" };
  let bto06 = { verdict: "FAIL" };
  let bto07 = { verdict: "FAIL" };
  try {
    if (!page.url().includes("/connections/enabled-tables")) {
      await page.goto(
        `${WEB}/connections/enabled-tables?connection=${encodeURIComponent(CONN)}&schema=${encodeURIComponent(SCHEMA)}`,
        { waitUntil: "domcontentloaded" },
      );
    }
    const tReady = Date.now();
    await page.getByTestId("pl-whitelist-filter-area").waitFor({ timeout: 180_000 });
    await page.getByTestId("pl-whitelist-table").waitFor({ timeout: 180_000 });
    const readyMs = Date.now() - tReady;

    // dirty the draft: uncheck then check a few rows / select all
    const selectAll = page.getByTestId("whitelist-select-all");
    if (await selectAll.count()) await selectAll.click();
    await sleep(300);
    // flip one row to ensure dirty if select-all was no-op
    const boxes = page.locator('[data-testid^="whitelist-row-"] input[type="checkbox"]');
    const boxN = await boxes.count();
    for (let i = 0; i < Math.min(boxN, 5); i++) {
      const b = boxes.nth(i);
      if (await b.isChecked()) await b.uncheck({ force: true });
      else await b.check({ force: true });
    }
    // select many enabled for a "large" save if possible
    if (await selectAll.count()) await selectAll.click();

    const saveBtn = page.getByTestId("whitelist-save-changes");
    await saveBtn.waitFor({ state: "visible", timeout: 60_000 });
    await page.screenshot({ path: path.join(outDir, "bto-04-before-save.png"), fullPage: true });

    const putWatch = [];
    const displayBusy = [];
    const onRes = async (res) => {
      const url = res.url();
      if (url.includes(`/enabled-tables`) && res.request().method() === "PUT") {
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
      }
    };
    page.on("response", onRes);

    const token = await mintMcpToken();
    const saveAt = Date.now();
    await saveBtn.click();

    // BTO-05 concurrent PUT
    await sleep(30);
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

    // BTO-06 display polls
    for (let i = 0; i < 10; i++) {
      for (const ep of ["/api/sources", "/api/admin/roles?limit=10", "/api/project"]) {
        const r = await api(ep);
        if (r.json?.error?.code === "DISPLAY_SNAPSHOT_BUSY") {
          displayBusy.push({ ep, status: r.status });
        }
      }
      await sleep(200);
    }
    writeJson("bto06-display.json", displayBusy);

    // BTO-07 MCP
    let mcp = { ok: false, reason: "no token" };
    if (token) mcp = await mcpCatalog(token);
    writeJson("bto07-mcp.json", mcp);

    // wait save
    const saveDeadline = Date.now() + 600_000;
    while (Date.now() < saveDeadline) {
      if (putWatch.some((p) => p.dryRun === false && p.status === 200 && (p.written === true || p.ok))) break;
      const label = (await saveBtn.innerText().catch(() => "")) || "";
      if (label.includes("保存变更") && !(await page.getByTestId("whitelist-floating-bar").isVisible().catch(() => false)))
        break;
      await sleep(400);
    }
    page.off("response", onRes);
    writeJson("bto04-puts.json", putWatch);
    await page.screenshot({ path: path.join(outDir, "bto-04-after-save.png"), fullPage: true });

    const nonDry = putWatch.filter((p) => p.dryRun === false || p.dryRun == null);
    const written = nonDry.filter((p) => p.status === 200 && (p.written === true || p.ok === true));
    bto04 = {
      verdict: written.length >= 1 ? "PASS" : "FAIL",
      readyBrowserMs: readyMs,
      saveBrowserMs: Date.now() - saveAt,
      putCount: putWatch.length,
      nonDryRunPuts: nonDry.length,
      written: written.length,
      puts: putWatch,
    };
    bto05 = {
      verdict: busy429.status === 429 && busy429.code === "CONFIG_WRITE_BUSY" ? "PASS" : "FAIL",
      ...busy429,
    };
    bto06 = {
      verdict: displayBusy.length === 0 ? "PASS" : "FAIL",
      displaySnapshotBusyCount: displayBusy.length,
      samples: displayBusy.slice(0, 10),
    };
    bto07 = {
      verdict: mcp.ok ? "PASS" : "FAIL",
      mcpStatus: mcp.status,
      mcpMs: mcp.ms,
      preview: (mcp.preview || mcp.reason || "").slice(0, 200),
    };
  } catch (e) {
    const err = String(e);
    if (bto04.verdict !== "PASS") bto04 = { verdict: "FAIL", error: err };
    if (bto05.verdict !== "PASS") bto05 = { verdict: "FAIL", error: err };
    if (bto06.verdict !== "PASS") bto06 = { verdict: "FAIL", error: err };
    if (bto07.verdict !== "PASS") bto07 = { verdict: "FAIL", error: err };
  }

  log({ case: "BTO-04", ...bto04 });
  log({ case: "BTO-05", ...bto05 });
  log({ case: "BTO-06", ...bto06 });
  log({ case: "BTO-07", ...bto07 });

  const summary = { BTO_03: bto03, BTO_04: bto04, BTO_05: bto05, BTO_06: bto06, BTO_07: bto07 };
  writeJson("summary-part2.json", summary);
  await browser.close();
  return summary;
}

main().catch((err) => {
  console.error(err);
  writeFileSync(path.join(outDir, "driver-part2-fatal.json"), JSON.stringify({ error: String(err), stack: err?.stack }, null, 2));
  process.exit(1);
});
