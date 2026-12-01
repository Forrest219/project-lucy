import { readFileSync, appendFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(fileURLToPath(import.meta.url), "../../../../../../..");
const { WEB, SECRET_DIR } = await import(path.join(ROOT, "scripts/uat/role-save-resilience-stack.mjs"));
const cred = JSON.parse(readFileSync(path.join(SECRET_DIR, "admin.json"), "utf8"));
const login = await fetch(`${WEB}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(cred) });
const cookie = (login.headers?.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
const out = path.join(ROOT, "docs/qa/uat/suites/role-save-resilience/runs/20261130-rsrr03b-verifybuild-holds/observations.jsonl");
const log = (o) => { appendFileSync(out, JSON.stringify(o) + "\n"); console.log(JSON.stringify(o)); };
for (let i = 0; i < 6; i += 1) {
  const t0 = performance.now();
  const res = await fetch(`${WEB}/api/admin/roles`, { headers: { cookie }, signal: AbortSignal.timeout(30000) });
  log({ kind: `arm3-recover-${i}`, ms: Math.round(performance.now() - t0), status: res.status, state: res.headers.get("x-lucy-display-state") ?? "fresh", reason: res.headers.get("x-lucy-busy-reason") ?? undefined, hasBody: (await res.text()).length > 100 });
  if (res.headers.get("x-lucy-display-state") === null) break;
  await new Promise(r => setTimeout(r, 12000));
}
