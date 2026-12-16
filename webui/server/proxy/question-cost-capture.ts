/**
 * REQ-0257 — 有界 cost_capture_json 编码。
 *
 * 只编码已观察的计量元数据；编码失败返回 null，不抛给审计主路径。
 */
import { randomUUID } from "node:crypto";
import { classifyUsage, accessGrade } from "./usage-classification.js";
import { CLASSIFICATION_VERSION_V2P5 } from "./audit-classification.js";
import {
  COST_CAPTURE_MAX_ATTEMPTS,
  COST_CAPTURE_MAX_BYTES,
  COST_CAPTURE_MISSING_FIELDS_MAX,
  COST_CAPTURE_MISSING_REASONS_MAX_BYTES,
  COST_CAPTURE_RULE_VERSION,
  COST_CAPTURE_SCHEMA_VERSION,
  COST_CAPTURE_SOURCE,
  boundedText,
  canonicalJson,
  isSafeNonNegativeInt,
  utf8Bytes,
  versionRef,
  type CostAssociation,
  type CostAttemptSummary,
  type CostCaptureDraft,
  type CostCaptureRecord,
  type CostEndBoundary,
  type CostInvocationKind,
  type CostMissingReason,
  type CostTargetKind,
  type CostUsageClass,
  type DecisionStage
} from "./question-cost-contract.js";
import {
  coverageAfterRetention,
  dedupeAndPrioritizeAssetRefs,
  dropLowestPriorityAsset,
  normalizeAssetRef,
  sourceRefToAsset
} from "./question-cost-assets.js";
import { emptyNamespace } from "./question-cost-contract.js";

const PROCESS_BOOT_ID = `boot-${randomUUID().slice(0, 12)}`;
const MAX_TIMING_SAMPLES = 1_000;

type SyncCaptureTimingState = {
  count: number;
  sumNs: bigint;
  samplesNs: number[];
};

const syncCaptureTiming: SyncCaptureTimingState = {
  count: 0,
  sumNs: 0n,
  samplesNs: []
};

export function isCostCaptureEnabled(): boolean {
  const raw = process.env.LUCY_COST_CAPTURE_DISABLED?.trim().toLowerCase();
  return raw !== "1" && raw !== "true" && raw !== "yes";
}

export function recordSyncCaptureSample(durationNs: bigint): void {
  syncCaptureTiming.count += 1;
  syncCaptureTiming.sumNs += durationNs;
  if (process.env.LUCY_COST_CAPTURE_TIMING_PROBE === "1") {
    if (syncCaptureTiming.samplesNs.length >= MAX_TIMING_SAMPLES) {
      syncCaptureTiming.samplesNs.shift();
    }
    syncCaptureTiming.samplesNs.push(Number(durationNs));
  }
}

export function getSyncCaptureStats(): {
  enabled: boolean;
  count: number;
  sumNs: string;
  meanMs: number | null;
  samplesNs: number[];
} {
  return {
    enabled: isCostCaptureEnabled(),
    count: syncCaptureTiming.count,
    sumNs: syncCaptureTiming.sumNs.toString(),
    meanMs: syncCaptureTiming.count > 0 ? Number(syncCaptureTiming.sumNs) / syncCaptureTiming.count / 1e6 : null,
    samplesNs: [...syncCaptureTiming.samplesNs]
  };
}

export function resetSyncCaptureStats(): void {
  syncCaptureTiming.count = 0;
  syncCaptureTiming.sumNs = 0n;
  syncCaptureTiming.samplesNs = [];
}

export function costCaptureBootId(): string {
  return PROCESS_BOOT_ID;
}

export function invocationKindOf(input: {
  rpcMethod?: string | null;
  ingressKind?: string | null;
}): CostInvocationKind {
  if (input.ingressKind === "tools_call" || input.rpcMethod === "tools/call") return "tools_call";
  if (input.rpcMethod === "resources/read" || input.rpcMethod === "prompts/get") return "content_read";
  if (input.ingressKind === "protocol" || input.ingressKind === "notification" || input.ingressKind === "stream") {
    return "protocol";
  }
  if (input.ingressKind === "admission_reject") return "other";
  if (!input.rpcMethod && !input.ingressKind) return "unknown";
  return "other";
}

export function usageClassOf(input: {
  invocationKind: CostInvocationKind;
  tool?: string | null;
  evalMark?: boolean | null;
  connectionName?: string | null;
  args?: Record<string, unknown> | null;
}): CostUsageClass {
  if (input.invocationKind === "unknown") return "unknown";
  if (input.invocationKind === "protocol") return "protocol";
  const classified = classifyUsage({
    tool: input.tool ?? input.invocationKind,
    evalMark: input.evalMark,
    connectionName: input.connectionName,
    args: input.args
  });
  if (classified === "protocol" || classified === "eval_probe" || classified === "default_usage") {
    return classified;
  }
  return "unknown";
}

export function queryGradeOf(tool: string | null | undefined): boolean | null {
  if (!tool) return null;
  const grade = accessGrade(tool);
  if (grade === "unclassified") return null;
  return grade === "query";
}

function associationOf(value: CostCaptureDraft["association"]): CostAssociation {
  if (value === "confirmed" || value === "candidate" || value === "unassigned") return value;
  return "unassigned";
}

function nullableBytes(value: number | null | undefined): number | null {
  return isSafeNonNegativeInt(value) ? value : null;
}

function addMissing(
  missing: Record<string, CostMissingReason>,
  fields: string[],
  path: string,
  reason: CostMissingReason
): void {
  missing[path] = reason;
  if (!fields.includes(path) && fields.length < COST_CAPTURE_MISSING_FIELDS_MAX) fields.push(path);
}

function trimMissingReasons(missing: Record<string, CostMissingReason>): Record<string, CostMissingReason> {
  const json = canonicalJson(missing);
  if (utf8Bytes(json) <= COST_CAPTURE_MISSING_REASONS_MAX_BYTES) return missing;
  const next: Record<string, CostMissingReason> = {};
  for (const [key, reason] of Object.entries(missing)) {
    next[key] = reason;
    if (utf8Bytes(canonicalJson(next)) > COST_CAPTURE_MISSING_REASONS_MAX_BYTES) {
      delete next[key];
      break;
    }
  }
  return next;
}

function elapsedOf(draft: CostCaptureDraft): {
  handlerElapsedMs: number | null;
  endBoundary: CostEndBoundary | null;
  reason: CostMissingReason | null;
} {
  if (draft.reconstructed) {
    return { handlerElapsedMs: null, endBoundary: null, reason: "reconstructed" };
  }
  if (
    typeof draft.originMono !== "number" ||
    typeof draft.firstEndMono !== "number" ||
    !Number.isFinite(draft.originMono) ||
    !Number.isFinite(draft.firstEndMono) ||
    !draft.endBoundary
  ) {
    return { handlerElapsedMs: null, endBoundary: draft.endBoundary ?? null, reason: "not_observed" };
  }
  const elapsed = Math.round(draft.firstEndMono - draft.originMono);
  if (!Number.isSafeInteger(elapsed) || elapsed < 0) {
    return { handlerElapsedMs: null, endBoundary: draft.endBoundary, reason: "invalid" };
  }
  return { handlerElapsedMs: elapsed, endBoundary: draft.endBoundary, reason: null };
}

export function encodeCostCaptureJson(draft: CostCaptureDraft): string | null {
  const started = process.hrtime.bigint();
  try {
    if (!isCostCaptureEnabled()) return null;
    const record = buildCostCaptureRecord(draft);
    return serializeWithBudget(record);
  } catch {
    return null;
  } finally {
    recordSyncCaptureSample(process.hrtime.bigint() - started);
  }
}

export function buildCostCaptureRecord(draft: CostCaptureDraft): CostCaptureRecord {
  const missing: Record<string, CostMissingReason> = {};
  const missingFields: string[] = [];
  const invocationKind = invocationKindOf(draft);
  const usageClass = usageClassOf({
    invocationKind,
    tool: draft.tool,
    evalMark: draft.evalMark,
    connectionName: draft.usageConnectionName,
    args: draft.usageArgs
  });
  const association = associationOf(draft.association);
  const elapsed = elapsedOf(draft);
  const requestEnvelopeBytes = nullableBytes(draft.requestEnvelopeBytes);
  const executionArgsBytes = nullableBytes(draft.executionArgsBytes);
  const responsePreparedBytes = nullableBytes(draft.responsePreparedBytes);
  const queryGrade = queryGradeOf(draft.tool);
  if (requestEnvelopeBytes == null) addMissing(missing, missingFields, "requestEnvelopeBytes", draft.reconstructed ? "reconstructed" : "not_observed");
  if (executionArgsBytes == null) addMissing(missing, missingFields, "executionArgsBytes", draft.reconstructed ? "reconstructed" : "not_observed");
  if (responsePreparedBytes == null) addMissing(missing, missingFields, "responsePreparedBytes", draft.reconstructed ? "reconstructed" : "not_observed");
  if (elapsed.handlerElapsedMs == null) {
    addMissing(missing, missingFields, "handlerElapsedMs", elapsed.reason ?? "not_observed");
  }
  if (queryGrade == null) addMissing(missing, missingFields, "queryGrade", "not_observed");

  const attempts = Array.isArray(draft.attempts) ? draft.attempts : [];
  const knownCount = draft.attemptCountKnown === false ? null : attempts.length;
  const retainedAttempts = attempts.slice(0, COST_CAPTURE_MAX_ATTEMPTS);
  const omittedAttemptCount = knownCount == null ? 0 : Math.max(0, knownCount - retainedAttempts.length);

  const prioritized = dedupeAndPrioritizeAssetRefs(draft.assetRefs ?? []);
  const explicitUnknownDistinct = draft.knownDistinctCount === null;
  const coverage = coverageAfterRetention({
    retainedCount: prioritized.retained.length,
    knownDistinctCount: explicitUnknownDistinct ? null : (draft.knownDistinctCount ?? prioritized.knownDistinctCount),
    droppedInvalid: prioritized.droppedInvalid,
    observed: (draft.assetRefs?.length ?? 0) > 0 || draft.coverageState === "complete" || draft.coverageState === "partial",
    applicable: draft.coverageState !== "not_applicable"
  });
  if (draft.coverageState === "not_observed") {
    coverage.state = "not_observed";
    coverage.knownDistinctCount = null;
    coverage.omittedCount = null;
    coverage.missingReason = "not_observed";
  }

  const instanceKey = boundedText(draft.instanceKey ?? process.env.LUCY_INSTANCE_ID?.trim() ?? null, 128);
  const principalKey = boundedText(draft.principalKey, 128);
  const agentKey = principalKey;
  const actorId = boundedText(draft.actorId, 128);
  const actorKind = draft.actorKind === "person" || draft.actorKind === "automation" ? draft.actorKind : null;
  const clientName = boundedText(draft.clientName, 128);
  const clientVersion = boundedText(draft.clientVersion, 128);
  const clientSource = draft.clientSource ?? (clientName ? "header_observed" : "not_observed");

  if (!agentKey && !missingFields.includes("consumption.consumer")) missingFields.push("consumption.consumer");
  if (!draft.applicationKey && !draft.purposeKey && !missingFields.includes("consumption.attribution")) {
    missingFields.push("consumption.attribution");
  }
  if (coverage.state !== "complete" && !missingFields.includes("consumption.resourceCoverage")) {
    missingFields.push("consumption.resourceCoverage");
  }
  if (prioritized.retained.length === 0 && coverage.state !== "not_applicable" && !missingFields.includes("consumption.assetRefs")) {
    missingFields.push("consumption.assetRefs");
  }
  if (!draft.projectKey && !missingFields.includes("context.projectKey")) missingFields.push("context.projectKey");
  if (association !== "confirmed" && !missingFields.includes("context.inquiryKey")) missingFields.push("context.inquiryKey");

  const decisionStage: DecisionStage = draft.decisionStage ?? "unknown";
  const record: CostCaptureRecord = {
    schema_version: COST_CAPTURE_SCHEMA_VERSION,
    source: COST_CAPTURE_SOURCE,
    observedAt: draft.observedAt ?? new Date().toISOString(),
    bootId: boundedText(draft.bootId ?? costCaptureBootId(), 128) ?? costCaptureBootId(),
    context: {
      instanceKey,
      projectKey: boundedText(draft.projectKey, 128),
      projectMissingReason: draft.projectKey ? null : "not_observed",
      principalKey,
      inquiryKey: association === "confirmed" ? boundedText(draft.inquiryKey, 128) : null,
      association
    },
    invocationKind,
    usageClass,
    classificationVersion: draft.classificationVersion ?? CLASSIFICATION_VERSION_V2P5,
    queryGrade,
    requestEnvelopeBytes,
    executionArgsBytes,
    responsePreparedBytes,
    preparedBoundary: responsePreparedBytes == null ? null : "handler_buffer",
    handlerElapsedMs: elapsed.handlerElapsedMs,
    endBoundary: elapsed.endBoundary,
    attemptCount: knownCount,
    attempts: retainedAttempts,
    omittedAttemptCount,
    missingReasons: {},
    completeness: { state: "complete", missingFields: [] },
    consumption: {
      consumer: {
        instanceKey,
        agentKey,
        principalKey,
        agentGeneration: boundedText(draft.agentGeneration, 128),
        actor: {
          id: actorId,
          kind: actorKind,
          source: actorId && actorKind ? "governed_identity" : "not_observed",
          missingReason: actorId && actorKind ? null : "not_observed"
        },
        client: {
          name: clientName,
          version: clientVersion,
          source: clientSource,
          missingReason: clientName ? null : "not_observed"
        }
      },
      attribution: {
        applicationKey: boundedText(draft.applicationKey, 128),
        purposeKey: boundedText(draft.purposeKey, 128),
        source: draft.attributionSource ?? "not_observed",
        mappingVersionRef: boundedText(draft.mappingVersionRef, 128),
        missingReason: draft.applicationKey || draft.purposeKey ? null : "not_observed"
      },
      assetRefs: prioritized.retained,
      resourceCoverage: coverage,
      captureCohort: (() => {
        const runtimeRefs = {
          lucyVersion: versionRef(
            draft.lucyVersion ?? process.env.LUCY_VERSION?.trim() ?? process.env.npm_package_version?.trim() ?? null,
            "process_runtime"
          ),
          buildRef: versionRef(draft.buildRef ?? process.env.LUCY_BUILD_REF?.trim() ?? null, "build_metadata"),
          ktxVersion: versionRef(draft.ktxVersion ?? process.env.LUCY_BUNDLED_KTX_VERSION?.trim() ?? null, "process_runtime")
        };
        const executionRefs = {
          decisionStage,
          policyVersion: versionRef(draft.policyVersion, "execution_decision"),
          permissionSnapshotRef: versionRef(draft.permissionSnapshotRef, "execution_decision"),
          sourceMapVersion: versionRef(draft.sourceMapVersion, "executed_resolver"),
          effectiveConfigRef: versionRef(draft.effectiveConfigRef, "execution_decision")
        };
        const allRefs = [
          runtimeRefs.lucyVersion.ref,
          runtimeRefs.buildRef.ref,
          runtimeRefs.ktxVersion.ref,
          executionRefs.policyVersion.ref,
          executionRefs.permissionSnapshotRef.ref,
          executionRefs.sourceMapVersion.ref,
          executionRefs.effectiveConfigRef.ref
        ];
        const observedCount = allRefs.filter(Boolean).length;
        const cohortCompleteness: "complete" | "partial" | "not_observed" =
          observedCount === allRefs.length && decisionStage !== "unknown"
            ? "complete"
            : observedCount > 0 || decisionStage !== "unknown"
              ? "partial"
              : "not_observed";
        return {
          captureRuleVersion: COST_CAPTURE_RULE_VERSION,
          attributionRuleVersion: boundedText(draft.attributionRuleVersion, 128),
          runtimeRefs,
          executionRefs,
          completeness: cohortCompleteness
        };
      })(),
      outcomeRefs: {
        audit: "parent_access_log",
        derivationVersion: boundedText(draft.derivationVersion, 128),
        delivery: "ior_read_model"
      }
    }
  };
  if (!record.consumption.consumer.agentGeneration) {
    record.consumption.consumer.agentGeneration = null;
  }
  record.missingReasons = trimMissingReasons(missing);
  record.completeness = {
    state: missingFields.length > 0 || omittedAttemptCount > 0 || coverage.state === "partial" ? "partial" : "complete",
    missingFields: missingFields.slice(0, COST_CAPTURE_MISSING_FIELDS_MAX)
  };
  return record;
}

function serializeWithBudget(record: CostCaptureRecord): string | null {
  let current = record;
  let json = canonicalJson(current);
  while (utf8Bytes(json) > COST_CAPTURE_MAX_BYTES && current.attempts.length > 0) {
    const attempts = current.attempts.slice(0, -1);
    current = {
      ...current,
      attempts,
      omittedAttemptCount: (current.attemptCount ?? current.attempts.length) - attempts.length,
      completeness: {
        state: "partial",
        missingFields: current.completeness.missingFields.includes("attempts")
          ? current.completeness.missingFields
          : [...current.completeness.missingFields, "attempts"].slice(0, COST_CAPTURE_MISSING_FIELDS_MAX)
      }
    };
    json = canonicalJson(current);
  }
  while (utf8Bytes(json) > COST_CAPTURE_MAX_BYTES && current.consumption.assetRefs.length > 0) {
    const assetRefs = dropLowestPriorityAsset(current.consumption.assetRefs);
    const known = current.consumption.resourceCoverage.knownDistinctCount;
    current = {
      ...current,
      consumption: {
        ...current.consumption,
        assetRefs,
        resourceCoverage: {
          ...current.consumption.resourceCoverage,
          retainedCount: assetRefs.length,
          omittedCount: known == null ? null : Math.max(0, known - assetRefs.length),
          state: "partial",
          missingReason: "partial"
        }
      },
      completeness: {
        state: "partial",
        missingFields: current.completeness.missingFields.includes("consumption.assetRefs")
          ? current.completeness.missingFields
          : [...current.completeness.missingFields, "consumption.assetRefs"].slice(0, COST_CAPTURE_MISSING_FIELDS_MAX)
      }
    };
    json = canonicalJson(current);
  }
  if (utf8Bytes(json) > COST_CAPTURE_MAX_BYTES) return null;
  JSON.parse(json);
  return json;
}

export type CostObservedCapture = {
  requestEnvelopeBytes?: number | null;
  executionArgsBytes?: number | null;
  responsePreparedBytes?: number | null;
  rpcMethod?: string | null;
  assetRefs?: CostCaptureDraft["assetRefs"];
  knownDistinctCount?: number | null;
  coverageState?: CostCaptureDraft["coverageState"];
  policyVersion?: string | null;
  permissionSnapshotRef?: string | null;
  sourceMapVersion?: string | null;
  effectiveConfigRef?: string | null;
  decisionStage?: CostCaptureDraft["decisionStage"];
  clientName?: string | null;
  clientVersion?: string | null;
  clientSource?: CostCaptureDraft["clientSource"];
};

export function draftFromAuditObservation(input: {
  ts?: string;
  userId?: string | null;
  tool?: string | null;
  evalMark?: boolean | null;
  ingressKind?: string | null;
  rpcMethod?: string | null;
  instanceId?: string | null;
  lucyTurnId?: string | null;
  associationStatus?: string | null;
  classificationVersion?: string | null;
  actorId?: string | null;
  actorKind?: string | null;
  client?: string | null;
  clientVersion?: string | null;
  reportedClient?: string | null;
  reportedClientVersion?: string | null;
  reconstructed?: boolean;
  attempts?: Array<{ target?: string; via?: string }>;
  attemptId?: string | null;
  parentAttemptId?: string | null;
  retryOf?: string | null;
  usageArgs?: Record<string, unknown> | null;
  originMono?: number | null;
  firstEndMono?: number | null;
  endBoundary?: CostCaptureDraft["endBoundary"];
  observed?: CostObservedCapture | null;
  sourceRefs?: Array<{
    connectionId?: string;
    schema?: string;
    sourceName?: string;
    physicalTable: string;
    extractionMethod: string;
    confidence: "high" | "medium" | "low";
  }>;
  skillUri?: string | null;
  skillVersion?: string | null;
  skillFileVersion?: string | null;
  skillAction?: string | null;
  wikiItems?: Array<{ key: string; version?: string | null }> | null;
  wikiInjectedKeys?: string[] | null;
  wikiVersions?: string[] | null;
}): CostCaptureDraft {
  const observed = input.observed ?? {};
  const association =
    input.associationStatus === "confirmed" || input.associationStatus === "candidate"
      ? input.associationStatus
      : "unassigned";
  const attempts = summarizeAttempts({
    attemptId: input.attemptId,
    parentAttemptId: input.parentAttemptId,
    retryOf: input.retryOf,
    records: input.attempts ?? []
  });
  const refs = [...(observed.assetRefs ?? [])];
  if (input.sourceRefs) {
    for (const source of input.sourceRefs) {
      const ref = sourceRefToAsset({
        connectionId: source.connectionId,
        schemaName: source.schema,
        sourceName: source.sourceName,
        physicalTable: source.physicalTable,
        extractionMethod: source.extractionMethod,
        confidence: source.confidence,
        instanceKey: input.instanceId ?? process.env.LUCY_INSTANCE_ID?.trim() ?? null,
        projectKey: null,
        action: "query_attempted",
        stage: "dispatch"
      });
      if (ref) refs.push(ref);
    }
  }
  const hasObservedSkill = refs.some((ref) => ref.kind === "skill" && ref.resourceKey === input.skillUri);
  if (input.skillUri && !hasObservedSkill) {
    const version = input.skillFileVersion || input.skillVersion || null;
    const action = input.skillAction === "discover" ? "discover" : input.skillAction === "read" ? "read" : "requested_ref";
    const skillRef = normalizeAssetRef({
      kind: "skill",
      resourceKey: input.skillUri,
      action,
      stage: action === "requested_ref" ? "requested" : "resolved",
      versionRef: version,
      versionSource: version ? "producer_version" : "unknown",
      extraction: "resolved_producer",
      confidence: "high",
      provenance: "skill_registry",
      namespace: emptyNamespace()
    });
    if (skillRef) refs.push(skillRef);
  }
  const hasObservedWiki = refs.some((ref) => ref.kind === "wiki");
  if (!hasObservedWiki && input.wikiItems?.length) {
    for (const item of input.wikiItems) {
      const version = item.version && item.version !== "unknown" ? item.version : null;
      const wikiRef = normalizeAssetRef({
        kind: "wiki",
        resourceKey: item.key,
        action: "injected",
        stage: "response",
        versionRef: version,
        versionSource: version ? "producer_version" : "unknown",
        extraction: "resolved_producer",
        confidence: version ? "high" : "medium",
        provenance: "wiki_result",
        namespace: emptyNamespace()
      });
      if (wikiRef) refs.push(wikiRef);
    }
  } else if (!hasObservedWiki && input.wikiInjectedKeys?.length) {
    const pairedLengthsMatch =
      Array.isArray(input.wikiVersions) && input.wikiVersions.length === input.wikiInjectedKeys.length;
    input.wikiInjectedKeys.forEach((key, index) => {
      const rawVersion = pairedLengthsMatch ? input.wikiVersions?.[index] : null;
      const version = rawVersion && rawVersion !== "unknown" ? rawVersion : null;
      const wikiRef = normalizeAssetRef({
        kind: "wiki",
        resourceKey: key,
        action: "injected",
        stage: "response",
        versionRef: version,
        versionSource: version ? "producer_version" : "unknown",
        extraction: "resolved_producer",
        confidence: version ? "high" : "medium",
        provenance: "wiki_result",
        namespace: emptyNamespace()
      });
      if (wikiRef) refs.push(wikiRef);
    });
  }
  return {
    observedAt: input.ts,
    instanceKey: input.instanceId ?? process.env.LUCY_INSTANCE_ID?.trim() ?? null,
    principalKey: input.userId,
    inquiryKey: input.lucyTurnId,
    association,
    rpcMethod: input.rpcMethod ?? observed.rpcMethod,
    ingressKind: input.ingressKind,
    tool: input.tool,
    evalMark: input.evalMark,
    usageArgs: input.usageArgs,
    classificationVersion: input.classificationVersion,
    requestEnvelopeBytes: observed.requestEnvelopeBytes,
    executionArgsBytes: observed.executionArgsBytes,
    responsePreparedBytes: observed.responsePreparedBytes,
    originMono: input.originMono,
    firstEndMono: input.firstEndMono,
    endBoundary: input.endBoundary,
    attempts: attempts.attempts,
    attemptCountKnown: Array.isArray(input.attempts),
    reconstructed: input.reconstructed,
    actorId: input.actorId,
    actorKind: input.actorKind === "person" || input.actorKind === "automation" ? input.actorKind : null,
    clientName: observed.clientName ?? input.reportedClient ?? input.client,
    clientVersion: observed.clientVersion ?? input.reportedClientVersion ?? input.clientVersion,
    clientSource: observed.clientSource ?? (input.reportedClient ? "client_declared" : input.client ? "header_observed" : "not_observed"),
    assetRefs: refs,
    knownDistinctCount: observed.knownDistinctCount,
    coverageState: observed.coverageState,
    policyVersion: observed.policyVersion,
    permissionSnapshotRef: observed.permissionSnapshotRef,
    sourceMapVersion: observed.sourceMapVersion,
    effectiveConfigRef: observed.effectiveConfigRef,
    decisionStage: observed.decisionStage ?? "unknown"
  };
}

export function summarizeAttempts(input: {
  attemptId?: string | null;
  parentAttemptId?: string | null;
  retryOf?: string | null;
  records: Array<{ target?: string; via?: string }>;
}): { attempts: CostAttemptSummary[]; attemptCount: number } {
  const attempts = input.records.map((record, index) => {
    const targetKind: CostTargetKind =
      record.target === "KTX" ? "ktx" : record.target === "Hive" ? "hive" : record.via === "local" ? "local" : "unknown";
    return {
      attemptId: boundedText(`${input.attemptId ?? "attempt"}-${index + 1}`, 128) ?? `attempt-${index + 1}`,
      parentAttemptId: index === 0 ? input.parentAttemptId ?? null : `${input.attemptId ?? "attempt"}-1`,
      retryOf: index === 0 ? input.retryOf ?? null : `${input.attemptId ?? "attempt"}-1`,
      targetKind,
      inputBytes: null,
      responsePreparedBytes: null,
      elapsedMs: null,
      missingReasons: {
        inputBytes: "not_observed" as const,
        responsePreparedBytes: "not_observed" as const,
        elapsedMs: "not_observed" as const
      }
    };
  });
  return { attempts, attemptCount: attempts.length };
}
