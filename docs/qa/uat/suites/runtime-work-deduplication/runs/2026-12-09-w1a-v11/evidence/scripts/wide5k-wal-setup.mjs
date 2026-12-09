#!/usr/bin/env node
// target-10k on the WAL stack: the seed writes uat_role_wide_5k into legacy access.yaml,
// which the completed WAL authority never re-imports. Copy that exact role into the WAL
// authority through the product Role API (dryRun, then commit), then read it back.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";

const B = `http://127.0.0.1:${process.env.LUCY_DEMO_WEBUI_HOST_PORT}`;
const C = process.env.UAT_LUCY_CONTAINER;
const cookie = readFileSync("/tmp/w1a-cookie", "utf8");
const ROLE = "uat_role_wide_5k";
const yamlRole = JSON.parse(execFileSync("docker", ["exec", "-w", "/app/webui", C, "node", "-e",
  `const y=require("yaml");const fs=require("fs");const d=y.parse(fs.readFileSync("/data/lucy/webui/config/access.yaml","utf8"));process.stdout.write(JSON.stringify(d.roles?.["${ROLE}"]??null))`],
  { encoding: "utf8", maxBuffer: 64 << 20 }));
if (!yamlRole) throw new Error(`${ROLE} not found in access.yaml`);
const names = (r) => new Set((r?.allow?.tableSelectors ?? []).flatMap((s) => s.names ?? []));
const yamlNames = names(yamlRole);

async function req(method, url, body) {
  const t = Date.now();
  const r = await fetch(B + url, { method, headers: { cookie, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  return { status: r.status, ms: Date.now() - t, j };
}
const out = { role: ROLE, yamlNames: yamlNames.size, steps: [] };
const existing = await req("GET", `/api/admin/roles/${ROLE}`);
out.steps.push({ step: "get-before", status: existing.status, ms: existing.ms });
if (existing.status === 404) {
  const rowTables = (yamlRole.allow?.tableSelectors ?? [])
    .filter((s) => s.row_access === "scoped" || s.row_policy !== undefined)
    .flatMap((s) => (s.names ?? []).map((name) => ({ connection: s.connection, schema: s.schema, name })));
  const body = { roleId: ROLE, role: yamlRole };
  if (rowTables.length > 0) {
    const preview = await req("POST", "/api/admin/roles/preview-row-policy", { roleId: ROLE, role: yamlRole, tables: rowTables, operation: "role.create", confirmationOnly: true });
    out.steps.push({ step: "row-policy-preview", tables: rowTables.length, status: preview.status, ms: preview.ms, ok: preview.j.ok, error: preview.j.error?.code, hasConfirmation: Boolean(preview.j.data?.confirmation) });
    if (preview.j.data?.confirmation) body.rowPolicyConfirmation = preview.j.data.confirmation;
  }
  const dry = await req("POST", "/api/admin/roles", { ...body, dryRun: true });
  const d = dry.j.data ?? {};
  const commitBody = { ...body, dryRun: false, operationId: randomUUID() };
  for (const k of ["previewToken", "baseObjectVersion"]) if (d[k]) commitBody[k] = d[k];
  if (d.gate?.previewToken) commitBody.previewToken = d.gate.previewToken;
  const commit = await req("POST", "/api/admin/roles", commitBody);
  const c = commit.j.data ?? {};
  out.steps.push({ step: "dryRun", status: dry.status, ms: dry.ms, error: dry.j.error?.code },
    { step: "commit", status: commit.status, ms: commit.ms, error: commit.j.error?.code, message: commit.j.error?.message?.slice(0, 200), persisted: c.persisted, runtimeAck: c.runtimeAck, policyRev: c.policyRev });
}
const after = await req("GET", `/api/admin/roles/${ROLE}`);
const walRole = after.j.data?.role ?? after.j.data;
const walNames = names(walRole);
out.steps.push({ step: "get-after", status: after.status, ms: after.ms });
out.walNames = walNames.size;
out.sameNames = walNames.size === yamlNames.size && [...yamlNames].every((n) => walNames.has(n));
writeFileSync(new URL("./wide5k-wal-setup.json", import.meta.url), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 1));
