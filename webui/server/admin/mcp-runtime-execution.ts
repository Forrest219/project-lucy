/**
 * Lightweight MCP runtime execution/steps reader shared by the Admin runtime
 * status route and the isolated diagnostic collector worker.
 *
 * Deliberately avoids importing the ACL compiler, audit store and Fastify
 * routes: the diagnostic child only needs the execution status, so its cold
 * startup must stay small on 2C throttled containers. `mcp-runtime.ts`
 * re-exports the public types and composes this core with the policy status.
 */
import { stat } from "node:fs/promises";
import path from "node:path";
import { readCatalogReloads } from "../catalog-reload.js";
import { OPS_EVIDENCE_CONNECTION_ID } from "../ops-evidence/contract.js";
import { isTelemetryConnectionId } from "../../src/lib/builtinIds.js";
import { listExecutionRuntimeObservations, readKtxYamlDigest } from "../mcp-runtime-state.js";
import { readProject, resolveProjectRoot } from "../project-read.js";
import { readReloadState } from "./mcp-runtime-reload.js";
import type { OpsStepName } from "../runtime/ops-step-journal.js";

export type DiagnosticStepObserver = {
  runStep<T>(step: OpsStepName, body: () => Promise<T>): Promise<T>;
};

export type ExecutionRuntimeStatus = "unknown" | "ok" | "stale" | "unavailable" | "error";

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

export type McpRuntimeExecutionStatus = {
  status: ExecutionRuntimeStatus;
  lastCheckedAt: string;
  lastError?: string;
  loadedConnectionIds?: string[];
  missingConnections?: string[];
  unknownConnections?: string[];
  activation: Awaited<ReturnType<typeof readReloadState>>["activation"];
  reload: Awaited<ReturnType<typeof readReloadState>>["reload"];
  verification: Awaited<ReturnType<typeof readReloadState>>["verification"];
  timing?: ProbeTimingView;
};

export type McpRuntimeStatusCore = {
  endpoint: {
    publicUrl?: string;
    upstreamHost: string;
    upstreamPort: number;
  };
  config: {
    projectRoot: string;
    ktxYamlDigest: string;
    connectionIds: string[];
    updatedAt: string;
  };
  catalog: {
    lastReloadId?: string;
    lastReloadAt?: string;
    connectionIds: string[];
    lastByConnection: Record<string, { id: string; status: string; finishedAt: string }>;
  };
  execution: McpRuntimeExecutionStatus;
};

async function observeDiagnosticStep<T>(
  observer: DiagnosticStepObserver | undefined,
  step: OpsStepName,
  body: () => Promise<T>
): Promise<T> {
  return observer ? observer.runStep(step, body) : body();
}

export function positiveInteger(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

export function upstreamEndpoint(): { host: string; port: number; url: string } {
  const host = process.env.LUCY_PROXY_UPSTREAM_HOST?.trim() || "127.0.0.1";
  const port = positiveInteger(process.env.LUCY_PROXY_UPSTREAM_PORT, 7878);
  const urlHost = host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
  return { host, port, url: `http://${urlHost}:${port}/mcp` };
}

export type ProbeTimingView = {
  localCongestion: boolean;
  scheduleLagMs: number;
  phase: ExecutionProbeTiming["phase"];
  elapsedMs: number;
};

export function withProbeTiming<T extends Record<string, unknown>>(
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

export function summarizeExecution(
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

export async function readMcpRuntimeStatusCore(
  probeFn?: (options?: { force?: boolean }) => Promise<ExecutionProbeResult>,
  diagnosticSteps?: DiagnosticStepObserver
): Promise<McpRuntimeStatusCore> {
  const projectRoot = await resolveProjectRoot();
  const [project, digest, fileStatus, catalog, probe] = await Promise.all([
    observeDiagnosticStep(diagnosticSteps, "read_project", () => readProject(projectRoot)),
    observeDiagnosticStep(diagnosticSteps, "read_ktx_yaml", () => readKtxYamlDigest(projectRoot)),
    stat(path.join(projectRoot, "ktx.yaml")),
    observeDiagnosticStep(diagnosticSteps, "read_catalog_reloads", () =>
      readCatalogReloads(projectRoot)
    ).catch(() => undefined),
    observeDiagnosticStep(diagnosticSteps, "probe_execution", () => {
      if (!probeFn) throw new Error("mcp_runtime_probe_unavailable");
      return probeFn();
    })
  ]);
  // Spec 191 §11.2 — the execution surface carries three orthogonal facts:
  // whether the configuration is activated, whether the last reload operation
  // succeeded, and whether the target digest was verified with connection
  // level evidence.
  const reloadState = await observeDiagnosticStep(diagnosticSteps, "read_reload_state", () =>
    readReloadState(projectRoot, digest)
  );
  const connectionIds = project.connections.map((connection) => connection.id).sort();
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
    execution: {
      ...summarizeExecution(probe, connectionIds, digest),
      activation: reloadState.activation,
      reload: reloadState.reload,
      verification: reloadState.verification
    }
  };
}

/** Execution-only reader used by the isolated diagnostic collector worker. */
export async function readMcpRuntimeExecutionStatus(
  probeFn?: (options?: { force?: boolean }) => Promise<ExecutionProbeResult>,
  diagnosticSteps?: DiagnosticStepObserver
): Promise<McpRuntimeExecutionStatus> {
  return (await readMcpRuntimeStatusCore(probeFn, diagnosticSteps)).execution;
}
