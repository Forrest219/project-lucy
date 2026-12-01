/**
 * RSR-02 子臂 B：在 durable intent 已登记后、提交前做有界扣留。
 * 默认关闭 — 仅在 LUCY_OPS_STEP_UAT=1 的隔离栈上 POST 一次，消费于下一次 role_patch／row_policy_update。
 *
 * 用法：
 *   node docs/qa/uat/suites/role-save-resilience/runs/injectors/rsr02-role-save-hold.mjs [holdMs]
 * 或进程级（每次写均扣留，上限 30s）：
 *   LUCY_RSR02_PRE_COMMIT_HOLD_MS=8000
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(fileURLToPath(import.meta.url), "../../../../../../..");
const { WEB, SECRET_DIR } = await import(path.join(ROOT, "scripts/uat/role-save-resilience-stack.mjs"));

const holdMs = Number(process.argv[2] ?? 8_000);
if (!Number.isInteger(holdMs) || holdMs < 0 || holdMs > 30_000) {
  console.error("holdMs must be an integer 0–30000");
  process.exit(2);
}

const cred = JSON.parse(readFileSync(path.join(SECRET_DIR, "admin.json"), "utf8"));
const login = await fetch(`${WEB}/api/auth/login`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(cred)
});
const cookie = (login.headers?.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
const arm = await fetch(`${WEB}/api/admin/ops-step-uat/role-save-hold`, {
  method: "POST",
  headers: { cookie, "content-type": "application/json" },
  body: JSON.stringify({ holdMs })
});
console.log("arm status:", arm.status, await arm.text());
console.log("Next role save with changeType role_patch will pause", holdMs, "ms after intent, before commit.");