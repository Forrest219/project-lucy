import { buildAdminPassword } from "./run-credentials.mjs";
import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";

const BASE = "http://127.0.0.1:55251";
const CONTAINER = "lucy-s5-build2-20261213-lucy-1";
const METRICS_DIR = "/data/lucy/config/metrics";
const OUT = path.resolve("inbox/metric-s5-build2/evidence");
await mkdir(OUT, { recursive: true });
const assertions = [];
function check(id, pass, detail) { assertions.push({ id, pass: Boolean(pass), detail }); }
function shell(command, user = "10001:10001") {
  return execFileSync("docker", ["exec", "--user", user, CONTAINER, "sh", "-lc", command], { encoding: "utf8" });
}
async function login() {
  const response = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: BASE },
    body: JSON.stringify({ adminId: "s5b2_admin", password: buildAdminPassword })
  });
  return response.headers.get("set-cookie")?.split(";")[0] ?? "";
}
const cookie = await login();
async function request(method, pathname, body) {
  const response = await fetch(BASE + pathname, {
    method,
    headers: { origin: BASE, cookie, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {})
  });
  let data = null;
  try { data = await response.json(); } catch { data = null; }
  return { status: response.status, body: data };
}
function row(name, domain, description = "导入子矩阵") {
  return { display_name: name, name, domain, description, owner: "指标 UAT" };
}
function fingerprint(rows) { return createHash("sha256").update(JSON.stringify(rows)).digest("hex"); }
function metric(name, domain) {
  return {
    name, domain, display_name: name, description: "导入子矩阵",
    governance: { status: "draft", owner: "指标 UAT" }, binding: { status: "unbound" }
  };
}

// 14d: 501 business rows and 2 MiB normalized JSON limits.
const rows501 = Array.from({ length: 501 }, (_, index) => row(`metric_${index}`, "mcatlimit"));
const limit501 = await request("POST", "/api/metrics/import-csv", { rows: rows501, dryRun: true, conflictPolicy: "skip", contextFingerprint: fingerprint(rows501) });
check("14d 501 rows rejected", limit501.status === 413, limit501.status);
const big = "x".repeat(2 * 1024 * 1024 + 32);
const bigRows = [row("big", "mcatlimit", big)];
const bigResponse = await request("POST", "/api/metrics/import-csv", { rows: bigRows, dryRun: true, conflictPolicy: "skip", contextFingerprint: fingerprint(bigRows) });
check("14d 2MiB JSON rejected", bigResponse.status === 413, bigResponse.status);

// 14h: tampered preview token.
const one = [row("tamper", "mcatimport")];
const preview = await request("POST", "/api/metrics/import-csv", { rows: one, dryRun: true, conflictPolicy: "skip", contextFingerprint: fingerprint(one) });
const tamperedToken = `${preview.body?.data?.previewToken?.slice(0, -1) ?? "mi1:"}0`;
const tampered = await request("POST", "/api/metrics/import-csv", { rows: one, dryRun: false, conflictPolicy: "skip", contextFingerprint: fingerprint(one), previewToken: tamperedToken });
check("14h tampered preview rejected", tampered.status === 409, tampered.status);

// 15d: preview stale after a conflicting create.
const staleRows = [row("stale", "mcatimport")];
const stalePreview = await request("POST", "/api/metrics/import-csv", { rows: staleRows, dryRun: true, conflictPolicy: "overwrite_draft_only", contextFingerprint: fingerprint(staleRows) });
await request("POST", "/api/metrics", metric("stale", "mcatimport"));
const staleCommit = await request("POST", "/api/metrics/import-csv", { rows: staleRows, dryRun: false, conflictPolicy: "overwrite_draft_only", contextFingerprint: fingerprint(staleRows), previewToken: stalePreview.body?.data?.previewToken });
check("15d stale preview rejected", staleCommit.status === 409, staleCommit.status);

// 15g: second-domain I/O failure reports actual written/failed/pending ids.
await request("POST", "/api/metrics", metric("first", "mcatbatcha"));
await request("POST", "/api/metrics", metric("second", "mcatbatchb"));
const batchRows = [row("first_new", "mcatbatcha"), row("second_new", "mcatbatchb")];
const batchPreview = await request("POST", "/api/metrics/import-csv", { rows: batchRows, dryRun: true, conflictPolicy: "skip", contextFingerprint: fingerprint(batchRows) });
shell(`chown root:root ${METRICS_DIR}; chmod 1777 ${METRICS_DIR}; chown root:root ${METRICS_DIR}/mcatbatchb.yaml`, "0:0");
const batchCommit = await request("POST", "/api/metrics/import-csv", { rows: batchRows, dryRun: false, conflictPolicy: "skip", contextFingerprint: fingerprint(batchRows), previewToken: batchPreview.body?.data?.previewToken });
shell(`chown 10001:10001 ${METRICS_DIR} ${METRICS_DIR}/mcatbatchb.yaml; chmod 0755 ${METRICS_DIR}`, "0:0");
const receipt = batchCommit.body?.error?.detail?.report?.receipt;
check("15g second-domain partial receipt", batchCommit.status === 500 && receipt?.writtenIds?.includes("mcatbatcha.first_new") && receipt?.failedIds?.includes("mcatbatchb.second_new"), { status: batchCommit.status, receipt });

const result = {
  at: new Date().toISOString(),
  candidate: "project-lucy:metric-s5-build2-b62fc065",
  assertions,
  summary: { passed: assertions.filter((item) => item.pass).length, failed: assertions.filter((item) => !item.pass).length }
};
await writeFile(path.join(OUT, "build2-import-submatrix.json"), JSON.stringify(result, null, 2) + "\n");
console.log(JSON.stringify(result, null, 2));
