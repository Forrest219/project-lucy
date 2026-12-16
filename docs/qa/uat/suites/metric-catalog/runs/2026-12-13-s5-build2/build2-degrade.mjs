import { buildAdminPassword } from "./run-credentials.mjs";
import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const PROJECT = "lucy-s5-build2-20261213";
const CONTAINER = `${PROJECT}-lucy-1`;
const BASE = "http://127.0.0.1:55251";
const OUT = path.resolve("inbox/metric-s5-build2/evidence");
const OLD_IMAGE = "project-lucy:0.41.0-pre-release-640bf8f5";
await mkdir(OUT, { recursive: true });

const build2 = [
  "compose", "--env-file", "/dev/null", "-p", PROJECT,
  "-f", "deploy/compose/docker-compose.demo.yml",
  "-f", "inbox/metric-s5-build2/docker-compose.override.yml"
];
const degrade = [
  "compose", "--env-file", "/dev/null", "-p", PROJECT,
  "-f", "deploy/compose/docker-compose.demo.yml",
  "-f", "inbox/metric-s5-build2/degrade-override.yml"
];
function docker(args, options = {}) {
  return execFileSync("docker", args, { encoding: "utf8", ...options });
}
async function waitHealthy(label) {
  for (let index = 0; index < 120; index += 1) {
    try {
      const response = await fetch(`${BASE}/api/health`);
      if (response.status === 200) return (await response.json()).data;
    } catch {
      // not ready
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error(`${label} health timeout`);
}
async function login() {
  const response = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: BASE },
    body: JSON.stringify({ adminId: "s5b2_admin", password: buildAdminPassword })
  });
  if (response.status !== 200) throw new Error(`login ${response.status}`);
  return response.headers.get("set-cookie")?.split(";")[0] ?? "";
}
async function request(cookie, method, pathname, body) {
  const response = await fetch(BASE + pathname, {
    method,
    headers: { origin: BASE, cookie, ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  return { status: response.status, body: data };
}
function yamlSha(container) {
  return docker([
    "exec",
    container,
    "node",
    "-e",
    `
    const fs=require('fs'),c=require('crypto');
    const p='/data/lucy/config/metrics/mcatdegrade.yaml';
    console.log(fs.existsSync(p)?c.createHash('sha256').update(fs.readFileSync(p)).digest('hex'):'missing');
    `
  ]).trim();
}

// Ensure the frozen Build 2 candidate is running before we touch it.
docker([...build2, "up", "-d"]);
await waitHealthy("build2");

const cookie = await login();
const payload = {
  name: "keep",
  domain: "mcatdegrade",
  display_name: "降版保留指标",
  synonyms: ["降版保留"],
  description: "用于验证 0.41 降版后 YAML 字节与完整字段保留。",
  business_formula: "SUM(profit) / NULLIF(SUM(sales), 0)",
  metric_type: "ratio",
  datatype: "Decimal",
  format: { type: "percentage", decimal_places: 2, unit: "%" },
  governance: { owner: "指标 UAT", status: "certified" },
  binding: {
    status: "bound",
    connection: "demo-mysql",
    source: "dataforai.superstore_orders",
    measure_ref: "profit_margin"
  }
};
const created = await request(cookie, "POST", "/api/metrics", payload);
if (![201, 409].includes(created.status)) {
  throw new Error(`create ${created.status} ${JSON.stringify(created.body)}`);
}

const sha256Before = yamlSha(CONTAINER);

docker([...build2, "down", "--remove-orphans"]);

// The 0.41 entrypoint seeds demo evals into the named volume as UID 10001.
// Build 2 mounts that path read-only, so the volume directory can be owned by
// root; give the downgraded image a writable evals directory before it starts.
docker([
  "run", "--rm", "--user", "0:0",
  "--entrypoint", "sh",
  "-v", `${PROJECT}_lucy-demo-data:/data/lucy`,
  OLD_IMAGE,
  "-c",
  "mkdir -p /data/lucy/config/evals" +
    " && chown -R 10001:10001 /data/lucy/config/evals" +
    " && cd /data/lucy && (git init -q || true) && chown -R 10001:10001 /data/lucy/.git"
]);

// Run the old image directly: the compose `volumes: !override` still leaves the
// read-only evals bind in place on this Compose version, which recreates
// /data/lucy/config/evals as root and aborts the 0.41 entrypoint.
docker([
  "run", "-d", "--name", "lucy-s5-build2-degrade-041",
  "--user", "10001:10001",
  "-v", `${PROJECT}_lucy-demo-data:/data/lucy`,
  "-v", `${process.cwd()}/secrets/webui-bootstrap-token:/run/secrets/webui_bootstrap_token:ro`,
  "-e", "KTX_PROJECT_ROOT=/data/lucy",
  "-e", "LUCY_CONTENT_ROOT=/data/lucy/config",
  "-e", "LUCY_DEPLOYMENT_MODE=customer",
  "-e", "LUCY_WEBUI_TEST_PROFILE=1",
  "-e", "LUCY_WEBUI_COOKIE_SECURE=0",
  "-e", "LUCY_TEMPLATE_ROOT=/app/examples/docker-demo/project-template",
  "-e", "LUCY_PUBLIC_MCP_URL=http://127.0.0.1:57851/mcp",
  "-e", "POSTHOG_DISABLED=1",
  "-p", "127.0.0.1:55251:5174",
  "-p", "127.0.0.1:57851:7879",
  OLD_IMAGE
]);
const oldHealth = await waitHealthy("degrade");
const sha256AfterOldImage = yamlSha("lucy-s5-build2-degrade-041");

docker(["stop", "lucy-s5-build2-degrade-041"]);
docker(["rm", "lucy-s5-build2-degrade-041"]);
docker([...build2, "up", "-d"]);
await waitHealthy("restore");

const restoredCookie = await login();
const restored = await request(restoredCookie, "GET", "/api/metrics/mcatdegrade.keep");
const item = restored.body?.data?.item;
const fieldsPreserved =
  restored.status === 200 &&
  item?.metric_type === "ratio" &&
  item?.datatype === "Decimal" &&
  item?.format?.type === "percentage" &&
  item?.governance?.status === "certified" &&
  item?.binding?.status === "bound" &&
  item?.binding?.measure_ref === "profit_margin";

const pass =
  oldHealth?.lucyVersion === "0.41.0" &&
  sha256Before !== "missing" &&
  sha256Before === sha256AfterOldImage &&
  fieldsPreserved;

const result = {
  kind: "degrade-retention",
  at: new Date().toISOString(),
  candidate: "project-lucy:metric-s5-build2-b62fc065",
  oldImage: OLD_IMAGE,
  metricId: "mcatdegrade.keep",
  sha256Before,
  sha256AfterOldImage,
  oldImageVersion: oldHealth?.lucyVersion,
  restoredStatus: restored.status,
  status: pass ? "PASS" : "FAIL",
  assertions: [
    {
      id: "degrade retention",
      pass,
      detail: { sha256Before, sha256AfterOldImage, oldImageVersion: oldHealth?.lucyVersion, restoredStatus: restored.status, fieldsPreserved }
    }
  ],
  summary: { passed: pass ? 1 : 0, failed: pass ? 0 : 1 },
  observed: pass
    ? "旧 0.41 镜像启动并保留 metrics 目录与文件；回到 Build 2 后完整字段（metric_type/datatype/format、governance、binding）可读。"
    : "降版保留验证失败，见 assertions。",
  cleanup: "降版 Compose 已 down；Build 2 已恢复；named volume 保留。"
};
await writeFile(path.join(OUT, "degrade-result.json"), JSON.stringify(result, null, 2) + "\n");
console.log(JSON.stringify({ summary: result.summary, detail: result.assertions[0].detail }, null, 2));
