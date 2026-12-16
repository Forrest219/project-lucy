/**
 * REQ-0257 — 企业 Agent 数据消费采集底座内部合同。
 *
 * 只定义白名单元数据、缺失原因、有界预算与受信上下文品牌。
 * 不注册 HTTP／MCP 路由，不新增用户可见字段。
 */
import { createHash, randomBytes } from "node:crypto";

export const COST_CAPTURE_SCHEMA_VERSION = 1;
export const COST_CAPTURE_SOURCE = "lucy_boundary" as const;
export const COST_CAPTURE_MAX_BYTES = 8_192;
export const COST_CAPTURE_MAX_ATTEMPTS = 16;
export const COST_CAPTURE_MAX_ASSET_REFS = 16;
export const COST_CAPTURE_ASSET_REF_MAX_BYTES = 1_536;
export const COST_CAPTURE_MISSING_REASONS_MAX_BYTES = 1_024;
export const COST_CAPTURE_MISSING_FIELDS_MAX = 24;
export const COST_CAPTURE_ID_MAX_BYTES = 128;
export const COST_CAPTURE_RESOURCE_KEY_MAX_BYTES = 512;
export const COST_CAPTURE_VERSION_REF_MAX_BYTES = 128;
export const MODEL_USAGE_ROW_MAX_BYTES = 4_096;
export const MODEL_USAGE_BATCH_MAX = 32;
export const MODEL_USAGE_SCHEMA_VERSION = 1;
export const COST_CAPTURE_RULE_VERSION = "qcf-consumption-v2";
export const COST_CAPTURE_RETENTION_MS = 365 * 24 * 60 * 60 * 1000;
export const MODEL_USAGE_TIME_SKEW_MS = 5 * 60 * 1000;
export const COST_SUMMARY_MAX_WINDOW_MS = 365 * 24 * 60 * 60 * 1000;
export const COST_SUMMARY_GROUP_LIMIT = 100;
export const COST_SUMMARY_GROUP_PROBE = 101;
export const COST_SUMMARY_TIME_BUDGET_MS = 2_000;

export const COST_MISSING_REASONS = [
  "legacy_or_not_captured",
  "not_observed",
  "not_applicable",
  "reconstructed",
  "partial",
  "unsupported",
  "invalid",
  "association_unverified"
] as const;
export type CostMissingReason = (typeof COST_MISSING_REASONS)[number];

export type CostInvocationKind = "tools_call" | "content_read" | "protocol" | "other" | "unknown";
export type CostUsageClass = "default_usage" | "eval_probe" | "protocol" | "unknown";
export type CostAssociation = "confirmed" | "candidate" | "unassigned";
export type CostEndBoundary = "handler_response_end_return" | "connection_close" | "safety_settle";
export type CostPreparedBoundary = "handler_buffer";
export type CostTargetKind = "ktx" | "hive" | "local" | "other" | "unknown";

export type AssetKind =
  | "connection"
  | "source"
  | "table"
  | "metric"
  | "wiki"
  | "skill"
  | "route"
  | "template";
export type AssetAction =
  | "discover"
  | "read"
  | "reference"
  | "injected"
  | "query_attempted"
  | "denied"
  | "requested_ref";
export type AssetStage = "resolved" | "dispatch" | "response" | "requested";
export type AssetConfidence = "high" | "medium" | "low" | "unknown";
export type AssetVersionSource = "producer_version" | "execution_snapshot" | "unknown";
export type AssetExtraction =
  | "args_source_name"
  | "field_ref"
  | "query_ref"
  | "source_map_reverse"
  | "unknown"
  | "resolved_producer"
  | "declared_reference";
export type AssetProvenance =
  | "access_log_source"
  | "runtime_resolver"
  | "skill_registry"
  | "wiki_result"
  | "metric_catalog"
  | "route_registry"
  | "template_registry"
  | "declared_reference";

export type CoverageState = "complete" | "partial" | "not_observed" | "not_applicable";
export type VersionRefSource =
  | "process_runtime"
  | "build_metadata"
  | "execution_decision"
  | "executed_resolver"
  | "not_observed";
export type DecisionStage = "admission" | "pre_dispatch" | "revalidation" | "local_read" | "unknown";

export type CostAssetNamespace = {
  instanceKey: string | null;
  projectKey: string | null;
  connectionId: string | null;
  catalog: string | null;
  schema: string | null;
};

export type CostAssetRef = {
  kind: AssetKind;
  namespace: CostAssetNamespace;
  resourceKey: string;
  action: AssetAction;
  stage: AssetStage;
  versionRef: string | null;
  versionSource: AssetVersionSource;
  extraction: AssetExtraction;
  confidence: AssetConfidence;
  provenance: AssetProvenance;
  missingReason: CostMissingReason | null;
};

export type CostAttemptSummary = {
  attemptId: string;
  parentAttemptId: string | null;
  retryOf: string | null;
  targetKind: CostTargetKind;
  inputBytes: number | null;
  responsePreparedBytes: number | null;
  elapsedMs: number | null;
  missingReasons: Record<string, CostMissingReason>;
};

export type VersionRef = {
  ref: string | null;
  source: VersionRefSource;
  missingReason: CostMissingReason | null;
};

export type CostConsumption = {
  consumer: {
    instanceKey: string | null;
    agentKey: string | null;
    principalKey: string | null;
    agentGeneration: string | null;
    actor: {
      id: string | null;
      kind: "person" | "automation" | null;
      source: "governed_identity" | "not_observed";
      missingReason: CostMissingReason | null;
    };
    client: {
      name: string | null;
      version: string | null;
      source: "client_declared" | "header_observed" | "not_observed";
      missingReason: CostMissingReason | null;
    };
  };
  attribution: {
    applicationKey: string | null;
    purposeKey: string | null;
    source: "trusted_runtime" | "governed_mapping" | "not_observed";
    mappingVersionRef: string | null;
    missingReason: CostMissingReason | null;
  };
  assetRefs: CostAssetRef[];
  resourceCoverage: {
    state: CoverageState;
    knownDistinctCount: number | null;
    retainedCount: number;
    omittedCount: number | null;
    missingReason: CostMissingReason | null;
  };
  captureCohort: {
    captureRuleVersion: typeof COST_CAPTURE_RULE_VERSION;
    attributionRuleVersion: string | null;
    runtimeRefs: {
      lucyVersion: VersionRef;
      buildRef: VersionRef;
      ktxVersion: VersionRef;
    };
    executionRefs: {
      decisionStage: DecisionStage;
      policyVersion: VersionRef;
      permissionSnapshotRef: VersionRef;
      sourceMapVersion: VersionRef;
      effectiveConfigRef: VersionRef;
    };
    completeness: "complete" | "partial" | "not_observed";
  };
  outcomeRefs: {
    audit: "parent_access_log";
    derivationVersion: string | null;
    delivery: "ior_read_model";
  };
};

export type CostCaptureRecord = {
  schema_version: 1;
  source: typeof COST_CAPTURE_SOURCE;
  observedAt: string;
  bootId: string;
  context: {
    instanceKey: string | null;
    projectKey: string | null;
    projectMissingReason: CostMissingReason | null;
    principalKey: string | null;
    inquiryKey: string | null;
    association: CostAssociation;
  };
  invocationKind: CostInvocationKind;
  usageClass: CostUsageClass;
  classificationVersion: string;
  queryGrade: boolean | null;
  requestEnvelopeBytes: number | null;
  executionArgsBytes: number | null;
  responsePreparedBytes: number | null;
  preparedBoundary: CostPreparedBoundary | null;
  handlerElapsedMs: number | null;
  endBoundary: CostEndBoundary | null;
  attemptCount: number | null;
  attempts: CostAttemptSummary[];
  omittedAttemptCount: number;
  missingReasons: Record<string, CostMissingReason>;
  completeness: { state: "complete" | "partial"; missingFields: string[] };
  consumption: CostConsumption;
};

export type CostCaptureDraft = {
  observedAt?: string;
  bootId?: string;
  instanceKey?: string | null;
  projectKey?: string | null;
  principalKey?: string | null;
  inquiryKey?: string | null;
  association?: CostAssociation | "conflict" | "legacy_unverified" | null;
  rpcMethod?: string | null;
  ingressKind?: string | null;
  tool?: string | null;
  evalMark?: boolean | null;
  usageConnectionName?: string | null;
  usageArgs?: Record<string, unknown> | null;
  classificationVersion?: string | null;
  requestEnvelopeBytes?: number | null;
  executionArgsBytes?: number | null;
  responsePreparedBytes?: number | null;
  originMono?: number | null;
  firstEndMono?: number | null;
  endBoundary?: CostEndBoundary | null;
  attempts?: CostAttemptSummary[];
  attemptCountKnown?: boolean;
  reconstructed?: boolean;
  actorId?: string | null;
  actorKind?: "person" | "automation" | null;
  clientName?: string | null;
  clientVersion?: string | null;
  clientSource?: "client_declared" | "header_observed" | "not_observed";
  applicationKey?: string | null;
  purposeKey?: string | null;
  attributionSource?: "trusted_runtime" | "governed_mapping" | "not_observed";
  mappingVersionRef?: string | null;
  assetRefs?: CostAssetRef[];
  knownDistinctCount?: number | null;
  coverageState?: CoverageState;
  attributionRuleVersion?: string | null;
  lucyVersion?: string | null;
  buildRef?: string | null;
  ktxVersion?: string | null;
  decisionStage?: DecisionStage;
  policyVersion?: string | null;
  permissionSnapshotRef?: string | null;
  sourceMapVersion?: string | null;
  effectiveConfigRef?: string | null;
  derivationVersion?: string | null;
  agentGeneration?: string | null;
};

const COST_CTX_BRAND = Symbol("lucy.verifiedCostContext");
const COST_READ_BRAND = Symbol("lucy.verifiedCostReadContext");
const verifiedCostContexts = new WeakSet<object>();
const verifiedCostReadContexts = new WeakSet<object>();

export type VerifiedCostContext = {
  readonly [COST_CTX_BRAND]: true;
  readonly instanceKey: string;
  readonly projectKey: string | null;
  readonly principalKey: string;
  readonly scopeKey: string;
  readonly producerKey: string;
  readonly operationId: string | null;
  readonly inquiryKey: string | null;
  readonly association: CostAssociation;
  readonly sessionId: string | null;
  readonly tokenHashPrefix: string | null;
  readonly captureAnchorMs: number;
  readonly modelCallKey: string;
};

export type VerifiedCostReadContext = {
  readonly [COST_READ_BRAND]: true;
  readonly scopeKey: string;
  readonly principalKeys: readonly string[];
  readonly canReadAll: boolean;
};

export type ModelUsageFinal = {
  modelCallKey: string;
  revision: number;
  snapshotKind: string;
  provider: string;
  model: string;
  usageSchemaKey: string;
  observedAt: number;
  finishedAt: number;
  elapsedMs: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  cacheReadTokens: number | null;
  cacheWriteTokens: number | null;
  reasoningTokens: number | null;
  totalTokens: number | null;
  missingReasons: Record<string, CostMissingReason>;
  observability: "producer_observed" | "upstream_reported" | "unknown";
};

export type ModelUsageWriteResult = {
  status:
    | "inserted"
    | "updated"
    | "replayed"
    | "stale"
    | "conflict"
    | "invalid"
    | "expired"
    | "expired_parent"
    | "unavailable";
  reason?: string;
};

export type RegisteredModelProducer = {
  producerKey: string;
  providers: readonly string[];
  models: readonly string[];
  usageSchemaKeys: readonly string[];
};

const registeredProducers = new Map<string, RegisteredModelProducer>();

export function registerModelUsageProducer(producer: RegisteredModelProducer): void {
  registeredProducers.set(producer.producerKey, producer);
}

export function unregisterModelUsageProducer(producerKey: string): void {
  registeredProducers.delete(producerKey);
}

export function resetModelUsageProducersForTests(): void {
  registeredProducers.clear();
}

export function getRegisteredModelProducer(producerKey: string): RegisteredModelProducer | undefined {
  return registeredProducers.get(producerKey);
}

export function isRegisteredModelProducer(producerKey: string): boolean {
  return registeredProducers.has(producerKey);
}

export function utf8Bytes(value: string): number {
  return Buffer.byteLength(value, "utf8");
}

export function isSafeNonNegativeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function isMissingReason(value: unknown): value is CostMissingReason {
  return typeof value === "string" && (COST_MISSING_REASONS as readonly string[]).includes(value);
}

export function boundedText(value: unknown, maxBytes: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (utf8Bytes(trimmed) > maxBytes) return null;
  return trimmed;
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (!value || typeof value !== "object") return value;
  const entries = Object.entries(value as Record<string, unknown>).sort(([left], [right]) =>
    left < right ? -1 : left > right ? 1 : 0
  );
  const out: Record<string, unknown> = {};
  for (const [key, nested] of entries) out[key] = sortKeys(nested);
  return out;
}

export function isVerifiedCostContext(value: unknown): value is VerifiedCostContext {
  return Boolean(
    value &&
      typeof value === "object" &&
      verifiedCostContexts.has(value) &&
      (value as VerifiedCostContext)[COST_CTX_BRAND] === true
  );
}

export function isVerifiedCostReadContext(value: unknown): value is VerifiedCostReadContext {
  return Boolean(
    value &&
      typeof value === "object" &&
      verifiedCostReadContexts.has(value) &&
      (value as VerifiedCostReadContext)[COST_READ_BRAND] === true
  );
}

const MODEL_CALL_KEY_RE = /^qcfm1:([0-9]+):([A-Za-z0-9._~-]+)$/;

export function parseModelCallKey(modelCallKey: string): { captureAnchorMs: number; opaqueRef: string } | null {
  if (typeof modelCallKey !== "string" || utf8Bytes(modelCallKey) > COST_CAPTURE_ID_MAX_BYTES) return null;
  if (!/^[\x21-\x7e]+$/.test(modelCallKey)) return null;
  const match = MODEL_CALL_KEY_RE.exec(modelCallKey);
  if (!match) return null;
  const anchorText = match[1];
  if (anchorText !== String(Number(anchorText))) return null;
  const captureAnchorMs = Number(anchorText);
  if (!isSafeNonNegativeInt(captureAnchorMs)) return null;
  return { captureAnchorMs, opaqueRef: match[2] };
}

export function formatModelCallKey(captureAnchorMs: number, opaqueRef: string): string {
  return `qcfm1:${captureAnchorMs}:${opaqueRef}`;
}

export type CostContextFactoryInput = {
  instanceKey: string;
  projectKey?: string | null;
  principalKey: string;
  scopeKey: string;
  producerKey: string;
  operationId?: string | null;
  inquiryKey?: string | null;
  association?: CostAssociation;
  sessionId?: string | null;
  tokenHashPrefix?: string | null;
  producerCapability: string;
  nowMs?: number;
};

const producerCapabilities = new Map<string, string>();

export function issueProducerCapability(producerKey: string): string {
  const capability = randomBytes(16).toString("hex");
  producerCapabilities.set(producerKey, capability);
  return capability;
}

export function resetProducerCapabilitiesForTests(): void {
  producerCapabilities.clear();
}

export function createVerifiedCostContext(input: CostContextFactoryInput): VerifiedCostContext {
  if (!isRegisteredModelProducer(input.producerKey)) {
    throw new Error("unregistered_producer");
  }
  const expected = producerCapabilities.get(input.producerKey);
  if (!expected || expected !== input.producerCapability) {
    throw new Error("producer_capability_mismatch");
  }
  const instanceKey = boundedText(input.instanceKey, COST_CAPTURE_ID_MAX_BYTES);
  const principalKey = boundedText(input.principalKey, COST_CAPTURE_ID_MAX_BYTES);
  const scopeKey = boundedText(input.scopeKey, COST_CAPTURE_ID_MAX_BYTES);
  if (!instanceKey || !principalKey || !scopeKey) {
    throw new Error("invalid_verified_scope");
  }
  const captureAnchorMs = input.nowMs ?? Date.now();
  if (!isSafeNonNegativeInt(captureAnchorMs)) {
    throw new Error("invalid_capture_anchor");
  }
  const opaqueRef = randomBytes(12).toString("hex");
  const modelCallKey = formatModelCallKey(captureAnchorMs, opaqueRef);
  if (!parseModelCallKey(modelCallKey)) {
    throw new Error("invalid_model_call_key");
  }
  const ctx: VerifiedCostContext = Object.freeze({
    [COST_CTX_BRAND]: true as const,
    instanceKey,
    projectKey: input.projectKey ? boundedText(input.projectKey, COST_CAPTURE_ID_MAX_BYTES) : null,
    principalKey,
    scopeKey,
    producerKey: input.producerKey,
    operationId: input.operationId ? boundedText(input.operationId, COST_CAPTURE_ID_MAX_BYTES) : null,
    inquiryKey: input.inquiryKey ? boundedText(input.inquiryKey, COST_CAPTURE_ID_MAX_BYTES) : null,
    association: input.association ?? "unassigned",
    sessionId: input.sessionId ? boundedText(input.sessionId, COST_CAPTURE_ID_MAX_BYTES) : null,
    tokenHashPrefix: input.tokenHashPrefix ? boundedText(input.tokenHashPrefix, COST_CAPTURE_ID_MAX_BYTES) : null,
    captureAnchorMs,
    modelCallKey
  });
  verifiedCostContexts.add(ctx);
  return ctx;
}

export function createVerifiedCostReadContext(input: {
  scopeKey: string;
  principalKeys: readonly string[];
  canReadAll?: boolean;
  auditReadCapability: string;
}): VerifiedCostReadContext {
  if (input.auditReadCapability !== "audit_read") {
    throw new Error("audit_read_capability_required");
  }
  const scopeKey = boundedText(input.scopeKey, COST_CAPTURE_ID_MAX_BYTES);
  if (!scopeKey) throw new Error("invalid_read_scope");
  const principalKeys = input.principalKeys
    .map((key) => boundedText(key, COST_CAPTURE_ID_MAX_BYTES))
    .filter((key): key is string => Boolean(key));
  const ctx: VerifiedCostReadContext = Object.freeze({
    [COST_READ_BRAND]: true as const,
    scopeKey,
    principalKeys,
    canReadAll: input.canReadAll === true
  });
  verifiedCostReadContexts.add(ctx);
  return ctx;
}

export function emptyNamespace(): CostAssetNamespace {
  return {
    instanceKey: null,
    projectKey: null,
    connectionId: null,
    catalog: null,
    schema: null
  };
}

export function versionRef(
  ref: string | null | undefined,
  source: VersionRefSource,
  missing: CostMissingReason = "not_observed"
): VersionRef {
  const bounded = ref ? boundedText(ref, COST_CAPTURE_VERSION_REF_MAX_BYTES) : null;
  if (bounded) return { ref: bounded, source, missingReason: null };
  return { ref: null, source: "not_observed", missingReason: missing };
}
