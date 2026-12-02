// RSR-03 臂 2'（核验扣留正确性）+ 臂 3（构建扣留→build_wait_timeout→释放后有界复用）。
import { readFileSync, appendFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(fileURLToPath(import.meta.url), "../../../../../../..");
const { WEB, SECRET_DIR } = await import(path.join(ROOT, "scripts/uat/role-save-resilience-stack.mjs"));
const cred = JSON.parse(readFileSync(path.join(SECRET_DIR, "admin.json"), "utf8"));
const login = await fetch(`${WEB}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(cred) });
const cookie = (login.headers?.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
const dir = path.join(ROOT, "docs/qa/uat/suites/role-save-resilience/runs/20261130-rsrr03b-verifybuild-holds");
mkdirSync(dir, { recursive: true });
const out = path.join(dir, "observations.jsonl");
const log = (o) => { appendFileSync(out, JSON.stringify(o) + "\n"); console.log(JSON.stringify(o)); };
const setHolds = async (holds) => (await fetch(`${WEB}/api/admin/ops-step-uat/display-hold`, { method: holds ? "POST" : "DELETE", headers: { cookie, "content-type": "application/json" }, body: holds ? JSON.stringify({ holds }) : undefined })).status;
const readRoles = async (label) => {
  const t0 = performance.now();
  const res = await fetch(`${WEB}/api/admin/roles`, { headers: { cookie }, signal: AbortSignal.timeout(30000) });
  log({ kind: label, ms: Math.round(performance.now() - t0), status: res.status, state: res.headers.get("x-lucy-display-state") ?? "fresh", reason: res.headers.get("x-lucy-busy-reason") ?? res.headers.get("x-lucy-display-reason") ?? undefined, ageMs: res.headers.get("x-lucy-display-age-ms") ?? undefined, prolonged: res.headers.get("x-lucy-display-prolonged") ?? undefined, hasBody: (await res.text()).length > 100 });
};

log({ event: "arm2p-start" });
await setHolds([{ kind: "metadata", holdMs: 60000 }, { kind: "digest", holdMs: 60000 }]);
await readRoles("arm2p-during-hold-1");
await readRoles("arm2p-during-hold-2");
await new Promise(r => setTimeout(r, 5000));
await readRoles("arm2p-during-hold-3");
await setHolds(null);
log({ event: "arm2p-released" });
await readRoles("arm2p-after-release");
await new Promise(r => setTimeout(r, 5000));
await readRoles("arm2p-converged");

log({ event: "arm3-start-build-hold" });
await setHolds([{ kind: "build", holdMs: 60000 }]);
// 触发一次真实变更使 roles 需要新构建：PATCH 描述（工具外字段，无行为影响）。
const cur = await (await fetch(`${WEB}/api/admin/roles/rsr_role_edited`, { headers: { cookie } })).json();
const patchRes = await fetch(`${WEB}/api/admin/roles/rsr_role_edited`, { method: "PATCH", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ dryRun: false, patch: { description: `RSR-03 arm3 触达 ${Date.now()}` } }) });
log({ event: "role-patched", status: patchRes.status });
await readRoles("arm3-during-build-hold-1");
await readRoles("arm3-during-build-hold-2");
await setHolds(null);
log({ event: "arm3-released" });
await readRoles("arm3-after-release-1");
await new Promise(r => setTimeout(r, 8000));
await readRoles("arm3-after-release-2");
log({ event: "done" });
