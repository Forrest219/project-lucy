/**
 * REQ-0377 T4 — `data_query_compile` access_log column isolation.
 *
 * Compile rows are minimal and contain ZERO SQL text and ZERO filter literal
 * fragments. Only the required server facts are populated; every other
 * nullable column is explicitly cleared to NULL.
 */
import { DATA_QUERY_COMPILE_TOOL, COMPILE_DECISION_REASONS } from "./constants.js";

export const COMPILE_DELIVERY_STATUSES = [
  "prepared",
  "sent",
  "acknowledged",
  "unknown"
] as const;

export type CompileDeliveryStatus = (typeof COMPILE_DELIVERY_STATUSES)[number];

export function normalizeCompileDeliveryStatus(value: unknown): CompileDeliveryStatus {
  return (COMPILE_DELIVERY_STATUSES as readonly string[]).includes(value as string)
    ? (value as CompileDeliveryStatus)
    : "unknown";
}

const REGISTERED_DECISION_REASONS = new Set<string>([
  "allowed",
  ...COMPILE_DECISION_REASONS
]);

export function normalizeCompileDecisionReason(value: unknown): string | null {
  if (typeof value !== "string" || !value) return null;
  return REGISTERED_DECISION_REASONS.has(value) ? value : null;
}

/**
 * Columns that may be populated on a compile access_log row. Everything not
 * in this set is cleared to NULL. These are all server-trusted facts or the
 * required execution/delivery/SQL-observation columns mandated by Spec §同步发送与审计 #4/#5.
 */
export const COMPILE_ACCESS_LOG_ALLOWED_COLUMNS: ReadonlySet<string> = new Set([
  // Required columns (NOT NULL schema).
  "ts",
  "userId",
  "tool",
  "outcome",
  "durationMs",
  "requestId",
  // Trusted server correlation facts.
  "traceId",
  "ledgerSeq",
  "operationId",
  "ingressEventId",
  "endpointId",
  "attemptId",
  "rpcRequestId",
  // Approved permission summary only.
  "permissionSnapshotHash",
  // Registered decision reason.
  "decisionReason",
  // Compile execution / delivery / SQL observation columns.
  "executionStatus",
  "deliveryStatus",
  "sqlMissingReason",
  "sqlSent",
  "sqlExec"
]);

const ALL_COLUMN_KEYS = [
  "ts",
  "userId",
  "tokenLabel",
  "tokenHashPrefix",
  "lucySessionId",
  "lucyTurnId",
  "turnAttributionMode",
  "turnAttributionConfidence",
  "turnAttributionReason",
  "associationStatus",
  "originalTurnId",
  "originalAttributionMode",
  "originalAssociationStatus",
  "originalAttributionConfidence",
  "originalReason",
  "effectiveTurnId",
  "effectiveAttributionMode",
  "effectiveAssociationStatus",
  "effectiveAttributionConfidence",
  "effectiveReason",
  "lucyPlatform",
  "client",
  "clientVersion",
  "reportedClient",
  "reportedClientVersion",
  "clientIp",
  "clientForwardedFor",
  "userAgent",
  "deviceName",
  "tool",
  "tables",
  "argsSummary",
  "argsExec",
  "attempts",
  "queryHash",
  "queryLength",
  "queryOperation",
  "queryPreview",
  "queryArtifactRef",
  "generatedSql",
  "outcome",
  "errorDetail",
  "durationMs",
  "responseBytes",
  "responseRowCount",
  "responseColumnCount",
  "responseTruncated",
  "requestId",
  "traceId",
  "roleIds",
  "permissionSnapshotHash",
  "effectiveTablesCount",
  "decisionReason",
  "policyVersion",
  "capabilityDigest",
  "skillUri",
  "skillVersion",
  "skillFileVersion",
  "skillAction",
  "skillRolesAllowed",
  "matchedRoleId",
  "compilerReason",
  "failureDimension",
  "appliedVersion",
  "appliedBusinessDate",
  "appliedValueKind",
  "actorId",
  "actorKind",
  "wikiInjectedKeys",
  "wikiVersions",
  "evalMark",
  "isSlowCall",
  "slowBasis",
  "resultEmpty",
  "turnWallClockMs",
  "attemptId",
  "parentAttemptId",
  "eventType",
  "instanceId",
  "credentialPrincipalId",
  "classificationVersion",
  "attributionRuleVersion",
  "transportSubType",
  "transportStatus",
  "authorizationStatus",
  "executionStatus",
  "usabilityStatus",
  "primaryStatus",
  "derivationVersion",
  "deliveryStatus",
  "nullReason",
  "legacyOutcome",
  "errorCategory",
  "ipSource",
  "trustedSource",
  "rejectionFingerprint",
  "callAccessClass",
  "digestKind",
  "digestVersion",
  "previewVersion",
  "ingressEventId",
  "operationId",
  "ingressKind",
  "directWrite",
  "endpointId",
  "ledgerSeq",
  "clientCallId",
  "clientEventId",
  "upstreamOperationId",
  "rpcRequestId",
  "retryOf",
  "reportedRole",
  "observedRoleIds",
  "observedProtocol",
  "inferredClient",
  "inferenceMethod",
  "inferenceConfidence",
  "inferenceRuleVersion",
  "shapeMode",
  "sqlText",
  "sqlMissingReason",
  "sqlSent",
  "sqlExec",
  "errorDetailReplaced",
  "avSourcesJson",
  "avCaliberRefJson",
  "avCutoffStatus",
  "sqlOriginalBytes",
  "sqlSha256",
  "responseColumnsJson",
  "nextStepKind",
  "timeoutDiagnosticsJson",
  "costCaptureJson"
] as const;

export interface CompileAccessLogOverrides {
  ts: string;
  userId: string;
  outcome: "ok" | "denied" | "error";
  durationMs: number;
  requestId: string;
  traceId?: string | null;
  ledgerSeq?: number | null;
  operationId?: string | null;
  ingressEventId?: string | null;
  endpointId?: string | null;
  attemptId?: string | null;
  rpcRequestId?: string | null;
  permissionSnapshotHash?: string | null;
  decisionReason?: string | null;
  deliveryStatus?: string;
}

/**
 * Return a fresh rowParams object where every non-allowed nullable column is
 * NULL and the compile-specific required values are pinned.
 */
export function isolateCompileAccessLogRowParams(
  baseRowParams: Record<string, unknown>,
  overrides: CompileAccessLogOverrides
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const keys = new Set<string>([
    ...Object.keys(baseRowParams),
    ...ALL_COLUMN_KEYS
  ]);
  for (const key of keys) {
    out[key] = null;
  }
  // Required columns.
  out.ts = overrides.ts;
  out.userId = overrides.userId;
  out.tool = DATA_QUERY_COMPILE_TOOL;
  out.outcome = overrides.outcome;
  out.durationMs = overrides.durationMs;
  out.requestId = overrides.requestId;
  // Trusted server correlation facts.
  if (overrides.traceId) out.traceId = overrides.traceId;
  if (typeof overrides.ledgerSeq === "number") out.ledgerSeq = overrides.ledgerSeq;
  if (overrides.operationId) out.operationId = overrides.operationId;
  if (overrides.ingressEventId) out.ingressEventId = overrides.ingressEventId;
  if (overrides.endpointId) out.endpointId = overrides.endpointId;
  if (overrides.attemptId) out.attemptId = overrides.attemptId;
  if (overrides.rpcRequestId) out.rpcRequestId = overrides.rpcRequestId;
  if (overrides.permissionSnapshotHash) out.permissionSnapshotHash = overrides.permissionSnapshotHash;
  out.decisionReason = normalizeCompileDecisionReason(overrides.decisionReason);
  // Fixed compile observation columns (business SQL is never executed here).
  out.executionStatus = "not_executed";
  out.sqlSent = "no";
  out.sqlExec = "not_executed";
  out.sqlMissingReason = "tool_not_applicable";
  out.deliveryStatus = normalizeCompileDeliveryStatus(overrides.deliveryStatus);
  return out;
}
