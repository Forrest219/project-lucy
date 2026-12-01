// RSR-03 臂 1 注入器：每 5s 注入一次 2.5s 事件循环阻塞（Atomics.wait），持续 120s。
// 由容器外调度器按绝对时钟触发，单次暂停 ≤3s，结束时无条件停止（无需清理进程内状态）。
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(fileURLToPath(import.meta.url), "../../../../../../..");
const { WEB, SECRET_DIR } = await import(path.join(ROOT, "scripts/uat/role-save-resilience-stack.mjs"));
const cred = JSON.parse(readFileSync(path.join(SECRET_DIR, "admin.json"), "utf8"));
const login = await fetch(`${WEB}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(cred) });
const cookie = (login.headers?.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
const HOLD_MS = 2500, EVERY_MS = 5000, DURATION_MS = 120_000;
const started = Date.now();
let fired = 0;
const log = [];
while (Date.now() - started < DURATION_MS) {
  const at = Date.now() - started;
  const res = await fetch(`${WEB}/api/admin/ops-step-uat/sync-section`, { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ holdMs: HOLD_MS }) }).then(r => r.status).catch(e => `ERR:${String(e?.cause?.code ?? e).slice(0,40)}`);
  log.push({ at, holdMs: HOLD_MS, res });
  fired += 1;
  await new Promise(r => setTimeout(r, EVERY_MS));
}
console.log(JSON.stringify({ fired, window: `${DURATION_MS / 1000}s`, log: log.slice(0, 5).concat(["..."]) }));
