/**
 * Single mcp-proxy hook surface for Hive diversion (execution-wave M4).
 *
 * Authority: docs/specs/lucy-20261030-hive-query-execution-spec.md HQ-D10 / HQ-12
 *
 * After Lucy ACL admission, the proxy asks `resolveHiveToolRoute`. Hive
 * connections never fall through to KTX `sl_query`. Execution context
 * (compiled SQL + partition profiles + worker) is injected by tests or by a
 * future production wiring; missing context fails closed.
 */

import { randomUUID } from "node:crypto";
import { readHiveConnections, type HiveConnection } from "./config.js";
import type { ForcedFiltersPayload } from "../proxy/row-policy.js";
import { handleHiveMcpTool, resolveHiveMcpRoute, type HiveMcpBridgeResponse } from "./mcp-bridge.js";
import type { HiveExecutionTool } from "./execution.js";
import type { HiveJdbcWorker } from "./jdbc-worker.js";
import { readHivePublishedGeneration } from "./source-closure.js";
import type { HivePartitionProfile } from "./partition-profile.js";

export type HiveQueryAuthority = {
  physicalTables: readonly string[];
  predefinedMeasuresOnly: boolean;
  forcedFilters?: ForcedFiltersPayload;
};

export type HiveProxyExecutionContext = {
  compiledSqlForCall: (input: {
    tool: HiveExecutionTool;
    connectionId: string;
    projectRoot: string;
    connection: HiveConnection;
    authority?: HiveQueryAuthority;
    maxRows?: number;
    args: Record<string, unknown>;
  }) => Promise<
    | { ok: true; sql: string; agentCompiledSql?: string; generation?: string; profilesByPhysicalTable: Map<string, HivePartitionProfile> }
    | { ok: false; reason: string; detail: string }
  >;
  readAuthorizedSource?: (input: {
    projectRoot: string; connection: HiveConnection; authority: HiveQueryAuthority; args: Record<string, unknown>;
  }) => Promise<Record<string, unknown>>;
  jdbcWorker?: HiveJdbcWorker;
  workerForConnection?: (projectRoot: string, connection: HiveConnection) => Promise<HiveJdbcWorker | null>;
  deadlineMs?: number;
  maxRows?: number;
};

let registeredContext: HiveProxyExecutionContext | null = null;

/** Test / demo: register the execution context the proxy hook will use. */
export function registerHiveProxyExecutionContext(context: HiveProxyExecutionContext | null): void {
  registeredContext = context;
}

export function getHiveProxyExecutionContext(): HiveProxyExecutionContext | null {
  return registeredContext;
}

export type HiveProxyRouteDecision =
  | { action: "passthrough_ktx" }
  | {
      action: "serve_hive";
      connection: HiveConnection;
      response: HiveMcpBridgeResponse | { handled: true; result: null; payload: Record<string, unknown> };
    }
  | { action: "error"; reason: string; detail: string };

/**
 * Decide and optionally execute the Hive path for a tools/call.
 *
 * Returns `passthrough_ktx` when the connection is not Hive — caller must not
 * change behaviour. Any Hive connection returns `serve_hive` or `error` and
 * must not be forwarded upstream.
 */
export async function resolveAndMaybeServeHiveTool(input: {
  projectRoot: string;
  tool: HiveExecutionTool;
  connectionId: string | null | undefined;
  args: Record<string, unknown>;
  correlationId?: string;
  maxRows?: number;
  authorize?: (connectionId: string) => Promise<HiveQueryAuthority | undefined>;
  beforeExecution?: () => boolean;
  /** Aborts when the MCP client goes away; cancels the running HS2 operation. */
  signal?: AbortSignal;
}): Promise<HiveProxyRouteDecision> {
  const route = await resolveHiveMcpRoute(input.projectRoot, input.connectionId);
  if (route.route === "ktx") return { action: "passthrough_ktx" };
  if (route.route === "error") {
    return { action: "error", reason: route.reason, detail: route.detail };
  }

  const context = registeredContext;
  if (!context) {
    return {
      action: "serve_hive",
      connection: route.connection,
      response: {
        handled: true,
        result: null,
        payload: {
          ok: false,
          reason: "hive_execution_context_unavailable",
          detail:
            "Hive connection resolved but no execution context is registered (compiled SQL / partition profiles / JDBC worker)",
          jdbcInvokeCount: 0,
          dialect: "hive"
        }
      }
    };
  }

  const authority = await input.authorize?.(route.connection.id);
  if (input.authorize && !authority) {
    return { action: "error", reason: "hive_authorized_query_required", detail: "Hive data permission is required" };
  }
  if (input.tool === "lucy_read_source") {
    // REQ-0278 §4.2 — `lucy_read_source` on Hive MUST NEVER fall through into
    // `compiledSqlForCall` (zero business-row SQL / zero JDBC guarantee).
    if (!authority || !context.readAuthorizedSource) {
      return {
        action: "serve_hive",
        connection: route.connection,
        response: {
          handled: true,
          result: null,
          payload: {
            ok: false,
            reason: "scoped_metadata_projection_failed",
            detail: "Hive readAuthorizedSource handler is unavailable; failing closed without SQL compilation",
            jdbcInvokeCount: 0,
            dialect: "hive"
          }
        }
      };
    }
    return {
      action: "serve_hive", connection: route.connection,
      response: { handled: true, result: null, payload: await context.readAuthorizedSource({
        projectRoot: input.projectRoot, connection: route.connection, authority, args: input.args
      }) }
    };
  }
  const compiled = await context.compiledSqlForCall({
    tool: input.tool,
    connectionId: route.connection.id,
    projectRoot: input.projectRoot,
    connection: route.connection,
    authority,
    maxRows: input.maxRows,
    args: input.args
  });
  if (!compiled.ok) {
    return {
      action: "serve_hive",
      connection: route.connection,
      response: {
        handled: true,
        result: null,
        payload: {
          ok: false,
          reason: compiled.reason,
          detail: compiled.detail,
          jdbcInvokeCount: 0,
          dialect: "hive"
        }
      }
    };
  }

  const worker = context.jdbcWorker ?? await context.workerForConnection?.(input.projectRoot, route.connection);
  if (!worker) return { action: "error", reason: "hive_connection_invalid", detail: "Hive execution connection is unavailable" };
  if (context.workerForConnection) {
    const generation = compiled.generation ? await readHivePublishedGeneration(input.projectRoot, route.connection.id) : null;
    const current = await readHiveConnections(input.projectRoot);
    if ((compiled.generation && (!generation?.ok || generation.value.generation !== compiled.generation))
      || !current.ok || JSON.stringify(current.value.connections.find(({ id }) => id === route.connection.id)) !== JSON.stringify(route.connection)
      || (input.beforeExecution && !input.beforeExecution())) {
      return { action: "error", reason: "hive_authorization_changed", detail: "Hive authorization changed before execution" };
    }
  }

  const response = await handleHiveMcpTool({
    tool: input.tool,
    connectionId: route.connection.id,
    compiledSql: compiled.sql,
    agentCompiledSql: compiled.agentCompiledSql,
    profilesByPhysicalTable: compiled.profilesByPhysicalTable,
    jdbcWorker: input.signal ? cancelOnAbort(worker, input.signal) : worker,
    deadlineMs: context.deadlineMs,
    maxRows: context.maxRows ?? input.maxRows,
    // JSON-RPC ids repeat across clients; cancel must reach only this call.
    correlationId: `${input.correlationId ?? "hive"}:${randomUUID()}`
  });

  return { action: "serve_hive", connection: route.connection, response };
}

function cancelOnAbort(worker: HiveJdbcWorker, signal: AbortSignal): HiveJdbcWorker {
  return {
    kind: worker.kind,
    cancel: worker.cancel?.bind(worker),
    async execute(request) {
      if (signal.aborted) {
        return {
          ok: false,
          failure: { reason: "hive_jdbc_canceled", detail: "The MCP client disconnected before execution", terminalState: "canceled" }
        };
      }
      const onAbort = () => {
        if (request.correlationId) worker.cancel?.(request.correlationId);
      };
      signal.addEventListener("abort", onAbort, { once: true });
      try {
        return await worker.execute(request);
      } finally {
        signal.removeEventListener("abort", onAbort);
      }
    }
  };
}

export function firstConnectionIdFromArgs(args: unknown): string | null {
  if (!args || typeof args !== "object" || Array.isArray(args)) return null;
  const record = args as Record<string, unknown>;
  for (const key of ["connectionId", "connection_id", "connection"]) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}
