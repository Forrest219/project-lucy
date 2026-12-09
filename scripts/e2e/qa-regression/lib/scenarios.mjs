// 实例状态场景（会改动被测 Lucy 实例！）：重启容器、把基线发布置为「未确认」、reindex 恢复。
// 安全闸：必须显式 --allow-lab-mutation；profile.lab.isolated 必须为 true；MCP 地址必须是本机回环；
// 注入类场景无论成败，收尾都会 reindex 恢复。只对一次性隔离实例使用，永远不要对共享/客户实例使用。
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

export function assertMutationAllowed({ allow, profile, mcpUrl }) {
  if (!allow) throw new Error("该场景会改动被测实例：需显式传 --allow-lab-mutation");
  if (profile.lab?.isolated !== true) throw new Error("profile.lab.isolated 不是 true：拒绝改动实例");
  const host = new URL(mcpUrl).hostname;
  if (!["127.0.0.1", "localhost", "::1"].includes(host)) throw new Error(`MCP 地址 ${host} 不是本机回环：拒绝改动实例`);
  if (!profile.lab?.container) throw new Error("profile.lab.container 未配置");
}

const sh = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: "utf8", ...opts }).trim();

export function restartContainer(lab, waitSec = 120) {
  spawnSync("docker", ["restart", lab.container], { stdio: "ignore" });
  const t0 = Date.now();
  while (Date.now() - t0 < waitSec * 1000) {
    const h = spawnSync("docker", ["inspect", "-f", "{{.State.Health.Status}}", lab.container], { encoding: "utf8" }).stdout.trim();
    if (h === "healthy") return true;
    spawnSync("sleep", ["3"]);
  }
  return false;
}

/** 模拟「reindex 中途被打断」：把当前基线发布记录的 semanticExecutionStatus 写成 unconfirmed。 */
export function injectUnconfirmed(lab) {
  const dir = lab.stateDir ?? "/data/lucy/.ktx-ui/";
  const js = `const fs=require("fs");const d=${JSON.stringify(dir.endsWith("/") ? dir : `${dir}/`)};` +
    `const b=JSON.parse(fs.readFileSync(d+"publish-workbench/baseline.json","utf8"));` +
    `const r=JSON.parse(fs.readFileSync(d+"semantic-asset-releases.json","utf8"));` +
    `const x=r.records.find(v=>v.id===b.releaseId);if(!x)throw new Error("baseline release record not found");` +
    `x.semanticExecutionStatus="unconfirmed";fs.writeFileSync(d+"semantic-asset-releases.json",JSON.stringify(r,null,2));console.log("injected")`;
  return sh("docker", ["exec", lab.container, "node", "-e", js]);
}

function readLogin(file) {
  const m = new Map();
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const x = line.trim().match(/^([^：:]+)[：:]\s*(.*)$/);
    if (x) m.set(x[1].trim(), x[2].trim());
  }
  return { adminId: m.get("adminId"), password: m.get("password") };
}

/** 登录 WebUI 管理端并触发「同步索引并生效」。凭据文件格式：adminId: xxx / password: xxx（0600，不入库）。 */
export async function reindex({ webuiUrl, adminFile }) {
  const { adminId, password } = readLogin(adminFile);
  if (!adminId || !password) throw new Error("管理员凭据文件缺 adminId/password");
  const login = await fetch(`${webuiUrl}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ adminId, password }) });
  const cookie = (login.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
  if (!login.ok || !cookie) throw new Error(`管理端登录失败 HTTP ${login.status}`);
  const res = await fetch(`${webuiUrl}/api/semantic-assets/reindex`, { method: "POST", headers: { "content-type": "application/json", cookie }, body: "{}" });
  if (!res.ok) throw new Error(`reindex HTTP ${res.status}`);
  return res.status;
}
