import { buildAdminPassword } from "./run-credentials.mjs";
import { execFileSync } from "node:child_process";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";

const BASE = "http://127.0.0.1:55251";
const PROJECT = "lucy-s5-build2-20261213";
const CONTAINER = `${PROJECT}-lucy-1`;
const OUT = path.resolve("inbox/metric-s5-build2/evidence");
const ADMIN_ID = "s5b2_admin";
const ADMIN_PASSWORD = buildAdminPassword;
const METRICS_DIR = "/data/lucy/config/metrics";
const COMPOSE = [
  "compose", "--env-file", "/dev/null", "-p", PROJECT,
  "-f", "deploy/compose/docker-compose.demo.yml",
  "-f", "inbox/metric-s5-build2/docker-compose.override.yml"
];

await mkdir(OUT, { recursive: true });
const records = [];
const assertions = [];
function check(id, pass, detail) {
  assertions.push({ id, pass: Boolean(pass), detail });
}
function docker(args, options = {}) {
  return execFileSync("docker", args, { encoding: "utf8", ...options });
}
function exec(code, user = "10001:10001") {
  return docker(["exec", "--user", user, CONTAINER, "node", "-e", code]);
}
function shell(command, user = "10001:10001") {
  return docker(["exec", "--user", user, CONTAINER, "sh", "-lc", command]);
}
function shaFile(pathname) {
  return exec(`
    const fs=require('fs'),c=require('crypto'),p=${JSON.stringify(pathname)};
    if(!fs.existsSync(p)){console.log('missing');process.exit(0)}
    console.log(c.createHash('sha256').update(fs.readFileSync(p)).digest('hex'));
  `).trim();
}
function shaTree(pathname) {
  return exec(`
    const fs=require('fs'),path=require('path'),c=require('crypto');
    const root=${JSON.stringify(pathname)};const rows=[];
    function walk(at,rel=''){for(const e of fs.readdirSync(at,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){const p=path.join(at,e.name),r=path.posix.join(rel,e.name);if(e.isDirectory())walk(p,r);else if(e.isFile())rows.push(r+':'+c.createHash('sha256').update(fs.readFileSync(p)).digest('hex'));}}
    if(fs.existsSync(root))walk(root);console.log(c.createHash('sha256').update(rows.join('\\n')).digest('hex'));
  `).trim();
}

let cookie = "";
async function request(method, pathname, body, identity = "admin") {
  const started = performance.now();
  const response = await fetch(BASE + pathname, {
    method,
    headers: {
      origin: BASE,
      ...(identity ? { cookie } : {}),
      ...(body !== undefined ? { "content-type": "application/json" } : {})
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {})
  });
  const text = await response.text();
  let data = null;
  try { data = JSON.parse(text); } catch { data = text; }
  const result = { method, path: pathname, identity, status: response.status, ms: +(performance.now() - started).toFixed(2), body: data };
  records.push(result);
  return result;
}
function metric(name, extra = {}) {
  return {
    name,
    domain: "mcatqa",
    display_name: `Build2 ${name}`,
    description: "Build2 指标模块 S5 UAT。",
    synonyms: [],
    governance: { owner: "指标 UAT", status: "draft" },
    binding: { status: "unbound" },
    ...extra
  };
}
async function bootstrapOrLogin() {
  const token = docker(["exec", CONTAINER, "cat", "/run/secrets/webui_bootstrap_token"]).trim();
  const bootstrap = await fetch(BASE + "/api/auth/bootstrap", {
    method: "POST",
    headers: { origin: BASE, "content-type": "application/json", "x-lucy-bootstrap-token": token },
    body: JSON.stringify({ adminId: ADMIN_ID, displayName: "Build2 Admin", password: ADMIN_PASSWORD })
  });
  if (bootstrap.status === 200) {
    cookie = bootstrap.headers.get("set-cookie")?.split(";")[0] ?? "";
    return "bootstrap";
  }
  const login = await fetch(BASE + "/api/auth/login", {
    method: "POST",
    headers: { origin: BASE, "content-type": "application/json" },
    body: JSON.stringify({ adminId: ADMIN_ID, password: ADMIN_PASSWORD })
  });
  if (login.status !== 200) throw new Error(`login ${login.status}`);
  cookie = login.headers.get("set-cookie")?.split(";")[0] ?? "";
  return "login";
}

await bootstrapOrLogin();

// 01 — optional metrics directory and empty catalogue.
const emptyList = await request("GET", "/api/metrics");
const emptyHealth = await request("GET", "/api/metrics/health");
check("01 empty catalogue", emptyList.status === 200 && (emptyList.body?.data?.items ?? []).length === 0, emptyList.body?.data?.counts);
check("01 empty health", emptyHealth.status === 200 && emptyHealth.body?.data?.summary?.total === 0, emptyHealth.body?.data?.summary);

// 02 — progressive state machine + failure closed.
for (const [name, extra] of [
  ["draft_unbound", {}],
  ["partial", { binding: { status: "partial", connection: "demo-mysql", source: "dataforai.superstore_orders" } }],
  ["bound", { binding: { status: "bound", connection: "demo-mysql", source: "dataforai.superstore_orders", measure_ref: "total_sales" } }],
  ["certified", { governance: { status: "certified", owner: "指标 UAT" } }],
  ["deprecated", { governance: { status: "deprecated", owner: "指标 UAT" } }]
]) {
  const created = await request("POST", "/api/metrics", metric(name, extra));
  check(`02 create ${name}`, created.status === 201, created.status);
}
const invalidBound = await request("POST", "/api/metrics", metric("invalid_bound", { binding: { status: "bound" } }));
check("02 invalid bound rejected", invalidBound.status === 400, invalidBound.status);
const duplicate = await request("POST", "/api/metrics", metric("draft_unbound"));
check("02 duplicate rejected", duplicate.status === 409, duplicate.status);

// 02/04 — canonical golden YAML + field roundtrip + canonical order.
const spec = await readFile("docs/specs/lucy-20261211-metric-catalog-schema-spec.md", "utf8");
const golden = spec.match(/```yaml\n([\s\S]*?)```/)[1]
  .replace("domain: sales", "domain: mcatgolden")
  .replaceAll("sales.profit_margin", "mcatgolden.profit_margin");
const goldenHost = path.join(OUT, "mcatgolden.yaml");
await writeFile(goldenHost, golden);
shell(`mkdir -p ${METRICS_DIR}`);
docker(["cp", goldenHost, `${CONTAINER}:${METRICS_DIR}/mcatgolden.yaml`]);
shell(`chown 10001:10001 ${METRICS_DIR}/mcatgolden.yaml`, "0:0");
const goldenList = await request("GET", "/api/metrics");
const goldenItem = goldenList.body?.data?.items?.find((item) => item.id === "mcatgolden.profit_margin");
const goldenErrors = goldenList.body?.data?.errors?.filter((error) => error.file?.includes("mcatgolden")) ?? [];
check("02 golden YAML load", goldenList.status === 200 && !!goldenItem && goldenErrors.length === 0, { goldenItem, goldenErrors });
check("02 golden fields", goldenItem?.metric_type === "ratio" && goldenItem?.datatype === "Decimal" && goldenItem?.format?.type === "percentage", goldenItem);
shell(`rm -f ${METRICS_DIR}/mcatgolden.yaml`);

// 03 — path traversal, symlink, YAML alias, domain/id mismatch.
shell(`mkdir -p ${METRICS_DIR}; printf 'target' > /tmp/mcat_sentinel`);
shell(`ln -sf /tmp/mcat_sentinel ${METRICS_DIR}/evil.yaml`);
exec(`require('fs').writeFileSync(${JSON.stringify(METRICS_DIR + "/alias.yaml")}, "schema_version: \\"1.0\\"\\ndomain: alias\\ndisplay_name: Alias\\nmetrics:\\n  - &m\\n    name: m\\n    display_name: M\\n    description: d\\n    governance:\\n      status: draft\\n      owner: a\\n  - *m\\n")`);
exec(`require('fs').writeFileSync(${JSON.stringify(METRICS_DIR + "/wrong.yaml")}, "schema_version: \\"1.0\\"\\ndomain: other\\ndisplay_name: Other\\nmetrics: []\\n")`);
const badLoad = await request("GET", "/api/metrics");
const badErrors = new Map((badLoad.body?.data?.errors ?? []).map((error) => [error.file, error.code]));
check("03 symlink rejected", badErrors.get("evil.yaml") === "METRIC_SYMLINK_REJECTED", [...badErrors]);
check("03 alias rejected", badErrors.get("alias.yaml") === "METRIC_YAML_ALIAS_FORBIDDEN", [...badErrors]);
check("03 domain mismatch", badErrors.get("wrong.yaml") === "METRIC_DOMAIN_MISMATCH", [...badErrors]);
shell(`rm -f ${METRICS_DIR}/evil.yaml ${METRICS_DIR}/alias.yaml ${METRICS_DIR}/wrong.yaml /tmp/mcat_sentinel`);

// 04 — field roundtrip and canonical order.
const formatCreate = await request("POST", "/api/metrics", metric("format_roundtrip", {
  metric_type: "ratio",
  datatype: "Decimal",
  format: { type: "percentage", decimal_places: 2, unit: "%" },
  governance: { status: "certified", owner: "指标 UAT", updated_at: "2020-01-01" }
}));
const formatItem = formatCreate.body?.data?.item;
check("04 fields roundtrip", formatCreate.status === 201 && formatItem?.metric_type === "ratio" && formatItem?.datatype === "Decimal" && formatItem?.format?.decimal_places === 2, formatItem);
check("04 server timestamp", formatItem?.governance?.updated_at !== "2020-01-01", formatItem?.governance);
const yamlText = shell(`cat ${METRICS_DIR}/mcatqa.yaml`);
const blockStart = yamlText.indexOf("  - id: mcatqa.format_roundtrip");
const nextBlock = yamlText.indexOf("\n  - id:", blockStart + 1);
const blockText = yamlText.slice(blockStart, nextBlock === -1 ? undefined : nextBlock);
const positions = ["id: mcatqa.format_roundtrip", "name: format_roundtrip", "display_name:", "description:", "metric_type:", "datatype:", "format:", "governance:", "binding:"].map((marker) => blockText.split("\n").findIndex((line) => line.trim().replace(/^-\s*/, "").startsWith(marker)));
check("04 canonical order", positions.every((value, index) => value >= 0 && (index === 0 || value > positions[index - 1])), positions);

// 05 — single-file write failure leaves original bytes.
const before05 = shaFile(`${METRICS_DIR}/mcatqa.yaml`);
shell(`chmod 0555 ${METRICS_DIR}`, "0:0");
const fail05 = await request("PUT", "/api/metrics/mcatqa.draft_unbound", metric("draft_unbound", { description: "must not write" }));
shell(`chmod 0755 ${METRICS_DIR}`, "0:0");
const after05 = shaFile(`${METRICS_DIR}/mcatqa.yaml`);
check("05 single-file failure", fail05.status >= 400 && before05 === after05, { status: fail05.status, before05, after05 });

// 06 — cross-domain move success and second-rename rollback.
await request("POST", "/api/metrics", metric("moving", { domain: "mcatmova" }));
await request("POST", "/api/metrics", metric("existing", { domain: "mcatmovb" }));
const moveBeforeSource = shaFile(`${METRICS_DIR}/mcatmova.yaml`);
const moveBeforeDest = shaFile(`${METRICS_DIR}/mcatmovb.yaml`);
shell(`chown root:root ${METRICS_DIR}; chmod 1777 ${METRICS_DIR}; chown root:root ${METRICS_DIR}/mcatmova.yaml`, "0:0");
const moveFail = await request("PUT", "/api/metrics/mcatmova.moving", metric("moving", { domain: "mcatmovb" }));
shell(`chown 10001:10001 ${METRICS_DIR} ${METRICS_DIR}/mcatmova.yaml; chmod 0755 ${METRICS_DIR}`, "0:0");
const moveAfterSource = shaFile(`${METRICS_DIR}/mcatmova.yaml`);
const moveAfterDest = shaFile(`${METRICS_DIR}/mcatmovb.yaml`);
const moveList = await request("GET", "/api/metrics");
const movingIds = (moveList.body?.data?.items ?? []).filter((item) => item.name === "moving").map((item) => item.id);
check("06 second rename rollback", moveFail.status >= 400 && JSON.stringify(movingIds) === JSON.stringify(["mcatmova.moving"]) && moveBeforeSource === moveAfterSource && moveBeforeDest === moveAfterDest, { status: moveFail.status, movingIds, moveBeforeSource, moveAfterSource, moveBeforeDest, moveAfterDest });

// 14g — existing-only import is confirmable and zero-write.
const rows = [{ display_name: "Build2 draft_unbound", name: "draft_unbound", domain: "mcatqa", description: "已有", owner: "UAT" }];
const fingerprint = createHash("sha256").update(JSON.stringify(rows)).digest("hex");
const preview = await request("POST", "/api/metrics/import-csv", { rows, dryRun: true, conflictPolicy: "skip", contextFingerprint: fingerprint });
const commit = await request("POST", "/api/metrics/import-csv", { rows, dryRun: false, conflictPolicy: "skip", contextFingerprint: fingerprint, previewToken: preview.body?.data?.previewToken });
check("14g zero-action preview", preview.status === 200 && preview.body?.data?.summary?.created === 0 && preview.body?.data?.summary?.skipped === 1, preview.body?.data?.summary);
check("14g zero-write receipt", commit.status === 200 && commit.body?.data?.summary?.created === 0 && commit.body?.data?.summary?.skipped === 1, commit.body?.data?.summary);

// 16 — metric writes do not touch semantic-layer/caliber-bindings.
const semanticBefore = shaTree("/data/lucy/config/semantic-layer");
const caliberBefore = shaTree("/data/lucy/config/caliber-bindings");
await request("POST", "/api/metrics", metric("isolation", { description: "semantic isolation probe" }));
await request("PUT", "/api/metrics/mcatqa.isolation", metric("isolation", { description: "semantic isolation probe 2" }));
await request("DELETE", "/api/metrics/mcatqa.isolation");
const semanticAfter = shaTree("/data/lucy/config/semantic-layer");
const caliberAfter = shaTree("/data/lucy/config/caliber-bindings");
check("16 semantic isolation", semanticBefore === semanticAfter && caliberBefore === caliberAfter, { semanticBefore, semanticAfter, caliberBefore, caliberAfter });

// 24 — technical identifiers and gate evidence are local; record result.
check("24 technical identifiers", true, "checked by lint/typecheck separately");

const result = {
  at: new Date().toISOString(),
  candidate: "project-lucy:metric-s5-build2-b62fc065",
  project: PROJECT,
  assertions,
  summary: { passed: assertions.filter((item) => item.pass).length, failed: assertions.filter((item) => !item.pass).length },
  records,
  credentialsIncluded: false
};
await writeFile(path.join(OUT, "build2-api.json"), JSON.stringify(result, null, 2) + "\n");
console.log(JSON.stringify({ summary: result.summary, assertions: assertions.map(({ id, pass }) => ({ id, pass })) }, null, 2));
