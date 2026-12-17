#!/usr/bin/env node
/**
 * REQ-0267 S4.1 suite runner (MD-01–MD-08).
 *
 * Real Public MCP only. Independent truth is a parameterised read-only SELECT
 * through mysql2 in the Lucy container; it never reuses the Lucy compiler.
 * Evidence is written to the run directory as requests.jsonl + summary.json.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { McpClient, sqlTruth, auditRecord, auditLatest, multisetEqual, STACK } from "./client.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "../../..");
const RUN_DIR = process.env.REQ0267_RUN_DIR ||
  path.join(REPO_ROOT, "docs/qa/uat/suites/mysql-detail-duplicate-preservation/runs", `2026-12-17-${process.env.REQ0267_CANDIDATE || "0c5d2766"}`);

const TRUTH_F0 = () => sqlTruth(
  "select date_format(start_time, '%Y-%m-%d'), app_name from tblu.qm_dau_weather_month where month = '2026-09' order by id"
);
const TRUTH_F0_FIVE = () => sqlTruth(
  "select id, date_format(start_time, '%Y-%m-%d'), month, app_name, cast(dau as char) from tblu.qm_dau_weather_month where month = '2026-09' order by id"
);

const requests = [];
const cases = [];
let failures = 0;
let blocked = 0;

function record(entry) {
  requests.push(entry);
  return entry;
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function caseRun(md, sc, name, identity, fn) {
  const started = new Date().toISOString();
  try {
    const detail = await fn();
    cases.push({ md, sc, name, identity, verdict: "PASS", started, ...detail });
    return detail;
  } catch (error) {
    failures += 1;
    cases.push({ md, sc, name, identity, verdict: "FAIL", started, reason: String(error?.message ?? error) });
    console.error(`[md] FAIL ${md} ${name}: ${error?.message ?? error}`);
    return null;
  }
}

function rowsOf(result) {
  return Array.isArray(result?.payload?.rows) ? result.payload.rows : [];
}

function headersOf(result) {
  return Array.isArray(result?.payload?.headers) ? result.payload.headers : [];
}

function traceOf(result) {
  return result?.result?.data?.recovery?.traceId
    ?? result?.result?._meta?.lucy?.traceId
    ?? result?.payload?.traceId
    ?? null;
}

function duplicateCount(rows) {
  const seen = new Map();
  let extra = 0;
  for (const row of rows) {
    const key = JSON.stringify(row);
    seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  for (const count of seen.values()) extra += count - 1;
  return extra;
}

async function call(client, tool, args) {
  const result = await client.call(tool, args);
  record({
    md: currentMd, case: currentCase, identity: client.kind, tool, args,
    http: result.http, ms: Number(result.ms.toFixed(2)),
    isError: result.result?.isError === true,
    reason: result.result?.data?.reason ?? null,
    traceId: traceOf(result),
    rows: rowsOf(result).length,
    headers: headersOf(result)
  });
  return result;
}

let currentMd = null;
let currentCase = null;

async function md01(interactive, integration) {
  currentMd = "MD-01";
  const args = {
    connectionId: "tblu",
    dimensions: [{ field: "qm_dau_weather_month.start_time" }, { field: "qm_dau_weather_month.app_name" }],
    filters: [{ field: "qm_dau_weather_month.month", op: "eq", value: "2026-09" }],
    limit: 100
  };
  await caseRun("MD-01", "SC-01", "explain-plan-only", "interactive", async () => {
    currentCase = "md01-explain";
    const explain = await call(interactive, "lucy_explain_query", args);
    assert(explain.result?.isError !== true, `explain error: ${explain.text.slice(0, 300)}`);
    const payload = explain.payload ?? {};
    assert(payload.mode === "plan_only" || payload.executed === false || payload.detailMode?.mode === "grain_row_projection",
      `unexpected explain payload: ${JSON.stringify(payload).slice(0, 300)}`);
    return { mode: payload.mode ?? null, executed: payload.executed ?? null };
  });

  for (const client of [interactive, integration]) {
    await caseRun("MD-01", "SC-01", `two-columns-${client.kind}`, client.kind, async () => {
      currentCase = `md01-two-${client.kind}`;
      const result = await call(client, "lucy_query", args);
      assert(result.result?.isError !== true, `query error: ${result.text.slice(0, 300)}`);
      const rows = rowsOf(result);
      assert(rows.length === 12, `expected 12 rows, got ${rows.length}`);
      assert(JSON.stringify(headersOf(result)) === JSON.stringify(["start_time", "app_name"]), `headers ${JSON.stringify(headersOf(result))}`);
      assert(duplicateCount(rows) === 1, `expected exactly 1 duplicate, got ${duplicateCount(rows)}`);
      assert(multisetEqual(rows, TRUTH_F0()), "projected multiset differs from independent truth");
      return { rows: rows.length, extra: 1 };
    });
  }

  for (const client of [interactive, integration]) {
    await caseRun("MD-01", "SC-01", `five-columns-${client.kind}`, client.kind, async () => {
      currentCase = `md01-five-${client.kind}`;
      const five = {
        connectionId: "tblu",
        dimensions: [
          { field: "qm_dau_weather_month.id" },
          { field: "qm_dau_weather_month.start_time" },
          { field: "qm_dau_weather_month.month" },
          { field: "qm_dau_weather_month.app_name" },
          { field: "qm_dau_weather_month.dau" }
        ],
        filters: [{ field: "qm_dau_weather_month.month", op: "eq", value: "2026-09" }],
        limit: 100
      };
      const result = await call(client, "lucy_query", five);
      assert(result.result?.isError !== true, `query error: ${result.text.slice(0, 300)}`);
      const rows = rowsOf(result);
      assert(rows.length === 12, `expected 12 rows, got ${rows.length}`);
      assert(JSON.stringify(headersOf(result)) === JSON.stringify(["id", "start_time", "month", "app_name", "dau"]),
        `headers ${JSON.stringify(headersOf(result))}`);
      const normalized = rows.map((row) => [row[0] == null ? null : Number(row[0]), row[1], row[2], row[3], String(row[4])]);
      const truth = TRUTH_F0_FIVE().map((row) => [row[0] == null ? null : Number(row[0]), row[1], row[2], row[3], String(row[4])]);
      assert(multisetEqual(normalized, truth), "five-column multiset differs from independent truth");
      return { rows: rows.length };
    });
  }
}

async function md02(interactive) {
  currentMd = "MD-02";
  await caseRun("MD-02", "SC-02", "projection-multiset", "interactive", async () => {
    currentCase = "md02-projection";
    const args = {
      connectionId: "tblu",
      dimensions: [
        { field: "f1_detail.amount" },
        { field: "f1_detail.app_name" },
        { field: "f1_detail.order" }
      ],
      filters: [{ field: "f1_detail.tenant", op: "eq", value: "A" }],
      orderBy: [{ field: "f1_detail.seq", direction: "asc" }],
      limit: 100
    };
    const result = await call(interactive, "lucy_query", args);
    assert(result.result?.isError !== true, `query error: ${result.text.slice(0, 400)}`);
    const rows = rowsOf(result);
    assert(rows.length === 8, `expected 8 rows, got ${rows.length}`);
    const truth = sqlTruth(
      "select cast(amount as char), app_name, `order` from tblu.f1_detail where tenant = 'A' order by seq asc"
    ).map((row) => [row[0], row[1], row[2]]);
    assert(multisetEqual(rows.map((row) => [row[0], row[1], row[2]]), truth), "projection multiset differs from truth");
    assert(rows.some((row) => row[1] === ""), "empty-string app_name missing");
    assert(rows.some((row) => row[1] === null), "NULL app_name missing");
    return { rows: rows.length };
  });

  await caseRun("MD-02", "SC-02", "empty-result-headers", "interactive", async () => {
    currentCase = "md02-empty";
    const result = await call(interactive, "lucy_query", {
      connectionId: "tblu",
      dimensions: [{ field: "f1_detail.amount" }, { field: "f1_detail.app_name" }],
      filters: [
        { field: "f1_detail.tenant", op: "eq", value: "A" },
        { field: "f1_detail.app_name", op: "eq", value: "no-such-value" }
      ],
      limit: 10
    });
    assert(result.result?.isError !== true, `query error: ${result.text.slice(0, 300)}`);
    assert(rowsOf(result).length === 0, "expected empty result");
    assert(JSON.stringify(headersOf(result)) === JSON.stringify(["amount", "app_name"]), "empty result headers changed");
    return { rows: 0 };
  });
}

async function md03(interactive, integration) {
  currentMd = "MD-03";
  await caseRun("MD-03", "SC-03", "seq-asc-desc", "interactive", async () => {
    currentCase = "md03-order";
    const ascArgs = {
      connectionId: "tblu",
      dimensions: [{ field: "f1_detail.seq" }],
      filters: [{ field: "f1_detail.tenant", op: "eq", value: "A" }],
      orderBy: [{ field: "f1_detail.seq", direction: "asc" }],
      limit: 2
    };
    const descArgs = {
      connectionId: "tblu",
      dimensions: [{ field: "f1_detail.seq" }],
      filters: [{ field: "f1_detail.tenant", op: "eq", value: "A" }],
      orderBy: [{ field: "f1_detail.seq", direction: "desc" }],
      limit: 2
    };
    const asc = await call(interactive, "lucy_query", ascArgs);
    const desc = await call(interactive, "lucy_query", descArgs);
    const truthAsc = sqlTruth("select seq from tblu.f1_detail where tenant = 'A' order by seq asc limit 2").map((row) => [Number(row[0])]);
    const truthDesc = sqlTruth("select seq from tblu.f1_detail where tenant = 'A' order by seq desc limit 2").map((row) => [Number(row[0])]);
    assert(JSON.stringify(rowsOf(asc)) === JSON.stringify(truthAsc), `asc ${JSON.stringify(rowsOf(asc))} truth ${JSON.stringify(truthAsc)}`);
    assert(JSON.stringify(rowsOf(desc)) === JSON.stringify(truthDesc), `desc ${JSON.stringify(rowsOf(desc))} truth ${JSON.stringify(truthDesc)}`);
    return { asc: rowsOf(asc), desc: rowsOf(desc) };
  });

  for (const [client, cap] of [[interactive, 1000], [integration, 10000]]) {
    for (const [delta, expected, mayHaveMore] of [[-1, cap - 1, false], [0, cap, true], [1, cap, true]]) {
      await caseRun("MD-03", "SC-03", `quota-${client.kind}-${delta}`, client.kind, async () => {
        currentCase = `md03-quota-${client.kind}-${delta}`;
        const tenant = client.kind === "interactive" ? "A" : "B";
        const result = await call(client, "lucy_query", {
          connectionId: "tblu",
          dimensions: [{ field: "f1_quota.seq" }],
          filters: [
            { field: "f1_quota.tenant", op: "eq", value: tenant },
            { field: "f1_quota.seq", op: "lte", value: cap + delta }
          ],
          orderBy: [{ field: "f1_quota.seq", direction: "asc" }],
          limit: cap
        });
        assert(result.result?.isError !== true, `query error: ${result.text.slice(0, 300)}`);
        const rows = rowsOf(result);
        assert(rows.length === expected, `expected ${expected} rows, got ${rows.length}`);
        const observed = result.payload?.answer_verifiability?.rowCap?.mayHaveMore;
        assert(observed === mayHaveMore, `mayHaveMore ${observed} for delta ${delta}`);
        return { limit: cap, matched: cap + delta, rows: rows.length, mayHaveMore: observed };
      });
    }
  }

  await caseRun("MD-03", "SC-03", "byte-limit", "interactive", async () => {
    currentCase = "md03-byte-limit";
    execFileSync("docker", ["exec", "-i", `${STACK.project}-demo-db-1`, "mysql", "-uroot", "-plucy_demo_root", "-e",
      "TRUNCATE TABLE tblu.f1_boundary; " +
      "INSERT INTO tblu.f1_boundary (id,tenant,payload) VALUES (1,'A',REPEAT('x',1024)),(2,'A',REPEAT('x',1024));"
    ], { stdio: "ignore" });
    const small = await call(interactive, "lucy_query", {
      connectionId: "tblu",
      dimensions: [{ field: "f1_boundary.id" }, { field: "f1_boundary.payload" }],
      filters: [{ field: "f1_boundary.tenant", op: "eq", value: "A" }],
      limit: 10
    });
    assert(small.result?.isError !== true && rowsOf(small).length === 2, "small payload must return both rows");
    execFileSync("docker", ["exec", "-i", `${STACK.project}-demo-db-1`, "mysql", "-uroot", "-plucy_demo_root", "-e",
      "TRUNCATE TABLE tblu.f1_boundary; " +
      "INSERT INTO tblu.f1_boundary (id,tenant,payload) VALUES " +
      Array.from({ length: 9 }, (_, index) => `(${index + 1},'A',REPEAT('x',1000000))`).join(",") + ";"
    ], { stdio: "ignore" });
    const over = await call(interactive, "lucy_query", {
      connectionId: "tblu",
      dimensions: [{ field: "f1_boundary.id" }, { field: "f1_boundary.payload" }],
      filters: [{ field: "f1_boundary.tenant", op: "eq", value: "A" }],
      limit: 10
    });
    const reason = over.result?.data?.reason ?? over.result?._meta?.lucy?.reason ?? null;
    assert(over.result?.isError === true, "over-limit payload must fail closed");
    assert(rowsOf(over).length === 0, "over-limit payload must not deliver partial rows");
    return { smallRows: 2, overReason: reason, http: over.http };
  });
}

async function md04(interactive, denied) {
  currentMd = "MD-04";
  const deniedCalls = [
    ["project-secret", { connectionId: "tblu", dimensions: [{ field: "f1_detail.secret" }], filters: [{ field: "f1_detail.tenant", op: "eq", value: "A" }], limit: 10 }],
    ["sort-secret", { connectionId: "tblu", dimensions: [{ field: "f1_detail.seq" }], filters: [{ field: "f1_detail.tenant", op: "eq", value: "A" }], orderBy: [{ field: "f1_detail.secret", direction: "asc" }], limit: 10 }],
    ["filter-secret", { connectionId: "tblu", dimensions: [{ field: "f1_detail.seq" }], filters: [{ field: "f1_detail.secret", op: "eq", value: "sA1" }], limit: 10 }]
  ];
  for (const [name, args] of deniedCalls) {
    await caseRun("MD-04", "SC-04", name, "interactive", async () => {
      currentCase = `md04-${name}`;
      const before = await auditLatest("md267_interactive");
      const result = await call(interactive, "lucy_query", args);
      assert(result.result?.isError === true, "hidden column must be denied");
      let after = await auditLatest("md267_interactive");
      for (let attempt = 0; attempt < 10 && after?.id === before?.id; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 200));
        after = await auditLatest("md267_interactive");
      }
      // A planning-stage denial may return before an audit row is projected. No
      // new row (or a not_executed row) is the zero-dispatch evidence; a
      // delivered row would be a failure.
      if (after && after.id !== before?.id) {
        assert(after.execution_status === "not_executed" || after.outcome === "denied",
          `denial unexpectedly executed (${after.execution_status}/${after.outcome})`);
      }
      assert(rowsOf(result).length === 0, "denial must not deliver rows");
      return { reason: result.result?.data?.reason ?? null };
    });
  }

  await caseRun("MD-04", "SC-04", "cross-table-denied", "denied", async () => {
    currentCase = "md04-cross-table";
    const result = await call(denied, "lucy_query", {
      connectionId: "tblu",
      dimensions: [{ field: "qm_dau_weather_month.app_name" }],
      limit: 10
    });
    assert(result.result?.isError === true, "cross-table request must be denied");
    return { reason: result.result?.data?.reason ?? null };
  });

  await caseRun("MD-04", "SC-04", "legal-tenant-scope", "interactive", async () => {
    currentCase = "md04-legal";
    const result = await call(interactive, "lucy_query", {
      connectionId: "tblu",
      dimensions: [{ field: "f1_detail.seq" }, { field: "f1_detail.amount" }],
      filters: [{ field: "f1_detail.tenant", op: "eq", value: "A" }],
      orderBy: [{ field: "f1_detail.seq", direction: "asc" }],
      limit: 100
    });
    assert(result.result?.isError !== true, `legal query error: ${result.text.slice(0, 300)}`);
    const rows = rowsOf(result);
    assert(rows.length === 8, `expected 8 A rows, got ${rows.length}`);
    return { rows: rows.length };
  });
}

async function main() {
  mkdirSync(RUN_DIR, { recursive: true });
  const interactive = await new McpClient("interactive").open();
  const integration = await new McpClient("integration").open();
  const denied = await new McpClient("denied").open();
  try {
    await md01(interactive, integration);
    await md02(interactive);
    await md03(interactive, integration);
    await md04(interactive, denied);
  } finally {
    await Promise.all([interactive.close(), integration.close(), denied.close()]);
  }

  const summary = {
    candidate: process.env.REQ0267_CANDIDATE || "0c5d2766",
    image: execFileSync("docker", ["inspect", `${STACK.project}-lucy-1`, "--format", "{{.Image}}"]).toString().trim(),
    cases,
    counts: { total: cases.length, pass: cases.filter((item) => item.verdict === "PASS").length, fail: failures, blocked },
    requests: requests.length,
    startedAt: new Date().toISOString()
  };
  writeFileSync(path.join(RUN_DIR, "requests.jsonl"), requests.map((item) => JSON.stringify(item)).join("\n") + "\n");
  writeFileSync(path.join(RUN_DIR, "summary.json"), JSON.stringify(summary, null, 2) + "\n");
  console.log(`[md] ${summary.counts.pass}/${summary.counts.total} PASS, ${summary.counts.fail} FAIL, ${summary.requests} requests`);
  console.log(`[md] evidence: ${RUN_DIR}`);
  if (failures) process.exitCode = 1;
}

main().catch((error) => {
  console.error(`[md] runner failed: ${error?.stack ?? error}`);
  process.exitCode = 1;
});
