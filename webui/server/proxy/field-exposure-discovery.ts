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
  resolveDiscoverySourceSchema,
  rewriteExamples,
  type ActivatedSnapshot,
  type ExposureMode,
  type SourceRef
} from "./field-exposure.js";
import { readConnections, resolveProjectRoot } from "../project.js";
import { resolveConnectionEngine } from "../semantic-table-name.js";
import {
  enrichPayloadWithStarRocksDialect,
  starRocksFailClosedDialectHint,
  type StarRocksFailClosedDialectHint
} from "./upstream-dialect.js";

/** Send-barrier lease: original view + mode + digest must still hold. */
type DiscoveryAdmissionLease = {
  generationId: string;
  mode: ExposureMode;
  fullInventory: boolean;
  digest: string | null;
};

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
  const schemaRaw = args.schema?.trim() ?? "";
  const sourceName = args.sourceName?.trim() ?? "";
  if (!connectionId || !sourceName) {
    // Incomplete identity: only fail if instance has trimmed／fault (conservative).
    const { snapshotHasAnyTrimmedOrExpectedFault } = await import("./field-exposure.js");
    if (snapshotHasAnyTrimmedOrExpectedFault(snapshot)) {
      return { allow: false, reason: FIELD_EXPOSURE_UNAVAILABLE };
    }
    return {
      allow: true,
      snapshot,
      source: { connectionId, schema: schemaRaw, sourceName }
    };
  }
  const resolvedSchema = resolveDiscoverySourceSchema(
    connectionId,
    schemaRaw,
    sourceName,
    snapshot
  );
  if (!resolvedSchema.ok) {
    return { allow: false, reason: resolvedSchema.reason };
  }
  const schema = resolvedSchema.schema;
  if (!schema) {
    // Still unresolved after unique-key lookup — same incomplete-identity gate.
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
 * On failure: returns denial body — NEVER the original full payload (D22／SC-22／REQ-0272).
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
   * REQ-0272 — optional hook between trim and send-barrier recheck (tests／fault injection).
   * Production callers omit this; the serving generation is always reloaded before success.
   */
  recheckBeforeSend?: () => void | Promise<void>;
}): Promise<
  | { ok: true; payload: unknown; exposureDigest: string | null; fullInventory?: true }
  | {
      ok: false;
      reason: typeof FIELD_EXPOSURE_UNAVAILABLE;
      /** D3 fail-closed：StarRocks 源固定提示，不含列名清单。 */
      dialectHint?: StarRocksFailClosedDialectHint;
    }
> {
  const engine = await resolveDialectEngine(options.connectionId, options.engine);
  const snapshot = await loadServingGeneration();
  const connectionId = options.connectionId?.trim() ?? "";
  const schemaRaw = options.schema?.trim() ?? "";
  const sourceName = options.sourceName?.trim() ?? "";
  const deny = (reason: typeof FIELD_EXPOSURE_UNAVAILABLE = FIELD_EXPOSURE_UNAVAILABLE) => ({
    ok: false as const,
    reason,
    ...(engine === "starrocks" ? { dialectHint: starRocksFailClosedDialectHint() } : {})
  });
  if (!connectionId || !sourceName) {
    // Incomplete identity: fail-closed when instance has trimmed／期望故障（D22／SC-21）。
    const { snapshotHasAnyTrimmedOrExpectedFault } = await import("./field-exposure.js");
    if (snapshotHasAnyTrimmedOrExpectedFault(snapshot)) {
      return deny();
    }
    return enrichSuccess(options.payload, engine, null);
  }
  // Missing schema: reuse unique trusted ledger key; never invent "_" (REQ-0272 final CR).
  const resolvedSchema = resolveDiscoverySourceSchema(
    connectionId,
    schemaRaw,
    sourceName,
    snapshot
  );
  if (!resolvedSchema.ok) {
    return deny(resolvedSchema.reason);
  }
  const authorizedSource = {
    connectionId,
    schema: resolvedSchema.schema,
    sourceName
  };
  const admitted = admitSourceForDiscovery(
    authorizedSource,
    snapshot,
    options.toolName
  );
  if (!admitted.allow) {
    return deny(admitted.reason);
  }
  const lease: DiscoveryAdmissionLease = {
    generationId: snapshot.generationId,
    mode: admitted.decision.mode,
    fullInventory: admitted.decision.fullInventory,
    digest: admitted.exposure.digest
  };
  if (admitted.decision.fullInventory) {
    if (options.recheckBeforeSend) await options.recheckBeforeSend();
    const recheck = await recheckDiscoveryAdmission(authorizedSource, options.toolName, lease);
    if (!recheck.ok) return deny(recheck.reason);
    return { ...enrichSuccess(options.payload, engine, recheck.exposureDigest), fullInventory: true };
  }
  const trimmed = applyDiscoveryTrim(
    options.payload,
    admitted.decision,
    options.carrierKind ?? "read_source_columns",
    { authorizedSource }
  );
  if (!trimmed.ok) {
    return deny(trimmed.reason);
  }
  if (options.recheckBeforeSend) await options.recheckBeforeSend();
  const recheck = await recheckDiscoveryAdmission(authorizedSource, options.toolName, lease);
  if (!recheck.ok) return deny(recheck.reason);
  return enrichSuccess(trimmed.payload, engine, recheck.exposureDigest);
}

async function recheckDiscoveryAdmission(
  source: SourceRef,
  toolName: string,
  lease: DiscoveryAdmissionLease
): Promise<
  | { ok: true; exposureDigest: string | null }
  | { ok: false; reason: typeof FIELD_EXPOSURE_UNAVAILABLE }
> {
  const snapshot = await loadServingGeneration();
  // Generation / view rotation mid-flight → discard (even if digest bytes match).
  if (snapshot.generationId !== lease.generationId) {
    return { ok: false, reason: FIELD_EXPOSURE_UNAVAILABLE };
  }
  const admitted = admitSourceForDiscovery(source, snapshot, toolName);
  if (!admitted.allow) {
    return { ok: false, reason: admitted.reason };
  }
  // Strict bind: mode + fullInventory + digest (null ↔ non-null is drift, e.g. full→trim).
  if (admitted.decision.fullInventory !== lease.fullInventory) {
    return { ok: false, reason: FIELD_EXPOSURE_UNAVAILABLE };
  }
  if (admitted.decision.mode !== lease.mode) {
    return { ok: false, reason: FIELD_EXPOSURE_UNAVAILABLE };
  }
  if (admitted.exposure.digest !== lease.digest) {
    return { ok: false, reason: FIELD_EXPOSURE_UNAVAILABLE };
  }
  return { ok: true, exposureDigest: admitted.exposure.digest };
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
