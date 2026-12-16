/**
 * REQ-0257 — 有界 typed 资产引用：去重、优先级裁剪、不截身份 key。
 */
import {
  COST_CAPTURE_ASSET_REF_MAX_BYTES,
  COST_CAPTURE_ID_MAX_BYTES,
  COST_CAPTURE_MAX_ASSET_REFS,
  COST_CAPTURE_RESOURCE_KEY_MAX_BYTES,
  COST_CAPTURE_VERSION_REF_MAX_BYTES,
  boundedText,
  canonicalJson,
  emptyNamespace,
  utf8Bytes,
  type AssetAction,
  type AssetConfidence,
  type AssetExtraction,
  type AssetKind,
  type AssetProvenance,
  type AssetStage,
  type AssetVersionSource,
  type CostAssetNamespace,
  type CostAssetRef,
  type CostMissingReason
} from "./question-cost-contract.js";

const CONFIDENCE_RANK: Record<AssetConfidence, number> = {
  high: 0,
  medium: 1,
  low: 2,
  unknown: 3
};

const ACTION_RANK: Record<AssetAction, number> = {
  read: 0,
  injected: 0,
  query_attempted: 0,
  denied: 0,
  reference: 0,
  discover: 1,
  requested_ref: 2
};

const SAFE_RESOURCE_KEY = /^[A-Za-z0-9_.:@/-]+$/;

export function canonicalAssetTuple(ref: CostAssetRef): string {
  return [
    ref.kind,
    ref.namespace.instanceKey ?? "",
    ref.namespace.projectKey ?? "",
    ref.namespace.connectionId ?? "",
    ref.namespace.catalog ?? "",
    ref.namespace.schema ?? "",
    ref.resourceKey,
    ref.action,
    ref.stage,
    ref.versionRef ?? ""
  ].join("\u0000");
}

export function compareAssetPriority(left: CostAssetRef, right: CostAssetRef): number {
  const confidence = CONFIDENCE_RANK[left.confidence] - CONFIDENCE_RANK[right.confidence];
  if (confidence !== 0) return confidence;
  const action = ACTION_RANK[left.action] - ACTION_RANK[right.action];
  if (action !== 0) return action;
  const leftKey = canonicalAssetTuple(left);
  const rightKey = canonicalAssetTuple(right);
  return leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0;
}

export function isSafeResourceKey(value: string): boolean {
  if (!SAFE_RESOURCE_KEY.test(value)) return false;
  if (/^(https?:|select\s)/i.test(value)) return false;
  return utf8Bytes(value) <= COST_CAPTURE_RESOURCE_KEY_MAX_BYTES;
}

export function normalizeAssetRef(input: Partial<CostAssetRef> & { kind: AssetKind; resourceKey: string }): CostAssetRef | null {
  const resourceKey = boundedText(input.resourceKey, COST_CAPTURE_RESOURCE_KEY_MAX_BYTES);
  if (!resourceKey || !isSafeResourceKey(resourceKey)) return null;
  const instanceKey = boundNs(input.namespace?.instanceKey);
  const projectKey = boundNs(input.namespace?.projectKey);
  const connectionId = boundNs(input.namespace?.connectionId);
  const catalog = boundNs(input.namespace?.catalog);
  const schema = boundNs(input.namespace?.schema);
  if (
    instanceKey === "oversize" ||
    projectKey === "oversize" ||
    connectionId === "oversize" ||
    catalog === "oversize" ||
    schema === "oversize"
  ) {
    return null;
  }
  const namespace: CostAssetNamespace = {
    instanceKey,
    projectKey,
    connectionId,
    catalog,
    schema
  };
  const versionRef = input.versionRef
    ? boundedText(input.versionRef, COST_CAPTURE_VERSION_REF_MAX_BYTES)
    : null;
  if (input.versionRef && !versionRef) return null;
  const ref: CostAssetRef = {
    kind: input.kind,
    namespace,
    resourceKey,
    action: input.action ?? "requested_ref",
    stage: input.stage ?? "requested",
    versionRef,
    versionSource: input.versionSource ?? (versionRef ? "producer_version" : "unknown"),
    extraction: input.extraction ?? "unknown",
    confidence: input.confidence ?? "unknown",
    provenance: input.provenance ?? "declared_reference",
    missingReason: input.missingReason ?? (versionRef ? null : "not_observed")
  };
  if (utf8Bytes(canonicalJson(ref)) > COST_CAPTURE_ASSET_REF_MAX_BYTES) return null;
  return ref;
}

function boundNs(value: string | null | undefined): string | null | "oversize" {
  if (value == null) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const bounded = boundedText(trimmed, COST_CAPTURE_ID_MAX_BYTES);
  return bounded ?? "oversize";
}

export function dedupeAndPrioritizeAssetRefs(refs: readonly CostAssetRef[]): {
  retained: CostAssetRef[];
  knownDistinctCount: number | null;
  omittedCount: number | null;
  droppedInvalid: number;
} {
  const unique = new Map<string, CostAssetRef>();
  let droppedInvalid = 0;
  for (const raw of refs) {
    const normalized = normalizeAssetRef(raw);
    if (!normalized) {
      droppedInvalid += 1;
      continue;
    }
    const key = canonicalAssetTuple(normalized);
    if (!unique.has(key)) unique.set(key, normalized);
  }
  const ordered = [...unique.values()].sort(compareAssetPriority);
  const retained = ordered.slice(0, COST_CAPTURE_MAX_ASSET_REFS);
  const knownDistinctCount = unique.size;
  return {
    retained,
    knownDistinctCount,
    omittedCount: knownDistinctCount - retained.length,
    droppedInvalid
  };
}

export function dropLowestPriorityAsset(refs: CostAssetRef[]): CostAssetRef[] {
  if (refs.length === 0) return refs;
  const ranked = [...refs].sort(compareAssetPriority);
  ranked.pop();
  return ranked.sort(compareAssetPriority);
}

export function sourceRefToAsset(input: {
  connectionId?: string | null;
  schemaName?: string | null;
  sourceName?: string | null;
  physicalTable: string;
  extractionMethod: string;
  confidence: "high" | "medium" | "low";
  instanceKey: string | null;
  projectKey: string | null;
  action: AssetAction;
  stage: AssetStage;
}): CostAssetRef | null {
  const extraction = toExtraction(input.extractionMethod);
  const confidence: AssetConfidence =
    extraction === "source_map_reverse" ? "medium" : input.confidence;
  const kind: AssetKind = input.physicalTable ? "table" : "source";
  const resourceKey = input.physicalTable || input.sourceName || "";
  return normalizeAssetRef({
    kind,
    namespace: {
      ...emptyNamespace(),
      instanceKey: input.instanceKey,
      projectKey: input.projectKey,
      connectionId: input.connectionId ?? null,
      schema: input.schemaName ?? null
    },
    resourceKey,
    action: input.action,
    stage: input.stage,
    versionRef: null,
    versionSource: "unknown",
    extraction,
    confidence,
    provenance: "access_log_source",
    missingReason: "not_observed"
  });
}

function toExtraction(method: string): AssetExtraction {
  if (
    method === "args_source_name" ||
    method === "field_ref" ||
    method === "query_ref" ||
    method === "source_map_reverse" ||
    method === "unknown"
  ) {
    return method;
  }
  return "unknown";
}

export function coverageAfterRetention(input: {
  retainedCount: number;
  knownDistinctCount: number | null;
  droppedInvalid: number;
  observed: boolean;
  applicable: boolean;
}): {
  state: "complete" | "partial" | "not_observed" | "not_applicable";
  knownDistinctCount: number | null;
  retainedCount: number;
  omittedCount: number | null;
  missingReason: CostMissingReason | null;
} {
  if (!input.applicable) {
    return {
      state: "not_applicable",
      knownDistinctCount: 0,
      retainedCount: 0,
      omittedCount: 0,
      missingReason: "not_applicable"
    };
  }
  if (!input.observed) {
    return {
      state: "not_observed",
      knownDistinctCount: null,
      retainedCount: 0,
      omittedCount: null,
      missingReason: "not_observed"
    };
  }
  const omitted =
    input.knownDistinctCount == null ? null : Math.max(0, input.knownDistinctCount - input.retainedCount);
  const partial = input.droppedInvalid > 0 || (omitted != null && omitted > 0) || input.knownDistinctCount == null;
  return {
    state: partial ? "partial" : "complete",
    knownDistinctCount: input.knownDistinctCount,
    retainedCount: input.retainedCount,
    omittedCount: omitted,
    missingReason: partial ? "partial" : null
  };
}
