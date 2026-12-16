import { buildAdminPassword } from "./run-credentials.mjs";
import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const BASE = "http://127.0.0.1:55251";
const CONTAINER = "lucy-s5-build2-20261213-lucy-1";
const OUT = path.resolve("inbox/metric-s5-build2/evidence");
await mkdir(OUT, { recursive: true });
const assertions = [];
function check(id, pass, detail) {
  assertions.push({ id, pass: Boolean(pass), detail });
}
function docker(args, user = "10001:10001") {
  return execFileSync("docker", ["exec", "--user", user, CONTAINER, ...args], { encoding: "utf8" });
}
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
let cookie = await login();
async function request(method, pathname, body) {
  const response = await fetch(BASE + pathname, {
    method,
    headers: { origin: BASE, cookie, ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  let data = null;
  try { data = await response.json(); } catch { data = null; }
  return { status: response.status, body: data };
}
function metric(name, extra = {}) {
  return {
    name,
    domain: "mcathealth",
    display_name: `Health ${name}`,
    description: "Health 规则 UAT。",
    synonyms: [],
    governance: { status: "certified", owner: "指标 UAT" },
    binding: { status: "unbound" },
    ...extra
  };
}

const created = [
  metric("source_missing", { binding: { status: "bound", connection: "demo-mysql", source: "dataforai.missing_table", measure_ref: "total_sales" } }),
  metric("measure_broken", { binding: { status: "bound", connection: "demo-mysql", source: "dataforai.superstore_orders", measure_ref: "missing_measure" } }),
  metric("segment_broken", { binding: { status: "bound", connection: "demo-mysql", source: "dataforai.superstore_orders", measure_ref: "total_sales", default_segments: ["missing_segment"] } }),
  metric("dimension_broken", { binding: { status: "bound", connection: "demo-mysql", source: "dataforai.superstore_orders", measure_ref: "total_sales", default_time_dimension: "missing_dim" } }),
  metric("synonym_a", { display_name: "冲突指标" }),
  metric("synonym_b", { display_name: "冲突指标" })
];
for (const body of created) {
  const response = await request("POST", "/api/metrics", body);
  check(`17 create ${body.name}`, response.status === 201, response.status);
}
const health = await request("GET", "/api/metrics/health");
const codes = new Set((health.body?.data?.issues ?? []).map((issue) => issue.code));
check("17 health source missing", codes.has("METRIC_SOURCE_MISSING"), [...codes]);
check("17 health measure broken", codes.has("METRIC_MEASURE_REF_BROKEN"), [...codes]);
check("17 health segment broken", codes.has("METRIC_SEGMENT_BROKEN"), [...codes]);
check("17 health dimension broken", codes.has("METRIC_DIMENSION_BROKEN"), [...codes]);
check("17 health synonym conflict", codes.has("METRIC_SYNONYM_CONFLICT"), [...codes]);

// Backup/restore: copy metrics dir out, delete, verify empty, restore, verify fields.
const backup = "/tmp/mcat-metrics-backup.tar";
shell(`tar -cf ${backup} -C /data/lucy/config metrics`);
const before = await request("GET", "/api/metrics");
const beforeIds = (before.body?.data?.items ?? []).map((item) => item.id).sort();
shell(`rm -rf /data/lucy/config/metrics`);
const empty = await request("GET", "/api/metrics");
check("04 backup: empty after delete", (empty.body?.data?.items ?? []).length === 0, empty.body?.data?.counts);
shell(`tar -xf ${backup} -C /data/lucy/config`);
shell(`chown -R 10001:10001 /data/lucy/config/metrics`, "0:0");
const restored = await request("GET", "/api/metrics");
const restoredIds = (restored.body?.data?.items ?? []).map((item) => item.id).sort();
check("04 backup: restore ids", JSON.stringify(beforeIds) === JSON.stringify(restoredIds), { beforeIds, restoredIds });
const restoredItem = (restored.body?.data?.items ?? []).find((item) => item.id === "mcathealth.measure_broken");
check("04 backup: fields preserved", restoredItem?.binding?.measure_ref === "missing_measure", restoredItem);

// Cleanup metrics created by this run.
for (const item of restored.body?.data?.items ?? []) {
  if (item.id.startsWith("mcathealth.")) await request("DELETE", `/api/metrics/${item.id}`);
}
shell(`rm -f ${backup}`);

const result = {
  at: new Date().toISOString(),
  candidate: "project-lucy:metric-s5-build2-b62fc065",
  assertions,
  summary: { passed: assertions.filter((item) => item.pass).length, failed: assertions.filter((item) => !item.pass).length }
};
await writeFile(path.join(OUT, "build2-health-backup.json"), JSON.stringify(result, null, 2) + "\n");
console.log(JSON.stringify(result, null, 2));
