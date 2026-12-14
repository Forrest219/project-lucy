#!/usr/bin/env node
/**
 * IFF-02D UAT runner — tools/list permission compile failure.
 *
 * Injects a second `_schema/*.yaml` for the same connection/source, then
 * asserts tools/list returns 403 / -32003 / source_map_compile_failed with
 * Chinese governance feedback and no tool list. The runner always restores the
 * fixture and verifies tools/list is healthy again.
 *
 * Usage:
 *   node scripts/uat/inquiry-feedback-02d.mjs \
 *     --web http://127.0.0.1:56176 \
 *     --mcp http://127.0.0.1:58881/mcp \
 *     --token-file /path/to/tokens.env \
 *     --container lucy-iff-0259-lucy-1 \
 *     --out docs/qa/uat/suites/inquiry-failure-feedback/runs/<run>/iff-02d-compile-failure.json
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const FIXTURE = path.join(ROOT, "docs/qa/uat/suites/inquiry-failure-feedback/fixtures/02d-duplicate-schema.yaml");
const DUP = "duplicate.yaml";
const ROOTS = [
  "/data/lucy/config/semantic-layer/demo-mysql/_schema",
  "/data/lucy/runtime/semantic-layer/demo-mysql/_schema",
  "/data/lucy/semantic-layer/demo-mysql/_schema"
];

function arg(name, fallback = "") {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

const web = arg("web", "http://127.0.0.1:56176");
const mcp = arg("mcp", "http://127.0.0.1:58881/mcp");
const tokenFile = arg("token-file");
const container = arg("container", "lucy-iff-0259-lucy-1");
const out = arg("out");
if (!tokenFile || !out) {
  console.error("usage: node scripts/uat/inquiry-feedback-02d.mjs --token-file <env> --out <json> [--container <name>] [--mcp <url>]");
  process.exit(2);
}
const token = Object.fromEntries(
  readFileSync(tokenFile, "utf8").split("\n").filter((l) => l && !l.startsWith("#") && l.includes("="))
    .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1)])
).LUCY_TOKEN_ZH;
if (!token) {
  console.error("LUCY_TOKEN_ZH missing from token file");
  process.exit(2);
}

function sh(cmd, args) {
  return execFileSync(cmd, args, { encoding: "utf8" });
}
function exec(script) {
  return sh("docker", ["exec", "-u", "0", container, "sh", "-c", script]);
}
function healthy() {
  try {
    return sh("docker", ["inspect", "-f", "{{.State.Health.Status}}", container]).trim() === "healthy";
  } catch {
    return false;
  }
}
async function waitHealthy(timeoutMs = 60_000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (healthy()) return true;
    await new Promise((r) => setTimeout(r, 1_000));
  }
  return false;
}
async function rpc(body) {
  const res = await fetch(mcp, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${token}`
    },
    body: JSON.stringify(body)
  });
  const text = await res.text();
  let data;
  if (text.includes("data:")) {
    const line = text.split("\n").filter((l) => l.startsWith("data:")).pop();
    data = JSON.parse(line.slice(5));
  } else {
    data = JSON.parse(text);
  }
  return { status: res.status, contentType: res.headers.get("content-type"), data };
}
function inject() {
  for (const dir of ROOTS) {
    exec(`mkdir -p ${JSON.stringify(dir)}`);
    sh("docker", ["cp", FIXTURE, `${container}:${dir}/${DUP}`]);
  }
}
function reindex(allowFailure = false) {
  try {
    exec("cd /data/lucy && git config --global --add safe.directory /data/lucy && git init -q && git add -A >/dev/null 2>&1; ktx admin reindex --force");
  } catch (error) {
    // A duplicate _schema intentionally breaks KTX's own schema reader. Lucy's
    // source-map build still reads both files; the UAT assertion is on tools/list.
    evidence.reindexFailure = String(error).slice(0, 500);
    if (!allowFailure) throw error;
  }
}
function cleanup() {
  for (const dir of ROOTS) exec(`rm -f ${JSON.stringify(`${dir}/${DUP}`)}`);
  reindex();
  sh("docker", ["restart", container]);
}

const evidence = {
  case: "IFF-02D",
  fixture: path.relative(ROOT, FIXTURE),
  container,
  mcp,
  checks: [],
  cleanup: {}
};
function check(name, pass, detail) {
  evidence.checks.push({ name, pass: Boolean(pass), detail });
  if (!pass) throw new Error(`check failed: ${name}`);
}

try {
  inject();
  reindex(true);
  sh("docker", ["restart", container]);
  check("container healthy after injection", await waitHealthy());
  const denied = await rpc({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} });
  const text = JSON.stringify(denied.data);
  check("tools/list HTTP 403", denied.status === 403, { status: denied.status });
  check("JSON-RPC -32003", denied.data?.error?.code === -32003, { code: denied.data?.error?.code });
  check("source_map_compile_failed", denied.data?.error?.data?.reason === "source_map_compile_failed", denied.data?.error?.data);
  check("feedback category governance", denied.data?.error?.data?.feedback?.category === "governance", denied.data?.error?.data?.feedback);
  check("Chinese feedback", /[\u4e00-\u9fa5]/.test(text), text.slice(0, 200));
  check("no empty tool-list escape", !Array.isArray(denied.data?.result?.tools), denied.data?.result?.tools);
  evidence.denied = {
    http: denied.status,
    contentType: denied.contentType,
    rpcCode: denied.data?.error?.code,
    reason: denied.data?.error?.data?.reason,
    feedback: denied.data?.error?.data?.feedback,
    head: text.slice(0, 700)
  };
} finally {
  try {
    cleanup();
    evidence.cleanup.healthy = await waitHealthy();
    const restored = await rpc({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
    evidence.cleanup.toolsListHttp = restored.status;
    evidence.cleanup.toolsListClean = restored.status === 200 && Array.isArray(restored.data?.result?.tools);
    check("cleanup restored tools/list", evidence.cleanup.toolsListClean, evidence.cleanup);
  } catch (error) {
    evidence.cleanup.error = String(error);
  }
}

mkdirSync(path.dirname(path.resolve(ROOT, out)), { recursive: true });
writeFileSync(path.resolve(ROOT, out), `${JSON.stringify(evidence, null, 2)}\n`);
console.log(JSON.stringify({ ok: evidence.checks.every((c) => c.pass) && evidence.cleanup.toolsListClean, checks: evidence.checks.length, cleanup: evidence.cleanup }, null, 2));
