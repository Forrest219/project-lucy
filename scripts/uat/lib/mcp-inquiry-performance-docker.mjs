/**
 * mcp-inquiry-performance-docker.mjs — P1-78 Task 5 隔离 Docker 栈编排。
 *
 * 复用 `deploy/compose/docker-compose.demo.yml`（同一镜像与初始化 bind），以
 * 独立 compose 项目名获得专用网络与卷；端口经 demo compose 既有环境变量
 * 覆盖，避免与本机 demo 栈冲突。清理使用 `down -v` 删除专用卷。
 *
 * 容器名遵循 compose v2 默认规则 `<project>-<service>-1`，与既有 UAT seed
 * 脚本的 `UAT_LUCY_CONTAINER`／`UAT_DEMO_DB_CONTAINER` 约定对接。
 */
import { execFileSync } from "node:child_process";

const COMPOSE_FILE = new URL("../../../deploy/compose/docker-compose.demo.yml", import.meta.url).pathname;
/** 并发舱壁扩容 override（裁定 B：隔离栈部署配置，不改产品默认）。 */
const CAPACITY_OVERRIDE = new URL("mcp-inquiry-performance-capacity-override.yml", import.meta.url).pathname;

export const DEFAULT_STACK = {
  project: "lucy-mip-uat",
  webuiPort: 55276,
  proxyPort: 57981,
  mysqlPort: 54306,
};

function composeEnv(stack) {
  return {
    ...process.env,
    LUCY_DEMO_WEBUI_HOST_PORT: String(stack.webuiPort),
    LUCY_DEMO_PROXY_HOST_PORT: String(stack.proxyPort),
    LUCY_DEMO_MYSQL_HOST_PORT: String(stack.mysqlPort),
    LUCY_PUBLIC_MCP_URL: `http://127.0.0.1:${stack.proxyPort}/mcp`,
    // 委托人 2026-11-26 裁定 B（隔离栈部署配置扩容，不改产品代码）：20／50 路
    // 并发档要求真实在途，产品默认舱壁（token 4／connection 16／global 24）
    // 会把超发按设计拒绝。仅本隔离栈生效；判定口径不变，demo 栈不受影响。
    LUCY_QUERY_MAX_INFLIGHT: String(process.env.MIP_CAPACITY_TOKEN ?? 50),
    LUCY_MCP_AGENT_MAX_INFLIGHT: String(process.env.MIP_CAPACITY_AGENT ?? 50),
    LUCY_MCP_CONNECTION_MAX_INFLIGHT: String(process.env.MIP_CAPACITY_CONNECTION ?? 50),
    LUCY_MCP_GLOBAL_MAX_INFLIGHT: String(process.env.MIP_CAPACITY_GLOBAL ?? 64),
  };
}

function compose(stack, args, opts = {}) {
  return execFileSync("docker", ["compose", "-p", stack.project, "-f", COMPOSE_FILE, "-f", CAPACITY_OVERRIDE, ...args], {
    stdio: opts.capture ? ["pipe", "pipe", "pipe"] : "inherit",
    env: composeEnv(stack),
    timeout: opts.timeoutMs ?? 600_000,
    ...(opts.capture ? {} : {}),
  });
}

export function lucyContainer(stack) {
  return `${stack.project}-lucy-1`;
}

export function dbContainer(stack) {
  return `${stack.project}-demo-db-1`;
}

export function seedEnv(stack, extra = {}) {
  return {
    ...process.env,
    UAT_LUCY_CONTAINER: lucyContainer(stack),
    UAT_DEMO_DB_CONTAINER: dbContainer(stack),
    COMPOSE_PROJECT_NAME: stack.project,
    LUCY_DEMO_WEBUI_HOST_PORT: String(stack.webuiPort),
    LUCY_DEMO_PROXY_HOST_PORT: String(stack.proxyPort),
    LUCY_PUBLIC_MCP_URL: `http://127.0.0.1:${stack.proxyPort}/mcp`,
    ...extra,
  };
}

export function stackRunning(stack) {
  try {
    const out = execFileSync(
      "docker",
      ["compose", "-p", stack.project, "-f", COMPOSE_FILE, "ps", "--format", "json", "lucy"],
      { stdio: ["pipe", "pipe", "pipe"], env: composeEnv(stack), timeout: 60_000 },
    ).toString();
    const lines = out.trim().split("\n").filter(Boolean);
    for (const line of lines) {
      try {
        const ps = JSON.parse(line);
        if (ps.State === "running" || ps.Status?.includes("Up")) return true;
      } catch { /* ignore parse noise */ }
    }
    return false;
  } catch {
    return false;
  }
}

export function startStack(stack, log = () => {}) {
  log(`[mip-docker] 启动隔离栈 ${stack.project}（webui:${stack.webuiPort} proxy:${stack.proxyPort} mysql:${stack.mysqlPort}）`);
  compose(stack, ["up", "-d", "demo-db", "lucy"]);
}

async function probeHealth(url, timeoutMs) {
  const controller = new AbortController();
  // AbortSignal.timeout uses an unref'ed timer. During cold start there may be
  // no other active handle to keep the CLI alive until the probe settles.
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => {
      resolve("probe timeout");
      controller.abort();
    }, timeoutMs);
  });
  async function check() {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      await res.body?.cancel();
      return `HTTP ${res.status}`;
    }
    const body = await res.json();
    return body?.data?.ktxRuntime?.ready === true ? "ready" : "runtime not ready";
  }
  try {
    return await Promise.race([check(), timeout]);
  } catch {
    return "request or JSON error";
  } finally {
    clearTimeout(timer);
  }
}

/** 等待 WebUI /api/health 明确报告执行层 ready=true。 */
export async function waitHealthy(stack, { timeoutMs = 300_000, pollIntervalMs = 3000, log = () => {} } = {}) {
  const url = `http://127.0.0.1:${stack.webuiPort}/api/health`;
  const deadline = performance.now() + timeoutMs;
  let last = "no attempt";
  while (performance.now() < deadline) {
    last = await probeHealth(url, Math.min(5000, Math.ceil(deadline - performance.now())));
    const remaining = deadline - performance.now();
    if (remaining <= 0) break;
    if (last === "ready") {
      log(`[mip-docker] 健康检查通过 ${url}`);
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, Math.min(pollIntervalMs, Math.ceil(remaining))));
  }
  throw new Error(`隔离栈健康检查超时：${url} (${last})`);
}

/** down -v：删除专用网络与卷（夹具随卷销毁）。 */
export function stopStack(stack, log = () => {}) {
  log(`[mip-docker] 清理隔离栈 ${stack.project}（down -v）`);
  compose(stack, ["down", "-v", "--remove-orphans"]);
}
