import {
  buildPolicySnapshotFingerprint,
  persistPolicySnapshot
} from "./policy-snapshot.js";

/**
 * REQ-0133 §2.1 Phase A — 非活跃 Agent 懒编译（单飞有界等待）与半热态观测。
 *
 * 单向依赖：本模块静态依赖 `policy-snapshot.js`；对 `acl.js` 与
 * `admin/audit.js` 只做调用点动态导入，避免静态初始化环。
 */

/** SC-01 冻结口径：启动优先编译最近活跃的前 20% Agent。 */
export const DEFAULT_ACTIVE_WARM_RATIO = 0.2;

/** MCP 首请求单飞有界等待默认预算（Spec 冻结 2–5s 区间，取 3s）。 */
export const DEFAULT_LAZY_COMPILE_TIMEOUT_MS = 3000;

export interface PolicyCompilationStatus {
  totalAgents: number;
  compiledAgents: number;
  lazyPending: number;
}

let totalAgents = 0;
let warmupGeneration = 0;
const pendingAgents = new Set<string>();
const inFlight = new Map<string, Promise<boolean>>();
/** REQ-0143 — policy_runtime_preparing applies only after the HTTP listener is up. */
let webuiListeningForPolicy = false;

type CompileAgentOutcome = "compiled" | "unknown_agent";

type CompileAgentImpl = (agentId: string) => Promise<CompileAgentOutcome>;

let compileAgentImpl: CompileAgentImpl | null = null;

export function setLazyCompileAgentForTests(impl: CompileAgentImpl | null): void {
  compileAgentImpl = impl;
}

export function resetPolicyWarmupForTests(): void {
  totalAgents = 0;
  warmupGeneration += 1;
  pendingAgents.clear();
  inFlight.clear();
  compileAgentImpl = null;
  webuiListeningForPolicy = false;
}

export function setWebUiListeningForPolicy(listening: boolean): void {
  webuiListeningForPolicy = listening;
}

export function isWebUiListeningForPolicy(): boolean {
  return webuiListeningForPolicy;
}

/**
 * 提交路径在每次 EffectivePolicy 提交后登记真实口径：
 * - 全量编译（默认路径 / Admin 保存增量路径）→ pending 为空；
 * - 快照模式启动编译（快照命中水合或活跃集部分编译）→ 登记缺席 Agent。
 */
export function registerWarmupAgents(input: {
  totalAgents: number;
  compiledAgentIds: string[];
  pendingAgentIds: string[];
}): void {
  totalAgents = input.totalAgents;
  warmupGeneration += 1;
  pendingAgents.clear();
  inFlight.clear();
  for (const agentId of input.pendingAgentIds) {
    if (agentId) pendingAgents.add(agentId);
  }
}

export function isAgentLazyPending(agentId: string): boolean {
  return pendingAgents.has(agentId);
}

/** SC-01(4) — 半热态观测：名册 / 统计据此区分「已编译 / 编译中」。 */
export function policyCompilationStatus(): PolicyCompilationStatus {
  const lazyPending = pendingAgents.size;
  return {
    totalAgents,
    compiledAgents: Math.max(0, totalAgents - lazyPending),
    lazyPending
  };
}

function activeWarmRatio(): number {
  const raw = Number(process.env.LUCY_POLICY_ACTIVE_WARM_RATIO);
  if (Number.isFinite(raw) && raw > 0 && raw <= 1) return raw;
  return DEFAULT_ACTIVE_WARM_RATIO;
}

function lazyCompileTimeoutMs(): number {
  const raw = Number(process.env.LUCY_POLICY_LAZY_COMPILE_TIMEOUT_MS);
  if (Number.isFinite(raw) && raw > 0) return raw;
  return DEFAULT_LAZY_COMPILE_TIMEOUT_MS;
}

async function readLastUsedByAgent(): Promise<Map<string, string>> {
  try {
    const { getAuditDb } = await import("../admin/audit.js");
    const db = await getAuditDb();
    const rows = db
      .prepare("SELECT user_id, MAX(ts) AS last_used FROM access_log GROUP BY user_id")
      .all() as Array<{ user_id?: unknown; last_used?: unknown }>;
    const lastUsed = new Map<string, string>();
    for (const row of rows) {
      if (typeof row.user_id !== "string" || row.user_id === "") continue;
      if (typeof row.last_used !== "string" || row.last_used === "") continue;
      lastUsed.set(row.user_id, row.last_used);
    }
    return lastUsed;
  } catch {
    return new Map();
  }
}

/**
 * 启动活跃集选择：最近活跃优先（access_log 最后使用时间），从未使用的 Agent
 * 按配置顺序殿后；数量 = ceil(total × ratio)，至少 1 个。查询失败时退化为
 * 配置顺序前 N 个（确定性行为，不阻塞启动）。
 */
export async function selectActiveAgentIdsForWarmup(agentIds: string[]): Promise<Set<string>> {
  const uniqueIds = [...new Set(agentIds.filter((id) => Boolean(id)))];
  const activeCount = Math.min(uniqueIds.length, Math.max(1, Math.ceil(uniqueIds.length * activeWarmRatio())));
  if (uniqueIds.length <= activeCount) return new Set(uniqueIds);
  const lastUsed = await readLastUsedByAgent();
  const configOrder = new Map(uniqueIds.map((agentId, index) => [agentId, index]));
  const ordered = [...uniqueIds].sort((a, b) => {
    const aTime = lastUsed.get(a) ?? "";
    const bTime = lastUsed.get(b) ?? "";
    if (aTime !== bTime) return aTime > bTime ? -1 : 1;
    return (configOrder.get(a) ?? 0) - (configOrder.get(b) ?? 0);
  });
  return new Set(ordered.slice(0, activeCount));
}

async function defaultCompileAgent(agentId: string): Promise<CompileAgentOutcome> {
  const acl = await import("./acl.js");
  return acl.compileAgentForLazyWarmup(agentId);
}

function withTimeout(flight: Promise<boolean>, timeoutMs: number): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), timeoutMs);
    timer.unref?.();
  });
  return Promise.race([flight, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function startFlight(agentId: string): Promise<boolean> {
  const generation = warmupGeneration;
  const compile = compileAgentImpl ?? defaultCompileAgent;
  const flight = Promise.resolve().then(async () => {
    try {
      if (generation !== warmupGeneration) return false;
      const outcome = await compile(agentId);
      if (generation !== warmupGeneration) return false;
      pendingAgents.delete(agentId);
      return outcome === "compiled";
    } catch (error) {
      if (generation === warmupGeneration) {
        console.warn(`[policy-warmup] lazy compile failed for agent=${agentId}:`, error);
      }
      return false;
    } finally {
      if (inFlight.get(agentId) === flight) inFlight.delete(agentId);
    }
  });
  inFlight.set(agentId, flight);
  return flight;
}

/**
 * REQ-0133 §2.1(3) — MCP 首请求单飞有界等待。预算内编译完成返回 true；
 * 超时 / 编译异常返回 false（调用方必须给出可重试错误，禁止空权限放行）。
 * 编译飞行在超时后继续后台完成，后续重试直接命中已编译条目。
 */
export async function ensureAgentCompiled(
  agentId: string,
  timeoutMs: number = lazyCompileTimeoutMs()
): Promise<boolean> {
  if (!pendingAgents.has(agentId)) {
    const acl = await import("./acl.js");
    return acl.policyRuntimeHasCompiledAgent(agentId);
  }
  const flight = inFlight.get(agentId) ?? startFlight(agentId);
  return withTimeout(flight, timeoutMs);
}

export interface ParsedPolicySnapshotContent {
  policyVersion: string;
  byUserIdEntries: Map<string, unknown>;
}

/** 快照内容结构校验：校验和已验字节完整性，这里挡格式语义漂移。 */
export function parsePolicySnapshotContent(content: Buffer): ParsedPolicySnapshotContent | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content.toString("utf-8"));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const record = parsed as { policyVersion?: unknown; byUserId?: unknown };
  if (typeof record.policyVersion !== "string" || record.policyVersion === "") return null;
  if (!record.byUserId || typeof record.byUserId !== "object" || Array.isArray(record.byUserId)) return null;
  const byUserIdEntries = new Map<string, unknown>();
  for (const [agentId, entry] of Object.entries(record.byUserId as Record<string, unknown>)) {
    if (agentId === "") continue;
    byUserIdEntries.set(agentId, entry);
  }
  return { policyVersion: record.policyVersion, byUserIdEntries };
}

/**
 * 快照模式启动未命中路径：以提交时指纹落盘已编译部分（活跃集）。失败仅告警，
 * 不阻塞启动（内存运行时已就绪，下次重启回退全量编译）。
 */
export async function persistStartupPolicySnapshot(input: {
  accessYamlContent: string;
  sourceMapVersion: string;
  enabledTablesDigest: string;
  policyVersion: string;
  byUserId: Map<string, unknown>;
}): Promise<void> {
  const fingerprint = buildPolicySnapshotFingerprint({
    accessYamlContent: input.accessYamlContent,
    sourceMapVersion: input.sourceMapVersion,
    enabledTablesDigest: input.enabledTablesDigest
  });
  const content = JSON.stringify({
    policyVersion: input.policyVersion,
    byUserId: Object.fromEntries(input.byUserId)
  });
  await persistPolicySnapshot(fingerprint, content);
}
