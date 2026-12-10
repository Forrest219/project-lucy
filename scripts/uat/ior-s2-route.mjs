#!/usr/bin/env node
/**
 * REQ-0219 fixture S2 路由助手（只用于隔离栈 `lucy-ior-uat`）。
 *
 * 机制：不改 Lucy 的全局上游。容器需 `LUCY_AUDIT_TEST_FAULTS=1`（见 deploy/compose/docker-compose.ior-uat.yml），
 * 管理端 `PUT /api/admin/audit/test-faults` 的 `upstreamRoute {host,port,calls}` 只把「接下来 N 次上游 tools/call」
 * 发到本机 mock（scripts/uat/ior-mock-upstream.mjs，默认 host:18991），其余请求（含 ④ 的真实查询）仍走 KTX。
 * 套件 runner 在 `IOR_S2_ROUTED=1` 时自己逐模式起 mock、逐次挂接并清除；本脚本用于预检与手工探测。
 *
 *   check   预检：容器含 ior 且非 lucy-demo*、环境有故障开关、故障路由可用、容器内能连到本机 mock 端口
 *           （临时起一个 mock 验证 host.docker.internal 可达）。通过则打印要导出的环境变量。
 *   env     只打印环境变量（IOR_S2_ROUTED=1 IOR_S2_ROUTE_HOST=… IOR_MOCK_PORT=…）。
 *   arm     登录管理端并挂接路由：--calls N（默认 1）。供手工 `lucy_query` 命中本机 mock。
 *   disarm  清除故障配置（含路由）。
 *
 * 目标：UAT_LUCY_CONTAINER（默认 lucy-ior-uat-lucy-1）、LUCY_WEBUI（默认 http://127.0.0.1:55186）、
 *       LUCY_ADMIN_ID／LUCY_ADMIN_PASSWORD；IOR_MOCK_PORT（18991）、IOR_S2_ROUTE_HOST（host.docker.internal）。
 */
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { adminFetch, adminLogin, FAULTS_ROUTE } from "./ior-lib.mjs";
import { createMockUpstream } from "./ior-mock-upstream.mjs";

export function s2RouteConfig(env = process.env) {
  return {
    container: env.UAT_LUCY_CONTAINER || "lucy-ior-uat-lucy-1",
    webui: env.LUCY_WEBUI || "http://127.0.0.1:55186",
    adminId: env.LUCY_ADMIN_ID || "",
    adminPassword: env.LUCY_ADMIN_PASSWORD || "",
    routeHost: env.IOR_S2_ROUTE_HOST || "host.docker.internal",
    mockPort: Number(env.IOR_MOCK_PORT || 18991)
  };
}

/** 隔离栈守卫：名称须含 ior，且拒绝 lucy-demo*。 */
export function isolationError(container) {
  if (!/ior/i.test(container)) return `目标容器 ${container} 名称不含 ior，拒绝（仅隔离栈）`;
  if (/^lucy-demo/.test(container)) return `目标容器 ${container} 是 demo 栈，拒绝`;
  return null;
}

export function envLines(cfg) {
  return [`export IOR_S2_ROUTED=1`, `export IOR_S2_ROUTE_HOST=${cfg.routeHost}`, `export IOR_MOCK_PORT=${cfg.mockPort}`];
}

const dockerExec = (container, args) => execFileSync("docker", ["exec", container, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

async function check(cfg) {
  const problems = [];
  const guard = isolationError(cfg.container);
  if (guard) return { ok: false, problems: [guard] };
  let switchOn = "";
  try { switchOn = dockerExec(cfg.container, ["printenv", "LUCY_AUDIT_TEST_FAULTS"]).trim(); } catch { /* 未设置 */ }
  if (switchOn !== "1") problems.push("容器未设置 LUCY_AUDIT_TEST_FAULTS=1（叠加 deploy/compose/docker-compose.ior-uat.yml 重建 lucy 服务）");
  const login = await adminLogin(cfg.webui, cfg.adminId, cfg.adminPassword);
  if (!login.ok) problems.push(`管理端登录失败：${login.reason}`);
  else {
    const probe = await adminFetch(cfg.webui, login.cookie, FAULTS_ROUTE);
    if (probe.status !== 200) problems.push(`故障路由不可用：HTTP ${probe.status}`);
  }
  const mock = createMockUpstream({ mode: "error-body", suffix: "precheck" });
  try {
    await new Promise((resolve, reject) => { mock.server.once("error", reject); mock.server.listen(cfg.mockPort, "0.0.0.0", resolve); });
    try {
      const out = dockerExec(cfg.container, ["node", "-e", `fetch("http://${cfg.routeHost}:${cfg.mockPort}/__ior/health").then(r=>r.text()).then(t=>console.log(t)).catch(e=>{console.error(String(e));process.exit(2)})`]);
      if (!out.includes("precheck")) problems.push(`容器内访问 ${cfg.routeHost}:${cfg.mockPort} 未得到 mock 响应`);
    } catch (error) {
      problems.push(`容器内无法连到 ${cfg.routeHost}:${cfg.mockPort}：${String(error.stderr || error.message).trim().slice(0, 160)}`);
    }
  } catch (error) {
    problems.push(`本机无法监听 ${cfg.mockPort}：${error.message}`);
  } finally {
    await new Promise((resolve) => mock.server.close(resolve));
  }
  return { ok: problems.length === 0, problems };
}

async function withAdmin(cfg, fn) {
  const login = await adminLogin(cfg.webui, cfg.adminId, cfg.adminPassword);
  if (!login.ok) throw new Error(`管理端登录失败：${login.reason}（LUCY_ADMIN_ID／LUCY_ADMIN_PASSWORD）`);
  return fn(login.cookie);
}

export async function main(argv = process.argv.slice(2), env = process.env) {
  const cfg = s2RouteConfig(env);
  const [command, ...rest] = argv;
  if (command === "env") { console.log(envLines(cfg).join("\n")); return 0; }
  const guard = isolationError(cfg.container);
  if (guard) { console.error(guard); return 2; }
  if (command === "check") {
    const result = await check(cfg);
    console.log(JSON.stringify({ command, container: cfg.container, ...result }));
    if (result.ok) console.log(envLines(cfg).join("\n"));
    return result.ok ? 0 : 1;
  }
  if (command === "arm") {
    const index = rest.indexOf("--calls");
    const calls = index >= 0 ? Number(rest[index + 1]) : 1;
    if (!Number.isInteger(calls) || calls <= 0) { console.error("--calls 须为正整数"); return 2; }
    const res = await withAdmin(cfg, (cookie) => adminFetch(cfg.webui, cookie, FAULTS_ROUTE, { method: "PUT", body: { upstreamRoute: { host: cfg.routeHost, port: cfg.mockPort, calls } } }));
    console.log(JSON.stringify({ command, status: res.status, config: res.json?.config }));
    return res.status === 200 && res.json?.config?.upstreamRoute ? 0 : 1;
  }
  if (command === "disarm") {
    const res = await withAdmin(cfg, (cookie) => adminFetch(cfg.webui, cookie, FAULTS_ROUTE, { method: "DELETE" }));
    console.log(JSON.stringify({ command, status: res.status }));
    return res.status === 200 ? 0 : 1;
  }
  console.error("用法：node scripts/uat/ior-s2-route.mjs <check|env|arm [--calls N]|disarm>");
  return 2;
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  main().then((code) => process.exit(code), (error) => { console.error(error.message); process.exit(1); });
}
