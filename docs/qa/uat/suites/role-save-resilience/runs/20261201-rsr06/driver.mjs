// RSR-06 驱动（候选栈）— 进程更替后回查。
// 步骤：① display-hold 扣留制造已归因降级＋自愈事件（记录请求/操作 ID）② 读取因果诊断（当前 processRunId）
// ③ 击杀主 Node 进程（监督路径进程更替，卷保留）④ 按旧 processRunId 回查诊断（原因/阶段/来源/顺序/限量/脱敏）
// ⑤ 限量边界 ⑥ 非管理员拒绝。
// 用法：node runs/20261201-rsr06/driver.mjs <outDir>
import { mkdirSync, readFileSync, appendFileSync } from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const WEB = process.env.RSR_WEB ?? "http://127.0.0.1:55396";
const SECRET_DIR = process.env.RSR_SECRET_DIR ?? "/private/tmp/lucy-rsr-private";
const CONTAINER = process.env.RSR_CONTAINER ?? "lucy-rsr-uat-lucy-1";
const outDir = process.argv[2] ?? path.join("docs/qa/uat/suites/role-save-resilience/runs/20261201-rsr06");
mkdirSync(outDir, { recursive: true });
const log = (o) => { appendFileSync(path.join(outDir, "observations.jsonl"), JSON.stringify({ at: new Date().toISOString(), ...o }) + "\n"); console.log(JSON.stringify(o).slice(0, 420)); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const cred = JSON.parse(readFileSync(path.join(SECRET_DIR, "admin.json"), "utf8"));
const tokens = JSON.parse(readFileSync(path.join(SECRET_DIR, "rsr-tokens.json"), "utf8"));
let cookie = "";
async function api(p, m = "GET", body, opts = {}) {
  const res = await fetch(`${WEB}${p}`, { method: m, headers: { cookie, ...(opts.headers ?? {}), ...(body === undefined ? {} : { "content-type": "application/json" }) }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(60000) });
  if (res.status === 401 && !opts.noRelogin) {
    const l = await fetch(`${WEB}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(cred) });
    cookie = (l.headers?.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
    return api(p, m, body, { ...opts, noRelogin: true });
  }
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = undefined; }
  return { status: res.status, json, headers: res.headers, textHead: text.slice(0, 250), text };
}

// ① 制造已归因降级事件
const hold = await api("/api/admin/ops-step-uat/display-hold", "POST", { holds: [{ kind: "metadata", holdMs: 60000 }, { kind: "digest", holdMs: 60000 }] });
log({ step: "hold-armed", status: hold.status });
await sleep(1000);
const degraded = await api("/api/admin/roles");
log({ step: "degraded-read", status: degraded.status, state: degraded.headers.get("x-lucy-display-state"), reason: degraded.headers.get("x-lucy-display-reason") ?? degraded.headers.get("x-lucy-busy-reason") });
await sleep(3000);
await api("/api/admin/ops-step-uat/display-hold", "DELETE");
log({ step: "hold-released" });

// ② 读取当前因果诊断（当前 processRunId）
const diag1 = await api("/api/admin/diagnostics/causal?limit=10");
const events1 = diag1.json?.data?.entries ?? diag1.json?.data ?? [];
const runIds = [...new Set(events1.map((e) => e.processRunId).filter(Boolean))];
log({ step: "diag-before-restart", status: diag1.status, n: Array.isArray(events1) ? events1.length : null, processRunIds: runIds, sample: Array.isArray(events1) && events1[0] ? JSON.stringify(events1[0]).slice(0, 300) : diag1.textHead });
const oldRunId = runIds[0];

// ③ 进程更替（杀主 Node，监督路径拉起；诊断卷保留）
const mainPid = execFileSync("docker", ["exec", CONTAINER, "sh", "-c",
  `for p in /proc/[0-9]*; do cmd=$(tr "\\0" " " < $p/cmdline 2>/dev/null); case "$cmd" in *webui/dist*server*|*tsx*watch*|*node*server/index*) echo "\${p##*/}";; esac; done | head -1`], { timeout: 10000, encoding: "utf8" }).trim() || "1";
log({ step: "kill-main-node", pid: mainPid });
try { execFileSync("docker", ["exec", CONTAINER, "sh", "-c", `kill -9 ${mainPid} 2>/dev/null; true`], { timeout: 10000 }); } catch {}
// 等待恢复健康
let healthy = false;
for (let i = 0; i < 40; i++) {
  await sleep(3000);
  try {
    const h = await fetch(`${WEB}/api/health`, { signal: AbortSignal.timeout(3000) });
    if (h.ok) { const b = await h.json(); if (b?.ok && b?.data?.status === "ok") { healthy = true; break; } }
  } catch {}
}
log({ step: "process-replacement", healthy });
await sleep(5000);

// ④ 按旧 processRunId 回查
const diag2 = await api(`/api/admin/diagnostics/causal?limit=30`);
const events2 = diag2.json?.data?.entries ?? diag2.json?.data ?? [];
const newRunIds = [...new Set(events2.map((e) => e.processRunId).filter(Boolean))];
const oldEvents = oldRunId ? events2.filter((e) => e.processRunId === oldRunId) : [];
const hasTokenOrSql = JSON.stringify(events2).match(/Bearer |sk-|SELECT .{0,40}FROM|lucy-demo-agent-token/i);
log({
  step: "diag-after-restart", status: diag2.status, total: Array.isArray(events2) ? events2.length : null,
  processRunIds: newRunIds, oldRunIdStillQueryable: oldEvents.length > 0, oldEventCount: oldEvents.length,
  oldEventSample: oldEvents[0] ? JSON.stringify(oldEvents[0]).slice(0, 350) : null,
  sanitizationCheck: hasTokenOrSql ? `SUSPECT:${hasTokenOrSql[0].slice(0, 30)}` : "clean",
  orderedByTime: Array.isArray(events2) && events2.length >= 2 ? String(events2[0].tsMs ?? events2[0].ts) >= String(events2[events2.length - 1].tsMs ?? events2[events2.length - 1].ts) : null
});

// ⑤ 限量边界
const lim5 = await api("/api/admin/diagnostics/causal?limit=5");
const ev5 = lim5.json?.data?.entries ?? lim5.json?.data ?? [];
log({ step: "limit-bound", requested: 5, returned: Array.isArray(ev5) ? ev5.length : null });

// ⑥ 非管理员拒绝
const neg = await fetch(`${WEB}/api/admin/diagnostics/causal?limit=5`, { headers: { authorization: `Bearer ${tokens["rsr_negative.main"]}` } });
log({ step: "non-admin-denied", status: neg.status, head: (await neg.text()).slice(0, 150) });
console.log("DONE", outDir);
