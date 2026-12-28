/**
 * REQ-030-012 — Discovery-face helpers for mcp-proxy (keep mcp-proxy diffs local).
 *
 * 并行 P0-2 可能同改 mcp-proxy.ts：本模块承接裁剪逻辑，proxy 只做薄调用。
 */

import {
  admitSourceForDiscovery,
  applyDiscoveryTrim,
  FIELD_EXPOSURE_UNAVAILABLE,
  loadServingGeneration,
  rewriteExamples,
  type ActivatedSnapshot,
  type SourceRef
} from "./field-exposure.js";
import { readConnections, resolveProjectRoot } from "../project.js";
import { resolveConnectionEngine } from "../semantic-table-name.js";
import {
  enrichPayloadWithStarRocksDialect,
  starRocksFailClosedDialectHint,
  type StarRocksFailClosedDialectHint
} from "./upstream-dialect.js";
import {
  projectScopedReadSourcePayload,
  SCOPED_METADATA_PROJECTION_FAILED,
  type LocalAuthoritativeSource,
  type ScopedProjectionErrorReason
} from "./scoped-read-source-projection.js";
import { projectReadSourceJoins, type RelationScope } from "./read-source-joins.js";
import type { QueryGuardConfig } from "./query-guard.js";

export type DiscoveryAdmitResult =
  | { allow: true; snapshot: ActivatedSnapshot; source: SourceRef }
  | { allow: false; reason: typeof FIELD_EXPOSURE_UNAVAILABLE };

export async function admitReadSourceDiscovery(args: {
  connectionId?: string;
  schema?: string;
  sourceName?: string;
}): Promise<DiscoveryAdmitResult> {
  const snapshot = await loadServingGeneration();
  const connectionId = args.connectionId?.trim() ?? "";
  const schema = args.schema?.trim() ?? "";
  const sourceName = args.sourceName?.trim() ?? "";
  if (!connectionId || !schema || !sourceName) {
    // Incomplete identity: only fail if instance has trimmed／fault (conservative).
    const { snapshotHasAnyTrimmedOrExpectedFault } = await import("./field-exposure.js");
    if (snapshotHasAnyTrimmedOrExpectedFault(snapshot)) {
      return { allow: false, reason: FIELD_EXPOSURE_UNAVAILABLE };
    }
    return {
      allow: true,
      snapshot,
      source: { connectionId, schema, sourceName }
    };
  }
  const admitted = admitSourceForDiscovery(
    { connectionId, schema, sourceName },
    snapshot,
    "lucy_read_source"
  );
  if (!admitted.allow) {
    return { allow: false, reason: admitted.reason };
  }
  return {
    allow: true,
    snapshot,
    source: { connectionId, schema, sourceName }
  };
}

/**
 * Downlink trim for lucy_read_source / Hive column payloads.
 * On failure: returns denial body — NEVER the original full payload (D22／SC-22).
 */
export async function trimDiscoveryPayload(options: {
  toolName: string;
  payload: unknown;
  connectionId?: string;
  schema?: string;
  sourceName?: string;
  carrierKind?: "read_source_columns" | "hive_columns";
  /** 连接引擎；缺省时按 connectionId 从 ktx.yaml 解析（D3）。 */
  engine?: string | null;
  /**
   * REQ-0278 §4.2 — Set when ACL allowed `lucy_read_source` on a row-policy
   * protected (`FinalRows ≠ TRUE`) source. Enforces recursive typed-whitelist
   * multi-carrier projection even when `fullInventory` is true.
   */
  rowPolicyScopedReadSource?: boolean;
  /**
   * REQ-0282 §3.2.3 — pin the same-generation field-exposure snapshot the
   * request already authorized against; the downlink projection must not
   * re-read a newer generation.
   */
  snapshot?: ActivatedSnapshot;
  /**
   * REQ-0282 §3.2.3 — request-pinned local authority + queryGuard. When
   * provided (including an explicit `null`), the projection never re-reads
   * disk, so a concurrent publish cannot mix generations.
   */
  authoritativeSource?: LocalAuthoritativeSource | null;
  authoritativeQueryGuard?: QueryGuardConfig | null;
  relationScope?: () => Promise<RelationScope | undefined>;
}): Promise<
  | { ok: true; payload: unknown; exposureDigest: string | null }
  | {
      ok: false;
      reason: ScopedProjectionErrorReason;
      /** D3 fail-closed：StarRocks 源固定提示，不含列名清单。 */
      dialectHint?: StarRocksFailClosedDialectHint;
    }
> {
  const engine = await resolveDialectEngine(options.connectionId, options.engine);
  const snapshot = options.snapshot ?? await loadServingGeneration();
  const connectionId = options.connectionId?.trim() ?? "";
  const schema = options.schema?.trim() ?? "";
  const sourceName = options.sourceName?.trim() ?? "";
  const scopedMode = options.rowPolicyScopedReadSource === true && options.toolName === "lucy_read_source";

  async function projectOrdinary(payload: unknown, digest: string | null) {
    if (options.toolName === "lucy_read_source" && options.carrierKind !== "hive_columns") {
      try {
        await projectReadSourceJoins(payload, sourceName, options.relationScope);
      } catch {
        return { ok: false, reason: FIELD_EXPOSURE_UNAVAILABLE } as const;
      }
    }
    return enrichSuccess(payload, engine, digest);
  }
  if (!connectionId || !sourceName) {
    if (scopedMode) {
      return {
        ok: false,
        reason: SCOPED_METADATA_PROJECTION_FAILED,
        ...(engine === "starrocks" ? { dialectHint: starRocksFailClosedDialectHint() } : {})
      };
    }
    // Incomplete identity: fail-closed when instance has trimmed／期望故障（D22／SC-21）。
    const { snapshotHasAnyTrimmedOrExpectedFault } = await import("./field-exposure.js");
    if (snapshotHasAnyTrimmedOrExpectedFault(snapshot)) {
      return {
        ok: false,
        reason: FIELD_EXPOSURE_UNAVAILABLE,
        ...(engine === "starrocks" ? { dialectHint: starRocksFailClosedDialectHint() } : {})
      };
    }
    return projectOrdinary(options.payload, null);
  }
  const admitted = admitSourceForDiscovery(
    { connectionId, schema: schema || "_", sourceName },
    snapshot,
    options.toolName
  );
  if (!admitted.allow) {
    return {
      ok: false,
      reason: admitted.reason,
      ...(engine === "starrocks" ? { dialectHint: starRocksFailClosedDialectHint() } : {})
    };
  }
  if (scopedMode) {
    const projectRoot = await resolveProjectRoot().catch(() => undefined);
    const projected = await projectScopedReadSourcePayload({
      payload: options.payload,
      carrierKind: options.carrierKind ?? "read_source_columns",
      connectionId,
      sourceName,
      schema: schema || undefined,
      engine,
      projectRoot,
      exposureDecision: admitted.decision,
      ...(options.authoritativeSource !== undefined
        ? { authoritativeSource: options.authoritativeSource }
        : {}),
      ...(options.authoritativeQueryGuard !== undefined
        ? { authoritativeQueryGuard: options.authoritativeQueryGuard }
        : {})
    });
    if (!projected.ok) {
      return {
        ok: false,
        reason: projected.reason,
        ...(engine === "starrocks" ? { dialectHint: starRocksFailClosedDialectHint() } : {})
      };
    }
    return enrichSuccess(projected.payload, engine, admitted.exposure.digest);
  }
  if (admitted.decision.fullInventory) {
    return projectOrdinary(options.payload, admitted.exposure.digest);
  }
  const trimmed = applyDiscoveryTrim(
    options.payload,
    admitted.decision,
    options.carrierKind ?? "read_source_columns"
  );
  if (!trimmed.ok) {
    return {
      ok: false,
      reason: trimmed.reason,
      ...(engine === "starrocks" ? { dialectHint: starRocksFailClosedDialectHint() } : {})
    };
  }
  return projectOrdinary(trimmed.payload, admitted.exposure.digest);
}

function enrichSuccess(
  payload: unknown,
  engine: string | undefined,
  exposureDigest: string | null
): { ok: true; payload: unknown; exposureDigest: string | null } {
  const enriched = enrichPayloadWithStarRocksDialect(payload, engine);
  return { ok: true, payload: enriched.payload, exposureDigest };
}

async function resolveDialectEngine(
  connectionId: string | undefined,
  explicitEngine: string | null | undefined
): Promise<string | undefined> {
  if (explicitEngine) return resolveConnectionEngine({ engine: explicitEngine });
  const id = connectionId?.trim();
  if (!id) return undefined;
  try {
    const projectRoot = await resolveProjectRoot();
    const connections = await readConnections(projectRoot);
    return resolveConnectionEngine(connections.find((connection) => connection.id === id) ?? undefined);
  } catch {
    return undefined;
  }
}

export async function rewriteCatalogExamplesForExposure(
  examples: string[]
): Promise<string[]> {
  const snapshot = await loadServingGeneration();
  return rewriteExamples(examples, snapshot);
}
