/**
 * P1-82 — MCP execution capacity coordinator (Agent / Token / connection / global).
 * REQ-0119 — adds workload (integration borrow) dimension.
 *
 * Contract (Spec D1–D6 + REQ-0119 §4.2):
 * - Admission is synchronous and never waits: a full scope is refused immediately, before any upstream work.
 * - Scopes are checked in the order token → agent → connection → global → workload(integration);
 *   the first full scope is reported.
 * - `agent < connection <= global` is enforced on the configured limits.
 * - `borrowMax` is independent of `global×0.5` (OQ-R r4 initial 12); reserveR = global − borrowMax.
 * - A lease is released exactly once, by the caller, when the real work has ended (never on downstream close).
 * - Metrics carry ids and counters only: no Token, password, query text or result rows.
 */
import type { WorkloadClass } from "./workload-class.js";

export type CapacityScopeName = "token" | "agent" | "connection" | "global" | "workload";

export type FourLayerScopeName = "token" | "agent" | "connection" | "global";

export type CapacityLimits = Record<FourLayerScopeName, number>;

/** REQ-0122 D2／REQ-0119 共同基线：重查询默认 8/16/32/48（可用环境变量回退旧档）。 */
export const DEFAULT_CAPACITY_LIMITS: CapacityLimits = { token: 8, agent: 16, connection: 32, global: 48 };

/** REQ-0119 OQ-R：初始假设 borrowMax=12（global=48 → reserveR=36）。可用 env 覆盖。 */
export const DEFAULT_BORROW_MAX = 12;

/** Retry guidance returned to clients; they add jitter and must not auto-replay indeterminate work. */
const RETRY_AFTER_MS: Record<CapacityScopeName, number> = {
  token: 1_000,
  agent: 1_000,
  connection: 2_000,
  global: 3_000,
  workload: 2_000
};

function positiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 1 ? Math.floor(parsed) : fallback;
}

/**
 * Reads limits from env and repairs an invalid ordering instead of failing the process:
 * `connection` is raised above `agent`, `global` is raised to at least `connection`.
 * Returns the repairs so the caller can log them once.
 */
export function resolveCapacityLimits(env: NodeJS.ProcessEnv = process.env): { limits: CapacityLimits; repaired: string[] } {
  const token = positiveInt(env.LUCY_QUERY_MAX_INFLIGHT, DEFAULT_CAPACITY_LIMITS.token);
  const agent = positiveInt(env.LUCY_MCP_AGENT_MAX_INFLIGHT, Math.max(DEFAULT_CAPACITY_LIMITS.agent, token));
  let connection = positiveInt(env.LUCY_MCP_CONNECTION_MAX_INFLIGHT, DEFAULT_CAPACITY_LIMITS.connection);
  let global = positiveInt(env.LUCY_MCP_GLOBAL_MAX_INFLIGHT, DEFAULT_CAPACITY_LIMITS.global);
  const repaired: string[] = [];
  if (connection <= agent) {
    connection = agent + 1;
    repaired.push(`connection raised to ${connection} (must exceed agent ${agent})`);
  }
  if (global < connection) {
    global = connection;
    repaired.push(`global raised to ${global} (must be >= connection)`);
  }
  return { limits: { token, agent, connection, global }, repaired };
}

export type CapacityRequest = {
  agentId: string;
  /** Opaque, non-secret Token identity (hash prefix). */
  tokenKey: string;
  /** Empty when the call does not name a connection. */
  connectionId: string;
  /** Per-Token cap on/off; the proxy sets it for every upstream semantic tool (no tool may bypass the Token slots). */
  enforceToken: boolean;
  /** REQ-0119：缺省 interactive；integration 计入 borrowMax。 */
  workloadClass?: WorkloadClass;
};

export type CapacityLease = {
  readonly id: number;
  /** Idempotent. Call only when the upstream work has really ended. */
  release: () => void;
};

export type CapacityDecision =
  | { allowed: true; lease: CapacityLease }
  | { allowed: false; scope: CapacityScopeName; active: number; max: number; retryAfterMs: number };

type Counters = Map<string, number>;

export type CapacitySnapshot = {
  limits: CapacityLimits;
  borrowMax: number;
  reserveR: number;
  global: { active: number; peak: number };
  integrationActive: number;
  activeByAgent: Record<string, number>;
  activeByConnection: Record<string, number>;
  activeTokens: number;
  rejectedByScope: Record<CapacityScopeName, number>;
  acquired: number;
  released: number;
  budgetShadowRejected: number;
};

export function resolveBorrowMax(
  env: NodeJS.ProcessEnv = process.env,
  globalLimit: number = DEFAULT_CAPACITY_LIMITS.global
): number {
  const raw = positiveInt(env.LUCY_MCP_INTEGRATION_BORROW_MAX, DEFAULT_BORROW_MAX);
  // Keep at least 1 reserved interactive slot when possible.
  const capped = Math.min(raw, Math.max(1, globalLimit - 1));
  return Math.max(1, capped);
}

export class McpExecutionCapacity {
  private readonly agents: Counters = new Map();
  private readonly tokens: Counters = new Map();
  private readonly connections: Counters = new Map();
  /** REQ-0208 D3 — optional per-connection limits from ktx.yaml. */
  private readonly connectionLimits = new Map<string, number>();
  private globalActive = 0;
  private globalPeak = 0;
  private integrationActive = 0;
  private nextId = 1;
  private acquired = 0;
  private released = 0;
  private budgetShadowRejected = 0;
  private readonly rejected: Record<CapacityScopeName, number> = {
    token: 0,
    agent: 0,
    connection: 0,
    global: 0,
    workload: 0
  };
  private borrowMax: number;

  constructor(private limits: CapacityLimits, borrowMax: number = DEFAULT_BORROW_MAX) {
    McpExecutionCapacity.assertOrdering(limits);
    this.borrowMax = Math.max(1, Math.min(borrowMax, Math.max(1, limits.global - 1)));
  }

  static assertOrdering(limits: CapacityLimits): void {
    if (!(limits.agent < limits.connection && limits.connection <= limits.global)) {
      throw new Error(`capacity limits must satisfy agent < connection <= global (got ${limits.agent}/${limits.connection}/${limits.global})`);
    }
    for (const value of Object.values(limits)) {
      if (!Number.isInteger(value) || value < 1) throw new Error("capacity limits must be positive integers");
    }
  }

  configure(limits: CapacityLimits, borrowMax?: number): void {
    McpExecutionCapacity.assertOrdering(limits);
    this.limits = limits;
    for (const [connectionId, limit] of this.connectionLimits) {
      if (!(limit > limits.agent && limit <= limits.global)) {
        this.connectionLimits.delete(connectionId);
      }
    }
    if (borrowMax !== undefined) {
      this.borrowMax = Math.max(1, Math.min(borrowMax, Math.max(1, limits.global - 1)));
    } else {
      this.borrowMax = Math.max(1, Math.min(this.borrowMax, Math.max(1, limits.global - 1)));
    }
  }

  getLimits(): CapacityLimits {
    return { ...this.limits };
  }

  /**
   * REQ-0208 D3 — replace the per-connection overrides. Every entry must keep
   * the P1-82 invariant `agent < connectionLimit <= global`; invalid entries
   * are rejected by the caller (save) and ignored here defensively.
   */
  setConnectionLimits(limits: Record<string, number>): void {
    this.connectionLimits.clear();
    for (const [connectionId, raw] of Object.entries(limits)) {
      const limit = Math.floor(Number(raw));
      if (!connectionId || !Number.isInteger(limit)) continue;
      if (!(limit > this.limits.agent && limit <= this.limits.global)) continue;
      this.connectionLimits.set(connectionId, limit);
    }
  }

  getConnectionLimits(): Record<string, number> {
    return Object.fromEntries(this.connectionLimits);
  }

  getBorrowMax(): number {
    return this.borrowMax;
  }

  getReserveR(): number {
    return Math.max(1, this.limits.global - this.borrowMax);
  }

  /** Shadow counter for OQ-3：integration would have been budget-blocked if not exempt. */
  noteBudgetShadowRejected(delta = 1): void {
    this.budgetShadowRejected += Math.max(0, delta);
  }

  getBudgetShadowRejected(): number {
    return this.budgetShadowRejected;
  }

  /**
   * Workload-only gate for paths that use the meta pool (lucy_read_source) but must still
   * count toward integrationActive / borrowMax (REQ-0119／REQ-0122 跨 Spec 不变式).
   */
  tryAcquireIntegrationBorrow(request: { agentId: string; workloadClass?: WorkloadClass }): CapacityDecision {
    const workloadClass = request.workloadClass === "integration" ? "integration" : "interactive";
    if (workloadClass !== "integration") {
      return {
        allowed: true,
        lease: {
          id: this.nextId++,
          release: () => undefined
        }
      };
    }
    if (this.integrationActive >= this.borrowMax) {
      this.rejected.workload += 1;
      return {
        allowed: false,
        scope: "workload",
        active: this.integrationActive,
        max: this.borrowMax,
        retryAfterMs: RETRY_AFTER_MS.workload
      };
    }
    this.integrationActive += 1;
    this.acquired += 1;
    let done = false;
    const id = this.nextId++;
    return {
      allowed: true,
      lease: {
        id,
        release: () => {
          if (done) return;
          done = true;
          this.integrationActive -= 1;
          this.released += 1;
        }
      }
    };
  }

  tryAcquire(request: CapacityRequest): CapacityDecision {
    const workloadClass = request.workloadClass === "integration" ? "integration" : "interactive";
    const checks: Array<[CapacityScopeName, number, number]> = [];
    if (request.enforceToken) checks.push(["token", this.tokens.get(request.tokenKey) ?? 0, this.limits.token]);
    checks.push(["agent", this.agents.get(request.agentId) ?? 0, this.limits.agent]);
    if (request.connectionId) {
      checks.push([
        "connection",
        this.connections.get(request.connectionId) ?? 0,
        this.connectionLimits.get(request.connectionId) ?? this.limits.connection
      ]);
    }
    checks.push(["global", this.globalActive, this.limits.global]);
    for (const [scope, active, max] of checks) {
      if (active >= max) {
        this.rejected[scope] += 1;
        return { allowed: false, scope, active, max, retryAfterMs: RETRY_AFTER_MS[scope] };
      }
    }
    if (workloadClass === "integration" && this.integrationActive >= this.borrowMax) {
      this.rejected.workload += 1;
      return {
        allowed: false,
        scope: "workload",
        active: this.integrationActive,
        max: this.borrowMax,
        retryAfterMs: RETRY_AFTER_MS.workload
      };
    }

    const tokenKey = request.enforceToken ? request.tokenKey : null;
    const connectionId = request.connectionId || null;
    bump(this.agents, request.agentId, 1);
    if (tokenKey !== null) bump(this.tokens, tokenKey, 1);
    if (connectionId !== null) bump(this.connections, connectionId, 1);
    this.globalActive += 1;
    if (this.globalActive > this.globalPeak) this.globalPeak = this.globalActive;
    if (workloadClass === "integration") this.integrationActive += 1;
    this.acquired += 1;

    let done = false;
    const id = this.nextId++;
    return {
      allowed: true,
      lease: {
        id,
        release: () => {
          if (done) return;
          done = true;
          bump(this.agents, request.agentId, -1);
          if (tokenKey !== null) bump(this.tokens, tokenKey, -1);
          if (connectionId !== null) bump(this.connections, connectionId, -1);
          this.globalActive -= 1;
          if (workloadClass === "integration") this.integrationActive -= 1;
          this.released += 1;
        }
      }
    };
  }

  snapshot(): CapacitySnapshot {
    return {
      limits: { ...this.limits },
      borrowMax: this.borrowMax,
      reserveR: this.getReserveR(),
      global: { active: this.globalActive, peak: this.globalPeak },
      integrationActive: this.integrationActive,
      activeByAgent: Object.fromEntries(this.agents),
      activeByConnection: Object.fromEntries(this.connections),
      activeTokens: this.tokens.size,
      rejectedByScope: { ...this.rejected },
      acquired: this.acquired,
      released: this.released,
      budgetShadowRejected: this.budgetShadowRejected
    };
  }

  /** Aggregate-only view for unauthenticated probes: no Agent or connection identifiers. */
  publicSummary() {
    const snap = this.snapshot();
    return {
      limits: snap.limits,
      borrowMax: snap.borrowMax,
      reserveR: snap.reserveR,
      global: snap.global,
      integrationActive: snap.integrationActive,
      activeAgents: Object.keys(snap.activeByAgent).length,
      activeConnections: Object.keys(snap.activeByConnection).length,
      rejectedByScope: snap.rejectedByScope,
      acquired: snap.acquired,
      released: snap.released,
      budgetShadowRejected: snap.budgetShadowRejected
    };
  }

  resetForTests(): void {
    this.agents.clear();
    this.tokens.clear();
    this.connections.clear();
    this.connectionLimits.clear();
    this.globalActive = 0;
    this.globalPeak = 0;
    this.integrationActive = 0;
    this.acquired = 0;
    this.released = 0;
    this.budgetShadowRejected = 0;
    for (const scope of Object.keys(this.rejected) as CapacityScopeName[]) this.rejected[scope] = 0;
  }
}

function bump(map: Counters, key: string, delta: number): void {
  const next = (map.get(key) ?? 0) + delta;
  if (next <= 0) map.delete(key);
  else map.set(key, next);
}

const resolved = resolveCapacityLimits();
const resolvedBorrow = resolveBorrowMax(process.env, resolved.limits.global);
let singleton = new McpExecutionCapacity(resolved.limits, resolvedBorrow);

export function getMcpExecutionCapacity(): McpExecutionCapacity {
  return singleton;
}

if (resolved.repaired.length > 0) {
  console.warn(`[mcp-capacity] limits adjusted to keep agent < connection <= global: ${resolved.repaired.join("; ")}`);
}

/** Test-only: swap the process-wide coordinator. */
export function setMcpExecutionCapacityForTests(limits?: CapacityLimits, borrowMax?: number): McpExecutionCapacity {
  const nextLimits = limits ?? resolveCapacityLimits().limits;
  singleton = new McpExecutionCapacity(
    nextLimits,
    borrowMax ?? resolveBorrowMax(process.env, nextLimits.global)
  );
  return singleton;
}

// ─── REQ-0122 D2：轻元数据独立并发池（lucy_read_source）─────────────────────

export type MetaCapacityLimits = { token: number; global: number };

/** 默认 token 16 / global 64；环境变量可回退。 */
export const DEFAULT_META_CAPACITY_LIMITS: MetaCapacityLimits = { token: 16, global: 64 };

export function resolveMetaCapacityLimits(env: NodeJS.ProcessEnv = process.env): MetaCapacityLimits {
  const token = positiveInt(env.LUCY_MCP_META_TOKEN_MAX_INFLIGHT, DEFAULT_META_CAPACITY_LIMITS.token);
  let global = positiveInt(env.LUCY_MCP_META_GLOBAL_MAX_INFLIGHT, DEFAULT_META_CAPACITY_LIMITS.global);
  if (global < token) global = token;
  return { token, global };
}

export type MetaCapacityRequest = {
  tokenKey: string;
};

export type MetaCapacityDecision =
  | { allowed: true; lease: CapacityLease }
  | { allowed: false; scope: "token" | "global"; active: number; max: number; retryAfterMs: number };

/**
 * 独立于重查询主池；不计入 token/agent/connection/global 主计数。
 * `lucy_read_source` 仍留在 UPSTREAM_SEMANTIC_TOOLS 以维持 Strat-B DRAIN。
 */
export class McpMetaExecutionCapacity {
  private readonly tokens: Counters = new Map();
  private globalActive = 0;
  private nextId = 1;
  private acquired = 0;
  private released = 0;

  constructor(private limits: MetaCapacityLimits) {
    if (!(this.limits.token >= 1 && this.limits.global >= this.limits.token)) {
      throw new Error(`meta capacity must satisfy global >= token >= 1 (got ${this.limits.token}/${this.limits.global})`);
    }
  }

  getLimits(): MetaCapacityLimits {
    return { ...this.limits };
  }

  configure(limits: MetaCapacityLimits): void {
    if (!(limits.token >= 1 && limits.global >= limits.token)) {
      throw new Error(`meta capacity must satisfy global >= token >= 1 (got ${limits.token}/${limits.global})`);
    }
    this.limits = limits;
  }

  tryAcquire(request: MetaCapacityRequest): MetaCapacityDecision {
    const tokenActive = this.tokens.get(request.tokenKey) ?? 0;
    if (tokenActive >= this.limits.token) {
      return { allowed: false, scope: "token", active: tokenActive, max: this.limits.token, retryAfterMs: 1_000 };
    }
    if (this.globalActive >= this.limits.global) {
      return { allowed: false, scope: "global", active: this.globalActive, max: this.limits.global, retryAfterMs: 2_000 };
    }
    bump(this.tokens, request.tokenKey, 1);
    this.globalActive += 1;
    this.acquired += 1;
    let done = false;
    const id = this.nextId++;
    const tokenKey = request.tokenKey;
    return {
      allowed: true,
      lease: {
        id,
        release: () => {
          if (done) return;
          done = true;
          bump(this.tokens, tokenKey, -1);
          this.globalActive -= 1;
          this.released += 1;
        }
      }
    };
  }

  snapshot() {
    return {
      limits: { ...this.limits },
      globalActive: this.globalActive,
      activeTokens: this.tokens.size,
      acquired: this.acquired,
      released: this.released
    };
  }

  resetForTests(): void {
    this.tokens.clear();
    this.globalActive = 0;
    this.acquired = 0;
    this.released = 0;
  }
}

const metaResolved = resolveMetaCapacityLimits();
let metaSingleton = new McpMetaExecutionCapacity(metaResolved);

export function getMcpMetaExecutionCapacity(): McpMetaExecutionCapacity {
  return metaSingleton;
}

export function setMcpMetaExecutionCapacityForTests(limits?: MetaCapacityLimits): McpMetaExecutionCapacity {
  metaSingleton = new McpMetaExecutionCapacity(limits ?? resolveMetaCapacityLimits());
  return metaSingleton;
}
