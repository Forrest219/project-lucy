#!/usr/bin/env node
/**
 * REQ-0218 — IQC-v043 Base comparison / performance phase.
 *
 * Starts the frozen pre-capture Base image on a separate project and ports,
 * copies the candidate access config into it, then compares a representative
 * query result set and latency against the candidate. IQC-12 real-host capture
 * remains a separate arm and is reported as BLOCKED when not driven.
 */
import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  IqcMcpClient,
  dockerExec,
  healthJson,
  loadIdentityTokens,
  lucyContainerName,
  waitHealthReady
} from "./iqc-driver-lib.mjs";

const QUERY_ARGS = Object.freeze({
  connectionId: "demo-mysql",
  measures: ["superstore_orders.total_sales"],
  dimensions: [{ field: "superstore_orders.order_year" }],
  limit: 20
});

function parseArgs(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) flags[key] = true;
    else {
      flags[key] = next;
      i += 1;
    }
  }
  return flags;
}

function composeEnv(manifest, ports, projectName, secretsDir) {
  return {
    ...process.env,
    LUCY_DEMO_WEBUI_HOST_PORT: String(ports.webui),
    LUCY_DEMO_PROXY_HOST_PORT: String(ports.proxy),
    LUCY_DEMO_MYSQL_HOST_PORT: String(ports.mysql),
    LUCY_DEMO_SECRET_DIR: secretsDir,
    LUCY_PUBLIC_MCP_URL: `http://127.0.0.1:${ports.proxy}/mcp`,
    LUCY_CONTENT_ROOT: "/data/lucy/config",
    COMPOSE_PROJECT_NAME: projectName
  };
}

function compose(manifest, projectName, files, args, env) {
  execFileSync(
    "docker",
    ["compose", "-p", projectName, ...files.flatMap((file) => ["-f", file]), ...args],
    { env, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }
  );
}

function normalizeRows(payload) {
  const rows = payload?.parsed?.rows;
  if (!Array.isArray(rows)) return [];
  return rows
    .map((row) => (Array.isArray(row) ? row.map((value) => String(value)) : row))
    .map((row) => JSON.stringify(row))
    .sort();
}

function p95(values) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1);
  return sorted[index];
}

async function runQueries(client, count) {
  const rows = [];
  const timings = [];
  for (let i = 0; i < count; i += 1) {
    const started = process.hrtime.bigint();
    const r = await client.call("lucy_query", QUERY_ARGS, { id: `iqc-perf-${i}` });
    const elapsed = Number(process.hrtime.bigint() - started) / 1e6;
    if (r.status !== 200 || r.payload.isError) throw new Error(`query_failed:${i}:${r.status}`);
    timings.push(elapsed);
    if (i === 0) rows.push(...normalizeRows(r.payload));
  }
  return { rows, timings, p95: p95(timings) };
}

export async function runBaseCompare({ manifest, out, secretsDir }) {
  await mkdir(out, { recursive: true });
  const projectName = `lucy-iqc-v043-base-${Date.now().toString(36)}`;
  const ports = { webui: 56119, proxy: 58119, mysql: 54119 };
  const baseImage = manifest.base?.imageRef;
  if (!baseImage) throw new Error("base_image_ref_missing");
  const baseOverride = path.join(out, "docker-compose.base-override.yml");
  await writeFile(
    baseOverride,
    `services:\n  lucy:\n    image: ${baseImage}\n  lucy-data-init:\n    image: ${baseImage}\n`,
    "utf8"
  );
  const files = [
    "deploy/compose/docker-compose.demo.yml",
    manifest.environment.composeOverride,
    baseOverride
  ].filter(Boolean);
  const env = composeEnv(manifest, ports, projectName, secretsDir);
  const baseContainer = `${projectName}-lucy-1`;
  let result;
  try {
    compose(manifest, projectName, files, ["up", "-d", "--no-build"], env);
    const baseHealth = await waitHealthReady(`http://127.0.0.1:${ports.webui}`, { timeoutMs: 240_000 });
    if (!baseHealth.ok) throw new Error("base_health_not_ready");

    const candidateContainer = lucyContainerName(manifest);
    for (const rel of [
      "/data/lucy/webui/config/access.yaml",
      "/data/lucy/webui/config/data-qa-instructions.md"
    ]) {
      try {
        const b64 = execFileSync("docker", ["exec", candidateContainer, "base64", rel], { encoding: "utf8" });
        execFileSync("docker", ["exec", "-i", baseContainer, "sh", "-c", `base64 -d > '${rel}'`], { input: b64 });
      } catch {
        // Optional file may be absent on the candidate.
      }
    }
    execFileSync("docker", ["restart", baseContainer], { encoding: "utf8" });
    const restarted = await waitHealthReady(`http://127.0.0.1:${ports.webui}`, { timeoutMs: 240_000 });
    if (!restarted.ok) throw new Error("base_health_after_config_not_ready");

    const token = loadIdentityTokens().tokens?.["ID-I"]?.token;
    if (!token) throw new Error("identity_token_missing:ID-I");
    const candidateClient = new IqcMcpClient({ mcpUrl: manifest.environment.mcpUrl, token, label: "candidate" });
    const baseClient = new IqcMcpClient({ mcpUrl: `http://127.0.0.1:${ports.proxy}/mcp`, token, label: "base" });
    await candidateClient.init();
    await baseClient.init();

    const candidate = await runQueries(candidateClient, 100);
    const base = await runQueries(baseClient, 100);
    const resultSetEqual = JSON.stringify(candidate.rows) === JSON.stringify(base.rows);
    const p95Delta = candidate.p95 > 0 && base.p95 > 0 ? (candidate.p95 - base.p95) / base.p95 : null;
    const checks = [
      { name: "result_set_equal", ok: resultSetEqual, observed: { candidateRows: candidate.rows.length, baseRows: base.rows.length } },
      { name: "query_p95_within_5pct", ok: p95Delta !== null && p95Delta <= 0.05, observed: { candidateP95: candidate.p95, baseP95: base.p95, delta: p95Delta } }
    ];
    result = {
      ok: checks.every((check) => check.ok),
      status: checks.every((check) => check.ok) ? "PASS" : "FAIL",
      checks,
      candidate: { p95: candidate.p95, rows: candidate.rows.length },
      base: { p95: base.p95, rows: base.rows.length },
      iqc12: { status: "BLOCKED", reason: "real_host_capture_not_driven_in_base_compare" }
    };
  } finally {
    try {
      compose(manifest, projectName, files, ["down"], env);
    } catch {
      // Best-effort cleanup; the result still records the comparison.
    }
  }
  await writeFile(path.join(out, "base-compare-result.json"), `${JSON.stringify(result, null, 2)}\n`, "utf8");
  return result;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const flags = parseArgs(process.argv.slice(2));
  if (!flags.manifest || !flags.out) {
    console.error("Usage: iqc-base-compare.mjs --manifest <resolved.json> --out <dir>");
    process.exitCode = 2;
  } else {
    const manifest = JSON.parse(execFileSync("cat", [flags.manifest], { encoding: "utf8" }));
    runBaseCompare({
      manifest,
      out: flags.out,
      secretsDir: process.env.IQC_SECRETS_DIR ?? "/private/tmp/lucy-uat-20261218/iqc/secrets"
    })
      .then((result) => {
        console.log(JSON.stringify({ ok: result.ok, status: result.status, checks: result.checks, iqc12: result.iqc12 }));
        process.exitCode = result.status === "PASS" ? 0 : 1;
      })
      .catch((error) => {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 2;
      });
  }
}
