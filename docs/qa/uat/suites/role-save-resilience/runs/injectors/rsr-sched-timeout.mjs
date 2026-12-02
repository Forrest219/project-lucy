// 臂 1b：两次 6.5s 事件循环阻塞（> 5s 探针预算），间隔 25s。
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(fileURLToPath(import.meta.url), "../../../../../../..");
const { WEB, SECRET_DIR } = await import(path.join(ROOT, "scripts/uat/role-save-resilience-stack.mjs"));
const cred = JSON.parse(readFileSync(path.join(SECRET_DIR, "admin.json"), "utf8"));
const login = await fetch(`${WEB}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(cred) });
const cookie = (login.headers?.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
const inject = async (holdMs) => (await fetch(`${WEB}/api/admin/ops-step-uat/sync-section`, { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ holdMs }) })).status;
console.log("block#1:", await inject(6500));
await new Promise(r => setTimeout(r, 25000));
console.log("block#2:", await inject(6500));
await new Promise(r => setTimeout(r, 12000));
const status = await (await fetch(`${WEB}/api/admin/mcp-runtime/status`, { headers: { cookie } })).json();
console.log("execution status:", JSON.stringify(status?.data?.execution ?? status).slice(0, 400));
