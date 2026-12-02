// 臂 1c：高占空比阻塞（4.5s 阻塞 / 0.4s 间隙 × 8 ≈ 39s）让在途执行探针持续饥饿至 5s 超时。
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(fileURLToPath(import.meta.url), "../../../../../../..");
const { WEB, SECRET_DIR } = await import(path.join(ROOT, "scripts/uat/role-save-resilience-stack.mjs"));
const cred = JSON.parse(readFileSync(path.join(SECRET_DIR, "admin.json"), "utf8"));
const login = await fetch(`${WEB}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(cred) });
const cookie = (login.headers?.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
const log = [];
for (let i = 0; i < 8; i += 1) {
  const at = Date.now();
  const s1 = await fetch(`${WEB}/api/admin/ops-step-uat/sync-section`, { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ holdMs: 4500 }) }).then(r => r.status).catch(e => `E:${String(e?.cause?.code ?? e).slice(0, 30)}`);
  log.push({ i, at: at % 100000, hold: 4500, res: s1 });
  await new Promise(r => setTimeout(r, 400));
}
console.log(JSON.stringify(log.slice(0, 3)), "...");
await new Promise(r => setTimeout(r, 20000));
const status = await (await fetch(`${WEB}/api/admin/mcp-runtime/status`, { headers: { cookie } })).json();
console.log("execution:", JSON.stringify({ status: status?.data?.execution?.status, lastCheckedAt: status?.data?.execution?.lastCheckedAt, lastError: status?.data?.execution?.lastError }).slice(0, 300));
