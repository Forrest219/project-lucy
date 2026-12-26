import { randomUUID } from "node:crypto";
import { stat } from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { readCatalogReloads } from "../catalog-reload.js";
import { OPS_EVIDENCE_CONNECTION_ID } from "../ops-evidence/contract.js";
import { isTelemetryConnectionId } from "../../src/lib/builtinIds.js";
import {
  getExecutionRuntimeObservation,
  listExecutionRuntimeObservations,
  readKtxYamlDigest
} from "../mcp-runtime-state.js";
import { readProject, resolveProjectRoot } from "../project.js";
import { effectivePermissions, getPolicyRuntimeStatus, isPolicyRuntimeHealthy } from "../proxy/acl.js";
import { recordConfigChange, type ConfigAuditActorType } from "./audit.js";
import {
  persistReloadState,
  readReloadState,
  reloadExecutionRuntime,
  type McpRuntimeReloadResult
} from "./mcp-runtime-reload.js";
import { requireOwner, requireOwnerForOps } from "../auth/guard.js";
import { resolveAuthMode } from "../auth/admins-store.js";
import { getSemanticExecutionStatus } from "../semantic-execution-status.js";
import {
  recoverSemanticExecution,
  SemanticExecutionRecoverError,
  type SemanticExecutionRecoverMode
} from "../semantic-execution-recover.js";
import { triggerSemanticExecutionLinkage } from "../semantic-execution-linkage.js";
import { auditActorFields, trustedActorFromRequest } from "../security/request-actor.js";
import { eventLoopDelaySnapshot } from "../runtime/event-loop-delay.js";
import { recordCausalDiagnostic } from "../runtime/causal-diagnostics.js";
import type { OpsStepName } from "../runtime/ops-step-journal.js";
import type { DetailReadinessReport } from "../detail-readiness-self-check.js";

export type DiagnosticStepObserver = {
  runStep<T>(step: OpsStepName, body: () => Promise<T>): Promise<T>;
};

async function observeDiagnosticStep<T>(
  observer: DiagnosticStepObserver | undefined,
  step: OpsStepName,
  body: () => Promise<T>
): Promise<T> {
  return observer ? observer.runStep(step, body) : body();
}

export type ExecutionRuntimeStatus = "unknown" | "ok" | "stale" | "unavailable" | "error";
export type CanaryCheckStatus = "pass" | "fail" | "blocked";

/** REQ-0141 §3: non-sensitive timing and local scheduling lag metadata for probe attribution. */
export type ExecutionProbeTiming = {
  scheduledAtMs?: number;
  startedAtMs: number;
  scheduleLagMs: number;
  phase: "initialize" | "initialized" | "tools_list" | "done";
  elapsedMs: number;
  localCongestion: boolean;
};

export type ExecutionProbeResult = {
  status: "reachable" | "unavailable" | "error";
  checkedAt: string;
  error?: string;
  timing?: ExecutionProbeTiming;
};

type CanaryMode = "connection" | "tools_list" | "catalog" | "query";

export type McpRuntimeCanaryInput = {
  connectionId: string;
  agentId?: string;
  sourceName?: string;
  mode?: CanaryMode;
};

type CanaryCheck = {
  name: "config" | "catalog" | "policy" | "execution_tools_list" | "execution_catalog" | "execution_query";
  status: CanaryCheckStatus;
  detail: string;
  durationMs?: number;
};

export type McpRuntimeDependencies = {
  probeExecutionRuntime?: (options?: { force?: boolean }) => Promise<ExecutionProbeResult>;
  /** Test seam: the reload controller talks to the supervisor channel. */
  reloadExecutionRuntime?: typeof import("./mcp-runtime-reload.js").reloadExecutionRuntime;
  /** Test seam: fallback reload via in-process ktx MCP manager when supervisor channel is unsupported. */
  reloadKtxMcpExecutionRuntime?: typeof import("../ktx-mcp-reload.js").reloadKtxMcpExecutionRuntime;
  /** REQ-0309 §2.1 — test seam for synchronous detail readiness cache refresh after a successful reload. */
  refreshDetailReadinessAfterReload?: (
    projectRoot: string,
    input?: { checkedAt?: string }
  ) => Promise<DetailReadinessReport>;
};

/** Default per-probe timeout for the 3-step MCP initialize + tools/list handshake. */
export const DEFAULT_MCP_RUNTIME_PROBE_TIMEOUT_MS = 5_000;
/** REQ-0141 §3: thresholds for attributing a probe timeout to local event-loop/scheduler lag. */
// 已冻结（2026-12-01 委托人终裁，见 docs/reviews/2026-12-01-s3-wave1-coder-review.md D1）：500ms/1000ms 拥塞判据，依据 docs/reviews/2026-12-01-req0141-param-freeze-record.md 参数三。
export const LOCAL_CONGESTION_SCHEDULE_LAG_MS = 500;
export const LOCAL_CONGESTION_EVENT_LOOP_P99_MS = 1_000;

let cachedProbe: { expiresAt: number; result: ExecutionProbeResult } | undefined;

function positiveInteger(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

function upstreamEndpoint(): { host: string; port: number; url: string } {
  const host = process.env.LUCY_PROXY_UPSTREAM_HOST?.trim() || "127.0.0.1";
  const port = positiveInteger(process.env.LUCY_PROXY_UPSTREAM_PORT, 7878);
  const urlHost = host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
  return { host, port, url: `http://${urlHost}:${port}/mcp` };
}

function parseProbeEnvelope(text: string): Record<string, unknown> | undefined {
  const candidates = [text.trim()];
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith("data:")) candidates.push(line.slice("data:".length).trim());
  }
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      const parsed = JSON.parse(candidate) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // Try the next JSON or SSE candidate.
    }
  }
  return undefined;
}

export async function probeExecutionRuntime(
  options: { force?: boolean; scheduledAtMs?: number } = {}
): Promise<ExecutionProbeResult> {
  const now = Date.now();
  if (!options.force && cachedProbe && cachedProbe.expiresAt > now) {
    return cachedProbe.result;
  }

  const checkedAt = new Date(now).toISOString();
  const startedMono = performance.now();
  const scheduleLagMs = options.scheduledAtMs !== undefined ? Math.max(0, now - options.scheduledAtMs) : 0;
  let phase: ExecutionProbeTiming["phase"] = "initialize";
  const controller = new AbortController();
  const timeoutMs = positiveInteger(process.env.LUCY_MCP_RUNTIME_PROBE_TIMEOUT_MS, DEFAULT_MCP_RUNTIME_PROBE_TIMEOUT_MS);
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let result: ExecutionProbeResult;
  try {
    const headers: Record<string, string> = {
      "content-type": "application/json",
      accept: "application/json, text/event-stream"
    };
    const token = process.env.KTX_INTERNAL_TOKEN?.trim();
    if (token) headers.authorization = `Bearer ${token}`;
    const endpoint = upstreamEndpoint().url;
    const probePost = (body: unknown, sessionId?: string) => fetch(endpoint, {
      method: "POST",
      headers: sessionId ? { ...headers, "mcp-session-id": sessionId } : headers,
      body: JSON.stringify(body),
      signal: controller.signal
    });
    const initializeResponse = await probePost({
      jsonrpc: "2.0",
      id: "lucy-runtime-probe-initialize",
      method: "initialize",
      params: {
        protocolVersion: process.env.LUCY_PROXY_UPSTREAM_PROTOCOL_VERSION ?? "2024-11-05",
        capabilities: {},
        clientInfo: { name: "lucy-runtime-probe", version: "1.0" }
      }
    });
    const initializeEnvelope = parseProbeEnvelope(await initializeResponse.text());
    const sessionId = initializeResponse.headers.get("mcp-session-id")?.trim();
    if (!initializeResponse.ok || !sessionId || !initializeEnvelope || "error" in initializeEnvelope) {
      result = {
        status: "error",
        checkedAt,
        error: initializeResponse.ok
          ? "KTX MCP probe returned an invalid or error response"
          : `KTX MCP probe returned HTTP ${initializeResponse.status}`
      };
    } else {
      phase = "initialized";
      const initializedResponse = await probePost(
        { jsonrpc: "2.0", method: "notifications/initialized" },
        sessionId
      );
      await initializedResponse.text();
      if (!initializedResponse.ok) {
        result = {
          status: "error",
          checkedAt,
          error: `KTX MCP probe returned HTTP ${initializedResponse.status}`
        };
      } else {
        phase = "tools_list";
        const response = await probePost(
          { jsonrpc: "2.0", id: "lucy-runtime-probe", method: "tools/list", params: {} },
          sessionId
        );
        const envelope = parseProbeEnvelope(await response.text());
        if (response.ok && envelope && !("error" in envelope)) {
          phase = "done";
          result = { status: "reachable", checkedAt };
        } else {
          result = {
            status: "error",
            checkedAt,
            error: response.ok
              ? "KTX MCP probe returned an invalid or error response"
              : `KTX MCP probe returned HTTP ${response.status}`
          };
        }
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    result = {
      status: "unavailable",
      checkedAt,
      error: controller.signal.aborted ? `KTX MCP probe timed out after ${timeoutMs}ms` : message
    };
  } finally {
    clearTimeout(timer);
  }

  const elapsedMs = Math.max(0, Math.round(performance.now() - startedMono));
  const elP99 = eventLoopDelaySnapshot().p99Ms;
  const localCongestion = Boolean(
    controller.signal.aborted
    && (scheduleLagMs >= LOCAL_CONGESTION_SCHEDULE_LAG_MS || elP99 >= LOCAL_CONGESTION_EVENT_LOOP_P99_MS)
  );
  result.timing = {
    ...(options.scheduledAtMs !== undefined ? { scheduledAtMs: options.scheduledAtMs } : {}),
    startedAtMs: now,
    scheduleLagMs,
    phase,
    elapsedMs,
    localCongestion
  };
  noteLocalProbeCongestion(result);

  cachedProbe = {
    expiresAt: now + positiveInteger(process.env.LUCY_MCP_RUNTIME_PROBE_TTL_MS, 5_000),
    result
  };
  return result;
}

export function resetExecutionRuntimeProbeForTests(): void {
  cachedProbe = undefined;
  if (probeRefresh) clearInterval(probeRefresh);
  probeRefresh = undefined;
  probeRefreshInFlight = false;
}

/** Last probe, including an expired one. Does not open a connection. */
export function peekExecutionProbe(): ExecutionProbeResult | undefined {
  return cachedProbe?.result;
}

/** Persist a probe that already classified itself as local congestion. Does not alter the probe result. */
export function noteLocalProbeCongestion(probe: ExecutionProbeResult): void {
  const timing = probe.timing;
  if (!timing?.localCongestion) return;
  recordCausalDiagnostic({
    kind: "probe_congestion",
    faultDomain: "local_congestion",
    origin: "execution_probe",
    outcome: "aborted",
    timingsMs: {
      scheduleLagMs: timing.scheduleLagMs,
      elapsedMs: timing.elapsedMs,
      eventLoopP99Ms: eventLoopDelaySnapshot().p99Ms
    },
    evidence: { phase: timing.phase }
  });
}

type ProbeTimingView = {
  localCongestion: boolean;
  scheduleLagMs: number;
  phase: ExecutionProbeTiming["phase"];
  elapsedMs: number;
};

function withProbeTiming<T extends Record<string, unknown>>(
  probe: ExecutionProbeResult,
  body: T
): T & { timing?: ProbeTimingView } {
  const timing = probe.timing;
  if (!timing) return body;
  return {
    ...body,
    timing: {
      localCongestion: timing.localCongestion,
      scheduleLagMs: timing.scheduleLagMs,
      phase: timing.phase,
      elapsedMs: timing.elapsedMs
    }
  };
}

let probeRefresh: NodeJS.Timeout | undefined;
let probeRefreshInFlight = false;

/** Refresh the execution probe off the request path (single-flight to prevent pileup). */
export function startExecutionProbeRefresh(
  intervalMs = positiveInteger(process.env.LUCY_MCP_RUNTIME_PROBE_TTL_MS, 5_000),
  admissionPaused?: () => Promise<boolean>
): void {
  if (probeRefresh) return;
  let nextScheduledAt = Date.now();
  const tick = () => {
    const scheduledAtMs = nextScheduledAt;
    nextScheduledAt = Date.now() + intervalMs;
    if (probeRefreshInFlight) return;
    probeRefreshInFlight = true;
    void (async () => {
      if (!admissionPaused || !(await admissionPaused())) await probeExecutionRuntime({ force: true, scheduledAtMs });
    })()
      .catch(() => undefined)
      .finally(() => {
        probeRefreshInFlight = false;
      });
  };
  tick();
  probeRefresh = setInterval(tick, intervalMs);
  probeRefresh.unref();
}

export function stopExecutionProbeRefresh(): void {
  if (probeRefresh) clearInterval(probeRefresh);
  probeRefresh = undefined;
  probeRefreshInFlight = false;
}

function summarizeExecution(
  probe: ExecutionProbeResult,
  connectionIds: string[],
  configDigest: string
) {
  if (probe.status === "unavailable") {
    return withProbeTiming(probe, {
      status: "unavailable" as const,
      lastCheckedAt: probe.checkedAt,
      lastError: probe.error
    });
  }
  if (probe.status === "error") {
    return withProbeTiming(probe, {
      status: "error" as const,
      lastCheckedAt: probe.checkedAt,
      lastError: probe.error
    });
  }

  // The ops-evidence connection (`lucy-ops`) is an internal connection that
  // business identities cannot see or query. Its lack of evidence must not
  // hold the business-visible execution status at `unknown`/`stale`.
  const businessConnectionIds = [...new Set(
    connectionIds.filter((id) => !isTelemetryConnectionId(id) && id !== OPS_EVIDENCE_CONNECTION_ID)
  )].sort();
  const configured = new Set(businessConnectionIds);
  const observations = listExecutionRuntimeObservations(configDigest)
    .filter((observation) => configured.has(observation.connectionId));
  const loadedConnectionIds = observations
    .filter((observation) => observation.status === "ok")
    .map((observation) => observation.connectionId)
    .sort();
  const missingConnections = observations
    .filter((observation) => observation.status === "stale")
    .map((observation) => observation.connectionId)
    .sort();
  const evidenced = new Set([...loadedConnectionIds, ...missingConnections]);
  const unknownConnections = businessConnectionIds.filter((id) => !evidenced.has(id));
  const status: ExecutionRuntimeStatus = missingConnections.length > 0
    ? "stale"
    : businessConnectionIds.length > 0 && unknownConnections.length === 0
      ? "ok"
      : "unknown";
  const staleDetail = observations.find((observation) => observation.status === "stale")?.detail;

  return withProbeTiming(probe, {
    status,
    lastCheckedAt: probe.checkedAt,
    ...(loadedConnectionIds.length > 0 ? { loadedConnectionIds } : {}),
    ...(missingConnections.length > 0 ? { missingConnections } : {}),
    ...(unknownConnections.length > 0 ? { unknownConnections } : {}),
    ...(staleDetail ? { lastError: staleDetail } : {})
  });
}

export async function readMcpRuntimeStatus(
  probeFn?: McpRuntimeDependencies["probeExecutionRuntime"],
  diagnosticSteps?: DiagnosticStepObserver
) {
  const projectRoot = await resolveProjectRoot();
  const [project, digest, fileStatus, catalog, probe] = await Promise.all([
    observeDiagnosticStep(diagnosticSteps, "read_project", () => readProject(projectRoot)),
    observeDiagnosticStep(diagnosticSteps, "read_ktx_yaml", () => readKtxYamlDigest(projectRoot)),
    stat(path.join(projectRoot, "ktx.yaml")),
    observeDiagnosticStep(diagnosticSteps, "read_catalog_reloads", () =>
      readCatalogReloads(projectRoot)
    ).catch(() => undefined),
    observeDiagnosticStep(diagnosticSteps, "probe_execution", () => (probeFn ?? probeExecutionRuntime)())
  ]);
  // Spec 191 §11.2 — the execution surface carries three orthogonal facts:
  // whether the configuration is activated, whether the last reload operation
  // succeeded, and whether the target digest was verified with connection
  // level evidence.
  const reloadState = await observeDiagnosticStep(diagnosticSteps, "read_reload_state", () =>
    readReloadState(projectRoot, digest)
  );
  const connectionIds = project.connections.map((connection) => connection.id).sort();
  const policy = getPolicyRuntimeStatus();
  const endpoint = upstreamEndpoint();
  const catalogConnectionIds = catalog ? Object.keys(catalog.lastByConnection).sort() : [];

  return {
    endpoint: {
      ...(project.mcpEndpoint.url ? { publicUrl: project.mcpEndpoint.url } : {}),
      upstreamHost: endpoint.host,
      upstreamPort: endpoint.port
    },
    config: {
      projectRoot,
      ktxYamlDigest: digest,
      connectionIds,
      updatedAt: fileStatus.mtime.toISOString()
    },
    catalog: {
      ...(catalog?.last?.id ? { lastReloadId: catalog.last.id } : {}),
      ...(catalog?.last?.finishedAt ? { lastReloadAt: catalog.last.finishedAt } : {}),
      connectionIds: catalogConnectionIds,
      lastByConnection: Object.fromEntries(
        Object.entries(catalog?.lastByConnection ?? {}).map(([connectionId, run]) => [
          connectionId,
          { id: run.id, status: run.status, finishedAt: run.finishedAt }
        ])
      )
    },
    policy: {
      ...policy,
      healthy: isPolicyRuntimeHealthy(policy)
    },
    execution: {
      ...summarizeExecution(probe, connectionIds, digest),
      activation: reloadState.activation,
      reload: reloadState.reload,
      verification: reloadState.verification
    }
  };
}

function badRequest(reply: FastifyReply, message: string) {
  return reply.code(400).send({
    ok: false,
    error: { code: "bad_request", message }
  });
}

type ReloadAuditOutcome =
  | "succeeded"
  | "failed"
  | "already_running"
  | "unsupported"
  | "denied";

/**
 * The actor for a reload audit row.
 *
 * `trustedActorFromRequest` THROWS when the request carries no resolved
 * administrator (an unauthenticated attempt, or the bootstrap mode where no
 * owner exists yet). The refusal paths must still be audited, so the attempt
 * is recorded as `anonymous` — the same convention the OIDC routes use for a
 * login failure. The actor id is never taken from the request body or the
 * user agent.
 */
function reloadAuditActor(request: FastifyRequest): {
  actor: string;
  actorType: ConfigAuditActorType;
  actorIp?: string;
  requestId?: string;
  sessionId?: string | null;
} {
  try {
    return auditActorFields(trustedActorFromRequest(request));
  } catch {
    return {
      actor: "anonymous",
      actorType: "anonymous",
      ...(request.id ? { requestId: String(request.id) } : {})
    };
  }
}

/**
 * Spec 191 §12.1 — every path writes an audit record: success, failure, the
 * refusals and the timeout. The audit must never break the request, so a
 * failing audit write is logged instead of thrown.
 */
async function recordReloadAudit(
  request: FastifyRequest,
  input: {
    outcome: ReloadAuditOutcome;
    result?: McpRuntimeReloadResult;
    detail?: string;
    /** The activation statement BEFORE the reload, so the row shows the change. */
    previousActivation?: string;
  }
): Promise<void> {
  const result = input.result;
  const detail = input.detail ?? result?.detail;
  try {
    await recordConfigChange({
      filePath: "ktx.yaml",
      changeType: "execution_runtime_reload",
      assetKind: "governance",
      operation: input.outcome,
      writeStatus: input.outcome === "failed" ? "failed" : "committed",
      ...(input.outcome === "failed" ? { errorReason: detail ?? "执行层重载失败" } : {}),
      ...(result?.requestId ? { targetId: result.requestId } : {}),
      oldSummary: { activation: input.previousActivation ?? "unknown" },
      newSummary: {
        outcome: input.outcome,
        reloadStatus: result?.reloadStatus,
        configVerification: result?.configVerification,
        requestedDigest: result?.requestedDigest,
        actualDigest: result?.actualDigest,
        ...(detail ? { detail } : {})
      },
      ...reloadAuditActor(request),
      source: "mcp_runtime_reload_api"
    });
  } catch (error) {
    console.error("[mcp-runtime-reload] audit write failed", error);
  }
}

export async function runMcpRuntimeCanary(
  input: McpRuntimeCanaryInput,
  probeFn?: McpRuntimeDependencies["probeExecutionRuntime"]
) {
  const startedAt = Date.now();
  const projectRoot = await resolveProjectRoot();
  const project = await readProject(projectRoot);
  const configDigest = await readKtxYamlDigest(projectRoot);
  const checks: CanaryCheck[] = [];
  const connection = project.connections.find((item) => item.id === input.connectionId);
  if (!connection) {
    checks.push({ name: "config", status: "fail", detail: "连接不在当前 ktx.yaml 中" });
    return {
      connectionId: input.connectionId,
      ...(input.agentId ? { agentId: input.agentId } : {}),
      status: "fail" as const,
      checks,
      executionRuntimeAck: false,
      decisionReason: "config_missing"
    };
  }
  checks.push({ name: "config", status: "pass", detail: "连接存在于当前 ktx.yaml" });

  const catalog = await readCatalogReloads(projectRoot).catch(() => undefined);
  const reload = catalog?.lastByConnection[input.connectionId];
  if (!reload) {
    checks.push({ name: "catalog", status: "blocked", detail: "尚无该连接的 Catalog reload 记录" });
  } else if (reload.status === "success") {
    checks.push({ name: "catalog", status: "pass", detail: `最近 Catalog reload：${reload.id}` });
  } else {
    checks.push({ name: "catalog", status: "fail", detail: `最近 Catalog reload 失败：${reload.id}` });
  }

  if (input.agentId) {
    const permissions = await effectivePermissions({
      userId: input.agentId,
      tokenLabel: "mcp-runtime-canary",
      tokenHashPrefix: "mcp-runtime-canary"
    });
    const allowed = permissions.ok && permissions.permissions.connections.includes(input.connectionId);
    checks.push({
      name: "policy",
      status: allowed ? "pass" : "fail",
      detail: allowed ? "Agent 的生效权限包含该连接" : "Agent 的生效权限不包含该连接"
    });
    if (!allowed) {
      return {
        connectionId: input.connectionId,
        agentId: input.agentId,
        status: "fail" as const,
        checks,
        executionRuntimeAck: false,
        decisionReason: "policy_missing_connection"
      };
    }
  }

  const probeStartedAt = Date.now();
  const probe = await (probeFn ?? probeExecutionRuntime)({ force: true });
  if (probe.status !== "reachable") {
    checks.push({
      name: "execution_tools_list",
      status: "fail",
      detail: probe.error ?? "KTX MCP Runtime 不可用",
      durationMs: Date.now() - probeStartedAt
    });
    return {
      connectionId: input.connectionId,
      ...(input.agentId ? { agentId: input.agentId } : {}),
      status: "fail" as const,
      checks,
      executionRuntimeAck: false,
      decisionReason: probe.status === "unavailable" ? "execution_runtime_unavailable" : "upstream_error"
    };
  }
  checks.push({
    name: "execution_tools_list",
    status: "pass",
    detail: "KTX MCP Runtime 可达；此检查不证明连接已加载",
    durationMs: Date.now() - probeStartedAt
  });

  const observation = getExecutionRuntimeObservation(input.connectionId, configDigest);
  if (observation?.status === "stale") {
    checks.push({
      name: "execution_query",
      status: "fail",
      detail: observation.detail ?? "执行层未加载磁盘中已存在的连接"
    });
    return {
      connectionId: input.connectionId,
      ...(input.agentId ? { agentId: input.agentId } : {}),
      status: "fail" as const,
      checks,
      executionRuntimeAck: false,
      decisionReason: "execution_config_stale",
      remediation: {
        label: "重新检测执行层",
        detail: "配置已写入，执行层尚未加载。请在 MCP 调试台点「重载执行层」使其生效后，再执行一次只读查询验证。"
      }
    };
  }
  if (observation?.status === "ok") {
    checks.push({
      name: "execution_query",
      status: "pass",
      detail: `当前配置摘要已有成功只读查询证据（${observation.checkedAt}）`
    });
    return {
      connectionId: input.connectionId,
      ...(input.agentId ? { agentId: input.agentId } : {}),
      status: "pass" as const,
      checks,
      executionRuntimeAck: true,
      decisionReason: "allowed"
    };
  }

  checks.push({
    name: "execution_query",
    status: "blocked",
    detail: "当前 KTX 版本无连接加载自省，且当前配置摘要尚无成功查询证据"
  });
  return {
    connectionId: input.connectionId,
    ...(input.agentId ? { agentId: input.agentId } : {}),
    status: "blocked" as const,
    checks,
    executionRuntimeAck: false,
    decisionReason: "execution_canary_blocked",
    remediation: {
      label: "重新检测执行层",
      detail: "执行一次受控的只读查询，或升级到支持运行时配置自省的 KTX 版本。"
    },
    durationMs: Date.now() - startedAt
  };
}

async function refreshDetailReadinessAfterExecutionReloadDefault(
  projectRoot: string,
  input?: { checkedAt?: string }
): Promise<DetailReadinessReport> {
  // Dynamic import avoids a module-init cycle with `peekExecutionProbe`.
  const { refreshDetailReadinessAfterExecutionReload } = await import("../detail-readiness-runtime.js");
  return refreshDetailReadinessAfterExecutionReload(projectRoot, input);
}

export function registerMcpRuntimeRoutes(
  app: FastifyInstance,
  dependencies: McpRuntimeDependencies = {}
): void {
  app.get("/api/admin/mcp-runtime/status", async () => ({
    ok: true,
    data: await readMcpRuntimeStatus(dependencies.probeExecutionRuntime)
  }));

  app.post<{ Body: Partial<McpRuntimeCanaryInput> }>(
    "/api/admin/mcp-runtime/canary",
    async (request, reply) => {
      const connectionId = typeof request.body?.connectionId === "string"
        ? request.body.connectionId.trim()
        : "";
      if (!connectionId) return badRequest(reply, "缺少 connectionId");
      const mode = request.body?.mode ?? "connection";
      if (!["connection", "tools_list", "catalog", "query"].includes(mode)) {
        return badRequest(reply, "mode 无效");
      }
      const data = await runMcpRuntimeCanary({
        connectionId,
        mode,
        ...(typeof request.body?.agentId === "string" && request.body.agentId.trim()
          ? { agentId: request.body.agentId.trim() }
          : {}),
        ...(typeof request.body?.sourceName === "string" && request.body.sourceName.trim()
          ? { sourceName: request.body.sourceName.trim() }
          : {})
      }, dependencies.probeExecutionRuntime);
      return { ok: true, data };
    }
  );

  /**
   * Spec 191 §8/§12 — trigger an execution runtime reload.
   *
   * `/api/admin/*` does NOT imply owner-only: the global auth hook only
   * guarantees "an authenticated administrator". The owner check is explicit
   * and the auth mode is checked FIRST, because `requireOwner` reads
   * `request.lucyAdmin?.admin` and would answer 401 in open mode where there
   * is no owner account at all. The existing owner routes use the same
   * `resolveAuthMode() !== "required"` → 400 AUTH_NOT_CONFIGURED pattern.
   */
  app.post<{ Body: { connectionId?: string; reason?: string } }>(
    "/api/admin/mcp-runtime/reload",
    async (request, reply) => {
      if ((await resolveAuthMode()) !== "required") {
        await recordReloadAudit(request, {
          outcome: "denied",
          detail: "尚未配置所有者账户，无法重载执行层"
        });
        return reply.status(400).send({
          ok: false,
          error: { code: "AUTH_NOT_CONFIGURED", message: "请先完成管理员引导" }
        });
      }
      if (!(await requireOwner(request, reply, "仅所有者可重载执行层"))) {
        await recordReloadAudit(request, {
          outcome: "denied",
          detail: "仅所有者可重载执行层"
        });
        return;
      }

      const connectionId = typeof request.body?.connectionId === "string"
        ? request.body.connectionId.trim()
        : "";
      // The activation statement BEFORE the reload, so the audit row shows the
      // transition instead of a placeholder.
      const previousActivation = await resolveProjectRoot()
        .then((root) => readReloadState(root).then((state) => state.activation))
        .catch(() => undefined);
      const projectRoot = await resolveProjectRoot();
      const reloadFn = dependencies.reloadExecutionRuntime ?? reloadExecutionRuntime;
      const result = await reloadFn({
        ...(connectionId ? { connectionId } : {}),
        ...(typeof request.body?.reason === "string" ? { reason: request.body.reason } : {})
      });
      let effectiveResult = result;
      if (result.reloadStatus === "unsupported") {
        const requestId = result.requestId || `cli-${randomUUID()}`;
        const requestedDigest =
          result.requestedDigest ||
          (await readKtxYamlDigest(projectRoot).catch(() => ""));
        let fallback: { status: "reloaded" | "started" | "skipped" | "failed"; detail: string };
        try {
          const fallbackReloadFn =
            dependencies.reloadKtxMcpExecutionRuntime ??
            (await import("../ktx-mcp-reload.js")).reloadKtxMcpExecutionRuntime;
          fallback = await fallbackReloadFn(projectRoot, {
            ...(connectionId ? { connectionId } : {}),
            deadlineAt: Date.now() + 60_000
          });
        } catch (error) {
          fallback = {
            status: "failed",
            detail: error instanceof Error ? error.message : String(error)
          };
        }
        const finishedAt = new Date().toISOString();
        const durationMs = Math.max(
          0,
          Date.parse(finishedAt) - Date.parse(result.startedAt)
        );
        if (fallback.status === "reloaded" || fallback.status === "started") {
          const actualDigest = await readKtxYamlDigest(projectRoot).catch(
            () => requestedDigest
          );
          const digestMatched = Boolean(requestedDigest && actualDigest === requestedDigest);
          const configVerification = digestMatched ? "verified" : "unverified";
          const detail = digestMatched
            ? fallback.detail
            : [
                fallback.detail,
                requestedDigest && actualDigest
                  ? `磁盘配置在重载期间发生变化（请求 ${requestedDigest.slice(0, 12)}，实际 ${actualDigest.slice(0, 12)}）`
                  : "未能读取一致的 ktx.yaml 配置摘要"
              ]
                .filter(Boolean)
                .join("；");
          await persistReloadState(projectRoot, {
            activation: digestMatched ? "current" : "reload_required",
            ...(actualDigest ? { activationDigest: actualDigest } : {}),
            reload: {
              state: "succeeded",
              requestId,
              ...(actualDigest ? { digest: actualDigest } : {}),
              startedAt: result.startedAt,
              finishedAt,
              ...(detail ? { detail } : {})
            },
            verification: {
              state: configVerification,
              ...(actualDigest ? { digest: actualDigest } : {}),
              checkedAt: finishedAt,
              detail
            },
            ...(digestMatched && actualDigest ? { verifiedDigest: actualDigest } : {})
          }).catch((stateError) => {
            console.warn(
              "[mcp-runtime-reload] failed to persist fallback reload state:",
              stateError instanceof Error ? stateError.message : stateError
            );
          });
          effectiveResult = {
            ...result,
            requestId,
            requestedDigest,
            reloadStatus: "succeeded",
            configVerification,
            mcpReachable: "reachable",
            actualDigest,
            detail,
            finishedAt,
            durationMs
          };
        } else if (fallback.status === "skipped") {
          effectiveResult = {
            ...result,
            requestId,
            requestedDigest,
            reloadStatus: "unsupported",
            detail: fallback.detail,
            finishedAt,
            durationMs
          };
        } else {
          await persistReloadState(projectRoot, {
            activation: "reload_required",
            ...(requestedDigest ? { activationDigest: requestedDigest } : {}),
            reload: {
              state: "failed",
              requestId,
              ...(requestedDigest ? { digest: requestedDigest } : {}),
              startedAt: result.startedAt,
              finishedAt,
              detail: fallback.detail
            },
            verification: {
              state: "unverified",
              ...(requestedDigest ? { digest: requestedDigest } : {}),
              checkedAt: finishedAt,
              detail: fallback.detail
            }
          }).catch((stateError) => {
            console.warn(
              "[mcp-runtime-reload] failed to persist fallback reload failure state:",
              stateError instanceof Error ? stateError.message : stateError
            );
          });
          effectiveResult = {
            ...result,
            requestId,
            requestedDigest,
            reloadStatus: "failed",
            configVerification: "unverified",
            detail: fallback.detail,
            finishedAt,
            durationMs
          };
        }
      }
      await recordReloadAudit(request, {
        outcome: effectiveResult.reloadStatus,
        result: effectiveResult,
        ...(previousActivation ? { previousActivation } : {})
      });
      const linkage = await triggerSemanticExecutionLinkage(
        projectRoot,
        effectiveResult,
        trustedActorFromRequest(request).actorId
      ).catch(() => undefined);
      if (effectiveResult.reloadStatus === "succeeded") {
        const checkedAt = effectiveResult.finishedAt ?? new Date().toISOString();
        try {
          await (dependencies.refreshDetailReadinessAfterReload ?? refreshDetailReadinessAfterExecutionReloadDefault)(
            projectRoot,
            { checkedAt }
          );
        } catch {
          console.warn("[mcp-runtime-reload] detail readiness refresh failed");
          try {
            const readiness = await import("../detail-readiness-runtime.js");
            readiness.recordDetailReadinessRefreshFailure("reload_readiness_refresh_failed", checkedAt);
          } catch {
            // Keep the successful reload response; never leave a stale ready cache.
          }
        }
      }
      return {
        ok: true,
        data: linkage
          ? { ...effectiveResult, semanticExecutionLinkage: linkage }
          : effectiveResult
      };
    }
  );

  app.get("/api/admin/semantic-execution/status", async (request, reply) => {
    if (!(await requireOwnerForOps(request, reply, "仅所有者可查看语义执行门禁状态"))) return;
    const projectRoot = await resolveProjectRoot();
    return { ok: true, data: await getSemanticExecutionStatus(projectRoot) };
  });

  app.post<{
    Body: {
      mode?: string;
      sources?: string[];
      reason?: string;
      acknowledgeRisk?: boolean;
    };
  }>("/api/admin/semantic-execution/recover", async (request, reply) => {
    if ((await resolveAuthMode()) !== "required") {
      return reply.status(400).send({
        ok: false,
        error: { code: "AUTH_NOT_CONFIGURED", message: "请先完成管理员引导" }
      });
    }
    if (!(await requireOwner(request, reply, "仅所有者可执行语义门禁恢复"))) return;
    try {
      const projectRoot = await resolveProjectRoot();
      const data = await recoverSemanticExecution(
        projectRoot,
        trustedActorFromRequest(request).actorId,
        {
          ...(typeof request.body?.mode === "string"
            ? { mode: request.body.mode as SemanticExecutionRecoverMode }
            : {}),
          ...(Array.isArray(request.body?.sources) ? { sources: request.body.sources } : {}),
          ...(typeof request.body?.reason === "string" ? { reason: request.body.reason } : {}),
          acknowledgeRisk: request.body?.acknowledgeRisk === true
        }
      );
      return { ok: true, data };
    } catch (error) {
      if (error instanceof SemanticExecutionRecoverError) {
        reply.status(error.statusCode);
        return reply.send({ ok: false, error: { code: error.code, message: error.message } });
      }
      throw error;
    }
  });
}
