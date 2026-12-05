import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../..");
const SCRIPT_PATH = path.join(REPO_ROOT, "scripts/uat/export-wrc-golden-samples.sh");

function createMockCurlDir(mode) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wrc-golden-test-"));
  const logFile = path.join(dir, "curl-calls.log");
  const mockCurl = path.join(dir, "curl");
  const script = `#!/usr/bin/env bash
set -euo pipefail
out=""
url=""
headers=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    -o) out="$2"; shift 2 ;;
    -w) shift 2 ;;
    -H) headers="$headers|$2"; shift 2 ;;
    -sS|-s|-S) shift ;;
    http://*|https://*) url="$1"; shift ;;
    *) shift ;;
  esac
done
printf '%s\\t%s\\n' "$url" "$headers" >> "${logFile}"
case "${mode}" in
  ok)
    printf '{"ok":true,"url":"%s"}\\n' "$url" > "$out"
    printf '200'
    ;;
  http_401)
    printf '{"error":"unauthorized"}\\n' > "$out"
    printf '401'
    ;;
  spa_html)
    printf '<!doctype html><html><body>SPA</body></html>\\n' > "$out"
    printf '200'
    ;;
esac
`;
  writeFileSync(mockCurl, script, "utf8");
  chmodSync(mockCurl, 0o755);
  return { dir, logFile };
}

test("export-wrc-golden-samples.sh passes bash -n syntax check", () => {
  execFileSync("bash", ["-n", SCRIPT_PATH], { stdio: "pipe" });
});

test("captures all 4 Wave 3 read-face endpoints + valid golden-manifest.json", () => {
  const { dir, logFile } = createMockCurlDir("ok");
  const outDir = path.join(dir, "out");
  try {
    const res = spawnSync("bash", [SCRIPT_PATH, outDir], {
      env: {
        ...process.env,
        PATH: `${dir}:${process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin"}`,
        LUCY_UAT_BASE_URL: "http://127.0.0.1:55177",
        LUCY_UAT_ADMIN_TOKEN: "lucy_session=owner-token",
        LUCY_UAT_SUMMARY_AGENT_ID: "uat_agent_01",
        LUCY_UAT_SUMMARY_ROLE_ID: "uat_role_wide_3k"
      },
      encoding: "utf8"
    });
    assert.equal(res.status, 0, `expected exit 0, stderr=${res.stderr}`);

    const calls = readFileSync(logFile, "utf8").trim().split("\n");
    assert.equal(calls.length, 4);
    const urls = calls.map((line) => line.split("\t")[0]);
    assert.deepEqual(urls, [
      "http://127.0.0.1:55177/api/admin/row-policy/views/tables",
      "http://127.0.0.1:55177/api/admin/authorization-summary/agent/uat_agent_01",
      "http://127.0.0.1:55177/api/admin/authorization-summary/role/uat_role_wide_3k",
      "http://127.0.0.1:55177/api/admin/access-map"
    ]);
    for (const line of calls) {
      const headers = line.split("\t")[1] ?? "";
      assert(headers.includes("Cookie: lucy_session=owner-token"), `missing Cookie header: ${headers}`);
      assert(headers.includes("Accept: application/json"), `missing Accept header: ${headers}`);
    }

    for (const file of [
      "row-policy-views.json",
      "authorization-summary-agent.json",
      "authorization-summary-role.json",
      "access-map.json"
    ]) {
      const parsed = JSON.parse(readFileSync(path.join(outDir, file), "utf8"));
      assert.equal(parsed.ok, true);
    }

    const manifest = JSON.parse(readFileSync(path.join(outDir, "golden-manifest.json"), "utf8"));
    assert.equal(manifest.format, "wrc-golden-sample-v1");
    assert.equal(manifest.baseUrl, "http://127.0.0.1:55177");
    assert.match(manifest.gitSha, /^[0-9a-f]{7,}$/);
    assert.match(manifest.capturedAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    assert.deepEqual(manifest.endpoints, [
      "row-policy-views",
      "authorization-summary-agent:uat_agent_01",
      "authorization-summary-role:uat_role_wide_3k",
      "access-map"
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("fails closed on non-200 HTTP status", () => {
  const { dir } = createMockCurlDir("http_401");
  const outDir = path.join(dir, "out");
  try {
    const res = spawnSync("bash", [SCRIPT_PATH, outDir], {
      env: {
        ...process.env,
        PATH: `${dir}:${process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin"}`,
        LUCY_UAT_BASE_URL: "http://127.0.0.1:55177",
        LUCY_UAT_ADMIN_TOKEN: "lucy_session=bad",
        LUCY_UAT_SUMMARY_AGENT_ID: "uat_agent_01",
        LUCY_UAT_SUMMARY_ROLE_ID: "uat_role_wide_3k"
      },
      encoding: "utf8"
    });
    assert.notEqual(res.status, 0);
    assert.match(res.stderr, /FAIL row-policy-views HTTP 401/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("fails closed when HTTP 200 returns non-JSON SPA HTML", () => {
  const { dir } = createMockCurlDir("spa_html");
  const outDir = path.join(dir, "out");
  try {
    const res = spawnSync("bash", [SCRIPT_PATH, outDir], {
      env: {
        ...process.env,
        PATH: `${dir}:${process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin"}`,
        LUCY_UAT_BASE_URL: "http://127.0.0.1:55177",
        LUCY_UAT_ADMIN_TOKEN: "lucy_session=owner-token",
        LUCY_UAT_SUMMARY_AGENT_ID: "uat_agent_01",
        LUCY_UAT_SUMMARY_ROLE_ID: "uat_role_wide_3k"
      },
      encoding: "utf8"
    });
    assert.notEqual(res.status, 0);
    assert.match(res.stderr, /not valid JSON/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("fails closed when required env vars are missing", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wrc-golden-env-"));
  try {
    const res = spawnSync("bash", [SCRIPT_PATH, path.join(dir, "out")], {
      env: {
        PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin"
      },
      encoding: "utf8"
    });
    assert.notEqual(res.status, 0);
    assert.match(res.stderr, /LUCY_UAT_BASE_URL required/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
