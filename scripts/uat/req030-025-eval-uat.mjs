#!/usr/bin/env node
/**
 * REQ-030-025 isolated Docker lean UAT driver.
 *
 * Covers SC-01–SC-15 evidence on a running isolated instance:
 *   - five-domain skeleton parse / review_status / cross-table assertion slot
 *   - 019 minimal: save regex tool assertions + fail-closed invalid rejection
 *   - 020 minimal: sanitized journey draft isolated to inbox/eval-drafts
 *   - publish smoke path: server domain mapping + skipped_empty_active_set (no LLM)
 *   - foreground browser: RunList ?domain= linkage + CaseEditor minimal surface
 *     with browser vs API timings recorded separately
 *
 * Hard boundaries:
 *   - Never runs against a shared `lucy-demo*` container.
 *   - Never triggers a full LLM Eval (skeleton cases are all needs_review; the
 *     publish smoke path must skip without creating a 0/0 PASS run).
 *   - Never modifies shared ledgers (INDEX.md etc.).
 *
 * Usage:
 *   UAT_WEB=http://127.0.0.1:55176 \
 *   UAT_CONTAINER=lucy-req030-025-lucy-1 \
 *   UAT_PROJECT_ROOT=/data/lucy \
 *   UAT_BOOTSTRAP_TOKEN_FILE=deploy/compose/secrets/webui-bootstrap-token \
 *   UAT_OUT=docs/qa/uat/suites/req030-025-eval-source-selection/runs/2026-12-25-lean \
 *   node scripts/uat/req030-025-eval-uat.mjs
 *
 * Exit codes: 0 pass, 1 fail, 2 usage, 42 blocked.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const WEB = process.env.UAT_WEB ?? "http://127.0.0.1:55176";
const CONTAINER = process.env.UAT_CONTAINER ?? "lucy-req030-025-lucy-1";
const PROJECT_ROOT = process.env.UAT_PROJECT_ROOT ?? "/data/lucy";
const OUT = process.env.UAT_OUT ?? path.join(tmpdir(), "req030-025-eval-uat");
const BOOTSTRAP_TOKEN_FILE = process.env.UAT_BOOTSTRAP_TOKEN_FILE;
const SKIP_BROWSER = process.env.UAT_SKIP_BROWSER === "1" || process.argv.includes("--skip-browser");
const HEADLESS = process.env.UAT_BROWSER_HEADLESS === "1";

if (/^lucy-demo/.test(CONTAINER) && process.env.UAT_ALLOW_SHARED_DEMO !== "1") {
  console.error("refusing to run against a shared lucy-demo* container; use an isolated compose project");
  process.exit(2);
}
mkdirSync(OUT, { recursive: true });

const DOMAINS = ["pl", "cash", "asset", "token", "gpu"];
let cookie = process.env.UAT_ADMIN_COOKIE ?? "";
const results = [];

function persist() {
  const summary = {
    suite: "UAT-SUITE-REQ030-025-EVAL-SOURCE-SELECTION",
    generatedAt: new Date().toISOString(),
    web: WEB,
    container: CONTAINER,
    tier: "lean",
    fullLlmTriggered: false,
    results,
    totals: {
      pass: results.filter((r) => r.status === "PASS").length,
      fail: results.filter((r) => r.status === "FAIL").length,
      blocked: results.filter((r) => r.status === "BLOCKED").length
    }
  };
  writeFileSync(path.join(OUT, "summary.json"), JSON.stringify(summary, null, 2));
  return summary;
}

function record(id, sc, status, detail, extra = {}) {
  results.push({ id, sc, status, detail, ...extra });
  persist();
}

function dockerExec(script) {
  return execFileSync("docker", ["exec", CONTAINER, "sh", "-c", script], {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024
  }).trim();
}

async function http(method, route, body) {
  const started = performance.now();
  const res = await fetch(`${WEB}${route}`, {
    method,
    headers: {
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...(cookie ? { cookie } : {})
    },
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  const ms = Math.round(performance.now() - started);
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, ms, json, text };
}

async function ensureLogin() {
  if (cookie) return true;
  if (!BOOTSTRAP_TOKEN_FILE) return false;
  let token = "";
  try {
    token = readFileSync(BOOTSTRAP_TOKEN_FILE, "utf8").trim();
  } catch {
    return false;
  }
  const password = `Uat-${Date.now()}-Pw!x9`;
  let res = await fetch(`${WEB}/api/auth/bootstrap`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-lucy-bootstrap-token": token },
    body: JSON.stringify({ adminId: "uatowner030025", displayName: "UAT Owner", password })
  });
  if (res.status >= 300) {
    const stored = (() => {
      try {
        return readFileSync(path.join(OUT, ".owner-password"), "utf8").trim();
      } catch {
        return "";
      }
    })();
    res = await fetch(`${WEB}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ adminId: "uatowner030025", password: stored })
    });
  } else {
    writeFileSync(path.join(OUT, ".owner-password"), password, { mode: 0o600 });
  }
  cookie = (res.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
  return Boolean(cookie);
}

async function runApiChecks() {
  // ELS-05 / ELS-06 — five-domain skeleton parse and review_status
  try {
    const domainsRes = await http("GET", "/api/eval/domains");
    const domains = (domainsRes.json?.data?.domains ?? []).map((item) => item.domain);
    const missing = DOMAINS.filter((domain) => !domains.includes(domain));
    if (missing.length > 0) {
      record("ELS-05", "SC-05", "FAIL", `missing domains: ${missing.join(",")}`, { apiMs: domainsRes.ms });
      record("ELS-06", "SC-06", "BLOCKED", "five-domain skeletons unavailable");
      return;
    }
    let totalCases = 0;
    let allNeedsReview = true;
    let allHaveSelectionAssertions = true;
    let assetAmbiguity = false;
    const details = {};
    for (const domain of DOMAINS) {
      const casesRes = await http("GET", `/api/eval/cases/${domain}`);
      const cases = casesRes.json?.data?.cases ?? [];
      details[domain] = cases.length;
      totalCases += cases.length;
      if (cases.length === 0) allNeedsReview = false;
      for (const item of cases) {
        if (item.review_status !== "needs_review") allNeedsReview = false;
        const assertions = Array.isArray(item.tool_assertions) ? item.tool_assertions : [];
        const types = assertions.map((a) => a.type);
        if (!types.includes("required_tool_input_regex") || !types.includes("forbidden_tool_input_regex")) {
          allHaveSelectionAssertions = false;
        }
        if (
          domain === "asset" &&
          assertions.some((a) => a.type === "forbidden_tool_input_regex" && String(a.value).includes("gpu"))
        ) {
          assetAmbiguity = true;
        }
      }
    }
    record(
      "ELS-05",
      "SC-05",
      allNeedsReview && allHaveSelectionAssertions && totalCases >= 5 ? "PASS" : "FAIL",
      `domains=${DOMAINS.join(",")} cases=${JSON.stringify(details)} allNeedsReview=${allNeedsReview} assertions=${allHaveSelectionAssertions}`,
      { apiMs: domainsRes.ms }
    );
    record(
      "ELS-06",
      "SC-06",
      assetAmbiguity ? "PASS" : "FAIL",
      `asset cross-table ambiguity forbidden regex present=${assetAmbiguity}`
    );
  } catch (error) {
    record("ELS-05", "SC-05", "BLOCKED", `skeleton API error: ${error.message}`);
    record("ELS-06", "SC-06", "BLOCKED", `skeleton API error: ${error.message}`);
  }

  // ELS-11 — 019 minimal save / invalid rejection
  try {
    const caseId = "asset-uat-regex-001";
    const validCase = {
      id: caseId,
      case_type: "single_turn",
      question: "UAT 合成：资产数量与禁忌错表断言",
      domain: "asset",
      expected_source: "semantic_layer",
      candidate_sources: ["mysql-aliyun.asset_finance.fact_asset_count"],
      tool_assertions: [
        { type: "required_tool_input_regex", value: "fact_asset_count", reason: "UAT 金标 source" },
        { type: "forbidden_tool_input_regex", value: "dwd_cost_gpu_server_price_info_dtl", reason: "UAT 禁选错表" }
      ]
    };
    const created = await http("POST", "/api/eval/cases/asset", { dryRun: false, case: validCase });
    const readBack = await http("GET", `/api/eval/cases/asset/${caseId}`);
    const saved = readBack.json?.data;
    const saveOk =
      created.status >= 200 &&
      created.status < 300 &&
      saved?.tool_assertions?.length === 2 &&
      saved.tool_assertions.every((a) => !Object.prototype.hasOwnProperty.call(a, "tool"));

    const invalidPayloads = [
      { ...validCase, id: "asset-uat-bad-001", tool_assertions: [{ type: "bogus_assertion", value: "x", reason: "unknown" }] },
      { ...validCase, id: "asset-uat-bad-002", tool_assertions: [{ type: "required_tool_input_regex", tool: "mcp__ktx__sl_query", value: "x", reason: "tool" }] },
      { ...validCase, id: "asset-uat-bad-003", tool_assertions: [{ type: "required_tool_input_regex", pattern: "x", reason: "pattern" }] },
      { ...validCase, id: "asset-uat-bad-004", tool_assertions: [{ type: "required_tool_input_regex", value: "", reason: "empty" }] },
      { ...validCase, id: "asset-uat-bad-005", tool_assertions: [{ type: "forbidden_tool_input_regex", value: "([bad", reason: "bad regex" }] }
    ];
    let rejected = 0;
    for (const payload of invalidPayloads) {
      const res = await http("POST", "/api/eval/cases/asset", { dryRun: false, case: payload });
      if (res.status === 422) rejected++;
      const check = await http("GET", `/api/eval/cases/asset/${payload.id}`);
      if (check.status !== 404) rejected = -999;
    }
    await http("DELETE", `/api/eval/cases/asset/${caseId}`);
    record(
      "ELS-11",
      "SC-11",
      saveOk && rejected === invalidPayloads.length ? "PASS" : "FAIL",
      `saveOk=${saveOk} invalidRejected=${rejected}/${invalidPayloads.length}`,
      { apiMs: created.ms }
    );
  } catch (error) {
    record("ELS-11", "SC-11", "BLOCKED", `019 API error: ${error.message}`);
  }

  // ELS-12 — 020 sanitized journey draft isolated to inbox/eval-drafts
  try {
    const preview = "客户原始问句不得落盘 UAT-SECRET";
    const journey = {
      turnId: "uat-turn-030-025",
      domain: "asset",
      question: { hash: "uat-hash-030025", preview },
      calls: [
        { tool: "mcp__ktx__sl_read_source", outcome: "ok", args: { sourceName: "mysql-aliyun.asset_finance.fact_asset_count" } },
        { tool: "mcp__ktx__sl_query", outcome: "denied", args: { table: "dwd_cost_gpu_server_price_info_dtl" } }
      ]
    };
    const draftRes = await http("POST", "/api/eval/drafts/from-journey", {
      domain: "asset",
      journey,
      write: true
    });
    const data = draftRes.json?.data ?? {};
    const yaml = String(data.draft_yaml ?? "");
    const draftPath = String(data.draft_path ?? "");
    const fileExists = draftPath
      ? dockerExec(`test -f ${PROJECT_ROOT}/${draftPath} && echo yes || echo no`) === "yes"
      : false;
    if (draftPath) {
      try {
        dockerExec(`rm -f ${PROJECT_ROOT}/${draftPath}`);
      } catch {
        /* best effort cleanup */
      }
    }
    const ok =
      draftRes.status === 200 &&
      data.review_status === "needs_review" &&
      data.auto_registered === false &&
      data.auto_batched === false &&
      draftPath.startsWith("inbox/eval-drafts/asset/") &&
      !draftPath.includes("evals/") &&
      /required_tool_input_regex/.test(yaml) &&
      !yaml.includes(preview) &&
      !yaml.includes("UAT-SECRET") &&
      fileExists;
    record("ELS-12", "SC-12", ok ? "PASS" : "FAIL", `draftPath=${draftPath} fileExists=${fileExists} status=${draftRes.status}`, {
      apiMs: draftRes.ms
    });
  } catch (error) {
    record("ELS-12", "SC-12", "BLOCKED", `020 API error: ${error.message}`);
  }

  // ELS-07 / ELS-08 — publish impact mapping + advisory smoke on empty active set
  const wikiRel = "wiki/asset/req030-025-uat-smoke.md";
  try {
    const runsBefore = await http("GET", "/api/eval/runs?domain=asset");
    const beforeIds = new Set((runsBefore.json?.data?.runs ?? []).map((run) => run.id));

    // Under A2 content layout (LUCY_CONTENT_ROOT=/data/lucy/config), authoring wiki lives under config/wiki/.
    const wikiBase = dockerExec(`test -d ${PROJECT_ROOT}/config/wiki && echo ${PROJECT_ROOT}/config || echo ${PROJECT_ROOT}`);
    dockerExec(`mkdir -p ${wikiBase}/wiki/asset && printf '# REQ-030-025 UAT smoke fixture\\n' > ${wikiBase}/${wikiRel}`);
    const diffRes = await http("GET", "/api/diff");
    const evalDomains = diffRes.json?.data?.evalDomains ?? [];
    const diffMappingOk =
      Array.isArray(evalDomains) &&
      evalDomains.includes("asset") &&
      evalDomains.every((domain) => DOMAINS.includes(domain));
    record(
      "ELS-07",
      "SC-07",
      diffMappingOk ? "PASS" : "FAIL",
      `evalDomains=${JSON.stringify(evalDomains)} (never raw table / never all)`,
      { apiMs: diffRes.ms }
    );

    const reindexRes = await http("POST", "/api/semantic-assets/reindex", { force: false });
    const data = reindexRes.json?.data ?? {};
    const reindexOk = reindexRes.status === 200 && data.reindex?.ok === true;
    if (!reindexOk) {
      record("ELS-08", "SC-08", "BLOCKED", `reindex did not succeed: HTTP ${reindexRes.status} ${String(reindexRes.text).slice(0, 300)}`, {
        apiMs: reindexRes.ms
      });
      record("ELS-09", "SC-09", "BLOCKED", "publish success path unavailable in this environment");
    } else {
      const smoke = data.publishSmoke ?? null;
      const skippedAsset = Boolean(
        smoke?.skipped?.some((item) => item.domain === "asset" && item.reason === "skipped_empty_active_set")
      );
      const runsAfter = await http("GET", "/api/eval/runs?domain=asset");
      const newPublishSmokeRuns = (runsAfter.json?.data?.runs ?? []).filter(
        (run) => !beforeIds.has(run.id) && run.trigger === "publish_smoke"
      );
      const noFakeGreen = newPublishSmokeRuns.length === 0;
      const domainsOk = Array.isArray(data.evalDomains) && data.evalDomains.includes("asset");
      record(
        "ELS-08",
        "SC-08",
        domainsOk && skippedAsset && noFakeGreen ? "PASS" : "FAIL",
        `evalDomains=${JSON.stringify(data.evalDomains)} skippedEmptyActiveSet=${skippedAsset} newPublishSmokeRuns=${newPublishSmokeRuns.length}`,
        { apiMs: reindexRes.ms }
      );
      record(
        "ELS-09",
        "SC-09",
        reindexRes.status === 200 && data.reindex?.ok === true ? "PASS" : "FAIL",
        "publish sync response remains ok=true while smoke skipped (advisory; no rollback)"
      );
    }
  } catch (error) {
    record("ELS-07", "SC-07", "BLOCKED", `publish mapping error: ${error.message}`);
    record("ELS-08", "SC-08", "BLOCKED", `publish smoke error: ${error.message}`);
    record("ELS-09", "SC-09", "BLOCKED", `publish smoke error: ${error.message}`);
  } finally {
    try {
      dockerExec(`rm -f ${PROJECT_ROOT}/config/${wikiRel} ${PROJECT_ROOT}/${wikiRel}`);
    } catch {
      /* best effort cleanup */
    }
  }
}

async function foregroundCheck(page) {
  await page.bringToFront();
  await page.evaluate(() => window.focus());
  const state = await page.evaluate(() => ({
    visibility: document.visibilityState,
    hasFocus: document.hasFocus()
  }));
  if (state.visibility !== "visible" || state.hasFocus !== true) {
    throw new Error(`browser not foreground/focused: ${JSON.stringify(state)}`);
  }
  return state;
}

async function runBrowserChecks() {
  if (SKIP_BROWSER) {
    record("ELS-10", "SC-10", "BLOCKED", "browser skipped by UAT_SKIP_BROWSER; WebUI PASS not claimed");
    record("ELS-11", "SC-11", "BLOCKED", "browser skipped by UAT_SKIP_BROWSER; WebUI PASS not claimed");
    return;
  }
  let chromium;
  let expect;
  try {
    const require = createRequire(path.join(REPO_ROOT, "webui", "package.json"));
    ({ chromium, expect } = require("@playwright/test"));
  } catch (error) {
    record("ELS-10", "SC-10", "BLOCKED", `playwright unavailable: ${error.message}`);
    record("ELS-11", "SC-11", "BLOCKED", `playwright unavailable: ${error.message}`);
    return;
  }
  let browser;
  try {
    browser = await chromium.launch({
      headless: HEADLESS,
      ...(HEADLESS ? {} : { channel: "chrome" })
    });
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    if (cookie) {
      const origin = new URL(WEB).origin;
      await context.addCookies(
        cookie.split("; ").map((part) => {
          const [name, ...rest] = part.split("=");
          return { name, value: rest.join("="), url: origin };
        })
      );
    }
    const page = await context.newPage();
    const consoleErrors = [];
    page.on("pageerror", (error) => consoleErrors.push(String(error)));

    // ELS-10 — RunList consumes ?domain=
    try {
      await foregroundCheck(page);
      const runsResponse = page.waitForResponse(
        (response) => response.url().includes("/api/eval/runs?domain=asset") && response.status() === 200,
        { timeout: 45000 }
      );
      const t0 = Date.now();
      await page.goto(`${WEB}/eval/runs?domain=asset`, { waitUntil: "domcontentloaded" });
      const filter = page.getByTestId("eval-runs-domain-filter");
      await expect(filter).toBeVisible({ timeout: 45000 });
      await expect(filter).toHaveValue("asset");
      const browserMs = Date.now() - t0;
      const response = await runsResponse;
      const timing = response.request().timing();
      const apiMs = Math.round(timing.responseEnd - timing.requestStart);
      await page.getByRole("button", { name: "服务器运行" }).click();
      const triggerDomain = page.getByTestId("eval-runs-trigger-domain");
      await expect(triggerDomain).toBeVisible();
      await expect(triggerDomain).toHaveValue("asset");
      await foregroundCheck(page);
      record(
        "ELS-10",
        "SC-10",
        "PASS",
        `filter=asset triggerDomain=asset browserMs=${browserMs} apiMs=${apiMs}`,
        { browserMs, apiMs, kind: "webui-foreground" }
      );
    } catch (error) {
      record("ELS-10", "SC-10", "FAIL", `RunList browser check failed: ${error.message}`);
    }

    // ELS-11 — CaseEditor regex assertions (foreground)
    try {
      await foregroundCheck(page);
      const caseId = "asset-uat-ui-001";
      await page.goto(`${WEB}/eval/cases/asset/new`, { waitUntil: "domcontentloaded" });
      await expect(page.getByRole("heading", { name: "新建评测用例" })).toBeVisible({ timeout: 45000 });
      await page.getByPlaceholder("superstore-discount-001").fill(caseId);
      await page.getByRole("button", { name: "问题 & 期望" }).click();
      await page.locator("textarea").first().fill("UAT 合成：资产数量选表断言");
      await page.getByRole("button", { name: "工具断言" }).click();
      await page.getByTestId("add-tool-assertion").click();
      await page.getByTestId("tool-assertion-value-0").fill("fact_asset_count");
      await page.getByTestId("tool-assertion-reason-0").fill("UAT 金标 source");
      await page.getByTestId("add-tool-assertion").click();
      await page.getByTestId("tool-assertion-type-1").selectOption("forbidden_tool_input_regex");
      await page.getByTestId("tool-assertion-value-1").fill("dwd_cost_gpu_server_price_info_dtl");
      await page.getByTestId("tool-assertion-reason-1").fill("UAT 禁选错表");
      const saveResponsePromise = page.waitForResponse(
        (response) => response.url().includes("/api/eval/cases/asset") && response.request().method() === "POST",
        { timeout: 45000 }
      );
      const t0 = Date.now();
      await page.getByRole("button", { name: "保存" }).click();
      const saveResponse = await saveResponsePromise;
      await expect(page.getByText("Case 已创建")).toBeVisible({ timeout: 45000 });
      const browserMs = Date.now() - t0;
      const timing = saveResponse.request().timing();
      const apiMs = Math.round(timing.responseEnd - timing.requestStart);
      const saved = await http("GET", `/api/eval/cases/asset/${caseId}`);
      const assertions = saved.json?.data?.tool_assertions ?? [];
      const ok =
        saveResponse.status() >= 200 &&
        saveResponse.status() < 300 &&
        assertions.length === 2 &&
        assertions.some((a) => a.type === "required_tool_input_regex") &&
        assertions.some((a) => a.type === "forbidden_tool_input_regex") &&
        assertions.every((a) => !Object.prototype.hasOwnProperty.call(a, "tool"));
      await http("DELETE", `/api/eval/cases/asset/${caseId}`);
      await foregroundCheck(page);
      record(
        "ELS-11",
        "SC-11",
        ok ? "PASS" : "FAIL",
        `savedToolAssertions=${assertions.length} httpStatus=${saveResponse.status()} browserMs=${browserMs} apiMs=${apiMs}`,
        { browserMs, apiMs, kind: "webui-foreground" }
      );
    } catch (error) {
      record("ELS-11", "SC-11", "FAIL", `CaseEditor browser check failed: ${error.message}`);
    }

    if (consoleErrors.length > 0) {
      record("ELS-BROWSER-ERR", "SC-10/11", "FAIL", `page errors: ${consoleErrors.slice(0, 3).join(" | ")}`);
    }
  } catch (error) {
    record("ELS-10", "SC-10", "BLOCKED", `browser launch/foreground failed: ${error.message}`);
    record("ELS-11", "SC-11", "BLOCKED", `browser launch/foreground failed: ${error.message}`);
  } finally {
    if (browser) await browser.close().catch(() => undefined);
  }
}

function runStaticChecks() {
  const conventions = readFileSync(path.join(REPO_ROOT, "docs/governance/eval-quiz-conventions.md"), "utf8");
  const baselineOk =
    conventions.includes("source-select-v1-post-leak-fix") &&
    conventions.includes("pre-2026-11-composeQuestion-leak") &&
    conventions.includes("chatbi_intl") &&
    conventions.includes("不可信");
  record("ELS-13", "SC-13", baselineOk ? "PASS" : "FAIL", `baseline declaration present=${baselineOk}`);

  const gates = [
    "scripts/eval/eval-runner.test.mjs",
    "scripts/lint-spec.mjs",
    "scripts/lint-spec-docs.mjs",
    "scripts/gates/lint-codename-freeze.mjs",
    "webui/scripts/lint-terminology.mjs",
    "webui/scripts/lint-ia-boundary.mjs",
    "webui/scripts/lint-design-system.mjs",
    "webui/scripts/lint-url-driven-input.mjs"
  ];
  const outcomes = {};
  let allOk = true;
  for (const gate of gates) {
    const isNode = gate.endsWith(".test.mjs");
    const result = isNode
      ? spawnSync("node", [gate], { cwd: REPO_ROOT, encoding: "utf8" })
      : spawnSync("node", [gate], { cwd: REPO_ROOT, encoding: "utf8" });
    outcomes[gate] = result.status;
    if (result.status !== 0) allOk = false;
  }
  record("ELS-14", "SC-14", allOk ? "PASS" : "FAIL", `gates=${JSON.stringify(outcomes)}`);
}

async function main() {
  if (!(await ensureLogin())) {
    record("AUTH", "env", "BLOCKED", "admin login unavailable (set UAT_BOOTSTRAP_TOKEN_FILE or UAT_ADMIN_COOKIE)");
    process.exit(42);
  }
  runStaticChecks();
  await runApiChecks();
  await runBrowserChecks();
  const summary = persist();
  console.log(JSON.stringify(summary.totals));
  if (summary.totals.fail > 0) process.exit(1);
  if (summary.totals.blocked > 0) process.exit(42);
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
