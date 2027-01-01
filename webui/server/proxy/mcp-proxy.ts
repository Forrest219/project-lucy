import { servingSemanticDir } from "../semantic-execution-root.js";
import { withExecutionPins } from "./execution-pin.js";
import { catalogTools, dispatchCatalog, type CatalogDispatch } from "../mcp/catalog-contract.js";
import { connectionPage, InvalidCatalogCursor, type PageContext, type PageInfo } from "./catalog-page.js";
import { getCatalogEpoch, getPermissionGeneration } from "./epoch-counters.js";
import { aggregateFailureReason, aggregateHints } from "./aggregate-recovery.js";
import { freezeDenied, permitsMcp, recoveryDenied, recoveryIngress } from "../recovery/admission.js";
import { dailySqlite, dailyWriterEnabled, guardDailyMcp } from "../runtime/daily-writer.js";
import { preserveDorisDetailRows } from "./doris-detail-compile.js";
import { registerInFlight, unregisterInFlight } from "../runtime/in-flight-requests.js";
import { buildAccessLogEntry, writeAccessLogEntry } from "../runtime/http-access-log.js";
import { beginDetailExecutionObservation } from "../detail-execution-observation.js";
import { readPublishedPlainDorisDetail } from "./published-plain-doris-detail.js";
import { planPublishedPlainMysqlDetail, readPublishedPlainMysqlDetail } from "./published-plain-mysql-detail.js";
import {
  attachDetailExecutionToArgsSummary,
  attachSuccessfulDetailExecutionToArgsSummary,
  buildFieldExposureRejectionDetailExecution,
  isDetailSyncMappedReason,
  unknownDetailExecution,
  type FieldExposureRejectionDetailExecution
} from "./detail-execution-diagnostics.js";
import { buildRawDetailUnavailableRpc } from "./raw-detail-unavailable-rpc.js";
import { detailFetchAudit } from "./detail-fetch-audit.js";
import { DETAIL_FETCH_TOOL, detailFetchMcpResult, detailFetchTool, parseDetailFetchRequest } from "./detail-fetch-mcp.js";
import { detailFetchIncomplete, DetailFetchSessions } from "./detail-fetch-session.js";
import { prepareFrozenDorisDetail } from "./detail-fetch-source.js";
import { frozenDetailConfigured } from "./detail-fetch-source-config.js";
import { DATA_HANDOFF_PREPARE_TOOL, isDataModelingEnabled } from "../modules/data-modeling/config.js";
import { dataHandoffPrepareToolDescriptor, executeDataHandoffPrepare } from "../modules/data-modeling/handoff.js";
import { DATA_QUERY_COMPILE_TOOL } from "../compile/constants.js";
import { buildDataQueryCompileInputSchema } from "../compile/tool-schema.js";
import { DATA_QUERY_COMPILE_TOOL as COMPILE_TOOL_FOR_T4 } from "../compile/constants.js";
import { inspectRawCompileJsonRpcEnvelope } from "../compile/raw-envelope.js";
import {
  handleCompileCall,
  createProductionCompileDeps,
  createNodeCompileDeliveryTarget,
  createProductionCompileAuditWriter,
  prepareCompileDaemonRuntime,
  type CompileTestSyncHooks
} from "../compile/handler.js";
import type { CompileSnapshotLoader, CompileSendBarrier } from "../compile/barrier.js";
import type { CompileCandidateProvider } from "../compile/runner.js";
import { recordCompileUsage } from "../compile/usage.js";

import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, stat } from "node:fs/promises";
import { createServer, request as httpRequest, type ClientRequest, type IncomingMessage, type ServerResponse } from "node:http";
import {
  waitForReloadAdmission,
  EXECUTION_RUNTIME_RELOADING,
  EXECUTION_RUNTIME_RELOADING_MESSAGE,
  admitMcpProcessWork,
  mcpReloadAdmissionError,
  onMcpWorkSettled,
  trackMcpResponseCommit,
  trackMcpUpstreamWork,
  registerReloadSseSubscription,
  flushPendingReloadSseNotice,
  notifyReloadSseSubscription,
  noteReload503Rejection,
  currentMcpReloadGeneration,
  currentMcpReloadWindow
} from "../runtime/mcp-process-work.js";
import { computeRetryAfterMs, sendUnavailableWithRetryAfter } from "../runtime/unavailable-retry-after.js";
import {
  buildMcpSessionExpiredPayload,
  isSessionExpiredResponse,
  MCP_SESSION_EXPIRED,
  MCP_SESSION_EXPIRED_ACTION,
  MCP_SESSION_EXPIRED_SESSION_STATE
} from "../runtime/mcp-session-resilience.js";
import {
  getMcpExecutionCapacity,
  getMcpMetaExecutionCapacity,
  resolveBorrowMax,
  resolveCapacityLimits,
  resolveMetaCapacityLimits
} from "../runtime/mcp-execution-capacity.js";
import {
  getUpstreamBodyBudget,
  resolveUpstreamBodyCaps,
  UpstreamBodyLimitError
} from "./upstream-body-limit.js";
import { stringifyInquiryResponse, isFailurePayload, classifyLocalReasonCategory, SEGMENT_REPAIR, UNQUALIFIED_SEGMENT, type InquiryFeedbackContext } from "./inquiry-feedback.js";
import {
  integrationQuestionBudgetExemptEnabled,
  resolveWorkloadClass
} from "../runtime/workload-class.js";
import { probeArgsFeature } from "./usage-classification.js";
import { noteMcpGet404 } from "./mcp-get-404-counter.js";
import {
  numericLimitForWorkload,
  resolveQueryLimitPolicy,
  type QueryLimitPolicy
} from "./query-limit-policy.js";
import { getMcpAgentUsageTracker } from "../runtime/mcp-agent-usage.js";
import { markUpstreamToolCallResponded } from "../runtime/upstream-liveness.js";
import { getProcessLifecyclePhase, SERVICE_DRAINING, SERVICE_DRAINING_MESSAGE } from "../runtime/process-drain.js";
import { TimeoutDiagnosticsRecorder } from "./timeout-diagnostics.js";
import { evaluateQueryGuard, resolveQueryGuardForSource, type QueryGuardConfig, type QueryGuardWarning } from "./query-guard.js";
import {
  getConnectionCircuitBreaker,
  isConnectionCircuitFailure,
  type ConnectionCircuitPermit
} from "./connection-circuit-breaker.js";
import { startConnectionCapacityWatcher } from "../runtime/connection-capacity-config.js";
import path from "node:path";

/** REQ-0219 v1.2: links ResponseGate diagnostic callbacks to the request's TimeoutDiagnosticsRecorder without leaking memory. */
const responseGateRecorders = new WeakMap<ServerResponse, TimeoutDiagnosticsRecorder>();
import { hashRequestBearer, identifyRequestDetailed, setSessionClient, type IdentifyBearer, type Identity } from "./identity.js";
import { auditTestFaultsEnabled, consumeUpstreamRoute } from "./audit-test-faults.js";
import { admitMcpRequest, MCP_UPSTREAM_PATH, type AdmissionAudit, type AdmittedRequest } from "./admission.js";
import {
  AUTHORIZATION_REVOKED_DETAIL,
  AuthorizationRevokedError,
  beginAuthorizationAdmission,
  beginGuardedRequest,
  bindMcpAuthorizationRefs,
  currentBarrierHandle,
  policyScopeUnverifiedBody,
  runWithBarrier
} from "./authorization-barrier.js";
import { advanceChannelProgress, setChannelDemand } from "../runtime/authorization-write-liveness.js";
import { assertSkillsPassthroughPolicy, skillsPassthroughRequested } from "../auth/deployment-mode.js";
import { ReleaseLedger, type ReleaseOperationContext } from "../security/ledger.js";
import {
  beginGatedResponse, installGatedResponseForAdmittedRequest, noteResponseDenial, writeAuditUnavailable,
  observeResponseRelease, responseDenied, type ResponseCommitConfig
} from "../security/response-commit.js";
import { forwardDurableSubscription } from "../security/sse-subscription.js";
import { getSecurityStore } from "../security/instance.js";
import {
  allocateIngressIdentity,
  appendIngressReceived,
  buildCorrelationHeaders,
  runStartupRecoveryScan,
  type IngressIdentity
} from "./ingress-registry.js";
import {
  clearUpstreamSession,
  getUpstreamSession,
  ownsUpstreamSession,
  setUpstreamSession,
  upstreamSessionKeepaliveEnabled,
  upstreamSessionOwner
} from "./upstream-session.js";
import { extractRequestClientMeta, resolveClientIdentity, resolveClientIpEvidence } from "./request-client-meta.js";
import { TOOL_REGISTRY, SELF_IDENTITY_GET_TOOL, canonicalizeToolName, formatToolNameForSession, type ToolProfile } from "../mcp/tool-registry.js";
import {
  MCP_TOOL_PROFILE_HEADER,
  appendLegacySkillAliasBridge,
  bindSessionToolProfile,
  projectToolsListForProfile,
  resolveRequestToolProfile,
  translateIncomingToolCall,
  type WireToolDef
} from "../mcp/tool-profile.js";
import { ensureAttributionJournalBaseline, ensureSkillAuditReady, writeLog, writeAccessLogSources, writeConversationTurn, registerInquiry, purgeExpiredConversationTurns, bindPriorSessionCalls, loadBudgetState, saveBudgetState, listBudgetScopes, attributeInquiryCall, inquiryCompareKey, markIngressLive, markIngressSettled, type AccessLogSourceRecord, type AuditAttemptRecord, type IngressKind, type InquiryCaptureAttribution } from "./audit.js";
import { setLedgerSeqResolver } from "./audit-reconcile.js";
import { absoluteDenyOrUnclassifiedReason, allowedToolNames, authorizeAndRewrite, check as aclCheck, checkToolChannelOnly, committedSourceMap, effectivePermissions, getCommittedCurrentIdentity, getPolicyRuntimeStatus, hasFullInventoryAccessForIdentity, extractTables, extractSourceRefs, formatIdentityCompilerReason, recheckQueryFieldExposureAfterAdaptation, resolveSourceRefsForTables, resolveSelfIdentityRuntimeScope, kxCatalog, lucyCatalog, permissionSnapshot, type EffectivePermissions, type SourceRef } from "./acl.js";
import { fallbackCurrentIdentity, injectCurrentIdentitySection, type CurrentIdentityProjection } from "./current-identity.js";
import { buildSelfIdentityProjection, isSelfIdentityEmptyArgs, resolveSelfIdentityInstanceLabel } from "./self-identity.js";
import { readBrandingState } from "../branding.js";
import { isTokenExpired } from "./token-expiry.js";
import { isAccessRecoveryRequired } from "../access-recovery.js";
import {
  canonicalMetricToolName,
  executeMetricRead,
  executeMetricSearch,
  lucyMetricReadToolDescriptor,
  lucyMetricSearchToolDescriptor,
  METRIC_READ_TOOL,
  METRIC_SEARCH_TOOL
} from "./metric-tools.js";
import { isUnscopedMetadataDenial, UNSCOPED_METADATA_GATE_TOOLS } from "./unscoped-metadata-denial.js";
import { resolveCanonicalSourceKey } from "./acl.js";
import { parseFilterStringField } from "./caliber-binding.js";
import { normalizeSchemaPrefixedFieldRefs } from "./schema-prefixed-field-reference.js";
import { containsStringFilterItem, validateAndExpandBetweenFilters } from "./between-filter-expansion.js";
import { scanDottedIdentifiers } from "./filter-lexical-scanner.js";
import { classifyUpstreamFilterCompileError, UPSTREAM_FILTER_COMPILE_ERROR } from "./upstream-filter-compile-error.js";
import { projectDetailResult } from "./detail-result-projection.js";
import { cachedLucyCatalog, detachedCatalogBuilds } from "./catalog-cache.js";
import {
  redactQuestionText,
  summarizeArgsForAudit,
  summarizeFilters,
  extractQueryTables,
  questionPreviewMaxChars,
  storeQuestionPreviewEnabled,
  buildQueryPreview,
  buildStoredInquiryQuestion,
  QUERY_PREVIEW_MAX_CODEPOINTS,
  encodeAuditExecutionArgs,
  formatExternalAuditText,
  formatAuditErrorWithExternal
} from "./audit-privacy.js";
import { redactAuditText } from "../security/redaction.js";
import { PREVIEW_VERSION_V2P5, executionEvidenceFromObservation } from "./audit-classification.js";
import { buildAccessLogAuditMeta } from "./audit-meta.js";
import { canAccessWikiKey, canonicalWikiKey, searchAccessibleWikiPages } from "./wiki-acl.js";
import {
  buildBusinessContextBlock,
  buildDirectoryBlock,
  CONTEXT_DELIVERY_BUDGETS,
  contextBlocksVersionFromCapabilities,
  getSessionContextBlocks,
  loadTasks,
  readSemanticMeasureDescription,
  resolveContextTask,
  setSessionContextBlocks,
  type ContextTask,
  type ContextTaskObjectBody
} from "./context-delivery.js";
import { parseDocument } from "yaml";
import { CONTEXT_NOT_AVAILABLE, CONTEXT_ROLE_REQUIRED } from "./context-acl.js";
import { loadAllSkillsFresh, getSkillByUri, getSkillByName } from "../skills/loader.js";
import { readSkillDiscovery, skillDiscoveryMetrics, verifySkillDiscovery, type SkillDiscoveryAsset, type SkillDiscoveryMetrics, type SkillDiscoverySnapshot } from "../skills/discovery.js";
import type { SkillAsset } from "../skills/types.js";
import { canAccessSkill, filterAccessibleSkills, type SkillAclDecision, type SkillAclAction } from "./skill-acl.js";
import {
  buildStarterQuestionsWithDeadline,
  buildStarterQuestionsWithDeadlineOutcome,
  hasStarterPromptAccess,
  isReservedStarterPromptName,
  renderStarterInstructionsSection,
  renderStarterPromptText,
  starterQuestionsRequestAllowed,
  starterQuestionsTestHooks,
  STARTER_CATALOG_BUDGET_MS,
  STARTER_INSTRUCTIONS_BUDGET_MS,
  STARTER_PROMPT_BUDGET_MS,
  STARTER_PROMPT_DESCRIPTION,
  STARTER_PROMPT_NAME,
  type StarterQuestionsResult
} from "./starter-questions.js";
import { readConnections, readPartitionGuardMode, readProject, resolveProjectRoot } from "../project.js";
import { readSourcePendingFlagCached } from "../publish-authority-source.js";
import {
  buildPartitionScanDisclosure,
  type PartitionScanDisclosure
} from "./partition-guard.js";
import { semanticReadHintsFromArgs, semanticRecoveryReadState, type SemanticRecoveryReadBlock } from "../semantic-recovery-journal.js";
import { matchedActivePublishWriteStages } from "../publish-coordinator.js";
// L25-16 — 控制面工具由代理**本地**服务，绝不转发给 KTX。
// 工具名单与描述来自 `ops/control-plane.ts`（单一事实源）。
import { CONTROL_PLANE_TOOLS, isControlPlaneTool } from "../ops/control-plane.js";
import { invokeOpsTool, opsToolDescriptors } from "../ops/ops-tools.js";
import { isProbeToolName } from "../ops/probes/registry.js";
import { WAVE_A_OPS_WRITE_TOOL_NAMES } from "../ops/ops-grants.js";
import type { ControlToolInvocation } from "../runtime/control-tool-channel.js";
import type { OpsEnvelope } from "../ops/ops-envelope.js";
import { opsDeny } from "../ops/ops-envelope.js";
import { listSources } from "../semantic-layer.js";
import { detectStandaloneOverlayConflicts } from "../semantic-overlay-lifecycle.js";
import { SEMANTIC_EXECUTION_STALE_MESSAGE, SEMANTIC_EXECUTION_STALE_REASON } from "../semantic-execution-settle.js";
import {
  captureDetailGrainView, detailGrainViewIsCurrent, resolvePublishedDetailGrain, publishedPartitionProfile, publishedPartitionKeysVisible,
  type DetailGrainView, type DetailGrainOrigin, type DetailGrainFailure
} from "./detail-grain.js";
import {
  buildDetailSyncGuidanceReceipt,
  isPublishSyncDetailReason,
  mapDetailUnavailableToGuidance,
  type PublishSyncDetailReason
} from "./detail-sync-guidance.js";
import {
  recoveryForDispatchFailure,
  recoveryForPlanningDenial,
  recoveryForUpstreamResponse,
  withRecovery,
  type DetailRecovery
} from "./detail-recovery.js";
import { resolveConnectionEngine, resolveKnownSchemas } from "../semantic-table-name.js";
import {
  applyDialectRecovery,
  classifyUpstreamDialectError,
  consumeDialectHint,
  dialectConvergenceKey,
  dialectTurnScope,
  hasSqlServerDialectSignal,
  starRocksFailClosedDialectHint,
  type DialectClassification
} from "./upstream-dialect.js";
import { caliberBindingsPath, loadContentPaths } from "../paths.js";
import {
  firstConnectionIdFromArgs,
  getHiveProxyExecutionContext,
  registerHiveProxyExecutionContext,
  resolveAndMaybeServeHiveTool
} from "../hive/proxy-hook.js";
import { createProductionHiveContext } from "../hive/production-context.js";
import type { HiveExecutionTool } from "../hive/execution.js";
import {
  loadExposureSet,
  normalizeColumnName,
  requestWouldHitUpstreamSemanticExecution,
  trackUpstreamSemanticEnter,
  trackUpstreamSemanticLeave
} from "./field-exposure.js";
import {
  isOpsEvidenceGovernanceSource,
  OPS_EVIDENCE_CONNECTION_ID,
  OPS_EVIDENCE_GOVERNANCE_UNREADY
} from "../ops-evidence/contract.js";
import { isTelemetryConnectionId } from "../../src/lib/builtinIds.js";
import {
  applyStrippedGovFilters,
  isGovFilterError,
  parseAndStripGovFilters
} from "../ops-evidence/gov-filters.js";
import {
  bindGovernanceMaterialization,
  digestGovFiltersForKey,
  GovernanceSnapshotUnreadyError,
  injectSnapshotIdFilter,
  rebuildGovernanceSnapshotAtomic,
  releaseGovernanceMaterializationBind
} from "../ops-evidence/governance-snapshot.js";
import {
  assertTopLevelSnapshotConjunct,
  canonicalizeAllConnectionAliases,
  clientSuppliedSnapshotIdAnywhere,
  makeGovernanceBindId,
  OPS_GOVERNANCE_SNAPSHOT_FILTER_FORBIDDEN,
  opsGovernanceRecoveryHint,
  redactGovernanceSnapshotIdFromReadSource,
  resolveOpsGovernanceQuery
} from "../ops-evidence/ops-governance-query.js";
import { readAccessYamlVersion } from "../admin/access-config.js";
import { readKtxYamlDigest, recordExecutionRuntimeObservation } from "../mcp-runtime-state.js";
import {
  recordMcpToolsCall,
  purgeTraceEvidence,
  TRACE_RETENTION_DAYS,
  type PolicyDecisionMetadata,
  type LucySpanStatus
} from "../trace/evidence.js";
import { getAuditDb as getAdminAuditDb } from "../admin/audit.js";
import { extractSqlFromToolResult, mergeIncludeSql, observeSqlFields } from "../audit/query-artifact-capture.js";
import { extractOutputSummaryFields, extractOutputSummaryFromBody } from "../audit/output-summary.js";
import { canonicalizeLucyQueryArgs, normalizeWhereAliasToFilters } from "./lucy-query-normalization.js";
import {
  collectDeclaredOrderByAliasKeys,
  collectOrderByDeclarations,
  decideOrderByBindings,
  hasUnprovenAggregateOrder,
  inlineMeasureResultAlias,
  ORDER_GROUPING_DENIAL,
  orderedSourceIdentity,
  revalidateBoundOrderBy
} from "./order-by-alias.js";
import { recallObservedToolNames, rememberObservedToolNames } from "./observed-tool-names.js";
import { REPEAT_REJECTION_HINT, computeRejectionFingerprint, repeatRejections } from "./rejection-guard.js";
import { applyLucyQueryForcedFilters, buildExplainForcedPredicateDiagnostics, compileForcedFiltersToUpstreamFilterExprs, hasForbiddenQueryShapeKey, isScopeIntersectionEmpty, validateAndPrepareProtectedLucyQueryArgs, validateControlledMultiSourceJoin, type ForcedFiltersPayload, type RlsAnalyticalShapeMode, type RowGrant } from "./row-policy.js";
import { lookupFinalRows } from "./agent-constraints.js";
import { resolveRlsAnalyticalFlags } from "./scoped-sql-literal.js";
import { buildRlsGuardContext } from "./rls-guard-context.js";
import { TurnCorrelationRegistry } from "./turn-correlation.js";
import { splitInquiryCaptureArgs, type InquiryCapture } from "./inquiry-capture.js";
import { beginAuditWrite, completeAuditWrite, failAuditWrite } from "./audit-write-health.js";
import { TraceRequestContext, currentTrace, currentTraceContext, runWithTrace } from "./audit-trace-context.js";
import { sourceRefToAsset, normalizeAssetRef } from "./question-cost-assets.js";
import { emptyNamespace, type CostAssetRef } from "./question-cost-contract.js";
import type { CostObservedCapture } from "./question-cost-capture.js";
import { draftFromAuditObservation } from "./question-cost-capture.js";
import { TraceRecorder, completeTrace, mapReasonCode, type SpanHandle, type TraceStage } from "./audit-trace-span.js";
import {
  buildEmptyResultNextStep,
  verifiedFilterField,
  filterReachableNextTools,
  type NextToolReachabilityGates,
  classifyFailure,
  denialAllowList,
  filterPushdownGuardEnabled,
  isEmptyResult,
  isFilterPushdownText,
  isQuestionDataTool,
  isSlowCall,
  lookupPublishedVersion,
  publishedSourceName,
  questionBudget,
  questionBudgetEnabled,
  questionBudgetScopeMode,
  questionBudgetBypassEnabled,
  budgetIdentityKey,
  budgetScopeKey,
  QUESTION_BUDGET_ABS_EXEC_MS,
  QUESTION_BUDGET_MAX_BUSY_MS,
  QUESTION_BUDGET_MAX_CALLS,
  QUESTION_BUDGET_MAX_WALL_MS,
  questionBudgetMaxBusyMs,
  questionBudgetMaxInflight,
  questionBudgetWallMode,
  installBudgetPersistence,
  type BudgetPersistence,
  type NextStep,
  registerPublishedVersion,
  repairHint,
  qualifiedReferenceTip,
  buildRepairClosure,
  evaluateRepairTarget,
  resolveAppliedVersion,
  resolveResponseTruncated,
  TRUNCATION_REPAIR_HINT,
  type RepairTargetEvidence,
  isBudgetUnavailable,
  applyBudgetAutoEscape,
  budgetAutoEscapeEnabled,
  type BudgetSnapshot,
  type BudgetTicket,
  type BudgetState,
  type ContinuationMode,
  type BudgetAutoEscapeRound,
} from "./question-experience.js";
import { bindQuestionBudgetSettlement } from "./question-budget-lifecycle.js";
import { applyLucyCallGuard, buildVisibleSourceGrant, countWithoutSourceBeforeAcl, evaluateExplainFilterFieldGuard, QUERY_GUARD_INPUT_REASONS, loadAmbiguityCatalogFromDir, queryGuardrailsEnabled, type LucyCallFailureDimension, type LucyCallGuard } from "./query-guardrails.js";
import { applySegmentNullMeasureRowFilter } from "./segment-null-row-guard.js";
import { getCachedManagedContentFenceVerifier, resolveAmbiguityCatalogForGuard, type GuardCatalogOutcome } from "./ambiguity-catalog-share.js";
import { offResponseCleanup, onResponseCleanup } from "./response-cleanup.js";
import {
  renderReadSourceFailure,
  resolveReadSourceRequest,
  validateAndNormalizeReadSourceInput,
  type CoherentReadSourceBundle,
  type ReadSourceResolution
} from "./read-source-resolution.js";
import { normalizeSourceRef } from "../source-name-registry.js";
import type { LocalAuthoritativeSource } from "./scoped-read-source-projection.js";
import {
  lookupReportTemplate,
  resolveCertifiedRoute,
} from "./certified-route.js";
// P0-1 问题类型口径绑定（Spec v0.9 D3–D12／O1／O2）。
import {
  bindingScopeKey,
  checkCaliberBindingGate,
  prepareCaliberBindingActivation,
  withCaliberBindingRegistryExclusion,
  withCaliberBindingScopeLock,
  type CaliberBindingDenial,
} from "./caliber-binding.js";
import {
  beginBindingSessionPreparation,
  commitBindingSession,
  readBindingSession,
  restorePriorBindingSession,
} from "./caliber-binding-session.js";
import {
  classifyCaliberParticipation,
  currentCaliberBindingRegistry,
  registrySyncPending,
  verifyCurrentBindingContentAndDependencies,
  type ParticipationProofMetrics,
} from "./caliber-binding-registry.js";
// P0-4 答复可核对块（REQ-030-022／Spec v0.4-draft）。
import {
  ANSWER_VERIFIABILITY_INSTRUCTION_LINES,
  applyAnswerVerifiabilityToLucyQuery,
  buildAnswerVerifiabilityErrorEnvelope,
  extractLucy018PreserveFields,
  captureRequestPinnedCaliberEvidence,
  deepCopyJson,
  extractSseJsonRpcResponseRaw,
  systemConstraintsFromForcedFilters,
  type RequestPinnedCaliberEvidence,
} from "./answer-verifiability.js";
// REQ-0221 行数围栏披露（rowCap 纯函数）。
import {
  buildRowCap,
  type RowCapBatchContext,
  type RowCapLimitContext
} from "./row-cap-disclosure.js";
// P0-3 表级歧义门闩（REQ-030-024／Spec v0.5）。
import {
  ASK_FIRST_SECTION,
  ambiguityScopeKey,
  attestSourceConfirmation,
  buildMatchableSourcesForGate,
  checkSourceAmbiguityGate,
  admitHostConfirmRequest,
  GATEWAY_HOST_ATTESTATION_HEADER,
  LUCY_HOST_ATTESTATION_HEADER,
  repairEvidenceIdentityKey,
  sourceAmbiguityGateAppliesToTool,
  upsertJourneyOnBegin,
  type GateSchemaProbe,
  type SourceAmbiguityDenial,
  type SourceIdentity,
} from "./source-ambiguity-gate.js";
import { SOURCE_COUNT_CAP, toSelectionDisclosure, type SourceSelectionDisclosure } from "./source-selection-tolerance.js";
import { notePublicEntryHeavyWork } from "../public-entry-surface.js";
import {
  AMBIGUOUS_PROTOCOL_HEADER,
  AmbiguousProtocolHeaderError,
  ambiguousHeaderLogFields,
  assertNoAmbiguousInboundGatewayHeaders,
  resolveHeaderPairOrReject400
} from "../http-protocol-headers.js";

export { registerPublishedVersion };
export {
  admitHostConfirmRequest,
  attestSourceConfirmation,
  hostConfirmCallerAllowed,
  GATEWAY_HOST_ATTESTATION_HEADER,
  LUCY_HOST_ATTESTATION_HEADER
} from "./source-ambiguity-gate.js";

/** 宿主 attested 确认提交（非 tools/call；§4.4 层 B／sourceChannel=host_confirm_api）。 */
export const SOURCE_AMBIGUITY_CONFIRM_PATH = "/mcp/host/source-ambiguity/confirm";

const KTX_HOST = process.env.LUCY_PROXY_UPSTREAM_HOST ?? "127.0.0.1";
const KTX_PORT = Number(process.env.LUCY_PROXY_UPSTREAM_PORT ?? 7878);
// V5 multi-upstream: lucy-skills is a parallel MCP server (skills catalog + SKILL.md content).
// Routed under `/mcp/skills` to keep the existing `/mcp` KTX path unchanged.
const LUCY_SKILLS_HOST = process.env.LUCY_PROXY_LUCY_SKILLS_HOST ?? "127.0.0.1";
const LUCY_SKILLS_PORT = Number(process.env.LUCY_PROXY_LUCY_SKILLS_PORT ?? 7881);
// Spec 144: governed skills are served through the ACL-enforced interceptions on `/mcp`.
// The legacy lucy-skills upstream has no auth or per-skill ACL of its own, so the
// passthrough stays disabled unless explicitly enabled for local development
// (`LUCY_DEPLOYMENT_MODE=development`); customer mode refuses to start with it on.
const MAX_BODY_BYTES = Number(process.env.LUCY_PROXY_MAX_BODY_BYTES ?? 1_048_576);
/** REQ-0122 D3：socket 空闲超时默认 90s（原 30s）。 */
const UPSTREAM_TIMEOUT_MS = Number(process.env.LUCY_PROXY_UPSTREAM_TIMEOUT_MS ?? 90_000);
/**
 * P1-82／REQ-0122 D3：单次上游调用总时长硬上限。
 * 默认 120s，与 `QUESTION_BUDGET_ABS_EXEC_MS` 对齐（原 90s）。
 */
/** P1-82／REQ-0122 D5：取消未确认名额冻结默认 5s（原 30s）。0 = 不保留。 */
const CANCEL_UNCONFIRMED_HOLD_MS = (() => {
  const raw = process.env.LUCY_MCP_CANCEL_HOLD_MS;
  const parsed = raw === undefined ? NaN : Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : 5_000;
})();
const UPSTREAM_HARD_DEADLINE_MS = (() => {
  const parsed = Number(process.env.LUCY_PROXY_UPSTREAM_HARD_DEADLINE_MS);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 120_000;
})();
const QUERY_KEY_RE = /^(?:sql|query)$/i;
/** 与容量层 token 默认对齐（REQ-0122 D2＝8）；`resolveCapacityLimits` 仍以 env 为准。 */
const LUCY_QUERY_MAX_INFLIGHT = Number(process.env.LUCY_QUERY_MAX_INFLIGHT ?? 8);
const UPSTREAM_PROTOCOL_VERSION = process.env.LUCY_PROXY_UPSTREAM_PROTOCOL_VERSION ?? "2024-11-05";
const UPSTREAM_HANDSHAKE_CLIENT_VERSION = "1.0";

function getInternalToken(): string {
  return process.env.KTX_INTERNAL_TOKEN ?? "";
}

function reportedTurnWindowMs(): number {
  return Number(process.env.LUCY_REPORTED_TURN_ATTACH_WINDOW_MS ?? 600_000);
}

const reportedTurns = new TurnCorrelationRegistry(reportedTurnWindowMs);

function queryConcurrencyLimit(): number {
  if (!Number.isFinite(LUCY_QUERY_MAX_INFLIGHT)) return 4;
  return Math.max(1, Math.floor(LUCY_QUERY_MAX_INFLIGHT));
}

function releaseOnResponseEnd(res: ServerResponse, release: () => void): void {
  let released = false;
  const once = () => {
    if (released) return;
    released = true;
    release();
  };
  onResponseCleanup(res, once);
}

class BodyTooLargeError extends Error {
  statusCode = 413;
  constructor() {
    super("Request body too large");
  }
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let rejected = false;
    req.on("data", (chunk: Buffer) => {
      if (rejected) return;
      total += chunk.byteLength;
      if (total > MAX_BODY_BYTES) {
        rejected = true;
        reject(new BodyTooLargeError());
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (!rejected) resolve(Buffer.concat(chunks));
    });
    req.on("error", reject);
  });
}

/** P1-36：在当前请求的 trace 上登记一个上游阶段 span；无请求上下文（后台、passthrough）时原样执行。 */
async function withUpstreamSpan<T extends IncomingMessage | string | undefined>(
  stage: TraceStage,
  run: () => Promise<T>,
  options: { parent?: SpanHandle; attrs?: Record<string, unknown> } = {}
): Promise<T> {
  const trace = currentTrace();
  if (!trace) return run();
  const span = trace.start(stage, options.parent);
  try {
    const result = await run();
    const statusCode = typeof result === "object" && result !== null ? result.statusCode : undefined;
    span.end({
      status: "ok",
      reasonCode: "allowed",
      attrs: { ...options.attrs, ...(statusCode !== undefined ? { upstream_status: statusCode } : {}) }
    });
    return result;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const mapped = mapReasonCode({
      decisionReason: /timeout/i.test(message) ? "timeout" : "upstream_error",
      outcome: "error"
    });
    span.end({ status: "error", reasonCode: mapped.code, reasonParam: mapped.param, errorCategory: mapped.errorCategory, attrs: options.attrs });
    throw err;
  }
}

/**
 * G1-02：客户端 `initialize` 上游握手并发上限。
 * target-3m＋2C/2Gi 下 20 路同发若无上限会把 KTX 握手打到事件循环饿死（实测 P50~1s）；
 * 限额排队后两波完成，P50 可回到 ≤200ms 历史暖态门槛。不合并会话（每客户端仍需独立 Mcp-Session-Id）。
 */
export const UPSTREAM_INITIALIZE_MAX_CONCURRENT = 20;
/** 同发 initialize 放行间隔，避免 20 路瞬时打满 2C 事件循环（G1-02）。 */
export const UPSTREAM_INITIALIZE_ADMIT_GAP_MS = 5;

function forwardToKtx(
  method: string,
  url: string,
  incomingHeaders: IncomingMessage["headers"],
  body?: Buffer,
  sessionId?: string,
  onRequest?: (request: ClientRequest) => void,
  options: {
    via?: "direct" | "internal_route";
    capture?: AuditCapture;
    recordAttempt?: boolean;
  } = {}
): Promise<IncomingMessage> {
  const capture = options.capture ?? auditCaptureOf();
  const via = options.via ?? "direct";
  const shouldRecord = options.recordAttempt !== false && capture !== undefined;
  let boundaryReached = false;
  let encodedArgs: unknown;
  if (shouldRecord) {
    const args = attemptArgsFromBody(body);
    if (args !== undefined) {
      try {
        encodedArgs = encodeAuditExecutionArgs(args).value;
      } catch {
        // Best-effort: never fail the upstream request because capture failed.
      }
    }
  }
  // REQ-0219 S2 (test-only): armed by `LUCY_AUDIT_TEST_FAULTS=1` + `upstreamRoute`; inert otherwise.
  const routed = method === "POST" && body !== undefined && body.includes('"tools/call"') && auditTestFaultsEnabled()
    ? consumeUpstreamRoute()
    : null;
  // The mock is not KTX: never hand it the internal KTX bearer token.
  const pending = forwardToUpstream(
    routed ? { ...routed, omitInternalToken: true } : { host: KTX_HOST, port: KTX_PORT },
    method,
    url,
    incomingHeaders,
    body,
    "KTX",
    sessionId,
    onRequest,
    () => {
      boundaryReached = true;
      if (!shouldRecord) return;
      capture!.attempts.push({
        target: "KTX",
        via,
        sent_at: new Date().toISOString(),
        ...(encodedArgs !== undefined ? { args: encodedArgs } : {}),
        result: "sent"
      });
    }
  );
  return pending.catch((err: unknown) => {
    if (!boundaryReached && shouldRecord) {
      // REQ-0219 §2.1 — err.message 为网络库文本，属外部文本，替换为受控占位。
      const rawReason = err instanceof Error ? err.message : String(err);
      capture!.attempts.push({
        target: "KTX",
        via,
        ...(encodedArgs !== undefined ? { args: encodedArgs } : {}),
        result: "failed_before_send",
        reason: formatExternalAuditText(rawReason),
        upstream_not_called: true
      });
    }
    throw err;
  });
}
let upstreamInitializeActive = 0;
let upstreamInitializeLastAdmitMonoMs = 0;
const upstreamInitializeWaiters: Array<() => void> = [];
export function upstreamInitializeActiveCount(): number {
  return upstreamInitializeActive;
}
async function withUpstreamInitializeSlot<T>(fn: () => Promise<T>): Promise<T> {
  for (;;) {
    while (upstreamInitializeActive >= UPSTREAM_INITIALIZE_MAX_CONCURRENT) {
      await new Promise<void>((resolve) => {
        upstreamInitializeWaiters.push(resolve);
      });
    }
    const now = questionBudget.monoNow();
    const gap = UPSTREAM_INITIALIZE_ADMIT_GAP_MS - (now - upstreamInitializeLastAdmitMonoMs);
    if (gap > 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, gap));
      continue;
    }
    upstreamInitializeLastAdmitMonoMs = questionBudget.monoNow();
    break;
  }
  upstreamInitializeActive += 1;
  try {
    return await fn();
  } finally {
    upstreamInitializeActive -= 1;
    const next = upstreamInitializeWaiters.shift();
    if (next) next();
  }
}

function forwardToUpstream(
  target: { host: string; port: number; omitInternalToken?: boolean },
  method: string,
  url: string,
  incomingHeaders: IncomingMessage["headers"],
  body: Buffer | undefined,
  label: string,
  sessionId?: string,
  onRequest?: (request: ClientRequest) => void,
  onBoundary?: () => void
): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    // P1-84 SC-07：公开快路径若发起 MCP 上游调用，计数即非 0（无白名单例外）。
    notePublicEntryHeavyWork("mcpUpstreamAttempts");
    // T04-3: no upstream call is started for a request a narrowing already covers.
    const barrier = currentBarrierHandle();
    if (barrier && !barrier.isCurrent()) {
      reject(new AuthorizationRevokedError());
      return;
    }
    const headers: Record<string, string | string[]> = {};
    for (const [k, v] of Object.entries(incomingHeaders)) {
      if (v === undefined) continue;
      const lower = k.toLowerCase();
      // last-event-id: T07 durable GET SSE resume against the owned KTX session.
      if (!["content-type", "mcp-session-id", "mcp-protocol-version", "last-event-id"].includes(lower)) continue;
      headers[k] = v;
    }
    // Only supply the gateway-held session when the client did not send one;
    // native clients that retain `Mcp-Session-Id` keep their own session.
    if (sessionId && !Object.keys(headers).some((key) => key.toLowerCase() === "mcp-session-id")) {
      headers["mcp-session-id"] = sessionId;
    }
    headers["accept"] = "application/json, text/event-stream";
    const internalToken = target.omitInternalToken ? undefined : getInternalToken();
    if (internalToken) headers["authorization"] = `Bearer ${internalToken}`;
    if (body) headers["content-length"] = String(body.byteLength);

    const diag = currentTraceContext()?.timeoutDiagnostics;
    try {
      if (diag) {
        diag.setDispatchTarget("ktx");
        diag.markDispatchStart();
        diag.recordDeadline({
          name: "upstream_inactivity_timeout",
          scope: "socket_inactivity",
          limitMs: UPSTREAM_TIMEOUT_MS,
          configSource: process.env.LUCY_PROXY_UPSTREAM_TIMEOUT_MS ? "runtime_override" : "default",
          known: true,
          renewable: true
        });
        if (method === "POST") {
          diag.recordDeadline({
            name: "upstream_hard_deadline",
            scope: "request_hard_deadline",
            limitMs: UPSTREAM_HARD_DEADLINE_MS,
            configSource: process.env.LUCY_PROXY_UPSTREAM_HARD_DEADLINE_MS ? "runtime_override" : "default",
            known: true,
            renewable: false
          });
        }
      }
    } catch {
      // Fail-open: diagnostics must never affect upstream dispatch.
    }
    const isToolCall = method === "POST" && body !== undefined && body.includes('"tools/call"');
    const upstream = httpRequest(
      { hostname: target.host, port: target.port, path: url, method, headers },
      (response) => {
        try {
          diag?.markFirstByte();
          const ktxVer = normalizeHeader(response.headers["x-ktx-version"]);
          if (ktxVer) diag?.setKtxVersion(ktxVer);
        } catch {
          // Fail-open.
        }
        // Any non-5xx answer to a tool call proves KTX is processing work (see upstream-liveness.ts).
        if (isToolCall && (response.statusCode ?? 500) < 500) markUpstreamToolCallResponded();
        resolve(response);
      }
    );
    trackMcpUpstreamWork(upstream);
    // Spec 162 §6.2 / SC-13：把在途请求句柄交给调用方，客户端断开时可以取消上游。
    onRequest?.(upstream);
    upstream.setTimeout(UPSTREAM_TIMEOUT_MS, () => {
      try {
        if (diag) {
          diag.markDeadlineFired("upstream_inactivity_timeout");
          diag.recordTrigger({
            kind: "gateway_inactivity_timeout",
            originLayer: "mcp_gateway",
            detail: `${label} upstream inactivity timeout after ${UPSTREAM_TIMEOUT_MS}ms`,
            trustedDetail: true,
            proven: true
          });
          diag.recordObservedError({
            category: "timeout",
            originLayer: "mcp_gateway",
            code: "upstream_inactivity_timeout",
            rawSource: "local_timer",
            trustedMessage: `${label} upstream timeout after ${UPSTREAM_TIMEOUT_MS}ms`
          });
        }
      } catch {
        // Fail-open.
      }
      upstream.destroy(new Error(`${label} upstream timeout after ${UPSTREAM_TIMEOUT_MS}ms`));
    });
    upstream.on("error", reject);
    if (method === "POST") {
      // 只限请求—响应式调用；GET 事件流本就长连接。
      const hardDeadline = setTimeout(() => {
        try {
          if (diag) {
            diag.markDeadlineFired("upstream_hard_deadline");
            diag.recordTrigger({
              kind: "gateway_hard_deadline",
              originLayer: "mcp_gateway",
              detail: `${label} upstream hard deadline after ${UPSTREAM_HARD_DEADLINE_MS}ms`,
              trustedDetail: true,
              proven: true
            });
            diag.recordObservedError({
              category: "timeout",
              originLayer: "mcp_gateway",
              code: "upstream_hard_deadline",
              rawSource: "local_timer",
              trustedMessage: `${label} upstream hard deadline after ${UPSTREAM_HARD_DEADLINE_MS}ms`
            });
          }
        } catch {
          // Fail-open.
        }
        upstream.destroy(new Error(`${label} upstream hard deadline after ${UPSTREAM_HARD_DEADLINE_MS}ms`));
      }, UPSTREAM_HARD_DEADLINE_MS);
      hardDeadline.unref();
      upstream.once("close", () => clearTimeout(hardDeadline));
    }
    barrier?.trackUpstream(upstream);
    // REQ-0219 A2b: the send boundary is the request fully flushed to the socket,
    // not the end() call — connect failures (ECONNREFUSED/DNS/timeout) never emit it.
    if (onBoundary) upstream.once("finish", onBoundary);
    if (body) upstream.end(body);
    else upstream.end();
  });
}

/** REQ-0219 D6 — actual parameters after Lucy rewrites, extracted at the boundary. */
function attemptArgsFromBody(body: Buffer | undefined): unknown {
  if (!body || body.byteLength === 0) return undefined;
  try {
    const parsed = JSON.parse(body.toString("utf8")) as Record<string, unknown>;
    if (parsed.method === "tools/call") {
      const params = parsed.params as Record<string, unknown> | undefined;
      return params?.arguments;
    }
    return parsed.params;
  } catch {
    return undefined;
  }
}

/**
 * T04-2 — the client's `Mcp-Session-Id` is only honoured when this (Agent,
 * Token) was issued it. Anything else is dropped before forwarding, so a
 * borrowed id cannot reach another caller's KTX session; the gateway then
 * supplies the caller's own default session instead.
 */
function headersWithOwnedSession(
  identity: Identity,
  headers: IncomingMessage["headers"]
): IncomingMessage["headers"] {
  const owner = upstreamSessionOwner(identity);
  if (ownsUpstreamSession(owner, normalizeHeader(headers["mcp-session-id"]))) return headers;
  const scoped: IncomingMessage["headers"] = { ...headers };
  for (const key of Object.keys(scoped)) {
    if (key.toLowerCase() === "mcp-session-id") delete scoped[key];
  }
  return scoped;
}

/** Session id to send upstream for a non-`initialize` request, or none. */
function resolveOutboundSession(identity: Identity, headers: IncomingMessage["headers"]): string | undefined {
  const owner = upstreamSessionOwner(identity);
  const clientSessionId = normalizeHeader(headers["mcp-session-id"]);
  if (ownsUpstreamSession(owner, clientSessionId)) return clientSessionId;
  return upstreamSessionKeepaliveEnabled() ? getUpstreamSession(owner) : undefined;
}

function toolBucketForSc06(toolName: string | undefined): "heavy" | "meta" | "other" {
  if (toolName === "lucy_read_source" || toolName === "sl_read_source") return "meta";
  if (
    toolName === "lucy_query" ||
    toolName === "sl_query" ||
    toolName === "lucy_certified_route" ||
    toolName === "lucy_report_template"
  ) {
    return "heavy";
  }
  return "other";
}

/** REQ-0119 SC-06：所有上游响应体读取走字节闸（替换无界整包缓冲）。 */
function readUpstreamBody(
  upstream: IncomingMessage,
  opts: { toolName?: string; agentId?: string; workloadClass?: "interactive" | "integration" } = {}
): Promise<string> {
  const toolBucket = toolBucketForSc06(opts.toolName);
  return getUpstreamBodyBudget()
    .readLimited(upstream, { toolBucket })
    .catch((err: unknown) => {
      if (err instanceof UpstreamBodyLimitError && opts.agentId) {
        getMcpAgentUsageTracker().noteSc06Trip(
          opts.agentId,
          toolBucket,
          opts.workloadClass === "integration" ? "integration" : "interactive"
        );
      }
      throw err;
    });
}

/**
 * Establish a KTX transport session on the gateway's own behalf.
 *
 * Sends a complete `initialize` (`protocolVersion`, `capabilities` and
 * `clientInfo` are all required — KTX rejects a partial one with the same
 * plain-text 400 as missing session traffic), then the `notifications/initialized`
 * the protocol requires before session traffic is accepted.
 */
/** P1-37 U3a：恢复握手的显式结果。任何异常都落成结果，不依赖异常路径。 */
export type RecoveryFailureCause =
  | "initialize_failed"
  | "no_session_id"
  | "invalid_initialize_response"
  | "initialized_failed"
  | "handshake_threw";
export type RecoveryResult = { ok: true; sessionId: string } | { ok: false; cause: RecoveryFailureCause };

async function handshakeUpstreamSession(identity: Identity, parent?: SpanHandle): Promise<RecoveryResult> {
  try {
    return await handshakeUpstreamSessionUnsafe(identity, parent);
  } catch {
    return { ok: false, cause: "handshake_threw" };
  }
}

async function handshakeUpstreamSessionUnsafe(identity: Identity, parent?: SpanHandle): Promise<RecoveryResult> {
  const handshakeHeaders = { "content-type": "application/json" } satisfies IncomingMessage["headers"];
  const initializeBody = Buffer.from(JSON.stringify({
    jsonrpc: "2.0",
    id: `lucy-upstream-session-${randomUUID()}`,
    method: "initialize",
    params: {
      protocolVersion: UPSTREAM_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "semantic-mcp-gateway", version: UPSTREAM_HANDSHAKE_CLIENT_VERSION }
    }
  }));

  const initializeResponse = await withUpstreamSpan("upstream_handshake", () => forwardToKtx(
    "POST", "/mcp", handshakeHeaders, initializeBody, undefined, undefined, { recordAttempt: false }
  ), { parent });
  const initializeResponseBody = await readUpstreamBody(initializeResponse);
  const sessionId = normalizeHeader(initializeResponse.headers["mcp-session-id"]);
  if ((initializeResponse.statusCode ?? 200) >= 400) return { ok: false, cause: "initialize_failed" };
  if (!sessionId) return { ok: false, cause: "no_session_id" };
  if (!isJsonRpcShaped(decodeUpstreamPayload(
    initializeResponseBody,
    String(initializeResponse.headers["content-type"] ?? ""),
    ""
  ))) {
    return { ok: false, cause: "invalid_initialize_response" };
  }

  const initializedBody = Buffer.from(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }));
  const initializedResponse = await withUpstreamSpan("upstream_handshake", () => forwardToKtx(
    "POST", "/mcp", handshakeHeaders, initializedBody, sessionId, undefined, { recordAttempt: false }
  ), { parent });
  await readUpstreamBody(initializedResponse);
  // U3a：`notifications/initialized` 须被上游以 2xx 接受才算握手成功；否则不缓存新会话。
  const initializedStatus = initializedResponse.statusCode ?? 200;
  if (initializedStatus < 200 || initializedStatus >= 300) return { ok: false, cause: "initialized_failed" };

  setUpstreamSession(upstreamSessionOwner(identity), sessionId);
  return { ok: true, sessionId };
}

/**
 * What happened to the KTX transport session on this request.
 *
 * Carried into the audit row (so the rate of non-conformant clients is
 * measurable) and into `upstream_session_required` error payloads (so a stuck
 * client is told what to fix instead of being handed a bare status code).
 */
type UpstreamSessionState = {
  /** The client sent its own `Mcp-Session-Id`. */
  clientSupplied: boolean;
  /** The gateway filled in a held session because the client sent none. */
  gatewaySupplied: boolean;
  /** A recovery handshake ran after KTX refused the first attempt. */
  handshakeAttempted: boolean;
  /** The handshake produced a session and the single retry was accepted. */
  recovered: boolean;
  /** The handshake ran and the request was still refused. */
  recoveryFailed: boolean;
};

function emptyUpstreamSessionState(clientSupplied = false): UpstreamSessionState {
  return {
    clientSupplied,
    gatewaySupplied: false,
    handshakeAttempted: false,
    recovered: false,
    recoveryFailed: false
  };
}

type SessionAwareUpstream = {
  upstream: IncomingMessage;
  body: string;
  session: UpstreamSessionState;
};

/**
 * Forward a KTX-bound request with the gateway-held session, buffering the
 * response so a `upstream_session_required` refusal can be recovered by
 * re-handshaking and retrying exactly once.
 *
 * Only for buffered paths (`tools/list`, `tools/call`). Streaming passthrough
 * keeps using `forwardToKtx` directly.
 */
/** Explicit allowlist of read/query tools that can be replayed after a session rebuild (REQ-0319 OQ-02). */
const IDEMPOTENT_SESSION_REPLAY_TOOLS: ReadonlySet<string> = new Set([
  ...TOOL_REGISTRY.filter((entry) => !entry.write).flatMap((entry) => [
    entry.canonicalName,
    ...entry.legacyAliases.map((alias) => alias.alias)
  ]),
  ...CONTROL_PLANE_TOOLS.filter((tool) => !tool.write).map((tool) => tool.name)
]);

/** Explicit replay metadata: only non-write tools (or read-only methods that
 * pass `replaySafe` directly) may be replayed after a session rebuild. A
 * missing tool name fails closed (never replay). */
export function isReplaySafeSessionTool(toolName: string | undefined): boolean {
  return typeof toolName === "string" && IDEMPOTENT_SESSION_REPLAY_TOOLS.has(toolName);
}

async function forwardToKtxWithSession(
  identity: Identity,
  method: string,
  url: string,
  incomingHeaders: IncomingMessage["headers"],
  body: Buffer | undefined,
  onRequest?: (request: ClientRequest) => void,
  readOpts?: { toolName?: string; replaySafe?: boolean }
): Promise<SessionAwareUpstream> {
  const keepalive = upstreamSessionKeepaliveEnabled();
  const clientSessionId = normalizeHeader(incomingHeaders["mcp-session-id"]);
  const session = emptyUpstreamSessionState(Boolean(clientSessionId));
  const idempotentReplay = readOpts?.replaySafe === true;
  // Lazy on purpose: a client that completed `initialize` already has a cached
  // session, so the normal path costs no extra upstream round-trip. The
  // handshake only runs once KTX actually refuses the request.
  const sessionId = resolveOutboundSession(identity, incomingHeaders);
  session.gatewaySupplied = Boolean(sessionId) && sessionId !== clientSessionId;
  const bodyReadOpts = {
    toolName: readOpts?.toolName,
    agentId: identity.userId,
    workloadClass: resolveWorkloadClass(identity.workloadClass)
  };

  const diag = currentTraceContext()?.timeoutDiagnostics;
  const firstAttemptId = diag?.currentAttemptId ?? null;
  let upstream = await withUpstreamSpan("upstream_call", () => forwardToKtx(method, url, headersWithOwnedSession(identity, incomingHeaders), body, sessionId, onRequest));
  let upstreamBody = await readUpstreamBody(upstream, bodyReadOpts);
  try { diag?.markUpstreamDone(); } catch { /* fail-open */ }
  if (!keepalive) return { upstream, body: upstreamBody, session };

  const refused = isSessionRequiredFailure(
    upstream.statusCode,
    String(upstream.headers["content-type"] ?? ""),
    upstreamBody,
    ""
  );
  if (!refused) return { upstream, body: upstreamBody, session };

  try {
    if (diag && firstAttemptId) diag.finishAttempt(firstAttemptId, "session_refused");
  } catch { /* fail-open */ }
  if (sessionId) clearUpstreamSession(upstreamSessionOwner(identity), sessionId);
  session.handshakeAttempted = true;
  const recoverSpan = currentTrace()?.start("session_recover");
  const recovery = await handshakeUpstreamSession(identity, recoverSpan);
  if (!recovery.ok) {
    session.recoveryFailed = true;
    recoverSpan?.end({ status: "error", reasonCode: "session_lost", errorCategory: "upstream_failed", attrs: { recovered: false, reason: recovery.cause } });
    return { upstream, body: upstreamBody, session };
  }
  const freshSession = recovery.sessionId;
  recoverSpan?.end({ status: "ok", reasonCode: "upstream_session_recovered", attrs: { recovered: true } });
  if (!idempotentReplay) {
    // Rebuild the session for subsequent calls, but never replay a
    // potentially side-effecting write tool automatically (REQ-0319 OQ-02).
    session.recovered = false;
    session.recoveryFailed = true;
    return { upstream, body: upstreamBody, session };
  }

  try {
    if (diag) {
      diag.startAttempt({ dispatchTarget: "ktx", parentAttemptId: firstAttemptId, retryOf: firstAttemptId });
    }
  } catch { /* fail-open */ }
  // Retry once with the fresh session, dropping the stale client-supplied one.
  const retryHeaders: IncomingMessage["headers"] = { ...incomingHeaders };
  for (const key of Object.keys(retryHeaders)) {
    if (key.toLowerCase() === "mcp-session-id") delete retryHeaders[key];
  }
  upstream = await withUpstreamSpan("upstream_call", () => forwardToKtx(method, url, retryHeaders, body, freshSession, onRequest), { attrs: { retry_count: 1 } });
  upstreamBody = await readUpstreamBody(upstream, bodyReadOpts);
  try { diag?.markUpstreamDone(); } catch { /* fail-open */ }
  const stillRefused = isSessionRequiredFailure(
    upstream.statusCode,
    String(upstream.headers["content-type"] ?? ""),
    upstreamBody,
    ""
  );
  session.recovered = !stillRefused;
  session.recoveryFailed = stillRefused;
  return { upstream, body: upstreamBody, session };
}

/** Audit reason for an otherwise-allowed call whose transport session had to be
 * re-established — the measure of how many clients do not retain the header. */
const UPSTREAM_SESSION_RECOVERED_REASON = "upstream_session_recovered";

/** Replaces a plain `allowed` with the session note; real denials keep theirs. */
function withUpstreamSessionNote(reason: string, session: UpstreamSessionState | undefined): string {
  if (!session?.recovered) return reason;
  return reason === "allowed" ? UPSTREAM_SESSION_RECOVERED_REASON : reason;
}

function toSourceRecords(refs: SourceRef[]): AccessLogSourceRecord[] {
  return refs.map((ref) => ({
    connectionId: ref.connectionId,
    schemaName: ref.schema,
    sourceName: ref.sourceName,
    physicalTable: ref.physicalTable,
    extractionMethod: ref.extractionMethod,
    confidence: ref.confidence
  }));
}

/**
 * Spec 173 v0.3 / 2026-10-19 audit-trust: bindOpenSessionTurn is撤销.
 * The function previously re-resolved attribution at write time; v0.3 forbids write-time
 * rewrite of `lucy_turn_id` / association_status / effective_*. Attribution must be frozen
 * at admission (see `reportedTurns.resolve` in the /mcp tools/call handler before
 * `recordAudit`). New code MUST NOT re-introduce this helper.
 */
function _bindOpenSessionTurn_REMOVED_v0_3(
  _entry: Partial<Parameters<typeof writeLog>[0]>,
  _owner: Identity
): void {
  // intentionally empty; the function body is preserved here only as a tombstone to
  // catch accidental re-imports. Do not call.
  return;
}

function finalizeTracedEntry(
  context: TraceRequestContext,
  entry: Parameters<typeof writeLog>[0]
): Parameters<typeof writeLog>[0] {
  const { evidence, root } = completeTrace(context.recorder, {
    tool: entry.tool,
    outcome: entry.outcome,
    decisionReason: entry.decisionReason,
    errorDetail: entry.errorDetail,
    policyVersion: entry.policyVersion,
    isToolCall: context.rpcMethod === "tools/call"
  });
  const finished = context.recorder.finish(root);
  let timeoutDiagnosticsJson: string | null | undefined = entry.timeoutDiagnosticsJson;
  if (!timeoutDiagnosticsJson && context.timeoutDiagnostics) {
    try {
      const diag = context.timeoutDiagnostics;
      if (entry.generatedSql) diag.setSqlFingerprint(entry.generatedSql);
      if (entry.outcome === "error" && entry.errorDetail) {
        const errLower = entry.errorDetail.toLowerCase();
        const category = errLower.includes("timeout") || errLower.includes("deadline")
          ? "timeout"
          : errLower.includes("cancel") || errLower.includes("client_closed")
            ? "canceled"
            : "other";
        // D15: never infer database layer or canceller from plain-text errorDetail.
        diag.recordObservedError({
          category,
          originLayer: "unknown",
          rawSource: "unknown",
          externalMessage: entry.errorDetail
        });
      }
      diag.finishAttempt(diag.currentAttemptId, entry.outcome, finished.durationMs);
      timeoutDiagnosticsJson = diag.finalize({
        lifecyclePhaseEnd: getProcessLifecyclePhase(),
        totalMsOverride: finished.durationMs
      }).json;
    } catch {
      // Fail-open: diagnostic serialization must never block or fail audit writing.
    }
  }
  return {
    ...entry,
    traceId: finished.traceId,
    ts: new Date(finished.wallEndMs).toISOString(),
    durationMs: finished.durationMs,
    spans: finished.spans,
    ipSource: context.ipSource,
    trustedSource: context.trustedSource,
    executionEvidence: entry.executionEvidence ?? evidence,
    ...(timeoutDiagnosticsJson !== undefined ? { timeoutDiagnosticsJson } : {})
  };
}

/**
 * P1-37 U2：登记一次被拒请求并判断是否「相同请求刚被拒绝」。
 * 指纹只对规范化后的入参取 HMAC；密钥不可用时返回无指纹，不影响拒绝响应本身。
 */
async function trackRejection(
  context: TraceRequestContext | undefined,
  reason: string
): Promise<{ fingerprint?: string; repeated: boolean }> {
  const rejection = context?.rejection;
  if (!rejection) return { repeated: false };
  rejection.fingerprint ??= await computeRejectionFingerprint(rejection.args);
  if (!rejection.fingerprint) return { repeated: false };
  const parts = {
    identityId: rejection.identityId,
    sessionScope: rejection.sessionScope,
    tool: rejection.tool,
    fingerprint: rejection.fingerprint,
    reason,
    policyVersion: getPolicyRuntimeStatus().policyVersion
  };
  const repeated = repeatRejections.isRepeated(parts);
  repeatRejections.remember(parts);
  return { fingerprint: rejection.fingerprint, repeated };
}

/** 重复被拒时返回要追加到拒绝文案末尾的提示（含前导空格），否则返回空串。 */
async function repeatRejectionSuffix(context: TraceRequestContext | undefined, reason: string): Promise<string> {
  const tracked = await trackRejection(context, reason);
  return tracked.repeated ? ` ${REPEAT_REJECTION_HINT}` : "";
}

/** 审计出口：被拒行（denied 或入参校验失败）补上指纹，并登记到重复被拒状态。 */
async function withRejectionFingerprint(
  context: TraceRequestContext | undefined,
  entry: Parameters<typeof writeLog>[0]
): Promise<Parameters<typeof writeLog>[0]> {
  const rejection = context?.rejection;
  if (!rejection || entry.tool !== rejection.tool || entry.rejectionFingerprint) return entry;
  const reason = entry.decisionReason ?? entry.errorDetail ?? "";
  if (entry.outcome !== "denied" && !reason.startsWith("invalid_arguments")) return entry;
  const tracked = await trackRejection(context, reason);
  return tracked.fingerprint ? { ...entry, rejectionFingerprint: tracked.fingerprint } : entry;
}

function canonicalExecutionArgsRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/** REQ-0219 D1 — per-request ingress facts inherited by every access_log row. */
type IngressProjection = {
  operationId: string;
  ingressEventId?: string;
  endpointId?: string;
  attemptId?: string;
  ingressKind: IngressKind;
};

type TraceContextWithIngress = TraceRequestContext & { ingress?: IngressProjection };

/**
 * REQ-0219 D6/D7 — per-request capture of canonical execution args and the
 * attempts observed at transport boundaries. Kept in-process only; the row is
 * written after the response exactly as before, so failures never block it.
 */
type AuditCapture = {
  execArgs?: string;
  executionArgsBytes?: number;
  requestEnvelopeBytes?: number | null;
  responsePreparedBytes?: number | null;
  rpcMethod?: string | null;
  attempts: AuditAttemptRecord[];
  assetRefs: CostAssetRef[];
  observed: CostObservedCapture;
};

const auditCaptureByContext = new WeakMap<TraceRequestContext, AuditCapture>();
const AUDIT_CAPTURE_ERROR_KEY = Symbol("lucyAuditCapture");

function auditCaptureOf(context = currentTraceContext()): AuditCapture | undefined {
  return context ? auditCaptureByContext.get(context) : undefined;
}

function setAuditExecArgs(value: unknown): void {
  const capture = auditCaptureOf();
  if (!capture) return;
  if (value === undefined) return;
  try {
    const encoded = encodeAuditExecutionArgs(value);
    capture.execArgs = encoded.json;
    capture.executionArgsBytes = encoded.originalBytes;
    capture.observed.executionArgsBytes = encoded.originalBytes;
  } catch {
    // Encoding is best-effort; the call must never fail because of audit capture.
  }
}

function noteCostAsset(ref: CostAssetRef | null): void {
  const capture = auditCaptureOf();
  if (!capture || !ref) return;
  if (capture.assetRefs.length >= 32) {
    capture.observed.knownDistinctCount = null;
    capture.observed.coverageState = "partial";
    return;
  }
  capture.assetRefs.push(ref);
  capture.observed.assetRefs = capture.assetRefs;
}

function noteCostDecision(
  stage: CostObservedCapture["decisionStage"],
  permissionSnapshotRef?: string | null
): void {
  const capture = auditCaptureOf();
  if (!capture) return;
  const status = getPolicyRuntimeStatus();
  capture.observed.decisionStage = stage;
  capture.observed.policyVersion = status.policyVersion || null;
  if (permissionSnapshotRef !== undefined) {
    capture.observed.permissionSnapshotRef = permissionSnapshotRef || null;
  }
  capture.observed.sourceMapVersion = status.sourceMapVersion || null;
  capture.observed.effectiveConfigRef = status.accessConfigDigest || null;
}

function noteAuditAttempt(attempt: AuditAttemptRecord): void {
  const capture = auditCaptureOf();
  if (!capture) return;
  capture.attempts.push(attempt);
}

function upstreamNotCalledAttempt(): AuditAttemptRecord {
  return {
    target: "none",
    via: "local",
    result: "upstream_not_called"
  };
}

function attemptsForEntry(
  explicit: AuditAttemptRecord[] | undefined,
  capture: AuditCapture | undefined
): AuditAttemptRecord[] | undefined {
  if (explicit && explicit.length > 0) return explicit;
  if (capture && capture.attempts.length > 0) return [...capture.attempts];
  if (capture) return [upstreamNotCalledAttempt()];
  return explicit;
}

function attemptsFromError(err: unknown): AuditAttemptRecord[] | undefined {
  if (!err || typeof err !== "object") return undefined;
  const capture = (err as { [AUDIT_CAPTURE_ERROR_KEY]?: AuditCapture })[AUDIT_CAPTURE_ERROR_KEY];
  return capture ? attemptsForEntry(undefined, capture) : undefined;
}

function ingressKindOf(rpcMethod: string | undefined, httpMethod: string): IngressKind {
  if (rpcMethod === "tools/call") return "tools_call";
  if (rpcMethod?.startsWith("notifications/")) return "notification";
  if (httpMethod === "GET" || httpMethod === "DELETE") return "stream";
  return "protocol";
}

function recordAudit(
  entry: Parameters<typeof writeLog>[0],
  sources?: SourceRef[],
  canonicalExecutionArgs?: Record<string, unknown> | undefined
): void {
  beginAuditWrite();
  const traceContext = currentTraceContext() as TraceContextWithIngress | undefined;
  const ingress = traceContext?.ingress;
  // REQ-0218 D15 — resolved source names feed the same access-class function
  // at the projection write point; they are not persisted.
  const sourceNames = sources?.flatMap((source) => [
    source.connectionId,
    source.sourceName,
    source.physicalTable
  ]).filter((value): value is string => typeof value === "string" && value.length > 0);
  // A known User-Agent product replaces an empty name or Lucy's own placeholder.
  // Other self-reported names stay. Unknown agents such as undici are not guessed.
  // `client_ip` stays the socket peer.
  const resolved = resolveClientIdentity({
    client: entry.client,
    clientVersion: entry.clientVersion,
    userAgent: entry.userAgent
  });
  const normalized: Parameters<typeof writeLog>[0] = {
    ...entry,
    operationId: entry.operationId ?? ingress?.operationId,
    ingressEventId: entry.ingressEventId ?? ingress?.ingressEventId,
    endpointId: entry.endpointId ?? ingress?.endpointId,
    attemptId: entry.attemptId ?? ingress?.attemptId,
    ingressKind: entry.ingressKind ?? ingress?.ingressKind,
    // Directory inputs include opaque cursors and arbitrary search text. Keep
    // only the allowlisted flags in argsSummary, even on rejected calls.
    argsExec: catalogTools.has(entry.tool ?? "") ? undefined : entry.argsExec ?? auditCaptureOf(traceContext)?.execArgs,
    attempts: attemptsForEntry(entry.attempts, auditCaptureOf(traceContext)),
    rpcMethod: entry.rpcMethod ?? traceContext?.rpcMethod ?? auditCaptureOf(traceContext)?.rpcMethod,
    costObserved: entry.costObserved ?? auditCaptureOf(traceContext)?.observed ?? null,
    accessSourceNames: entry.accessSourceNames ?? (sourceNames && sourceNames.length > 0 ? sourceNames : undefined),
    accessClassificationArgs: entry.accessClassificationArgs ?? probeArgsFeature(canonicalExecutionArgs),
    client: resolved.client,
    clientVersion: resolved.clientVersion,
    reportedClient: resolved.reportedClient,
    reportedClientVersion: resolved.reportedClientVersion,
    // D-27: this is the JSON-RPC id observed on the actual MCP request. Keep
    // unrelated client/upstream identifiers absent until their real sources exist.
    rpcRequestId: entry.rpcRequestId ?? (
      entry.requestId == null || entry.requestId === "" ? undefined : String(entry.requestId)
    )
  };
  // P1-36：该请求的 trace 由第一行审计行认领；响应发出后再收尾并同事务写入行与 span。
  const traced = traceContext?.claim(normalized.traceId) === true;
  const attachCostDraft = (finalEntry: Parameters<typeof writeLog>[0]): Parameters<typeof writeLog>[0] => {
    const capture = auditCaptureOf(traceContext);
    const costLock = traceContext?.costLock;
    return {
      ...finalEntry,
      costCaptureDraft: draftFromAuditObservation({
        ts: finalEntry.ts,
        userId: finalEntry.userId,
        tool: finalEntry.tool,
        evalMark: finalEntry.evalMark,
        ingressKind: finalEntry.ingressKind,
        rpcMethod: finalEntry.rpcMethod,
        instanceId: finalEntry.instanceId,
        lucyTurnId: finalEntry.lucyTurnId,
        associationStatus: finalEntry.associationStatus,
        classificationVersion: finalEntry.classificationVersion,
        actorId: finalEntry.actorId,
        actorKind: finalEntry.actorKind,
        client: finalEntry.client,
        clientVersion: finalEntry.clientVersion,
        reportedClient: finalEntry.reportedClient,
        reportedClientVersion: finalEntry.reportedClientVersion,
        reconstructed: finalEntry.reconstructedFromLedger === true,
        attempts: finalEntry.attempts,
        attemptId: finalEntry.attemptId,
        parentAttemptId: finalEntry.parentAttemptId,
        retryOf: finalEntry.retryOf,
        usageArgs: finalEntry.accessClassificationArgs ?? canonicalExecutionArgs ?? null,
        originMono: costLock?.originMono ?? null,
        firstEndMono: costLock?.firstEndMono ?? null,
        endBoundary: costLock?.endBoundary ?? null,
        observed: capture?.observed ?? finalEntry.costObserved,
        sourceRefs: sources,
        skillUri: finalEntry.skillUri,
        skillVersion: finalEntry.skillVersion,
        skillFileVersion: finalEntry.skillFileVersion,
        skillAction: finalEntry.skillAction,
        wikiInjectedKeys: finalEntry.wikiInjectedKeys,
        wikiVersions: finalEntry.wikiVersions
      })
    };
  };
  const ready: Promise<Parameters<typeof writeLog>[0]> = (traced && traceContext
    ? traceContext.settled.then(() => finalizeTracedEntry(traceContext, normalized))
    : Promise.resolve(normalized)
  ).then((finalEntry) => withRejectionFingerprint(traceContext, attachCostDraft(finalEntry)));
  ready
    .then((finalEntry) => writeLog(finalEntry).then((accessLogId) => {
      if (sources && sources.length > 0) {
        return writeAccessLogSources(accessLogId, finalEntry.ts, finalEntry.userId, finalEntry.tool, toSourceRecords(sources));
      }
    }))
    .then(() => {
      completeAuditWrite();
    })
    .catch((err) => {
      failAuditWrite();
      console.error("[lucy-proxy] failed to write audit log", err);
    });
}

/**
 * REQ-0219 D1 — one projection row for a response written directly before the
 * commit gate. Branches that ran before ingress allocation pass no operation ID;
 * they are recorded as-is rather than inventing one.
 */
function recordDirectWriteRow(input: {
  ingress?: IngressIdentity;
  httpMethod: string;
  tool: string;
  outcome: "denied" | "error";
  errorDetail: string;
  requestId?: string | number;
  ingressKind?: IngressKind;
  responseBytes?: number;
  attempts?: AuditAttemptRecord[];
}): void {
  const capture = auditCaptureOf();
  recordAudit({
    ts: new Date().toISOString(),
    userId: "",
    tool: input.tool,
    outcome: input.outcome,
    errorDetail: input.errorDetail,
    durationMs: 0,
    responseBytes: input.responseBytes,
    requestId: input.requestId ?? "",
    operationId: input.ingress?.operationId,
    ingressEventId: input.ingress?.ingressEventId,
    endpointId: input.ingress?.endpointId,
    attemptId: input.ingress?.attemptId,
    ingressKind: input.ingressKind ?? "admission_reject",
    directWrite: true,
    argsExec: capture?.execArgs,
    attempts: input.attempts ?? attemptsForEntry(undefined, capture)
  });
}

function skillAuditFields(skill: SkillAsset, action: SkillAclAction, decision?: SkillAclDecision) {
  const version = skill.file_version || skill.version || null;
  const denied = decision?.allowed === false;
  noteCostAsset(normalizeAssetRef({
    kind: "skill",
    resourceKey: skill.uri,
    action: denied ? "denied" : action === "discover" ? "discover" : "read",
    stage: "resolved",
    versionRef: version,
    versionSource: version ? "producer_version" : "unknown",
    extraction: "resolved_producer",
    confidence: "high",
    provenance: "skill_registry",
    namespace: emptyNamespace()
  }));
  return {
    skillUri: skill.uri,
    skillVersion: skill.version,
    skillFileVersion: skill.file_version,
    skillAction: action,
    skillRolesAllowed: skill.roles_allowed,
    matchedRoleId: decision?.matchedRoleId,
    decisionReason: decision?.reason ?? (decision?.allowed ? "allowed" : undefined)
  };
}

/**
 * 202608-01 Trace / Evidence Kernel — best-effort write of `mcp_tools_call`
 * + `policy_decision` events. Errors are swallowed so the MCP request keeps
 * flowing; the verifier counts dropped writes separately. We do NOT touch
 * sensitive metadata: only the snapshot hash, the tool name, and a redacted
 * summary are stored.
 */
function recordMcpTrace(input: {
  traceId: string;
  spanId: string;
  identity: Identity;
  toolName: string;
  status: LucySpanStatus;
  startedAt: string;
  endedAt: string;
  policyDecision: PolicyDecisionMetadata;
  turnId?: string | null;
  sessionId?: string | null;
  requestId?: string | null;
  argsSummary?: Record<string, unknown>;
  resultSnapshot?: {
    rowCount?: number | null;
    columnCount?: number | null;
    responseBytes?: number | null;
    truncated?: boolean | null;
  } | null;
  sourceRefs?: SourceRef[] | null;
}): void {
  getAdminAuditDb()
    .then(async (db) => {
      try {
        await recordMcpToolsCall(db, {
          traceId: input.traceId,
          spanId: input.spanId,
          actorId: input.identity.userId,
          toolName: input.toolName,
          startedAt: input.startedAt,
          endedAt: input.endedAt,
          status: input.status,
          sessionId: input.sessionId ?? null,
          turnId: input.turnId ?? null,
          requestId: input.requestId ?? null,
          policyDecision: input.policyDecision,
          metadata: input.argsSummary,
          resultSnapshot: input.resultSnapshot ?? null,
          sourceRefs: input.sourceRefs ?? null
        }, "cooperative");
        // Spec 62 P0 Closure: sampled lazy purge — never blocks the MCP response.
        const sampleRate = Number(process.env.LUCY_TRACE_PURGE_SAMPLE_RATE ?? 0.01);
        if (process.env.LUCY_SPLIT_READONLY_TEST !== "1" && Math.random() < sampleRate) {
          // REQ-0133 Phase C: purgeTraceEvidence is async (chunked); fire-and-forget with explicit catch.
          purgeTraceEvidence(db, { retentionDays: TRACE_RETENTION_DAYS })
            .catch((purgeErr) => {
              console.error("[lucy-proxy] lazy trace purge failed", purgeErr);
            });
        }
      } catch (err) {
        console.error("[lucy-proxy] recordMcpToolsCall threw", err);
      }
    })
    .catch((err) => {
      console.error("[lucy-proxy] failed to write trace event", err);
    });
}

async function buildTracePolicyDecision(
  identity: Identity,
  toolName: string,
  allowed: boolean,
  reason: string | undefined,
  matchedRule: string | undefined
): Promise<PolicyDecisionMetadata> {
  const snapshot = await permissionSnapshot(identity).catch(() => undefined);
  return {
    allowed,
    reason,
    toolName,
    matchedRule,
    source: "access_policy",
    permissionSnapshotHash: snapshot?.hash
  };
}

function normalizedTraceRequestId(requestId: string | number): string | null {
  return requestId === "" ? null : String(requestId);
}

function toolTraceSpanId(toolName: string, traceId: string): string {
  return `mcp_tools_call:${toolName}:${traceId}`;
}

function resultSnapshotFromAuditMeta(
  meta: Partial<Parameters<typeof writeLog>[0]> | undefined
): {
  rowCount?: number | null;
  columnCount?: number | null;
  responseBytes?: number | null;
  truncated?: boolean | null;
} | null {
  if (!meta) return null;
  const rowCount = typeof meta.responseRowCount === "number" ? meta.responseRowCount : null;
  const columnCount = typeof meta.responseColumnCount === "number" ? meta.responseColumnCount : null;
  if (rowCount === null && columnCount === null) return null;
  return {
    rowCount,
    columnCount,
    responseBytes: typeof meta.responseBytes === "number" ? meta.responseBytes : null,
    truncated: meta.responseTruncated === true
  };
}

function recordMcpTraceForTool(input: {
  traceId: string;
  identity: Identity;
  toolName: string;
  status: LucySpanStatus;
  startedAt: string;
  endedAt?: string;
  turnId?: string | null;
  sessionId?: string | null;
  requestId: string | number;
  argsSummary?: Record<string, unknown>;
  allowed: boolean;
  reason?: string;
  matchedRule?: string;
  policySource?: PolicyDecisionMetadata["source"];
  resultSnapshot?: {
    rowCount?: number | null;
    columnCount?: number | null;
    responseBytes?: number | null;
    truncated?: boolean | null;
  } | null;
  sourceRefs?: SourceRef[] | null;
}): void {
  buildTracePolicyDecision(input.identity, input.toolName, input.allowed, input.reason, input.matchedRule)
    .then((policyDecision) => {
      recordMcpTrace({
        traceId: input.traceId,
        spanId: toolTraceSpanId(input.toolName, input.traceId),
        identity: input.identity,
        toolName: input.toolName,
        status: input.status,
        startedAt: input.startedAt,
        endedAt: input.endedAt ?? new Date().toISOString(),
        turnId: input.turnId ?? null,
        sessionId: input.sessionId ?? null,
        requestId: normalizedTraceRequestId(input.requestId),
        argsSummary: input.argsSummary,
        resultSnapshot: input.resultSnapshot ?? null,
        sourceRefs: input.sourceRefs ?? null,
        policyDecision: {
          ...policyDecision,
          source: input.policySource ?? policyDecision.source
        }
      });
    })
    .catch((err) => {
      console.error("[lucy-proxy] failed to build trace policy decision", err);
    });
}

async function auditMeta(
  identity: Identity | null | undefined,
  decisionReason: string,
  extra?: { compilerReason?: string }
): Promise<Partial<Parameters<typeof writeLog>[0]>> {
  const meta = await buildAccessLogAuditMeta(identity, decisionReason);
  if (!identity?.actorId) return extra?.compilerReason ? { ...meta, compilerReason: extra.compilerReason } : meta;
  return {
    ...meta,
    actorId: identity.actorId,
    actorKind: identity.actorKind,
    ...(extra?.compilerReason ? { compilerReason: extra.compilerReason } : {})
  };
}

function correlationMeta(headers: IncomingMessage["headers"]): Partial<Parameters<typeof writeLog>[0]> {
  return {
    lucySessionId:
      resolveHeaderPairOrReject400(headers, "X-Gateway-Session-Id", "x-lucy-session-id")
      || normalizeHeader(headers["mcp-session-id"]),
    lucyPlatform: resolveHeaderPairOrReject400(headers, "X-Gateway-Platform", "x-lucy-platform") ?? undefined
  };
}

function findRawQuery(value: unknown, depth = 0): string | undefined {
  if (!value || depth > 4) return undefined;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findRawQuery(item, depth + 1);
      if (found) return found;
    }
    return undefined;
  }
  if (typeof value !== "object") return undefined;
  for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
    if (QUERY_KEY_RE.test(key) && typeof nested === "string") return nested;
    const found = findRawQuery(nested, depth + 1);
    if (found) return found;
  }
  return undefined;
}

function redactQueryPreview(query: string): string {
  return query
    .replace(/'([^']|'')*'/g, "'?'")
    .replace(/"([^"]|"")*"/g, '"?"')
    .replace(/\b(password|passwd|pwd|token|secret|api[-_]?key|authorization|credential)\b\s*[:=]\s*([^,\s;]+)/gi, "$1=[REDACTED]")
    .replace(/\b\d+(?:\.\d+)?\b/g, "?")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Lucy v0.25 / L25-09 B5 / U11 — `query_preview` 由 180 扩展至 **500 码点**。
 *
 * - 先执行既有脱敏（`redactQueryPreview`），再生成有界预览。
 * - 按 Unicode 码点截断，**不切断字符**（emoji / 中文边界）。
 * - 记录 `truncated` 与原始输入 UTF-8 字节长度。
 * - `preview_version=v2p5-1`；历史行保持 180 原值，**不改写历史行**（D7）。
 */
function buildAuditQueryPreview(query: string): {
  queryPreview: string;
  previewVersion: string;
  previewTruncated: boolean;
  previewOriginalBytes: number;
} {
  const redacted = redactQueryPreview(query);
  const built = buildQueryPreview(redacted, {
    maxCodePoints: QUERY_PREVIEW_MAX_CODEPOINTS,
    previewVersion: PREVIEW_VERSION_V2P5
  });
  return {
    queryPreview: built.preview,
    previewVersion: built.previewVersion,
    previewTruncated: built.truncated,
    previewOriginalBytes: built.originalBytes
  };
}

function queryOperation(query: string): string {
  const match = query.trim().match(/^([a-z]+)/i);
  const op = match?.[1]?.toLowerCase();
  if (!op) return "unknown";
  if (["select", "show", "describe", "with"].includes(op)) return op;
  return "unknown";
}

function queryAuditMeta(toolArgs: unknown, toolName?: string): Partial<Parameters<typeof writeLog>[0]> & { queryTables?: string[] } {
  // A catalog keyword is neither SQL nor a source of query previews.
  if (toolName && catalogTools.has(toolName)) return {};
  const rawQuery = findRawQuery(toolArgs);
  if (!rawQuery) return {};
  const preview = buildAuditQueryPreview(rawQuery);
  return {
    queryHash: createHash("sha256").update(rawQuery).digest("hex"),
    queryLength: rawQuery.length,
    queryOperation: queryOperation(rawQuery),
    queryPreview: preview.queryPreview,
    previewVersion: preview.previewVersion,
    previewTruncated: preview.previewTruncated,
    previewOriginalBytes: preview.previewOriginalBytes,
    // U11：摘要基于完整的受控规范化输入，digest_kind 区分来源类型。
    // P1-36 D10：wiki_search 的摘要是检索文本，不得标成 sql。
    digestKind: toolName === "wiki_search" ? "search_text" : "sql",
    queryTables: extractQueryTables(rawQuery)
  };
}

function findBooleanFlag(value: unknown, keyName: string, depth = 0): boolean | undefined {
  if (!value || depth > 5) return undefined;
  if (typeof value === "string" && value.trim().startsWith("{")) {
    try {
      return findBooleanFlag(JSON.parse(value), keyName, depth + 1);
    } catch {
      return undefined;
    }
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findBooleanFlag(item, keyName, depth + 1);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  if (typeof value !== "object") return undefined;
  for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
    if (key === keyName && typeof nested === "boolean") return nested;
    const found = findBooleanFlag(nested, keyName, depth + 1);
    if (found !== undefined) return found;
  }
  return undefined;
}

function inspectRowsAndColumns(value: unknown, depth = 0): { rows?: number; columns?: number } {
  if (!value || depth > 5) return {};
  if (Array.isArray(value)) {
    const nested = value.map((item) => inspectRowsAndColumns(item, depth + 1));
    return nested.reduce((best, item) => ({
      rows: best.rows ?? item.rows,
      columns: best.columns ?? item.columns
    }), {} as { rows?: number; columns?: number });
  }
  if (typeof value !== "object") return {};
  const record = value as Record<string, unknown>;
  const rows = Array.isArray(record.rows) ? record.rows.length : typeof record.totalRows === "number" ? record.totalRows : undefined;
  const columns = Array.isArray(record.columns) ? record.columns.length : Array.isArray(record.headers) ? record.headers.length : undefined;
  if (rows !== undefined || columns !== undefined) return { rows, columns };
  for (const nested of Object.values(record)) {
    if (typeof nested === "string" && nested.trim().startsWith("{")) {
      try {
        const inspected = inspectRowsAndColumns(JSON.parse(nested), depth + 1);
        if (inspected.rows !== undefined || inspected.columns !== undefined) return inspected;
      } catch {
        // best-effort only
      }
    }
    const inspected = inspectRowsAndColumns(nested, depth + 1);
    if (inspected.rows !== undefined || inspected.columns !== undefined) return inspected;
  }
  return {};
}

function responseAuditMeta(
  body: Buffer,
  contentType: string | string[] | number | undefined,
  options: { toolName?: string; rowCap?: number } = {}
): Partial<Parameters<typeof writeLog>[0]> {
  const meta: Partial<Parameters<typeof writeLog>[0]> = { responseBytes: body.byteLength };
  const type = Array.isArray(contentType) ? contentType.join(",") : String(contentType ?? "");
  if (!type.includes("application/json")) return meta;
  try {
    const parsed = JSON.parse(body.toString());
    const inspected = inspectRowsAndColumns(parsed);
    meta.responseRowCount = inspected.rows;
    meta.responseColumnCount = inspected.columns;
    meta.responseTruncated = findBooleanFlag(parsed, "truncated");
    // Spec 162 §7.5 / SC-10 — a successful lucy_query always writes 0 or 1.
    // Only lucy_query; lucy_freshness / lucy_explain_query keep their own 0.
    if (options.toolName === "lucy_query" && meta.responseTruncated !== true) {
      const resolved = resolveResponseTruncated({
        upstreamTruncated: meta.responseTruncated,
        rowCount: inspected.rows ?? null,
        rowCap: options.rowCap ?? null
      });
      meta.responseTruncated = resolved.responseTruncated === 1;
    }
  } catch {
    // byte size is still useful even when JSON parsing fails.
  }
  return meta;
}

/**
 * REQ-0119 SC-06：禁止无界 pipe。经计量 Transform 转发；触顶则中止并写机读失败（若尚未 headers）。
 */
function pipeResponse(
  upstream: IncomingMessage,
  res: ServerResponse,
  opts: {
    toolName?: string;
    agentId?: string;
    workloadClass?: "interactive" | "integration";
    /** REQ-0218 T08 — called once when the streamed body trips a SC-06 cap. */
    onBodyLimit?: (err: UpstreamBodyLimitError) => void;
  } = {}
): void {
  const headers: Record<string, string | string[] | number> = {};
  for (const [k, v] of Object.entries(upstream.headers)) {
    if (v !== undefined) headers[k] = v;
  }
  const toolBucket = toolBucketForSc06(opts.toolName);
  const meter = getUpstreamBodyBudget().createMeterTransform({ toolBucket });
  let headersSent = false;
  const sendHead = () => {
    if (headersSent || res.headersSent) return;
    headersSent = true;
    res.writeHead(upstream.statusCode ?? 200, headers);
  };
  meter.on("error", (err: Error) => {
    upstream.destroy();
    if (err instanceof UpstreamBodyLimitError && opts.agentId) {
      getMcpAgentUsageTracker().noteSc06Trip(
        opts.agentId,
        toolBucket,
        opts.workloadClass === "integration" ? "integration" : "interactive"
      );
    }
    if (err instanceof UpstreamBodyLimitError) {
      try {
        opts.onBodyLimit?.(err);
      } catch (auditErr) {
        console.error("[lucy-proxy] failed to record body-limit audit", auditErr);
      }
    }
    if (!res.headersSent) {
      const reason = err instanceof UpstreamBodyLimitError ? err.reason : "response_too_large";
      const body = renderFailureBody({
        jsonrpc: "2.0",
        error: {
          code: -32000,
          message: reason,
          data: {
            reason,
            retryable: false
          }
        }
      }, { origin: "local", reason, category: reason === "memory_pressure" ? "capacity" : "unsupported", retryable: false });
      res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(body) });
      res.end(body);
      return;
    }
    res.destroy(err);
  });
  sendHead();
  upstream.pipe(meter).pipe(res);
}

function kxCatalogTool() {
  return {
    name: "kx_catalog",
    description: "Compatibility catalog. Lists only the sources available to this agent. Prefer lucy_catalog for new clients.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false
    }
  };
}

function lucyCatalogTool() {
  return {
    name: "lucy_catalog",
    description: "List only the connections and semantic sources available to this agent, with safe query examples for the visible domain. Call this before choosing a database or source.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false
    }
  };
}

function selfIdentityGetTool() {
  const entry = TOOL_REGISTRY.find((item) => item.canonicalName === SELF_IDENTITY_GET_TOOL);
  return {
    name: SELF_IDENTITY_GET_TOOL,
    description: entry?.description
      ?? "核对当前连接已认证 Agent、授权角色、凭据元数据与生效访问范围摘要（仅当前连接，不能找回密钥）。",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false
    }
  };
}

function lucyReadSourceTool() {
  return {
    name: "lucy_read_source",
    description: "Read one authorized semantic source through the MCP gateway. This is the stable server wrapper for sl_read_source and is filtered by role/source policy.",
    inputSchema: {
      type: "object",
      properties: {
        connectionId: { type: "string" },
        sourceName: { type: "string" },
        // REQ-0282 §3.1.1 — optional pinning escape. `source` matches only the
        // exact semantic name; `table` only the full physical table name.
        nameKind: { type: "string", enum: ["source", "table"] }
      },
      required: ["connectionId", "sourceName"],
      additionalProperties: true
    }
  };
}

function semanticQueryInputProperties(maxLimit: number) {
  const semanticFieldRef = {
    type: "object",
    properties: {
      field: { type: "string", minLength: 1 },
      granularity: { type: "string" },
      name: { type: "string" }
    },
    required: ["field"],
    additionalProperties: true
  };
  const orderByRef = {
    type: "object",
    properties: {
      field: { type: "string", minLength: 1 },
      direction: { type: "string", enum: ["asc", "desc"] }
    },
    required: ["field"],
    additionalProperties: true
  };
  const measureRef = {
    anyOf: [
      { type: "string", minLength: 1 },
      {
        type: "object",
        properties: {
          expr: { type: "string", minLength: 1 },
          name: { type: "string", minLength: 1 }
        },
        required: ["expr"],
        additionalProperties: true
      }
    ]
  };
  const filterRef = {
    anyOf: [
      { type: "string", minLength: 1 },
      {
        type: "object",
        properties: {
          field: { type: "string", minLength: 1 },
          op: {
            type: "string",
            enum: [
              "=", "!=", ">", ">=", "<", "<=",
              "eq", "ne", "gt", "gte", "lt", "lte",
              "in", "not_in", "contains", "like", "starts_with", "ends_with",
              "is_null", "is_not_null", "between"
            ],
            description:
              'Filter operator. Prefer "=", "!=", ">", ">=", "<", "<=", "in", "not_in", "contains", "like", "starts_with", "ends_with", "is_null", "is_not_null", or "between" (with a 2-element scalar array [start, end] in value/values). Standard aliases eq/ne/gt/gte/lt/lte are also accepted.'
          },
          value: {},
          values: { type: "array" }
        },
        required: ["field"],
        additionalProperties: true
      }
    ]
  };

  return {
    connectionId: { type: "string" },
    measures: {
      type: "array",
      description: 'Use "source.measure" from the visible schema. For an ad hoc aggregate use {"expr":"sum(source.amount)","name":"amount_sum"}. Substitute exact source and column identifiers, never display labels. Use a distinct output name. Each expression must reference its source even if source is set above. For row counts use a declared row-count measure or count(source.non_null_key).',
      items: measureRef
    },
    dimensions: {
      type: "array",
      description: 'Group by exact schema identifiers, e.g. [{"field":"source.event_date","granularity":"month"}]. Do not sort by a time-grain alias.',
      items: semanticFieldRef
    },
    filters: { anyOf: [filterRef, { type: "array", items: filterRef }] },
    segments: { type: "array", items: { type: "string", minLength: 1 } },
    order_by: {
      type: "array",
      description: "Sort items ({field, direction?: 'asc'|'desc'}). For string measures like 'source.measure', field MUST repeat the full 'source.measure' (never a bare short name); also accepts selected 'source.dimension', object measures[].name, or non-granularity dimensions[].name (exact match). Omit order_by if sorting is not requested. Synonyms order_by/orderBy must match if both provided.",
      items: orderByRef
    },
    orderBy: {
      type: "array",
      description: "Alias of order_by. For string measures like 'source.measure', field MUST repeat the full 'source.measure' (never a bare short name); also accepts selected 'source.dimension', object measures[].name, or non-granularity dimensions[].name (exact match). Must match order_by if both provided.",
      items: orderByRef
    },
    limit: { type: "number", minimum: 1, maximum: maxLimit }
  };
}

function lucyQueryTool(maxLimit: number) {
  return {
    name: "lucy_query",
    description: "Run an authorized semantic query through MCP gateway guardrails. This is the primary tool for factual data retrieval. Use source-qualified measures, dimensions, filters, segments, and order fields; order_by/orderBy also supports current-query measures[].name and non-granularity dimensions[].name aliases (case-sensitive exact match; conflicting or dotted aliases are rejected locally). dimensions/order_by must be arrays of objects, never strings.",
    inputSchema: {
      type: "object",
      properties: semanticQueryInputProperties(maxLimit),
      required: ["connectionId"],
      additionalProperties: true
    }
  };
}

function lucyExplainQueryTool(maxLimit: number) {
  return {
    name: "lucy_explain_query",
    description: "Diagnostic tool: explain how the MCP gateway would authorize and guardrail a semantic query without executing it. Shares the same order_by/orderBy alias rules (source.column, measures[].name, non-granularity dimensions[].name) as lucy_query. Use after a query is denied or when debugging permissions/guardrails; do not use as a routine dry-run before simple factual queries. dimensions/order_by must be arrays of objects, never strings.",
    inputSchema: {
      type: "object",
      properties: semanticQueryInputProperties(maxLimit),
      required: ["connectionId"],
      additionalProperties: true
    }
  };
}

function lucyFreshnessTool() {
  return {
    name: "lucy_freshness",
    description: "Return freshness metadata for one authorized source. R1 reports semantic-layer metadata freshness and leaves physical data freshness explicit when unavailable.",
    inputSchema: {
      type: "object",
      properties: {
        connectionId: { type: "string" },
        sourceName: { type: "string" }
      },
      required: ["connectionId", "sourceName"],
      additionalProperties: false
    }
  };
}

function lucyBeginQuestionTool() {
  return {
    name: "lucy_begin_question",
    description:
      `Recommended at the start of each new user business question. Prefer the user's original wording in \`question\`; always provide \`intentSummary\`. When multiple visible sources may match the same business term, the server allows the query but discloses the selection in answer_verifiability.sourceSelection (tell the user which source you used and that it was unconfirmed). source_ambiguity_gate is returned only for hard failures (unresolved refs, catalog health, cross-connection, more than ${SOURCE_COUNT_CAP} sources, or no source-qualified reference at all while the business term matches several sources); then retry as a single-source query using \`source.measure\` keys. Skipping begin does not bypass these hard checks. Do not call for protocol checks or tool discovery only.`,
    inputSchema: {
      type: "object",
      properties: {
        // REQ-0218 D3 — 上限 8,000 码点；服务端对超长原文按码点截断记录，不拒绝调用。
        question: { type: "string", maxLength: 8000 },
        intentSummary: { type: "string", maxLength: 500 },
        followUp: { type: "boolean" },
        entities: {
          type: "array",
          items: { type: "string" },
          maxItems: 20
        },
        // P0-1：显式指定生效绑定。优先于触发匹配；不回退触发匹配。
        caliberBindingId: { type: "string", maxLength: 200 }
      },
      required: ["intentSummary"],
      additionalProperties: false
    }
  };
}

function lucyContinueQuestionTool() {
  return {
    name: "lucy_continue_question",
    description:
      "Budget escape after question_budget_exhausted. Pass the continueToken from that response. Default mode `continue` continues the same question (without lucy_begin_question, up to 5 continuations). When the stop payload has continuable=false and its next_step asks for mode=new_question, pass mode=new_question to reopen the budget for a new question on the same token (begin-not-available scopes only; where lucy_begin_question is available, use it instead). This is a budget limit, not a permission denial.",
    inputSchema: {
      type: "object",
      properties: {
        token: { type: "string" },
        // P1-74 / D7：显式 `continue`（默认）或 `new_question`；旧客户端只传 token ⇒ continue。
        mode: { type: "string", enum: ["continue", "new_question"] }
      },
      required: ["token"],
      additionalProperties: false
    }
  };
}

function connectionListTool() {
  return {
    name: "connection_list",
    description: "List only the database connections available to this agent. This proxy-local response is already filtered by effective permissions.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false
    }
  };
}

function wikiSearchTool() {
  return {
    name: "wiki_search",
    description: "Search only wiki pages this agent is authorized to read. Returned keys are canonical and can be passed directly to wiki_read.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        q: { type: "string" },
        connectionId: { type: "string" },
        limit: { type: "number", minimum: 1, maximum: 20 }
      },
      additionalProperties: true
    }
  };
}

function wikiReadTool() {
  return {
    name: "wiki_read",
    description: "Read an authorized wiki page by canonical key. Unauthorized pages return a generic access denied response.",
    inputSchema: {
      type: "object",
      properties: {
        key: { type: "string" }
      },
      required: ["key"],
      additionalProperties: true
    }
  };
}

function lucySkillSearchTool() {
  return {
    name: "lucy_skill_search",
    description: "Search available governed domain skills and SOPs by keyword or business intent.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search keyword or business question" },
        domain: { type: "string", description: "Optional domain filter (e.g. superstore, kx_financial)" }
      },
      required: ["query"],
      additionalProperties: true
    }
  };
}

function lucySkillReadTool() {
  return {
    name: "lucy_skill_read",
    description: "Read the full execution SOP and guidelines of a governed domain skill.",
    inputSchema: {
      type: "object",
      properties: {
        skill_name: { type: "string", description: "The name or URI of the skill to read (e.g. superstore-profit-breakdown)" }
      },
      required: ["skill_name"],
      additionalProperties: true
    }
  };
}

/**
 * Spec 162 §7.8 / SC-13 — 认证路径. Executes a published route as a
 * role-scoped `lucy_query`; the answer carries `routeId` and its source.
 */
function lucyCertifiedRouteTool() {
  return {
    name: "lucy_certified_route",
    description: "Run a published certified route. The answer reports the route id and source it read. Access still follows this agent's permissions.",
    inputSchema: {
      type: "object",
      properties: {
        routeId: { type: "string", description: "Published certified route id" },
        templateId: { type: "string", description: "Published report template id (pilot: public_cloud_pnl_quarterly)" }
      },
      additionalProperties: false
    }
  };
}

/** Spec 162 §7.8 / SC-19 — single P&L template pilot. */
function lucyReportTemplateTool() {
  return {
    name: "lucy_report_template",
    description: "Run a published report template and get its source plus the applied version. Pilot scope: public_cloud_pnl_quarterly.",
    inputSchema: {
      type: "object",
      properties: {
        templateId: { type: "string" }
      },
      required: ["templateId"],
      additionalProperties: false
    }
  };
}

/** REQ-0228 A1.0：探针 ACL 拒绝（`ops_not_granted:<tool>`／`ops_grant_unmatched:<tool>`）的结构化载荷。 */
function probeAclDenialData(toolName: string, reason: string): Record<string, unknown> | null {
  if (!isProbeToolName(toolName)) return null;
  for (const code of ["ops_not_granted", "ops_grant_unmatched"] as const) {
    if (reason === `${code}:${toolName}`) {
      return {
        code,
        message: code === "ops_not_granted" ? "该探针未被授权" : "工具已授权，但授权域未覆盖该探针",
        detail: { tool: toolName }
      };
    }
  }
  return null;
}

/** REQ-0377 — canonical-only compile tool descriptor with dynamic maxLimit. */
function dataQueryCompileToolDescriptor(maxLimit: number): Record<string, unknown> {
  return {
    name: DATA_QUERY_COMPILE_TOOL,
    description:
      "语义查询 SQL 编译：仅在用户明确要求可在外部自行执行的只读 SQL 时使用；编译工具不执行查询、不返回业务数据，只需要数据结果时使用 data_query_run。",
    inputSchema: buildDataQueryCompileInputSchema({ maxLimit })
  };
}

// Local tools the proxy serves itself (never forwarded to KTX). Each is only injected
// into tools/list when visibleTools allows it — same explicit allow-list gate as any
// other tool (spec 08 §15 decision 2: no derived/bypass condition).
function localToolBuilders(
  limitPolicy: QueryLimitPolicy = resolveQueryLimitPolicy()
): Array<{ name: string; build: () => Record<string, unknown> }> {
  const builders: Array<{ name: string; build: () => Record<string, unknown> }> = [
    { name: "connection_list", build: connectionListTool },
    { name: "lucy_catalog", build: lucyCatalogTool },
    { name: "lucy_read_source", build: lucyReadSourceTool },
    { name: "lucy_query", build: () => lucyQueryTool(limitPolicy.maxLimit) },
    { name: DATA_QUERY_COMPILE_TOOL, build: () => dataQueryCompileToolDescriptor(limitPolicy.maxLimit) },
    { name: "lucy_explain_query", build: () => lucyExplainQueryTool(limitPolicy.maxLimit) },
    { name: "lucy_freshness", build: lucyFreshnessTool },
    { name: "kx_catalog", build: kxCatalogTool },
    { name: "wiki_search", build: wikiSearchTool },
    { name: "wiki_read", build: wikiReadTool },
    { name: "lucy_skill_search", build: lucySkillSearchTool },
    { name: "lucy_skill_read", build: lucySkillReadTool },
    { name: METRIC_SEARCH_TOOL, build: lucyMetricSearchToolDescriptor },
    { name: METRIC_READ_TOOL, build: lucyMetricReadToolDescriptor },
    { name: "lucy_certified_route", build: lucyCertifiedRouteTool },
    { name: "lucy_report_template", build: lucyReportTemplateTool },
    { name: SELF_IDENTITY_GET_TOOL, build: selfIdentityGetTool }
  ];
  if (frozenDetailConfigured()) builders.push({ name: DETAIL_FETCH_TOOL, build: detailFetchTool });
  if (isDataModelingEnabled()) {
    builders.push({ name: DATA_HANDOFF_PREPARE_TOOL, build: dataHandoffPrepareToolDescriptor });
  }
  if (process.env.LUCY_ENABLE_QUESTION_TOOL !== "false") {
    builders.push({ name: "lucy_begin_question", build: lucyBeginQuestionTool });
    builders.push({ name: "lucy_continue_question", build: lucyContinueQuestionTool });
  }
  // L25-16 — 控制面工具（`lucy_ops_*`）同样由代理本地服务。可见性只取决于
  // `role.allow.ops`（`allowedToolNames` 的控制面分支），**不要求任何数据面能力**。
  for (const descriptor of opsToolDescriptors()) {
    builders.push({ name: descriptor.name, build: () => descriptor });
  }
  return builders;
}

/**
 * P1-60 (Spec §3 D1–D2): inactive / unknown 下从 visibleTools 移除 lucy_begin_question。
 * 分类读取失败按 unknown 隐藏 begin；其余工具与 continue 保持。
 */
async function shouldHideBeginQuestion(
  identity: Identity,
  sessionId: string | null | undefined,
  work?: InstructionsWork
): Promise<boolean> {
  const started = performance.now();
  try {
    const identityKey = budgetIdentityKey(identity.userId, identity.tokenHashPrefix ?? "");
    const scopeKey = sessionId ? bindingScopeKey(identityKey, sessionId) : undefined;
    const proof = work ? { dir: caliberBindingsPath(await loadContentPaths()), metrics: work.participationProof } : undefined;
    const participation = await classifyCaliberParticipation({ scopeKey, proof });
    return participation !== "active";
  } catch {
    return true;
  } finally {
    if (work) work.timings.begin_visibility = performance.now() - started;
  }
}

/**
 * P1-74 / D7：预算开启时，凡可见任一**计费问数工具**的身份必须可达
 * `lucy_continue_question`（含 mode=new_question）。只放宽该逃生工具的
 * 可见性／可达性，不新增任何 connection／source／行权限；wiki-only 等
 * 非问数身份不在本条范围，沿用既有 ACL（SC-47 合同不变）。
 */
const BILLED_DATA_TOOL_NAMES = new Set([
  "lucy_query",
  "lucy_read_source",
  "lucy_freshness",
  "lucy_explain_query"
]);

function budgetEscapeToolReachable(visibleTools: ReadonlySet<string> | readonly string[]): boolean {
  if (!questionBudgetEnabled()) return false;
  for (const tool of visibleTools) {
    if (BILLED_DATA_TOOL_NAMES.has(tool)) return true;
  }
  return false;
}

/** REQ-0218 D3/D12 — 原文记录上限（Unicode 码点）。 */
export const INQUIRY_QUESTION_MAX_CODEPOINTS = 8000;

const BEGIN_QUESTION_TOOL = "lucy_begin_question";

function legacyBudgetFallback(identity: Identity, sessionId: string | null | undefined): string {
  return `${identity.tokenHashPrefix ?? "no-token"}:${sessionId ?? "no-session"}`;
}

type BeginParticipation = "inactive" | "active" | "unknown";

async function classifyBeginParticipation(
  identity: Identity,
  sessionId: string | null | undefined
): Promise<BeginParticipation> {
  try {
    const identityKey = budgetIdentityKey(identity.userId, identity.tokenHashPrefix ?? "");
    const scopeKey = sessionId ? bindingScopeKey(identityKey, sessionId) : undefined;
    return await classifyCaliberParticipation({ scopeKey });
  } catch {
    return "unknown";
  }
}

/**
 * REQ-0218 D2 — 「可登记」判定（只登记，不开题、不碰预算）。
 *
 * 四条同时满足：① 参与度为 `inactive`（由调用方先分类）；② 本次请求的预算作用域
 * 续查策略不是 `active`（预算整体关闭时不读状态）；③ 身份可见任一计费问数工具；
 * ④ begin 的同一 ACL 判定为允许，或仅在「角色工具授予」一步拒绝。
 */
async function canRegisterInquiry(
  identity: Identity,
  sessionId: string | null | undefined,
  turnId: string | undefined
): Promise<boolean> {
  if (questionBudgetEnabled()) {
    const identityKey = budgetIdentityKey(identity.userId, identity.tokenHashPrefix ?? "");
    const fallbackScope = legacyBudgetFallback(identity, sessionId);
    const policy = await questionBudget
      .readContinuationPolicy({
        identityKey,
        sessionId,
        turnId,
        fallbackScope
      })
      .catch(() => ({ readable: false as const, reason: "question_budget_unavailable" as const }));
    if (!policy.readable || policy.continuationPolicy === "active") return false;
  }

  const visible = await allowedToolNames(identity).catch(() => [] as string[]);
  if (!visible.some((tool) => BILLED_DATA_TOOL_NAMES.has(tool))) return false;

  const decision = await aclCheck(identity, BEGIN_QUESTION_TOOL, {}).catch(() => null);
  return Boolean(decision && (decision.allowed || decision.denialStage === "tool_grant"));
}

async function resolveBeginListVisibility(
  identity: Identity,
  sessionId: string | null | undefined,
  turnId: string | undefined
): Promise<{ participation: BeginParticipation; canRegister: boolean; hideBegin: boolean }> {
  const participation = await classifyBeginParticipation(identity, sessionId);
  if (participation === "active") return { participation, canRegister: false, hideBegin: false };
  if (participation !== "inactive") return { participation, canRegister: false, hideBegin: true };
  const canRegister = await canRegisterInquiry(identity, sessionId, turnId);
  return { participation, canRegister, hideBegin: !canRegister };
}

function rewriteToolCall(parsed: Record<string, unknown>, upstreamTool: string, args: Record<string, unknown>): Buffer {
  const params = parsed.params && typeof parsed.params === "object" && !Array.isArray(parsed.params)
    ? { ...(parsed.params as Record<string, unknown>) }
    : {};
  return Buffer.from(JSON.stringify({
    ...parsed,
    params: {
      ...params,
      name: upstreamTool,
      arguments: args
    }
  }));
}

function lucyReadSourceUpstreamArgs(args: unknown): Record<string, unknown> {
  const record = args && typeof args === "object" && !Array.isArray(args) ? args as Record<string, unknown> : {};
  // REQ-0282 §3.1.3 — the upstream body is the whitelist object only:
  // `{ connectionId, sourceName, schema? }`. Alias keys, `nameKind` and any
  // unknown keys are stripped here, not forwarded.
  const connectionId = record.connectionId ?? record.connection_id ?? record.connection;
  const sourceName = record.sourceName ?? record.source_name ?? record.source ?? record.table;
  const schema = typeof record.schema === "string" && record.schema.trim() ? record.schema.trim() : undefined;
  return {
    ...(typeof connectionId === "string" && connectionId.trim() ? { connectionId: connectionId.trim() } : {}),
    ...(typeof sourceName === "string" && sourceName.trim() ? { sourceName: sourceName.trim() } : {}),
    ...(schema ? { schema } : {})
  };
}

/**
 * REQ-0282 §3.2.3 — downlink projection consumes the request's pinned
 * authority (semantic YAML + queryGuard) so it never re-reads a newer
 * generation after authorization.
 */
function pinnedReadSourceAuthority(
  bundle: CoherentReadSourceBundle | undefined,
  connectionId: string | undefined,
  sourceName: string | undefined
): {
  authoritativeSource?: LocalAuthoritativeSource | null;
  authoritativeQueryGuard?: CoherentReadSourceBundle["queryGuardSnapshot"];
} {
  if (!bundle || !connectionId || !sourceName) return {};
  const key = `${normalizeSourceRef(connectionId)}\0${normalizeSourceRef(sourceName)}`;
  return {
    authoritativeSource: bundle.authoritativeSources.get(key) ?? null,
    authoritativeQueryGuard: bundle.queryGuardSnapshot
  };
}

/**
 * REQ-030-113 — a single canonical candidate injects `sourceName` (even when no
 * field changes) and qualifies bare field/measure refs. Candidates key on
 * connection+schema+canonical name so same-named sources across connections or
 * schemas never merge. Output aliases and explicit targets stay untouched, and
 * ambiguous requests keep the existing `explicit_table_required` /
 * `ambiguous_field` repair path (no ACL widening, no silent source choice).
 */
export function inferSingleSourceQueryArgs(
  permissions: EffectivePermissions,
  args: Record<string, unknown>
): { args: Record<string, unknown>; inferredSourceName?: string; normalizedCount: number } {
  const existingSourceName = firstStringValue(args, ["sourceName", "source_name", "source", "table"]);
  const connectionId = firstStringValue(args, ["connectionId", "connection_id", "connection"]);
  const sources = (permissions.sources ?? []).filter((source) => !connectionId || source.connectionId === connectionId);
  const unique = new Map(
    sources.map((source) => [`${source.connectionId}::${source.schema}::${source.sourceName}`, source])
  );
  const sourceName = existingSourceName ?? (unique.size === 1 ? [...unique.values()][0].sourceName : undefined);
  if (!sourceName) return { args, normalizedCount: 0 };
  const qualify = (value: string) => (value.includes(".") ? value : `${sourceName}.${value}`);
  let normalizedCount = 0;
  const next: Record<string, unknown> = existingSourceName ? { ...args } : { ...args, sourceName };
  const SEMANTIC_KEY = /^[A-Za-z_]\w*\.[A-Za-z_]\w*$/;
  const QUALIFIED_DOTTED_KEY = /^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)+$/;
  const knownConnectionIds = new Set<string>(
    [connectionId, ...sources.map((source) => source.connectionId)].filter(
      (id): id is string => typeof id === "string" && id.trim().length > 0
    )
  );
  const isAlreadyQualifiedMeasureKey = (value: string): boolean => {
    const trimmed = value.trim();
    if (QUALIFIED_DOTTED_KEY.test(trimmed)) return true;
    for (const connId of knownConnectionIds) {
      if (trimmed.startsWith(`${connId}.`)) {
        const rest = trimmed.slice(connId.length + 1);
        if (/^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*$/.test(rest)) return true;
      }
    }
    return false;
  };
  const outputAliases = collectDeclaredOrderByAliasKeys(args);
  if (Array.isArray(args.measures)) {
    for (const measure of args.measures) {
      if (typeof measure === "string") {
        const inlineAlias = inlineMeasureResultAlias(measure);
        if (inlineAlias) outputAliases.add(inlineAlias);
        continue;
      }
      if (measure && typeof measure === "object" && !Array.isArray(measure)) {
        const record = measure as Record<string, unknown>;
        const name = typeof record.name === "string" ? record.name.trim() : "";
        if (name && !SEMANTIC_KEY.test(name)) outputAliases.add(name);
        const expr = typeof record.expr === "string" ? record.expr.trim() : "";
        const inlineAlias = expr ? inlineMeasureResultAlias(expr) : null;
        if (inlineAlias) outputAliases.add(inlineAlias);
      }
    }
  }
  const qualifyFieldList = (list: unknown, allowAliases: boolean) => {
    if (!Array.isArray(list)) return list;
    return list.map((item) => {
      if (typeof item === "string") {
        if (allowAliases && outputAliases.has(item)) return item;
        const value = qualify(item);
        if (value !== item) normalizedCount += 1;
        return value;
      }
      if (item && typeof item === "object" && typeof (item as { field?: unknown }).field === "string") {
        const field = (item as { field: string }).field;
        if (!field.includes(".")) {
          if (allowAliases && outputAliases.has(field)) return item;
          normalizedCount += 1;
          return { ...(item as Record<string, unknown>), field: qualify(field) };
        }
      }
      return item;
    });
  };
  const SQL_WORDS = new Set([
    "count", "sum", "avg", "min", "max", "distinct", "case", "when", "then", "else", "end",
    "and", "or", "not", "null", "is", "in", "like", "between", "cast", "as", "date", "format",
    "coalesce", "ifnull", "round", "floor", "ceil", "abs", "lower", "upper", "trim", "substring",
    "concat", "interval", "day", "month", "year",
    "true", "false", "now", "current_date", "current_timestamp", "date_format", "str_to_date",
    "unix_timestamp", "datediff", "timestampdiff", "extract", "substring_index", "instr",
    "replace", "mod", "div", "xor", "regexp", "rlike", "asc", "desc", "limit", "offset",
    "group", "by", "order", "having", "select", "from", "where", "union", "exists", "any",
    "some", "all"
  ]);
  // REQ-030-113 §合同2 — qualify only bindable column nodes; quoted literals,
  // function calls, `as` aliases, qualifier-adjacent identifiers and SQL
  // keywords are preserved so unknown expressions reach the original validation
  // path unchanged.
  const qualifySqlExpr = (expr: string): string => {
    const tokens = String(expr).match(/'(?:[^']|'')*'|[A-Za-z_][A-Za-z0-9_]*|\s+|[^\s]/g) ?? [];
    for (let index = 0; index < tokens.length; index += 1) {
      const token = tokens[index];
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(token) || SQL_WORDS.has(token.toLowerCase())) continue;
      let nextSignificant = "";
      for (let ahead = index + 1; ahead < tokens.length; ahead += 1) {
        if (!/^\s+$/.test(tokens[ahead])) {
          nextSignificant = tokens[ahead];
          break;
        }
      }
      if (nextSignificant === "(") return String(expr);
    }
    let changed = false;
    let previousSignificant = "";
    const out: string[] = [];
    for (let index = 0; index < tokens.length; index += 1) {
      const token = tokens[index];
      if (/^\s+$/.test(token)) {
        out.push(token);
        continue;
      }
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(token)) {
        previousSignificant = token;
        out.push(token);
        continue;
      }
      let nextSignificant = "";
      for (let ahead = index + 1; ahead < tokens.length; ahead += 1) {
        if (!/^\s+$/.test(tokens[ahead])) {
          nextSignificant = tokens[ahead];
          break;
        }
      }
      const shouldQualify = !SQL_WORDS.has(token.toLowerCase())
        && previousSignificant.toLowerCase() !== "as"
        && previousSignificant !== "."
        && nextSignificant !== "."
        && nextSignificant !== "(";
      if (shouldQualify) {
        out.push(`${sourceName}.${token}`);
        changed = true;
      } else {
        out.push(token);
      }
      previousSignificant = token;
    }
    return changed ? out.join("") : String(expr);
  };
  const normalizeMeasure = (measure: unknown): unknown => {
    if (typeof measure === "string") {
      // REQ-030-113 §合同2 — string measures are semantic keys OR ad-hoc SQL
      // expressions; already-qualified keys (including connectionId.source.measure
      // with hyphenated connection IDs) stay untouched instead of entering the
      // SQL tokenizer.
      if (isAlreadyQualifiedMeasureKey(measure)) return measure;
      if (!SEMANTIC_KEY.test(measure.trim()) && /[A-Za-z_]/.test(measure)) {
        const tokenized = qualifySqlExpr(measure);
        if (tokenized !== measure) normalizedCount += 1;
        return tokenized;
      }
      const value = qualify(measure);
      if (value !== measure) normalizedCount += 1;
      return value;
    }
    if (measure && typeof measure === "object" && !Array.isArray(measure)) {
      const record = measure as Record<string, unknown>;
      const expr = typeof record.expr === "string" ? record.expr.trim() : "";
      const name = typeof record.name === "string" ? record.name.trim() : "";
      // Model confusion: semantic key stuffed into `{name, expr}`. Normalize to
      // the string form so the semantic layer resolves it.
      if (expr && SEMANTIC_KEY.test(expr)) {
        normalizedCount += 1;
        return expr;
      }
      if (!expr && name && SEMANTIC_KEY.test(name)) {
        normalizedCount += 1;
        return name;
      }
      // Ad-hoc SQL expression: qualify bare columns outside quoted literals.
      if (expr && /[A-Za-z_]/.test(expr)) {
        const qualifiedExpr = qualifySqlExpr(expr);
        if (qualifiedExpr !== expr) {
          normalizedCount += 1;
          return { ...record, expr: qualifiedExpr };
        }
      }
    }
    return measure;
  };
  next.measures = Array.isArray(args.measures) ? args.measures.map(normalizeMeasure) : args.measures;
  next.dimensions = qualifyFieldList(args.dimensions, false);
  next.order_by = qualifyFieldList(args.order_by, true);
  next.orderBy = qualifyFieldList(args.orderBy, true);
  next.segments = Array.isArray(args.segments)
    ? args.segments.map((segment) => {
        if (typeof segment !== "string") return segment;
        const value = qualify(segment);
        if (value !== segment) normalizedCount += 1;
        return value;
      })
    : args.segments;
  // Structured filters only; free-form strings keep the existing repair path.
  next.filters = Array.isArray(args.filters)
    ? args.filters.map((filter) => {
        if (filter && typeof filter === "object" && typeof (filter as { field?: unknown }).field === "string") {
          const field = (filter as { field: string }).field;
          if (!field.includes(".")) {
            normalizedCount += 1;
            return { ...(filter as Record<string, unknown>), field: qualify(field) };
          }
        }
        return filter;
      })
    : args.filters;
  return { args: next, inferredSourceName: existingSourceName ? undefined : sourceName, normalizedCount };
}

/** Normalize wiki_search args for KTX: prefer query, else lift q/text/keyword, drop aliases. */
function wikiSearchUpstreamArgs(args: unknown): Record<string, unknown> {
  const record = args && typeof args === "object" && !Array.isArray(args) ? args as Record<string, unknown> : {};
  const { q: _q, text: _text, keyword: _keyword, ...rest } = record;
  const existingQuery = typeof rest.query === "string" && rest.query.trim() ? rest.query : undefined;
  if (existingQuery) return { ...rest, query: existingQuery };
  const aliasQuery = firstStringValue(record, ["q", "text", "keyword"]);
  if (aliasQuery) return { ...rest, query: aliasQuery };
  return rest;
}

function isSafeSemanticFieldRef(value: unknown): value is string {
  if (!hasNonEmptyStringValue(value)) return false;
  return !/[^\p{L}\p{N}_.$]/u.test(String(value).trim());
}

function sqlLiteral(value: unknown): string {
  if (value === null) return "NULL";
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  return `'${String(value).replaceAll("'", "''")}'`;
}

type LucyFilterOp = "=" | "!=" | ">" | ">=" | "<" | "<=" | "in" | "not_in" | "contains" | "like" | "starts_with" | "ends_with" | "is_null" | "is_not_null";

function normalizeLucyFilterOp(op: unknown): LucyFilterOp | undefined {
  const raw = op === undefined ? "=" : String(op).trim().toLowerCase().replaceAll("-", "_").replaceAll(" ", "_");
  switch (raw) {
    case "=":
    case "==":
    case "eq":
    case "equals":
    case "equal":
    case "is":
      return "=";
    case "!=":
    case "<>":
    case "ne":
    case "neq":
    case "not_equal":
    case "not_equals":
    case "is_not":
      return "!=";
    case ">":
    case "gt":
      return ">";
    case ">=":
    case "gte":
    case "ge":
      return ">=";
    case "<":
    case "lt":
      return "<";
    case "<=":
    case "lte":
    case "le":
      return "<=";
    case "in":
      return "in";
    case "not_in":
    case "notin":
    case "nin":
      return "not_in";
    case "contains":
    case "include":
    case "includes":
    case "match":
    case "matches":
      return "contains";
    case "like":
      return "like";
    case "starts_with":
    case "startswith":
    case "prefix":
      return "starts_with";
    case "ends_with":
    case "endswith":
    case "suffix":
      return "ends_with";
    case "is_null":
    case "isnull":
    case "null":
      return "is_null";
    case "is_not_null":
    case "isnotnull":
    case "not_null":
      return "is_not_null";
    default:
      return undefined;
  }
}

function sqlLikeLiteral(value: unknown, mode: "contains" | "like" | "starts_with" | "ends_with"): string {
  const text = String(value).replaceAll("'", "''");
  if (mode === "contains") return `'%${text}%'`;
  if (mode === "starts_with") return `'${text}%'`;
  if (mode === "ends_with") return `'%${text}'`;
  return `'${text}'`;
}

/**
 * REQ-0137 §3.2.2 — compile a structured filter tree ({ and: [...] } / { or: [...] })
 * into one parenthesized SQL string on the unprotected path. Returns undefined when
 * the node is not a well-formed logical group.
 */
function compileUnprotectedFilterGroup(node: Record<string, unknown>): string | undefined {
  const hasAnd = Object.prototype.hasOwnProperty.call(node, "and");
  const hasOr = Object.prototype.hasOwnProperty.call(node, "or");
  if (!hasAnd && !hasOr) return undefined;
  if (hasAnd && hasOr) return undefined;
  if (Object.keys(node).length !== 1) return undefined;
  const key = hasOr ? "or" : "and";
  const children = node[key];
  if (!Array.isArray(children) || children.length === 0) return undefined;
  const rendered: string[] = [];
  for (const child of children) {
    if (hasNonEmptyStringValue(child)) {
      rendered.push(child);
      continue;
    }
    if (!isPlainRecord(child)) return undefined;
    const nested = compileUnprotectedFilterGroup(child);
    if (nested !== undefined) {
      rendered.push(nested);
      continue;
    }
    const leaf = normalizeLucyFilterForUpstream(child);
    if (typeof leaf !== "string" || !leaf.trim()) return undefined;
    rendered.push(leaf);
  }
  return `(${rendered.join(key === "or" ? " OR " : " AND ")})`;
}

function normalizeLucyFilterForUpstream(item: unknown): unknown {
  if (hasNonEmptyStringValue(item)) return item;
  if (!isPlainRecord(item)) return item;
  const grouped = compileUnprotectedFilterGroup(item);
  if (grouped !== undefined) return grouped;
  if (!isSafeSemanticFieldRef(item.field)) return item;

  const field = String(item.field).trim();
  const op = normalizeLucyFilterOp(item.op);
  if (!op) return item;
  if (op === "is_null" || op === "is_not_null") {
    return `${field} ${op === "is_null" ? "IS NULL" : "IS NOT NULL"}`;
  }
  if (op === "in" || op === "not_in") {
    const rawValues = Array.isArray(item.values) ? item.values : Array.isArray(item.value) ? item.value : [];
    const rendered = `${field} IN (${rawValues.map(sqlLiteral).join(", ")})`;
    return op === "not_in" ? `NOT (${rendered})` : rendered;
  }
  if (op === "contains" || op === "like" || op === "starts_with" || op === "ends_with") {
    const value = Object.prototype.hasOwnProperty.call(item, "value") ? item.value : Array.isArray(item.values) ? item.values[0] : "";
    return `${field} LIKE ${sqlLikeLiteral(value, op)}`;
  }
  const value = Object.prototype.hasOwnProperty.call(item, "value") ? item.value : Array.isArray(item.values) ? item.values[0] : "";
  return `${field} ${op} ${sqlLiteral(value)}`;
}

function normalizeLucyFiltersForUpstream(value: unknown): unknown {
  if (value === undefined) return undefined;
  const items = Array.isArray(value) ? value : [value];
  return items.map(normalizeLucyFilterForUpstream);
}

function lucyQueryUpstreamArgs(args: unknown, workloadClass?: unknown): Record<string, unknown> {
  const record = args && typeof args === "object" && !Array.isArray(args) ? args as Record<string, unknown> : {};
  const normalized = {
    ...record,
    filters: normalizeLucyFiltersForUpstream(record.filters),
    limit: numericLimitForWorkload(record.limit, workloadClass)
  };
  // Spec 125: always ask upstream for compiled SQL so hot store can persist generated_sql.
  return mergeIncludeSql(normalized);
}

function generatedSqlAuditFields(
  toolName: string,
  toolResultBody: unknown
): Partial<Parameters<typeof writeLog>[0]> {
  if (toolName !== "lucy_query") return {};
  const sql = extractSqlFromToolResult(toolResultBody);
  if (!sql?.trim()) return {};
  return {
    generatedSql: sql,
    queryHash: createHash("sha256").update(sql).digest("hex"),
    queryLength: sql.length,
    queryOperation: queryOperation(sql),
    // P1-36 D10：lucy_query 的摘要来自上游编译出的 SQL。
    digestKind: "sql"
  };
}

/**
 * REQ-0219 §2.1 — 从外部错误文本（上游响应摘录、KTX 文本、数据库驱动文本）
 * 生成受控占位，用于 audit error_detail 存储。
 * Lucy 自有固定文案（如 "upstream_status=500"）不经此函数。
 */
function replaceExternalErrorDetail(text: string): { replaced: string; wasReplaced: true } {
  return { replaced: formatExternalAuditText(text), wasReplaced: true };
}

/**
 * REQ-0219 §2.1 — 从 answer_verifiability block 提取审计字段（逐字段重建，无自由文本）。
 * 返回 avSourcesJson（来源标识）、avCaliberRefJson（口径绑定引用）、avCutoffStatus（截止状态）。
 */
function extractAvAuditFields(
  responseBodyAfterAv: string
): Partial<Parameters<typeof writeLog>[0]> {
  try {
    const parsed = JSON.parse(responseBodyAfterAv) as unknown;
    const rec = parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null;
    if (!rec) return {};
    const result = rec.result && typeof rec.result === "object" && !Array.isArray(rec.result)
      ? rec.result as Record<string, unknown>
      : null;
    if (!result) return {};
    const sc = result.structuredContent && typeof result.structuredContent === "object" && !Array.isArray(result.structuredContent)
      ? result.structuredContent as Record<string, unknown>
      : null;
    const avBlock = sc?.answer_verifiability ?? result.answer_verifiability;
    if (!avBlock || typeof avBlock !== "object" || Array.isArray(avBlock)) return {};
    const av = avBlock as Record<string, unknown>;
    // sources: 只保留 connectionId、sourceName、table（无 display 自由文本）
    const sources = Array.isArray(av.sources)
      ? (av.sources as Array<Record<string, unknown>>).map((s) => ({
          connectionId: typeof s.connectionId === "string" ? s.connectionId : null,
          sourceName: typeof s.sourceName === "string" ? s.sourceName : null,
          table: typeof s.table === "string" ? s.table : null
        })).filter((s) => s.connectionId && s.sourceName)
      : [];
    // caliberBinding: 只保留 status + 结构化字段（无自由文本摘要）
    const caliber = av.caliber && typeof av.caliber === "object" && !Array.isArray(av.caliber)
      ? av.caliber as Record<string, unknown>
      : null;
    const caliberBinding = caliber?.caliberBinding;
    let caliberRefJson: string | undefined;
    if (caliberBinding && typeof caliberBinding === "object" && !Array.isArray(caliberBinding)) {
      const cb = caliberBinding as Record<string, unknown>;
      if (cb.status === "none") {
        caliberRefJson = JSON.stringify({ status: "none" });
      } else if (cb.status === "activated_snapshot") {
        caliberRefJson = JSON.stringify({
          status: "activated_snapshot",
          bindingId: cb.bindingId,
          sessionGeneration: cb.sessionGeneration,
          registryGeneration: cb.registryGeneration,
          digest: cb.digest
        });
      }
    }
    // cutoff: 只保留已知 status 枚举值（防御未知值）
    const KNOWN_CUTOFF_STATUSES = new Set(["not_checked", "checked", "stale", "unknown"]);
    const cutoff = av.cutoff && typeof av.cutoff === "object" && !Array.isArray(av.cutoff)
      ? av.cutoff as Record<string, unknown>
      : null;
    const rawCutoffStatus = typeof cutoff?.status === "string" ? cutoff.status : undefined;
    const cutoffStatus = rawCutoffStatus && KNOWN_CUTOFF_STATUSES.has(rawCutoffStatus)
      ? rawCutoffStatus
      : rawCutoffStatus
        ? "unknown" // 未知枚举降级
        : undefined;
    // activated_snapshot 中的 bindingId / digest 只允许字母数字/连字符/下划线
    const SAFE_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
    if (caliberRefJson) {
      try {
        const parsed = JSON.parse(caliberRefJson) as Record<string, unknown>;
        if (parsed.status === "activated_snapshot") {
          if (typeof parsed.bindingId !== "string" || !SAFE_ID_RE.test(parsed.bindingId)) {
            caliberRefJson = JSON.stringify({ status: "activated_snapshot", bindingId: "[invalid]", digest: parsed.digest, sessionGeneration: parsed.sessionGeneration, registryGeneration: parsed.registryGeneration });
          }
          if (typeof parsed.digest !== "string" || !/^[0-9a-f]{1,128}$/i.test(parsed.digest)) {
            const inner = JSON.parse(caliberRefJson) as Record<string, unknown>;
            inner.digest = "[invalid]";
            caliberRefJson = JSON.stringify(inner);
          }
        }
      } catch {
        caliberRefJson = undefined;
      }
    }
    const out: Partial<Parameters<typeof writeLog>[0]> = {};
    if (sources.length > 0) out.avSourcesJson = JSON.stringify(sources);
    if (caliberRefJson) out.avCaliberRefJson = caliberRefJson;
    if (cutoffStatus) out.avCutoffStatus = cutoffStatus;
    return out;
  } catch {
    return {};
  }
}

function hasNonEmptyStringField(record: Record<string, unknown>, fields: string[]): boolean {
  return fields.some((field) => typeof record[field] === "string" && String(record[field]).trim().length > 0);
}

function hasNonEmptyArrayField(record: Record<string, unknown>, fields: string[]): boolean {
  return fields.some((field) => Array.isArray(record[field]) && (record[field] as unknown[]).length > 0);
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function hasNonEmptyStringValue(value: unknown): boolean {
  return typeof value === "string" && value.trim().length > 0;
}

function invalidObjectArrayFieldReason(toolName: string, record: Record<string, unknown>, field: string, reasonField = field): string | undefined {
  const value = record[field];
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) return `invalid_arguments:${toolName}:${reasonField}_must_be_array`;
  for (const item of value) {
    if (!isPlainRecord(item)) return `invalid_arguments:${toolName}:${reasonField}_items_must_be_objects`;
    if (!hasNonEmptyStringValue(item.field)) return `invalid_arguments:${toolName}:${reasonField}_field_required`;
  }
  return undefined;
}

function invalidOrderByFieldReason(
  toolName: string,
  record: Record<string, unknown>,
  field: "order_by" | "orderBy"
): string | undefined {
  const invalidShape = invalidObjectArrayFieldReason(toolName, record, field, "order_by");
  if (invalidShape) return invalidShape;

  const value = record[field];
  if (value === undefined) return undefined;
  for (const item of value as Array<Record<string, unknown>>) {
    if (!isSafeSemanticFieldRef(item.field)) {
      return `invalid_arguments:${toolName}:order_by_field_unsafe`;
    }
    if (
      item.direction !== undefined
      && (typeof item.direction !== "string" || !["asc", "desc"].includes(item.direction))
    ) {
      return `invalid_arguments:${toolName}:order_by_direction_unsupported`;
    }
  }
  return undefined;
}

function invalidStringArrayFieldReason(toolName: string, record: Record<string, unknown>, field: string): string | undefined {
  const value = record[field];
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) return `invalid_arguments:${toolName}:${field}_must_be_array`;
  if (value.some((item) => !hasNonEmptyStringValue(item))) {
    return `invalid_arguments:${toolName}:${field}_items_must_be_non_empty_strings`;
  }
  return undefined;
}

/** REQ-0137 §3.5.3 Priority #2 — unconditional forbidden keys on any filter object. */
const LUCY_FILTER_FORBIDDEN_KEYS = ["not", "expr", "sql"] as const;

/**
 * REQ-0137 §3.2.2 — validateLucyToolArgs only enforces FILTER STRUCTURE so that
 * protected sources get the RLS guard's frozen codes (row_policy_query_shape_forbidden
 * / filters_tree_unsafe_on_scoped) instead of generic shape errors, and
 * unprotected sources stay on the legacy semantic codes checked after ACL.
 *
 * Structured `{ and: [...] }` / `{ or: [...] }` trees are accepted here (the
 * `field` requirement applies to leaves only). Objects carrying forbidden keys
 * are deferred to the ACL guard (protected) or to the post-ACL validator
 * (unprotected) so they can never be forwarded as a filter object.
 */
function invalidFilterItemStructureReason(
  toolName: string,
  item: unknown,
  depth: number
): string | undefined {
  if (hasNonEmptyStringValue(item)) return undefined;
  if (!isPlainRecord(item)) {
    return `invalid_arguments:${toolName}:filters_items_must_be_strings_or_objects`;
  }
  const hasAnd = Object.prototype.hasOwnProperty.call(item, "and");
  const hasOr = Object.prototype.hasOwnProperty.call(item, "or");
  if (hasAnd || hasOr) {
    if (depth > 12) return `invalid_arguments:${toolName}:filters_items_must_be_strings_or_objects`;
    for (const key of ["and", "or"] as const) {
      if (!Object.prototype.hasOwnProperty.call(item, key)) continue;
      const children = item[key];
      if (!Array.isArray(children)) {
        return `invalid_arguments:${toolName}:filters_items_must_be_strings_or_objects`;
      }
      for (const child of children) {
        const nested = invalidFilterItemStructureReason(toolName, child, depth + 1);
        if (nested) return nested;
      }
    }
    return undefined;
  }
  if (LUCY_FILTER_FORBIDDEN_KEYS.some((key) => Object.prototype.hasOwnProperty.call(item, key))) {
    return undefined;
  }
  if (!hasNonEmptyStringValue(item.field)) return `invalid_arguments:${toolName}:filters_field_required`;
  if (!isSafeSemanticFieldRef(item.field)) return `invalid_arguments:${toolName}:filters_field_unsafe`;
  return undefined;
}

function invalidFilterFieldReason(toolName: string, record: Record<string, unknown>): string | undefined {
  const value = record.filters;
  if (value === undefined) return undefined;
  const items = Array.isArray(value) ? value : [value];
  for (const item of items) {
    const reason = invalidFilterItemStructureReason(toolName, item, 1);
    if (reason) return reason;
  }
  return undefined;
}

/**
 * REQ-0137 §3.2.2 — legacy filter semantics (op / value / group shape) for the
 * unprotected path (FinalRows = TRUE). Runs AFTER the ACL decision so protected
 * queries have already been judged by the RLS guard.
 */
function unprotectedFilterSemanticsReason(
  toolName: string,
  item: Record<string, unknown>,
  depth: number
): string | undefined {
  if (LUCY_FILTER_FORBIDDEN_KEYS.some((key) => Object.prototype.hasOwnProperty.call(item, key))) {
    return `invalid_arguments:${toolName}:filters_field_required`;
  }
  const hasAnd = Object.prototype.hasOwnProperty.call(item, "and");
  const hasOr = Object.prototype.hasOwnProperty.call(item, "or");
  if (hasAnd || hasOr) {
    if (hasAnd && hasOr) return `invalid_arguments:${toolName}:filters_field_required`;
    if (Object.keys(item).length !== 1) return `invalid_arguments:${toolName}:filters_field_required`;
    if (depth > 3) return `invalid_arguments:${toolName}:filters_field_required`;
    const children = item[hasOr ? "or" : "and"];
    if (!Array.isArray(children) || children.length === 0) {
      return `invalid_arguments:${toolName}:filters_field_required`;
    }
    for (const child of children) {
      if (hasNonEmptyStringValue(child)) continue;
      if (!isPlainRecord(child)) return `invalid_arguments:${toolName}:filters_items_must_be_strings_or_objects`;
      const nested = unprotectedFilterSemanticsReason(toolName, child, depth + 1);
      if (nested) return nested;
    }
    return undefined;
  }
  if (!hasNonEmptyStringValue(item.field)) return `invalid_arguments:${toolName}:filters_field_required`;
  if (!isSafeSemanticFieldRef(item.field)) return `invalid_arguments:${toolName}:filters_field_unsafe`;
  const op = normalizeLucyFilterOp(item.op);
  if (!op) return `invalid_arguments:${toolName}:filters_op_unsupported`;
  if (op === "is_null" || op === "is_not_null") {
    if (item.value != null || item.values != null) {
      return `invalid_arguments:${toolName}:filters_value_not_allowed`;
    }
    return undefined;
  }
  if (op === "in" || op === "not_in") {
    const inValues = Array.isArray(item.values) ? item.values : Array.isArray(item.value) ? item.value : [];
    if (inValues.length === 0 || inValues.length > 32) {
      return `invalid_arguments:${toolName}:filters_values_required`;
    }
    return undefined;
  }
  if (!Object.prototype.hasOwnProperty.call(item, "value") && !Object.prototype.hasOwnProperty.call(item, "values")) {
    return `invalid_arguments:${toolName}:filters_value_required`;
  }
  return undefined;
}

function validateUnprotectedLucyFilterSemantics(toolName: string, args: unknown): string | undefined {
  if (!args || typeof args !== "object" || Array.isArray(args)) return undefined;
  const record = args as Record<string, unknown>;
  const value = record.filters;
  if (value === undefined) return undefined;
  const items = Array.isArray(value) ? value : [value];
  for (const item of items) {
    if (hasNonEmptyStringValue(item)) continue;
    if (!isPlainRecord(item)) return `invalid_arguments:${toolName}:filters_items_must_be_strings_or_objects`;
    const reason = unprotectedFilterSemanticsReason(toolName, item, 1);
    if (reason) return reason;
  }
  return undefined;
}

function invalidMeasuresFieldReason(toolName: string, record: Record<string, unknown>): string | undefined {
  const value = record.measures;
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) return `invalid_arguments:${toolName}:measures_must_be_array`;
  for (const item of value) {
    if (hasNonEmptyStringValue(item)) continue;
    if (isPlainRecord(item) && hasNonEmptyStringValue(item.expr)) continue;
    return `invalid_arguments:${toolName}:measures_items_must_be_strings_or_objects`;
  }
  return undefined;
}

function invalidLucyQueryShapeReason(toolName: string, record: Record<string, unknown>): string | undefined {
  return invalidMeasuresFieldReason(toolName, record)
    ?? invalidObjectArrayFieldReason(toolName, record, "dimensions")
    ?? invalidFilterFieldReason(toolName, record)
    ?? invalidStringArrayFieldReason(toolName, record, "segments")
    ?? invalidOrderByFieldReason(toolName, record, "order_by")
    ?? invalidOrderByFieldReason(toolName, record, "orderBy");
}

const LUCY_QUERY_MEASURES_HINT =
  "lucy_query requires a non-empty \"measures\" array, for example {\"connectionId\":\"<connection>\",\"measures\":[\"<source>.<measure>\"],\"dimensions\":[{\"field\":\"<source>.<dimension>\"}]}";

const LUCY_QUERY_DETAIL_OR_MEASURES_HINT =
  "For metric analysis, pass non-empty business \"measures\". For row/detail retrieval, pass dimensions and/or filters/segments (business measures optional). The server expands source grain into dimensions for true row semantics (REQ-0124); set LUCY_QUERY_DETAIL_TECHNICAL_PROJECTION=1 only to restore the legacy aggregate technical projection. Example detail: {\"connectionId\":\"<connection>\",\"dimensions\":[{\"field\":\"<source>.<dimension>\"}],\"limit\":100}";

const LUCY_QUERY_DETAIL_TRUE_ROWS_HINT =
  "True detail retrieval requires a governed source grain (overlay grain or manifest primary-key grain). Declare grain on the source, or pass business measures for analysis. Legacy aggregate technical projection is available only with LUCY_QUERY_DETAIL_TECHNICAL_PROJECTION=1.";

/** REQ-0262 SC-08 — neutral compiled technical count column (stripped before response). */
const DETAIL_ROW_COUNT_MEASURE_NAME = "_detail_row_count";

type LucyDetailGrainOrigin = DetailGrainOrigin;

type LucyDetailGrainDenyReason = DetailGrainFailure | "grain_not_exposed" | PublishSyncDetailReason;

type LucyDetailQueryAdaptation = {
  mode: "grain_row_projection" | "technical_projection";
  injectedMeasure: { expr: string; name: string };
  anchorField: string;
  reason: "ktx_requires_non_empty_measures";
  grainFields?: string[];
  expandedDimensions?: string[];
  grainOrigin?: LucyDetailGrainOrigin;
};

/** D11：`LUCY_QUERY_REQUIRE_BUSINESS_MEASURES=1|true|on` 回退到强制业务 measures 旧门禁。默认关闭＝拉数逃生开启。 */
function lucyDetailQueryEscapeEnabled(): boolean {
  const raw = String(process.env.LUCY_QUERY_REQUIRE_BUSINESS_MEASURES ?? "").trim().toLowerCase();
  return !(raw === "1" || raw === "true" || raw === "on" || raw === "yes");
}

/** REQ-0124 D5：仅兼容开关打开时允许旧 technical_projection（按用户维 GROUP BY）。默认关。 */
function lucyDetailTechnicalProjectionEnabled(): boolean {
  const raw = String(process.env.LUCY_QUERY_DETAIL_TECHNICAL_PROJECTION ?? "").trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "on" || raw === "yes";
}

function hasNonEmptyLucyMeasures(args: unknown): boolean {
  if (!args || typeof args !== "object" || Array.isArray(args)) return false;
  const measures = (args as Record<string, unknown>).measures;
  return Array.isArray(measures) && measures.length > 0;
}

function isFormedLucyDetailQuery(record: Record<string, unknown>): boolean {
  return hasNonEmptyArrayField(record, ["dimensions", "filters", "segments"]);
}

function semanticFieldRefParts(field: string): { source: string; column: string } | null {
  const trimmed = field.trim();
  const dot = trimmed.lastIndexOf(".");
  if (dot <= 0 || dot >= trimmed.length - 1) return null;
  const source = trimmed.slice(0, dot).trim();
  const column = trimmed.slice(dot + 1).trim();
  if (!source || !column) return null;
  return { source, column };
}

const DETAIL_FIELD_REFERENCE_FORMAT_UNSUPPORTED = "field_reference_format_unsupported";
const GENERIC_FIELD_REFERENCE_HINT =
  "请使用 sourceName.field 引用可见字段，或先调用 data_catalog_list / data_schema_get 核对当前可见来源。";

function collectAllSemanticFieldRefsFromArgs(args: Record<string, unknown>): Array<{ source: string; column: string }> {
  const refs: Array<{ source: string; column: string }> = [];
  const pushRef = (raw: string) => {
    const parts = semanticFieldRefParts(raw);
    if (parts) refs.push(parts);
  };
  const pushFromText = (text: string) => {
    for (const token of scanDottedIdentifiers(text)) {
      if (token.isFunctionCall) continue;
      if (token.segments.length >= 2) pushRef(token.text);
    }
  };
  for (const key of ["dimensions", "order_by", "orderBy"] as const) {
    const arr = args[key];
    if (!Array.isArray(arr)) continue;
    for (const item of arr) {
      if (isPlainRecord(item) && typeof item.field === "string") pushRef(item.field);
    }
  }
  if (Array.isArray(args.measures)) {
    for (const item of args.measures) {
      if (typeof item === "string") pushRef(item);
      else if (isPlainRecord(item) && typeof item.expr === "string") pushFromText(item.expr);
    }
  }
  if (Array.isArray(args.segments)) {
    for (const item of args.segments) {
      if (typeof item === "string") pushRef(item);
    }
  }
  const walkFilters = (value: unknown, depth: number) => {
    if (depth > 12 || value === undefined || value === null) return;
    if (typeof value === "string") {
      pushFromText(value);
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) walkFilters(item, depth);
      return;
    }
    if (!isPlainRecord(value)) return;
    if (typeof value.field === "string") pushRef(value.field);
    if (Array.isArray(value.and)) walkFilters(value.and, depth + 1);
    if (Array.isArray(value.or)) walkFilters(value.or, depth + 1);
  };
  walkFilters(args.filters, 1);
  return refs;
}

/**
 * REQ-0372 (M2 / AUTH-03) — permission-scoped hint for unresolvable 3+ part field references.
 * Only suggests omitting the schema prefix when the referenced source is authorized and visible
 * to `identity`; unauthorized and non-existent sources receive the identical generic hint.
 */
async function qualifiedFieldReferenceHint(
  args: unknown,
  identity: Identity,
  options: { detailOnly?: boolean } = {}
): Promise<string | undefined> {
  if (!isPlainRecord(args)) return options.detailOnly ? undefined : GENERIC_FIELD_REFERENCE_HINT;
  if (options.detailOnly) {
    if (hasNonEmptyLucyMeasures(args) || !lucyDetailQueryEscapeEnabled() || !isFormedLucyDetailQuery(args)) {
      return undefined;
    }
  }
  const fieldRefs = collectAllSemanticFieldRefsFromArgs(args);
  const qualifiedSources = fieldRefs.map(({ source }) => source).filter((source) => source.includes("."));
  if (qualifiedSources.length === 0) return options.detailOnly ? undefined : GENERIC_FIELD_REFERENCE_HINT;

  if (typeof args.connectionId !== "string" || !args.connectionId.trim()) return GENERIC_FIELD_REFERENCE_HINT;
  const connId = args.connectionId.trim();
  const [schema, name, extra] = qualifiedSources[0]!.toLowerCase().split(".");
  if (
    extra !== undefined ||
    !name ||
    fieldRefs.some(({ source }) => ![name, `${schema}.${name}`].includes(source.toLowerCase()))
  ) {
    return GENERIC_FIELD_REFERENCE_HINT;
  }

  // AUTH-03: verify caller actually holds read visibility on (connId, name) before disclosing prefix hint.
  const perms = await effectivePermissions(identity).catch(() => null);
  if (!perms?.ok) return GENERIC_FIELD_REFERENCE_HINT;
  const connLower = connId.toLowerCase();
  const visibleMatch =
    perms.permissions.capabilities.some(
      (cap) =>
        cap.connectionId.toLowerCase() === connLower &&
        cap.sourceName.toLowerCase() === name
    ) ||
    perms.permissions.sources.some(
      (src) =>
        src.connectionId.toLowerCase() === connLower &&
        src.sourceName.toLowerCase() === name
    ) ||
    (perms.permissions.legacyAllow &&
      (perms.permissions.connections.length === 0 ||
        perms.permissions.connections.includes("*") ||
        perms.permissions.connections.some((c) => c.toLowerCase() === connLower)) &&
      (perms.permissions.tables.includes("*") ||
        perms.permissions.tables.some((t) => {
          const norm = t.trim().toLowerCase();
          return norm === name || norm === `${schema}.${name}` || norm.endsWith(`.${name}`);
        })));
  if (!visibleMatch) return GENERIC_FIELD_REFERENCE_HINT;

  const sourceMap = await committedSourceMap().catch(() => null);
  if (!sourceMap || sourceMap.compileError) return GENERIC_FIELD_REFERENCE_HINT;
  const short = await resolveCanonicalSourceKey(connId, name, { sourceMap });
  return short?.schema.toLowerCase() === schema
    ? "请使用同一来源的 sourceName.field 重新发起请求，省略字段引用中的 schema 前缀。"
    : GENERIC_FIELD_REFERENCE_HINT;
}

function firstDetailAnchorField(record: Record<string, unknown>): string | null {
  if (Array.isArray(record.dimensions)) {
    for (const item of record.dimensions) {
      if (isPlainRecord(item) && hasNonEmptyStringValue(item.field)) {
        return String(item.field).trim();
      }
    }
  }
  if (record.filters !== undefined) {
    const items = Array.isArray(record.filters) ? record.filters : [record.filters];
    for (const item of items) {
      if (isPlainRecord(item) && hasNonEmptyStringValue(item.field)) {
        return String(item.field).trim();
      }
    }
  }
  if (Array.isArray(record.segments)) {
    for (const item of record.segments) {
      if (hasNonEmptyStringValue(item) && String(item).includes(".")) {
        return String(item).trim();
      }
    }
  }
  return null;
}

function collectDetailProjectionFields(record: Record<string, unknown>, source: string): string[] {
  const fields: string[] = [];
  const seen = new Set<string>();
  const push = (raw: string) => {
    const trimmed = raw.trim();
    const parts = semanticFieldRefParts(trimmed);
    if (!parts || parts.source !== source) return;
    const qualified = `${parts.source}.${parts.column}`;
    if (seen.has(qualified)) return;
    seen.add(qualified);
    fields.push(qualified);
  };
  if (Array.isArray(record.dimensions)) {
    for (const item of record.dimensions) {
      if (isPlainRecord(item) && hasNonEmptyStringValue(item.field)) push(String(item.field));
    }
  }
  if (record.filters !== undefined) {
    const items = Array.isArray(record.filters) ? record.filters : [record.filters];
    for (const item of items) {
      if (isPlainRecord(item) && hasNonEmptyStringValue(item.field)) push(String(item.field));
    }
  }
  return fields;
}

/**
 * P1-89 §2.4 D9(a)／PRE-Q1（KTX 0.16.0）＋ REQ-0124：
 * 上游 `sl_query` 仍硬要非空 measures。成形拉数默认走 **grain 行投影**
 *（把 overlay grain 并入 dimensions，再注入 count(grain)），禁止默认按用户维
 * GROUP BY 的 technical_projection 冒充明细。无 grain 时 fail-closed；
 * `LUCY_QUERY_DETAIL_TECHNICAL_PROJECTION=1` 可恢复旧投影。
 */
function prepareLucyQueryForUpstream(
  args: unknown,
  options?: {
    grainColumnNames?: string[] | null;
    grainOrigin?: LucyDetailGrainOrigin;
    detailReason?: LucyDetailGrainDenyReason;
  }
): {
  args: unknown;
  adaptation?: LucyDetailQueryAdaptation;
  denyReason?: string;
  detailReason?: LucyDetailGrainDenyReason;
  hint?: string;
} {
  if (hasNonEmptyLucyMeasures(args)) {
    return { args };
  }
  if (!lucyDetailQueryEscapeEnabled()) {
    return {
      args,
      denyReason: "invalid_arguments:lucy_query:measures_required",
      hint: LUCY_QUERY_MEASURES_HINT
    };
  }
  if (!args || typeof args !== "object" || Array.isArray(args)) {
    return {
      args,
      denyReason: "invalid_arguments:lucy_query:measures_required",
      hint: LUCY_QUERY_DETAIL_OR_MEASURES_HINT
    };
  }
  const record = args as Record<string, unknown>;
  if (!isFormedLucyDetailQuery(record)) {
    return {
      args,
      denyReason: "invalid_arguments:lucy_query:measures_required",
      hint: LUCY_QUERY_DETAIL_OR_MEASURES_HINT
    };
  }
  const anchor = firstDetailAnchorField(record);
  const parts = anchor ? semanticFieldRefParts(anchor) : null;
  if (!parts) {
    return {
      args,
      denyReason: "invalid_arguments:lucy_query:detail_anchor_unresolved",
      hint: LUCY_QUERY_DETAIL_OR_MEASURES_HINT
    };
  }

  // REQ-0124 D5：显式兼容开关才允许旧「按用户维 count」伪明细。
  if (lucyDetailTechnicalProjectionEnabled()) {
    const injectedMeasure = {
      expr: `count(${parts.source}.${parts.column})`,
      name: DETAIL_ROW_COUNT_MEASURE_NAME
    };
    return {
      args: {
        ...record,
        measures: [injectedMeasure]
      },
      adaptation: {
        mode: "technical_projection",
        injectedMeasure,
        anchorField: `${parts.source}.${parts.column}`,
        reason: "ktx_requires_non_empty_measures"
      }
    };
  }

  if (options?.detailReason) {
    return {
      args,
      denyReason: "invalid_arguments:lucy_query:detail_true_rows_unavailable",
      detailReason: options.detailReason,
      hint: hintForDetailGrainDenial(options.detailReason)
    };
  }

  const grainColumns = options?.grainColumnNames ?? [];
  if (grainColumns.length === 0) {
    return {
      args,
      denyReason: "invalid_arguments:lucy_query:detail_true_rows_unavailable",
      detailReason: "no_grain",
      hint: LUCY_QUERY_DETAIL_TRUE_ROWS_HINT
    };
  }

  const grainFields = grainColumns.map((column) => `${parts.source}.${column}`);
  const projectionFields = collectDetailProjectionFields(record, parts.source);
  const expandedDimensions: string[] = [];
  const seenDim = new Set<string>();
  for (const field of [...grainFields, ...projectionFields]) {
    if (seenDim.has(field)) continue;
    seenDim.add(field);
    expandedDimensions.push(field);
  }
  const grainAnchor = grainFields[0]!;
  const injectedMeasure = {
    expr: `count(${grainAnchor})`,
    name: DETAIL_ROW_COUNT_MEASURE_NAME
  };
  return {
    args: {
      ...record,
      dimensions: expandedDimensions.map((field) => ({ field })),
      measures: [injectedMeasure]
    },
    adaptation: {
      mode: "grain_row_projection",
      injectedMeasure,
      anchorField: grainAnchor,
      reason: "ktx_requires_non_empty_measures",
      grainFields,
      expandedDimensions,
      ...(options?.grainOrigin ? { grainOrigin: options.grainOrigin } : {})
    }
  };
}

async function resolveSidecarObjectTypeForArgs(args: unknown): Promise<"BASE TABLE" | "VIEW" | "MATERIALIZED VIEW" | "UNKNOWN"> {
  if (!isPlainRecord(args) || typeof args.connectionId !== "string") return "UNKNOWN";
  const anchor = firstDetailAnchorField(args);
  const parts = anchor ? semanticFieldRefParts(anchor) : null;
  if (!parts) return "UNKNOWN";
  try {
    const projectRoot = await resolveProjectRoot();
    const { findObjectTypeInConnectionSidecar } = await import("../object-types-sidecar.js");
    return await findObjectTypeInConnectionSidecar(projectRoot, args.connectionId, parts.source);
  } catch {
    return "UNKNOWN";
  }
}

function hintForDetailGrainDenial(
  reason: LucyDetailGrainDenyReason,
  objectType?: "BASE TABLE" | "VIEW" | "MATERIALIZED VIEW" | "UNKNOWN"
): string {
  if (isPublishSyncDetailReason(reason)) {
    const receipt = buildDetailSyncGuidanceReceipt(reason);
    return `${receipt.message} ${receipt.repair}`;
  }
  const isViewLike = objectType === "VIEW" || objectType === "MATERIALIZED VIEW";
  switch (reason) {
    case "row_identity_unproven":
      if (isViewLike) {
        return "This source is a database view/materialized view without a physical primary key, so the disclosed column set does not prove a row identity. Declare a governed grain in the semantic overlay and publish before requesting detail rows. This row request has not completed.";
      }
      return "The disclosed column set does not prove a row identity. A governed grain or primary key must be published before row retrieval is available. This row request has not completed.";
    case "definition_invalid":
      return "Source grain definition is invalid. Correct and publish the complete grain; invalid members cannot be omitted or replaced by a fallback.";
    case "definition_or_generation_unavailable":
      return "The activated definition and execution generation could not be verified. Retry after recovery or a confirmed semantic reindex. This row request has not completed.";
    case "detail_grain_internal_error":
      return "An internal error occurred while verifying the activated definition and execution generation. Retry shortly or contact operations with the traceId. This row request has not completed.";
    case "grain_not_exposed":
      return "The complete row grain is not available under the current field exposure policy. A safe complete grain must be published; do not drop grain columns or enable a compatibility mode to bypass it.";
    case "no_grain":
    default:
      if (isViewLike) {
        return "This source is a database view/materialized view without a physical primary key. Detail row queries require declaring a governed grain in the semantic overlay and publishing before retrying.";
      }
      return LUCY_QUERY_DETAIL_TRUE_ROWS_HINT;
  }
}

function formatDetailGrainAuditDetail(stage?: string, causeSummary?: string): string | undefined {
  const parts: string[] = [];
  if (stage) parts.push(`stage=${stage}`);
  if (causeSummary) parts.push(`cause=${causeSummary}`);
  if (parts.length === 0) return undefined;
  const redacted = redactAuditText(parts.join(" ")).replace(/\s+/g, " ").trim();
  return redacted.length > 200 ? `${redacted.slice(0, 197)}...` : redacted;
}

function detailPlanDenial(
  args: unknown,
  detailReason: LucyDetailGrainDenyReason,
  auditDetail?: string,
  objectType?: "BASE TABLE" | "VIEW" | "MATERIALIZED VIEW" | "UNKNOWN"
) {
  return {
    args, detailReason,
    denyReason: detailReason === "grain_not_exposed" ? "field_not_exposed"
      : (detailReason === "definition_or_generation_unavailable"
          || detailReason === "detail_grain_internal_error"
          || isPublishSyncDetailReason(detailReason))
        ? "field_exposure_unavailable"
        : "invalid_arguments:lucy_query:detail_true_rows_unavailable",
    hint: hintForDetailGrainDenial(detailReason, objectType),
    ...(auditDetail ? { auditDetail } : {})
  };
}

type LucyPreparedDetailPlan = ReturnType<typeof prepareLucyQueryForUpstream> & {
  view?: DetailGrainView;
  auditDetail?: string;
};

/** One planner for query/explain, including compatibility and final typed policy predicates. */
async function planLucyDetailQuery(
  args: unknown,
  options: { userFilters: unknown; forcedFilters?: ForcedFiltersPayload }
): Promise<LucyPreparedDetailPlan> {
  if (hasNonEmptyLucyMeasures(args) || !lucyDetailQueryEscapeEnabled()) return prepareLucyQueryForUpstream(args);
  if (!isPlainRecord(args) || !isFormedLucyDetailQuery(args)) return prepareLucyQueryForUpstream(args);
  const anchor = firstDetailAnchorField(args);
  const parts = anchor ? semanticFieldRefParts(anchor) : null;
  if (!parts || typeof args.connectionId !== "string") return prepareLucyQueryForUpstream(args);
  // Planning is in-flight too: Strat-B must drain it before changing the shared index.
  trackUpstreamSemanticEnter();
  const tracked = onMcpWorkSettled(() => trackUpstreamSemanticLeave());
  try {
    const captured = await captureDetailGrainView(args.connectionId, parts.source);
    if (!captured.ok) {
      // REQ-0212 §2.1: consult generation-bound in-memory source pending cache (never full-scan per request; fail-closed on error).
      let hasPendingChanges: boolean | undefined;
      if (captured.reason !== "internal_error") {
        try {
          const projectRoot = await resolveProjectRoot();
          const genKey = `${captured.stage}:${captured.proofReason ?? ""}`;
          const cachedFlag = await readSourcePendingFlagCached(projectRoot, genKey, args.connectionId, parts.source);
          if (cachedFlag !== null) hasPendingChanges = cachedFlag;
        } catch {
          hasPendingChanges = undefined;
        }
      }
      const mapped = mapDetailUnavailableToGuidance({
        stage: captured.stage,
        proofReason: captured.proofReason,
        hasPendingChanges,
        isInternalError: captured.reason === "internal_error"
      });
      return detailPlanDenial(
        args,
        mapped.detailReason,
        formatDetailGrainAuditDetail(captured.stage, captured.proofReason ?? captured.causeSummary)
      );
    }
    const view = captured.view;
    let grainOptions: Parameters<typeof prepareLucyQueryForUpstream>[1];
    if (!lucyDetailTechnicalProjectionEnabled()) {
      const grain = await resolvePublishedDetailGrain(view, args.connectionId, parts.source);
      if (grain.status === "deny") {
        let detailReason: LucyDetailGrainDenyReason = grain.detailReason;
        if (grain.detailReason === "definition_or_generation_unavailable" && grain.stage) {
          // REQ-0212 §2.1: a new source absent from the serving generation can
          // still have pending publish changes. Project the publish-authority
          // subcode the authority reported (index_not_synced) through the same
          // generation-bound pending cache + guidance map as the capture path.
          let hasPendingChanges: boolean | undefined;
          try {
            const genKey = `detail_grain:${grain.stage}:${view.proof.servingGenerationId}`;
            const cachedFlag = await readSourcePendingFlagCached(
              view.projectRoot,
              genKey,
              args.connectionId,
              parts.source
            );
            if (cachedFlag !== null) hasPendingChanges = cachedFlag;
          } catch {
            hasPendingChanges = undefined;
          }
          const mapped = mapDetailUnavailableToGuidance({
            stage: grain.stage,
            hasPendingChanges,
            isPublishedContentUnavailable: grain.stage === "published_content_unavailable"
          });
          if (mapped.kind === "publish_sync_guidance") detailReason = mapped.detailReason;
        }
        const objectType =
          detailReason === "no_grain" || detailReason === "row_identity_unproven"
            ? await resolveSidecarObjectTypeForArgs(args)
            : undefined;
        return detailPlanDenial(args, detailReason, formatDetailGrainAuditDetail(grain.stage, grain.causeSummary), objectType);
      }
      grainOptions = { grainColumnNames: grain.columns, grainOrigin: grain.grainOrigin };
    }
    const prepared = prepareLucyQueryForUpstream(args, grainOptions);
    if (prepared.denyReason) return prepared;
    if (prepared.adaptation) {
      const exposure = await recheckQueryFieldExposureAfterAdaptation(prepared.args, { ...options, view });
      if (exposure.denyReason) return detailPlanDenial(args,
        exposure.denyReason === "field_not_exposed" ? "grain_not_exposed" : "definition_or_generation_unavailable");
    }
    const currentState = await detailGrainViewIsCurrent(view);
    if (currentState !== "current") {
      return detailPlanDenial(
        args,
        currentState === "error" ? "detail_grain_internal_error" : "definition_or_generation_unavailable",
        formatDetailGrainAuditDetail(currentState === "error" ? "view_current_check" : "view_stale")
      );
    }
    return { ...prepared, view };
  } finally {
    if (!tracked) trackUpstreamSemanticLeave();
  }
}

async function detailFailureData(identity: Identity, args: unknown, reason: LucyDetailGrainDenyReason, traceId?: string) {
  const record = isPlainRecord(args) ? args : {};
  const anchor = firstDetailAnchorField(record);
  const parts = anchor ? semanticFieldRefParts(anchor) : null;
  if (isPublishSyncDetailReason(reason)) {
    const receipt = buildDetailSyncGuidanceReceipt(reason, traceId);
    return {
      detail_reason: receipt.detail_reason,
      message: receipt.message,
      repair: receipt.repair,
      retryable: receipt.retryable,
      ...(traceId ? { trace_id: traceId } : {}),
      recovery: receipt.recovery,
      next_step: {
        action: "contact_governance",
        calls: [],
        message: receipt.repair,
        retryable: true
      }
    };
  }
  const calls: Array<{ tool: string; arguments: Record<string, unknown> }> = [];
  const listed = new Set(await allowedToolNames(identity).catch(() => []));
  if (typeof record.connectionId === "string" && parts) {
    const candidates = [
      { tool: "lucy_read_source", arguments: { connectionId: record.connectionId, sourceName: parts.source } },
      { tool: "lucy_explain_query", arguments: record }
    ];
    for (const candidate of candidates) {
      if (!listed.has(candidate.tool)) continue;
      const decision = await aclCheck(identity, candidate.tool, candidate.arguments).catch(() => null);
      if (decision?.allowed) calls.push(candidate);
    }
  }
  const objectType =
    reason === "no_grain" || reason === "row_identity_unproven"
      ? await resolveSidecarObjectTypeForArgs(args)
      : undefined;
  return {
    detail_reason: reason,
    next_step: {
      action: calls.length ? "diagnose_source" : "contact_governance", calls,
      message: hintForDetailGrainDenial(reason, objectType),
      retryable: reason === "definition_or_generation_unavailable" || reason === "detail_grain_internal_error"
    }
  };
}

async function buildDetailSyncQueryFailureBody(
  requestId: string | number,
  identity: Identity,
  args: unknown,
  detailReason: PublishSyncDetailReason,
  traceId?: string
): Promise<{ responseBody: string; auditDetail: string }> {
  const data = await detailFailureData(identity, args, detailReason, traceId);
  const payload = { ...data, reason: "field_exposure_unavailable" };
  const responseBody = renderFailureBody(
    {
      jsonrpc: "2.0",
      id: requestId,
      result: {
        isError: true,
        content: [{ type: "text", text: buildDetailSyncGuidanceReceipt(detailReason, traceId).message }],
        data: payload
      }
    },
    {
      origin: "local",
      reason: "field_exposure_unavailable",
      category: "governance",
      traceId
    },
    { visiblePrefix: hintForDetailGrainDenial(detailReason) }
  );
  return {
    responseBody,
    auditDetail: formatDetailGrainAuditDetail("acl_admission", detailReason) ?? detailReason
  };
}

async function buildExplainDetailSyncUnavailableResponse(
  identity: Identity,
  args: unknown,
  detailReason: PublishSyncDetailReason,
  traceId?: string
): Promise<Record<string, unknown>> {
  const sourceRefs = await extractSourceRefs("lucy_explain_query", args).catch(() => []);
  const requestedSources = sourceRefs.map((ref) => ({
    connectionId: ref.connectionId,
    sourceName: ref.sourceName,
    physicalTable: ref.physicalTable
  }));
  const detailData = await detailFailureData(identity, args, detailReason, traceId);
  return {
    allowed: true,
    executionMode: "plan_only",
    executed: false,
    upstreamTool: "sl_query",
    requestedSources,
    detailExecutable: false,
    detailPlanning: {
      available: false,
      denyReason: "field_exposure_unavailable",
      reason: "field_exposure_unavailable",
      ...detailData
    },
    resultRows: null,
    sampleRows: null,
    aggregateResults: null
  };
}

/** @deprecated Prefer prepareLucyQueryForUpstream — kept for narrow call sites／测试别名。 */
function lucyQueryMeasuresRequiredReason(args: unknown): string | undefined {
  return prepareLucyQueryForUpstream(args).denyReason;
}

function validateLucyToolArgs(toolName: string, args: unknown): string | undefined {
  if (
    toolName === SELF_IDENTITY_GET_TOOL ||
    !toolName.startsWith("lucy_") ||
    toolName === "lucy_catalog" ||
    toolName === "lucy_begin_question" ||
    toolName === "lucy_continue_question" ||
    toolName === DETAIL_FETCH_TOOL ||
    toolName === "lucy_skill_search" ||
    toolName === "lucy_skill_read" ||
    toolName === METRIC_SEARCH_TOOL ||
    toolName === METRIC_READ_TOOL ||
    // L25-16 — 控制面工具的入参形状是 `{ targets: [...] }`，由控制面自己的
    // 适配器校验（`parseTargets`）；数据面的 `connectionId` 规则不适用。
    //
    // 这里按**前缀**豁免（而不是按登记表）：登记表之外的 `lucy_ops_*` 也必须走
    // 分类闸门（ACL → `tool_unclassified:<tool>`）得到准确的原因码，而不是先被
    // 数据面的入参规则拦下、报出误导性的 `connection_required`。
    toolName.startsWith("lucy_ops_") ||
    // P1-37 U2：未登记的工具名先走分类闸门（ACL → `tool_unclassified:<tool>`），
    // 而不是被数据面入参规则先拦下、报出误导性的 `connection_required`。
    absoluteDenyOrUnclassifiedReason(toolName)?.startsWith("tool_unclassified:")
  ) {
    return undefined;
  }
  if (!args || typeof args !== "object" || Array.isArray(args)) {
    return `invalid_arguments:${toolName}:arguments_object_required`;
  }
  const record = args as Record<string, unknown>;
  // REQ-030-114 — contextTask：可选非空字符串；格式错误沿原参数校验路径拒绝。
  // 必须在 lucy_read_source 的严格校验早返回之前执行，否则该工具会绕过校验。
  if ((toolName === "lucy_read_source" || toolName === "lucy_query") && "contextTask" in record) {
    const value = record.contextTask;
    if (typeof value !== "string" || value.trim().length === 0) {
      return `invalid_arguments:${toolName}:context_task_invalid`;
    }
  }
  // REQ-0282 §3.4.1 — `lucy_read_source` runs the full strict validator
  // (required aliases, blank/null/non-string, conflicting keys, `nameKind`).
  if (toolName === "lucy_read_source") {
    const validation = validateAndNormalizeReadSourceInput(args);
    return validation.ok ? undefined : validation.reason;
  }
  if (!hasNonEmptyStringField(record, ["connectionId", "connection_id", "connection"])) {
    return `invalid_arguments:${toolName}:connection_required`;
  }

  if (toolName === "lucy_read_source" || toolName === "lucy_freshness") {
    if (!hasNonEmptyStringField(record, ["sourceName", "source_name", "source", "table"])) {
      return `invalid_arguments:${toolName}:source_required`;
    }
  }

  if (toolName === "lucy_query" || toolName === "lucy_explain_query") {
    // REQ-0137 §3.3.4 / §3.5.3 table note ② — `groupBy`/`group_by` are not part of
    // the governed query surface and must be rejected at the argument schema
    // (never silently forwarded and ignored downstream).
    for (const key of ["groupBy", "group_by"] as const) {
      if (record[key] !== undefined && record[key] !== null) {
        return `invalid_arguments:${toolName}:argument_not_supported`;
      }
    }
    const hasQueryShape = hasNonEmptyArrayField(record, [
      "measures",
      "dimensions",
      "filters",
      "segments",
      "order_by",
      "orderBy"
    ]) || hasNonEmptyStringField(record, [
      "sourceName",
      "source_name",
      "source",
      "table",
      "query",
      "sql"
    ]);
    if (!hasQueryShape) {
      return `invalid_arguments:${toolName}:query_shape_required`;
    }
    const invalidShape = invalidLucyQueryShapeReason(toolName, record);
    if (invalidShape) return invalidShape;
  }

  return undefined;
}

type ExplainFilterDiagnostics = {
  hasStringFilters: boolean;
  normalizedSchemaPrefixCount: number;
  expandedBetweenCount: number;
  warnings: Array<{ code: "string_filter_passthrough_risk"; message: string }>;
};

const EXPLAIN_STRING_FILTER_RISK_MESSAGE =
  "字符串 filters 仅经过有限词法前缀规范化与字段校验，复杂方言或表达式仍由上游引擎编译；建议优先使用结构化 filters（field 使用 sourceName.field + 显式 op）以获得完整前置校验与确定性错误提示。";

async function lucyExplainQuery(
  identity: Identity,
  args: unknown,
  forcedFilters?: ForcedFiltersPayload,
  traceId?: string,
  filterDiagnostics?: ExplainFilterDiagnostics
): Promise<Record<string, unknown>> {
  const sourceRefs = await extractSourceRefs("lucy_explain_query", args, { fresh: true });
  const permissions = await effectivePermissions(identity);
  const requestedLimit = args && typeof args === "object" && !Array.isArray(args)
    ? (args as Record<string, unknown>).limit
    : undefined;

  let requestedSources = sourceRefs.map((ref) => ({
    connectionId: ref.connectionId,
    sourceName: ref.sourceName,
    physicalTable: ref.physicalTable
  }));
  if (requestedSources.length === 0 && permissions.ok) {
    const tables = await extractTables("lucy_explain_query", args).catch(() => [] as string[]);
    for (const table of tables) {
      const cap = permissions.permissions.capabilities.find(
        (item) =>
          (item.tool === "lucy_explain_query" || item.tool === "lucy_query" || item.tool === "data_query_explain" || item.tool === "data_query_run") &&
          item.physicalTable === table
      );
      if (cap) {
        requestedSources.push({
          connectionId: cap.connectionId,
          sourceName: cap.sourceName,
          physicalTable: cap.physicalTable
        });
      }
    }
  }

  const rowPolicy = buildExplainForcedPredicateDiagnostics({
    capabilities: permissions.ok ? permissions.permissions.capabilities : [],
    requestedSources,
    finalRowsBySource: permissions.ok ? permissions.permissions.finalRowsBySource : undefined
  });

  // REQ-0137 §3.5.1 — explain runs the exact same AST / filter-tree / multi-source
  // / dialect / visible-column chain as lucy_query on protected sources, locally,
  // and reports the allowed shape label or the same denial code via wouldDeny.
  // Zero upstream forwarding; hidden and unknown columns are indistinguishable.
  let explainShapeMode: RlsAnalyticalShapeMode | undefined;
  let explainDenyReason: string | undefined;
  if (rowPolicy.finalRowsNonTrue && permissions.ok) {
    const allExplainSources: Array<{ sourceName: string; connectionId: string; isProtected: boolean }> = [];
    const protectedExplainSources: Array<{
      sourceName: string;
      connectionId: string;
      grant: Extract<RowGrant, { kind: "scoped" }>;
    }> = [];
    for (const src of requestedSources) {
      if (typeof src.sourceName !== "string" || typeof src.connectionId !== "string") continue;
      const wantedName = src.sourceName.trim().toLowerCase();
      const wantedConn = src.connectionId.trim().toLowerCase();
      const cap = permissions.permissions.capabilities.find(
        (item) =>
          (item.tool === "lucy_query" || item.tool === "lucy_explain_query") &&
          String(item.sourceName ?? "").trim().toLowerCase() === wantedName &&
          String(item.connectionId ?? "").trim().toLowerCase() === wantedConn
      );
      if (!cap) continue;
      const finalRows = lookupFinalRows(
        permissions.permissions.finalRowsBySource,
        cap.connectionId,
        cap.sourceName,
        cap.rowGrant
      );
      const isProtected = finalRows.kind === "scoped";
      allExplainSources.push({
        sourceName: cap.sourceName,
        connectionId: cap.connectionId,
        isProtected
      });
      if (isProtected) {
        protectedExplainSources.push({
          sourceName: cap.sourceName,
          connectionId: cap.connectionId,
          grant: finalRows
        });
      }
    }
    const flags = resolveRlsAnalyticalFlags();
    const guardCtx = await buildRlsGuardContext({
      sources: allExplainSources.map((source) => ({
        connectionId: source.connectionId,
        sourceName: source.sourceName
      }))
    });
    if (!guardCtx.ok) {
      explainDenyReason = guardCtx.reason;
      explainShapeMode = "legacy_denied";
    } else {
      const prepared = validateAndPrepareProtectedLucyQueryArgs(args, {
        flags,
        dialect: guardCtx.dialect,
        visibleColumnsBySource: guardCtx.visibleColumnsBySource,
        ...(allExplainSources.length === 1 ? { defaultSource: allExplainSources[0]!.sourceName } : {})
      });
      if (!prepared.ok) {
        explainDenyReason = prepared.reason;
        explainShapeMode = prepared.shapeMode;
      } else {
        let joinShapeMode: RlsAnalyticalShapeMode | undefined;
        if (protectedExplainSources.length > 1 || allExplainSources.length > 1) {
          const isLegacyBy11Pair =
            !flags.multiSourceJoinEnabled &&
            protectedExplainSources.length === 1 &&
            allExplainSources.length === 2 &&
            new Set(allExplainSources.map((s) => s.connectionId)).size === 1 &&
            new Set(allExplainSources.map((s) => s.sourceName.trim().toLowerCase())).size === 2;
          if (!isLegacyBy11Pair) {
            const joinCheck = validateControlledMultiSourceJoin({
              protectedSources: protectedExplainSources,
              allSources: allExplainSources,
              flags
            });
            if (!joinCheck.ok) {
              explainDenyReason = joinCheck.reason;
              explainShapeMode = joinCheck.shapeMode;
            } else if (joinCheck.mode) {
              joinShapeMode = joinCheck.mode;
            }
          }
        }
        if (!explainDenyReason) {
          explainShapeMode = joinShapeMode ?? prepared.shapeMode ?? "legacy_denied";
        }
      }
    }
  }

  // OQ-3 — 检测同名 standalone per-table 文件遮蔽 Schema Manifest 的冲突（仅冲突时输出加法字段）
  const sourceConflicts = await detectStandaloneOverlayConflicts(requestedSources).catch(() => []);

  // REQ-0183 D-G6: the execution planner also owns the diagnostic contract.
  let detailPlanning: Record<string, unknown> | undefined;
  if (!hasNonEmptyLucyMeasures(args) && isPlainRecord(args) && isFormedLucyDetailQuery(args)) {
    const prepared = await planLucyDetailQuery(args, { userFilters: args.filters, forcedFilters });
    let localRawDetailPlan: Record<string, unknown> | undefined;
    if (!prepared.denyReason && prepared.view && prepared.adaptation?.mode === "grain_row_projection" && isPlainRecord(args)) {
      const mysqlPlan = await planPublishedPlainMysqlDetail({
        view: prepared.view,
        connectionId: prepared.view.executionSource.connectionId,
        requestArgs: args,
        effectiveLimit: numericLimitForWorkload(args.limit, identity.workloadClass),
        hasForcedPolicy: Boolean(forcedFilters),
        ...(forcedFilters ? { forcedFilters } : {})
      }).catch(() => null);
      if (mysqlPlan && mysqlPlan.status !== "not_applicable") {
        localRawDetailPlan = mysqlPlan.status === "ok"
          ? {
              adapter: "lucy_mysql_raw_detail",
              eligible: true,
              projection: mysqlPlan.plan.headers
            }
          : {
              adapter: "lucy_mysql_raw_detail",
              eligible: false,
              reason: "raw_detail_execution_unavailable",
              stage: mysqlPlan.stage,
              cause: mysqlPlan.cause
            };
      }
    }
    detailPlanning = prepared.denyReason
      ? {
          available: false, denyReason: prepared.denyReason,
          ...(isPublishSyncDetailReason(prepared.detailReason) ? { reason: "field_exposure_unavailable" } : {}),
          ...(prepared.detailReason ? await detailFailureData(identity, args, prepared.detailReason, traceId) : {})
        }
      : (() => {
          const localEligible = localRawDetailPlan?.eligible === true;
          const requestedProjection = localEligible && Array.isArray(args.dimensions)
            ? args.dimensions
                .map((item) => isPlainRecord(item) && typeof item.field === "string" ? item.field.trim() : "")
                .filter(Boolean)
            : undefined;
          return {
            available: true, mode: prepared.adaptation?.mode,
            ...(prepared.adaptation?.grainOrigin ? { grainOrigin: prepared.adaptation.grainOrigin } : {}),
            grainFields: prepared.adaptation?.grainFields ?? [],
            expandedDimensions: requestedProjection ?? prepared.adaptation?.expandedDimensions ?? [],
            ...(localRawDetailPlan ? { rawDetailExecution: localRawDetailPlan } : {})
          };
        })();
  }

  return {
    ...rowPolicy,
    ...(explainDenyReason
      ? {
          executionPath: {
            ...rowPolicy.executionPath,
            wouldDeny: true,
            denyReason: explainDenyReason
          }
        }
      : {}),
    ...(explainShapeMode ? { shape_mode: explainShapeMode } : {}),
    allowed: true,
    executionMode: "plan_only",
    executed: false,
    upstreamTool: "sl_query",
    requestedSources,
    ...(sourceConflicts.length > 0
      ? { sourceConflict: sourceConflicts[0], sourceConflicts }
      : {}),
    ...(detailPlanning ? { detailPlanning } : {}),
    ...(filterDiagnostics ? { filter_diagnostics: filterDiagnostics } : {}),
    ...(detailPlanning?.available === false && isPublishSyncDetailReason(detailPlanning.detail_reason)
      ? { detailExecutable: false }
      : {}),
    resultRows: null,
    sampleRows: null,
    aggregateResults: null,
    guardrails: (() => {
      const limitPolicy = resolveQueryLimitPolicy(identity.workloadClass);
      return {
        rawSqlAllowed: false,
        writeOperationsAllowed: false,
        defaultLimit: limitPolicy.defaultLimit,
        maxLimit: limitPolicy.maxLimit,
        maxConcurrentQueries: queryConcurrencyLimit(),
        effectiveLimit: numericLimitForWorkload(requestedLimit, identity.workloadClass),
        resultTruncation: "responses are audited with row/column counts and truncation flags when upstream exposes them"
      };
    })(),
    policy: permissions.ok
      ? {
          roleIds: permissions.permissions.roleIds,
          connections: permissions.permissions.connections,
          sourceMapVersion: permissions.permissions.sourceMapVersion,
          permissionSnapshotHash: permissions.permissions.snapshotHash,
          capabilityDigest: permissions.permissions.capabilityDigest
        }
      : { error: permissions.reason },
    provenance: {
      decision: "allowed",
      explanation: rowPolicy.executionPath.note
    }
  };
}

async function lucyFreshness(identity: Identity, args: unknown): Promise<Record<string, unknown>> {
  const record = args && typeof args === "object" && !Array.isArray(args) ? args as Record<string, unknown> : {};
  const connectionId = String(record.connectionId ?? record.connection_id ?? record.connection ?? "").trim().toLowerCase();
  const sourceName = String(record.sourceName ?? record.source_name ?? record.source ?? record.table ?? "").trim().toLowerCase();
  const catalog = await lucyCatalog(identity);
  const source = catalog.sources.find((item) => {
    if (item.connectionId !== connectionId) return false;
    if (item.sourceName === sourceName) return true;
    if (item.table.toLowerCase() === sourceName) return true;
    const qualified = item.schema ? `${item.schema}.${item.sourceName}`.toLowerCase() : "";
    return qualified !== "" && qualified === sourceName;
  });
  if (!source) {
    return {
      sourceName,
      connectionId,
      status: "forbidden_or_unknown",
      freshness: null
    };
  }

  const projectRoot = await resolveProjectRoot();
  const paths = await loadContentPaths();
  const overlayPath = path.join(paths.semanticLayer, source.connectionId, `${source.sourceName}.yaml`);
  const schemaPath = path.join(paths.semanticLayer, source.connectionId, "_schema", `${source.schema}.yaml`);
  const mtimes: string[] = [];
  for (const filePath of [overlayPath, schemaPath]) {
    try {
      mtimes.push((await stat(filePath)).mtime.toISOString());
    } catch {
      // Some sources are manifest-only or overlay-only; missing metadata files are not fatal.
    }
  }
  const semanticLayerUpdatedAt = mtimes.sort().at(-1);
  let sidecarObjectType: "BASE TABLE" | "VIEW" | "MATERIALIZED VIEW" | "UNKNOWN" = "UNKNOWN";
  try {
    const { readObjectTypeFromSidecar } = await import("../object-types-sidecar.js");
    const bareTable = source.table.includes(".")
      ? source.table.slice(source.table.lastIndexOf(".") + 1)
      : source.table;
    const lookup = await readObjectTypeFromSidecar(
      projectRoot,
      source.connectionId,
      source.schema || "main",
      bareTable
    );
    sidecarObjectType = lookup.objectType;
  } catch {
    sidecarObjectType = "UNKNOWN";
  }
  const isMaterializedView = sidecarObjectType === "MATERIALIZED VIEW";
  return {
    connectionId: source.connectionId,
    schema: source.schema,
    sourceName: source.sourceName,
    table: source.table,
    ...(sidecarObjectType === "VIEW" || sidecarObjectType === "MATERIALIZED VIEW"
      ? { objectType: sidecarObjectType }
      : {}),
    freshness: {
      mode: "metadata_only",
      ...(isMaterializedView ? { freshnessStatus: "unknown" as const } : {}),
      semanticLayerUpdatedAt: semanticLayerUpdatedAt ?? null,
      physicalDataUpdatedAt: null,
      note: isMaterializedView
        ? "This source is a materialized view. Refresh schedule and physical data freshness are unknown; the server reports this explicitly instead of inventing a refresh timestamp."
        : "Physical data freshness is not available from the current source contract; the server reports this explicitly instead of inventing a timestamp."
    }
  };
}

async function catalogProof(identity: Identity): Promise<string | null> {
  const resolved = await effectivePermissions(identity);
  if (!resolved.ok) return null;
  const { snapshotHash, sourceMapVersion, connections } = resolved.permissions;
  const version = getPolicyRuntimeStatus().policyVersion;
  let ready = true;
  if (connections.includes(OPS_EVIDENCE_CONNECTION_ID)) {
    const { readOpsEvidenceReadiness } = await import("../ops-evidence/readiness.js");
    ready = (await readOpsEvidenceReadiness()).readiness === "current";
  }
  return JSON.stringify([version, snapshotHash, sourceMapVersion, ready]);
}

async function connectionList(identity: Identity, page?: PageContext): Promise<Partial<PageInfo> & {
  connections: string[];
  items: Array<{ id: string; connectionId: string }>;
  filteredBy: "effective_permissions";
}> {
  const resolved = await effectivePermissions(identity);
  const permitted = resolved.ok ? resolved.permissions.catalogAccess?.connections : undefined;
  let connections = resolved.ok ? resolved.permissions.connections.filter(id=>!permitted || permitted.includes(id)) : [];
  // Spec 149 §6 — 运维问数连接未就绪时不列出（目录与连接清单一致）。
  if (connections.some((id) => id === OPS_EVIDENCE_CONNECTION_ID)) {
    const { readOpsEvidenceReadiness } = await import("../ops-evidence/readiness.js");
    const state = await readOpsEvidenceReadiness();
    if (state.readiness !== "current") {
      connections = connections.filter((id) => id !== OPS_EVIDENCE_CONNECTION_ID);
    }
  }
  const result = page ? await connectionPage(connections, page) : { connections };
  return {
    ...result,
    items: result.connections.map((connectionId) => ({ id: connectionId, connectionId })),
    filteredBy: "effective_permissions"
  };
}

// ─── InitializeResult.instructions injection (wo-proxy-instructions-injection Task A) ───
//
// Lucy MCP Proxy rewrites upstream `initialize` responses to inject
// `result.instructions` from `webui/config/data-qa-instructions.md`. This is the
// single source of truth for the data-QA guidance that used to live in
// `CLAUDE.md` — it travels with the MCP session so all clients (Codex, Cursor,
// remote Claude Code) see the same instructions, not just Claude Code local
// agents that auto-load CLAUDE.md.
//
// Failure semantics deliberately differ from `writeToolsListResponse`:
// tools/list filter failures return JSON-RPC -32003 (fail-closed — wrong tool
// visibility is a security boundary). instructions injection failures fall
// back to pass-through of the original upstream body (fail-open) — instructions
// are guidance, not a security boundary, and a buggy rewriter must not block
// MCP session establishment for every client.
//
// Loader state for the data-QA guidance injected into MCP `initialize` responses.
// Project file takes precedence over the bundled mirror; on read failure the next
// call retries (a missing or temporarily-unreadable file must not poison the
// proxy for its lifetime). Successes can be cached and tests can call
// `invalidateDataQaInstructionsCache()` to force a re-read.
type DataQaInstructionsSource = "project" | "mirror" | "missing" | "builtin_fallback";

interface DataQaInstructionsStatus {
  source: DataQaInstructionsSource;
  /** Bytes trimmed length of the loaded text. 0 when missing / failed. */
  length: number;
  /** Last error message (if any) from a project or mirror read. */
  lastError: string | null;
  /** When the cached value was last successfully loaded. */
  loadedAt: string | null;
  /** Times the loader fell through to the builtin template. */
  fallbackTotal: number;
}

let cachedDataQaInstructions: string | undefined;
let cachedDataQaInstructionsSource: DataQaInstructionsSource = "missing";
let cachedDataQaInstructionsError: string | null = null;
let cachedDataQaInstructionsLoadedAt: string | null = null;
let dataQaInstructionsFallbackTotal = 0;

const BUILTIN_DATA_QA_INSTRUCTIONS = `# Builtin data QA fallback (REQ-0316)

Use only tools, connections and sources visible in the current MCP session.
Confirm visible catalog scope before querying. Do not invent values when lucy_query / lucy_read_source did not return facts.
Authorization is always decided by the MCP gateway.`;

export function getDataQaInstructionsFallbackTotal(): number {
  return dataQaInstructionsFallbackTotal;
}

const DEFAULT_DATA_QA_INSTRUCTIONS_MIRROR = "/app/webui/config/data-qa-instructions.md";
let dataQaInstructionsMirrorOverride: string | null = null;

export function setDataQaInstructionsMirrorPath(mirrorPath: string | null): void {
  dataQaInstructionsMirrorOverride = mirrorPath;
  invalidateDataQaInstructionsCache();
}

export function invalidateDataQaInstructionsCache(): void {
  cachedDataQaInstructions = undefined;
  cachedDataQaInstructionsSource = "missing";
  cachedDataQaInstructionsError = null;
  cachedDataQaInstructionsLoadedAt = null;
}

export function getDataQaInstructionsStatus(): DataQaInstructionsStatus {
  return {
    source: cachedDataQaInstructionsSource,
    length: cachedDataQaInstructions?.length ?? 0,
    lastError: cachedDataQaInstructionsError,
    loadedAt: cachedDataQaInstructionsLoadedAt,
    fallbackTotal: dataQaInstructionsFallbackTotal
  };
}

async function dataQaInstructionsPathExists(filePath: string): Promise<boolean> {
  try {
    await stat(filePath);
    return true;
  } catch {
    return false;
  }
}

async function cachedDataQaInstructionsStillCurrent(): Promise<boolean> {
  if (!cachedDataQaInstructions || !cachedDataQaInstructionsLoadedAt) return false;
  const projectRoot = await resolveProjectRoot();
  const projectFilePath = path.join(projectRoot, "webui", "config", "data-qa-instructions.md");
  const mirrorFilePath = dataQaInstructionsMirrorOverride ?? DEFAULT_DATA_QA_INSTRUCTIONS_MIRROR;
  const projectExists = await dataQaInstructionsPathExists(projectFilePath);
  const mirrorExists = await dataQaInstructionsPathExists(mirrorFilePath);
  if (cachedDataQaInstructionsSource === "project") return projectExists;
  if (cachedDataQaInstructionsSource === "mirror") return !projectExists && mirrorExists;
  if (cachedDataQaInstructionsSource === "builtin_fallback") return !projectExists && !mirrorExists;
  return false;
}

async function readDataQaInstructionsFile(filePath: string): Promise<string> {
  const text = (await readFile(filePath, "utf-8")).trim();
  if (text.length === 0) throw new Error(`data-qa-instructions.md at ${filePath} is empty`);
  return text;
}

export async function loadDataQaInstructions(): Promise<string | undefined> {
  if (await cachedDataQaInstructionsStillCurrent()) return cachedDataQaInstructions;
  const projectRoot = await resolveProjectRoot();
  const projectFilePath = path.join(projectRoot, "webui", "config", "data-qa-instructions.md");
  const mirrorFilePath = dataQaInstructionsMirrorOverride ?? DEFAULT_DATA_QA_INSTRUCTIONS_MIRROR;

  // Project file wins; ENOENT falls through to the bundled mirror.
  try {
    const text = await readDataQaInstructionsFile(projectFilePath);
    cachedDataQaInstructions = text;
    cachedDataQaInstructionsSource = "project";
    cachedDataQaInstructionsError = null;
    cachedDataQaInstructionsLoadedAt = new Date().toISOString();
    return cachedDataQaInstructions;
  } catch (err) {
    const projectErr = err instanceof Error ? err.message : String(err);
    if (!isFileNotFound(err)) {
      console.error("[lucy-proxy] failed to read project data-qa-instructions.md", err);
    }
    try {
      const text = await readDataQaInstructionsFile(mirrorFilePath);
      cachedDataQaInstructions = text;
      cachedDataQaInstructionsSource = "mirror";
      cachedDataQaInstructionsError = projectErr;
      cachedDataQaInstructionsLoadedAt = new Date().toISOString();
      return cachedDataQaInstructions;
    } catch (mirrorErr) {
      const message = mirrorErr instanceof Error ? mirrorErr.message : String(mirrorErr);
      if (!isFileNotFound(mirrorErr)) {
        console.error("[lucy-proxy] failed to read mirror data-qa-instructions.md", mirrorErr);
      }
      cachedDataQaInstructions = BUILTIN_DATA_QA_INSTRUCTIONS;
      cachedDataQaInstructionsSource = "builtin_fallback";
      cachedDataQaInstructionsError = message;
      cachedDataQaInstructionsLoadedAt = new Date().toISOString();
      dataQaInstructionsFallbackTotal += 1;
      console.warn("[lucy-proxy] data-qa-instructions fallback source=builtin_fallback", mirrorErr);
      return cachedDataQaInstructions;
    }
  }
}

function isFileNotFound(err: unknown): boolean {
  return Boolean(err && typeof err === "object" && (err as { code?: string }).code === "ENOENT");
}

/**
 * D8 / SC-12 — initialize Visible Scope 每行只拼四元组身份字段。
 * 导出供单测直接调用生产拼装路径，避免手写行假绿。
 */
export function formatVisibleScopeSourceLine(source: {
  connectionId: string;
  schema: string;
  sourceName: string;
  table: string;
}): string {
  return `- ${source.connectionId}.${source.schema}.${source.sourceName} -> ${source.table}`;
}

// ─── P1-75 §2.2：握手指引决策（1 秒截止／容量 20／基础指引降级）──────────────

/** 动态指引决策截止：自 Lucy 接受该 `initialize`（ingress，单调时钟）起算。 */
export const INSTRUCTIONS_DYNAMIC_DEADLINE_MS = 1000;
/** 每实例同时运行的动态指引工作上限；无等待队列，满则直接走基础指引。 */
export const INSTRUCTIONS_WORK_MAX_CONCURRENT = 20;

/** 仅供单测：缩短截止／容量，或在工作内部注入慢点（可忽略取消，用于验证「真实终结才释放」）。 */
export const instructionsDecisionTestHooks: {
  deadlineMs?: number;
  capacity?: number;
  beforeBuild?: (signal: AbortSignal) => Promise<void>;
  /** 构建完成后、复核授权代次前触发：用于模拟「构建期间授权／输入已变」。 */
  afterBuild?: () => Promise<void>;
  /** 可见性／口径策略读取（`resolveInstructionsVisibility`）入口：用于模拟策略读取变慢或卡死；基础指引路径不得触达。 */
  policyReads?: () => Promise<void>;
} = {};

let instructionsWorkActive = 0;

/**
 * G1-02／target-3m：同 identity 并发 initialize 共享一次动态指引构建（仍各自做发送前 barrier／撤权校验）。
 * 避免 20 路各自占满 INSTRUCTIONS_WORK_MAX_CONCURRENT 槽并重复 catalog／skills ACL。
 * `waiters`：仍在 await 该构建的请求数；降到 0 且尚未完成时可取消共享 AbortController。
 */
type InstructionsBuildInflight = {
  promise: Promise<InstructionsWorkResult>;
  waiters: number;
  abort: AbortController;
};
const instructionsBuildInflightByIdentity = new Map<string, InstructionsBuildInflight>();

/** P0-2：独立 `lucy_catalog` 每实例同时运行上限；无等待队列，满则返回可重试的忙碌结果。 */
export const CATALOG_WORK_MAX_CONCURRENT = 20;
let catalogWorkActive = 0;
/** 仅供单测：缩小容量，或在目录读取前注入可取消的慢点。 */
export const catalogWorkTestHooks: { capacity?: number; beforeCatalog?: (signal: AbortSignal) => Promise<void> } = {};
export function catalogWorkActiveCount(): number {
  return catalogWorkActive;
}

/** 当前占用中的动态指引工作数（只读；供测试与取证）。 */
export function instructionsWorkActiveCount(): number {
  return instructionsWorkActive;
}

type InstructionsFallbackReason = "deadline" | "capacity_full" | "build_failed" | "stale_proof" | "protocol_fallback";

type InstructionsDecision =
  | { kind: "full"; text: string }
  | { kind: "basic"; text: string; reason: InstructionsFallbackReason }
  | { kind: "disconnected" }
  | { kind: "revoked" };

type InstructionsWork = {
  signal: AbortSignal;
  openSpans: SpanHandle[];
  participationProof: ParticipationProofMetrics;
  skillVerification: SkillDiscoveryMetrics;
  deadlineMonoMs?: number;
  timings: Partial<Record<"begin_visibility" | "tool_visibility" | "skill_verify" | "starter_ms", number>>;
  skillDiscovery?: { root: string; snapshot: SkillDiscoverySnapshot };
  skillDiscoveryFailed?: boolean;
};

function throwIfInstructionsWorkAborted(work: InstructionsWork | undefined): void {
  work?.signal.throwIfAborted();
}

async function resolveInstructionsVisibility(
  identity: Identity,
  sessionId: string | null | undefined,
  work?: InstructionsWork
): Promise<{ hideBegin: boolean; visibleTools: Set<string> }> {
  const started = performance.now();
  await instructionsDecisionTestHooks.policyReads?.();
  const hideBegin = await shouldHideBeginQuestion(identity, sessionId, work);
  const visibleTools = new Set(await allowedToolNames(identity));
  // P1-60 D1: inactive / unknown 下不主动曝光 begin（Spec §4 伪代码）。
  if (hideBegin) visibleTools.delete("lucy_begin_question");
  // P1-74 / D7：计费问数身份必须可达逃生工具（不新增数据权限）。
  if (budgetEscapeToolReachable(visibleTools)) visibleTools.add("lucy_continue_question");
  if (work) work.timings.tool_visibility = performance.now() - started;
  return { hideBegin, visibleTools };
}

function questionReportingLinesFor(visibleTools: ReadonlySet<string>, hideBegin: boolean): string[] {
  if (!hideBegin && visibleTools.has("lucy_begin_question")) {
    return [
      "- Recommended: at the start of each new user business question, call `lucy_begin_question` once. Prefer the user's original wording in `question` when available; always provide `intentSummary`; for a user follow-up pass `followUp=true`. Skipping begin does not bypass the source ambiguity gate when a query asserts a source. Do not call it for protocol checks or tool discovery only.",
      ""
    ];
  }
  if (!hideBegin) return [];
  const carrierVisible = ["lucy_query", "lucy_read_source", "lucy_freshness", "lucy_explain_query", "lucy_catalog", "wiki_search", "lucy_skill_search"]
    .some((tool) => visibleTools.has(tool));
  return carrierVisible
    ? [
        "- Recommended: for each new user business question, pass `question` with the user's original wording on the first data-tool call (for example `lucy_query`, `lucy_read_source`, or `lucy_catalog`). This adds no round trip. For a user follow-up, pass `followUp=true` on the same call. This path is equivalent to begin only in capturing the original wording; it does not change query results, ACL, source selection, caliber binding, or question budget. Skipping it does not block data retrieval.",
        ""
      ]
    : [];
}

// P1-74／REQ-0122 D7：与 md「问询预算」同一处置口径 —— 预算终止不是权限拒绝；
// 可逃生时优先静默续查／重开；仅 hard_budget_stop 或无效循环时停机。
// inactive 模式不得点名 begin（P1-60 工具隐藏合同）。
function budgetExhaustedLineFor(visibleTools: ReadonlySet<string>, hideBegin: boolean): string {
  if (!visibleTools.has("lucy_continue_question")) {
    return "- When a data tool returns `question_budget_exhausted`, this is a question budget limit, not a permission denial. Only when `next_step` is `hard_budget_stop` (or you are stuck in a non-productive loop) deliver the verified partial results, state the gaps, and do not retry.";
  }
  return hideBegin
    ? `- When a data tool returns \`question_budget_exhausted\`, this is a question budget limit, not a permission denial. If \`continuable\` is true, silently call \`lucy_continue_question\` once with the returned \`continueToken\` (default mode \`continue\`) and then retry the data tool; inactive questions can be continued up to 5 times. If \`continuable\` is false, silently call \`lucy_continue_question\` with \`mode=new_question\` and the \`continueToken\` to reopen the budget for a new question on the same token, then retry. Only stop and deliver partial results when \`next_step\` is \`hard_budget_stop\` or you are stuck in a non-productive loop. Concurrent query-tier limit defaults to ${questionBudgetMaxInflight()}; on \`question_budget_concurrency_exceeded\` with \`retryable:true\`, reduce concurrency per \`next_step.max_inflight\` and retry.`
    : `- When a data tool returns \`question_budget_exhausted\`, this is a question budget limit, not a permission denial. If \`continuable\` is true, silently call \`lucy_continue_question\` once with the returned \`continueToken\` (default mode \`continue\`) and then retry the data tool; begin-active questions can be continued up to 3 times, inactive up to 5. If \`continuable\` is false, follow structured \`next_step\`: use \`lucy_begin_question\` only when \`next_step\` points to it; when it points to \`mode=new_question\`, call \`lucy_continue_question\` with \`mode=new_question\` and the \`continueToken\`, then retry. Do not reopen the budget merely because \`lucy_begin_question\` is visible. Only stop and deliver partial results when \`next_step\` is \`hard_budget_stop\` or you are stuck in a non-productive loop. Concurrent query-tier limit defaults to ${questionBudgetMaxInflight()}; on \`question_budget_concurrency_exceeded\` with \`retryable:true\`, reduce concurrency per \`next_step.max_inflight\` and retry.`;
}

/**
 * P1-77 候选 B（Spec v1.2③：产品默认即 B）。未设置 `LUCY_CONTEXT_ADOPTION_INSTRUCTIONS`
 * 时下发本节；仅 `0` 或 `false` 关闭为候选 A（UAT A 侧显式关闭），`1`／`true` 显式打开。
 * 事实源是 `data-qa-instructions.md`「业务上下文默认采用」。
 * 纯静态文本：握手内不做任何 Wiki／Skill 检索或正文读取。
 */
export function contextAdoptionInstructionsEnabled(): boolean {
  const raw = String(process.env.LUCY_CONTEXT_ADOPTION_INSTRUCTIONS ?? "").trim().toLowerCase();
  return raw !== "0" && raw !== "false";
}

/** 候选 A 去掉 md 回退中的同主题中文节；候选 B 原样返回。 */
export function applyContextAdoptionMarkdown(md: string): string {
  if (contextAdoptionInstructionsEnabled()) return md;
  return md.replace(/\n## 业务上下文默认采用\n[\s\S]*?(?=\n## |$)/u, "\n");
}

/**
 * P1-77 C1–C4／C6：业务上下文静态规则（事实源 `data-qa-instructions.md`「业务上下文默认采用」一节的代码镜像）。
 * `[C1a]` 等行首标记用于 SC-08 的实际注入断言与归因。
 */
export const CONTEXT_ADOPTION_RULE_LINES: readonly string[] = [
  "## Business Context Adoption",
  "",
  "- [C1a] Governed definition first: use the visible source's measure/dimension descriptions or active caliber binding when they define the business term; disclose the source and do not force a Wiki lookup.",
  "- [C1b] Missing definition: if no visible source defines the business term, call `wiki_search` then `wiki_read` (where visible). If definitions conflict, check scope/version or ask; never take the first hit.",
  "- [C1c] No Wiki channel or no hit: still answer what governed definitions support; only a truly missing required definition makes that sub-conclusion unavailable ([C3]).",
  "- [C2] Procedure: when the question needs a governed procedure, find and read the authorized Skill body (`lucy_skill_search` -> `lucy_skill_read`). Threshold actions are suggestions only; perform zero writes.",
  "- [C3] Honest fallback: distinguish not found / not permitted / read failed / definition conflict. Mark only the affected sub-conclusion `unavailable`, state the impact, deliver the rest, and never invent a definition or procedure.",
  "- [C4] Shortest path: pure fact questions go catalog -> source -> `lucy_query` -> answer with no mandatory context lookup; governed definitions ([C1a]) pass straight through.",
  "- [C6] Per-question limit: for one business dependency, make at most one lookup and one body read; reuse an authorized body. On limit or timeout, stop extra calls for that dependency and deliver verified results per [C3].",
  ""
];

/**
 * 静态核心问数规则：完整指引与基础指引**共用同一份**（事实源 `data-qa-instructions.md` 的同口径代码镜像）。
 * 只含规则行，不含任何角色化连接／Source／Skill 名单。
 */
export function staticCoreRuleLines(options: {
  catalogTool: string;
  questionReportingLines: string[];
  budgetExhaustedLine: string;
}): string[] {
  const { catalogTool, questionReportingLines, budgetExhaustedLine } = options;
  return [
    ...(contextAdoptionInstructionsEnabled() ? CONTEXT_ADOPTION_RULE_LINES : []),
    "- Use the MCP gateway tool surface only; do not invent data when a data tool fails.",
    `- Call ${catalogTool} before choosing a connection or source unless the route is already explicit in the user request.`,
    "- 先分清业务词、对象标识和版本。目录只匹配元数据，勿用行值搜索目录。旧说明可能缺词或只写字段名，单一命中不证明口径齐全。对照当前可见来源和已读定义，必要时用一个更短的业务词核对遗漏的用途。已明确来源或目标已覆盖就直接作答。",
    "- 来源不明确且本次目录声明支持 query 和来源视图时，先用核心业务词按字面检索，避免把时点等修饰语拼成整句。按已发布用途区分候选，发现不代表可读或可查。无匹配或预览截断可细化词、按原条件和页长用 next_cursor 续页或读已知定义，不自动遍历，不能推断业务无数据。仅连接视图只列连接。",
    "- Only use connections and sources listed in this session's visible scope.",
    "- If a query needs data, call `lucy_query` or `lucy_read_source`; do not answer from wiki-only context when data retrieval failed.",
    "- Use `data_query_compile` only when the user explicitly asks for SQL to run externally without executing it; use `data_query_run` for data answers. If intent is ambiguous, clarify first.",
    "- Never simulate compilation by running a query or extracting SQL from execution. A query-only identity facing a compile-only request must state the missing compile authorization; a compile-only identity must not present generated SQL as executed results or business conclusions.",
    "- For simple factual questions, use the shortest verified path: catalog/source confirmation -> `lucy_query` -> answer. Fact lookups take columns, grain, and measures only from `lucy_read_source`. Call `entity_details`, `sl_validate`, `discover_data`, or `dictionary_search` only if they appear in this session's `tools/list`. `lucy_explain_query` is only for permission/guardrail diagnostics, not a pre-query dry run.",
    `- Do not call \`discover_data\` or \`dictionary_search\` unless they appear in this session's \`tools/list\`; discover and query authorized data via ${catalogTool} -> \`lucy_read_source\` -> \`lucy_query\`.`,
    "- A successful `lucy_query` that returns zero fact rows carries a structured `next_step` inside the result JSON (and in `_meta.lucy.next_step`). Read it before retrying: check its source, redacted request filters and reachable next_tools. These are optional metadata checks, not a command to stop or to retry. Do not substitute an approximation for the empty result.",
    ...ANSWER_VERIFIABILITY_INSTRUCTION_LINES,
    ...questionReportingLines,
    // D13：与 md 事实源同一 ASK_FIRST 片段（有可见 catalog 时也必须出现）
    ASK_FIRST_SECTION.trimEnd(),
    "",
    "- Answer simple numeric questions directly first, usually as a compact table, then add brief caveats/provenance. Do not turn ordinary fact lookups into long audit reports.",
    "- For multi-metric, multi-period, or multi-scenario questions, build an answerability dependency matrix before querying: numerator, denominator, period/grain, batch/version, actual/forecast/budget scenario, source/measure, and governed business definition. Mark a subquestion unavailable when a required dependency is missing; do not substitute an approximation.",
    "- Budget requires an independent budget measure, source, or governed formula. Never substitute forecast, target, or prior actual for budget. If budget evidence is missing, deliver the answerable parts and state that budget variance is currently unavailable.",
    "- Calculate and label actual, forecast, and budget separately. Any cross-scenario composition must be labeled hybrid with the covered periods for each component; do not assume the current quarter is complete actual without evidence.",
    "- revenue/quantity or revenue/bandwidth is realized unit price and includes mix effects. Do not claim pure price, volume, or mix contribution without a governed decomposition formula and the required grain.",
    "- Distinguish no fact row, NULL/blank source field, and values inferred from cumulative deltas. Do not collapse all three states into `—`.",
    "- If a key data tool call fails, the final answer must say whether a retry succeeded, whether the failure affects the conclusion, and which values remain uncertain. Do not give numeric conclusions when no successful fact data was returned.",
    "- When `lucy_query` fails with `recovery`: `fix_input` means correct the request; `handoff` means pass `traceId` to `owner` and retry the same request after they act; `retry_same_request` may be retried now. `executionStatus=unknown` means the request was sent and the result is unconfirmed, so do not treat it as complete. `definition_or_generation_unavailable` does not mean an internal fault was distinguished.",
    "- When a failed response carries `feedback`, it is the server's own failure explanation: `category` classifies the failure (authentication / authorization / input / governance / budget / capacity / availability / unsupported / unknown) and `userMessage` / `impact` / `userAction` state what happened, what it affects and what to do next. Read `feedback` before deciding to retry, never invent a failure cause and never rewrite `category`; when `feedback` disagrees with the existing `recovery` or a structured `next_step`, those stay authoritative. In the final answer, explain the cause, impact and next step in the user's language; do not only echo English or codes. Preserve verified authorized partial results, disclose unconfirmed execution, and add no tool, Skill or WebUI prerequisites.",
    "- `upstream_dialect_error:starrocks_*` is a usage/semantic failure: quote non-ASCII identifiers with backticks and simplify parenthesized functions. The first two hints are retryable; the third stops with a governance hint. `upstream_dialect_error:sqlserver_missing_schema` is a governance handoff, not a retry.",
    "- Fingerprint failures by tool, source, normalized reason, and relevant argument shape. Retry the same fingerprint at most once and only with an information-gaining correction; cycling among eq, =, and in is not a correction.",
    "- On unknown fields or measures, stop guessing names. Reuse the visible source definition or read it with lucy_read_source only if listed in this session's tools/list. Retry only with returned identifiers. Otherwise report the gap.",
    // REQ-0122／原 SC-T4：数字取自代理实际执行的预算解析值，避免与 md／运行时分叉。
    `- Per question, use at most ${QUESTION_BUDGET_MAX_CALLS} query-tier tool calls (\`lucy_query\` / \`lucy_certified_route\` / \`lucy_report_template\`) or ${questionBudgetMaxBusyMs() / 1000} seconds of settled query-tier processing time (thinking time excluded), whichever comes first. Metadata/Wiki tools use a separate higher limit and do not consume the query-tier call/busy budget. Repeat the same input at most once, do not re-read a successful source, and retry only transient errors once. Protocol methods (question declaration and continuation) do not count toward this budget.`,
    budgetExhaustedLine,
    "- Partial evidence still requires a final response. Give each subquestion an ok, no_data, unavailable, or partial status, plus period, batch/version, scenario, failure impact, and provenance.",
    "- When rows are missing, fields are NULL, a tool failed, or a value is inferred, qualify the answer with phrases such as 基于当前可查询数据 or 按累计差额推算; do not claim the data is complete or fully reconciled.",
    "- For `lucy_query`, use source-qualified semantic keys such as `source.measure`, `source.dimension`, and `source.segment`. Do not shorten them after an error; unqualified keys may be rejected by ACL before reaching the semantic layer.",
    "- To count rows, never write `count(*)` / `count(1)` without a source. Use `source.row_count` when the source declares that measure; otherwise use `count(source.column)` on a primary-key or non-null column. Measure names need the source prefix too: `source.row_count`, not `row_count`.",
    "- For detail/row retrieval, `lucy_query` may omit business measures when `dimensions` and/or `filters`/`segments` are present; the server expands the source grain into dimensions and injects a technical `_detail_row_count` so results stay at row grain (REQ-0124). `_meta.lucy.detailMode.mode=grain_row_projection` discloses the adaptation (not a business caliber). Legacy aggregate technical projection requires `LUCY_QUERY_DETAIL_TECHNICAL_PROJECTION=1`. For metric analysis, pass real business measures.",
    "- In `lucy_query.measures`, use string semantic measure keys when the measure exists. Use `{expr,name}` objects only for ad hoc aggregate expressions.",
    '- Use exact field identifiers from the visible schema, not display labels. Each expression needs its own source even with a top-level source or dimensions. For example {"expr":"sum(source.amount)","name":"amount_sum"} uses a distinct output name to avoid self-reference. Never order by a time-grain alias. For a follow-up retain the verified identifiers, filters and grain unless the question changes them.',
    "- In `lucy_query.dimensions` and `lucy_query.order_by`, use object entries such as `{field:\"source.field\"}`; do not use bare string arrays.",
    "- `lucy_query.filters` supports string filters and structured filters such as `{field:\"source.field\",op:\"contains\",value:\"<entity keyword>\"}`. Prefer semantic segments such as `source.segment` for common filters when available.",
    "- Some clients may serialize the whole `filters` value as JSON text; the MCP gateway strictly restores that compatibility shape. Do not generate it deliberately. `orderBy` is accepted only as an alias for canonical `order_by`; conflicting aliases fail closed.",
    "- Interpret POC `DATE` / `DATETIME` values as Asia/Shanghai business dates when the visible source documentation says so."
  ];
}

/** 基础指引的工具发现方法：只讲方法，不列任何连接／Source／Skill 名称。 */
export const BASIC_INSTRUCTIONS_DISCOVERY_LINES: readonly string[] = [
  "## Tool Discovery",
  "",
  "- This handshake carries no connection, source or skill lists. Discover what you may use through the tools actually listed by `tools/list`.",
  "- Use the catalog tool listed there (`lucy_catalog` where visible) to see the connections and sources you may query, and `lucy_read_source` to inspect a source's grain, fields and measures before querying.",
  "- Where `lucy_skill_search` / `lucy_skill_read` are listed, search and read governed domain SOPs on demand for the business domain of the question; where `wiki_search` / `wiki_read` are listed, use them for business definitions.",
  "- Where `metric_search` / `metric_get` are listed and the user uses business metric jargon, you may optionally look up certified metric definitions; do not force metric lookups before simple direct queries.",
  "- If `metric_get` returns `bindingHealth: \"broken_link\"` or `queryAllowed: false`, do not call `lucy_query` or `lucy_read_source` based on that metric's binding. Explain that the metric link is broken, offer to repair the binding, and use the normal authorized source path only if the user names it explicitly.",
  "- Authorization can change at any time. Re-run discovery instead of relying on remembered connection, source or tool names."
];

/**
 * 进程内基础指引：核心问数规则 ＋ 工具发现方法，无角色化名单。
 * Spec「进程预装载」：与身份／会话无关，不做任何策略／口径读取（那些读取不受截止约束，
 * 会拖住降级响应并绕过容量上限）。保守默认：不点名 begin，保留 continue 逃生
 * （P1-74 D7，不可达时模型只会交付部分结果）。首次调用同步构建一次并驻留进程；
 * 握手路径在模块加载后即预热，降级时只是同步取值。
 */
const prebuiltBasicInstructions = new Map<boolean, string>();
export function buildBasicInstructions(): string {
  const enabled = contextAdoptionInstructionsEnabled();
  const cached = prebuiltBasicInstructions.get(enabled);
  if (cached) return cached;
  const text = [
    "# MCP Gateway Data QA Runtime Instructions",
    "",
    ...staticCoreRuleLines({
      catalogTool: "the catalog tool listed in `tools/list` (`lucy_catalog` where visible)",
      questionReportingLines: questionReportingLinesFor(new Set(["lucy_continue_question"]), true),
      budgetExhaustedLine: budgetExhaustedLineFor(new Set(["lucy_continue_question"]), true)
    }),
    "",
    ...BASIC_INSTRUCTIONS_DISCOVERY_LINES
  ].join("\n");
  prebuiltBasicInstructions.set(enabled, text);
  return text;
}

/** 授权／输入代次证明：构建前后一致才可下发完整指引。取不到证明＝不可信（返回 null）。 */
async function instructionsProof(identity: Identity): Promise<string | null> {
  const resolved = await effectivePermissions(identity);
  if (!resolved.ok) return null;
  return `${getPolicyRuntimeStatus().policyVersion}|${resolved.permissions.snapshotHash}|${resolved.permissions.sourceMapVersion}`;
}

type InstructionsWorkResult = { text: string | undefined; current: boolean };

async function runDynamicInstructionsWork(
  identity: Identity,
  sessionId: string | null | undefined,
  buildSpan: SpanHandle | undefined,
  work: InstructionsWork
): Promise<InstructionsWorkResult> {
  await instructionsDecisionTestHooks.beforeBuild?.(work.signal);
  throwIfInstructionsWorkAborted(work);
  const before = await instructionsProof(identity);
  throwIfInstructionsWorkAborted(work);
  const text = await buildRoleAwareInstructionsUntimed(identity, buildSpan, sessionId, work);
  throwIfInstructionsWorkAborted(work);
  await instructionsDecisionTestHooks.afterBuild?.();
  const after = await instructionsProof(identity);
  throwIfInstructionsWorkAborted(work);
  if (before === null || before !== after || work.skillDiscoveryFailed) return { text, current: false };
  const skills = work.skillDiscovery;
  if (!skills) return { text, current: true };
  const verifyStarted = performance.now();
  const current = await verifySkillDiscovery(skills.root, skills.snapshot, work.skillVerification);
  work.timings.skill_verify = performance.now() - verifyStarted;
  return { text, current };
}

type InstructionsRaceOutcome =
  | { t: "done"; value: InstructionsWorkResult }
  | { t: "failed" }
  | { t: "deadline" }
  | { t: "disconnect" };

function awaitInstructionsWork(
  workPromise: Promise<InstructionsWorkResult>,
  remainingMs: number,
  clientSignal: AbortSignal
): Promise<InstructionsRaceOutcome> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve({ t: "deadline" }), Math.max(0, remainingMs));
    const onAbort = () => resolve({ t: "disconnect" });
    clientSignal.addEventListener("abort", onAbort, { once: true });
    const settle = (outcome: InstructionsRaceOutcome) => {
      clearTimeout(timer);
      clientSignal.removeEventListener("abort", onAbort);
      resolve(outcome);
    };
    workPromise.then((value) => settle({ t: "done", value }), () => settle({ t: "failed" }));
  });
}

const FALLBACK_REASON_CODE: Record<InstructionsFallbackReason, "timeout" | "execution_unavailable" | "internal_error" | "upstream_error"> = {
  deadline: "timeout",
  capacity_full: "execution_unavailable",
  build_failed: "internal_error",
  stale_proof: "internal_error",
  protocol_fallback: "upstream_error"
};

/**
 * 握手指引决策。成功响应前只会得到四种结局之一；完整或基础指引至多下发一次。
 * 迟到工作只做结算：它拿不到响应，也不写入任何跨请求缓存，因此无法发布旧指引。
 */
async function decideInitializeInstructions(
  identity: Identity,
  sessionId: string | null | undefined,
  ctx: { ingressMonoMs: number; clientSignal: AbortSignal; protocolFallback?: boolean }
): Promise<InstructionsDecision> {
  const buildSpan = currentTrace()?.start("instructions_build");
  const openSpans: SpanHandle[] = [];
  const controller = new AbortController();
  const deadlineMonoMs = ctx.ingressMonoMs + (instructionsDecisionTestHooks.deadlineMs ?? INSTRUCTIONS_DYNAMIC_DEADLINE_MS);
  const work: InstructionsWork = {
    signal: controller.signal, openSpans, timings: {}, deadlineMonoMs,
    participationProof: { checks: 0, joins: 0, batches: 0 },
    skillVerification: skillDiscoveryMetrics()
  };
  const closeOpenChildren = (reasonCode: "timeout" | "cancelled") => {
    for (const span of openSpans) span.end({ status: "error", reasonCode });
  };
  const barrier = currentBarrierHandle();

  const conclude = (decision: InstructionsDecision): InstructionsDecision => {
    let final = decision;
    if (final.kind === "full" || final.kind === "basic") {
      // 发送前重验：撤权不出旧指引；客户端已断开不写响应。
      if (barrier && !barrier.isCurrent()) final = { kind: "revoked" };
      else if (ctx.clientSignal.aborted) final = { kind: "disconnected" };
    }
    if (final.kind === "full") {
      buildSpan?.end({ status: "ok", reasonCode: "allowed", attrs: {
        cache_hit: false, decision: "full", bytes: Buffer.byteLength(final.text), ...work.timings,
        skill_verify_checks: work.skillVerification.checks,
        skill_verify_joins: work.skillVerification.joins,
        skill_verify_batches: work.skillVerification.batches,
        skill_verify_io: work.skillVerification.scan_read,
        binding_proof_checks: work.participationProof.checks,
        binding_proof_joins: work.participationProof.joins,
        binding_proof_batches: work.participationProof.batches
      } });
    } else if (final.kind === "basic") {
      buildSpan?.end({
        status: "error", reasonCode: FALLBACK_REASON_CODE[final.reason],
        attrs: { decision: "basic", fallback_reason: final.reason, bytes: Buffer.byteLength(final.text) }
      });
    } else {
      buildSpan?.end({ status: "error", reasonCode: final.kind === "revoked" ? "acl_denied" : "cancelled" });
    }
    return final;
  };
  const basic = (reason: InstructionsFallbackReason): InstructionsDecision => (
    conclude({ kind: "basic", text: buildBasicInstructions(), reason })
  );

  if (ctx.clientSignal.aborted) return conclude({ kind: "disconnected" });
  // SC-06: initialize must refresh loader status even when the role-aware
  // path serves generated guidance and never reads the markdown body.
  await loadDataQaInstructions();
  // 既有本地协议回退（上游握手不可用）走同一决策：不起动态工作，直接基础指引。
  if (ctx.protocolFallback) return basic("protocol_fallback");
  const remainingMs = deadlineMonoMs - questionBudget.monoNow();
  if (remainingMs <= 0) return basic("deadline");

  const coalesceKey = identity.userId;
  const releaseInflightWaiter = (entry: InstructionsBuildInflight, cancelIfLast: boolean) => {
    entry.waiters -= 1;
    if (entry.waiters > 0) return;
    if (cancelIfLast && instructionsBuildInflightByIdentity.get(coalesceKey) === entry) {
      entry.abort.abort();
      closeOpenChildren("cancelled");
    }
  };

  const sharedExisting = instructionsBuildInflightByIdentity.get(coalesceKey);
  if (sharedExisting) {
    sharedExisting.waiters += 1;
    const joined = await awaitInstructionsWork(sharedExisting.promise, remainingMs, ctx.clientSignal);
    if (joined.t === "disconnect") {
      releaseInflightWaiter(sharedExisting, true);
      return conclude({ kind: "disconnected" });
    }
    releaseInflightWaiter(sharedExisting, false);
    if (joined.t === "deadline" || questionBudget.monoNow() > deadlineMonoMs) return basic("deadline");
    if (joined.t === "failed" || !joined.value.text) return basic("build_failed");
    if (!joined.value.current) return basic("stale_proof");
    return conclude({ kind: "full", text: joined.value.text });
  }

  if (instructionsWorkActive >= (instructionsDecisionTestHooks.capacity ?? INSTRUCTIONS_WORK_MAX_CONCURRENT)) {
    return basic("capacity_full");
  }

  // 容量只在工作**真实终结**时释放（含取消后仍在跑的底层读取）。
  // 同 identity 共用本 controller；合流等待者增减 waiters，最后一位断开才 abort。
  instructionsWorkActive += 1;
  const inflight: InstructionsBuildInflight = {
    promise: undefined as unknown as Promise<InstructionsWorkResult>,
    waiters: 1,
    abort: controller
  };
  inflight.promise = runDynamicInstructionsWork(identity, sessionId, buildSpan, work)
    .finally(() => {
      instructionsWorkActive -= 1;
      if (instructionsBuildInflightByIdentity.get(coalesceKey) === inflight) {
        instructionsBuildInflightByIdentity.delete(coalesceKey);
      }
    });
  instructionsBuildInflightByIdentity.set(coalesceKey, inflight);
  inflight.promise.catch(() => undefined);

  const outcome = await awaitInstructionsWork(inflight.promise, remainingMs, ctx.clientSignal);
  if (outcome.t === "disconnect") {
    releaseInflightWaiter(inflight, true);
    return conclude({ kind: "disconnected" });
  }
  releaseInflightWaiter(inflight, false);
  if (outcome.t === "deadline" || questionBudget.monoNow() > deadlineMonoMs) {
    controller.abort();
    closeOpenChildren("timeout");
    return basic("deadline");
  }
  if (outcome.t === "failed" || !outcome.value.text) return basic("build_failed");
  if (!outcome.value.current) return basic("stale_proof");
  return conclude({ kind: "full", text: outcome.value.text });
}

async function buildRoleAwareInstructionsUntimed(
  identity: Identity,
  buildSpan: SpanHandle | undefined,
  sessionId?: string | null,
  work?: InstructionsWork
): Promise<string | undefined> {
  async function fallback(): Promise<string | undefined> {
    const hideBegin = await shouldHideBeginQuestion(identity, sessionId, work);
    throwIfInstructionsWorkAborted(work);
    const md = await loadDataQaInstructions();
    throwIfInstructionsWorkAborted(work);
    const text = hideBegin && md
      ? md.replace(/## 可选问询上报[^\n]*\n[\s\S]*?(?=\n## |$)/u, "").replaceAll("lucy_begin_question", "问询声明")
      : md;
    return text ? applyContextAdoptionMarkdown(text) : text;
  }
  try {
    const catalogSpan = currentTrace()?.start("catalog_resolve", buildSpan);
    if (catalogSpan) work?.openSpans.push(catalogSpan);
    // §2.2：握手只消费四元组与示例；描述／grain 增强移出应答路径（独立 lucy_catalog 仍走完整合同）。
    const { hideBegin, visibleTools } = await resolveInstructionsVisibility(identity, sessionId, work);
    throwIfInstructionsWorkAborted(work);
    // A source known to the query channel alone must not become a discovery
    // suggestion through Visible Scope, examples or starter questions.
    const channel = visibleTools.has("lucy_catalog")
      ? visibleTools.has("kx_catalog") ? "canonical" : "lucy_catalog"
      : visibleTools.has("kx_catalog") ? "kx_catalog" : undefined;
    const catalog = channel
      ? await lucyCatalog(identity, { channel, enrichDescriptions: false, signal: work?.signal })
      : { sources: [], connections: [], examples: [] };
    catalogSpan?.end({ status: "ok", reasonCode: "allowed" });
    let accessibleSkills: SkillDiscoveryAsset[] = [];
    const skillsSpan = currentTrace()?.start("skills_load", buildSpan);
    if (skillsSpan) work?.openSpans.push(skillsSpan);
    const skillMetrics = skillDiscoveryMetrics();
    try {
      const root = (await loadContentPaths()).skills;
      const snapshot = await readSkillDiscovery(root, skillMetrics);
      throwIfInstructionsWorkAborted(work);
      const aclStart = performance.now();
      accessibleSkills = await filterAccessibleSkills(identity, snapshot.skills, "discover");
      if (work) work.skillDiscovery = { root, snapshot };
      skillsSpan?.end({ status: "ok", reasonCode: "allowed", attrs: {
        skill_count: snapshot.skills.length,
        cache_hit: skillMetrics.directories === 0 && skillMetrics.joins === 0,
        ...skillMetrics,
        acl_filter: performance.now() - aclStart
      } });
    } catch {
      if (work) work.skillDiscoveryFailed = true;
      skillsSpan?.end({ status: "error", reasonCode: "upstream_error", attrs: skillMetrics });
    }
    throwIfInstructionsWorkAborted(work);

    if (!catalog.connections.length && !catalog.sources.length && !accessibleSkills.length &&
        !hasStarterPromptAccess(visibleTools)) return fallback();
    const catalogTool = visibleTools.has("lucy_catalog")
      ? "`lucy_catalog`"
      : visibleTools.has("kx_catalog")
        ? "`kx_catalog`"
        : "the visible catalog tool";
    const sourceLines = catalog.sources.map(formatVisibleScopeSourceLine);
    const exampleLines = catalog.examples.map((example) => `- ${example}`);
    // REQ-0290 Wave A: role-aware starter section with its own soft budget derived from the
    // remaining handshake deadline (never steal the final reserve or push past the 1s line).
    let starterSection: string[] = [];
    if (hasStarterPromptAccess(visibleTools) || accessibleSkills.length > 0) {
      const reserveMs = 50;
      const remainingForStarter = work?.deadlineMonoMs !== undefined
        ? work.deadlineMonoMs - questionBudget.monoNow() - reserveMs
        : undefined;
      const configuredBudget = starterQuestionsTestHooks.instructionsBudgetMs ?? STARTER_INSTRUCTIONS_BUDGET_MS;
      const starterBudget = remainingForStarter === undefined
        ? configuredBudget
        : Math.min(configuredBudget, remainingForStarter);
      if (starterBudget > 0) {
        const starterStart = performance.now();
        try {
          const starter = await buildStarterQuestionsWithDeadline(
            identity,
            {
              catalog,
              accessibleSkills,
              visibleTools,
              signal: work?.signal
            },
            starterBudget
          );
          // null on timeout/failure: keep full role-aware instructions without the starter section.
          if (starter) starterSection = renderStarterInstructionsSection(starter);
        } catch (err) {
          if (work?.signal.aborted) throw err;
          starterSection = [];
        } finally {
          if (work) work.timings.starter_ms = Math.round((performance.now() - starterStart) * 10) / 10;
        }
      }
    }
    const skillLines = accessibleSkills.map((skill) => (
      `- [${skill.name}] (${skill.uri}): ${skill.title} - ${skill.description}`
    ));
    const skillSection = skillLines.length > 0
      ? [
          "",
          "## Governed Domain Skills (SOPs)",
          "",
          "When analyzing specific business domains, prefer fetching governed SOPs via MCP Resources (`lucy-skill://<domain>/<name>`) or `lucy_skill_read`:",
          ...skillLines
        ]
      : [];
    return [
      "# MCP Gateway Data QA Runtime Instructions",
      "",
      ...staticCoreRuleLines({
        catalogTool,
        questionReportingLines: questionReportingLinesFor(visibleTools, hideBegin),
        budgetExhaustedLine: budgetExhaustedLineFor(visibleTools, hideBegin)
      }),
      `- Visible Scope below is captured at MCP initialize; call ${catalogTool} before routing if sources may have changed since this session started.`,
      ...skillSection,
      "",
      "## Visible Scope",
      "",
      `Connections: ${catalog.connections.join(", ") || "(none)"}`,
      "",
      "Sources:",
      ...(sourceLines.length > 0 ? sourceLines : ["- (none)"]),
      "",
      "## Query Examples",
      "",
      ...(exampleLines.length > 0 ? exampleLines : ["- Use the visible catalog and `lucy_read_source` to inspect the source before querying."]),
      ...(starterSection.length > 0 ? ["", ...starterSection] : [])
    ].join("\n");
  } catch (err) {
    // 已取消的工作不得悄悄回落成 md 文本再被当作成功结果。
    if (work?.signal.aborted) throw err;
    return fallback();
  }
}

const INSTRUCTION_TOOL_NAME_RE = /\b(?:lucy_[a-z0-9_]+|data_[a-z0-9_]+|gov_[a-z0-9_]+|obs_[a-z0-9_]+|skill_[a-z0-9_]+|self_[a-z0-9_]+|metric_search|metric_get|wiki_search|wiki_read|wiki_get|connection_list|kx_catalog|sl_read_source|sl_query|sl_validate)\b/g;

/** REQ-0260 SC-04 + REQ-0252 §5.2: instructions may name only tools present in this session's tools/list (derived per profile). */
export function filterInstructionToolReferences(
  text: string,
  visibleTools: ReadonlySet<string>,
  profile: ToolProfile = "canonical"
): string {
  return text.replace(INSTRUCTION_TOOL_NAME_RE, (name) => {
    const sessionName = formatToolNameForSession(name, profile);
    if (visibleTools.has(sessionName)) return sessionName;
    if (visibleTools.has(name)) return formatToolNameForSession(name, profile);
    return "a tool listed in tools/list";
  });
}

export async function sessionListedToolNames(
  identity: Identity,
  sessionId?: string | null,
  profile: ToolProfile = "canonical"
): Promise<Set<string>> {
  const rawVisible = new Set(await allowedToolNames(identity).catch(() => [] as string[]));
  const beginVisibility = await resolveBeginListVisibility(identity, sessionId, undefined).catch(() => ({ hideBegin: true, canRegister: false }));
  if (beginVisibility.hideBegin) rawVisible.delete(BEGIN_QUESTION_TOOL);
  if (beginVisibility.canRegister) rawVisible.add(BEGIN_QUESTION_TOOL);
  if (budgetEscapeToolReachable(rawVisible)) rawVisible.add("lucy_continue_question");
  if (profile === "legacy") return rawVisible;
  const projected = new Set<string>();
  for (const name of rawVisible) {
    projected.add(formatToolNameForSession(name, "canonical"));
  }
  return projected;
}

export function databaseQueryGuide(visible: ReadonlySet<string>, profile: ToolProfile): string {
  if (profile !== "canonical" || !visible.has("data_query_run")) return "";
  // Freshness alone can expose data_schema_get, so schema visibility is
  // insufficient to recommend a definition read.
  return "\n数据库查询使用已授权定义中的完整名称。measures 使用 source.measure，segments 使用 source.segment，order_by 同样使用完整的 source.measure 或已选 source.dimension（或临时聚合显式声明的 name），勿写未声明的度量短名；用户未要求排序时可不传 order_by。"
    + "即使定义里只列出分段短名，也要在每个分段前加上所属来源和点号。跨表和追问时保留筛选条件及关联路径。";
}

/**
 * REQ-0179 — Current Identity projection for this handshake.
 * Reads the committed in-process policy snapshot synchronously (no disk scan, no
 * dynamic-work slot); falls back to the authenticated userId so a legitimate
 * handshake is never broken by identity formatting.
 */
function currentIdentityForHandshake(identity: Identity): CurrentIdentityProjection {
  return getCommittedCurrentIdentity(identity.userId) ?? fallbackCurrentIdentity(identity.userId);
}

function injectCurrentIdentityIfEnabled(identity: Identity, text: string): string {
  if (!instructionsInjectionEnabled() || !text) return text;
  return injectCurrentIdentitySection(text, currentIdentityForHandshake(identity));
}

async function instructionsForSession(
  identity: Identity,
  sessionId: string | null | undefined,
  text: string | undefined,
  profile: ToolProfile = "canonical"
): Promise<string | undefined> {
  if (!text) return text;
  const visible = await sessionListedToolNames(identity, sessionId, profile);
  // Keep the REQ-0179 snapshot stable. Only recommend a live check when the session can perform it.
  const recheckGuide = visible.has(SELF_IDENTITY_GET_TOOL)
    ? "\n\n## Live identity verification\n普通身份问题按 Current Identity 回答并注明连接时点。"
      + "用户明确要求重新确认当前 Agent、角色或权限，或询问当前凭据、签发和到期信息时，"
      + `调用一次 ${SELF_IDENTITY_GET_TOOL}（空参数），按 as_of 注明核对时点。握手快照不能代替复核。`
      + "复核失败时说明无法确认。普通问数无需自查。"
    : "";
  const filtered = filterInstructionToolReferences(
    text + databaseQueryGuide(visible, profile) + recheckGuide, visible, profile
  );
  // REQ-0179: identity injection MUST run after tool-name filtering, otherwise role
  // ids like `lucy_admin` / `data_sales` would be rewritten as unlisted tool names.
  return injectCurrentIdentityIfEnabled(identity, filtered);
}

function instructionsInjectionEnabled(): boolean {
  return process.env.LUCY_ENABLE_INSTRUCTIONS_INJECTION !== "false";
}

function decodeSseMessages(body: string): unknown[] {
  const messages: unknown[] = [];
  for (const line of body.split(/\r?\n/)) {
    if (!line.startsWith("data: ")) continue;
    try {
      messages.push(JSON.parse(line.slice("data: ".length)));
    } catch {
      // skip malformed SSE data lines
    }
  }
  return messages;
}

/**
 * Pick the JSON-RPC *response* frame from a buffered SSE body.
 * Cursor / Claude Code Streamable HTTP clients often send progressToken;
 * KTX may emit notifications/progress before the id-matched result. Taking the
 * first `data:` line rewrites progress as the final response and clients wait
 * forever for an id-matched frame → MCP -32001 Request timed out.
 */
function decodeSseJsonRpcResponse(body: string, requestId?: string | number): unknown | undefined {
  const messages = decodeSseMessages(body);
  const responses = messages.filter((msg) => {
    if (!msg || typeof msg !== "object" || Array.isArray(msg)) return false;
    const record = msg as Record<string, unknown>;
    return "id" in record && ("result" in record || "error" in record);
  });
  if (requestId !== undefined) {
    const matched = responses.find((msg) => (msg as Record<string, unknown>).id === requestId);
    if (matched) return matched;
  }
  return responses.length > 0 ? responses[responses.length - 1] : undefined;
}

function decodeSseMessage(body: string, requestId?: string | number): unknown | undefined {
  return decodeSseJsonRpcResponse(body, requestId) ?? decodeSseMessages(body).at(-1);
}

/** Headers for a fully-buffered application/json MCP response.
 * Do not inherit KTX SSE framing headers — Streamable HTTP clients may hang
 * on finite SSE bodies. Keep mcp-session-id / protocol version for session affinity. */
function bufferedJsonHeaders(upstream: IncomingMessage): Record<string, string | string[] | number> {
  const headers: Record<string, string | string[] | number> = {
    "content-type": "application/json",
    "cache-control": "no-store"
  };
  const sessionId = upstream.headers["mcp-session-id"];
  const protocolVersion = upstream.headers["mcp-protocol-version"];
  if (sessionId !== undefined) headers["mcp-session-id"] = sessionId;
  if (protocolVersion !== undefined) headers["mcp-protocol-version"] = protocolVersion;
  return headers;
}

function passthroughBodyHeaders(upstream: IncomingMessage): Record<string, string | string[] | number> {
  const headers: Record<string, string | string[] | number> = {};
  for (const [k, v] of Object.entries(upstream.headers)) {
    const lower = k.toLowerCase();
    if (v !== undefined && lower !== "content-length" && lower !== "transfer-encoding" && lower !== "content-type") headers[k] = v;
  }
  headers["content-type"] = upstream.headers["content-type"] ?? "application/json";
  return headers;
}

/**
 * L25-16 — 控制面拒绝码中「**效果未发生**」的集合。
 *
 * 这些拒绝都发生在任何正式效果（文件写 / 幂等终态）之前，审计里必须记
 * `notExecuted` 而不是 `failed`——否则「授权通过但没写成」会被误读成「执行失败」。
 */
const OPS_NO_EFFECT_DENIAL_CODES = new Set<string>([
  "tool_not_control_plane",
  "ops_agent_disabled",
  "ops_idempotency_key_required",
  "ops_plan_id_required",
  "ops_confirm_digest_required",
  "ops_grant_unmatched",
  // REQ-0228 A1：只读探针的拒绝／不可用从不产生效果。
  "ops_not_granted",
  "invalid_arguments",
  "control_plane_unavailable",
  "ops_owner_delegation_required",
  "ops_target_unresolvable",
  "ops_plan_not_found",
  "ops_plan_expired",
  "ops_plan_digest_mismatch",
  "ops_plan_actor_mismatch",
  "ops_plan_tool_mismatch",
  "ops_confirm_digest_mismatch",
  "ops_plan_blocked",
  "ops_plan_target_set_mismatch",
  "ops_plan_param_target_mismatch",
  "ops_group_subset_incomplete",
  "ops_idempotency_conflict",
  "ops_idempotency_actor_mismatch",
  "ops_operation_recovery_required",
  "ops_operation_pending_activation",
  "ops_operation_in_flight",
  "ops_operation_scope_mismatch",
  "ops_state_corrupt",
  "ops_claim_failed",
  // REQ-0264 — Schema Manifest 追加（P1-90）写前拒绝码。
  "INVALID_SCHEMA_APPEND_BODY",
  "SCHEMA_MANIFEST_NOT_FOUND",
  "AMBIGUOUS_SCHEMA",
  "TABLE_ALREADY_EXISTS",
  "TABLE_NAME_MISMATCH",
  "OVERLAY_ONLY_KEY",
  "SCHEMA_APPEND_UNKNOWN_KEY",
  "YAML_PARSE_ERROR",
  "SOURCE_NOT_FOUND",
  // REQ-0264 F-05 — 同连接跨 Schema 短表名冲突写前拒绝（source_ambiguous）。
  "source_ambiguous",
  // REQ-0264 — 控制面写前拒绝码（权威契约 / 外部修改 / 单表语义只读）。
  "ops_external_modification_detected",
  "ops_authority_contract_unsupported",
  "ops_semantic_target_not_found",
  "ops_invalid_view",
  "ops_invalid_pagination",
  "ops_candidate_too_large",
  "ops_yaml_parse_error"
]);

function isOpsNoEffectDenialCode(code: string): boolean {
  return OPS_NO_EFFECT_DENIAL_CODES.has(code) || code.startsWith("ops_not_granted:");
}

type SemanticReadWaitContext = {
  ingressId: string;
  ingressMonoMs: number;
  fixedInitialWaitDeadlineMonoMs: number;
  waitDeadlineMonoMs: number;
  budgetDeadlineMonoMs?: number;
  signal: AbortSignal;
  waited: boolean;
  budgetCurrent?: () => boolean;
  inFlightContinuation?: () => boolean;
  close(): void;
};

function createSemanticReadWaitContext(
  req: IncomingMessage, res: ServerResponse, ingressId: string
): SemanticReadWaitContext {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  const ingressMonoMs = questionBudget.monoNow();
  const context: SemanticReadWaitContext = {
    ingressId, ingressMonoMs, fixedInitialWaitDeadlineMonoMs: ingressMonoMs + 20_000,
    waitDeadlineMonoMs: ingressMonoMs + 20_000,
    signal: controller.signal, waited: false,
    close() {
      req.off("aborted", cancel); offResponseCleanup(res, cancel); req.socket?.off("timeout", cancel);
    }
  };
  req.once("aborted", cancel); onResponseCleanup(res, cancel); req.socket?.on("timeout", cancel);
  // req.close/destroyed also describe a normally consumed request body.
  if (req.aborted || res.destroyed || res.writableEnded) cancel();
  return context;
}

function tightenSemanticReadBudget(
  context: SemanticReadWaitContext, ticket: BudgetTicket, state: BudgetState | null,
  mode = questionBudgetWallMode(), wallNow = Date.now(), monoNow = questionBudget.monoNow()
): void {
  context.budgetDeadlineMonoMs = Math.min(context.budgetDeadlineMonoMs ?? Infinity,
    ticket.startMonoMs + QUESTION_BUDGET_ABS_EXEC_MS);
  if (mode === "elapsed" && state) {
    context.budgetDeadlineMonoMs = Math.min(context.budgetDeadlineMonoMs,
      monoNow + Math.max(0, state.startedAt + QUESTION_BUDGET_MAX_WALL_MS - wallNow));
  }
  context.waitDeadlineMonoMs = Math.min(context.waitDeadlineMonoMs, context.budgetDeadlineMonoMs);
  const matches = (value: BudgetState | null) => Boolean(value && !value.processUnavailable
    && !value.commitUnverified && (value.round ?? 0) === ticket.round && (value.windowId ?? 0) === ticket.windowId);
  const initialValid = matches(state);
  context.budgetCurrent = () => initialValid && !ticket.settled
    && matches(questionBudget.snapshotScope(ticket.scopeKey));
  // SC-12: a concurrent continuation archives the preceding window. An
  // already admitted call still settles there, even across a KTX handshake.
  // Never carry semantic waiters or a ticket from another question forward.
  context.inFlightContinuation = () => {
    if (!initialValid || context.waited || ticket.settled) return false;
    const current = questionBudget.snapshotScope(ticket.scopeKey);
    return Boolean(current && !current.processUnavailable && !current.commitUnverified
      && (current.round ?? 0) === ticket.round && (current.windowId ?? 0) > ticket.windowId
      && (current.inflight ?? 0) > 0
      && Object.hasOwn(current.archivedBusyMsByWindow ?? {}, `${ticket.round}:${ticket.windowId}`));
  };
}

async function awaitSemanticReadRecovery(
  projectRoot: string, hints: readonly string[], context: SemanticReadWaitContext, rpcId: string | number
): Promise<SemanticRecoveryReadBlock | null> {
  const initial = await semanticRecoveryReadState(projectRoot, hints);
  if (!initial.block) return null;
  const interrupted = (): string | null => {
    if (context.signal.aborted) return "cancelled";
    if (["DRAINING", "STOPPING", "STOPPED"].includes(getProcessLifecyclePhase())) return "term";
    if (currentBarrierHandle() && !currentBarrierHandle()!.isCurrent()) return "authorization_revoked";
    if (questionBudget.monoNow() >= context.waitDeadlineMonoMs || context.budgetCurrent?.() === false) return "timeout";
    return null;
  };
  const stages = matchedActivePublishWriteStages(projectRoot, initial.journals);
  if (!stages) {
    // The filesystem snapshot may precede the owner's real completion while
    // this continuation follows it. This does not grant unknown owners any
    // waiting eligibility: only a fresh authoritative guard can reopen reads.
    if (interrupted()) return initial.block;
    const current = await semanticRecoveryReadState(projectRoot, hints);
    if (interrupted()) return initial.block;
    if (!current.block) context.waited = true; // Revalidate the content transition.
    return current.block;
  }
  context.waited = true;
  const emit = (event: string, endOutcome?: string) => console.info("[lucy-semantic-write]", JSON.stringify({
    event, ingressOperationId: context.ingressId, rpcId,
    owners: stages.map((stage) => ({ holderOperationId: stage.holder.operationId, journalId: stage.journalId, releaseId: stage.releaseId })),
    ingressMonoMs: context.ingressMonoMs,
    fixedInitialWaitDeadlineMonoMs: context.fixedInitialWaitDeadlineMonoMs,
    waitDeadlineMonoMs: context.waitDeadlineMonoMs, atMs: Date.now(), monoMs: questionBudget.monoNow(),
    ...(endOutcome ? { endOutcome } : {})
  }));
  emit("read_wait_begin");
  let outcomes: string[] | undefined;
  void Promise.all(stages.map((stage) => stage.settled)).then((value) => { outcomes = value; });
  for (;;) {
    const cause = interrupted();
    if (cause) { emit("read_wait_end", cause); return initial.block; }
    if (outcomes) {
      if (outcomes.some((outcome) => outcome !== "files_saved")) {
        emit("read_wait_end", "blocked"); return initial.block;
      }
      const checked = await semanticRecoveryReadState(projectRoot, hints);
      const lateCause = interrupted();
      emit("read_wait_end", lateCause ?? (checked.block ? "blocked" : "owner_settled"));
      return lateCause ? initial.block : checked.block;
    }
    if (stages.some((stage) => !stage.isCurrent())) {
      emit("read_wait_end", "blocked"); return initial.block;
    }
    // Bounded asynchronous cancellation/TERM observation; never owns the writer.
    await new Promise<void>((resolve) => setTimeout(resolve,
      Math.max(1, Math.min(20, context.waitDeadlineMonoMs - questionBudget.monoNow()))));
  }
}

async function readSemanticRecoveryDenial(
  toolArgs: unknown, context?: SemanticReadWaitContext, rpcId: string | number = "",
  revalidate?: () => Promise<{ code: string; message: string } | null>
): Promise<{ code: string; message: string } | null> {
  const priorityDenial = (): { code: string; message: string } | null => {
    const barrier = currentBarrierHandle();
    if (barrier) {
      const admission = barrier.sendAdmission();
      if (admission === "revoke") {
        return { code: "authorization_revoked", message: "Access denied: authorization_revoked" };
      }
      if (admission === "unverified") {
        return { code: "policy_scope_unverified", message: "Access denied: policy_scope_unverified" };
      }
    }
    if (["DRAINING", "STOPPING", "STOPPED"].includes(getProcessLifecyclePhase())) {
      return { code: SERVICE_DRAINING, message: SERVICE_DRAINING_MESSAGE };
    }
    return null;
  };
  try {
    const projectRoot = await resolveProjectRoot();
    const hints = semanticReadHintsFromArgs(toolArgs);
    const block = context ? await awaitSemanticReadRecovery(projectRoot, hints, context, rpcId)
      : (await semanticRecoveryReadState(projectRoot, hints)).block;
    // A normal semantic wait cannot mask a higher-priority irreversible drain
    // or a committed revocation. The existing response barrier owns the 403.
    const priority = priorityDenial();
    if (priority) return priority;
    if (block || !context?.waited) return block;
    const validated = revalidate ? await revalidate() : null;
    return priorityDenial() ?? validated;
  } catch (error) {
    const priority = priorityDenial();
    if (priority) return priority;
    if (error instanceof AuthorizationRevokedError) {
      return { code: "authorization_revoked", message: "Access denied: authorization_revoked" };
    }
    return {
      code: "semantic_recovery_unreadable",
      message: "语义恢复日志无法读取，涉及资产的读取和查询已关闭。"
    };
  }
}

/** Private component seams; no route or product API is added. */
export const __semanticReadWaitTest = {
  createContext: createSemanticReadWaitContext,
  tightenBudget: tightenSemanticReadBudget,
  awaitRecovery: awaitSemanticReadRecovery
};

/* ------------------------------------------------------------------ *
 * REQ-0259 —— 失败反馈接线（main proxy）
 *
 * 反馈对象、中文可见文案与上游清洗全部由纯模块 `inquiry-feedback.ts`
 * 生成（单一事实来源）。本文件只负责三件事：
 *  1. 在既有失败序列化点把**生产者自产的可信理由码**交给反馈模块；
 *  2. 把反馈模块生成的结果放回**本地生产者自己构造**的信封，使既有
 *     机器字段（JSON-RPC 数字码／id／isError、recovery／next_step／续查
 *     凭据、已授权修复参数、审计字段）逐字保留，不被反馈白名单裁剪；
 *  3. 上游原文路径（origin=upstream）直接采用反馈模块的清洗结果。
 * ------------------------------------------------------------------ */

type FailureBodyOptions = {
  /**
   * 载荷形状无法自动识别为失败时显式按失败处理。
   * 例：预算硬停止的 result 没有 isError，但确实是语义失败。
   */
  assumeFailure?: boolean;
  /**
   * 生产者自建的**可信公开模板**（含机器理由码与修复指引）。
   * 反馈模块按固定模板替换可见文本；本选项把可信模板保留为前缀，
   * 中文三段（原因／影响／下一步）追加在其后 —— 不回显任何不可信原文。
   */
  visiblePrefix?: string;
};

/** JSON-RPC 承载节点：`result` 优先，其次 `error`。 */
function failureCarrierKey(envelope: unknown): "result" | "error" | undefined {
  if (!isPlainRecord(envelope)) return undefined;
  if (isPlainRecord(envelope.result)) return "result";
  if (isPlainRecord(envelope.error)) return "error";
  return undefined;
}

/**
 * 组合可见文本内容。
 *
 * - 本地**机器载荷**（JSON 文本）：反馈模块的清洗结果 + 生产者原键 ——
 *   已授权修复字段（如 `budgetAutoEscape`）不得因为反馈白名单而丢失；
 * - 其它文本：保留生产者自建的**可信公开模板**为前缀（机器理由码、修复指引），
 *   反馈模块生成的中文三段（原因／影响／下一步）紧随其后；
 * - 不可信原文由反馈模块的固定模板整体替换，绝不追加。
 */
function composeVisibleContent(
  originalContent: unknown,
  renderedContent: unknown,
  visiblePrefix?: string
): unknown {
  if (!Array.isArray(renderedContent)) return renderedContent;
  const originalItems = Array.isArray(originalContent) ? originalContent : [];
  let applied = false;
  return renderedContent.map((item, index) => {
    if (applied || !isPlainRecord(item) || item.type !== "text" || typeof item.text !== "string") return item;
    applied = true;
    const originalItem = originalItems[index];
    const originalText = isPlainRecord(originalItem) && typeof originalItem.text === "string"
      ? originalItem.text
      : undefined;
    if (originalText) {
      const originalPayload = parseJsonObject(originalText);
      const renderedPayload = parseJsonObject(item.text);
      if (originalPayload) {
        return { ...item, text: JSON.stringify({ ...originalPayload, ...(renderedPayload ?? { message: item.text }) }) };
      }
    }
    if (!visiblePrefix) return item;
    if (item.text.trim().startsWith("{")) return item;
    return { ...item, text: `${visiblePrefix}\n${item.text}` };
  });
}

/** 解析 JSON 对象文本；不是对象时返回 undefined。 */
function parseJsonObject(text: string): Record<string, unknown> | undefined {
  const trimmed = text.trim();
  if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) return undefined;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    return isPlainRecord(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/**
 * 把反馈模块生成的结果放回**本地生产者自己构造**的信封。
 *
 * 只搬运两样东西：承载节点的中文可见文本与唯一一份 `feedback` 对象；
 * 其余机器字段一律沿用生产者原值（含反馈白名单之外的已授权修复参数，
 * 例如 ACL 拒绝的 `nextTools`）。失败信封不附带全量连接清单与全量 source 清单，
 * 以免无关全量列表造成上下文膨胀；与当前错误相关的定位字段（如 `usableTargets`、
 * `requiredFilterColumns`、`repair`、`examples`）仍保留。
 */
const FULL_SCOPE_LIST_KEYS: ReadonlySet<string> = new Set([
  "connections",
  "sources",
  "allowedConnections",
  "allowedSources"
]);

function stripFullScopeLists(data: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(data)) {
    if (FULL_SCOPE_LIST_KEYS.has(key)) continue;
    out[key] = data[key];
  }
  return out;
}

function mergeRenderedFailure(original: unknown, rendered: unknown, visiblePrefix?: string): unknown {
  if (!isPlainRecord(original) || !isPlainRecord(rendered)) return rendered;
  const carrierKey = failureCarrierKey(original);
  if (!carrierKey) {
    // 非 JSON-RPC 形状（准入拒绝／代理内部错误）：顶层 feedback，保留 error/detail/ok 形状。
    const merged: Record<string, unknown> = { ...original };
    if (isPlainRecord(original.error) && isPlainRecord(rendered.error)) {
      merged.error = { ...original.error, message: rendered.error.message };
    } else if (typeof original.error === "string" && typeof rendered.error === "string") {
      merged.error = rendered.error;
    }
    if (typeof original.detail === "string" && typeof rendered.detail === "string") {
      merged.detail = original.detail;
    }
    if (rendered.feedback !== undefined) merged.feedback = rendered.feedback;
    return merged;
  }
  const originalCarrier = original[carrierKey];
  const renderedCarrier = rendered[carrierKey];
  if (!isPlainRecord(originalCarrier) || !isPlainRecord(renderedCarrier)) return rendered;
  const mergedCarrier: Record<string, unknown> = { ...originalCarrier };
  if (renderedCarrier.content !== undefined) {
    mergedCarrier.content = composeVisibleContent(originalCarrier.content, renderedCarrier.content, visiblePrefix);
  }
  if (typeof originalCarrier.message === "string" && typeof renderedCarrier.message === "string") {
    mergedCarrier.message = renderedCarrier.message;
  }
  const originalData = originalCarrier.data;
  const renderedData = renderedCarrier.data;
  if (isPlainRecord(renderedData) && "feedback" in renderedData) {
    const feedback = renderedData.feedback;
    if (isPlainRecord(originalData)) mergedCarrier.data = { ...stripFullScopeLists(originalData), feedback };
    else if (originalData === undefined) mergedCarrier.data = { feedback };
    else {
      // `data` 已被非对象占用：原样保留，`feedback` 落在承载节点平级。
      mergedCarrier.data = originalData;
      mergedCarrier.feedback = feedback;
    }
  } else if (renderedCarrier.feedback !== undefined) {
    mergedCarrier.feedback = renderedCarrier.feedback;
  }
  return { ...original, [carrierKey]: mergedCarrier };
}

/**
 * 把反馈模块的生成结果并入失败信封（返回对象形态）。
 *
 * 成功载荷原样透传（不重排、不重解析）；失败载荷由反馈模块生成中文解释与
 * 唯一一份 `feedback`，再按 origin 决定是否采用反馈模块的清洗结果。
 */
function applyFailureFeedback(
  envelope: unknown,
  context: InquiryFeedbackContext,
  options?: FailureBodyOptions
): unknown {
  if (!options?.assumeFailure && !isFailurePayload(envelope)) return envelope;
  const renderedText = stringifyInquiryResponse(envelope, context, options);
  let rendered: unknown;
  try {
    rendered = JSON.parse(renderedText);
  } catch {
    // 反馈模块自身已保证兜底；这里再兜一层，绝不回显原始异常。
    return renderedText;
  }
  return context.origin === "upstream" ? rendered : mergeRenderedFailure(envelope, rendered, options?.visiblePrefix);
}

/** 失败信封的最终序列化入口（返回字符串）。 */
function renderFailureBody(
  envelope: unknown,
  context: InquiryFeedbackContext,
  options?: FailureBodyOptions
): string {
  try {
    const merged = applyFailureFeedback(envelope, context, options);
    return typeof merged === "string" ? merged : JSON.stringify(merged);
  } catch {
    return stringifyInquiryResponse(envelope, context, options);
  }
}

/**
 * 上游失败信封的**最终定稿**（在 withRecovery 之后调用）。
 *
 * 上游失败的理由码由本地分类给出（上游原文只进审计），因此按本地 origin 投影；
 * 恢复字段用最终权威值，保证反馈文案与 `recovery` / `executionStatus` 一致。
 */
function reFinalizeUpstreamFailure(
  body: string,
  reason: string,
  recovery: unknown,
  traceId?: string
): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return body;
  }
  const recoveryRecord = isPlainRecord(recovery) ? recovery : undefined;
  const merged = applyFailureFeedback(parsed, {
    origin: "local",
    reason,
    category: "availability",
    recovery: recoveryRecord,
    traceId: recoveryRecord?.traceId ?? traceId
  });
  return typeof merged === "string" ? merged : JSON.stringify(merged);
}

/**
 * REQ-0259 —— `tools/call` 上游失败内容的投影。
 *
 * 只有真正失败（JSON-RPC `error` 信封或 `result.isError`）才投影，成功内容
 * 原样透传。上游原文不可信，按 origin=upstream 清洗：可见文本换成固定中文
 * 模板，只保留安全码与机器字段，绝不回显上游 SQL／堆栈／路径。
 */
function projectUpstreamToolFailure(body: string, requestId: string | number, assumeFailure = false): string | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return renderFailureBody({ jsonrpc: "2.0", id: requestId, error: {
      code: -32603, message: "upstream_protocol_error", data: { reason: "upstream_protocol_error" }
    } }, { origin: "local", reason: "upstream_protocol_error", category: "unknown" });
  }
  if (!isPlainRecord(parsed)) return renderFailureBody({ jsonrpc: "2.0", id: requestId,
    error: { code: -32603, message: "upstream_protocol_error" }
  }, { origin: "local", category: "unknown" });
  const failed = isPlainRecord(parsed.error)
    || (isPlainRecord(parsed.result) && parsed.result.isError === true);
  if (!failed && !assumeFailure) return undefined;
  // 上游正文不可信，但 `data.reason` 里的**能力边界码**是 Lucy 已声明的精确
  // 允许列表（例如 detail_take_all_unsupported）。把它交给反馈模块做窄映射；
  // 授权/输入/治理类 reason 仍会在 resolveCategory 中降级 unknown。
  const carrier = isPlainRecord(parsed.result)
    ? parsed.result
    : isPlainRecord(parsed.error)
      ? parsed.error
      : undefined;
  const upstreamReason =
    carrier && isPlainRecord(carrier.data) && typeof carrier.data.reason === "string"
      ? carrier.data.reason
      : undefined;
  return renderFailureBody(
    parsed,
    { origin: "upstream", ...(upstreamReason ? { reason: upstreamReason } : {}) },
    { assumeFailure }
  );
}

/** Only producer-owned stable reason classes enter public diagnostics. */
export function publicFailureCode(reason: string): string {
  const code = reason.split(":", 1)[0];
  return /^[A-Za-z0-9_-]{1,80}$/.test(code) ? code : "unknown";
}

/** Finalize an already bounded/decoded reply before its original send gate. */
function finalizeDecodedFailure(
  body: string,
  context: InquiryFeedbackContext = { origin: "upstream" },
  trustedRecovery?: DetailRecovery,
  trustedRetryable?: boolean,
  dialectMeta = false,
  assumeFailure = false
): string {
  let payload: unknown;
  try { payload = JSON.parse(body); } catch { return body; }
  if (!isPlainRecord(payload)) return body;
  if (!assumeFailure && !isPlainRecord(payload.error) && !(isPlainRecord(payload.result) && payload.result.isError === true)) return body;
  // 上游正文不可信，但 `data.reason` 的能力边界码是精确允许列表；
  // 只有调用方尚未给出 reason 时才补入，避免覆盖本地可信判定。
  const reasonCarrier = isPlainRecord(payload.result)
    ? payload.result
    : isPlainRecord(payload.error)
      ? payload.error
      : undefined;
  const upstreamReason =
    !context.reason && reasonCarrier && isPlainRecord(reasonCarrier.data) &&
      typeof reasonCarrier.data.reason === "string"
      ? reasonCarrier.data.reason
      : undefined;
  const effectiveContext: InquiryFeedbackContext = upstreamReason
    ? { ...context, reason: upstreamReason }
    : context;
  const projected = renderFailureBody(payload, {
    ...effectiveContext,
    ...(trustedRecovery ? { recovery: trustedRecovery, traceId: trustedRecovery.traceId } : {}),
    ...(trustedRetryable !== undefined ? { retryable: trustedRetryable } : {})
  }, { assumeFailure });
  if (context.origin === "local") return projected;
  // Raw upstream recovery is not authority. Reattach only Lucy-owned guidance.
  let finalBody = trustedRecovery ? withRecovery(projected, trustedRecovery) : projected;
  if (trustedRetryable !== undefined || (dialectMeta && trustedRecovery)) {
    const safe = JSON.parse(finalBody) as Record<string, unknown>;
    const carrier = isPlainRecord(safe.result) ? safe.result : isPlainRecord(safe.error) ? safe.error : undefined;
    if (carrier) {
      if (isPlainRecord(carrier.data) && trustedRetryable !== undefined) carrier.data.retryable = trustedRetryable;
      if (dialectMeta && trustedRecovery) {
        if (isPlainRecord(carrier.data)) carrier.data.ok = false;
        safe._meta = { lucy: { retryable: trustedRetryable,
          ...(trustedRecovery.hint ? { recovery: { hint: trustedRecovery.hint } } : {})
        } };
      }
    }
    finalBody = JSON.stringify(safe);
  }
  if (effectiveContext.category !== undefined) {
    // Refine only after raw upstream bytes have been scrubbed; this context is Lucy-owned.
    return renderFailureBody(JSON.parse(finalBody), {
      ...effectiveContext, origin: "local",
      ...(trustedRecovery ? { recovery: trustedRecovery, traceId: trustedRecovery.traceId } : {}),
      ...(trustedRetryable !== undefined ? { retryable: trustedRetryable } : {})
    });
  }
  return finalBody;
}

function jsonRpcToolResult(
  requestId: string | number,
  text: string,
  options: { isError?: boolean; feedback?: InquiryFeedbackContext; assumeFailure?: boolean } = {}
): string {
  const envelope = {
    jsonrpc: "2.0",
    id: requestId,
    result: {
      ...(options.isError ? { isError: true } : {}),
      ...(options.isError && options.feedback?.origin === "local" &&
        (text === CONTEXT_NOT_AVAILABLE || text === CONTEXT_ROLE_REQUIRED)
        ? { data: { reason: text } } : {}),
      content: [{ type: "text", text }]
    }
  };
  if (!options.feedback && !options.isError && !options.assumeFailure) return JSON.stringify(envelope);
  return renderFailureBody(envelope, options.feedback ?? { origin: "local" }, { assumeFailure: options.assumeFailure });
}

/**
 * Hive bridge 的响应类型（由 `resolveAndMaybeServeHiveTool` 推导，避免与
 * `server/hive/**` 的定义漂移）。
 */
type HiveServeResponse = Extract<
  Awaited<ReturnType<typeof resolveAndMaybeServeHiveTool>>,
  { action: "serve_hive" }
>["response"];

/**
 * Hive bridge 响应 → 可审计的 payload。
 *
 * `HiveMcpBridgeResponse` 有两个分支：`handled:true`（带 `payload`）与
 * `handled:false`（`missing_compiled_sql`，**没有** payload）。后者在编译
 * SQL 为空时真的会返回（`handleHiveMcpTool`），直接读 `.payload` 得到
 * `undefined`，下一行 `payload.ok` 就会抛 TypeError —— 所以这里收窄成与
 * `error` 分支一致的失败 payload。
 */
function hiveBridgePayload(response: HiveServeResponse): Record<string, unknown> {
  if (response.handled) return response.payload;
  return {
    ok: false,
    reason: response.reason,
    detail: "Hive execution requires compiled SQL; none was produced for this call",
    jdbcInvokeCount: 0,
    dialect: "hive"
  };
}

type TargetStatementFact = {
  state: "sent" | "unknown" | "not_sent";
  sentAt?: string;
  reason?: string;
};

/**
 * REQ-0219 D6/D8 — Hive 目标语句 `ExecuteStatement` 的传输边界事实。
 * SQL 文本本身归 SQL 独立编码（步骤 3），这里只记目标／经由／发出／结果。
 */
function noteHiveTargetAttempt(
  target: TargetStatementFact | null | undefined,
  via: "direct" | "internal_route",
  fallbackReason?: string
): void {
  if (!target || target.state === "not_sent") {
    noteAuditAttempt({
      target: "Hive",
      via,
      result: "not_sent",
      reason: target?.reason ?? fallbackReason,
      upstream_not_called: true
    });
    return;
  }
  noteAuditAttempt({
    target: "Hive",
    via,
    ...(target.sentAt ? { sent_at: target.sentAt } : {}),
    // `unknown` = RPC 是否到达无法确定（网络／超时）；到达数据库由步骤 3 的 sql_sent 表达。
    result: target.state === "unknown" ? "unknown" : "sent",
    ...(target.reason ? { reason: target.reason } : {})
  });
}

/**
 * L25-10 execution wave — after Lucy ACL, divert Hive connections away from KTX.
 * Returns true when the response was already written.
 */
/** REQ-0137 §3.4.3 #3 — does the request carry controlled `measures[].expr`? */
function hiveArgsContainExprMeasure(args: unknown): boolean {
  if (!args || typeof args !== "object" || Array.isArray(args)) return false;
  const measures = (args as { measures?: unknown }).measures;
  if (!Array.isArray(measures)) return false;
  return measures.some(
    (item) =>
      item &&
      typeof item === "object" &&
      !Array.isArray(item) &&
      Object.prototype.hasOwnProperty.call(item, "expr") &&
      (item as { expr?: unknown }).expr !== undefined &&
      (item as { expr?: unknown }).expr !== null
  );
}

async function hiveQueryAuthority(
  identity: Identity,
  connectionId: string,
  tool: HiveExecutionTool,
  forcedFilters?: ForcedFiltersPayload,
  hiveArgs?: unknown
) {
  const result = await effectivePermissions(identity);
  if (!result.ok) return undefined;
  const filteredSources = new Set(forcedFilters?.or.flatMap((arm) => arm.and.map((leaf) =>
    leaf.field.slice(0, Math.max(0, leaf.field.indexOf(".")))
  )) ?? []);
  const physicalTables = result.permissions.capabilities
    .filter((entry) => entry.connectionId === connectionId
      && (entry.tool === tool || canonicalizeToolName(entry.tool) === canonicalizeToolName(tool) || (tool === "lucy_explain_query" && (entry.tool === "lucy_query" || entry.tool === "data_query_run")))
      && (tool === "lucy_read_source" || entry.rowGrant.kind === "all" || filteredSources.has(entry.sourceName)))
    .map((entry) => entry.physicalTable);
  if (physicalTables.length === 0) return undefined;
  // REQ-0137 §3.4.3 #3 — relax `predefinedMeasuresOnly` ONLY when the controlled
  // expr capability is enabled, Phase 0D is proven, and the request carries
  // `measures[].expr` that already passed the whitelist AST guard upstream
  // (normalizeHiveQueryArgs runs before the compiler bridge). Otherwise keep
  // the v0.43.0 fail-closed default.
  const flags = resolveRlsAnalyticalFlags();
  const allowControlledExpr =
    flags.exprEnabled && flags.phase0DProven && hiveArgsContainExprMeasure(hiveArgs);
  return { physicalTables, forcedFilters, predefinedMeasuresOnly: !allowControlledExpr };
}

async function maybeWriteHiveDivertedResponse(input: {
  identity: Identity;
  toolName: HiveExecutionTool;
  toolArgs: unknown;
  requestId: string | number;
  res: ServerResponse;
  start: number;
  requestMeta: Record<string, unknown>;
  argsSummary?: Record<string, unknown>;
  queryMeta: Record<string, unknown>;
  queryTables: string[];
  traceId: string;
  /** P0-4：改写前口径快照与门禁 pin 证据（仅 lucy_query 成功路径消费）。 */
  argsBeforeRewrite?: Record<string, unknown>;
  requestPinnedCaliber?: RequestPinnedCaliberEvidence;
  sourceSelection?: SourceSelectionDisclosure;
  forcedFilters?: unknown;
  rowPolicyScopedReadSource?: boolean;
  circuitPermit?: ConnectionCircuitPermit;
  /** REQ-0282 §3.4.2 — the request's coherent read-source snapshot. */
  readSourceBundle?: CoherentReadSourceBundle;
  /**
   * 审计写入回调 —— 由 `handlePost` 传入。
   *
   * traceId 只在 `rpcMethod === "tools/call"` 时补齐（Spec 173 v0.3 /
   * 2026-10-19 audit-trust），而 `rpcMethod` 只有 `handlePost` 知道；本函数
   * 在模块作用域，拿不到它，因此审计写入必须由调用方回调。
   */
  recordAuditEntry: (entry: Parameters<typeof writeLog>[0]) => void;
}): Promise<boolean> {
  const projectRoot = await resolveProjectRoot();
  const connectionId = firstConnectionIdFromArgs(input.toolArgs);
  const args =
    input.toolArgs && typeof input.toolArgs === "object" && !Array.isArray(input.toolArgs)
      ? (input.toolArgs as Record<string, unknown>)
      : {};
  // Strat-B DRAIN：Hive 分流亦计入上游语义在途，供 beginAdmissionDrain 有界排空。
  const trackHiveUpstream = requestWouldHitUpstreamSemanticExecution(input.toolName);
  if (trackHiveUpstream) trackUpstreamSemanticEnter();
  const diag = currentTraceContext()?.timeoutDiagnostics;
  try {
    if (diag) {
      diag.setRequestFingerprint(input.toolName, input.argsBeforeRewrite ?? args);
    }
  } catch { /* fail-open */ }
  const clientGone = new AbortController();
  const onClose = () => {
    if (!input.res.writableEnded) {
      try {
        if (diag) {
          diag.recordTrigger({ kind: "client_close", originLayer: "client", proven: true, detail: "http_response_closed_before_end", trustedDetail: true });
          diag.recordCancelEvent({ initiator: "client", transport: "abort_signal", state: "dispatched", detail: "hive_bridge_abort_signal", trustedDetail: true });
        }
      } catch { /* fail-open */ }
      clientGone.abort();
    }
  };
  onResponseCleanup(input.res, onClose);
  let decision: Awaited<ReturnType<typeof resolveAndMaybeServeHiveTool>>;
  try {
    decision = await resolveAndMaybeServeHiveTool({
      projectRoot,
      tool: input.toolName,
      connectionId,
      // REQ-0282 §3.4.2 — `lucy_read_source` Hive diversion uses the canonical
      // execution arguments; `argsBeforeRewrite` is diagnostics/audit only.
      args: input.toolName === "lucy_read_source" ? args : (input.argsBeforeRewrite ?? args),
      authorize: (id) =>
        hiveQueryAuthority(
          input.identity,
          id,
          input.toolName,
          input.forcedFilters as ForcedFiltersPayload | undefined,
          input.toolName === "lucy_read_source" ? args : (input.argsBeforeRewrite ?? args)
        ),
      beforeExecution: () => (currentBarrierHandle()?.sendAdmission() ?? "allow") === "allow",
      correlationId: typeof input.requestId === "string" ? input.requestId : String(input.requestId),
      maxRows: resolveQueryLimitPolicy(input.identity.workloadClass).maxLimit,
      signal: clientGone.signal
    });
  } finally {
    input.res.off("close", onClose);
    if (trackHiveUpstream) trackUpstreamSemanticLeave();
  }
  if (decision.action === "passthrough_ktx") return false;

  const hiveResult = "response" in decision
    ? (decision.response as { result?: { targetStatement?: TargetStatementFact } }).result
    : undefined;
  const payloadReason = "response" in decision
    ? (decision.response as { payload?: { reason?: unknown } }).payload?.reason
    : undefined;
  const fallbackReason = decision.action === "error"
    ? decision.reason
    : typeof payloadReason === "string" ? payloadReason : undefined;
  noteHiveTargetAttempt(
    hiveResult?.targetStatement,
    "direct",
    fallbackReason
  );

  let payload: Record<string, unknown> =
    decision.action === "error"
      ? {
          ok: false,
          reason: decision.reason,
          detail: decision.detail,
          jdbcInvokeCount: 0,
          dialect: "hive"
        }
      : hiveBridgePayload(decision.response);

  // A bridge pre-dispatch refusal did not test the source. A completed Hive
  // response (including JDBC timeout/business errors) settles the same permit
  // as the KTX path, before local response projections can change its meaning.
  if (decision.action === "error" || clientGone.signal.aborted || input.res.destroyed
    || payload.jdbcInvokeCount === 0 || payload.reason === "hive_jdbc_canceled") input.circuitPermit?.cancel();
  else input.circuitPermit?.complete(isConnectionCircuitFailure({ payload }));

  try {
    if (diag) {
      diag.setDispatchTarget("hive_bridge");
      diag.markUpstreamDone();
      if (decision.action === "error") {
        diag.recordObservedError({
          category: decision.reason.includes("timeout") ? "timeout" : decision.reason.includes("cancel") ? "canceled" : "other",
          originLayer: "hive_bridge",
          code: decision.reason,
          rawSource: "hive_worker",
          externalMessage: decision.detail
        });
        diag.recordDatabaseOutcome({ status: "not_executed", proven: true, evidence_source: "local_pre_dispatch", reason: decision.reason });
      } else if (payload.ok === false) {
        const r = typeof payload.reason === "string" ? payload.reason : "hive_error";
        const detail = typeof payload.detail === "string" ? payload.detail : undefined;
        const ts = typeof payload.terminalState === "string" ? payload.terminalState : undefined;
        if (r === "hive_jdbc_timeout") {
          diag.recordTrigger({ kind: "hive_worker_deadline", originLayer: "hive_bridge", proven: true, detail: r, trustedDetail: true });
          diag.recordObservedError({ category: "timeout", originLayer: "hive_bridge", code: r, rawSource: "hive_worker", externalMessage: detail });
          if (ts === "timeout") {
            diag.recordDatabaseOutcome({ status: "timed_out_confirmed", proven: true, evidence_source: "hive_worker_state", reason: r });
          }
        } else if (r === "hive_jdbc_canceled") {
          const confirmed = ts === "canceled";
          diag.recordCancelEvent({ initiator: "lucy", transport: "hs2_cancel_rpc", state: confirmed ? "confirmed_canceled" : "unconfirmed", detail: r, trustedDetail: true });
          diag.recordObservedError({ category: "canceled", originLayer: "hive_bridge", code: r, rawSource: "hive_worker", externalMessage: detail });
          if (confirmed) {
            diag.recordDatabaseOutcome({ status: "canceled_confirmed", proven: true, evidence_source: "hs2_operation_state", reason: r });
          }
        } else {
          diag.recordObservedError({ category: "other", originLayer: "hive_bridge", code: r, rawSource: "hive_worker", externalMessage: detail });
        }
      } else {
        diag.recordDatabaseOutcome({ status: "completed", proven: true, evidence_source: "hive_worker_state" });
      }
    }
  } catch { /* fail-open */ }

  // REQ-030-012 / SC-21 — Hive lucy_read_source 成功载荷列裁剪（与 KTX 下行共用 field-exposure-discovery）。
  // 解析／裁剪失败 → fail-closed，禁止原文透传全量 columns（D22）。
  if (input.toolName === "lucy_read_source" && payload.ok !== false) {
    try {
      const { trimDiscoveryPayload } = await import("./field-exposure-discovery.js");
      const sourceName = firstStringValue(args, [
        "sourceName",
        "source_name",
        "source",
        "table"
      ]);
      const trimmed = await trimDiscoveryPayload({
        toolName: "lucy_read_source",
        payload,
        connectionId: connectionId ?? undefined,
        schema: firstStringValue(args, ["schema"]),
        sourceName,
        carrierKind: "hive_columns",
        rowPolicyScopedReadSource: input.rowPolicyScopedReadSource,
        snapshot: input.readSourceBundle?.fieldExposureSnapshot,
        ...pinnedReadSourceAuthority(input.readSourceBundle, connectionId ?? undefined, sourceName)
      });
      if (!trimmed.ok) {
        payload = {
          ok: false,
          reason: trimmed.reason,
          detail: "field exposure discovery trim failed",
          jdbcInvokeCount:
            typeof payload.jdbcInvokeCount === "number" ? payload.jdbcInvokeCount : 0,
          dialect: "hive"
        };
      } else if (trimmed.payload && typeof trimmed.payload === "object" && !Array.isArray(trimmed.payload)) {
        payload = trimmed.payload as Record<string, unknown>;
      }
    } catch {
      payload = {
        ok: false,
        reason: "field_exposure_unavailable",
        detail: "field exposure discovery trim failed",
        jdbcInvokeCount:
          typeof payload.jdbcInvokeCount === "number" ? payload.jdbcInvokeCount : 0,
        dialect: "hive"
      };
    }
  }

  const isError = payload.ok === false;
  const rawHiveReason = typeof payload.reason === "string" ? payload.reason : undefined;
  const hiveReason = rawHiveReason !== undefined ? publicFailureCode(rawHiveReason) : "unknown";
  // REQ-0137 §3.5.2 — registered `invalid_arguments:lucy_query:*` codes keep their
  // exact form in the feedback context so `inquiry-feedback` resolves the dedicated
  // input-category Chinese envelope; the public `reason` stays folded.
  const hiveFeedbackReason =
    rawHiveReason !== undefined && rawHiveReason.startsWith("invalid_arguments:lucy_query:")
      ? rawHiveReason
      : hiveReason;
  const mappedHiveCategory = classifyLocalReasonCategory(hiveFeedbackReason);
  const hiveCategory = ({
    hive_jdbc_timeout: "availability", hive_jdbc_not_configured: "governance",
    hive_connection_id_conflict: "governance", missing_compiled_sql: "governance",
    field_exposure_unavailable: "governance", scoped_metadata_projection_failed: "governance",
    hive_partition_status_unknown: "governance",
    hive_partition_predicate_required: "input", hive_partition_predicate_skip_level: "input",
    table_forbidden: "authorization", authorization_revoked: "authorization"
  } as Record<string, string>)[hiveReason] ?? (mappedHiveCategory !== "unknown" ? mappedHiveCategory : "unknown");
  // The bridge's JDBC detail is external text. Keep only its declared public facts.
  const publicHivePayload = isError ? {
    ok: false, reason: hiveReason,
    stage: payload.stage,
    jdbcInvokeCount: payload.jdbcInvokeCount,
    upstreamMayHaveExecuted: payload.upstreamMayHaveExecuted,
    dialect: "hive"
  } : payload;
  let responseBody = jsonRpcToolResult(input.requestId, JSON.stringify(publicHivePayload, null, 2), {
    isError,
    ...(isError ? { feedback: {
      origin: "local", reason: hiveFeedbackReason, category: hiveCategory, traceId: input.traceId,
      ...(payload.upstreamMayHaveExecuted === true ? { recovery: { executionStatus: "unknown" } } : {})
    } } : {})
  });
  let hiveAvFailedReason: string | undefined;
  // P0-4／SC-17 — Hive 成功 lucy_query 必须投影可核对块（禁止旁路静默无块）。
  if (!isError && input.toolName === "lucy_query") {
    const sourceRefs = await extractSourceRefs(input.toolName, input.toolArgs).catch(() => []);
    const applied = applyAnswerVerifiabilityToLucyQuery({
      originalEnvelopeWire: responseBody,
      enrichedEnvelope: JSON.parse(responseBody) as unknown,
      requestId: input.requestId,
      sourceRefs,
      argsBeforeRewrite: input.argsBeforeRewrite
        ?? (input.toolArgs && typeof input.toolArgs === "object" && !Array.isArray(input.toolArgs)
          ? input.toolArgs as Record<string, unknown>
          : {}),
      requestPinnedCaliber: input.requestPinnedCaliber ?? { status: "none" },
      systemConstraints: systemConstraintsFromForcedFilters(input.forcedFilters),
      sourceSelection: input.sourceSelection
    });
    if (!applied.ok) {
      hiveAvFailedReason = applied.reason;
      responseBody = buildAnswerVerifiabilityErrorEnvelope({
        requestId: input.requestId,
        reason: applied.reason,
        detail: "detail" in applied ? applied.detail : undefined
      });
    } else {
      responseBody = applied.finalWire;
    }
  }
  if (hiveAvFailedReason) responseBody = finalizeDecodedFailure(responseBody, {
    origin: "local", reason: hiveAvFailedReason, category: "governance", traceId: input.traceId
  });
  input.res.writeHead(200, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(responseBody)
  });
  input.res.end(responseBody);

  const jdbcInvokeCount =
    typeof payload.jdbcInvokeCount === "number" ? payload.jdbcInvokeCount : 0;
  const hiveOutcomeError = isError || Boolean(hiveAvFailedReason);
  // REQ-0219 §2.1 — Hive 驱动错误文本替换为受控占位。
  const rawHiveErrorDetail = hiveAvFailedReason
    ?? (isError && typeof payload.detail === "string" ? payload.detail : undefined);
  let hiveErrorDetail: string | undefined = rawHiveErrorDetail;
  let hiveErrorDetailReplaced = false;
  if (rawHiveErrorDetail && !hiveAvFailedReason) {
    // payload.detail 是 Hive 驱动/JDBC 错误文本，属于外部文本。
    const { replaced } = replaceExternalErrorDetail(rawHiveErrorDetail);
    hiveErrorDetail = replaced;
    hiveErrorDetailReplaced = true;
  }
  // REQ-0219 D8 §2.2 — Hive SQL 三字段。
  const hiveSqlFields = observeSqlFields({
    toolName: input.toolName,
    outcome: hiveOutcomeError ? "error" : "ok",
    hiveTargetStatementState: hiveResult?.targetStatement?.state ?? (hiveOutcomeError ? "not_sent" : undefined),
    // sql_text：Hive 编译 SQL 未从 response 中回传，暂不可得（步骤 0 实测后补）。
    hiveSql: undefined
  });
  input.recordAuditEntry({
    ts: new Date().toISOString(),
    userId: input.identity.userId,
    client: input.identity.client,
    tool: input.toolName,
    tables: input.queryTables.length > 0 ? input.queryTables : undefined,
    argsSummary: input.argsSummary,
    ...input.queryMeta,
    outcome: hiveOutcomeError ? "error" : "ok",
    decisionReason: hiveAvFailedReason
      ?? (isError && typeof payload.reason === "string" ? payload.reason : undefined),
    errorDetail: hiveErrorDetail,
    executionEvidence: executionEvidenceFromObservation({
      authorizationAllowed: true,
      ...(hiveOutcomeError
        ? jdbcInvokeCount > 0 || hiveAvFailedReason
          ? { failed: true }
          : { notExecuted: true }
        : { executed: true })
    }),
    durationMs: Date.now() - input.start,
    responseBytes: Buffer.byteLength(responseBody),
    requestId: input.requestId,
    ...input.requestMeta,
    ...(await auditMeta(
      input.identity,
      hiveAvFailedReason
        ?? (isError && typeof payload.reason === "string" ? payload.reason : "allowed")
    )),
    // REQ-0219 D8 §2.2 — SQL 三字段（不进 CSV）
    sqlText: hiveSqlFields.sqlText?.text ?? null,
    sqlOriginalBytes: hiveSqlFields.sqlText?.originalBytes ?? null,
    sqlSha256: hiveSqlFields.sqlText?.sha256 ?? null,
    sqlMissingReason: hiveSqlFields.sqlMissingReason,
    sqlSent: hiveSqlFields.sqlSent,
    sqlExec: hiveSqlFields.sqlExec,
    // REQ-0219 §2.1 — 输出摘要白名单
    errorDetailReplaced: hiveErrorDetailReplaced || undefined,
    // REQ-0219 §2.1 — answer_verifiability 逐字段重建（Hive 成功 lucy_query）
    ...(!hiveOutcomeError && input.toolName === "lucy_query" ? extractAvAuditFields(responseBody) : {}),
    // REQ-0219 D10 — 列名类型、Lucy 自生成 next_step 类型
    ...(!hiveOutcomeError ? extractOutputSummaryFromBody(responseBody) : {})
  });
  const hiveTraceReason =
    hiveAvFailedReason
    ?? (isError && typeof payload.reason === "string" ? payload.reason : "allowed");
  const hiveTraceArgsSummary = hiveTraceReason === "field_exposure_unavailable"
    ? attachDetailExecutionToArgsSummary(input.argsSummary, buildFieldExposureRejectionDetailExecution({
        stage: "shape",
        dispatch: {
          upstreamRequest: "not_sent",
          directRead: jdbcInvokeCount > 0 ? "sent" : "not_sent"
        }
      }))
    : input.argsSummary;
  recordMcpTraceForTool({
    traceId: input.traceId,
    identity: input.identity,
    toolName: input.toolName,
    status: hiveOutcomeError ? "error" : "ok",
    startedAt: new Date(input.start).toISOString(),
    turnId: (input.requestMeta.lucyTurnId as string | null | undefined) ?? null,
    sessionId: (input.requestMeta.lucySessionId as string | null | undefined) ?? null,
    requestId: input.requestId,
    argsSummary: hiveTraceArgsSummary,
    allowed: !hiveOutcomeError,
    reason: hiveTraceReason,
    policySource: "other"
  });
  return true;
}

function firstStringValue(record: Record<string, unknown> | undefined, keys: string[]): string | undefined {
  if (!record) return undefined;
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value;
  }
  return undefined;
}

function wikiKeyFromArgs(args: unknown): string | undefined {
  if (!args || typeof args !== "object" || Array.isArray(args)) return undefined;
  return firstStringValue(args as Record<string, unknown>, ["key", "path", "page", "slug", "uri", "id"]);
}

function wikiQueryFromArgs(args: unknown): { query?: string; limit: number } {
  if (!args || typeof args !== "object" || Array.isArray(args)) return { limit: 10 };
  const record = args as Record<string, unknown>;
  const query = firstStringValue(record, ["query", "q", "text", "keyword"]);
  const rawLimit = record.limit;
  const limit = typeof rawLimit === "number" && Number.isFinite(rawLimit)
    ? Math.min(20, Math.max(1, Math.floor(rawLimit)))
    : 10;
  return { query, limit };
}

function wikiKeyFromResult(item: Record<string, unknown>): string | undefined {
  return firstStringValue(item, ["path", "filePath", "file", "uri", "key", "page", "slug", "id"]);
}

/**
 * Spec 162 §7.7 / SC-11 — recover candidate wiki keys from a prose block so a
 * plain-text `wiki_search` answer is filtered by role instead of rejected as
 * `unparseable_text`.
 */
function extractWikiKeysFromText(text: string): string[] {
  const keys = new Set<string>();
  const pattern = /(?:wiki\/)?(?:global\/)?[\p{L}\p{N}_./-]*[\p{L}\p{N}_-]+\.md/gu;
  for (const match of text.matchAll(pattern)) {
    const raw = match[0].replace(/^wiki\//, "");
    if (raw.length > 3) keys.add(raw);
  }
  return [...keys];
}

async function filterWikiResultArray(identity: Identity, items: unknown[]): Promise<{ items: unknown[]; filtered: number; sawWikiKeys: boolean }> {
  const output: unknown[] = [];
  let filtered = 0;
  let sawWikiKeys = false;
  for (const item of items) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      output.push(item);
      continue;
    }
    const record = item as Record<string, unknown>;
    const rawKey = wikiKeyFromResult(record);
    if (!rawKey) {
      output.push(item);
      continue;
    }
    sawWikiKeys = true;
    const { decision, page } = await canAccessWikiKey(identity, rawKey, "discover");
    if (!decision.allowed || !page) {
      filtered += 1;
      continue;
    }
    output.push({ ...record, key: page.key, displayPath: page.key });
  }
  return { items: output, filtered, sawWikiKeys };
}

async function filterWikiSearchObject(identity: Identity, value: unknown): Promise<{ value: unknown; filtered: number; sawWikiKeys: boolean }> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { value, filtered: 0, sawWikiKeys: false };
  const record = value as Record<string, unknown>;
  const rewritten: Record<string, unknown> = { ...record };
  let filtered = 0;
  let sawWikiKeys = false;
  for (const key of ["results", "items", "pages", "matches", "hits"]) {
    const nested = record[key];
    if (!Array.isArray(nested)) continue;
    const result = await filterWikiResultArray(identity, nested);
    rewritten[key] = result.items;
    filtered += result.filtered;
    sawWikiKeys = sawWikiKeys || result.sawWikiKeys;
  }
  return { value: rewritten, filtered, sawWikiKeys };
}

/** Only a successful, explicitly empty search can use canonical keyword fallback. */
function wikiSearchPayloadIsEmpty(payload: unknown): boolean {
  const rpc = payload as { error?: unknown; result?: Record<string, unknown> } | undefined;
  if (!rpc?.result || rpc.error || rpc.result.isError) return false;
  const sizes: number[] = [];
  const collect = (value: unknown) => {
    if (Array.isArray(value)) { sizes.push(value.length); return; }
    if (!value || typeof value !== "object") return;
    const record = value as Record<string, unknown>;
    for (const key of ["results", "items", "pages", "matches", "hits"]) {
      if (Array.isArray(record[key])) sizes.push((record[key] as unknown[]).length);
    }
  };
  collect(rpc.result);
  collect(rpc.result.structuredContent);
  if (Array.isArray(rpc.result.content)) for (const item of rpc.result.content) {
    if (typeof item?.text !== "string") continue;
    try { collect(JSON.parse(item.text)); } catch { /* Prose is not proof of an empty search. */ }
  }
  return sizes.length > 0 && sizes.every((size) => size === 0);
}

async function filterWikiSearchPayload(identity: Identity, payload: unknown): Promise<{ payload: unknown; filtered: number; failed?: string }> {
  if (!payload || typeof payload !== "object") return { payload, filtered: 0, failed: "wiki_search_filter_failed:non_object_payload" };
  const record = payload as Record<string, unknown>;
  const result = record.result as Record<string, unknown> | undefined;
  if (!result || typeof result !== "object") return { payload, filtered: 0, failed: "wiki_search_filter_failed:missing_result" };

  const rewrittenResult: Record<string, unknown> = { ...result };
  let filtered = 0;
  let sawWikiKeys = false;

  for (const key of ["results", "items", "pages", "matches", "hits"]) {
    const nested = result[key];
    if (!Array.isArray(nested)) continue;
    const arrayResult = await filterWikiResultArray(identity, nested);
    rewrittenResult[key] = arrayResult.items;
    filtered += arrayResult.filtered;
    sawWikiKeys = sawWikiKeys || arrayResult.sawWikiKeys;
  }

  if (Array.isArray(result.content)) {
    const content: unknown[] = [];
    for (const item of result.content) {
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        content.push(item);
        continue;
      }
      const contentRecord = item as Record<string, unknown>;
      if (typeof contentRecord.text !== "string" || !contentRecord.text.trim()) {
        content.push(item);
        continue;
      }
      try {
        const parsedText = JSON.parse(contentRecord.text) as unknown;
        const textResult = Array.isArray(parsedText)
          ? await filterWikiResultArray(identity, parsedText).then((value) => ({ value: value.items, filtered: value.filtered, sawWikiKeys: value.sawWikiKeys }))
          : await filterWikiSearchObject(identity, parsedText);
        filtered += textResult.filtered;
        sawWikiKeys = sawWikiKeys || textResult.sawWikiKeys;
        content.push({ ...contentRecord, text: JSON.stringify(textResult.value, null, 2) });
      } catch {
        // Spec 162 §7.7 / SC-11 — a non-JSON content block is prose, not a
        // parse failure. Scan it for wiki keys the role cannot read; keep the
        // original text and never answer `unparseable_text`.
        const keysInText = extractWikiKeysFromText(contentRecord.text);
        if (keysInText.length === 0) {
          content.push(contentRecord);
          continue;
        }
        const dropped = new Set<string>();
        for (const key of keysInText) {
          const { decision, page } = await canAccessWikiKey(identity, key, "discover");
          if (decision.allowed && page) continue;
          filtered += 1;
          sawWikiKeys = true;
          dropped.add(key);
        }
        if (dropped.size === 0) {
          content.push(contentRecord);
          continue;
        }
        const redacted = [...dropped].reduce(
          (text, key) => text.split(key).join("[wiki_not_authorized]"),
          contentRecord.text
        );
        content.push({ ...contentRecord, text: redacted });
      }
    }
    rewrittenResult.content = content;
  }

  if (result.structuredContent && typeof result.structuredContent === "object" && !Array.isArray(result.structuredContent)) {
    const structured = await filterWikiSearchObject(identity, result.structuredContent);
    rewrittenResult.structuredContent = structured.value;
    filtered += structured.filtered;
    sawWikiKeys = sawWikiKeys || structured.sawWikiKeys;
  }

  if (!sawWikiKeys && filtered === 0) return { payload: { ...record, result: rewrittenResult }, filtered };
  return { payload: { ...record, result: rewrittenResult }, filtered };
}

function rpcErrorResponse(
  requestId: string | number,
  message: string,
  reason: string,
  feedback?: InquiryFeedbackContext
): Record<string, unknown> {
  const envelope = {
    jsonrpc: "2.0",
    id: requestId,
    error: {
      code: -32003,
      message,
      data: { reason: publicFailureCode(reason) }
    }
  };
  const merged = applyFailureFeedback(envelope, feedback ?? { origin: "local", reason: publicFailureCode(reason) });
  return isPlainRecord(merged) ? merged : envelope;
}

/** Spec §4.4 — identical external text for unauthorized / unknown / draft / deprecated context objects. */
function contextExternalReason(internalReason: string | undefined): string {
  return internalReason === "context_role_required" ? CONTEXT_ROLE_REQUIRED : CONTEXT_NOT_AVAILABLE;
}

function contextUnavailableRpc(requestId: string | number, internalReason: string | undefined): Record<string, unknown> {
  const reason = contextExternalReason(internalReason);
  return rpcErrorResponse(requestId, reason, reason, { origin: "local", reason, category: reason === CONTEXT_ROLE_REQUIRED ? "governance" : "authorization" });
}

function upstreamFailureReason(error: unknown): "source_timeout" | "upstream_unavailable" {
  const message = error instanceof Error ? error.message : String(error);
  return /timeout/i.test(message) ? "source_timeout" : "upstream_unavailable";
}

function toolConnectionId(args: unknown): string | undefined {
  if (!args || typeof args !== "object" || Array.isArray(args)) return undefined;
  return firstStringField(args as Record<string, unknown>, ["connectionId", "connection_id", "connection"]);
}

/** REQ-0246 D2/D3/D4 — 统一引擎解析；连接缺失或读取失败时返回 undefined。 */
async function resolveToolConnectionEngine(connectionId: string | undefined): Promise<string | undefined> {
  const id = connectionId?.trim();
  if (!id) return undefined;
  try {
    const projectRoot = await resolveProjectRoot();
    const connections = await readConnections(projectRoot);
    return resolveConnectionEngine(connections.find((connection) => connection.id === id));
  } catch {
    return undefined;
  }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function collectTextValues(value: unknown, output: string[], depth = 0): void {
  if (depth > 8 || output.length >= 100) return;
  if (typeof value === "string") {
    output.push(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectTextValues(item, output, depth + 1);
    return;
  }
  if (!value || typeof value !== "object") return;
  for (const item of Object.values(value as Record<string, unknown>)) {
    collectTextValues(item, output, depth + 1);
  }
}

function containsConnectionMissingError(body: string, connectionId: string): boolean {
  const escaped = escapeRegExp(connectionId);
  const pattern = new RegExp(`Connection\\s+["']${escaped}["']\\s+is not configured in ktx\\.yaml`, "i");
  const candidates = [body];
  try {
    collectTextValues(JSON.parse(body), candidates);
  } catch {
    for (const payload of decodeSseMessages(body)) collectTextValues(payload, candidates);
  }
  return candidates.some((candidate) => pattern.test(candidate));
}

async function classifyUpstreamToolError(body: string, args: unknown): Promise<string> {
  const connectionId = toolConnectionId(args);
  if (!connectionId || !containsConnectionMissingError(body, connectionId)) return "upstream_error";
  try {
    const projectRoot = await resolveProjectRoot();
    const project = await readProject(projectRoot);
    if (!project.connections.some((connection) => connection.id === connectionId)) {
      return "upstream_error";
    }
    recordExecutionRuntimeObservation({
      connectionId,
      configDigest: await readKtxYamlDigest(projectRoot),
      status: "stale",
      checkedAt: new Date().toISOString(),
      detail: `Connection "${connectionId}" is present on disk but missing from the KTX MCP Runtime.`
    });
    return "execution_config_stale";
  } catch {
    return "upstream_error";
  }
}

async function recordSuccessfulQueryObservation(toolName: string, args: unknown): Promise<void> {
  if (toolName !== "lucy_query") return;
  const connectionId = toolConnectionId(args);
  if (!connectionId) return;
  try {
    const projectRoot = await resolveProjectRoot();
    recordExecutionRuntimeObservation({
      connectionId,
      configDigest: await readKtxYamlDigest(projectRoot),
      status: "ok",
      checkedAt: new Date().toISOString()
    });
  } catch {
    // Runtime acknowledgement is best-effort and must never affect a query response.
  }
}

/** KTX rejects session traffic that arrives before a successful `initialize`
 * with a plain-text 400. Matching the text is the only signal available: the
 * rejection happens in KTX's transport layer, outside the JSON-RPC envelope. */
// P1-37 O6 取证（2026-11-17，KTX 0.16.0 真实重启）：失效会话＝404 `Unknown MCP session: <id>`
// （text/plain，对 tools/list、tools/call、ping、notifications 一致）；无会话＝400 `initialize request is required`。
const UPSTREAM_SESSION_REQUIRED_RE = /initialize request is required|unknown mcp session/i;
const UPSTREAM_BODY_EXCERPT_MAX = 200;

export type UpstreamFailureReason = "upstream_session_required" | "upstream_protocol_error";

type UpstreamFailure = {
  reason: UpstreamFailureReason;
  upstreamStatus: number;
  errorDetail: string;
  responseBody: string;
};

function isJsonRpcShaped(payload: unknown): boolean {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return false;
  const record = payload as Record<string, unknown>;
  return "result" in record || "error" in record;
}

function decodeUpstreamPayload(body: string, contentType: string, requestId: string | number): unknown | undefined {
  try {
    if (contentType.includes("text/event-stream")) return decodeSseMessage(body, requestId);
    if (contentType.includes("application/json")) return JSON.parse(body);
  } catch {
    return undefined;
  }
  return undefined;
}

/**
 * Turn a session refusal into a self-diagnosing message.
 *
 * A bare status code made callers guess, and the guess observed in the field was
 * "the database cannot be queried" — the session never came up. These say which
 * side is missing the header, since that decides who fixes what.
 */
function sessionRequiredHint(session: UpstreamSessionState | undefined): string {
  if (session?.clientSupplied) {
    return "The Mcp-Session-Id your client sent is not an established upstream session. Re-run initialize and use the Mcp-Session-Id from that response.";
  }
  if (session?.handshakeAttempted) {
    return "Your client did not send Mcp-Session-Id, so Lucy tried to establish the upstream session itself and the upstream refused the handshake. This is an upstream fault, not a client one.";
  }
  return "No upstream MCP session is established. Retain the Mcp-Session-Id header returned by initialize and send it on every later request.";
}

/** The upstream body stays in the audit trail only — client-facing errors carry
 * a reason code, status and session diagnostics, never raw upstream text
 * (Spec 07 §6.1). */
function upstreamErrorResponse(
  requestId: string | number,
  failure: Omit<UpstreamFailure, "responseBody">,
  session: UpstreamSessionState | undefined
): string {
  const sessionRequired = failure.reason === "upstream_session_required";
  // REQ-0259：理由码由本地分类给出（上游原文只进审计，不进公开信封），
  // 因此按本地 origin 投影；既有 upstreamStatus/hint/session 机器字段原样保留。
  const envelope = {
    jsonrpc: "2.0",
    id: requestId,
    error: {
      code: -32003,
      message: "KTX upstream rejected the request",
      data: {
        reason: failure.reason,
        upstreamStatus: failure.upstreamStatus,
        ...(sessionRequired
          ? {
            code: MCP_SESSION_EXPIRED,
            retryable: true,
            action: MCP_SESSION_EXPIRED_ACTION,
            sessionState: MCP_SESSION_EXPIRED_SESSION_STATE
          }
          : {}),
        hint: sessionRequired ? sessionRequiredHint(session) : undefined,
        session: sessionRequired && session
          ? {
            clientSuppliedSessionId: session.clientSupplied,
            gatewayHeldSession: session.gatewaySupplied,
            handshakeAttempted: session.handshakeAttempted
          }
          : undefined
      }
    }
  };
  return renderFailureBody(envelope, {
    origin: "local",
    reason: failure.reason,
    category: "availability"
  });
}

/**
 * Classify a failed upstream response so it never reaches the client verbatim.
 *
 * KTX signals transport faults as `text/plain` with a 4xx status. Forwarding
 * that status and body unchanged gives MCP clients something they cannot parse
 * as JSON-RPC, and the audit sniff (which only parses JSON) silently recorded
 * the call as `ok`. Returns undefined when the body already carries a usable
 * JSON-RPC envelope — those keep their own error shape.
 */
function classifyUpstreamFailure(
  statusCode: number | undefined,
  contentType: string,
  body: string,
  requestId: string | number,
  session?: UpstreamSessionState
): UpstreamFailure | undefined {
  const upstreamStatus = statusCode ?? 200;
  if (upstreamStatus < 400) return undefined;
  if (isJsonRpcShaped(decodeUpstreamPayload(body, contentType, requestId))) return undefined;
  const bodyExcerpt = body.trim().slice(0, UPSTREAM_BODY_EXCERPT_MAX);
  const reason: UpstreamFailureReason = UPSTREAM_SESSION_REQUIRED_RE.test(body)
    ? "upstream_session_required"
    : "upstream_protocol_error";
  // REQ-0219 §2.1 — bodyExcerpt 为上游响应体原文，属外部文本，替换为受控占位。
  const errorDetail = bodyExcerpt
    ? formatAuditErrorWithExternal(`${reason}:upstream_status=${upstreamStatus}`, bodyExcerpt)
    : `${reason}:upstream_status=${upstreamStatus}`;
  const partial = {
    reason,
    upstreamStatus,
    errorDetail
  };
  return { ...partial, responseBody: upstreamErrorResponse(requestId, partial, session) };
}

/** True when KTX refused the request because no upstream session exists. */
function isSessionRequiredFailure(
  statusCode: number | undefined,
  contentType: string,
  body: string,
  requestId: string | number
): boolean {
  return classifyUpstreamFailure(statusCode, contentType, body, requestId)?.reason === "upstream_session_required";
}

function ensureJsonRpcEnvelope(payload: unknown, requestId: string | number): unknown {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return payload;
  const record = payload as Record<string, unknown>;
  if (!("result" in record) && !("error" in record)) return payload;
  return {
    ...record,
    jsonrpc: typeof record.jsonrpc === "string" ? record.jsonrpc : "2.0",
    id: record.id ?? requestId
  };
}

function firstStringField(record: Record<string, unknown>, fields: string[]): string | undefined {
  for (const field of fields) {
    const value = record[field];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return undefined;
}

function firstFieldValue(record: Record<string, unknown>, fields: string[]): unknown {
  for (const field of fields) {
    if (record[field] !== undefined) return record[field];
  }
  return undefined;
}

function boundedProvenanceValue(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return value.length > 500 ? `${value.slice(0, 500)}...` : value;
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (depth >= 4) return "[omitted]";
  if (Array.isArray(value)) return value.slice(0, 20).map((item) => boundedProvenanceValue(item, depth + 1));
  if (typeof value !== "object") return String(value);
  const output: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>).slice(0, 30)) {
    output[key] = boundedProvenanceValue(item, depth + 1);
  }
  return output;
}

function appliedLucyVersion(
  toolName: string,
  argsRecord: Record<string, unknown>,
  sourceRefs: SourceRef[]
): { appliedVersion: string; businessDate: string; valueKind: "实际" | "预测" } | undefined {
  if (toolName !== "lucy_query") return undefined;
  const sourceName = publishedSourceName(argsRecord, sourceRefs[0]?.sourceName);
  const applied = resolveAppliedVersion(
    { version: firstStringField(argsRecord, ["version", "appliedVersion"]) },
    lookupPublishedVersion(sourceName)
  );
  if (!applied) return undefined;
  return {
    appliedVersion: applied.version,
    businessDate: applied.businessDate,
    valueKind: applied.valueKind
  };
}

/** Spec D13／R3 — 先判定再权限／注入；status 必须是实际上游 HTTP。禁止 ?? 200。 */
function isEmptyResultNextStepEligible(input: {
  status: number | undefined;
  result: { isError?: unknown } | null | undefined;
  toolName: string;
  rowCount: number | null | undefined;
}): boolean {
  const { status, result, toolName, rowCount } = input;
  if (typeof status !== "number" || !Number.isFinite(status) || status >= 400) return false;
  if (result?.isError === true) return false;
  if (toolName !== "lucy_query") return false;
  return typeof rowCount === "number" && Number.isFinite(rowCount) && rowCount === 0;
}

/** Walk JSON text and collect number literals outside of strings (D15). */
function extractJsonNumberTokens(text: string): string[] {
  const tokens: string[] = [];
  let i = 0;
  let inString = false;
  let escape = false;
  while (i < text.length) {
    const ch = text[i]!;
    if (inString) {
      if (escape) {
        escape = false;
        i += 1;
        continue;
      }
      if (ch === "\\") {
        escape = true;
        i += 1;
        continue;
      }
      if (ch === "\"") inString = false;
      i += 1;
      continue;
    }
    if (ch === "\"") {
      inString = true;
      i += 1;
      continue;
    }
    const startsNumber =
      (ch >= "0" && ch <= "9")
      || ((ch === "-" || ch === "+") && i + 1 < text.length && text[i + 1]! >= "0" && text[i + 1]! <= "9");
    if (!startsNumber) {
      i += 1;
      continue;
    }
    let j = i;
    if (text[j] === "-" || text[j] === "+") j += 1;
    while (j < text.length && text[j]! >= "0" && text[j]! <= "9") j += 1;
    if (j < text.length && text[j] === ".") {
      j += 1;
      while (j < text.length && text[j]! >= "0" && text[j]! <= "9") j += 1;
    }
    if (j < text.length && (text[j] === "e" || text[j] === "E")) {
      j += 1;
      if (j < text.length && (text[j] === "+" || text[j] === "-")) j += 1;
      while (j < text.length && text[j]! >= "0" && text[j]! <= "9") j += 1;
    }
    tokens.push(text.slice(i, j));
    i = j;
  }
  return tokens;
}

function isNumberTokenFidelitySafe(token: string): boolean {
  const n = Number(token);
  if (!Number.isFinite(n)) return false;
  if (/^[-+]?\d+$/.test(token)) {
    try {
      if (BigInt(token) !== BigInt(Math.trunc(n))) return false;
    } catch {
      return false;
    }
  }
  if (n === 0) {
    const isZeroLiteral = /^[-+]?0(\.0+)?([eE][-+]?0+)?$/.test(token);
    if (!isZeroLiteral) return false;
  }
  return true;
}

function rawNumericTokensFidelitySafe(text: string): boolean {
  return extractJsonNumberTokens(text).every(isNumberTokenFidelitySafe);
}

function originalNumberTokensUnchanged(original: string, candidate: string): boolean {
  const orig = extractJsonNumberTokens(original);
  const cand = extractJsonNumberTokens(candidate);
  let i = 0;
  for (const token of cand) {
    if (i < orig.length && token === orig[i]) i += 1;
  }
  return i === orig.length;
}

/**
 * D15 — insert `"next_step":…` into a JSON object string without rewriting
 * existing number literals. Returns null when the text is not a single object.
 */
function injectNextStepPreservingNumberTokens(text: string, nextStep: NextStep): string | null {
  const trimmedEnd = text.replace(/\s+$/, "");
  const trailingWs = text.slice(trimmedEnd.length);
  const end = trimmedEnd.lastIndexOf("}");
  if (end < 0) return null;
  const open = trimmedEnd.indexOf("{");
  if (open < 0 || open > end) return null;
  const before = trimmedEnd.slice(0, end).replace(/\s+$/, "");
  const inner = before.slice(open + 1).trim();
  const fragment = `"next_step":${JSON.stringify(nextStep)}`;
  return `${before}${inner.length > 0 ? "," : ""}${fragment}}${trailingWs}`;
}

function fidelitySafeStringify(
  parsed: Record<string, unknown>,
  nextStep: NextStep
): string | null {
  try {
    return JSON.stringify({ ...parsed, next_step: nextStep });
  } catch {
    return null;
  }
}

/**
 * P0-4 — 在 Spec 162／018 富化之后投影 answer_verifiability。
 * 仅 HTTP 200 且 `isError !== true` 的成功查数产块（D6／B-OK）；
 * 上游错误／4xx／5xx 不产块（B-UPSTREAM-ERR）；装配失败返回错误信封。
 */
function rowCapBatchContextFromDetail(
  detailAdaptation: LucyDetailQueryAdaptation | undefined
): RowCapBatchContext | undefined {
  if (!detailAdaptation) return undefined;
  const grainFields = Array.isArray(detailAdaptation.grainFields)
    ? detailAdaptation.grainFields.filter((f): f is string => typeof f === "string" && f.trim().length > 0)
    : undefined;
  return {
    detailMode: detailAdaptation.mode,
    ...(detailAdaptation.grainOrigin ? { grainOrigin: detailAdaptation.grainOrigin } : {}),
    ...(grainFields && grainFields.length ? { grainFields } : {}),
    // 明细 grain 已在 plan／暴露复查通过后才进入成交路径；此处视为可过滤。
    fieldFilterable: detailAdaptation.mode === "grain_row_projection" && Boolean(grainFields?.length)
  };
}

/** Project only the tool slots produced by acl.buildCatalogExamples. The cached
 * examples and their source names, JSON arguments and descriptions stay intact. */
async function projectCatalogExamples(identity: Identity, data: unknown, profile: ToolProfile): Promise<unknown> {
  if (!isPlainRecord(data) || !Array.isArray(data.examples) || !data.examples.length) return data;
  // Check the handler before projecting: freshness alone also maps to data_schema_get.
  const visible = new Set(await allowedToolNames(identity).catch(() => [] as string[]));
  const query = visible.has("lucy_query") ? formatToolNameForSession("lucy_query", profile) : undefined;
  const examples = data.examples.flatMap((line: string) => {
    if (line.startsWith("Call lucy_read_source with {") && line.endsWith(" before choosing fields.")) {
      if (visible.has("lucy_read_source")) {
        return [line.replace(/^Call lucy_read_source /, `Call ${formatToolNameForSession("lucy_read_source", profile)} `)];
      }
      return query ? [
        `Use ${query} only with already verified source and field identifiers from authorized definitions. ` +
        "If a field is unknown, ask for its governed identifier. Do not guess or repeat this catalog request."
      ] : [];
    }
    if (line.startsWith("For questions about ")) {
      // Anchor at the generated JSON boundary, even if the source itself resembles a tool name.
      const marker = line.lastIndexOf(', call lucy_query with exactly this shape: {"connectionId":');
      if (marker >= 0) {
        const start = marker + ", call ".length;
        return query ? [line.slice(0, start) + query + line.slice(start + "lucy_query".length)] : [];
      }
    }
    return [line];
  });
  return { ...data, examples };
}

/**
 * REQ-0222 D10：请求级裁剪目录投影中的分区字段。
 * `off`（缺省）→ 去掉 partitionKeys／partitionStatus；`warn` → 保留。
 * 不改缓存条目；Hive 直连连接不在此裁剪（按 engine／origin 跳过）。
 */
async function trimCatalogPartitionProjection(
  identity: Identity,
  data: unknown
): Promise<typeof data> {
  try {
    if (!data || typeof data !== "object" || Array.isArray(data)) return data;
    const record = data as Record<string, unknown>;
    const sources = record.sources;
    if (!Array.isArray(sources) || sources.length === 0) return data;
    const projectRoot = await resolveProjectRoot();
    const project = await readProject(projectRoot);
    const modeByConn = new Map<string, Awaited<ReturnType<typeof readPartitionGuardMode>>>();
    const connMeta = new Map(
      project.connections.map((c) => [c.id, c] as const)
    );

    const nextSources = [];
    for (const raw of sources) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        nextSources.push(raw);
        continue;
      }
      const source = { ...(raw as Record<string, unknown>) };
      const connectionId = typeof source.connectionId === "string"
        ? source.connectionId
        : typeof source.connection_id === "string"
          ? source.connection_id
          : "";
      if (!connectionId) {
        nextSources.push(source);
        continue;
      }
      const meta = connMeta.get(connectionId);
      // Hive 直连保持现状不裁。
      if (meta?.origin === "hive" || meta?.engine === "hive") {
        nextSources.push(source);
        continue;
      }
      if (!modeByConn.has(connectionId)) {
        modeByConn.set(connectionId, await readPartitionGuardMode(projectRoot, connectionId));
      }
      if (modeByConn.get(connectionId) === "warn") {
        nextSources.push(source);
        continue;
      }
      delete source.partitionKeys;
      delete source.partitionStatus;
      delete source.partition_keys;
      delete source.partition_status;
      nextSources.push(source);
    }
    return { ...record, sources: nextSources };
  } catch {
    return data;
  }
}

/** REQ-0222：按连接模式＋同代 Manifest 分区证据构造 partitionScan（全函数，失败 → unknown）。 */
async function resolvePartitionScanDisclosure(input: {
  identity: Identity;
  sourceRefs: SourceRef[];
  originalUserFilters: unknown;
  argsBeforeRewrite?: Record<string, unknown>;
}): Promise<PartitionScanDisclosure | undefined> {
  try {
    const projectRoot = await resolveProjectRoot();
    const modeByConn = new Map<string, Awaited<ReturnType<typeof readPartitionGuardMode>>>();
    const sources: Parameters<typeof buildPartitionScanDisclosure>[0]["sources"] = [];

    for (const ref of input.sourceRefs) {
      const connectionId = typeof ref.connectionId === "string" ? ref.connectionId.trim() : "";
      const sourceName = typeof ref.sourceName === "string" ? ref.sourceName.trim() : "";
      if (!connectionId) continue;
      if (!modeByConn.has(connectionId)) {
        modeByConn.set(connectionId, await readPartitionGuardMode(projectRoot, connectionId));
      }
      if (modeByConn.get(connectionId) !== "warn") continue;
      const captured = sourceName ? await captureDetailGrainView(connectionId, sourceName) : null;
      const view = captured?.ok ? captured.view : null;
      let profile = view ? await publishedPartitionProfile(view) : { status: "unknown" as const, keys: [] };
      // Do not disclose names that the serving generation does not expose as query fields.
      let visibleKeyNames: string[] | null = view ? [] : null;
      if (view && visibleKeyNames && !await publishedPartitionKeysVisible(view, profile)) visibleKeyNames = null;
      if (view && visibleKeyNames) {
        for (const key of profile.keys) {
          const verdict = await recheckQueryFieldExposureAfterAdaptation(
            { connectionId, dimensions: [{ field: `${sourceName}.${key.name}` }] },
            { view, userFilters: [] }
          );
          if (verdict.denyReason) { visibleKeyNames = null; break; }
          visibleKeyNames.push(key.name);
        }
        if ((await detailGrainViewIsCurrent(view)) !== "current") {
          profile = { status: "unknown", keys: [] };
          visibleKeyNames = null;
        }
      }
      sources.push({ profile, visibleKeyNames });
    }

    // 多连接时：任一 warn 才可能产块；build 内部再按 unpartitioned 过滤。
    const anyWarn = [...modeByConn.values()].some((m) => m === "warn");
    if (!anyWarn) return undefined;

    const hasSegments = Array.isArray(input.argsBeforeRewrite?.segments)
      && (input.argsBeforeRewrite!.segments as unknown[]).length > 0;
    const disclosure = buildPartitionScanDisclosure({
      mode: "warn",
      filters: input.originalUserFilters,
      hasSegments,
      sources
    });
    return disclosure ?? undefined;
  } catch {
    return { status: "unknown" };
  }
}

function projectLucyQueryAnswerVerifiability(input: {
  originalEnvelopeWire: string;
  enriched: unknown;
  requestId: string | number;
  sourceRefs: SourceRef[];
  upstreamHttpStatus: number | undefined;
  options: {
    argsBeforeRewrite?: Record<string, unknown>;
    requestPinnedCaliber?: RequestPinnedCaliberEvidence;
    sourceSelection?: SourceSelectionDisclosure;
    forcedFilters?: unknown;
    limitContext?: RowCapLimitContext;
    detailAdaptation?: LucyDetailQueryAdaptation;
    partitionScan?: PartitionScanDisclosure;
  };
}): string | null {
  // D6：成功查数不变量只约束 HTTP 200；禁止对 4xx／5xx 假造可核对块或改写成装配失败。
  if (input.upstreamHttpStatus !== 200) return null;
  const enriched = input.enriched;
  if (!enriched || typeof enriched !== "object" || Array.isArray(enriched)) return null;
  const result = (enriched as Record<string, unknown>).result;
  if (!result || typeof result !== "object" || Array.isArray(result)) return null;
  if ((result as Record<string, unknown>).isError === true) return null;

  const applied = applyAnswerVerifiabilityToLucyQuery({
    originalEnvelopeWire: input.originalEnvelopeWire,
    enrichedEnvelope: enriched,
    requestId: input.requestId,
    sourceRefs: input.sourceRefs,
    argsBeforeRewrite: input.options.argsBeforeRewrite ?? {},
    requestPinnedCaliber: input.options.requestPinnedCaliber ?? { status: "none" },
    systemConstraints: systemConstraintsFromForcedFilters(input.options.forcedFilters),
    sourceSelection: input.options.sourceSelection,
    // REQ-0221：rowCap 为全函数，失败降级为最小载荷，不影响既有装配路径。
    rowCap: buildRowCap({
      limitContext: input.options.limitContext,
      originalEnvelopeWire: input.originalEnvelopeWire,
      batchContext: rowCapBatchContextFromDetail(input.options.detailAdaptation)
    }),
    // REQ-0222：partitionScan 可选；off／不适用时不传。
    partitionScan: input.options.partitionScan
  });
  if (!applied.ok) {
    // P0-5 共存：AV 错误信封必须保留 018 已写入的 next_step／skipped_reason。
    return buildAnswerVerifiabilityErrorEnvelope({
      requestId: input.requestId,
      reason: applied.reason,
      detail: "detail" in applied ? applied.detail : undefined,
      lucy018: extractLucy018PreserveFields(input.enriched)
    });
  }
  return applied.finalWire;
}

/**
 * P0-4／D6／C2 — lucy_query 成功判定路径必须产块或 B-ASSEMBLE；
 * 禁止 `if (originalEnvelopeWire)` 旁路导致静默无块。
 * 错误信封走 `buildAnswerVerifiabilityErrorEnvelope`＋lucy018，与 018 共存兼容。
 */
function applyLucyQueryAnswerVerifiabilityOrFailClosed(input: {
  toolName: string;
  originalEnvelopeWire: string | undefined;
  enriched: unknown;
  requestId: string | number;
  sourceRefs: SourceRef[];
  upstreamHttpStatus: number | undefined;
  options: {
    argsBeforeRewrite?: Record<string, unknown>;
    requestPinnedCaliber?: RequestPinnedCaliberEvidence;
    sourceSelection?: SourceSelectionDisclosure;
    forcedFilters?: unknown;
    limitContext?: RowCapLimitContext;
    detailAdaptation?: LucyDetailQueryAdaptation;
    partitionScan?: PartitionScanDisclosure;
  };
  currentBody: string;
}): string {
  if (input.toolName !== "lucy_query") return input.currentBody;
  if (input.upstreamHttpStatus !== 200) return input.currentBody;

  const enriched = input.enriched;
  if (enriched && typeof enriched === "object" && !Array.isArray(enriched)) {
    const envelope = enriched as Record<string, unknown>;
    if (isPlainRecord(envelope.error) && typeof envelope.error.code === "number" && typeof envelope.error.message === "string") {
      return input.currentBody; // An actual RPC error has no successful data to verify.
    }
    const result = envelope.result;
    if (
      result
      && typeof result === "object"
      && !Array.isArray(result)
      && (result as Record<string, unknown>).isError === true
    ) {
      return input.currentBody; // B-UPSTREAM-ERR：不产块
    }
  }

  if (!input.originalEnvelopeWire) {
    return buildAnswerVerifiabilityErrorEnvelope({
      requestId: input.requestId,
      reason: "answer_verifiability_assemble_failed",
      detail: "missing_original_envelope_wire",
      lucy018: extractLucy018PreserveFields(input.enriched)
    });
  }

  const avBody = projectLucyQueryAnswerVerifiability({
    originalEnvelopeWire: input.originalEnvelopeWire,
    enriched: input.enriched,
    requestId: input.requestId,
    sourceRefs: input.sourceRefs,
    upstreamHttpStatus: input.upstreamHttpStatus,
    options: input.options
  });
  if (avBody) return avBody;
  // 成功判定路径上投影器仍返回 null（畸形信封等）→ 禁止静默无块。
  return buildAnswerVerifiabilityErrorEnvelope({
    requestId: input.requestId,
    reason: "answer_verifiability_assemble_failed",
    detail: "answer_verifiability_projection_unavailable",
    lucy018: extractLucy018PreserveFields(input.enriched)
  });
}

/** REQ-0125／SC-BC-02：后续 summarizeArgsForAudit 不得抹掉预算审计键。 */
const BUDGET_AUDIT_ARG_KEYS = [
  "budgetAutoEscape",
  "budgetContinuation",
  "budgetReopen",
  "budgetSnapshot",
  "budgetSettlement"
] as const;

function preserveBudgetAuditArgs(
  previous: Record<string, unknown> | undefined,
  next: Record<string, unknown>
): Record<string, unknown> {
  if (!previous) return next;
  const merged = { ...next };
  for (const key of BUDGET_AUDIT_ARG_KEYS) {
    if (previous[key] !== undefined && merged[key] === undefined) {
      merged[key] = previous[key];
    }
  }
  return merged;
}

function withLucyResultMeta(
  payload: unknown,
  requestId: string | number,
  toolName: string,
  args: unknown,
  sourceRefs: SourceRef[],
  visibleTools: readonly string[] = [],
  originalUserFilters: unknown = undefined,
  scopeIntersectionEmpty = false,
  upstreamHttpStatus: number,
  detailAdaptation?: LucyDetailQueryAdaptation,
  budgetAutoEscape?: { applied: boolean; rounds: BudgetAutoEscapeRound[] },
  workloadClass?: unknown,
  queryGuardWarning?: QueryGuardWarning,
  queryGuardConfig?: QueryGuardConfig,
  directRawDetailAdapter?: "lucy_mysql_raw_detail",
  reachabilityGates?: Omit<NextToolReachabilityGates, "allowedTools">,
  verifiedField?: string,
  toolProfile?: ToolProfile
): unknown {
  const limitPolicy = resolveQueryLimitPolicy(workloadClass);
  const enveloped = ensureJsonRpcEnvelope(payload, requestId);
  if (!enveloped || typeof enveloped !== "object" || Array.isArray(enveloped)) return enveloped;
  const record = enveloped as Record<string, unknown>;
  const result = record.result;
  if (!result || typeof result !== "object" || Array.isArray(result)) return enveloped;
  const resultRecord = result as Record<string, unknown>;
  const existingMeta = resultRecord._meta && typeof resultRecord._meta === "object" && !Array.isArray(resultRecord._meta)
    ? resultRecord._meta as Record<string, unknown>
    : {};
  const argsRecord = args && typeof args === "object" && !Array.isArray(args) ? args as Record<string, unknown> : {};
  const filters = firstFieldValue(argsRecord, ["filters", "filter", "where"]);
  const segments = firstFieldValue(argsRecord, ["segments"]);
  const orderBy = firstFieldValue(argsRecord, ["orderBy", "order_by"]);
  const inspectedResult = inspectRowsAndColumns(resultRecord);
  const responseTruncated = findBooleanFlag(resultRecord, "truncated");
  // Spec 162 §7.5 — success rows always report 0 or 1; hitting the row cap
  // forces 1 and attaches the aggregate repair hint.
  const truncation = toolName === "lucy_query"
    ? resolveResponseTruncated({
      upstreamTruncated: responseTruncated,
      rowCount: inspectedResult.rows ?? null,
      rowCap: numericLimitForWorkload(argsRecord.limit, workloadClass)
    })
    : null;
  const effectiveTruncated = truncation ? truncation.responseTruncated === 1 : responseTruncated;

  const provenance = {
    connectionId: firstStringField(argsRecord, ["connectionId", "connection_id", "connection"]) ?? null,
    sourceName: firstStringField(argsRecord, ["sourceName", "source_name", "source", "table"]) ?? sourceRefs[0]?.sourceName ?? null,
    measures: boundedProvenanceValue(firstFieldValue(argsRecord, ["measures"])) ?? null,
    dimensions: boundedProvenanceValue(firstFieldValue(argsRecord, ["dimensions"])) ?? null,
    filters: boundedProvenanceValue(filters) ?? null,
    segments: boundedProvenanceValue(segments) ?? null,
    orderBy: boundedProvenanceValue(orderBy) ?? null,
    sourceResolution: sourceRefs.length > 0 ? "acl_source_map" : "none",
    freshness: {
      status: "not_checked",
      tool: "lucy_freshness",
      note: "Call lucy_freshness for metadata freshness before presenting freshness-sensitive answers."
    },
    truncation: responseTruncated === undefined
      ? "unknown; upstream did not expose a truncated flag"
      : "reported from upstream response"
  };

  // D13／R3：先判定再权限／注入。禁止 (upstreamHttpStatus ?? 200)。
  const eligible = isEmptyResultNextStepEligible({
    status: upstreamHttpStatus,
    result: resultRecord,
    toolName,
    rowCount: inspectedResult.rows
  });

  let lucyNextStep: NextStep | undefined;
  let nextStepSkippedReason: string | undefined;

  if (!eligible) {
    if (resultRecord.isError === true && toolName === "lucy_query" && inspectedResult.rows === 0) {
      nextStepSkippedReason = "result_is_error";
    }
  } else {
    const nextStepProvenance: Record<string, unknown> = { ...provenance };
    delete nextStepProvenance.filters;
    const nextStep = buildEmptyResultNextStep({
      toolProfile,
      verifiedField,
      toolName,
      rowCount: inspectedResult.rows ?? null,
      scopeIntersectionEmpty,
      provenance: nextStepProvenance,
      filtersSummary: originalUserFilters === undefined ? null : summarizeFilters(originalUserFilters),
      visibleTools,
      reachabilityGates
    });
    if (nextStep) {
      const content = Array.isArray(resultRecord.content) ? resultRecord.content : [];
      const first = content[0] as { type?: string; text?: string } | undefined;
      const originalText = first && typeof first.text === "string" ? first.text : undefined;
      let parsed: Record<string, unknown> | undefined;
      if (originalText !== undefined) {
        try {
          const maybe = JSON.parse(originalText) as unknown;
          if (maybe && typeof maybe === "object" && !Array.isArray(maybe)) {
            parsed = maybe as Record<string, unknown>;
          }
        } catch {
          parsed = undefined;
        }
      }
      const structuredIsObject =
        resultRecord.structuredContent
        && typeof resultRecord.structuredContent === "object"
        && !Array.isArray(resultRecord.structuredContent);
      if (!parsed || originalText === undefined) {
        nextStepSkippedReason = originalText !== undefined
          ? "content_text_not_json_object"
          : "content_text_absent";
      } else if (Object.prototype.hasOwnProperty.call(parsed, "next_step")) {
        nextStepSkippedReason = "upstream_next_step_present";
      } else if (
        structuredIsObject
        && Object.prototype.hasOwnProperty.call(resultRecord.structuredContent as object, "next_step")
      ) {
        nextStepSkippedReason = "upstream_next_step_present";
      } else if (!rawNumericTokensFidelitySafe(originalText)) {
        nextStepSkippedReason = "content_json_number_not_fidelity_safe";
      } else {
        const candidateText =
          injectNextStepPreservingNumberTokens(originalText, nextStep)
          ?? fidelitySafeStringify(parsed, nextStep);
        if (
          candidateText == null
          || !originalNumberTokensUnchanged(originalText, candidateText)
        ) {
          nextStepSkippedReason = "content_json_number_not_fidelity_safe";
        } else {
          first!.text = candidateText;
          if (structuredIsObject) {
            resultRecord.structuredContent = {
              ...(resultRecord.structuredContent as Record<string, unknown>),
              next_step: nextStep
            };
          }
          lucyNextStep = nextStep;
        }
      }
    }
  }

  if (queryGuardWarning) {
    const dataRecord =
      resultRecord.data && typeof resultRecord.data === "object" && !Array.isArray(resultRecord.data)
        ? { ...(resultRecord.data as Record<string, unknown>) }
        : {};
    if (!Object.prototype.hasOwnProperty.call(dataRecord, "next_step")) {
      dataRecord.next_step = {
        action: "add_required_filter",
        source: queryGuardWarning.source,
        requiredFilterColumns: queryGuardWarning.requiredFilterColumns,
        ...(queryGuardWarning.recommendedWindowHint
          ? { recommendedWindowHint: queryGuardWarning.recommendedWindowHint }
          : {})
      };
    }
    dataRecord.queryGuard = queryGuardWarning;
    resultRecord.data = dataRecord;
  }

  // REQ-0208 SC-01 — `lucy_read_source` exposes the resolved guard config so an
  // agent knows the required filter columns before composing a query. Unconfigured
  // sources stay `off` and keep the baseline response shape (no field).
  if (queryGuardConfig) {
    const dataRecord =
      resultRecord.data && typeof resultRecord.data === "object" && !Array.isArray(resultRecord.data)
        ? { ...(resultRecord.data as Record<string, unknown>) }
        : {};
    dataRecord.queryGuard = queryGuardConfig;
    resultRecord.data = dataRecord;
  }

  return {
    ...record,
    result: {
      ...resultRecord,
      _meta: {
        ...existingMeta,
        lucy: {
          contract: "lucy-r1-controlled-data-service",
          tool: toolName,
          upstreamTool: toolName === "lucy_query" ? "sl_query" : "sl_read_source",
          sources: sourceRefs,
          guardrails: {
            rawSqlAllowed: false,
            writeOperationsAllowed: false,
            defaultLimit: limitPolicy.defaultLimit,
            maxLimit: limitPolicy.maxLimit,
            maxConcurrentQueries: queryConcurrencyLimit(),
            effectiveLimit: toolName === "lucy_query"
              ? numericLimitForWorkload(argsRecord.limit, workloadClass)
              : undefined
          },
          result: {
            rowCount: inspectedResult.rows ?? null,
            columnCount: inspectedResult.columns ?? null,
            truncated: effectiveTruncated ?? null
          },
          ...(truncation?.repair ? { repair: truncation.repair } : {}),
          ...(lucyNextStep ? { next_step: lucyNextStep } : {}),
          ...(nextStepSkippedReason ? { next_step_skipped_reason: nextStepSkippedReason } : {}),
          ...(appliedLucyVersion(toolName, argsRecord, sourceRefs) ?? {}),
          ...(detailAdaptation && !directRawDetailAdapter
            ? {
                detailMode: {
                  adapted: true,
                  mode: detailAdaptation.mode,
                  reason: detailAdaptation.reason,
                  anchorField: detailAdaptation.anchorField,
                  injectedMeasure: detailAdaptation.injectedMeasure,
                  ...(detailAdaptation.grainFields ? { grainFields: detailAdaptation.grainFields } : {}),
                  ...(detailAdaptation.expandedDimensions
                    ? { expandedDimensions: detailAdaptation.expandedDimensions }
                    : {}),
                  ...(detailAdaptation.grainOrigin ? { grainOrigin: detailAdaptation.grainOrigin } : {}),
                  note:
                    detailAdaptation.mode === "grain_row_projection"
                      ? "Grain-expanded row projection for detail retrieval; technical count is not a business measure."
                      : "Legacy technical projection for detail retrieval; not a business measure. Prefer grain_row_projection."
                }
              }
            : {}),
          ...(directRawDetailAdapter ? { executionAdapter: directRawDetailAdapter } : {}),
          ...(budgetAutoEscape && budgetAutoEscape.rounds.length > 0
            ? { budgetAutoEscape }
            : {}),
          ...(queryGuardWarning
            ? { queryGuard: queryGuardWarning }
            : queryGuardConfig
              ? { queryGuard: queryGuardConfig }
              : {}),
          provenance
        }
      }
    }
  };
}

function filterAndAddAllowedTools(
  payload: unknown,
  visibleTools: Set<string>,
  requestId: string | number,
  workloadClass?: unknown
): unknown {
  if (!payload || typeof payload !== "object") return payload;
  const record = payload as Record<string, unknown>;
  const result = record.result as Record<string, unknown> | undefined;
  if (!result || !Array.isArray(result.tools)) return payload;
  const localTools = localToolBuilders(resolveQueryLimitPolicy(workloadClass))
    .filter((local) => visibleTools.has(local.name))
    .map((local) => ({ name: local.name, tool: local.build() }));
  const localToolByName = new Map(localTools.map((entry) => [entry.name, entry.tool]));
  const seenNames = new Set<string>();
  const filteredTools = result.tools.flatMap((tool) => {
    if (!tool || typeof tool !== "object") return [];
    const name = (tool as Record<string, unknown>).name;
    if (typeof name !== "string" || !visibleTools.has(name)) return [];
    const localTool = localToolByName.get(name);
    seenNames.add(name);
    return [localTool ?? tool];
  });
  const injected = localTools
    .filter((entry) => !seenNames.has(entry.name))
    .map((entry) => entry.tool);
  const tools = [...filteredTools, ...injected];
  return {
    ...record,
    jsonrpc: typeof record.jsonrpc === "string" ? record.jsonrpc : "2.0",
    id: record.id ?? requestId,
    result: {
      ...result,
      tools
    }
  };
}

/**
 * Emit a classified upstream failure as JSON-RPC and record it as an error.
 *
 * Both were previously wrong for KTX's plain-text 4xx: the raw status and body
 * were forwarded to the client, and the audit sniff only parsed JSON so the
 * call was stored with `outcome=ok` and an `errorDetail` about result
 * enrichment rather than the rejection.
 */
async function writeUpstreamFailureResponse(
  failure: UpstreamFailure,
  context: {
    identity: Identity;
    upstream: IncomingMessage;
    res: ServerResponse;
    requestId: string | number;
    toolName: string;
    start: number;
    requestMeta: Partial<Parameters<typeof writeLog>[0]>;
    argsSummary: Record<string, unknown> | undefined;
    queryMeta: Partial<Parameters<typeof writeLog>[0]>;
    tables: string[];
    sourceRefs: SourceRef[];
    traceId: string;
    /** REQ-0218 D15 — canonical execution args for call-level classification. */
    executionArgs?: Record<string, unknown>;
  }
): Promise<void> {
  const contentType = String(context.upstream.headers["content-type"] ?? "");
  const recovery = context.toolName === "lucy_query" && failure.reason !== "upstream_session_required"
    ? recoveryForUpstreamResponse({
      // A normalized error for an unreadable JSON/SSE reply is not upstream execution evidence.
      payload: contentType.includes("application/json") || contentType.includes("text/event-stream")
        ? undefined : JSON.parse(failure.responseBody),
      upstreamStatus: failure.upstreamStatus,
      notExecuted: false,
      traceId: context.traceId
    })
    : undefined;
  const recoveredBody = recovery ? withRecovery(failure.responseBody, recovery) : failure.responseBody;
  // REQ-0259 —— withRecovery 之后**重新定稿**：最终公开反馈必须反映最终的
  // recovery / executionStatus，而不是初次投影时的旧字段。
  const responseBody = reFinalizeUpstreamFailure(recoveredBody, failure.reason, recovery, context.traceId);
  const responseBytes = Buffer.byteLength(responseBody);
  context.res.writeHead(200, {
    ...bufferedJsonHeaders(context.upstream),
    "content-length": responseBytes
  });
  context.res.end(responseBody);
  // Spec 173 v0.3 / 2026-10-19 audit-trust: attribution is frozen at admission (line 3004-3014 below).
  // No re-resolution at write time; effective_* and original_* must already be set on requestMeta.
  // bindOpenSessionTurn(...) removed; the binding helpers (bindPriorSessionCalls + the
  // admission-time resolve at /mcp tools/call) own the post-begin binding policy.

  recordAudit({
    ts: new Date().toISOString(),
    userId: context.identity.userId,
    client: context.identity.client,
    tool: context.toolName,
    tables: context.tables.length > 0 ? context.tables : undefined,
    argsSummary: context.argsSummary,
    ...context.queryMeta,
    outcome: "error",
    ...(recovery && { executionEvidence: executionEvidenceFromObservation({
      authorizationAllowed: true, failed: recovery.executionStatus === "failed"
    }) }),
    errorDetail: failure.errorDetail,
    durationMs: Date.now() - context.start,
    responseBytes,
    requestId: context.requestId,
    traceId: context.traceId,
    ...context.requestMeta,
    ...(await auditMeta(context.identity, failure.reason)),
  }, context.sourceRefs, context.executionArgs);
  recordMcpTraceForTool({
    traceId: context.traceId,
    identity: context.identity,
    toolName: context.toolName,
    status: "error",
    startedAt: new Date(context.start).toISOString(),
    turnId: context.requestMeta.lucyTurnId ?? null,
    sessionId: context.requestMeta.lucySessionId ?? null,
    requestId: context.requestId,
    argsSummary: context.argsSummary,
    allowed: true,
    reason: failure.reason,
    policySource: "other"
  });
}

/** Preserve raw rows for the verified plain Doris source. The upstream detail
 * adaptation groups rows and cannot be used as a fallback once this path owns
 * the request. All policy inputs come from the authorized/pinned query path. */
async function readPublishedDorisDetail(input: {
  identity: Identity; view?: DetailGrainView; adaptation?: LucyDetailQueryAdaptation;
  args: unknown; forced?: ForcedFiltersPayload; body: string; contentType: string;
  requestId: string | number;
}): Promise<string | null> {
  const failed = () => renderFailureBody({ jsonrpc: "2.0", id: input.requestId, result: {
    isError: true, content: [{ type: "text", text: "Raw detail execution is unavailable. This request has not completed; retry after the source is ready." }],
    data: { reason: "raw_detail_execution_unavailable" }
  } }, { origin: "local", reason: "raw_detail_execution_unavailable", category: "availability" });
  if (!input.view || input.adaptation?.mode !== "grain_row_projection" || !isPlainRecord(input.args)) return null;
  try {
    const { view, adaptation } = input;
    const barrier = currentBarrierHandle();
    const current = () => (barrier?.isCurrent() ?? true) && (barrier?.sendAdmission() ?? "allow") === "allow";
    const queryArgs = lucyQueryUpstreamArgs(input.args, input.identity.workloadClass);
    const query: Record<string, unknown> = {};
    for (const key of ["measures", "dimensions", "filters", "segments", "order_by", "limit", "include_empty"]) {
      if (queryArgs[key] !== undefined) query[key] = queryArgs[key];
    }
    const sourceName = view.executionSource.sourceName;
    const forcedExpressions = input.forced ? compileForcedFiltersToUpstreamFilterExprs(input.forced) : [];
    let upstreamPlan: string | undefined;
    try {
      const response: unknown = input.contentType.includes("text/event-stream")
        ? decodeSseJsonRpcResponse(input.body, input.requestId) : JSON.parse(input.body);
      if (isPlainRecord(response) && response.id === input.requestId && !response.error
        && isPlainRecord(response.result) && !response.result.isError) {
        const sql = extractSqlFromToolResult(response);
        if (sql && preserveDorisDetailRows(sql, adaptation.injectedMeasure.name)) upstreamPlan = sql;
      }
    } catch {
      // No proof for overlays with optional joins or segments.
    }
    const result = await readPublishedPlainDorisDetail({ view, query, upstreamPlan,
      maxLimit: numericLimitForWorkload(queryArgs.limit, input.identity.workloadClass),
      expectedColumns: [...(adaptation.expandedDimensions ?? []).map((field) => field.split(".").at(-1)!), adaptation.injectedMeasure.name],
      rawDetailCountAlias: adaptation.injectedMeasure.name,
      hasForcedPolicy: Boolean(input.forced),
      requiredPredicates: forcedExpressions.map((expression) => ({ expression, sourceAlias: sourceName })),
      leaseCurrent: current
    });
    if (result.status === "not_applicable") return null;
    if (result.status === "unavailable") return failed();
    return JSON.stringify({ jsonrpc: "2.0", id: input.requestId,
      result: { content: [{ type: "text", text: JSON.stringify(result.payload) }] } });
  } catch { return failed(); }
}

/**
 * REQ-0267 — plain MySQL raw-detail branch before any KTX dispatch.
 * All authorization, planning, lease, budget and result governance beyond
 * the dedicated compiler/reader is reused through writeLucySemanticResponse.
 */
async function maybeWritePlainMysqlDetailResponse(input: {
  toolProfile: ToolProfile;
  identity: Identity;
  permissionSnapshotHash?: string;
  admissionCurrent: () => boolean;
  view?: DetailGrainView;
  adaptation?: LucyDetailQueryAdaptation;
  requestArgs: Record<string, unknown>;
  effectiveLimit: number;
  hasForcedPolicy: boolean;
  forcedFilters?: ForcedFiltersPayload;
  requestId: string | number;
  res: ServerResponse;
  start: number;
  requestMeta: Partial<Parameters<typeof writeLog>[0]>;
  argsSummary?: Record<string, unknown>;
  queryMeta: Partial<Parameters<typeof writeLog>[0]>;
  queryTables: string[];
  traceId: string;
  originalUserFilters?: unknown;
  argsBeforeRewrite?: Record<string, unknown>;
  requestPinnedCaliber?: RequestPinnedCaliberEvidence;
  sourceSelection?: SourceSelectionDisclosure;
  scopeIntersectionEmpty?: boolean;
  budgetTicket?: BudgetTicket;
  budgetAutoEscape?: { applied: boolean; rounds: BudgetAutoEscapeRound[] };
  queryGuardWarning?: QueryGuardWarning;
  circuitPermit?: ConnectionCircuitPermit;
  signal: AbortSignal;
  timeoutMs?: number;
}): Promise<boolean> {
  if (!input.view || input.adaptation?.mode !== "grain_row_projection") return false;
  if (!isPlainRecord(input.requestArgs)) return false;

  // Pin the generation used before ACL and row-filter rewriting. Taking a
  // fresh baseline here could bless a changed policy with the old predicates.
  const snapshotHash = input.permissionSnapshotHash;
  const barrier = currentBarrierHandle();
  const leaseCurrent = () =>
    !input.res.destroyed && !input.res.writableEnded && !input.budgetTicket?.settled && input.admissionCurrent()
    && (barrier?.isCurrent() ?? true) && (barrier?.sendAdmission() ?? "allow") === "allow";
  const revalidate = async (): Promise<boolean> => {
    if (!snapshotHash || !leaseCurrent() || input.signal.aborted) return false;
    const current = await effectivePermissions(input.identity).catch(() => null);
    const authorized = Boolean(current?.ok && current.permissions.snapshotHash === snapshotHash);
    // Recheck the synchronous barrier after every await before the caller can dispatch.
    return authorized && leaseCurrent() && !input.signal.aborted;
  };

  let trackingLocalRead = false;
  const observation = beginDetailExecutionObservation(input.view);
  let result: Awaited<ReturnType<typeof readPublishedPlainMysqlDetail>>;
  try {
    result = await readPublishedPlainMysqlDetail({
      onConfigDigest: observation.onConfigDigest,
      view: input.view,
      connectionId: input.view.executionSource.connectionId,
      requestArgs: input.requestArgs,
      effectiveLimit: input.effectiveLimit,
      hasForcedPolicy: input.hasForcedPolicy,
      ...(input.forcedFilters ? { forcedFilters: input.forcedFilters } : {}),
      leaseCurrent,
      revalidate,
      onConnectionAttempt() {
        if (requestWouldHitUpstreamSemanticExecution("lucy_query")) {
          trackUpstreamSemanticEnter();
          trackingLocalRead = true;
        }
      },
      signal: input.signal,
      ...(input.timeoutMs !== undefined ? { timeoutMs: input.timeoutMs } : {}),
      traceId: input.traceId
    });
  } finally {
    if (trackingLocalRead) trackUpstreamSemanticLeave();
  }
  if (result.status === "not_applicable") return false;

  let argsSummary = input.argsSummary;
  let responseBody: string;
  let failureFeedback: InquiryFeedbackContext | undefined;
  const commitGuard = result.status === "ok" ? result.commitGuard : undefined;
  if (result.status === "unavailable") {
    const detailExecution = result.detailExecution ?? unknownDetailExecution();
    const connectionAttempted = result.connectionAttempted === true;
    // A client cancellation says nothing about the health of the shared connection.
    if (!connectionAttempted || input.signal.aborted || input.res.destroyed) {
      input.circuitPermit?.cancel();
    } else {
      const cause = detailExecution.cause;
      const directRead = detailExecution.dispatch.directRead;
      const failed = cause === "deadline" || cause === "interrupt"
        || (cause === "unknown" && directRead === "unconfirmed");
      input.circuitPermit?.complete(failed);
    }
    const built = buildRawDetailUnavailableRpc({
      requestId: input.requestId,
      traceId: input.traceId,
      detailExecution
    });
    argsSummary = { ...(argsSummary ?? {}), ...built.argsSummaryPatch };
    responseBody = built.body;
    failureFeedback = built.failureFeedback;
  } else {
    input.circuitPermit?.complete(false);
    argsSummary = attachSuccessfulDetailExecutionToArgsSummary(argsSummary, {
      elapsedMs: Date.now() - input.start,
      rowCount: result.payload.totalRows
    });
    responseBody = JSON.stringify({
      jsonrpc: "2.0",
      id: input.requestId,
      result: {
        content: [{ type: "text", text: JSON.stringify(result.payload) }]
      }
    });
  }

  // Synthetic local response: same content type KTX would return, passed
  // through the existing metadata, answer_verifiability, projection, audit
  // and budget settlement pipeline.
  const localUpstream = {
    statusCode: 200,
    headers: { "content-type": "application/json" }
  } as unknown as IncomingMessage;
  try {
    await writeLucySemanticResponse(
      input.identity,
      localUpstream,
      responseBody,
      input.res,
      input.requestId,
      "lucy_query",
      input.requestArgs,
      input.start,
      input.requestMeta,
      argsSummary,
      input.queryMeta,
      input.queryTables,
      input.traceId,
      undefined,
      {
        toolProfile: input.toolProfile,
        scopeIntersectionEmpty: input.scopeIntersectionEmpty,
        originalUserFilters: input.originalUserFilters,
        argsBeforeRewrite: input.argsBeforeRewrite,
        requestPinnedCaliber: input.requestPinnedCaliber,
        sourceSelection: input.sourceSelection,
        forcedFilters: input.forcedFilters,
        detailAdaptation: input.adaptation,
        directRawDetailAdapter: "lucy_mysql_raw_detail",
        onDetailAudit: observation.onAudit,
        failureFeedback,
        directRead: result.status === "ok" ? "sent" : result.detailExecution?.dispatch.directRead,
        budgetTicket: input.budgetTicket,
        budgetAutoEscape: input.budgetAutoEscape,
        queryGuardWarning: input.queryGuardWarning,
        connectionId: input.view.executionSource.connectionId,
        ...(commitGuard ? { beforeCommit: commitGuard } : {})
      }
    );
  } finally {
    if (result.status === "ok") result.dispose();
  }
  return true;
}

/** REQ-030-114 — 对象正文收集：逐对象 ACL 复核（严格：任一必需对象无权 → 整任务不可用）。 */
interface ContextDeliveryItem {
  ref: string;
  kind: "wiki" | "skill" | "semantic";
  version: string | null;
  body: string;
}

function contextBodyFingerprint(body: string): string {
  return createHash("sha256").update(body).digest("hex").slice(0, 12);
}

/** 目录仅暴露当前身份有权发现且引用存在的任务（逐对象独立发现权限，不泄露隐藏任务）。 */
async function filterDiscoverableContextTasks(input: {
  identity: Identity;
  tasks: ContextTask[];
  contentRoot: string;
  connectionId: string;
  sourceName: string;
}): Promise<ContextTask[]> {
  const visible: ContextTask[] = [];
  for (const task of input.tasks) {
    if (!Array.isArray(task.objects) || task.objects.length === 0) continue;
    let ok = true;
    for (const object of task.objects) {
      if (object.kind === "wiki") {
        const { decision } = await canAccessWikiKey(input.identity, object.ref, "discover");
        if (!decision.allowed) { ok = false; break; }
      } else if (object.kind === "skill") {
        const skill = await getSkillByUri(`lucy-skill://${object.ref}`, undefined, undefined, { fresh: true });
        if (!skill || !(await canAccessSkill(input.identity, skill, "discover")).allowed) { ok = false; break; }
      } else {
        const body = await readSemanticMeasureDescription(input.contentRoot, input.connectionId, input.sourceName, object.ref);
        if (body === null) { ok = false; break; }
      }
    }
    if (ok) visible.push(task);
  }
  return visible;
}

/**
 * REQ-030-114 — 主调用成功后的附带投递（fail-open：任何内部异常→原文返回，
 * 即「省略新增内容」，不阻断主结果）。
 *
 * 门：会话显式声明 `lucy/contextBlocks` v1。预算：B=8192 增量字节、N=2、
 * D=500ms（t0=主结果就绪即本函数入口；超时→省略新增）。
 * lucy_query：有效任务→businessContext（无任务/未知→基集，本切片无来源级
 * 绑定注册→省略）；永无目录。
 * lucy_read_source：absent/unknown→contextTasks 目录（放不下整块省略）；
 * 有效任务→businessContext，不返回目录。
 */
async function maybeAppendContextDelivery(input: {
  identity: Identity;
  toolName: string;
  toolArgs: Record<string, unknown>;
  contextTask: string | undefined;
  sessionId: string | undefined;
  currentBody: string;
}): Promise<string> {
  try {
    if (getSessionContextBlocks(input.sessionId) !== 1) return input.currentBody;
    const envelope = JSON.parse(input.currentBody) as Record<string, unknown>;
    const result = envelope.result as Record<string, unknown> | undefined;
    if (!result || typeof result !== "object" || result.isError === true) return input.currentBody;
    const content = result.content;
    if (!Array.isArray(content)) return input.currentBody;
    const t0 = Date.now();
    const deadline = t0 + CONTEXT_DELIVERY_BUDGETS.D_MS;
    const sourceRefs = await extractSourceRefs(input.toolName, input.toolArgs).catch(() => [] as SourceRef[]);
    const first = sourceRefs[0];
    if (!first?.connectionId || !first?.sourceName) return input.currentBody;
    const contentRoot = (await loadContentPaths()).configDir;
    const tasks = await loadTasks(contentRoot, first.connectionId, first.sourceName);
    const resolved = resolveContextTask(tasks, input.contextTask, first.sourceName);
    if (Date.now() > deadline) return input.currentBody;

    if (resolved.kind === "ok") {
      const items: ContextDeliveryItem[] = [];
      let unavailable = false;
      let timedOut = false;
      for (const object of resolved.task.objects) {
        if (Date.now() > deadline) { timedOut = true; break; }
        if (object.kind === "wiki") {
          const { page, decision } = await canAccessWikiKey(input.identity, object.ref);
          if (!decision.allowed || !page) { unavailable = true; break; }
          items.push({ ref: object.ref, kind: "wiki", version: contextBodyFingerprint(page.body), body: page.body });
        } else if (object.kind === "skill") {
          const skill = await getSkillByUri(`lucy-skill://${object.ref}`, undefined, undefined, { fresh: true });
          if (!skill) { unavailable = true; break; }
          const decision = await canAccessSkill(input.identity, skill, "read");
          if (!decision.allowed) { unavailable = true; break; }
          items.push({ ref: object.ref, kind: "skill", version: contextBodyFingerprint(skill.content), body: skill.content });
        } else {
          const body = await readSemanticMeasureDescription(contentRoot, first.connectionId, first.sourceName, object.ref);
          if (body === null) { unavailable = true; break; }
          items.push({ ref: object.ref, kind: "semantic", version: contextBodyFingerprint(body), body });
        }
      }
      if (timedOut || Date.now() > deadline) {
        // 已获授权任务正文超时：按正文状态处理，省略新增内容，不得回退返回目录。
        return input.currentBody;
      }
      if (!unavailable) {
        const built = buildBusinessContextBlock(items);
        if (built.block) return appendBlockToResult(input.currentBody, built.block);
      }
      // 任务不可用（无正文权/引用缺失等）：按省略任务处理（query→原响应；read_source→按发现权限的目录）。
    }

    if (input.toolName !== "lucy_read_source") return input.currentBody;
    const visibleTasks = await filterDiscoverableContextTasks({
      identity: input.identity,
      tasks,
      contentRoot,
      connectionId: first.connectionId,
      sourceName: first.sourceName
    });
    if (Date.now() > deadline) return input.currentBody;
    const directory = buildDirectoryBlock(visibleTasks);
    if (!directory.block || directory.bytes > CONTEXT_DELIVERY_BUDGETS.B_BYTES) return input.currentBody;
    return appendBlockToResult(input.currentBody, directory.block);
  } catch {
    return input.currentBody;
  }
}

function appendBlockToResult(currentBody: string, block: string): string {
  const envelope = JSON.parse(currentBody) as Record<string, unknown>;
  const result = envelope.result && typeof envelope.result === "object" && !Array.isArray(envelope.result)
    ? (envelope.result as Record<string, unknown>)
    : {};
  const existingContent = Array.isArray(result.content) ? result.content : [];
  envelope.result = { ...result, content: [...existingContent, { type: "text", text: block }] };
  return JSON.stringify(envelope);
}

// res.end() may stage bytes for the response gate. A completed upstream
// request alone is not local MCP progress if the gate or client rejected it.
function noteMcpProgressOnDelivery(res: ServerResponse): void {
  const noteDelivered = () => {
    if (res.statusCode >= 200 && res.statusCode < 300 && !responseDenied(res)) advanceChannelProgress("mcp");
  };
  if (res.writableFinished) noteDelivered();
  else res.once("finish", noteDelivered);
}

async function writeLucySemanticResponse(
  identity: Identity,
  upstream: IncomingMessage,
  upstreamBody: string,
  res: ServerResponse,
  requestId: string | number,
  toolName: string,
  toolArgs: unknown,
  start: number,
  requestMeta: Partial<Parameters<typeof writeLog>[0]>,
  argsSummary: Record<string, unknown> | undefined,
  queryMeta: Partial<Parameters<typeof writeLog>[0]>,
  queryTables: string[],
  traceId: string,
  session: UpstreamSessionState | undefined,
  options: {
    toolProfile?: ToolProfile;
    scopeIntersectionEmpty?: boolean;
    originalUserFilters?: unknown;
    argsBeforeRewrite?: Record<string, unknown>;
    requestPinnedCaliber?: RequestPinnedCaliberEvidence;
    sourceSelection?: SourceSelectionDisclosure;
    forcedFilters?: unknown;
    detailAdaptation?: LucyDetailQueryAdaptation;
    /** True when this response came from the local plain-MySQL raw-detail reader. */
    directRawDetailAdapter?: "lucy_mysql_raw_detail";
    onDetailAudit?: (detail: unknown, delivered: boolean) => void;
    directRead?: Parameters<typeof buildRawDetailUnavailableRpc>[0]["detailExecution"]["dispatch"]["directRead"];
    /** Final async revalidation immediately before the first response write. */
    beforeCommit?: () => Promise<
      | { ok: true }
      | { ok: false; detailExecution: Parameters<typeof buildRawDetailUnavailableRpc>[0]["detailExecution"] }
    >;
    budgetTicket?: BudgetTicket;
    /** REQ-0125／D5：自动续窗披露，写入 `_meta.lucy.budgetAutoEscape`。 */
    budgetAutoEscape?: { applied: boolean; rounds: BudgetAutoEscapeRound[] };
    queryGuardWarning?: QueryGuardWarning;
    queryGuardConfig?: QueryGuardConfig;
    connectionId?: string;
    failureFeedback?: InquiryFeedbackContext;
    rowPolicyScopedReadSource?: boolean;
    /** REQ-0282 §3.2.3 — pinned downlink projection snapshot. */
    readSourceBundle?: CoherentReadSourceBundle;
    /** REQ-030-114 — 校验后捕获的任务标识（代理消费，不传 KTX）。 */
    contextTask?: string;
  } = {}
): Promise<void> {
  const originalBody = upstreamBody;
  const contentType = String(upstream.headers["content-type"] ?? "");
  const sourceRefs = await extractSourceRefs(toolName, toolArgs).catch(() => []);
  const dialectConnectionId =
    options.connectionId || toolConnectionId(toolArgs) || sourceRefs[0]?.connectionId;
  const dialectEngine = await resolveToolConnectionEngine(dialectConnectionId);
  // Spec 20261107 D13／R3／N1 — 实际上游 HTTP；必为 number；禁止 ?? 200。
  // status 缺失／非有限 → NaN，使 isEmptyResultNextStepEligible 失败（不得冒充 200）。
  const rawUpstreamStatus = upstream.statusCode;
  const upstreamHttpStatus =
    typeof rawUpstreamStatus === "number" && Number.isFinite(rawUpstreamStatus)
      ? rawUpstreamStatus
      : Number.NaN;
  const upstreamFailure = classifyUpstreamFailure(upstream.statusCode, contentType, originalBody, requestId, session);
  if (upstreamFailure) {
    await writeUpstreamFailureResponse(upstreamFailure, {
      identity,
      upstream,
      res,
      requestId,
      toolName,
      start,
      requestMeta,
      argsSummary,
      queryMeta,
      tables: [...new Set([...sourceRefs.map((ref) => ref.physicalTable), ...queryTables])],
      sourceRefs,
      traceId,
      executionArgs: canonicalExecutionArgsRecord(toolArgs)
    });
    return;
  }
  let body = originalBody;
  let metaFailed: string | undefined;
  let compilerReason: string | undefined;
  let emptyResultError = false;
  let semanticFailureContext: InquiryFeedbackContext | undefined = options.failureFeedback;
  let semanticDialectRecovery: DetailRecovery | undefined;
  let semanticDialectRetryable: boolean | undefined;
  let dialectClassification: DialectClassification | undefined;
  let observedUpstreamPayload: unknown;
  let preservedGeneratedSql: string | undefined;
  // Buffered tools/call responses are always normalized to application/json when
  // rewrite succeeds. Re-emitting a finite SSE frame with Content-Length +
  // keep-alive causes Streamable HTTP clients (Cursor / Claude Code) to wait for
  // stream end and surface MCP -32001 Request timed out even though KTX finished.
  let forceJson = false;
  // REQ-0221：rowCap 限额上下文（requestedLimit 取改写前原始值；其余照抄 guardrails 口径）。
  const rowCapLimitContext: RowCapLimitContext = {
    requestedLimit: options.argsBeforeRewrite?.limit,
    effectiveLimit: numericLimitForWorkload(
      toolArgs && typeof toolArgs === "object" && !Array.isArray(toolArgs)
        ? (toolArgs as Record<string, unknown>).limit
        : undefined,
      identity.workloadClass
    ),
    maxLimit: resolveQueryLimitPolicy(identity.workloadClass).maxLimit,
    workloadClass: resolveWorkloadClass(identity.workloadClass)
  };

  try {
    const enrichWithNextStep = async (payload: unknown): Promise<unknown> => {
      if (toolName === "lucy_query") {
        if (!isJsonRpcShaped(payload)) throw new Error("missing JSON-RPC result or error");
        const envelope = payload as Record<string, unknown>;
        if (![envelope.result, envelope.error].some((value) => value && typeof value === "object" && !Array.isArray(value))) {
          throw new Error("invalid JSON-RPC result or error");
        }
        observedUpstreamPayload = payload;
      }
      const enveloped = ensureJsonRpcEnvelope(payload, requestId);
      const resultRecord =
        enveloped
        && typeof enveloped === "object"
        && !Array.isArray(enveloped)
        && (enveloped as Record<string, unknown>).result
        && typeof (enveloped as Record<string, unknown>).result === "object"
        && !Array.isArray((enveloped as Record<string, unknown>).result)
          ? ((enveloped as Record<string, unknown>).result as Record<string, unknown>)
          : undefined;
      const inspectedEarly = inspectRowsAndColumns(resultRecord ?? payload);
      emptyResultError = toolName === "lucy_query" && resultRecord?.isError === true && inspectedEarly.rows === 0;
      // Spec 20261107 D13／D5／R2-02／R3 —— 统一成功判定通过后才求值。
      // 顺序：isEmptyResultNextStepEligible → allowedToolNames → build／注入。
      const shouldResolveVisibleTools = isEmptyResultNextStepEligible({
        status: upstreamHttpStatus,
        result: resultRecord,
        toolName,
        rowCount: inspectedEarly.rows
      });
      const visibleTools = shouldResolveVisibleTools
        ? await allowedToolNames(identity).catch(() => [] as string[])
        : ([] as string[]);
      let reachabilityGates: Omit<NextToolReachabilityGates, "allowedTools"> | undefined;
      let verifiedField: string | undefined;
      if (shouldResolveVisibleTools) {
        const primaryRef = sourceRefs[0];
        const targetConn = options.connectionId || toolConnectionId(toolArgs) || primaryRef?.connectionId;
        const targetSrc = primaryRef?.sourceName;
        const resolvedPerms = await effectivePermissions(identity).catch(() => null);
        const { admitReadSourceDiscovery } = await import("./field-exposure-discovery.js");
        const exposureAdmit = await admitReadSourceDiscovery({
          connectionId: targetConn,
          schema: primaryRef?.schema,
          sourceName: targetSrc
        }).catch(() => ({ allow: false as const }));
        // argsBeforeRewrite is the provenance input. Compare independently with
        // the actual tool arguments, without assuming the first RLS term is user input.
        if (exposureAdmit.allow && resolvedPerms?.ok && sourceRefs.length === 1 &&
            primaryRef?.schema && targetSrc && targetConn && targetConn === primaryRef.connectionId &&
            !options.scopeIntersectionEmpty && !options.directRawDetailAdapter) {
          const executed = (toolArgs as { filters?: unknown } | undefined)?.filters;
          const field = verifiedFilterField(
            summarizeFilters(options.originalUserFilters), summarizeFilters(executed), targetSrc
          );
          if (field) {
            const exposure = loadExposureSet(targetConn, primaryRef.schema, targetSrc, exposureAdmit.snapshot);
            const column = normalizeColumnName(field.slice(targetSrc.length + 1));
            if (exposure.state !== "unavailable" && !exposure.excluded.has(column)) verifiedField = field;
          }
        }
        reachabilityGates = {
          connectionId: targetConn,
          sourceName: targetSrc,
          capabilities: resolvedPerms?.ok ? resolvedPerms.permissions.capabilities : undefined,
          fieldExposureHealthy: exposureAdmit.allow,
          sourcePresentAndEnabled: sourceRefs.length > 0
        };
      }
      return withLucyResultMeta(
        payload,
        requestId,
        toolName,
        options.argsBeforeRewrite ?? toolArgs,
        sourceRefs,
        visibleTools,
        options.originalUserFilters,
        options.scopeIntersectionEmpty === true,
        upstreamHttpStatus,
        options.detailAdaptation,
        options.budgetAutoEscape,
        identity.workloadClass,
        options.queryGuardWarning,
        options.queryGuardConfig,
        options.directRawDetailAdapter,
        reachabilityGates,
        verifiedField,
        options.toolProfile
      );
    };

    const originalEnvelopeWire = contentType.includes("text/event-stream")
      ? extractSseJsonRpcResponseRaw(originalBody, requestId)
      : contentType.includes("application/json")
        ? originalBody
        : undefined;

    // REQ-0222：仅 lucy_query 成功路径需要；计算失败已在 resolve 内降级。
    const partitionScan = toolName === "lucy_query"
      ? await resolvePartitionScanDisclosure({
          identity,
          sourceRefs,
          originalUserFilters: options.originalUserFilters,
          argsBeforeRewrite: options.argsBeforeRewrite
        })
      : undefined;
    const avOptions = {
      ...options,
      limitContext: rowCapLimitContext,
      ...(partitionScan ? { partitionScan } : {})
    };

    if (contentType.includes("text/event-stream")) {
      const payload = decodeSseMessage(originalBody, requestId);
      if (!payload) throw new Error("missing SSE data frame");
      // LUCY-037 C-02 — drop segment conditional-aggregation rows whose every
      // measure is null before enrichment; AV must project onto the filtered wire.
      const segmentRows = applySegmentNullMeasureRowFilter({
        toolName,
        args: options.argsBeforeRewrite ?? toolArgs,
        payload
      });
      const wireForAnswerVerifiability = segmentRows.disclosure
        ? JSON.stringify(segmentRows.payload)
        : originalEnvelopeWire;
      const enriched = await enrichWithNextStep(segmentRows.payload);
      body = JSON.stringify(enriched);
      forceJson = true;
      // P0-4／SC-21／C2 — SSE 最终写回与 JSON 同一装配合同；缺 raw → B-ASSEMBLE。
      const beforeAnswerVerifiability = body;
      body = applyLucyQueryAnswerVerifiabilityOrFailClosed({
        toolName,
        originalEnvelopeWire: wireForAnswerVerifiability,
        enriched,
        requestId,
        sourceRefs,
        upstreamHttpStatus,
        options: avOptions,
        currentBody: body
      });
      if (body !== beforeAnswerVerifiability) semanticFailureContext = {
        origin: "local", reason: "answer_verifiability_assemble_failed", category: "governance", traceId
      };
    } else if (contentType.includes("application/json")) {
      const segmentRows = applySegmentNullMeasureRowFilter({
        toolName,
        args: options.argsBeforeRewrite ?? toolArgs,
        payload: JSON.parse(originalBody)
      });
      const wireForAnswerVerifiability = segmentRows.disclosure
        ? JSON.stringify(segmentRows.payload)
        : originalEnvelopeWire;
      const enriched = await enrichWithNextStep(segmentRows.payload);
      body = JSON.stringify(enriched);
      forceJson = true;
      const beforeAnswerVerifiability = body;
      body = applyLucyQueryAnswerVerifiabilityOrFailClosed({
        toolName,
        originalEnvelopeWire: wireForAnswerVerifiability,
        enriched,
        requestId,
        sourceRefs,
        upstreamHttpStatus,
        options: avOptions,
        currentBody: body
      });
      if (body !== beforeAnswerVerifiability) semanticFailureContext = {
        origin: "local", reason: "answer_verifiability_assemble_failed", category: "governance", traceId
      };
    } else {
      throw new Error(`unsupported content-type:${contentType || "<missing>"}`);
    }
    if (toolName === "lucy_query" && options.detailAdaptation?.mode === "grain_row_projection") {
      const originalArgs = options.argsBeforeRewrite ?? toolArgs;
      const dimensions = isPlainRecord(originalArgs) ? originalArgs.dimensions : undefined;
      const projected = projectDetailResult(body, dimensions, {
        injectedCountColumn: options.detailAdaptation.injectedMeasure?.name,
        isDirectRawDetail: Boolean(options.directRawDetailAdapter)
      });
      if (projected === null) throw new Error("detail_result_projection_unavailable");
      body = projected;
    }
  } catch (err) {
    // REQ-0219 §2.1 — err.message 可能含外部内容，替换为受控占位。
    const validProtocolReply = isJsonRpcShaped(decodeUpstreamPayload(originalBody, contentType, requestId));
    metaFailed = formatAuditErrorWithExternal("lucy_result_meta_failed", err instanceof Error ? err.message : String(err));
    // REQ-030-012 / D22 — 发现面裁剪失败路径禁止原文透传；meta 失败时对 read_source 亦 fail-closed。
    if (toolName === "lucy_read_source") {
      semanticFailureContext = { origin: "local", reason: "field_exposure_unavailable", category: validProtocolReply ? "governance" : "unknown", traceId };
      body = renderFailureBody({
        jsonrpc: "2.0",
        id: requestId,
        result: {
          isError: true,
          content: [{ type: "text", text: "field_exposure_unavailable" }],
          ...(dialectEngine === "starrocks"
            ? { detail: { dialectHint: starRocksFailClosedDialectHint() } }
            : {})
        }
      }, { origin: "local", reason: "field_exposure_unavailable", category: validProtocolReply ? "governance" : "unknown", traceId });
      forceJson = true;
    } else if (toolName === "lucy_query" && upstreamHttpStatus === 200) {
      // P0-4／D6／B-ASSEMBLE — HTTP 200 成功查数路径禁止回落原文静默无块。
      semanticFailureContext = { origin: "local", reason: "answer_verifiability_assemble_failed", category: validProtocolReply ? "governance" : "unknown", traceId };
      body = buildAnswerVerifiabilityErrorEnvelope({
        requestId,
        reason: "answer_verifiability_assemble_failed",
        detail: metaFailed
      });
      forceJson = true;
    } else {
      body = originalBody;
    }
  }

  // REQ-030-012 — lucy_read_source 下行列裁剪（与 Hive 共用 field-exposure-discovery）。
  if (toolName === "lucy_read_source" && !metaFailed) {
    try {
      const { trimDiscoveryPayload } = await import("./field-exposure-discovery.js");
      const argsRecord = toolArgs && typeof toolArgs === "object" && !Array.isArray(toolArgs)
        ? (toolArgs as Record<string, unknown>)
        : {};
      const primary = sourceRefs[0];
      const parsedBody = JSON.parse(body) as unknown;
      const trimmed = await trimDiscoveryPayload({
        toolName,
        payload: parsedBody,
        connectionId:
          primary?.connectionId ??
          (typeof argsRecord.connectionId === "string" ? argsRecord.connectionId : undefined),
        schema: primary?.schema,
        sourceName:
          primary?.sourceName ??
          (typeof argsRecord.sourceName === "string"
            ? argsRecord.sourceName
            : typeof argsRecord.source === "string"
              ? argsRecord.source
              : undefined),
        carrierKind: "read_source_columns",
        engine: dialectEngine,
        rowPolicyScopedReadSource: options.rowPolicyScopedReadSource,
        snapshot: options.readSourceBundle?.fieldExposureSnapshot,
        ...pinnedReadSourceAuthority(
          options.readSourceBundle,
          primary?.connectionId ?? (typeof argsRecord.connectionId === "string" ? argsRecord.connectionId : undefined),
          primary?.sourceName ?? (typeof argsRecord.sourceName === "string" ? argsRecord.sourceName : undefined)
        )
      });
      if (!trimmed.ok) {
        semanticFailureContext = { origin: "local", reason: trimmed.reason, category: "governance", traceId };
        body = renderFailureBody({
          jsonrpc: "2.0",
          id: requestId,
          result: {
            isError: true,
            content: [{ type: "text", text: trimmed.reason }],
            ...(trimmed.dialectHint ? { detail: { dialectHint: trimmed.dialectHint } } : {})
          }
        }, { origin: "local", reason: trimmed.reason, category: "governance", traceId });
        forceJson = true;
      } else {
        const argsRecordForRedact = toolArgs && typeof toolArgs === "object" && !Array.isArray(toolArgs)
          ? (toolArgs as Record<string, unknown>)
          : {};
        const redactConn =
          primary?.connectionId ??
          (typeof argsRecordForRedact.connectionId === "string" ? argsRecordForRedact.connectionId : undefined);
        const redactSource =
          primary?.sourceName ??
          (typeof argsRecordForRedact.sourceName === "string" ? argsRecordForRedact.sourceName : undefined);
        const payload =
          redactConn === OPS_EVIDENCE_CONNECTION_ID && isOpsEvidenceGovernanceSource(redactSource)
            ? redactGovernanceSnapshotIdFromReadSource(trimmed.payload)
            : trimmed.payload;
        body = JSON.stringify(payload);
        forceJson = true;
      }
    } catch {
      semanticFailureContext = { origin: "local", reason: "field_exposure_unavailable", category: "governance", traceId };
      body = renderFailureBody({
        jsonrpc: "2.0",
        id: requestId,
        result: {
          isError: true,
          content: [{ type: "text", text: "field_exposure_unavailable" }],
          ...(dialectEngine === "starrocks"
            ? { detail: { dialectHint: starRocksFailClosedDialectHint() } }
            : {})
        }
      }, { origin: "local", reason: "field_exposure_unavailable", category: "governance", traceId });
      forceJson = true;
    }
  }

  // REQ-0372 G4 (B5 / m2) — capture raw upstream error bytes BEFORE any body mutation
  // (applyDialectRecovery / filter_pushdown / withRecovery / finalizeDecodedFailure)
  // so audit `errorDetail` reflects real upstream payload size & sha256, never rewritten Chinese fallback.
  const extractRawUpstreamErrorForAudit = (): string | undefined => {
    const candidate = observedUpstreamPayload ?? (() => {
      try {
        return JSON.parse(originalBody) as unknown;
      } catch {
        return decodeSseMessage(originalBody) as unknown;
      }
    })();
    if (isPlainRecord(candidate)) {
      const err = candidate.error;
      const result = isPlainRecord(candidate.result) ? candidate.result : undefined;
      if (err !== undefined && err !== null) return JSON.stringify(err);
      if (result?.isError === true) {
        return JSON.stringify(result.content ?? result.structuredContent ?? result);
      }
      return undefined;
    }
    return originalBody.trim() ? originalBody : undefined;
  };
  const preMutationUpstreamErrorText = extractRawUpstreamErrorForAudit();

  // REQ-0246 D2/D4 — 方言归因必须先于过滤下推守卫。命中方言错误时不得
  // 替换为“过滤条件下推”hint；D4 的每问询收敛也只在这里计数。
  if (toolName === "lucy_query" && (dialectEngine === "sqlserver" || dialectEngine === "starrocks")) {
    let dialectPayload = observedUpstreamPayload;
    if (dialectPayload === undefined) {
      try {
        dialectPayload = JSON.parse(originalBody) as unknown;
      } catch {
        dialectPayload = undefined;
      }
    }
    if (dialectPayload !== undefined) {
      let knownSchemas: ReadonlySet<string> | undefined;
      if (dialectEngine === "sqlserver" && hasSqlServerDialectSignal(dialectPayload) && dialectConnectionId) {
        try {
          const projectRoot = await resolveProjectRoot();
          knownSchemas = (await resolveKnownSchemas(projectRoot, dialectConnectionId)).schemas;
        } catch {
          knownSchemas = undefined;
        }
      }
      dialectClassification = classifyUpstreamDialectError({
        engine: dialectEngine,
        payload: dialectPayload,
        knownSchemas
      }) ?? undefined;
    }

    if (dialectClassification) {
      let retryable = dialectClassification.retryable;
      let hint = dialectClassification.hint;
      if (dialectClassification.engine === "starrocks") {
        const sourceName = sourceRefs[0]?.sourceName
          ?? (toolArgs && typeof toolArgs === "object" && !Array.isArray(toolArgs)
            ? firstStringField(toolArgs as Record<string, unknown>, ["sourceName", "source"])
            : undefined)
          ?? "-";
        const decision = await consumeDialectHint(
          dialectConvergenceKey({
            identityId: identity.userId,
            turnScope: dialectTurnScope({
              turnId: requestMeta.lucyTurnId,
              credential: identity.tokenHashPrefix ?? identity.userId,
              sessionId: requestMeta.lucySessionId
            }),
            connectionId: dialectConnectionId ?? "-",
            sourceName,
            subtype: dialectClassification.subtype
          }),
          dialectClassification.hint
        );
        retryable = decision.retryable;
        hint = decision.hint;
      }
      semanticDialectRetryable = retryable;
      semanticDialectRecovery = {
        owner: dialectClassification.owner, action: dialectClassification.action,
        phase: "executing", executionStatus: "failed", traceId, hint
      };
      const applied = applyDialectRecovery(body, dialectClassification, { traceId, retryable, hint });
      if (applied.changed) {
        body = applied.body;
        forceJson = true;
      }
    }
  }

  if (toolName === "lucy_query" && !dialectClassification && filterPushdownGuardEnabled() && isFilterPushdownText(body)) {
    let originalParsed: unknown;
    try {
      originalParsed = JSON.parse(originalBody);
    } catch {
      originalParsed = undefined;
    }
    const sql = extractSqlFromToolResult(originalParsed);
    compilerReason = "filter_pushdown";
    preservedGeneratedSql = sql?.trim() ? sql : undefined;
    const visible = new Set(sourceRefs.map((ref) => ref.sourceName).filter((name): name is string => Boolean(name)));
    // B15：过滤下推的修复提示同样要走可用性闭环 —— 只推荐真实存在、
    // 主体可见、语义可编译且参数形态合法的来源。
    const { evidence: pushdownEvidence } = await collectRepairEvidence({
      toolArgs: (toolArgs ?? undefined) as Record<string, unknown> | undefined,
      candidateSources: [...visible],
      visibleSources: visible,
      callable: true,
      knownExisting: visible
    });
    const pushdownClosure = buildRepairClosure({
      failureDimension: "过滤条件下推",
      candidates: pushdownEvidence,
      availableCandidates: [...visible]
    });
    const hint =
      (pushdownClosure.usableTargets.length > 0
        ? repairHint(
            { failureDimension: "过滤条件下推", suggestedSources: pushdownClosure.usableTargets },
            visible
          )
        : null) ??
      (pushdownClosure.usableTargets.length === 0 && pushdownClosure.rejected.length > 0
        ? pushdownClosure.text
        : null) ??
      "这次过滤条件无法下推。请改成等值、包含或枚举条件后再查。";
    semanticFailureContext = { origin: "local", reason: "filter_pushdown", category: "input", traceId };
    body = renderFailureBody({
      jsonrpc: "2.0",
      id: requestId,
      result: {
        isError: true,
        content: [{ type: "text", text: hint }]
      }
    }, { origin: "local", reason: "filter_pushdown", category: "input", traceId }, { visiblePrefix: hint });
    forceJson = true;
  }

  // A local failure already carries the reader's decision, including the
  // deliberate absence of recovery on revocation. Never infer a KTX retry.
  const observedRecovery = toolName === "lucy_query" && !options.directRawDetailAdapter ? recoveryForUpstreamResponse({
    payload: observedUpstreamPayload,
    upstreamStatus: upstreamHttpStatus,
    notExecuted: Boolean(compilerReason),
    traceId
  }) : undefined;
  // Keep local, authorization, dialect, transport and unknown-execution decisions authoritative.
  const aggregateReason = observedRecovery?.executionStatus === "failed" && upstreamHttpStatus === 200
    && !semanticFailureContext && !dialectClassification && !options.directRead
    ? aggregateFailureReason(observedUpstreamPayload, toolArgs) : undefined;
  // REQ-0372 G4 (B5) — strict allowlisted string-filter compile error classification.
  const filterCompileReason = observedRecovery?.executionStatus === "failed" && upstreamHttpStatus === 200
    && !semanticFailureContext && !dialectClassification && !aggregateReason && !options.directRead
    ? classifyUpstreamFilterCompileError(observedUpstreamPayload, options.argsBeforeRewrite ?? toolArgs)
    : undefined;
  const recovery: DetailRecovery | undefined = aggregateReason && observedRecovery
    ? { ...observedRecovery, owner: "asker", action: "fix_input", hint: aggregateHints[aggregateReason].action }
    : filterCompileReason && observedRecovery
      ? {
          ...observedRecovery,
          owner: "asker",
          action: "fix_input",
          hint: "请改用结构化 filters（field 使用 sourceName.field、省略库名前缀），或先调用 data_schema_get 核对可用列名后再重试。"
        }
      : observedRecovery;
  if (recovery) {
    const rewritten = withRecovery(body, recovery);
    if (rewritten !== body) {
      body = rewritten;
      forceJson = true;
    }
  }

  // REQ-0372 B5: two-stage scrub-then-refine — always start with origin:"upstream"
  // on unscrubbed upstream body; finalizeDecodedFailure scrubs first and refines locally.
  const effectiveUpstreamReason = aggregateReason ?? filterCompileReason;
  const finalized = finalizeDecodedFailure(body, semanticFailureContext ?? {
    origin: "upstream",
    ...(effectiveUpstreamReason ? { category: "input" as const, reason: effectiveUpstreamReason } : {}),
    ...(dialectClassification ? { category: dialectClassification.owner === "governance" ? "governance" : "input" } : {}),
    traceId
  }, semanticDialectRecovery ?? recovery, filterCompileReason ? false : semanticDialectRetryable, Boolean(semanticDialectRecovery), upstreamHttpStatus >= 400);
  if (finalized !== body) { body = finalized; forceJson = true; }
  // REQ-0372 G4 (B5) — ensure post-scrub failure envelopes stably retain Lucy-owned
  // structured error-code fields (`reason`, `failureCategory`, `retryable`, `traceId`)
  // without breaking `observedRecovery` retryability on unknown errors.
  try {
    const postScrub = JSON.parse(body) as unknown;
    if (isPlainRecord(postScrub)) {
      const carrier = isPlainRecord(postScrub.result) && postScrub.result.isError === true
        ? postScrub.result
        : isPlainRecord(postScrub.error)
          ? postScrub.error
          : null;
      // Preserve non-object scalar/array `carrier.data` (REQ-0236/REQ-0259) without overwriting its type.
      if (carrier && (carrier.data === undefined || isPlainRecord(carrier.data))) {
        const dataRec = isPlainRecord(carrier.data) ? carrier.data : {};
        const fb = isPlainRecord(dataRec.feedback) ? dataRec.feedback : null;
        const derivedCategory = typeof fb?.category === "string"
          ? fb.category
          : filterCompileReason || aggregateReason
            ? "input"
            : "unknown";
        if (typeof dataRec.reason !== "string" || !dataRec.reason) {
          dataRec.reason = filterCompileReason ?? aggregateReason ?? "upstream_query_error";
        }
        if (typeof dataRec.failureCategory !== "string" || !dataRec.failureCategory) {
          dataRec.failureCategory = derivedCategory;
        }
        if (typeof dataRec.retryable !== "boolean") {
          if (filterCompileReason || aggregateReason) {
            dataRec.retryable = false;
          } else if (recovery) {
            dataRec.retryable = recovery.action === "retry_same_request";
          } else if (derivedCategory === "unknown") {
            dataRec.retryable = false;
          }
        }
        if (traceId && (typeof dataRec.traceId !== "string" || !dataRec.traceId)) {
          dataRec.traceId = traceId;
        }
        carrier.data = dataRec;
        body = JSON.stringify(postScrub);
        forceJson = true;
      }
    }
  } catch {
    // Keep already-scrubbed body on parse error
  }
  // Recreate only our own skip marker. Never copy arbitrary upstream metadata.
  if (emptyResultError && !semanticFailureContext && forceJson) {
    const safe = JSON.parse(body);
    if (isPlainRecord(safe?.result) && safe.result.isError === true) {
      safe.result._meta = { lucy: { next_step_skipped_reason: "result_is_error" } };
      body = JSON.stringify(safe);
    }
  }

  // res.end stages a buffer. Revalidate only after the durable prepare, at
  // the gate that actually releases it. Do not retry or replace a prepared success.
  const beforeCommit = options.beforeCommit;
  const markFailedRelease = () => {
    if (options.budgetTicket && (!options.budgetTicket.failedKind || options.budgetTicket.failedKind === "no_data")) {
      options.budgetTicket.failedKind = "tool_is_error";
    }
  };
  const release = options.directRawDetailAdapter ? observeResponseRelease(res, markFailedRelease, beforeCommit ? async () => {
    const verdict = await beforeCommit();
    if (verdict.ok) return;
    const built = buildRawDetailUnavailableRpc({
      requestId, traceId, detailExecution: verdict.detailExecution
    });
    argsSummary = { ...(argsSummary ?? {}), ...built.argsSummaryPatch };
    // A rejection after prepare bypasses the normal semantic-response path.
    const failedBody = finalizeDecodedFailure(built.body, built.failureFeedback);
    return { reason: "raw_detail_execution_unavailable", status: 200, body: Buffer.from(failedBody) };
  } : undefined) : undefined;

  // REQ-030-114 — 主调用成功后的附带投递（fail-open；能力门＋D 预算在 helper 内）。
  if ((toolName === "lucy_query" || toolName === "lucy_read_source")
      && (upstream.statusCode ?? 200) === 200
      && !metaFailed
      && toolArgs && typeof toolArgs === "object" && !Array.isArray(toolArgs)) {
    const deliveredBody = await maybeAppendContextDelivery({
      identity,
      toolName,
      toolArgs: toolArgs as Record<string, unknown>,
      contextTask: options.contextTask,
      sessionId: requestMeta.lucySessionId,
      currentBody: body
    });
    if (deliveredBody !== body) {
      body = deliveredBody;
      forceJson = true;
    }
  }

  const headers = forceJson ? bufferedJsonHeaders(upstream) : passthroughBodyHeaders(upstream);
  const responseBytes = Buffer.byteLength(body);
  headers["content-length"] = responseBytes;
  res.writeHead(upstream.statusCode ?? 200, headers);
  res.end(body);

  // A 4xx/5xx that still carries a JSON-RPC envelope keeps its own body, but the
  // audit row must reflect the failure rather than the enrichment outcome.
  const upstreamStatus = upstream.statusCode ?? 200;
  let outcome: "ok" | "error" = upstreamStatus >= 400 ? "error" : "ok";
  let errorDetail = upstreamStatus >= 400
    ? `upstream_status=${upstreamStatus}${metaFailed ? `;${metaFailed}` : ""}`
    : metaFailed;
  let parsedBody: Record<string, unknown> | undefined;
  let errorDetailReplaced = false;
  try {
    const parsed = (!metaFailed || contentType.includes("application/json"))
      ? JSON.parse(body) as Record<string, unknown>
      : decodeSseMessage(body) as Record<string, unknown> | undefined;
    parsedBody = parsed;
    const parsedError = parsed?.error;
    const parsedResult = parsed?.result as Record<string, unknown> | undefined;
    if (parsedError || parsedResult?.isError) {
      outcome = "error";
      // REQ-0219 §2.1 + REQ-0372 G4 — 外部错误文本（改写前的上游原始响应摘录）替换为受控占位；不存原文。
      if (errorDetail === undefined || errorDetail === null) {
        const rawExternalDetail = preMutationUpstreamErrorText ?? JSON.stringify(parsedError ?? parsedResult?.content);
        const { replaced } = replaceExternalErrorDetail(rawExternalDetail);
        errorDetail = replaced;
        errorDetailReplaced = true;
      }
    }
  } catch {
    // audit remains best-effort
  }

  const bufferedMeta = responseAuditMeta(Buffer.from(body), headers["content-type"], {
    toolName,
    rowCap: toolName === "lucy_query"
      ? numericLimitForWorkload((toolArgs as Record<string, unknown> | undefined)?.limit, identity.workloadClass)
      : undefined
  });
  // The finish listener settles the budget synchronously. Classify the
  // buffered outcome before yielding, with gate failures taking precedence.
  if (release && options.budgetTicket && !options.budgetTicket.failedKind) {
    if (outcome !== "ok" || compilerReason) markFailedRelease();
    else if (bufferedMeta.responseRowCount === 0) {
      options.budgetTicket.failedKind = "no_data";
    }
  }
  // A successful read is not evidence of delivery. Only this local adapter
  // waits for the response gate. Keep database row counts in detailExecution.
  const releaseFailure = release ? await release : undefined;
  if (releaseFailure) {
    outcome = "error";
    errorDetail = releaseFailure.reason;
    errorDetailReplaced = false;
  }
  const deliveredResult = parsedBody?.result;
  if (outcome === "ok" && !compilerReason && parsedBody?.id === requestId && isPlainRecord(deliveredResult)
      && (Array.isArray(deliveredResult.content) && deliveredResult.content.length > 0
        || isPlainRecord(deliveredResult.structuredContent))) {
    noteMcpProgressOnDelivery(res);
  }
  const structuredTables = sourceRefs.map((ref) => ref.physicalTable);
  const tables = [...new Set([...structuredTables, ...queryTables])];
  const responseMeta = releaseFailure ? { responseBytes: releaseFailure.bytes } : bufferedMeta;
  const decisionReason = releaseFailure ? releaseFailure.reason : dialectClassification
    ? dialectClassification.tag
    : compilerReason
      ? "filter_pushdown"
      : filterCompileReason
        ? filterCompileReason
        : outcome === "ok"
          ? (metaFailed
            ? "lucy_result_meta_failed"
            : (options.scopeIntersectionEmpty ? "scope_intersection_empty" : "allowed"))
          : await classifyUpstreamToolError(originalBody, toolArgs);
  // Local MySQL bypasses KTX. Its result is not evidence that KTX loaded this connection.
  if (outcome === "ok" && !compilerReason && !options.directRawDetailAdapter) {
    await recordSuccessfulQueryObservation(toolName, toolArgs);
  }
  // Spec 173 v0.3: attribution frozen at admission; no re-resolution at write time.
  const argsRecord = toolArgs && typeof toolArgs === "object" && !Array.isArray(toolArgs) ? toolArgs as Record<string, unknown> : {};
  const applied = compilerReason ? undefined : appliedLucyVersion(toolName, argsRecord, sourceRefs);
  const failureDimension = dialectClassification
    ? "用法与语义"
    : compilerReason
      ? "过滤条件下推"
      : classifyFailure({ outcome, decisionReason, errorDetail });
  // ─── 执行凭据（D1 / L25-09 §4.3(a) 第 9 行）─────────────────────────────
  // 上游响应**已被真实读取并解析**（上面的 JSON.parse / decodeSseMessage 已
  // 判定 `outcome`），因此这里登记的是观测到的事实，不是由 outcome 反推的
  // 结论：解析成功且无 error 信封 → 执行成功；解析到 error 信封或上游 4xx/5xx
  // → 执行已发生但失败。
  //
  // ⚠️ 编译器改写下推失败（compilerReason）时请求**未真正执行**，因此只记
  // `notExecuted`，不记 `failed` —— 那是入参/语义失败而非执行失败。
  const upstreamExecutionEvidence = executionEvidenceFromObservation(
    compilerReason || options.directRead === "not_sent"
      ? { notExecuted: true, authorizationAllowed: true }
      : recovery?.executionStatus === "unknown" || options.directRead === "unconfirmed"
        ? { authorizationAllowed: true }
        : outcome === "ok"
        ? { executed: true, authorizationAllowed: true }
        : { failed: true, authorizationAllowed: true }
  );
  // Spec 162 §8 / SC-20 — the new slow mark and the empty-result flag are
  // decided at write time so every consumer reads the same verdict.
  const slowVerdict = isSlowCall({ tool: toolName, durationMs: Date.now() - start });
  const resultEmpty = isEmptyResult({ outcome, responseRowCount: responseMeta.responseRowCount ?? null });
  // REQ-0122 D4／OQ-4：在结算前机读写 ticket.failedKind（成功有数 → 不写，全额 busy）。
  if (options.budgetTicket && !options.budgetTicket.failedKind) {
    if (outcome !== "ok" || Boolean(compilerReason)) {
      options.budgetTicket.failedKind = "tool_is_error";
    } else if (resultEmpty) {
      options.budgetTicket.failedKind = "no_data";
    }
  }
  // REQ-0219 D8 §2.2 — SQL 三字段：KTX 路径无数据库侧证据，sql_sent／sql_exec 一律 unknown；
  // sql_text 取 KTX 原始响应的锁定位置（附录 A.2：result.structuredContent.sql）。
  let ktxRawResponse: unknown;
  try {
    ktxRawResponse = contentType.includes("text/event-stream")
      ? decodeSseMessage(originalBody, requestId)
      : JSON.parse(originalBody);
  } catch {
    ktxRawResponse = undefined;
  }
  const sqlFields = observeSqlFields({
    toolName,
    outcome: compilerReason ? "denied" : outcome,
    ktxResponse: ktxRawResponse
  });
  const baseEntry: Parameters<typeof writeLog>[0] = {
    ts: new Date().toISOString(),
    userId: identity.userId,
    client: identity.client,
    tool: toolName,
    tables: tables.length > 0 ? tables : undefined,
    argsSummary,
    ...queryMeta,
    ...generatedSqlAuditFields(toolName, preservedGeneratedSql ? { result: { sql: preservedGeneratedSql } } : parsedBody),
    outcome,
    errorDetail,
    compilerReason,
    failureDimension: failureDimension || undefined,
    executionEvidence: upstreamExecutionEvidence,
    isSlowCall: slowVerdict.slow,
    slowBasis: slowVerdict.basis ?? undefined,
    resultEmpty,
    appliedVersion: applied?.appliedVersion,
    appliedBusinessDate: applied?.businessDate,
    appliedValueKind: applied?.valueKind,
    durationMs: Date.now() - start,
    ...responseMeta,
    requestId,
    traceId,
    ...requestMeta,
    ...(await auditMeta(identity, withUpstreamSessionNote(decisionReason, session))),
    // REQ-0219 D8 §2.2 — SQL 三字段（不进 CSV）
    sqlText: sqlFields.sqlText?.text ?? null,
    sqlOriginalBytes: sqlFields.sqlText?.originalBytes ?? null,
    sqlSha256: sqlFields.sqlText?.sha256 ?? null,
    sqlMissingReason: sqlFields.sqlMissingReason,
    sqlSent: sqlFields.sqlSent,
    sqlExec: sqlFields.sqlExec,
    // REQ-0219 §2.1 — 输出摘要白名单
    errorDetailReplaced: errorDetailReplaced || undefined,
    // REQ-0219 §2.1 — answer_verifiability 逐字段重建（只在成功 lucy_query 时存在）
    ...(toolName === "lucy_query" && outcome === "ok" ? extractAvAuditFields(body) : {}),
    // REQ-0219 D10 — 列名类型、Lucy 自生成 next_step 类型（取已发给 Agent 的响应）
    ...(outcome === "ok" ? extractOutputSummaryFields(parsedBody) : {})
  };
  recordAudit(baseEntry, sourceRefs, canonicalExecutionArgsRecord(toolArgs));
  options.onDetailAudit?.(argsSummary?.detailExecution, decisionReason === "allowed" && outcome === "ok");
  const traceArgsSummary = semanticFailureContext?.reason === "field_exposure_unavailable"
    ? attachDetailExecutionToArgsSummary(argsSummary, buildFieldExposureRejectionDetailExecution({
        stage: "shape",
        dispatch: { upstreamRequest: "sent", directRead: "not_sent" }
      }))
    : argsSummary;
  recordMcpTraceForTool({
    traceId,
    identity,
    toolName,
    status: outcome,
    startedAt: new Date(start).toISOString(),
    turnId: requestMeta.lucyTurnId ?? null,
    sessionId: requestMeta.lucySessionId ?? null,
    requestId,
    argsSummary: traceArgsSummary,
    allowed: true,
    reason: withUpstreamSessionNote(decisionReason, session),
    resultSnapshot: resultSnapshotFromAuditMeta(responseMeta),
    sourceRefs: sourceRefs.length > 0 ? sourceRefs : null
  });
}

/**
 * B15：收集 repairHint 的可用性证据。
 *
 * 五项检查：真实 Schema（对象存在性）、主体可见性、编译能力（语义模型
 * 完成度）、参数形态、可调用性。
 *
 * **不发真实数据查询**：只读 Schema 清单与语义完成度元数据。
 * Schema 证据不可得时返回 `schemaEvidenceAvailable=false`，由调用方决定
 * 降级方式（提示是建议性的，不是权限裁决）。
 */
async function collectRepairEvidence(input: {
  toolArgs: Record<string, unknown> | undefined;
  candidateSources: readonly string[];
  visibleSources: ReadonlySet<string>;
  callable: boolean;
  /** 已知存在的候选（由真实查询解析出来的来源）。 */
  knownExisting?: ReadonlySet<string>;
}): Promise<{ evidence: RepairTargetEvidence[]; schemaEvidenceAvailable: boolean }> {
  const evidence: RepairTargetEvidence[] = [];
  let schemaByName: Map<string, { compiled: boolean; measureCount: number }> | null = null;
  try {
    const projectRoot = await resolveProjectRoot();
    const sources = await listSources(projectRoot, { skipAuthorizedCounts: true });
    schemaByName = new Map(
      sources.map((source) => [
        source.table,
        {
          // `done` / `partial` = 语义模型可编译；`not_started` / `validation_failed` = 不可编译。
          compiled: source.completion === "done" || source.completion === "partial",
          measureCount: source.measureCount
        }
      ])
    );
  } catch {
    schemaByName = null;
  }
  const rawMeasures = input.toolArgs?.measures;
  const measures = Array.isArray(rawMeasures)
    ? rawMeasures.filter((item): item is string => typeof item === "string")
    : [];
  for (const target of input.candidateSources) {
    const schema = schemaByName?.get(target);
    const schemaExists =
      schemaByName === null
        ? input.knownExisting?.has(target)
          ? true
          : null
        : schema !== undefined || Boolean(input.knownExisting?.has(target));
    evidence.push({
      target,
      schemaExists,
      visibleToPrincipal: input.visibleSources.has(target),
      compiled: schema?.compiled ?? Boolean(input.knownExisting?.has(target)),
      // 请求了度量时，目标必须真的定义了度量，否则参数形态不合法。
      parameterShapeValid: measures.length === 0 ? true : (schema?.measureCount ?? 0) > 0,
      callable: input.callable
    });
  }
  return { evidence, schemaEvidenceAvailable: schemaByName !== null };
}

function toolsListErrorResponse(requestId: string | number, detail: string): Record<string, unknown> {
  return rpcErrorResponse(requestId, "tools/list filtering failed", detail, {
    origin: "local", reason: publicFailureCode(detail), category: "governance"
  });
}

/**
 * Spec 178 / T1 — a role-compile failure must surface on `tools/list` as a
 * 403, not as a successful empty `tools: []` body.
 *
 * The admission gate already rejects ghost / disabled / revoked / expired
 * Agents and roles whose YAML declared body is missing; this matcher only
 * covers the *post-admission* compile failures that `effectivePermissions`
 * reports. Order matches Spec 177's `compileRole` / `effectivePermissions`
 * reasons exactly.
 */
const COMPILE_DENIAL_PREFIXES = [
  "role_resolution_failed",
  "source_map_compile_failed"
] as const;

function isToolsListCompileDenialReason(reason: string | undefined): boolean {
  if (!reason) return false;
  if (reason === "policy_degraded_deny") return true;
  return COMPILE_DENIAL_PREFIXES.some((prefix) => reason.startsWith(prefix));
}

/**
 * Spec 178 §2 — JSON-RPC envelope + HTTP 403. The outward message stays
 * consistent with the admission layer; only `role_resolution_failed` is
 * spelled as a bare class so the existing 403 tests keep matching.
 */
function compileDeniedToolsListEnvelope(
  requestId: string | number,
  reason: string
): { body: string; statusCode: number; message: string } {
  const message = reason.startsWith("role_resolution_failed")
    ? "Access denied: role_resolution_failed"
    : `Access denied: ${reason}`;
  return {
    body: renderFailureBody({
      jsonrpc: "2.0",
      id: requestId,
      error: { code: -32003, message, data: { reason: publicFailureCode(reason) } }
    }, { origin: "local", reason: publicFailureCode(reason), category: "governance" }),
    statusCode: 403,
    message
  };
}

function localInitializePayload(requestId: string | number, instructions: string | undefined): Record<string, unknown> {
  return {
    jsonrpc: "2.0",
    id: requestId,
    result: {
      protocolVersion: "2024-11-05",
      capabilities: {
        tools: { listChanged: false }
      },
      serverInfo: {
        name: "semantic-mcp-gateway",
        version: "local-fallback"
      },
      instructions: instructions ?? "MCP gateway is available, but role-aware instructions could not be loaded."
    }
  };
}

async function localToolsListPayload(
  identity: Identity,
  requestId: string | number,
  sessionId?: string | null,
  turnId?: string,
  profile: ToolProfile = "canonical"
): Promise<Record<string, unknown>> {
  const visibleTools = new Set(await allowedToolNames(identity));
  // REQ-0218 D2：inactive 且「可登记」时列出 begin；其余非 active 情形维持隐藏。
  const beginVisibility = await resolveBeginListVisibility(identity, sessionId, turnId);
  if (beginVisibility.hideBegin) visibleTools.delete(BEGIN_QUESTION_TOOL);
  if (beginVisibility.canRegister) visibleTools.add(BEGIN_QUESTION_TOOL);
  // P1-74 / D7：计费问数身份必须可达逃生工具（不新增数据权限）。
  if (budgetEscapeToolReachable(visibleTools)) visibleTools.add("lucy_continue_question");
  const rawTools = localToolBuilders(resolveQueryLimitPolicy(identity.workloadClass))
    .filter((local) => visibleTools.has(local.name))
    .map((local) => local.build()) as WireToolDef[];
  const tools = projectToolsListForProfile(rawTools, profile);
  return {
    jsonrpc: "2.0",
    id: requestId,
    result: { tools }
  };
}

async function writeToolsListResponse(
  identity: Identity,
  upstream: IncomingMessage,
  upstreamBody: string,
  res: ServerResponse,
  requestId: string | number,
  session: UpstreamSessionState | undefined,
  sessionId?: string | null,
  turnId?: string,
  profile: ToolProfile = "canonical"
): Promise<{
  filterFailed: boolean;
  errorDetail?: string;
  responseBytes: number;
  upstreamFailure?: UpstreamFailureReason;
  compileDenied?: boolean;
}> {
  // Spec 178 / T1 — `effectivePermissions` compile failure wins over upstream /
  // filter / empty-list success. Checked first so the cached `result.tools: []`
  // path never reaches the client for a failed identity.
  const compiled = await effectivePermissions(identity).catch(() => null);
  if (compiled && !compiled.ok && isToolsListCompileDenialReason(compiled.reason)) {
    const envelope = compileDeniedToolsListEnvelope(requestId, compiled.reason);
    res.writeHead(envelope.statusCode, {
      "content-type": "application/json",
      "content-length": Buffer.byteLength(envelope.body)
    });
    res.end(envelope.body);
    return {
      filterFailed: true,
      errorDetail: compiled.reason,
      responseBytes: Buffer.byteLength(envelope.body),
      compileDenied: true
    };
  }

  const originalBody = upstreamBody;
  const contentType = String(upstream.headers["content-type"] ?? "");
  const upstreamFailure = classifyUpstreamFailure(upstream.statusCode, contentType, originalBody, requestId, session);
  if (upstreamFailure) {
    const responseBytes = Buffer.byteLength(upstreamFailure.responseBody);
    res.writeHead(200, {
      ...bufferedJsonHeaders(upstream),
      "content-length": responseBytes
    });
    res.end(upstreamFailure.responseBody);
    return {
      filterFailed: true,
      errorDetail: upstreamFailure.errorDetail,
      responseBytes,
      upstreamFailure: upstreamFailure.reason
    };
  }
  const visibleTools = new Set(await allowedToolNames(identity));
  // REQ-0218 D2：inactive 且「可登记」时列出 begin；其余非 active 情形维持隐藏。
  const beginVisibility = await resolveBeginListVisibility(identity, sessionId, turnId);
  if (beginVisibility.hideBegin) visibleTools.delete(BEGIN_QUESTION_TOOL);
  if (beginVisibility.canRegister) visibleTools.add(BEGIN_QUESTION_TOOL);
  // P1-74 / D7：计费问数身份必须可达逃生工具（不新增数据权限）。
  if (budgetEscapeToolReachable(visibleTools)) visibleTools.add("lucy_continue_question");
  let body = originalBody;
  let filterFailed = false;
  let errorDetail: string | undefined;
  let forceJson = false;
  try {
    const applyProfileProjection = (envelope: Record<string, unknown>): Record<string, unknown> => {
      const result = envelope.result as { tools?: WireToolDef[] } | undefined;
      if (result && Array.isArray(result.tools)) {
        return { ...envelope, result: { ...result, tools: projectToolsListForProfile(result.tools, profile) } };
      }
      return envelope;
    };
    if (contentType.includes("text/event-stream")) {
      const payload = decodeSseMessage(originalBody, requestId);
      if (!payload) throw new Error("missing SSE data frame");
      body = JSON.stringify(applyProfileProjection(filterAndAddAllowedTools(payload, visibleTools, requestId, identity.workloadClass) as Record<string, unknown>));
      forceJson = true;
    } else if (contentType.includes("application/json")) {
      body = JSON.stringify(applyProfileProjection(filterAndAddAllowedTools(JSON.parse(originalBody), visibleTools, requestId, identity.workloadClass) as Record<string, unknown>));
      forceJson = true;
    } else {
      throw new Error(`unsupported content-type:${contentType || "<missing>"}`);
    }
  } catch (err) {
    filterFailed = true;
    // REQ-0219 §2.1 — err.message 可能含外部内容，替换为受控占位。
    errorDetail = formatAuditErrorWithExternal("tools_list_filter_failed", err instanceof Error ? err.message : String(err));
    body = JSON.stringify(toolsListErrorResponse(requestId, "tools_list_filter_failed"));
    forceJson = true;
  }

  const finalized = finalizeDecodedFailure(body, filterFailed
    ? { origin: "local", reason: "tools_list_filter_failed", category: "governance" }
    : { origin: "upstream" }, undefined, undefined, false, (upstream.statusCode ?? 200) >= 400);
  if (finalized !== body) { body = finalized; forceJson = true; }
  if (!filterFailed) rememberToolsListNames(identity, body);
  const headers = forceJson ? bufferedJsonHeaders(upstream) : passthroughBodyHeaders(upstream);
  const responseBytes = Buffer.byteLength(body);
  headers["content-length"] = responseBytes;
  res.writeHead(upstream.statusCode ?? 200, headers);
  res.end(body);
  return { filterFailed, errorDetail, responseBytes };
}

/** P1-37 U2：记下本次真实下发给该身份的工具名，供未知工具名拒绝时作为可见清单。 */
function rememberToolsListNames(identity: Identity, servedBody: string): void {
  try {
    const parsed = JSON.parse(servedBody) as { result?: { tools?: Array<{ name?: unknown }> } };
    const names = (parsed.result?.tools ?? []).map((tool) => tool.name).filter((name): name is string => typeof name === "string");
    rememberObservedToolNames(identity.userId, identity.tokenHashPrefix ?? "", getPolicyRuntimeStatus().policyVersion, names);
  } catch {
    // 记录是尽力而为，不影响 tools/list 响应。
  }
}

// Rewrites the upstream `initialize` response so `result.instructions` is the
// proxy's data-QA guidance text. On ANY failure (parse error, missing result,
// unsupported content-type) we pass the original
// upstream body through unchanged. This is deliberately fail-open: a buggy
// rewriter must not block MCP session establishment for every client.
async function writeInitializeResponse(
  upstream: IncomingMessage,
  upstreamBody: string,
  res: ServerResponse,
  requestId: string | number,
  instructions: string
): Promise<{ injectionFailed: boolean; errorDetail?: string; responseBytes: number }> {
  const originalBody = upstreamBody;
  const contentType = String(upstream.headers["content-type"] ?? "");
  const isSse = contentType.includes("text/event-stream");

  let body = originalBody;
  let injectionFailed = false;
  let errorDetail: string | undefined;
  let forceJson = false;

  const rewriteGatewayServerInfo = (result: Record<string, unknown>): Record<string, unknown> => {
    const prevServerInfo = (result.serverInfo && typeof result.serverInfo === "object")
      ? (result.serverInfo as Record<string, unknown>)
      : {};
    return {
      ...result,
      serverInfo: { ...prevServerInfo, name: "semantic-mcp-gateway" },
      instructions
    };
  };
  try {
    if (isSse) {
      const payload = decodeSseMessage(originalBody, requestId);
      if (!payload) throw new Error("missing SSE data frame");
      const record = payload as Record<string, unknown>;
      const result = record.result as Record<string, unknown> | undefined;
      if (!result || typeof result !== "object") throw new Error("missing result object");
      const rewritten = ensureJsonRpcEnvelope({ ...record, result: rewriteGatewayServerInfo(result) }, requestId);
      body = JSON.stringify(rewritten);
      forceJson = true;
    } else if (contentType.includes("application/json")) {
      const parsed = JSON.parse(originalBody) as Record<string, unknown>;
      const result = parsed.result as Record<string, unknown> | undefined;
      if (!result || typeof result !== "object") throw new Error("missing result object");
      const rewritten = ensureJsonRpcEnvelope({ ...parsed, result: rewriteGatewayServerInfo(result) }, requestId);
      body = JSON.stringify(rewritten);
      forceJson = true;
    } else {
      throw new Error(`unsupported content-type:${contentType || "<missing>"}`);
    }
  } catch (err) {
    injectionFailed = true;
    // REQ-0219 §2.1 — err.message 可能含外部内容，替换为受控占位。
    errorDetail = formatAuditErrorWithExternal("instructions_injection_failed", err instanceof Error ? err.message : String(err));
    body = originalBody;
  }

  const decoded = decodeUpstreamPayload(body, forceJson ? "application/json" : contentType, requestId);
  if (isPlainRecord(decoded) && ((upstream.statusCode ?? 200) >= 400 || isPlainRecord(decoded.error)
      || (isPlainRecord(decoded.result) && decoded.result.isError === true))) {
    body = renderFailureBody(decoded, { origin: "upstream" }, { assumeFailure: (upstream.statusCode ?? 200) >= 400 });
    forceJson = true;
  } else if (!isPlainRecord(decoded) || !isPlainRecord(decoded.result)) {
    body = renderFailureBody({ jsonrpc: "2.0", id: requestId,
      error: { code: -32603, message: "upstream_protocol_error", data: { reason: "upstream_protocol_error" } }
    }, { origin: "local", category: "unknown", reason: "upstream_protocol_error" });
    forceJson = true;
  }

  const headers = forceJson ? bufferedJsonHeaders(upstream) : passthroughBodyHeaders(upstream);
  const responseBytes = Buffer.byteLength(body);
  headers["content-length"] = responseBytes;
  res.writeHead(upstream.statusCode ?? 200, headers);
  res.end(body);
  return { injectionFailed, errorDetail, responseBytes };
}

/**
 * P1-75 §2.2：握手无成功应答的两种结局。
 * - 客户端已断开：不写任何响应，只结算取消。
 * - 授权已撤：沿用授权屏障对 `res` 发送点的既有拒绝（403 authorization_revoked），不出任何指引。
 */
function settleInitializeWithoutInstructions(
  decision: { kind: "disconnected" | "revoked" },
  res: ServerResponse
): { outcome: "error" | "denied"; errorDetail: string } {
  if (decision.kind === "revoked") {
    res.writeHead(200, {});
    res.end();
    return { outcome: "denied", errorDetail: AUTHORIZATION_REVOKED_DETAIL };
  }
  if (!res.destroyed && !res.writableEnded) res.destroy();
  return { outcome: "error", errorDetail: "client_disconnected" };
}

const detailFetchStores = new Map<string, DetailFetchSessions>();

async function handleFrozenDetailCall(identity: Identity, input: unknown) {
  const request = parseDetailFetchRequest(input);
  if (!request) {
    return { isError: true, content: [{ type: "text", text: "取全参数无效。请检查操作、分区过滤和续取凭据。" }] };
  }
  if (!(await allowedToolNames(identity)).includes(DETAIL_FETCH_TOOL)) {
    return detailFetchMcpResult(detailFetchIncomplete("authorization_changed"));
  }
  const root = await resolveProjectRoot();
  const directory = path.join(root, ".ktx-ui");
  await mkdir(directory, { mode: 0o700, recursive: true });
  const file = path.join(directory, "detail-fetch.sqlite");
  let store = detailFetchStores.get(file);
  if (!store) {
    store = new DetailFetchSessions(file);
    detailFetchStores.set(file, store);
  }
  const principal = JSON.stringify([identity.userId, identity.tokenLabel, identity.tokenHashPrefix]);
  const barrier = currentBarrierHandle();
  const leaseCurrent = () => (barrier?.isCurrent() ?? true) && (barrier?.sendAdmission() ?? "allow") === "allow";
  const receipt = await store.run(principal, request, prepareFrozenDorisDetail(async (query) => {
    if (!leaseCurrent()) return "authorization_changed";
    const decision = await aclCheck(identity, "lucy_query", query, bindMcpAuthorizationRefs);
    if (!decision.allowed) return "authorization_changed";
    const permissions = await effectivePermissions(identity);
    if (!permissions.ok || !leaseCurrent()) return "authorization_changed";
    const plan = await planLucyDetailQuery(query, { userFilters: query.filters, forcedFilters: decision.forcedFilters });
    if (!plan.view || plan.denyReason || !leaseCurrent()) return null;
    return {
      view: plan.view, forced: decision.forcedFilters, leaseCurrent,
      authorization: permissions.permissions.snapshotHash,
      batchSize: Math.min(1000, resolveQueryLimitPolicy(identity.workloadClass).maxLimit)
    };
  }));
  return detailFetchMcpResult(leaseCurrent() ? receipt : detailFetchIncomplete("authorization_changed"));
}

async function handlePost(
  req: IncomingMessage,
  res: ServerResponse,
  admitted: AdmittedRequest,
  readWait: SemanticReadWaitContext,
  invokeControlPlaneTool: (invocation: ControlToolInvocation) => Promise<OpsEnvelope>,
  identifyBearer: IdentifyBearer
): Promise<void> {
  const trace = new TraceRecorder({ traceId: `trace_${randomUUID()}` });
  const timeoutDiagnostics = new TimeoutDiagnosticsRecorder({
    lifecyclePhaseStart: getProcessLifecyclePhase(),
    ingressMonoMs: readWait.ingressMonoMs
  });
  responseGateRecorders.set(res, timeoutDiagnostics);
  onResponseCleanup(res, () => {
    if (!res.writableEnded) {
      try {
        timeoutDiagnostics.recordTrigger({
          kind: "client_close",
          originLayer: "client",
          detail: "http_response_closed_before_end",
          trustedDetail: true,
          proven: true
        });
        timeoutDiagnostics.recordCancelEvent({
          initiator: "client",
          transport: "http_close",
          state: "requested",
          detail: "http_connection_closed",
          trustedDetail: true
        });
      } catch {
        // Fail-open.
      }
    }
  });
  const traceContext = new TraceRequestContext(trace, timeoutDiagnostics);
  const envelopeBytes = admitted.body ? admitted.body.byteLength : null;
  auditCaptureByContext.set(traceContext, {
    attempts: [],
    requestEnvelopeBytes: envelopeBytes,
    assetRefs: [],
    observed: {
      requestEnvelopeBytes: envelopeBytes,
      clientName: admitted.identity.client ?? null,
      clientVersion: admitted.identity.clientVersion ?? null,
      clientSource: admitted.identity.client ? "header_observed" : "not_observed"
    }
  });
  if (admitted.ingress) {
    (traceContext as TraceContextWithIngress).ingress = {
      ...admitted.ingress,
      ingressKind: "protocol"
    };
  }
  const evidence = resolveClientIpEvidence(req);
  traceContext.ipSource = evidence.ipSource;
  traceContext.trustedSource = evidence.trustedSource;
  traceContext.instrumentResponse(res);
  const circuitAttempt: { permit?: ConnectionCircuitPermit } = {};
  try {
    await runWithTrace(traceContext, async () => {
      try {
        await handlePostTraced(req, res, admitted, trace, traceContext, readWait, invokeControlPlaneTool, circuitAttempt, identifyBearer);
      } catch (err) {
        if (err && typeof err === "object") {
          (err as { [AUDIT_CAPTURE_ERROR_KEY]?: AuditCapture })[AUDIT_CAPTURE_ERROR_KEY] =
            auditCaptureByContext.get(traceContext);
        }
        throw err;
      }
    });
  } finally {
    // Includes every local denial, planning exception, body-limit exit and
    // client cancellation. Already completed upstream permits are a no-op.
    circuitAttempt.permit?.cancel();
  }
}

async function handlePostTraced(
  req: IncomingMessage,
  res: ServerResponse,
  admitted: AdmittedRequest,
  trace: TraceRecorder,
  traceContext: TraceRequestContext,
  readWait: SemanticReadWaitContext,
  invokeControlPlaneTool: (invocation: ControlToolInvocation) => Promise<OpsEnvelope>,
  circuitAttempt: { permit?: ConnectionCircuitPermit },
  identifyBearer: IdentifyBearer
): Promise<void> {
  const sessionId = normalizeHeader(req.headers["mcp-session-id"]);
  const explicitTurnId = resolveHeaderPairOrReject400(req.headers, "X-Gateway-Turn-Id", "x-lucy-turn-id") ?? undefined;
  const { identity, body } = admitted;
  let requestContextTask: string | undefined;
  const networkMeta = extractRequestClientMeta(req);
  const requestMeta: Partial<Parameters<typeof writeLog>[0]> = {
    ...correlationMeta(req.headers),
    clientIp: networkMeta.clientIp,
    // Spec 162 §8 / SC-22 — forwarded chain is recorded for display only and
    // never participates in ACL.
    clientForwardedFor: networkMeta.clientForwardedFor,
    userAgent: networkMeta.userAgent,
    // Runtime device name only — never fall back to YAML remark.
    ...(networkMeta.deviceName ? { deviceName: networkMeta.deviceName } : {})
  };
  const start = Date.now();
  const traceId = trace.traceId;

  let rpcMethod: string | undefined;
  let toolName: string | undefined;
  let toolArgs: unknown;
  /** REQ-0282 §3.2.3 — bound once per `lucy_read_source` request; the
   *  downlink projection and Hive diversion consume only this snapshot. */
  let readSourceBundle: CoherentReadSourceBundle | undefined;
  let scopeIntersectionEmpty = false;
  // Spec 20261107 D6 —— 行策略谓词会在下面被前插进 filters。先快照**原始用户
  // filter**，next_step 只回显它（且去值），策略谓词与强制表达式一律不出现。
  let originalUserFilters: unknown;
  let queryGuardWarning: QueryGuardWarning | undefined;
  let guardConnectionIdForCircuit = "";
  let queryPermissionSnapshotHash: string | undefined;
  // P0-4 —— 改写前完整口径快照＋门禁当拍 pin 证据（随请求携带，禁止响应期重读）。
  let argsBeforeRewrite: Record<string, unknown> | undefined;
  let rawArgsBeforeBetween: Record<string, unknown> | undefined;
  let expandedBetweenCount = 0;
  let rewrittenSchemaPrefixCount = 0;
  let decisionNormalizedArgsReconciled = false;
  let beforeSourceInference: Record<string, unknown> | undefined;
  // Keep original spelling for recovery. Do not rebind from already rewritten aliases.
  let orderedAggregate: { input: Record<string, unknown>; sources?: string } | undefined;
  let requestPinnedCaliber: RequestPinnedCaliberEvidence | undefined;
  // P1-35 v0.4 D13：门闩档②放行披露，随请求携带到 lucy_query 成功投影。
  let sourceSelectionForAv: SourceSelectionDisclosure | undefined;
  let forcedFiltersForAv: unknown;
  let rowPolicyScopedReadSource = false;
  /** P1-89 §2.4：拉数技术性投影披露（仅 lucy_query）。 */
  let detailQueryAdaptation: LucyDetailQueryAdaptation | undefined;
  let detailExecutionView: DetailGrainView | undefined;
  let requestId: string | number = "";
  let argsSummary: Record<string, unknown> | undefined;
  let queryMeta: Partial<Parameters<typeof writeLog>[0]> = {};
  let queryTables: string[] = [];
  let parsedRpc: Record<string, unknown> | undefined;
  let initializeClientInfo: { name: string; version?: string } | undefined;
  let initializeContextBlocksVersion: number | undefined;
  let queryNormalizationReason: string | undefined;
  /**
   * REQ-0376 — only the boolean argument-shape verdict for `self_identity_get`.
   * Raw arguments never enter inquiry capture, audit summaries, fingerprints,
   * rejection context or upstream.
   */
  let selfIdentityArgsValid = true;
  /**
   * REQ-0137 §3.2.2 — pre-normalization request keys for lucy_query /
   * lucy_explain_query. `where` is normalized into `filters` before ACL, but
   * the caliber-binding D12 gate must still judge the keys the Agent sent.
   */
  let caliberBindingRawArgs: Record<string, unknown> | undefined;
  /** REQ-0218 T08 — prevents a second body-limit row for the same request. */
  let requestAuditWritten = false;
  // Spec 162 §6.2 / SC-13：在途上游请求句柄。客户端断开时据此取消上游。
  // 结算发生在取消确认（上游 close）或绝对执行时限，不发生在 res.close。
  let upstreamRequestHandle: ClientRequest | null = null;
  let wasUpstreamRequestSent = () => false;
  let cancelUpstreamOnCapture = false;
  /** REQ-0122 D4：问询预算票据；响应落成时写入 failedKind 供 settle 封顶。 */
  let activeBudgetTicket: BudgetTicket | undefined;
  /** REQ-0125：本请求内联自动续窗轮次（成功路径写入 `_meta`／审计）。 */
  let budgetAutoEscapes: BudgetAutoEscapeRound[] = [];
  /** REQ-0218 D2：本次 begin 走「仅登记」分支（不调 beginQuestion、不碰预算）。 */
  let registerBeginForCall = false;
  /** REQ-0218 D5：本次调用的采集上下文；执行参数已摘除 `question` / `followUp`。 */
  let inquiryCapture: InquiryCapture | undefined;
  /** REQ-0218 D6：执行归因 turnId（预算 legacy 作用域仍按此解析）。 */
  let executionTurnId: string | undefined;
  const captureUpstreamRequest = (request: ClientRequest): void => {
    upstreamRequestHandle = request;
    wasUpstreamRequestSent = () => false;
    if (toolName === "lucy_query") {
      request.once("socket", (socket) => {
        const bytesBeforeRequest = socket.bytesWritten;
        let connected = !socket.connecting;
        if (!connected) socket.once("connect", () => { connected = true; });
        // bytesWritten can include buffered bytes even before a connection succeeds.
        wasUpstreamRequestSent = () => connected && socket.bytesWritten > bytesBeforeRequest;
      });
    }
    const stopping = ["DRAINING", "STOPPING", "STOPPED"].includes(getProcessLifecyclePhase());
    const originalBudgetExpired = (readWait.budgetDeadlineMonoMs !== undefined
      && questionBudget.monoNow() >= readWait.budgetDeadlineMonoMs)
      || (readWait.budgetCurrent?.() === false && !readWait.inFlightContinuation?.());
    if (request.destroyed || (!cancelUpstreamOnCapture && !readWait.signal.aborted && !stopping && !originalBudgetExpired)) return;
    try {
      // forwardToUpstream invokes this synchronously BEFORE end(body). A
      // completed 20s wait eligibility is never an execution-wide timeout.
      request.destroy(new Error(stopping ? "service_draining"
        : originalBudgetExpired ? "absolute_execution_deadline" : "client_disconnected"));
    } catch {
      // 句柄已经结束。
    }
  };
  // Spec 162 §6.2 / SC-13 / SC-14：结算事实（绝对执行时限到点、取消未确认、
  // 客户端断开）写进本次调用的审计行，不另开一行，避免污染四桶恒等式。
  const noteBudgetSettlement = (facts: Record<string, unknown>): void => {
    const previous = (argsSummary?.budgetSettlement ?? {}) as Record<string, unknown>;
    argsSummary = { ...(argsSummary ?? {}), budgetSettlement: { ...previous, ...facts } };
  };

  /**
   * REQ-0173 T01 — 发布后/语义恢复等待后的严格重验链：从原始参数按当前事实
   * 重跑授权（aclCheck → forcedFilters → 当前 effectivePermissions 快照的规范
   * 化授权视图）与目录护栏。`strictOnly` 关闭任何跨请求共享（单级陈旧回收的
   * 降级出口），否则在发布证明＋内容围栏俱验时可并入同代在途构建（不命中已
   * 完成缓存）；证明缺失／未知／未托管一律严格当前读取。
   */
  const runSemanticReadRevalidation = async (options: {
    strictOnly?: boolean;
  } = {}): Promise<{ code: string; message: string } | null> => {
    if (readWait.signal.aborted || ["DRAINING", "STOPPING", "STOPPED"].includes(getProcessLifecyclePhase())) {
      return { code: SERVICE_DRAINING, message: SERVICE_DRAINING_MESSAGE };
    }
    const barrier = currentBarrierHandle();
    if (barrier && !barrier.isCurrent()) throw new AuthorizationRevokedError();
    if (!toolName) return { code: "tool_forbidden", message: "Access denied: tool_forbidden" };
    if (toolName === "lucy_read_source" && queryGuardrailsEnabled()) {
      // REQ-0282 §3.4.1 — the revalidation entry repeats the same
      // resolve-then-authorize chain on a freshly fenced coherent bundle:
      // raw arguments are never checked for table capability before the
      // physical name is normalized to the semantic source.
      const projectRoot = await resolveProjectRoot();
      const contentPaths = await loadContentPaths();
      const semanticLayerDir = await servingSemanticDir(projectRoot,path.resolve(projectRoot, contentPaths.semanticLayer));
      const readResolution: ReadSourceResolution = await resolveReadSourceRequest({
        identity,
        rawArgs: deepCopyJson(argsBeforeRewrite ?? toolArgs),
        projectRoot,
        semanticLayerDir,
        signal: readWait.signal
      });
      if (readResolution.status !== "resolved") {
        const failure = renderReadSourceFailure(readResolution);
        return { code: failure.reason, message: failure.repair };
      }
      readSourceBundle = readResolution.bundle;
      const next = {
        ...(toolArgs && typeof toolArgs === "object" && !Array.isArray(toolArgs)
          ? toolArgs as Record<string, unknown>
          : {}),
        ...readResolution.target.execArgs
      };
      if (barrier && !barrier.isCurrent()) throw new AuthorizationRevokedError();
      toolArgs = next;
      setAuditExecArgs(toolArgs);
      const params = parsedRpc?.params as Record<string, unknown> | undefined;
      if (params) params.arguments = next;
      argsSummary = preserveBudgetAuditArgs(argsSummary, summarizeArgsForAudit(toolName, next));
      return null;
    }
    let original = deepCopyJson(rawArgsBeforeBetween ?? argsBeforeRewrite ?? toolArgs);
    const orderChanged = { code: "ambiguous_field", message: "来源或排序定义在重验期间发生变化，请重新确认来源和分组排序。" };
    const grants = orderedAggregate ? await effectivePermissions(identity) : undefined;
    if (orderedAggregate) {
      if (!grants?.ok) return orderChanged;
      const raw = orderedAggregate.input;
      const inferred = inferSingleSourceQueryArgs(grants.permissions, raw);
      const rebound = decideOrderByBindings(inferred.args, collectOrderByDeclarations(raw));
      if (!rebound.ok || revalidateBoundOrderBy(rebound.boundUserArgs, toolName)) return orderChanged;
      original = rebound.boundUserArgs;
    }
    // REQ-0372 (B1 / M2) — replay pure syntactic between expansion before ACL on revalidation.
    const revalBetween = validateAndExpandBetweenFilters(toolName, original);
    if (!revalBetween.ok) return { code: revalBetween.reason, message: revalBetween.reason };
    original = revalBetween.args;
    let currentSources: string | undefined;
    const current = await aclCheck(identity, toolName, original,
      orderedAggregate ? refs => { currentSources = orderedSourceIdentity(refs); } : undefined);
    noteCostDecision("revalidation");
    if (!current.allowed) return { code: current.reason ?? "denied", message: `Access denied: ${current.reason ?? "denied"}` };
    if (orderedAggregate) {
      if (!currentSources || currentSources !== orderedAggregate.sources) return orderChanged;
    }
    const revalInput = current.normalizedArgs ?? original;
    const revalConn = isPlainRecord(revalInput) && typeof revalInput.connectionId === "string"
      ? revalInput.connectionId
      : undefined;
    const revalNormalized = await normalizeSchemaPrefixedFieldRefs(revalInput, revalConn);
    if (revalNormalized.unresolvable || (orderedAggregate && hasUnprovenAggregateOrder(revalNormalized.args))) {
      return orderChanged;
    }
    original = revalNormalized.args;
    const revalUserFilters = isPlainRecord(original) ? original.filters : undefined;
    let next = toolName === "lucy_query" ? applyLucyQueryForcedFilters(original, current.forcedFilters) : original;
    if (queryGuardrailsEnabled() && (toolName === "lucy_query" || toolName === "lucy_read_source")) {
      const resolved = grants ?? await effectivePermissions(identity);
      if (resolved.ok) {
        noteCostDecision("revalidation", resolved.permissions.snapshotHash);
      }
      // REQ-0173 T01：恢复重验使用当前授权的规范化视图；目录事实按规范
      // （连接＋Schema＋逻辑来源）键索引，同名不再跨连接或 Schema 扩展可见性。
      const visibleGrant = resolved.ok ? buildVisibleSourceGrant(resolved.permissions) : null;
      // P1-70: the observed writer changed this directory. The ordinary 60s
      // published-catalog cache cannot prove the post-wait semantic generation,
      // so the legacy TTL cache never participates in this path (and no longer
      // participates in the ordinary entry either — REQ-0173 T01).
      const contentPaths = await loadContentPaths();
      const projectRoot = await resolveProjectRoot();
      const semanticLayerDir = await servingSemanticDir(projectRoot,path.resolve(projectRoot, contentPaths.semanticLayer));
      const resolution: GuardCatalogOutcome = options.strictOnly
        ? await (async (): Promise<GuardCatalogOutcome> => {
            try {
              return {
                catalog: await loadAmbiguityCatalogFromDir(semanticLayerDir),
                provenance: "strict",
                expectation: null,
                confirmCurrent: async () => true
              };
            } catch (error) {
              const detail = error && typeof error === "object" && "detail" in error
                ? String((error as { detail?: unknown }).detail)
                : "catalog_partial_load_error";
              return {
                catalog: { sources: [], aliases: [], aggregatedMeasures: [] },
                provenance: "strict",
                expectation: null,
                confirmCurrent: async () => true,
                integrityError: detail
              };
            }
          })()
        : await resolveAmbiguityCatalogForGuard({
            scope: "afterRecovery",
            projectRoot,
            contentPaths,
            semanticLayerDir,
            signal: readWait.signal,
            deadlineMs: readWait.budgetDeadlineMonoMs,
            now: questionBudget.monoNow,
            ...(getCachedManagedContentFenceVerifier()
              ? { verifyManagedContentFence: getCachedManagedContentFenceVerifier() }
              : {})
          });
      if ("cancelled" in resolution) {
        return { code: "semantic_recovery_required", message: "本次等待已结束，请在维护完成后重试原问题。" };
      }
      if (resolution.integrityError) {
        return {
          code: "semantic_catalog_unavailable",
          message: "语义目录配置校验未通过或快照暂不可用，请稍后重试或联系治理方/运维排查。"
        };
      }
      const sharedCatalogCurrent = resolution.provenance !== "shared" || await resolution.confirmCurrent();
      if (barrier && !barrier.isCurrent()) throw new AuthorizationRevokedError();
      // A superseded catalog may not contribute a repair hint, alias or forwarded request.
      if (!sharedCatalogCurrent) return runSemanticReadRevalidation({ strictOnly: true });
      // A newly published field may make a formerly bare reference ambiguous.
      // Recheck the original spelling against the current visible catalog, but
      // never forward raw arguments in place of the authorized, filtered plan.
      if (beforeSourceInference && toolName === "lucy_query") {
        const raw = applyLucyCallGuard({ toolName, args: beforeSourceInference, visibleGrant, catalog: resolution.catalog });
        if (raw.action === "stop" && raw.reason === "ambiguous_field") {
          return { code: raw.reason, message: raw.repair };
        }
      }
      const guard = applyLucyCallGuard({
        toolName,
        args: next,
        userFilters: revalUserFilters,
        visibleGrant,
        catalog: resolution.catalog
      });
      if (guard.action === "stop") return { code: guard.reason, message: guard.repair };
      next = guard.args;
    }
    if (barrier && !barrier.isCurrent()) throw new AuthorizationRevokedError();
    if (readWait.signal.aborted || ["DRAINING", "STOPPING", "STOPPED"].includes(getProcessLifecyclePhase())
      || readWait.budgetCurrent?.() === false) {
      return { code: "semantic_recovery_required", message: "本次等待已结束，请在维护完成后重试原问题。" };
    }
    toolArgs = next;
    setAuditExecArgs(toolArgs);
    if (toolName === "lucy_query") {
      forcedFiltersForAv = current.forcedFilters;
      scopeIntersectionEmpty = isScopeIntersectionEmpty(original, current.forcedFilters);
    }
    const params = parsedRpc?.params as Record<string, unknown> | undefined;
    if (params) params.arguments = next;
    argsSummary = preserveBudgetAuditArgs(
      argsSummary,
      summarizeArgsForAudit(toolName,
        next && typeof next === "object" && !Array.isArray(next) ? next as Record<string, unknown> : {})
    );
    return null;
  };

  const revalidateSemanticRead = async (): Promise<{ code: string; message: string } | null> =>
    runSemanticReadRevalidation();

  let canonicalDatabaseQuery = false;
  let catalogDispatch: CatalogDispatch | undefined;
  let unionCatalog = false;
  let requestToolProfile: ToolProfile = "canonical";
  const profileCheck = resolveRequestToolProfile(sessionId, req.headers[MCP_TOOL_PROFILE_HEADER]);
  if (!profileCheck.ok) {
    const errPayload = JSON.stringify({
      jsonrpc: "2.0",
      id: null,
      error: {
        code: -32602,
        message: profileCheck.message,
        data: { code: profileCheck.code }
      }
    });
    res.writeHead(400, { "content-type": "application/json", "content-length": Buffer.byteLength(errPayload) });
    res.end(errPayload);
    return;
  }
  requestToolProfile = profileCheck.profile;

  try {
    const parsed = JSON.parse(body.toString()) as Record<string, unknown>;
    parsedRpc = parsed;
    rpcMethod = parsed.method as string | undefined;
    traceContext.rpcMethod = rpcMethod;
    const captureForRpc = auditCaptureOf(traceContext);
    if (captureForRpc) {
      captureForRpc.rpcMethod = rpcMethod ?? null;
      captureForRpc.observed.rpcMethod = rpcMethod ?? null;
    }
    noteCostDecision("admission");
    const ingress = (traceContext as TraceContextWithIngress).ingress;
    if (ingress) ingress.ingressKind = ingressKindOf(rpcMethod, req.method ?? "POST");
    requestId = (parsed.id as string | number | undefined) ?? "";

    if (rpcMethod === "initialize") {
      if (sessionId) bindSessionToolProfile(sessionId, requestToolProfile);
      const initializeParams = (parsed.params ?? {}) as Record<string, unknown>;
      const contextBlocksVersion = contextBlocksVersionFromCapabilities(initializeParams.capabilities);
      if (contextBlocksVersion === 1) {
        initializeContextBlocksVersion = 1;
        if (sessionId) setSessionContextBlocks(sessionId, contextBlocksVersion);
      }
      const clientInfo = (parsed.params as Record<string, unknown> | undefined)?.clientInfo as Record<string, unknown> | undefined;
      if (clientInfo?.name) {
        const version = clientInfo.version != null ? String(clientInfo.version) : undefined;
        initializeClientInfo = { name: String(clientInfo.name), version };
        identity.client = initializeClientInfo.name;
        identity.clientVersion = version;
        if (sessionId) {
          setSessionClient(sessionId, identity.userId, identity.tokenLabel, initializeClientInfo.name, version);
        }
      }
    }

    if (rpcMethod === "tools/call") {
      const params = parsed.params as Record<string, unknown> | undefined;
      const rawRequestedTool = canonicalMetricToolName(params?.name as string | undefined);
      if (rawRequestedTool === SELF_IDENTITY_GET_TOOL) {
        // REQ-0376 A 批 — identify the self-inspection entry BEFORE any inquiry
        // capture split/summary/fingerprint. Only the boolean shape verdict is kept.
        selfIdentityArgsValid = isSelfIdentityEmptyArgs(params?.arguments);
        toolName = SELF_IDENTITY_GET_TOOL;
        toolArgs = {};
        inquiryCapture = undefined;
        argsSummary = undefined;
        if (params) {
          params.name = SELF_IDENTITY_GET_TOOL;
          // Never retain or forward the caller's raw argument value.
          params.arguments = {};
        }
        setAuditExecArgs({});
        traceContext.rejection = {
          identityId: identity.userId,
          tool: SELF_IDENTITY_GET_TOOL,
          args: null,
          sessionScope: sessionId || "default"
        };
        queryMeta = {};
        queryTables = [];
      } else {
        // REQ-0218 D5：入参解析后、任何摘要／指纹／ACL／规范化／日志／转发之前分流。
        const split = splitInquiryCaptureArgs(params?.arguments);
        canonicalDatabaseQuery = requestToolProfile === "canonical" && rawRequestedTool === "data_query_run";
        if (rawRequestedTool && catalogTools.has(rawRequestedTool)) {
          const grants = await allowedToolNames(identity);
          catalogDispatch = dispatchCatalog(rawRequestedTool, split.execArgs, grants);
          unionCatalog = rawRequestedTool === "data_catalog_list" && grants.includes("lucy_catalog") && grants.includes("kx_catalog");
          toolName = catalogDispatch.handler;
          if (catalogDispatch.invalid) queryNormalizationReason = "invalid_arguments:data_catalog_list:parameters";
          if (params) {
            params.name = toolName;
            params.arguments = split.execArgs;
          }
        } else if (rawRequestedTool) {
          const translated = translateIncomingToolCall(rawRequestedTool, split.execArgs);
          if (!translated.ok) {
            toolName = rawRequestedTool;
            queryNormalizationReason = translated.auditReasonParam;
          } else {
            toolName = translated.executionToolName;
            split.execArgs = translated.executionArgs;
            if (params) {
              params.name = translated.executionToolName;
              params.arguments = translated.executionArgs;
            }
          }
        } else {
          toolName = rawRequestedTool;
        }
        inquiryCapture = split.capture;
        if (split.capture && params) params.arguments = split.execArgs;
        if (toolName === "lucy_query" || toolName === "lucy_explain_query") {
          caliberBindingRawArgs =
            split.execArgs && typeof split.execArgs === "object" && !Array.isArray(split.execArgs)
              ? { ...(split.execArgs as Record<string, unknown>) }
              : undefined;
          const normalized = canonicalizeLucyQueryArgs(split.execArgs, toolName);
          if (normalized.ok) {
            toolArgs = normalized.args;
          } else {
            toolArgs = split.execArgs;
            queryNormalizationReason = normalized.reason;
          }
        } else {
          toolArgs = split.execArgs;
        }
        if (toolArgs !== params?.arguments && params) {
          params.arguments = toolArgs;
        }
        setAuditExecArgs(toolArgs);
        const args = params?.arguments as Record<string, unknown> | undefined;
        if (args) {
          // Keep only a safe subset of args for logging (Spec 137 — no raw question)
          argsSummary = summarizeArgsForAudit(toolName, args);
        }
        traceContext.rejection = {
          identityId: identity.userId,
          tool: toolName ?? "",
          args: toolArgs ?? null,
          sessionScope: sessionId || "default"
        };
        const rawQueryAudit = queryAuditMeta(toolArgs, toolName);
        const { queryTables: extractedQueryTables, ...safeQueryMeta } = rawQueryAudit;
        queryMeta = safeQueryMeta;
        queryTables = extractedQueryTables ?? [];
      }
    } else {
      setAuditExecArgs(parsed.params);
    }
  } catch {
    // non-JSON body; proxy as-is
  }

  const recordRequestAudit = (
    entry: Parameters<typeof writeLog>[0],
    sources?: SourceRef[]
  ) => {
    if (toolArgs !== undefined || argsSummary !== undefined) {
      setAuditExecArgs(toolArgs ?? parsedRpc?.params);
    }
    // Spec 173 v0.3 / 2026-10-19 audit-trust: attribution is frozen at admission (line 3004-3014 below).
    // No re-resolution at write time. effective_* and original_* must already be set on entry.
    // The previous bindOpenSessionTurn(...) call here is撤销; do not re-introduce without T00-r2 contract change.
    if (entry.outcome === "ok" && rpcMethod === "tools/call") {
      noteMcpProgressOnDelivery(res);
    }
    const withTrace = rpcMethod === "tools/call" ? { ...entry, traceId } : entry;
    requestAuditWritten = true;
    recordAudit(withTrace, sources, canonicalExecutionArgsRecord(toolArgs));
  };

  const respondLocalWikiSearch = async (
    query: string | undefined,
    limit: number,
    results: Awaited<ReturnType<typeof searchAccessibleWikiPages>>,
    upstreamError?: string
  ): Promise<void> => {
    // P1-36 §6.2：上游失败后本地回退须同时留下 upstream_call(error) 与 local_handler(wiki_fallback)。
    trace.mark("local_handler", {
      status: query ? "ok" : "error",
      attrs: { handler: upstreamError ? "wiki_fallback" : "wiki_search" }
    });
    // SC-12 — only articles this role can read are injected, and each one
    // is audited with its key and wiki version.
    const wikiInjectedKeys = results.map((hit) => hit.key);
    const wikiVersions = results.map((hit) => hit.version ?? "unknown");
    results.forEach((hit) => {
      noteCostAsset(normalizeAssetRef({
        kind: "wiki",
        resourceKey: hit.key,
        action: "injected",
        stage: "response",
        versionRef: hit.version && hit.version !== "unknown" ? hit.version : null,
        versionSource: hit.version && hit.version !== "unknown" ? "producer_version" : "unknown",
        extraction: "resolved_producer",
        confidence: hit.version && hit.version !== "unknown" ? "high" : "medium",
        provenance: "wiki_result",
        namespace: emptyNamespace()
      }));
    });
    const responseBody = jsonRpcToolResult(requestId, JSON.stringify({
      query: query ?? "",
      results,
      filteredBy: "wiki_acl"
    }, null, 2), { isError: !query });
    res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(responseBody) });
    res.end(responseBody);
    recordRequestAudit({
      ts: new Date().toISOString(),
      userId: identity.userId,
      client: identity.client,
      tool: "wiki_search",
      argsSummary: query ? { query, limit } : argsSummary,
      ...queryMeta,
      wikiInjectedKeys,
      wikiVersions,
      outcome: query ? "ok" : "error",
      // REQ-0219 §2.1 — upstreamError 由调用方已经格式化（外部文本已替换），直接使用。
      errorDetail: query ? upstreamError : "wiki_query_missing",
      durationMs: Date.now() - start,
      responseBytes: Buffer.byteLength(responseBody),
      requestId,
      ...requestMeta,
      ...(await auditMeta(identity, query ? "local_wiki_search" : "wiki_query_missing")),
    });
    recordMcpTraceForTool({
      traceId,
      identity,
      toolName: "wiki_search",
      status: query ? "ok" : "error",
      startedAt: new Date(start).toISOString(),
      turnId: requestMeta.lucyTurnId ?? null,
      sessionId: requestMeta.lucySessionId ?? null,
      requestId,
      argsSummary: query ? { query, limit } : argsSummary,
      allowed: Boolean(query),
      reason: query ? "local_wiki_search" : "wiki_query_missing",
      policySource: "wiki_acl"
    });
  };

  // Spec 138: Session-bound matching is authoritative. Identity-only matching
  // remains a low-confidence compatibility fallback only when one candidate exists.
  if (rpcMethod === "tools/call" && toolName && questionBudgetScopeMode() === "stable" && questionBudgetEnabled()) {
    const preloaded = await questionBudget.preload(
      budgetIdentityKey(identity.userId, identity.tokenHashPrefix ?? ""),
      requestMeta.lucySessionId
    );
    if (preloaded?.turnId) {
      // Spec 162 §6.4 / SC-03：归属在**冻结前**从稳定作用域恢复。
      // 注册表条目的 TTL 锚点是**恢复时刻**，不是问询原始起点 ——
      // 否则一个已超过 10 分钟的问询刚恢复就被 purge 掉，归属当次丢失。
      // 问询年龄（慢问询标记）仍读稳定作用域的 `originStartedAt`。
      reportedTurns.record({
        identity,
        sessionId: requestMeta.lucySessionId,
        turnId: preloaded.turnId
      });
    }
  }
  if (rpcMethod === "tools/call" && toolName && toolName !== "lucy_begin_question") {
    // 空桑基修复 Spec §2：无 header 时延续同会话已 record 的 begin turn → confirmed。
    const attribution = reportedTurns.resolveToolCall({
      identity,
      sessionId: requestMeta.lucySessionId,
      explicitTurnId
    });
    requestMeta.lucyTurnId = attribution.turnId;
    requestMeta.turnAttributionMode = attribution.mode;
    requestMeta.turnAttributionConfidence = attribution.confidence;
    requestMeta.turnAttributionReason = attribution.reason;
    Object.assign(requestMeta, {
      associationStatus: attribution.associationStatus,
      originalTurnId: attribution.turnId, effectiveTurnId: attribution.turnId,
      originalAttributionMode: attribution.mode, effectiveAttributionMode: attribution.mode,
      originalAssociationStatus: attribution.associationStatus, effectiveAssociationStatus: attribution.associationStatus,
      originalAttributionConfidence: attribution.confidence, effectiveAttributionConfidence: attribution.confidence,
      originalReason: attribution.reason, effectiveReason: attribution.reason
    });
  }
  if (rpcMethod === "tools/call" && toolName && toolName !== "lucy_begin_question") {
    // REQ-0218 D6 — 执行归因（预算 legacy 作用域）与留痕归属分开：
    // 留痕会话值只取 `mcp-session-id`，会话键含身份键；本次原话优先于请求头。
    executionTurnId = requestMeta.lucyTurnId;
    let inquiryAttribution: InquiryCaptureAttribution = { kind: "none" };
    try {
      inquiryAttribution = await attributeInquiryCall({
        userId: identity.userId,
        tokenHashPrefix: identity.tokenHashPrefix ?? "",
        sessionId,
        platform: requestMeta.lucyPlatform,
        client: identity.client,
        capture: inquiryCapture,
        headerKey: explicitTurnId ?? undefined,
        rpcRequestId: requestId,
        tool: toolName,
        workloadClass: resolveWorkloadClass(identity.workloadClass)
      });
    } catch (err) {
      // REQ-0218 D1：参数路径的登记失败按投影健康处理，不阻断本次调用。
      console.error("[lucy-proxy] failed to attribute inquiry capture", err);
    }
    const assignInquiryLink = (
      turnId: string | undefined,
      mode: "explicit" | "session_bound" | "unassigned",
      confidence: "high" | "low" | "none",
      associationStatus: "confirmed" | "candidate" | "unassigned" | "conflict",
      reason?: "turn_attribution_rejected" | "session_missing"
    ): void => {
      requestMeta.lucyTurnId = turnId;
      requestMeta.turnAttributionMode = mode;
      requestMeta.turnAttributionConfidence = confidence;
      Object.assign(requestMeta, {
        associationStatus,
        originalTurnId: turnId, effectiveTurnId: turnId,
        originalAttributionMode: mode, effectiveAttributionMode: mode,
        originalAssociationStatus: associationStatus, effectiveAssociationStatus: associationStatus,
        originalAttributionConfidence: confidence, effectiveAttributionConfidence: confidence,
        originalReason: reason, effectiveReason: reason
      });
      requestMeta.turnAttributionReason = reason;
    };
    if (inquiryAttribution.kind === "registered") {
      assignInquiryLink(
        inquiryAttribution.inquiry.turnId,
        "explicit",
        "high",
        inquiryAttribution.sessionMissing ? "unassigned" : "confirmed",
        inquiryAttribution.sessionMissing ? "session_missing" : undefined
      );
    } else if (inquiryAttribution.kind === "linked") {
      // 同一执行 turn 已经是显式归属时保持既有口径；只把留痕链接指向该问询。
      const keepExistingExplicit =
        requestMeta.turnAttributionMode === "explicit"
        && executionTurnId === inquiryAttribution.inquiry.turnId;
      if (keepExistingExplicit) {
        requestMeta.lucyTurnId = inquiryAttribution.inquiry.turnId;
      } else {
        // Spec 173 / audit-trust：session_bound 只是会话推断，按 candidate + low
        // 记录，不得升为 confirmed / high。
        const sessionBound = inquiryAttribution.mode === "session_bound";
        assignInquiryLink(
          inquiryAttribution.inquiry.turnId,
          inquiryAttribution.mode,
          sessionBound ? "low" : "high",
          sessionBound ? "candidate" : "confirmed",
          undefined
        );
      }
    } else if (inquiryAttribution.kind === "conflict") {
      assignInquiryLink(
        undefined,
        "unassigned",
        "none",
        "conflict",
        "turn_attribution_rejected"
      );
      requestMeta.lucyTurnId = undefined;
    } else if (inquiryAttribution.kind === "session_missing") {
      assignInquiryLink(
        undefined,
        "unassigned",
        "none",
        "unassigned",
        "session_missing"
      );
      requestMeta.lucyTurnId = undefined;
    }
  }
  if (executionTurnId) questionBudget.ensureTurn(executionTurnId, Date.now());

  // Spec 162 §8 / SC-20 — a cancellation is attached to its question when the
  // session resolves to an open turn. Without a session there is nothing to
  // attach, so the notification is recorded without a turn id.
  if (rpcMethod === "notifications/cancelled") {
    try {
      const diag = traceContext.timeoutDiagnostics;
      if (diag) {
        diag.setDispatchTarget("local");
        diag.recordTrigger({
          kind: "mcp_cancelled_notification",
          originLayer: "client",
          detail: "mcp_notifications_cancelled",
          trustedDetail: true,
          proven: true
        });
        diag.recordCancelEvent({
          initiator: "client",
          transport: "mcp_notifications_cancelled",
          state: "requested",
          detail: "mcp_notifications_cancelled",
          trustedDetail: true
        });
      }
    } catch { /* fail-open */ }
    const attribution = reportedTurns.resolve({
      identity,
      sessionId: requestMeta.lucySessionId
    });
    if (attribution.turnId) {
      requestMeta.lucyTurnId = attribution.turnId;
      requestMeta.turnAttributionMode = attribution.mode;
      requestMeta.turnAttributionConfidence = attribution.confidence;
      questionBudget.ensureTurn(attribution.turnId, Date.now());
    }
    recordRequestAudit({
      ts: new Date().toISOString(),
      userId: identity.userId,
      client: identity.client,
      tool: "notifications/cancelled",
      argsSummary,
      outcome: "ok",
      durationMs: Date.now() - start,
      requestId,
      ...requestMeta,
      ...(await auditMeta(identity, "cancelled")),
    });
    res.writeHead(202, { "content-length": "0" });
    res.end();
    return;
  }

  const respondDetailSyncQueryDenial = async (detailReason: PublishSyncDetailReason): Promise<void> => {
    const { responseBody, auditDetail } = await buildDetailSyncQueryFailureBody(
      requestId,
      identity,
      toolArgs,
      detailReason,
      traceId
    );
    res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(responseBody) });
    res.end(responseBody);
    recordRequestAudit({
      ts: new Date().toISOString(),
      userId: identity.userId,
      client: identity.client,
      tool: toolName ?? "tools/call",
      tables: queryTables.length > 0 ? queryTables : undefined,
      argsSummary,
      ...queryMeta,
      outcome: "error",
      errorDetail: `field_exposure_unavailable: ${auditDetail}`,
      executionEvidence: executionEvidenceFromObservation({
        notExecuted: true,
        authorizationAllowed: true
      }),
      durationMs: Date.now() - start,
      responseBytes: Buffer.byteLength(responseBody),
      requestId,
      ...requestMeta,
      ...(await auditMeta(identity, "field_exposure_unavailable"))
    });
    const traceArgsSummary = attachDetailExecutionToArgsSummary(
      argsSummary,
      buildFieldExposureRejectionDetailExecution({
        stage: "planning",
        detailReason
      })
    );
    recordMcpTraceForTool({
      traceId,
      identity,
      toolName: toolName ?? "tools/call",
      status: "error",
      startedAt: new Date(start).toISOString(),
      turnId: requestMeta.lucyTurnId ?? null,
      sessionId: requestMeta.lucySessionId ?? null,
      requestId,
      argsSummary: traceArgsSummary,
      allowed: false,
      reason: "field_exposure_unavailable",
      policySource: "other"
    });
  };

  const respondDetailSyncExplainDenial = async (detailReason: PublishSyncDetailReason): Promise<void> => {
    const data = await buildExplainDetailSyncUnavailableResponse(
      identity,
      toolArgs,
      detailReason,
      traceId
    );
    const responseBody = jsonRpcToolResult(requestId, JSON.stringify(data, null, 2));
    const sourceRefs = await extractSourceRefs(toolName ?? "lucy_explain_query", toolArgs).catch(() => []);
    res.writeHead(200, { "content-type": "application/json" });
    res.end(responseBody);
    recordRequestAudit(
      {
        ts: new Date().toISOString(),
        userId: identity.userId,
        client: identity.client,
        tool: toolName ?? "lucy_explain_query",
        tables: sourceRefs.length > 0 ? sourceRefs.map((ref) => ref.physicalTable) : undefined,
        argsSummary,
        ...queryMeta,
        outcome: "ok",
        executionEvidence: executionEvidenceFromObservation({
          executed: true,
          authorizationAllowed: true
        }),
        durationMs: Date.now() - start,
        responseBytes: Buffer.byteLength(responseBody),
        responseRowCount: 0,
        responseColumnCount: 0,
        responseTruncated: false,
        requestId,
        ...requestMeta,
        ...(await auditMeta(identity, "allowed"))
      },
      sourceRefs
    );
    const explainTraceArgsSummary = attachDetailExecutionToArgsSummary(
      argsSummary,
      buildFieldExposureRejectionDetailExecution({
        stage: "planning",
        detailReason
      })
    );
    recordMcpTraceForTool({
      traceId,
      identity,
      toolName: toolName ?? "lucy_explain_query",
      status: "ok",
      startedAt: new Date(start).toISOString(),
      turnId: requestMeta.lucyTurnId ?? null,
      sessionId: requestMeta.lucySessionId ?? null,
      requestId,
      argsSummary: explainTraceArgsSummary,
      allowed: true,
      reason: "allowed",
      resultSnapshot: {
        rowCount: 0,
        columnCount: 0,
        responseBytes: Buffer.byteLength(responseBody),
        truncated: false
      },
      sourceRefs: sourceRefs.length > 0 ? sourceRefs : null
    });
  };

  // Spec 162 §7.3 / SC-14 — the tools whose permission-denial payload carries
  // the shared allow list. Declared before REQ-0200 pre-arg check so both
  // pre-arg and post-arg denial branches share the exact same set.
  const DENIAL_REPAIR_TOOLS = new Set([
    "discover_data",
    "entity_details",
    "dictionary_search",
    "sl_validate",
    "lucy_query",
    "lucy_read_source"
  ]);

  // REQ-0200 D1/D2 — Tool-level channel check runs BEFORE argument validation
  // (`validateLucyToolArgs` / `queryNormalizationReason`) and any target lookup,
  // preserving REQ-0218 begin registration and budget escape exceptions.
  if (rpcMethod === "tools/call" && toolName) {
    const preBeginVisibility = toolName === BEGIN_QUESTION_TOOL
      ? await resolveBeginListVisibility(
          identity,
          requestMeta.lucySessionId,
          explicitTurnId ?? requestMeta.lucyTurnId
        )
      : null;
    const preRegisterBegin = preBeginVisibility?.canRegister === true;
    const preBudgetEscape = toolName === "lucy_continue_question"
      && budgetEscapeToolReachable(await allowedToolNames(identity).catch(() => [] as string[]));
    if (!preRegisterBegin && !preBudgetEscape) {
      const preChannel = await checkToolChannelOnly(identity, toolName);
      if (!preChannel.allowed || catalogDispatch?.forbidden) {
        circuitAttempt.permit?.cancel();
        const errorMsg = preChannel.allowed ? "tool_forbidden" : preChannel.reason ?? "denied";
        let preDetailSyncReason: PublishSyncDetailReason | undefined;
        if (
          (toolName === "lucy_query" || toolName === "lucy_explain_query") &&
          errorMsg === "field_exposure_unavailable" &&
          isPublishSyncDetailReason(preChannel.exposureDetailReason)
        ) {
          const permittedTools: string[] = await allowedToolNames(identity).catch(() => [] as string[]);
          if (permittedTools.includes(toolName)) {
            preDetailSyncReason = preChannel.exposureDetailReason;
          }
        }
        if (preDetailSyncReason) {
          if (toolName === "lucy_explain_query") {
            await respondDetailSyncExplainDenial(preDetailSyncReason);
          } else {
            await respondDetailSyncQueryDenial(preDetailSyncReason);
          }
          return;
        }
        const compiled = await effectivePermissions(identity).catch(() => null);
        const compilerReason = compiled && !compiled.ok
          ? formatIdentityCompilerReason(compiled.diagnostic)
          : undefined;
        const meta = await auditMeta(identity, errorMsg, compilerReason ? { compilerReason } : undefined);
        const denial = DENIAL_REPAIR_TOOLS.has(toolName)
          ? await buildDenialRepairPayload(identity, errorMsg, toolName, toolArgs as Record<string, unknown> | undefined)
          : null;
        const tracked = await trackRejection(traceContext, errorMsg);
        const unknownTool = errorMsg.startsWith("tool_unclassified:")
          ? await unknownToolGuidance(identity, toolName)
          : null;
        const repeatText = tracked.repeated ? ` ${REPEAT_REJECTION_HINT}` : "";
        const probeDenialData = probeAclDenialData(toolName, errorMsg);
        const visibleDenial = `Access denied: ${errorMsg}${denial?.text ?? ""}${unknownTool?.text ?? ""}${repeatText}`;
        const rawDenialData = denial?.payload ?? unknownTool?.payload ?? probeDenialData ?? {};
        const { unknownTool: _untrustedToolEcho, ...safeDenialData } = rawDenialData;
        const denialData = { ...safeDenialData, reason: publicFailureCode(errorMsg) };
        const mappedDenialCategory = classifyLocalReasonCategory(errorMsg);
        const denialCategory: "input" | "governance" | "authorization" = unknownTool
          ? "input"
          : mappedDenialCategory === "input" || mappedDenialCategory === "governance"
          ? mappedDenialCategory
          : "authorization";
        const responseBody = renderFailureBody(
          {
            jsonrpc: "2.0",
            id: requestId,
            result: {
              isError: true,
              content: [{ type: "text", text: visibleDenial }],
              data: denialData
            }
          },
          {
            origin: "local",
            reason: errorMsg,
            category: denialCategory
          },
          {
            visiblePrefix: [
              denial?.text?.trim(),
              unknownTool ? "请使用本回复 availableTools 中的可用工具名称，不要猜测工具名。" : undefined,
              repeatText.trim()
            ].filter(Boolean).join(" ") || undefined
          }
        );
        res.writeHead(200, { "content-type": "application/json" });
        res.end(responseBody);
        recordRequestAudit({
          ts: new Date().toISOString(),
          userId: identity.userId,
          client: identity.client,
          tool: toolName,
          tables: queryTables.length > 0 ? queryTables : undefined,
          argsSummary,
          ...queryMeta,
          outcome: "denied",
          errorDetail: errorMsg,
          executionEvidence: executionEvidenceFromObservation({
            authorizationDenied: true,
            notExecuted: true
          }),
          durationMs: Date.now() - start,
          responseBytes: Buffer.byteLength(responseBody),
          requestId,
          ...requestMeta,
          ...meta,
        });
        recordMcpTraceForTool({
          traceId,
          identity,
          toolName,
          status: "denied",
          startedAt: new Date(start).toISOString(),
          turnId: requestMeta.lucyTurnId ?? null,
          sessionId: requestMeta.lucySessionId ?? null,
          requestId,
          argsSummary,
          allowed: false,
          reason: errorMsg,
          matchedRule: preChannel.reason
        });
        return;
      }
    }
  }

  const invalidArgumentsReason = queryNormalizationReason ?? (
    rpcMethod === "tools/call" && toolName
      ? toolName === SELF_IDENTITY_GET_TOOL
        ? (selfIdentityArgsValid ? undefined : "invalid_arguments:self_identity_get:unexpected_arguments")
        : validateLucyToolArgs(toolName, toolArgs)
      : undefined
  );
  // REQ-030-114 — 校验通过后捕获并剥离 contextTask：代理消费，不传给 KTX。
  if (rpcMethod === "tools/call" && (toolName === "lucy_read_source" || toolName === "lucy_query")
      && toolArgs && typeof toolArgs === "object" && !Array.isArray(toolArgs)) {
    const record = toolArgs as Record<string, unknown>;
    if ("contextTask" in record) {
      const value = record.contextTask;
      requestContextTask = typeof value === "string" && value.trim() ? value.trim() : undefined;
      delete record.contextTask;
    }
  }

  const respondInvalidArguments = async (
    invalidArgumentsReason: string,
    baseHint?: string,
    data?: Record<string, unknown>,
    audit?: { reason: string; detail?: string },
    traceDetailExecution?: FieldExposureRejectionDetailExecution
  ): Promise<void> => {
    circuitAttempt.permit?.cancel();
    const auditReason = audit?.reason ?? invalidArgumentsReason;
    const auditErrorDetail = audit?.detail ? `${auditReason}: ${audit.detail}` : auditReason;
    const tracked = await trackRejection(traceContext, auditReason);
    const queryName = formatToolNameForSession("lucy_query", requestToolProfile);
    const visibleHint = baseHint === LUCY_QUERY_MEASURES_HINT ? baseHint.replace(/^lucy_query /, `${queryName} `) : baseHint;
    const hint = [visibleHint, tracked.repeated ? REPEAT_REJECTION_HINT : undefined].filter(Boolean).join(" ") || undefined;
    const text = `${data && !invalidArgumentsReason.startsWith("invalid_arguments:") && !QUERY_GUARD_INPUT_REASONS.has(invalidArgumentsReason) ? "Access denied" : "Invalid arguments"}: ${invalidArgumentsReason}${hint ? `. ${hint}` : ""}`;
    const detailReason = typeof data?.detail_reason === "string" ? data.detail_reason : undefined;
    const recovery = toolName === "lucy_query"
      || (toolName === "lucy_explain_query" && (invalidArgumentsReason.endsWith(`:${DETAIL_FIELD_REFERENCE_FORMAT_UNSUPPORTED}`)
        || invalidArgumentsReason === ORDER_GROUPING_DENIAL.lucy_explain_query))
      ? recoveryForPlanningDenial({ detailReason, denyReason: invalidArgumentsReason, traceId })
      : undefined;
    const payload = recovery ? { ...(data ?? {}), recovery } : data;
    // REQ-0259 —— 既有机器理由码必须留在公开信封里（它本来就在可见文本中），
    // 否则中文文案会把它整体丢掉。
    const publicPayload = { ...(payload ?? {}), reason: ["no_grain", "row_identity_unproven", "definition_invalid"].includes(detailReason ?? "") ? "detail_true_rows_unavailable" : publicFailureCode(invalidArgumentsReason) };
    const governanceReasons = new Set([
      "no_grain",
      "row_identity_unproven",
      "definition_invalid",
      "definition_or_generation_unavailable",
      "index_not_synced",
      "recovery_pending",
      "execution_unconfirmed",
      "generation_mismatch"
    ]);
    const authorizationReasons = new Set(["grain_not_exposed", "field_not_exposed", "row_policy", "acl_denied", "authorization"]);
    const denialCategory = recovery?.owner === "governance" || governanceReasons.has(detailReason ?? "")
      ? "governance" : authorizationReasons.has(detailReason ?? "") ? "authorization" : "input";
    const responseBody = renderFailureBody(
      { jsonrpc: "2.0", id: requestId, result: { isError: true, content: [{ type: "text", text }], data: publicPayload } },
      {
        origin: "local",
        reason: invalidArgumentsReason,
        category: denialCategory,
        recovery,
        traceId
      },
      // 仅保留已授权修复提示；原始理由后缀只进审计。
      { visiblePrefix: [denialCategory === "input" && invalidArgumentsReason === "invalid_arguments:lucy_query:measures_required" ? `请按 ${queryName} 的参数合同补充 measures 或明细字段。` : undefined, hint].filter(Boolean).join(" ") || undefined }
    );
    const fieldDenied = data?.detail_reason === "grain_not_exposed";
    res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(responseBody) });
    res.end(responseBody);
    recordRequestAudit({
      ts: new Date().toISOString(),
      userId: identity.userId,
      client: identity.client,
      tool: toolName ?? "tools/call",
      tables: queryTables.length > 0 ? queryTables : undefined,
      argsSummary,
      ...queryMeta,
      outcome: fieldDenied ? "denied" : "error",
      errorDetail: auditErrorDetail,
      // 入参 / 语义校验失败发生在上游调用之前 → 本次尝试**未执行**，
      // 不是执行失败（notExecuted 先于 verifiedFailure 判定）。
      executionEvidence: executionEvidenceFromObservation({
        notExecuted: true,
        ...(fieldDenied ? { authorizationDenied: true } : { authorizationAllowed: true })
      }),
      durationMs: Date.now() - start,
      responseBytes: Buffer.byteLength(responseBody),
      requestId,
      traceId,
      ...requestMeta,
      ...(await auditMeta(identity, auditReason)),
    });
    const traceDetailExecutionForRejection = invalidArgumentsReason === "field_exposure_unavailable"
      || isDetailSyncMappedReason(detailReason)
      ? (traceDetailExecution ?? buildFieldExposureRejectionDetailExecution({ detailReason }))
      : undefined;
    const traceArgsSummary = traceDetailExecutionForRejection
      ? attachDetailExecutionToArgsSummary(argsSummary, traceDetailExecutionForRejection)
      : argsSummary;
    recordMcpTraceForTool({
      traceId,
      identity,
      toolName: toolName ?? "tools/call",
      status: fieldDenied ? "denied" : "error",
      startedAt: new Date(start).toISOString(),
      turnId: requestMeta.lucyTurnId ?? null,
      sessionId: requestMeta.lucySessionId ?? null,
      requestId,
      argsSummary: traceArgsSummary,
      allowed: false,
      reason: auditReason,
      policySource: "other"
    });
  };
  if (invalidArgumentsReason) {
    // SC-05：整个查询形状缺失同样是 KTX 必然拒绝的形状，文案同样带示例（只加提示，不新增拒绝条件）。
    const shapeHint = invalidArgumentsReason === "invalid_arguments:lucy_query:query_shape_required"
      ? LUCY_QUERY_MEASURES_HINT
      : undefined;
    if (toolName === SELF_IDENTITY_GET_TOOL) {
      // REQ-0376 — surface the stable machine code without echoing input values or schema.
      await respondInvalidArguments(invalidArgumentsReason, undefined, {
        detail_reason: "invalid_arguments:self_identity_get:unexpected_arguments",
        retryable: false
      });
      return;
    }
    await respondInvalidArguments(invalidArgumentsReason, shapeHint);
    return;
  }

  // REQ-0137 §3.2.2 — `where` compatibility alias → `filters`, normalized AFTER
  // validateLucyToolArgs and BEFORE the ACL check so the protected-source guard
  // judges `filters` and `where` is never forwarded as a raw SQL fragment.
  // (The caliber-binding D12 gate judges `caliberBindingRawArgs` instead.)
  if (rpcMethod === "tools/call" && (toolName === "lucy_query" || toolName === "lucy_explain_query")) {
    const aliasResult = normalizeWhereAliasToFilters(toolName, toolArgs);
    if (!aliasResult.ok) {
      await respondInvalidArguments(aliasResult.reason);
      return;
    }
    if (aliasResult.args !== toolArgs) {
      toolArgs = aliasResult.args;
      setAuditExecArgs(toolArgs);
    }
    // REQ-0372 G5-A (B1) — pure syntactic op="between" validation & expansion BEFORE aclCheck
    // so both RLS scoped-filter-guard (inside aclCheck) and unprotected validators see gte/lte.
    // Zero catalog/ACL lookup guarantees zero AUTH-03 hidden-column side-channel.
    if (isPlainRecord(toolArgs)) {
      rawArgsBeforeBetween = deepCopyJson(toolArgs);
    }
    const betweenResult = validateAndExpandBetweenFilters(toolName, toolArgs);
    if (!betweenResult.ok) {
      await respondInvalidArguments(betweenResult.reason);
      return;
    }
    if (betweenResult.changed) {
      expandedBetweenCount = betweenResult.expandedCount;
      toolArgs = betweenResult.args;
      setAuditExecArgs(toolArgs);
    }
  }

  // REQ-0230 — lucy-ops：连接别名、Pre-parse ACL、严格来源解析；物化延后到细粒度 ACL 之后。
  const respondExistingAclDeny = async (reason: string): Promise<void> => {
    const denial = toolName && DENIAL_REPAIR_TOOLS.has(toolName)
      ? await buildDenialRepairPayload(identity, reason, toolName, toolArgs as Record<string, unknown> | undefined)
      : null;
    const tracked = await trackRejection(traceContext, reason);
    const repeatText = tracked.repeated ? ` ${REPEAT_REJECTION_HINT}` : "";
    const visibleDenial = `Access denied: ${reason}${denial?.text ?? ""}${repeatText}`;
    const denialData = { ...(denial?.payload ?? {}), reason: publicFailureCode(reason) };
    const mappedDenialCategory = classifyLocalReasonCategory(reason);
    const denialCategory: "input" | "governance" | "authorization" =
      mappedDenialCategory === "input" || mappedDenialCategory === "governance"
        ? mappedDenialCategory
        : "authorization";
    const responseBody = renderFailureBody(
      {
        jsonrpc: "2.0",
        id: requestId,
        result: {
          isError: true,
          content: [{ type: "text", text: visibleDenial }],
          data: denialData
        }
      },
      {
        origin: "local",
        reason,
        category: denialCategory,
        traceId
      },
      {
        visiblePrefix: [denial?.text?.trim(), repeatText.trim()].filter(Boolean).join(" ") || undefined
      }
    );
    res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(responseBody) });
    res.end(responseBody);
    recordRequestAudit({
      ts: new Date().toISOString(),
      userId: identity.userId,
      client: identity.client,
      tool: toolName ?? "lucy_query",
      tables: queryTables.length > 0 ? queryTables : undefined,
      argsSummary,
      ...queryMeta,
      outcome: "denied",
      decisionReason: reason,
      errorDetail: reason,
      executionEvidence: executionEvidenceFromObservation({
        notExecuted: true,
        authorizationDenied: true
      }),
      durationMs: Date.now() - start,
      responseBytes: Buffer.byteLength(responseBody),
      requestId,
      ...requestMeta,
      ...(await auditMeta(identity, reason))
    });
  };
  let governanceBindId: string | undefined;
  let pendingOpsGovernance:
    | {
        sourceName: string;
        parsed: Exclude<ReturnType<typeof parseAndStripGovFilters>, { code: string }>;
        sourceWasOmitted: boolean;
      }
    | undefined;
  let boundGovernanceMaterializationId: string | undefined;
  let boundGovernanceSourceName: string | undefined;
  const releaseGovernanceBind = (): void => {
    if (!governanceBindId) return;
    releaseGovernanceMaterializationBind(governanceBindId);
    governanceBindId = undefined;
  };
  const respondOpsGovernanceError = async (
    code: string,
    category: "input" | "governance",
    text: string
  ): Promise<void> => {
    const publicCode = publicFailureCode(code);
    const hint = opsGovernanceRecoveryHint(publicCode, requestToolProfile);
    const responseBody = renderFailureBody(
      {
        jsonrpc: "2.0",
        id: requestId,
        result: {
          isError: true,
          content: [{ type: "text", text }],
          data: { reason: publicCode, hint, next_step: hint }
        }
      },
      { origin: "local", category, reason: publicCode, traceId },
      { visiblePrefix: hint }
    );
    res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(responseBody) });
    res.end(responseBody);
    recordRequestAudit({
      ts: new Date().toISOString(),
      userId: identity.userId,
      client: identity.client,
      tool: toolName ?? "lucy_query",
      tables: queryTables.length > 0 ? queryTables : undefined,
      argsSummary,
      ...queryMeta,
      outcome: "error",
      errorDetail: code,
      executionEvidence: executionEvidenceFromObservation({
        notExecuted: true,
        authorizationAllowed: true
      }),
      durationMs: Date.now() - start,
      responseBytes: Buffer.byteLength(responseBody),
      requestId,
      ...requestMeta,
      ...(await auditMeta(identity, publicFailureCode(code)))
    });
  };
  if (rpcMethod === "tools/call" && toolName === "lucy_query" && toolArgs && typeof toolArgs === "object" && !Array.isArray(toolArgs)) {
    const record = toolArgs as Record<string, unknown>;
    const connCanon = canonicalizeAllConnectionAliases(record);
    if (!connCanon.ok) {
      await respondInvalidArguments(
        connCanon.reason === "invalid"
          ? "invalid_arguments:lucy_query:connection_alias_invalid"
          : "invalid_arguments:lucy_query:connection_alias_conflict",
        "请统一 connectionId／connection_id／connection 为同一非空连接后重试。"
      );
      return;
    }
    const connectionId = connCanon.ok && !connCanon.omitted ? connCanon.value : undefined;
    const sourceNameHint =
      typeof record.sourceName === "string"
        ? record.sourceName
        : typeof record.source_name === "string"
          ? record.source_name
          : typeof record.source === "string"
            ? record.source
            : typeof record.table === "string"
              ? record.table
              : undefined;

    if (connectionId === OPS_EVIDENCE_CONNECTION_ID || (typeof record.filters !== "undefined" && connectionId)) {
      if (connectionId === OPS_EVIDENCE_CONNECTION_ID) {
        const channel = await checkToolChannelOnly(identity, toolName);
        if (!channel.allowed) {
          await respondExistingAclDeny(channel.reason ?? "denied");
          return;
        }
        const perms = await effectivePermissions(identity).catch(() => null);
        const connections = perms?.ok ? perms.permissions.connections : [];
        const sources = perms?.ok ? perms.permissions.sources : [];
        // Spec 149：lucy-ops 只认显式列出，`*` 不算授权。
        const hasOpsConnection = connections.includes(OPS_EVIDENCE_CONNECTION_ID);
        const hasOpsSource = sources.some((entry) => entry.connectionId === OPS_EVIDENCE_CONNECTION_ID);
        if (!hasOpsConnection || !hasOpsSource) {
          const reason = !hasOpsConnection
            ? `unknown_or_forbidden_connection:${OPS_EVIDENCE_CONNECTION_ID}`
            : "explicit_table_required:<empty>";
          await respondExistingAclDeny(reason);
          return;
        }
      }

      const parsed = parseAndStripGovFilters(record.filters, {
        connectionId,
        sourceName: connectionId === OPS_EVIDENCE_CONNECTION_ID ? undefined : sourceNameHint
      });
      if (isGovFilterError(parsed)) {
        const reason = parsed.reason;
        const responseBody = jsonRpcToolResult(requestId, `Invalid arguments: ${reason}`, { isError: true, feedback: { origin: "local", category: "input", reason: publicFailureCode(reason), traceId } });
        res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(responseBody) });
        res.end(responseBody);
        recordRequestAudit({
          ts: new Date().toISOString(),
          userId: identity.userId,
          client: identity.client,
          tool: toolName ?? "lucy_query",
          tables: queryTables.length > 0 ? queryTables : undefined,
          argsSummary,
          ...queryMeta,
          outcome: "error",
          errorDetail: reason,
          executionEvidence: executionEvidenceFromObservation({
            notExecuted: true,
            authorizationAllowed: true
          }),
          durationMs: Date.now() - start,
          responseBytes: Buffer.byteLength(responseBody),
          requestId,
          ...requestMeta,
          ...(await auditMeta(identity, reason))
        });
        return;
      }

      if (connectionId === OPS_EVIDENCE_CONNECTION_ID) {
        let stripped = applyStrippedGovFilters(record, parsed);
        const sourceMap = await committedSourceMap().catch(() => null);
        const resolved = await resolveOpsGovernanceQuery({
          args: stripped,
          resolve: async (conn, source) => {
            if (!sourceMap || sourceMap.compileError) return null;
            return resolveCanonicalSourceKey(conn, source, { sourceMap });
          }
        });
        if (resolved.kind === "error") {
          if (resolved.code === "invalid_arguments") {
            await respondInvalidArguments(resolved.message, opsGovernanceRecoveryHint(resolved.code, requestToolProfile));
            return;
          }
          await respondOpsGovernanceError(
            resolved.code,
            "input",
            `${resolved.code}: ${opsGovernanceRecoveryHint(resolved.code, requestToolProfile)}`
          );
          return;
        }
        if (resolved.kind === "legacy") {
          const legacyParsed = parseAndStripGovFilters(record.filters, {
            connectionId,
            sourceName: resolved.sourceName
          });
          if (isGovFilterError(legacyParsed)) {
            await respondInvalidArguments(legacyParsed.reason);
            return;
          }
          stripped = applyStrippedGovFilters({ ...stripped, sourceName: resolved.sourceName }, legacyParsed);
        } else if (resolved.kind === "governance") {
          const omitted = !["sourceName", "source_name", "source", "table"].some((key) => {
            const value = stripped[key];
            return typeof value === "string" && value.trim().length > 0;
          });
          stripped = { ...resolved.args };
          pendingOpsGovernance = { sourceName: resolved.sourceName, parsed, sourceWasOmitted: omitted };
        }
        toolArgs = stripped;
        const params =
          parsedRpc?.params && typeof parsedRpc.params === "object" && !Array.isArray(parsedRpc.params)
            ? (parsedRpc.params as Record<string, unknown>)
            : undefined;
        if (params) params.arguments = stripped;
      }
    }
  }

  /**
 * Spec 162 §7.8 / SC-13 / SC-19 — 认证路径 and the single template pilot.
 *
 * Execution is still a role-scoped `lucy_query`: the route/template never
 * grants access. A role that cannot read the source gets a permission denial
 * whose repair list is drawn only from that role's ACL. The success payload
 * always carries the source and, when declared, the applied version.
 */
async function writeCertifiedRouteResponse(
  identity: Identity,
  toolName: string,
  toolArgs: unknown,
  context: {
    res: ServerResponse;
    requestId: string | number;
    start: number;
    requestMeta: Partial<Parameters<typeof writeLog>[0]>;
    argsSummary: Record<string, unknown> | undefined;
    queryMeta: Partial<Parameters<typeof writeLog>[0]>;
    traceId: string;
  }
): Promise<void> {
  const { res, requestId, start, requestMeta, argsSummary, queryMeta, traceId } = context;
  const args = (toolArgs && typeof toolArgs === "object" && !Array.isArray(toolArgs)
    ? toolArgs as Record<string, unknown>
    : {}) as Record<string, unknown>;
  const firstString = firstStringField(args, ["routeId", "route_id"]) ?? "";
  const templateId = firstStringField(args, ["templateId", "template_id"]) ?? "";
  const identifier = toolName === "lucy_report_template" ? templateId : firstString;

  const resolved = await effectivePermissions(identity).catch(() => null);
  const permissions = resolved?.ok ? resolved.permissions : undefined;
  const readsSource = (source: string): boolean => {
    if (!permissions) return false;
    if (permissions.tables.includes("*")) return true;
    return permissions.sources.some((entry) => entry.sourceName === source || entry.table === source);
  };

  type Gate =
    | { ok: true; routeId: string; source: string; version?: string; query: Record<string, unknown> }
    | {
      ok: false;
      decision: "permission_denied" | "not_found";
      reason: string;
      repair: { connections: string[]; sources: string[] } | null;
    };

  const denyWith = (decision: "permission_denied" | "not_found", reason: string): Gate => ({
    ok: false,
    decision,
    reason,
    repair: permissions
      ? denialAllowList({ connections: permissions.connections, sources: permissions.sources })
      : null
  });

  let gate: Gate;
  if (toolName === "lucy_report_template") {
    const template = identifier ? lookupReportTemplate(identifier) : undefined;
    if (!template) {
      gate = denyWith("not_found", "report_template_not_found");
    } else if (!readsSource(template.source)) {
      gate = denyWith("permission_denied", `explicit_table_required:${template.source}`);
    } else {
      gate = {
        ok: true,
        routeId: template.templateId,
        source: template.source,
        version: template.version,
        query: { connectionId: template.source.split(".")[0], sourceName: template.source }
      };
    }
  } else {
    const resolvedRoute = resolveCertifiedRoute(identifier, {
      readsSource,
      permissions: permissions
        ? { connections: permissions.connections, sources: permissions.sources }
        : undefined
    });
    if (!resolvedRoute.ok) {
      gate = resolvedRoute.decision === "permission_denied"
        ? { ok: false, decision: "permission_denied", reason: resolvedRoute.reason, repair: resolvedRoute.repair }
        : { ok: false, decision: "not_found", reason: resolvedRoute.reason, repair: null };
    } else {
      const route = resolvedRoute.route;
      gate = {
        ok: true,
        routeId: route.routeId,
        source: route.source,
        version: route.version,
        query: route.query
      };
    }
  }
  if (gate.ok) {
    noteCostAsset(normalizeAssetRef({
      kind: toolName === "lucy_report_template" ? "template" : "route",
      resourceKey: gate.routeId,
      action: "query_attempted",
      stage: "dispatch",
      versionRef: gate.version ?? null,
      versionSource: gate.version ? "producer_version" : "unknown",
      extraction: "resolved_producer",
      confidence: "high",
      provenance: toolName === "lucy_report_template" ? "template_registry" : "route_registry",
      namespace: emptyNamespace()
    }));
  } else if (identifier) {
    noteCostAsset(normalizeAssetRef({
      kind: toolName === "lucy_report_template" ? "template" : "route",
      resourceKey: identifier,
      action: gate.decision === "permission_denied" ? "denied" : "requested_ref",
      stage: gate.decision === "permission_denied" ? "resolved" : "requested",
      versionRef: null,
      versionSource: "unknown",
      extraction: "declared_reference",
      confidence: "low",
      provenance: "declared_reference",
      namespace: emptyNamespace()
    }));
  }
  noteCostDecision("pre_dispatch");

  const respond = async (payload: unknown, isError: boolean, decisionReason: string, errorDetail?: string): Promise<void> => {
    const publicPayload = isError && isPlainRecord(payload) && typeof payload.error === "string"
      ? { ...payload, error: publicFailureCode(payload.error) } : payload;
    const responseBody = jsonRpcToolResult(requestId, JSON.stringify(publicPayload, null, 2), isError ? { isError: true, feedback: { origin: "local", reason: publicFailureCode(decisionReason), ...(!gate.ok ? { category: gate.decision === "permission_denied" ? "authorization" : "input" } : {}) } } : {});
    res.writeHead(200, { "content-type": "application/json" });
    res.end(responseBody);
    const denied = decisionReason.includes("required") || decisionReason.includes("forbidden");
    recordRequestAudit({
      ts: new Date().toISOString(),
      userId: identity.userId,
      client: identity.client,
      tool: toolName ?? "tools/call",
      argsSummary,
      ...queryMeta,
      outcome: isError ? (denied ? "denied" : "error") : "ok",
      errorDetail,
      durationMs: Date.now() - start,
      responseBytes: Buffer.byteLength(responseBody),
      requestId,
      ...requestMeta,
      ...(await auditMeta(identity, decisionReason)),
    });
    recordMcpTraceForTool({
      traceId,
      identity,
      toolName: toolName ?? "tools/call",
      status: isError ? (denied ? "denied" : "error") : "ok",
      startedAt: new Date(start).toISOString(),
      turnId: requestMeta.lucyTurnId ?? null,
      sessionId: requestMeta.lucySessionId ?? null,
      requestId,
      argsSummary,
      allowed: !isError,
      reason: decisionReason
    });
  };

  if (!gate.ok) {
    const failureDimension = gate.decision === "permission_denied" ? "权限拒绝" : "用法与语义";
    // 拒绝响应只保留错误定位，不附带全量连接/来源清单（避免上下文膨胀）。
    await respond(
      { error: gate.reason, failureDimension },
      true,
      gate.reason,
      gate.reason
    );
    return;
  }

  if (questionBudgetBypassEnabled() && questionBudgetEnabled()) {
    const compiledBudget = await effectivePermissions(identity).catch(() => null);
    const allowedTools = compiledBudget && compiledBudget.ok ? (compiledBudget.permissions.tools ?? []) : [];
    // P1-74 / D7：计费问数身份即使未显式授予 continue，也按数据问数能力获得逃生可达。
    const canContinue = allowedTools.includes("lucy_continue_question") || allowedTools.includes("*") || budgetEscapeToolReachable(allowedTools);
    const canBegin = allowedTools.includes("lucy_begin_question") || allowedTools.includes("*");
    // T03b P2：certified-route 与既有入口共用同一 legacy 兜底作用域；
    // stable 模式由 identityKey/sessionId 覆盖，fallbackScope 不参与。
    const budgetScope = legacyBudgetFallback(identity, requestMeta.lucySessionId);
    const budgetDecision = await questionBudget.consumePersisted(
      executionTurnId,
      Date.now(),
      undefined,
      budgetScope,
      {
        identityKey: budgetIdentityKey(identity.userId, identity.tokenHashPrefix ?? ""),
        sessionId: requestMeta.lucySessionId,
        canContinue,
        canBegin,
        toolName
      }
    );
    if (budgetDecision.action !== "allow") {
      await respond(
        {
          reason: budgetDecision.reason,
          ...(budgetDecision.action === "stop"
            ? {
                partial: budgetDecision.partial,
                continueToken: budgetDecision.continueToken,
                continuable: budgetDecision.continuable,
                // P1-74 / D4：与数据工具停机同一结构化下一步口径。
                ...(budgetDecision.nextStep ? { next_step: budgetDecision.nextStep } : {})
              }
            : { partial: true })
        },
        true,
        budgetDecision.reason,
        budgetDecision.reason
      );
      return;
    }
    const ticket = budgetDecision.ticket;
    // Spec 162 §6.2：旁路入口同样受绝对执行时限约束。到点停止等待、取消上游，
    // 记账封顶；取消未确认的事实写进审计。
    let upstreamHandle: ClientRequest | null = null;
    const deadlineTimer = ticket
      ? setTimeout(() => {
          try {
            upstreamHandle?.destroy(new Error("absolute_execution_deadline"));
          } catch {
            // 上游句柄可能已关闭；忽略。
          }
          ticket.failedKind = "timed_out";
          void questionBudget.settle(ticket, ticket.startMonoMs + QUESTION_BUDGET_ABS_EXEC_MS, {
            timeoutUnconfirmed: true,
            failedKind: "timed_out"
          });
        }, QUESTION_BUDGET_ABS_EXEC_MS)
      : null;
    deadlineTimer?.unref();
    let bypassFailedKind: "tool_is_error" | undefined;
    try {
      const execution = await forwardAuthorizedLucyQuery(identity, gate.query, (request) => {
        upstreamHandle = request;
      });
      if (!execution.ok) {
        bypassFailedKind = "tool_is_error";
        if (ticket) ticket.failedKind = "tool_is_error";
        await respond(
          { error: execution.reason, routeId: gate.routeId, source: gate.source },
          true,
          execution.reason,
          execution.reason
        );
        return;
      }
      await respond(
        {
          routeId: gate.routeId,
          source: gate.source,
          ...(gate.version ? { appliedVersion: gate.version } : {}),
          result: execution.payload
        },
        false,
        "allowed"
      );
    } finally {
      if (deadlineTimer) clearTimeout(deadlineTimer);
      // 成功、异常和提前退出都结算**同一张票据**（Spec §6.6）。
      if (ticket) {
        await questionBudget.settle(ticket, questionBudget.monoNow(), {
          ...(bypassFailedKind || ticket.failedKind
            ? { failedKind: bypassFailedKind ?? ticket.failedKind }
            : {})
        });
      }
    }
    return;
  }

  // Execution is a normal role-scoped lucy_query — the ACL still decides.
  const execution = await forwardAuthorizedLucyQuery(identity, gate.query);
  if (!execution.ok) {
    await respond(
      { error: execution.reason, routeId: gate.routeId, source: gate.source },
      true,
      execution.reason,
      execution.reason
    );
    return;
  }

  await respond(
    {
      routeId: gate.routeId,
      source: gate.source,
      ...(gate.version ? { appliedVersion: gate.version } : {}),
      result: execution.payload
    },
    false,
    "allowed"
  );
}

/**
 * Spec 162 §7.3 / SC-14 — DENIAL_REPAIR_TOOLS is hoisted above REQ-0200 pre-arg check.
 */

/**
 * P1-37 U2：未知工具名的拒绝指引。清单＝该身份在当前策略版本下真实 `tools/list` 返回过的名称；
 * 没有记录时退回 `allowedToolNames`（其上界，已排除 absolute-deny 与未授权控制面）。
 * 不复用 `DENIAL_REPAIR_TOOLS` 的数据来源载荷。
 */
async function unknownToolGuidance(
  identity: Identity,
  toolName: string
): Promise<{ text: string; payload: Record<string, unknown> }> {
  const policyVersion = getPolicyRuntimeStatus().policyVersion;
  const observed = recallObservedToolNames(identity.userId, identity.tokenHashPrefix ?? "", policyVersion);
  const names = observed ?? await allowedToolNames(identity).catch(() => [] as string[]);
  const text = ` "${toolName}" is not a tool this server provides. Do not guess tool names; `
    + (names.length > 0 ? `use one of: ${names.join(", ")}.` : "call tools/list to see the tools available to you.");
  return {
    text,
    payload: { reason: "tool_unclassified", unknownTool: toolName, availableTools: names }
  };
}

/**
 * Builds the ACL-scoped repair payload shared by every permission denial.
 * Only connections and sources inside the caller's effective permissions are
 * returned; a resolution failure degrades to no list rather than guessing.
 */
async function buildDenialRepairPayload(
  identity: Identity,
  reason: string,
  toolName?: string,
  originalArgs?: Record<string, unknown>
): Promise<{ text: string; payload: Record<string, unknown> } | null> {
  const resolved = await effectivePermissions(identity).catch(() => null);
  if (!resolved?.ok) return null;
  const allow = denialAllowList({
    connections: resolved.permissions.connections,
    sources: resolved.permissions.sources
  });
  // B15：提示内容必须先通过可用性闭环（真实 Schema / 可见性 / 编译能力 /
  // 参数形态 / 可调用性）。无合法目标时给**事实性错误**与可用候选。
  const { evidence, schemaEvidenceAvailable } = await collectRepairEvidence({
    toolArgs: undefined,
    candidateSources: allow.sources,
    visibleSources: new Set(allow.sources),
    callable: true
  });
  const isEmptyExplicitTableRequired = reason === "explicit_table_required:<empty>";
  const denialFailureDimension = isEmptyExplicitTableRequired ? "用法与语义" : "权限拒绝";
  const closure = buildRepairClosure({
    failureDimension: denialFailureDimension,
    candidates: evidence,
    availableCandidates: allow.sources
  });
  const isMetadataSearchTool =
    toolName === "discover_data" || toolName === "dictionary_search";
  const isSensitiveMetadataDenial = isUnscopedMetadataDenial(reason);
  const namedTableRequired = reason.startsWith("explicit_table_required:") && reason !== "explicit_table_required:<empty>";
  const isUncheckedMetadataSearchDenial =
    isMetadataSearchTool && (reason === "tool_forbidden" || reason.startsWith("tool_not_allowed:"));
  // REQ-0147 D4 — 未过全库清单时，四个全域元数据工具的拒绝（含未授予时的
  // `tool_forbidden`／`tool_not_allowed`）走无来源清单正文。判定复用 acl.ts
  // 导出的只读入口，不在此文件复制六条条件。
  const isUncheckedGateDenial =
    toolName !== undefined && UNSCOPED_METADATA_GATE_TOOLS.has(toolName)
    && (reason === "tool_forbidden" || reason.startsWith("tool_not_allowed:"));
  const shouldEvaluateGate = isSensitiveMetadataDenial || isUncheckedGateDenial;
  const passedFullInventory = shouldEvaluateGate
    ? await hasFullInventoryAccessForIdentity(identity).catch(() => false)
    : true;
  // REQ-0278 §4.4 — Shared 4-gate reachability filter for ACL denial `data.nextTools`.
  const resolveDenialNextTools = async (candidates: readonly string[]): Promise<string[]> => {
    const actualAllowed = await allowedToolNames(identity).catch(() => [] as string[]);
    const { admitReadSourceDiscovery } = await import("./field-exposure-discovery.js");
    const exposureAdmit = await admitReadSourceDiscovery({}).catch(() => ({ allow: false as const }));
    return filterReachableNextTools(candidates, {
      allowedTools: actualAllowed,
      capabilities: resolved.permissions.capabilities,
      fieldExposureHealthy: exposureAdmit.allow,
      sourcePresentAndEnabled: allow.sources.length > 0
    });
  };

  // REQ-0278 §4.3 — Frozen denial contracts for row-policy protected sources:
  // eliminate misleading same-source replacement copy & align failureDimension + nextTools.
  if (
    reason === "invalid_arguments:lucy_query:measures_expr_forbidden_on_scoped" ||
    reason === "invalid_arguments:lucy_query:filters_string_forbidden_on_scoped" ||
    reason === "row_policy_query_shape_forbidden"
  ) {
    const nextTools = await resolveDenialNextTools(["lucy_read_source", "lucy_query"]);
    const lead =
      reason === "invalid_arguments:lucy_query:measures_expr_forbidden_on_scoped"
        ? "当前数据源受行权限保护，查询不允许在 measures 中使用自定义表达式（expr）。"
        : reason === "invalid_arguments:lucy_query:filters_string_forbidden_on_scoped"
          ? "当前数据源受行权限保护，查询不允许使用字符串形态的 filters 条件，请改为结构化条件数组。"
          : "当前数据源受行权限保护，单次 lucy_query 不支持跨多源或不受支持的查询形态。";
    const nextText = nextTools.length > 0
      ? `下一跳：${nextTools.join(" → ")}。`
      : "当前身份下暂无可用的下一步工具，请联系管理员检查角色工具授权或数据源配置。";
    return {
      text: ` ${lead}${nextText}`,
      payload: {
        reason,
        failureDimension: "参数形态受限",
        nextTools
      }
    };
  }
  if (reason === "row_policy_requires_wrapped_tool") {
    const nextTools = await resolveDenialNextTools(["lucy_catalog", "lucy_read_source", "lucy_freshness", "lucy_query"]);
    const lead = "当前数据源受行权限保护，不允许直接调用未包装的上游元数据工具，请勿继续重试。";
    const nextText = nextTools.length > 0
      ? `下一跳：${nextTools.join(" → ")}。`
      : "当前身份下暂无可用的受控工具，请联系管理员检查角色工具授权或数据源配置。";
    return {
      text: ` ${lead}${nextText}`,
      payload: {
        reason,
        failureDimension: "权限拒绝",
        nextTools
      }
    };
  }

  if (shouldEvaluateGate && !passedFullInventory) {
    const nextTools = await resolveDenialNextTools(["lucy_catalog", "lucy_read_source", "lucy_query"]);
    // D5 — 零已授权来源：只保留 B15 事实性兜底这句话本身；即使仍有已授权
    // 连接，也不在它前后拼「可用连接」「可用来源」、连接名或 source 名。
    if (allow.sources.length === 0) {
      return {
        text: closure.factualError ? ` ${closure.factualError}` : "",
        payload: {
          reason,
          failureDimension: "权限拒绝",
          nextTools
        }
      };
    }
    let text = "不要调用 entity_details、sl_validate、discover_data、dictionary_search。"
      + "当前身份下这些工具不会成功，不影响已授权数据源查询。";
    text += nextTools.length > 0
      ? `下一跳：${nextTools.join(" → ")}。`
      : "当前身份没有可替代的查数工具，请联系管理员检查角色授权或配置。";
    return {
      text: ` ${text}`,
      payload: {
        reason,
        failureDimension: "权限拒绝",
        nextTools
      }
    };
  }
  // P1-88 / REQ-030-109 — 全域元数据拒绝及未勾选 `discover_data` /
  // `dictionary_search` 触发 `tool_not_allowed:*` 时的逃生引导：区分「全局敏感元数据
  // 搜索受限 / 未开放」与「已授权数据源可查」，`nextTools` 按身份实际四重门禁
  // 过滤（未授 `lucy_read_source` 不得推荐）；来源清单只拼接一次；零来源走 B15 事实性
  // 兜底，不输出「请查询下方可用来源」的死路文案。
  // REQ-0147 — 已过全库清单的身份仍走本分支（含仅因角色未开放搜索工具的拒绝）。
  if (isSensitiveMetadataDenial || isUncheckedMetadataSearchDenial) {
    const nextTools = await resolveDenialNextTools(["lucy_catalog", "lucy_read_source", "lucy_query"]);
    const parts: string[] = [];
    const lead =
      isSensitiveMetadataDenial
        ? "全局元数据搜索当前不可用"
        : `当前角色未开放元数据搜索工具 ${toolName}`;
    const retryGuard =
      isSensitiveMetadataDenial
        ? "请勿继续重试敏感元数据搜索工具"
        : "请勿继续调用或重试 discover_data / dictionary_search";
    if (allow.sources.length > 0) {
      parts.push(
        `${lead}，不影响已授权数据源查询。${retryGuard}`
        + (nextTools.length > 0 ? `，可改用 ${nextTools.join(" → ")} 完成查询。` : "，当前身份暂无可用替代工具，请联系管理员检查配置。")
      );
    } else {
      if (closure.factualError) parts.push(closure.factualError);
      parts.push(`${lead}，不影响已授权数据源查询，且当前身份暂无已授权来源，请联系管理员授权数据源。`);
    }
    return {
      text: parts.length > 0 ? ` ${parts.join(" ")}` : "",
      payload: {
        reason,
        failureDimension: "权限拒绝",
        nextTools
      }
    };
  }
  const hint =
    closure.usableTargets.length > 0
      ? repairHint(
          { failureDimension: "权限拒绝", suggestedSources: closure.usableTargets },
          new Set(allow.sources)
        )
      : schemaEvidenceAvailable
        ? closure.text
        : null;
  const parts: string[] = [];
  if (namedTableRequired) parts.push("该资产需管理员逐表授权。");
  if (hint) parts.push(hint);
  const qualifiedTip = qualifiedReferenceTip(reason, allow.sources);
  if (qualifiedTip) parts.push(qualifiedTip);
  // REQ-030-113 §合同3 — missing-source denials on the query tools carry a
  // copy-pasteable tool-args JSON per visible candidate (only verifiable
  // field combinations; no invented columns, no hidden sources).
  const examples: Array<{ source: string; args: Record<string, unknown> }> = [];
  if (isEmptyExplicitTableRequired
      && (toolName === "lucy_query" || toolName === "lucy_explain_query")
      && originalArgs && typeof originalArgs === "object" && !Array.isArray(originalArgs)) {
    const requestedConnectionId = firstStringValue(
      originalArgs,
      ["connectionId", "connection_id", "connection"]
    );
    const normalizedRequestedConnection = requestedConnectionId
      ? normalizeSourceRef(requestedConnectionId)
      : undefined;
    const candidateSources = (resolved.permissions.sources ?? [])
      .filter((source) => allow.sources.includes(source.sourceName))
      .filter((source) => !normalizedRequestedConnection
        || normalizeSourceRef(source.connectionId ?? "") === normalizedRequestedConnection)
      .filter((source) => Boolean(source.connectionId?.trim() && source.sourceName?.trim()))
      .slice(0, 6);
    for (const candidate of candidateSources) {
      const example = inferSingleSourceQueryArgs({ sources: [candidate] } as EffectivePermissions, originalArgs);
      const exampleArgs: Record<string, unknown> = { ...example.args };
      exampleArgs.connectionId = firstStringValue(
        exampleArgs,
        ["connectionId", "connection_id", "connection"]
      ) ?? requestedConnectionId ?? candidate.connectionId;
      exampleArgs.sourceName = firstStringValue(
        exampleArgs,
        ["sourceName", "source_name", "source", "table"]
      ) ?? candidate.sourceName;
      examples.push({ source: candidate.sourceName, args: exampleArgs });
      parts.push(`候选 ${examples.length}/${candidateSources.length}（来源 ${candidate.sourceName}）可直接提交的工具参数 JSON：${JSON.stringify(exampleArgs)}`);
    }
  }
  return {
    text: parts.length > 0 ? ` ${parts.join(" ")}` : "",
    payload: {
      reason,
      failureDimension: denialFailureDimension,
      ...(examples.length > 0 ? { examples } : {})
    }
  };
}

  if (rpcMethod === "tools/call" && toolName === DETAIL_FETCH_TOOL && frozenDetailConfigured()) {
    let unconfirmed = false;
    const result = await handleFrozenDetailCall(identity, toolArgs).catch(() => {
      unconfirmed = true;
      return { isError: true, content: [{ type: "text", text: "本批暂未确认。请使用同一请求重试。" }] };
    });
    const receipt = "structuredContent" in result ? result.structuredContent : undefined;
    const incomplete = receipt?.status === "incomplete";
    const reason = incomplete ? receipt?.incompleteReason ?? "unknown" : unconfirmed ? "detail_fetch_unconfirmed" : "invalid_arguments";
    const category = ({ unsupported: "unsupported", row_too_wide: "unsupported", view_changed: "governance",
      authorization_changed: "authorization", expired: "input", invalid_arguments: "input", budget: "budget"
    } as Record<string, string>)[reason] ?? "unknown";
    const body = renderFailureBody({ jsonrpc: "2.0", id: requestId, result }, {
      origin: "local", reason, category, traceId,
      ...(unconfirmed ? { recovery: { action: "retry_same_request", executionStatus: "unknown" } } : {})
    }, { assumeFailure: incomplete, visiblePrefix: incomplete ? result.content[0]?.text : undefined });
    res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(body) });
    res.end(body);
    const audit = detailFetchAudit(result);
    recordRequestAudit({
      ts: new Date().toISOString(), userId: identity.userId, client: identity.client, tool: toolName,
      ...audit, durationMs: Date.now() - start,
      responseBytes: Buffer.byteLength(body), requestId, ...requestMeta,
      ...(await auditMeta(identity, audit.decisionReason).catch(() => ({})))
    });
    return;
  }

  // Spec 162 §7.8 — count(*) / count(1) with no source is repaired before the
  // empty-source ACL deny. A named table still reaches aclCheck.
  const respondGuardStop = async (failure: {
    reason: string;
    repair: string;
    failureDimension: LucyCallFailureDimension;
    data?: Record<string, unknown>;
    detail?: string;
  }): Promise<void> => {
    const responseBody = renderFailureBody({
      jsonrpc: "2.0",
      id: requestId,
      result: {
        isError: true,
        content: [{ type: "text", text: failure.repair }],
        data: {
          reason: failure.reason,
          repair: failure.repair,
          failureDimension: failure.failureDimension,
          ...(failure.data ?? {})
        }
      }
    }, { origin: "local", reason: failure.reason, traceId }, { visiblePrefix: failure.repair });
    res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(responseBody) });
    res.end(responseBody);
    recordRequestAudit({
      ts: new Date().toISOString(),
      userId: identity.userId,
      client: identity.client,
      tool: toolName ?? "tools/call",
      tables: queryTables.length > 0 ? queryTables : undefined,
      argsSummary,
      ...queryMeta,
      outcome: "denied",
      decisionReason: failure.reason,
      errorDetail: failure.detail ?? failure.reason,
      failureDimension: failure.failureDimension,
      durationMs: Date.now() - start,
      responseBytes: Buffer.byteLength(responseBody),
      requestId,
      ...requestMeta,
      ...(await auditMeta(identity, failure.reason)),
    });
    recordMcpTraceForTool({
      traceId,
      identity,
      toolName: toolName ?? "tools/call",
      status: "error",
      startedAt: new Date(start).toISOString(),
      turnId: requestMeta.lucyTurnId ?? null,
      sessionId: requestMeta.lucySessionId ?? null,
      requestId,
      argsSummary,
      allowed: false,
      reason: failure.reason,
      policySource: "other"
    });
  };

  // REQ-0282 §3.4.1 — `lucy_read_source` is resolved BEFORE the ACL gate: the
  // request may name an authorized physical table (or `conn.source`) that is
  // not itself a semantic source. Resolution + candidate-level full target
  // authorization share one coherent snapshot; only canonical execution
  // arguments reach the generic ACL below.
  if (
    rpcMethod === "tools/call"
    && toolName === "lucy_read_source"
    && queryGuardrailsEnabled()
    && toolArgs
    && typeof toolArgs === "object"
  ) {
    const projectRoot = await resolveProjectRoot();
    const contentPaths = await loadContentPaths();
    const semanticLayerDir = await servingSemanticDir(projectRoot,path.resolve(projectRoot, contentPaths.semanticLayer));
    const readResolution: ReadSourceResolution = await resolveReadSourceRequest({
      identity,
      rawArgs: toolArgs,
      projectRoot,
      semanticLayerDir,
      signal: readWait.signal
    });
    if (readResolution.status !== "resolved") {
      await respondGuardStop(renderReadSourceFailure(readResolution));
      return;
    }
    readSourceBundle = readResolution.bundle;
    toolArgs = {
      ...(toolArgs as Record<string, unknown>),
      ...readResolution.target.execArgs
    };
    argsSummary = preserveBudgetAuditArgs(argsSummary, summarizeArgsForAudit(toolName, toolArgs as Record<string, unknown>));
  }

  if (rpcMethod === "tools/call" && toolName && queryGuardrailsEnabled()) {
    const countStop = countWithoutSourceBeforeAcl(toolName, toolArgs);
    if (countStop) {
      const responseBody = jsonRpcToolResult(requestId, JSON.stringify({
        reason: countStop.reason,
        repair: countStop.repair,
        failureDimension: countStop.failureDimension,
        traceId
      }), { isError: true, feedback: { origin: "local", reason: countStop.reason, traceId } });
      res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(responseBody) });
      res.end(responseBody);
      recordRequestAudit({
        ts: new Date().toISOString(),
        userId: identity.userId,
        client: identity.client,
        tool: toolName,
        tables: queryTables.length > 0 ? queryTables : undefined,
        argsSummary,
        ...queryMeta,
        outcome: "error",
        decisionReason: countStop.reason,
        errorDetail: countStop.repair,
        failureDimension: countStop.failureDimension,
        durationMs: Date.now() - start,
        responseBytes: Buffer.byteLength(responseBody),
        requestId,
        ...requestMeta,
        ...(await auditMeta(identity, countStop.reason)),
      });
      recordMcpTraceForTool({
        traceId,
        identity,
        toolName,
        status: "error",
        startedAt: new Date(start).toISOString(),
        turnId: requestMeta.lucyTurnId ?? null,
        sessionId: requestMeta.lucySessionId ?? null,
        requestId,
        argsSummary,
        allowed: false,
        reason: countStop.reason,
        policySource: "other"
      });
      return;
    }
  }

  // ACL check for tool calls
  if (rpcMethod === "tools/call" && toolName) {
    const aclSpan = trace.start("acl");
    // REQ-0218 D2：begin 的「可登记」判定与 tools/list 共用同一函数；判定内部已
    // 做 begin 的同一 ACL 检查，命中时不再重复调用 aclCheck。ACL 编译结果与
    // `canBegin`（预算停止提示）保持不变。
    const beginVisibility = toolName === BEGIN_QUESTION_TOOL
      ? await resolveBeginListVisibility(
          identity,
          requestMeta.lucySessionId,
          explicitTurnId ?? requestMeta.lucyTurnId
        )
      : null;
    registerBeginForCall = beginVisibility?.canRegister === true;
    // REQ-030-113 — a single canonical candidate injects `sourceName` even when
    // no field changed, and bare refs are qualified before ACL so first-attempt
    // queries do not fail on explicit_table_required. Ambiguous candidates keep
    // the repair path.
    if ((toolName === "lucy_query" || toolName === "lucy_explain_query")
        && toolArgs && typeof toolArgs === "object" && !Array.isArray(toolArgs)) {
      // REQ-0284 Stage 3 — collect alias declarations from canonicalArgs before Stage 4 bare-field qualification.
      const preStage4Args = toolArgs as Record<string, unknown>;
      if (!pendingOpsGovernance && hasNonEmptyLucyMeasures(preStage4Args)
        && Array.isArray(preStage4Args.order_by) && preStage4Args.order_by.length) {
        orderedAggregate = { input: deepCopyJson(preStage4Args) };
      }
      const orderByDeclarations = collectOrderByDeclarations(preStage4Args);
      const inferredPermissions = await effectivePermissions(identity).catch(() => null);
      if (inferredPermissions?.ok) {
        queryPermissionSnapshotHash = inferredPermissions.permissions.snapshotHash;
        // REQ-0230：治理路径已补规范 sourceName；省略来源时禁止 inferSingleSourceQueryArgs 兜底。
        const skipOpsInfer = Boolean(pendingOpsGovernance?.sourceWasOmitted);
        if (!skipOpsInfer) {
          const inferred = inferSingleSourceQueryArgs(inferredPermissions.permissions, preStage4Args);
          if (inferred.normalizedCount > 0 || inferred.inferredSourceName !== undefined) {
            beforeSourceInference = deepCopyJson(preStage4Args);
            toolArgs = inferred.args;
            setAuditExecArgs(toolArgs);
          }
        }
      }
      // REQ-0284 Stage 5 — deterministic order_by alias binding (8-row decision table, zero downstream on rejection).
      const aliasBinding = decideOrderByBindings(toolArgs as Record<string, unknown>, orderByDeclarations);
      if (!aliasBinding.ok) {
        await respondInvalidArguments(
          aliasBinding.reason,
          aliasBinding.repairHint,
          {
            reason: aliasBinding.reason,
            repair: aliasBinding.repairHint,
            retryable: false,
            failureDimension: "用法与语义"
          },
          { reason: aliasBinding.reason, detail: `row=${aliasBinding.decisionRow}` }
        );
        return;
      }
      if (aliasBinding.changedCount > 0) {
        if (!beforeSourceInference) {
          beforeSourceInference = deepCopyJson(preStage4Args);
        }
        toolArgs = aliasBinding.boundUserArgs;
        setAuditExecArgs(toolArgs);
      }
      // REQ-0284 Stage 5.5 — final safety revalidation after alias binding.
      const boundOrderByUnsafe = revalidateBoundOrderBy(toolArgs as Record<string, unknown>, toolName);
      if (boundOrderByUnsafe) {
        await respondInvalidArguments(boundOrderByUnsafe);
        return;
      }
    }
    // P1-74 / D7：计费问数身份在预算开启时可达逃生工具 —— 不新增数据权限，
    // 仅放宽 `lucy_continue_question` 本工具的调用闸门（wiki-only 等非问数
    // 身份仍走既有 ACL，SC-47 合同不变）。
    const decision = registerBeginForCall
      ? { allowed: true as const, reason: "allowed" }
      : toolName === "lucy_continue_question" && budgetEscapeToolReachable(await allowedToolNames(identity).catch(() => [] as string[]))
      ? { allowed: true as const, reason: "allowed" }
      : orderedAggregate
      ? await aclCheck(identity, toolName, toolArgs, refs => {
          bindMcpAuthorizationRefs(refs);
          orderedAggregate!.sources = orderedSourceIdentity(refs);
        })
      : await aclCheck(identity, toolName, toolArgs, bindMcpAuthorizationRefs);
    if (decision.allowed) {
      aclSpan.end({ status: "ok", reasonCode: "allowed", attrs: { decision: "allow" } });
    } else {
      const aclMapped = mapReasonCode({ decisionReason: decision.reason ?? "denied", outcome: "denied" });
      aclSpan.end({ status: "denied", reasonCode: aclMapped.code, reasonParam: aclMapped.param, errorCategory: aclMapped.errorCategory, attrs: { decision: "deny" } });
    }
    if (!decision.allowed) {
      // REQ-0137 §3.5.5 — record the guard stage that produced the denial.
      if (decision.shapeMode) queryMeta = { ...queryMeta, shapeMode: decision.shapeMode };
      const errorMsg = decision.reason ?? "denied";
      let detailSyncDenialReason: PublishSyncDetailReason | undefined;
      if (
        (toolName === "lucy_query" || toolName === "lucy_explain_query") &&
        errorMsg === "field_exposure_unavailable" &&
        isPublishSyncDetailReason(decision.exposureDetailReason)
      ) {
        // Real tool-permission refusals keep their existing generic denial;
        // only authorized callers receive the publish-sync receipt.
        const permittedTools: string[] = await allowedToolNames(identity).catch(() => [] as string[]);
        if (permittedTools.includes(toolName)) {
          detailSyncDenialReason = decision.exposureDetailReason;
        }
      }
      if (detailSyncDenialReason) {
        if (toolName === "lucy_explain_query") {
          await respondDetailSyncExplainDenial(detailSyncDenialReason);
        } else {
          await respondDetailSyncQueryDenial(detailSyncDenialReason);
        }
        return;
      }
      const compiled = await effectivePermissions(identity).catch(() => null);
      const compilerReason = compiled && !compiled.ok
        ? formatIdentityCompilerReason(compiled.diagnostic)
        : undefined;
      const meta = await auditMeta(identity, errorMsg, compilerReason ? { compilerReason } : undefined);
      // Spec 162 §7.3 / SC-14 — discover_data, entity_details,
      // dictionary_search, lucy_query and lucy_read_source share this one
      // allow-list function. Names outside the caller's ACL never appear.
      const denial = DENIAL_REPAIR_TOOLS.has(toolName)
        ? await buildDenialRepairPayload(identity, errorMsg, toolName, toolArgs as Record<string, unknown> | undefined)
        : null;
      const tracked = await trackRejection(traceContext, errorMsg);
      const unknownTool = errorMsg.startsWith("tool_unclassified:")
        ? await unknownToolGuidance(identity, toolName)
        : null;
      const repeatText = tracked.repeated ? ` ${REPEAT_REJECTION_HINT}` : "";
      // REQ-0228 A1.0 / Spec §2.1 L1：探针的授权拒绝结构化（稳定码＋工具名），形状与
      // 控制面信封错误一致（`{code,message,detail:{tool}}`），客户端不靠文本匹配。
      const probeDenialData = probeAclDenialData(toolName, errorMsg);
      const namedTableDenial = errorMsg.startsWith("explicit_table_required:") && errorMsg !== "explicit_table_required:<empty>";
      // REQ-0148 — 问数面拦截的用户可见文案（术语已登记：新口径尚未装载到问数面）。
      const semanticStaleDenial = errorMsg === SEMANTIC_EXECUTION_STALE_REASON;
      const visibleDenial = semanticStaleDenial
        ? `Access denied: ${SEMANTIC_EXECUTION_STALE_MESSAGE}${repeatText}`
        : namedTableDenial
        ? `${(denial?.text ?? " 该资产需管理员逐表授权。").trimStart()}${repeatText}`
        : `Access denied: ${errorMsg}${denial?.text ?? ""}${unknownTool?.text ?? ""}${repeatText}`;
      const rawDenialData = denial?.payload ?? unknownTool?.payload ?? probeDenialData ?? {};
      const { unknownTool: _untrustedToolEcho, ...safeDenialData } = rawDenialData;
      const denialData = { ...safeDenialData, reason: publicFailureCode(errorMsg) };
      // REQ-0259 / REQ-0278 —— ACL 拒绝是可信的身份裁决：机器理由码与已授权修复参数
      // （sources/connections/nextTools）原样保留，可见文本追加中文三段。
      const isRowPolicyInputDenial =
        errorMsg === "invalid_arguments:lucy_query:measures_expr_forbidden_on_scoped" ||
        errorMsg === "invalid_arguments:lucy_query:filters_string_forbidden_on_scoped" ||
        errorMsg === "row_policy_query_shape_forbidden" ||
        errorMsg === "row_policy_source_ambiguous";
      const isRowPolicyGovernanceDenial = errorMsg === "row_policy_forced_filters_empty";
      const mappedDenialCategory = classifyLocalReasonCategory(errorMsg);
      const denialCategory: "input" | "governance" | "authorization" = unknownTool || isRowPolicyInputDenial
        ? "input"
        : semanticStaleDenial || isRowPolicyGovernanceDenial
        ? "governance"
        : mappedDenialCategory === "input" || mappedDenialCategory === "governance"
        ? mappedDenialCategory
        : "authorization";
      const responseBody = renderFailureBody(
        {
          jsonrpc: "2.0",
          id: requestId,
          result: {
            isError: true,
            content: [{ type: "text", text: visibleDenial }],
            data: denialData
          }
        },
        {
          origin: "local",
          reason: errorMsg,
          category: denialCategory
        },
        { visiblePrefix: [semanticStaleDenial ? SEMANTIC_EXECUTION_STALE_MESSAGE : unknownTool ? "请使用本回复 availableTools 中的可用工具名称，不要猜测工具名。" : denial?.text?.trim(), repeatText.trim()].filter(Boolean).join(" ") || undefined }
      );
      res.writeHead(200, { "content-type": "application/json" });
      res.end(responseBody);
      recordRequestAudit({
        ts: new Date().toISOString(),
        userId: identity.userId,
        client: identity.client,
        tool: toolName,
        tables: queryTables.length > 0 ? queryTables : undefined,
        argsSummary,
        ...queryMeta,
        outcome: "denied",
        errorDetail: errorMsg,
        // ACL 裁决已真实发生（decision.allowed === false）→ 授权拒绝是观测到的事实；
        // 本次尝试未执行，故记 notExecuted 而非 failed。
        executionEvidence: executionEvidenceFromObservation({
          authorizationDenied: true,
          notExecuted: true
        }),
        durationMs: Date.now() - start,
        responseBytes: Buffer.byteLength(responseBody),
        requestId,
        ...requestMeta,
        ...meta,
      });
      const aclTraceArgsSummary = errorMsg === "field_exposure_unavailable"
        ? attachDetailExecutionToArgsSummary(argsSummary, buildFieldExposureRejectionDetailExecution({
            stage: "planning"
          }))
        : argsSummary;
      recordMcpTraceForTool({
        traceId,
        identity,
        toolName,
        status: "denied",
        startedAt: new Date(start).toISOString(),
        turnId: requestMeta.lucyTurnId ?? null,
        sessionId: requestMeta.lucySessionId ?? null,
        requestId,
        argsSummary: aclTraceArgsSummary,
        allowed: false,
        reason: errorMsg,
        matchedRule: decision.reason
      });
      return;
    }
    rowPolicyScopedReadSource = Boolean("rowPolicyScopedReadSource" in decision && decision.rowPolicyScopedReadSource === true);
    if (decision.shapeMode) queryMeta = { ...queryMeta, shapeMode: decision.shapeMode };
    // 未受行权限保护的查询同样不接受子查询 / 未声明 JOIN / 自定义 FROM：
    // 属于输入形态错误（input），不能落入上游未知或被误报为权限不足。
    if (
      (toolName === "lucy_query" || toolName === "lucy_explain_query")
      && hasForbiddenQueryShapeKey(toolArgs)
    ) {
      await respondInvalidArguments(
        `invalid_arguments:${toolName}:query_shape_unsupported`,
        "单次查询不支持子查询、未声明 JOIN 或自定义 FROM；请改写为单来源结构化查询后重试。"
      );
      return;
    }
    // ─── P0-1 问题类型口径绑定 + REQ-0263/REQ-0372 规范化 ───
    // 闸序（Spec D6 + REQ-0372 B1）：
    // ACL → 合并 decision.normalizedArgs → 三段前缀词法规范化 → 非受保护语义校验 → 口径门禁 → forced_filters 注入。
    if (toolName === "lucy_query" || toolName === "lucy_explain_query") {
      // REQ-0372 B1: reconcile decision.normalizedArgs BEFORE prefix normalization so
      // later forced_filters injection does not clobber normalized args.
      if (
        decision.normalizedArgs &&
        typeof decision.normalizedArgs === "object" &&
        !Array.isArray(decision.normalizedArgs)
      ) {
        toolArgs = decision.normalizedArgs;
        decisionNormalizedArgsReconciled = true;
      }
      // REQ-0263 + REQ-0372 —— `schema.table.column` 钉选前缀在 ACL 通过后、口径门禁前
      // 词法级规范化为 `table.column`（覆盖 dimensions / order_by / filters / segments / measures）；
      // 无法安全解析的 3+ 段前缀无论聚合还是明细统一本地显式拒绝（AUTH-03 零探测提示）。
      const refArgs = toolArgs && typeof toolArgs === "object" && !Array.isArray(toolArgs)
        ? toolArgs as Record<string, unknown>
        : undefined;
      const refConnectionId = refArgs && typeof refArgs.connectionId === "string"
        ? refArgs.connectionId
        : undefined;
      const normalizedRefs = await normalizeSchemaPrefixedFieldRefs(toolArgs, refConnectionId);
      if (normalizedRefs.unresolvable) {
        const staleFormatHint = await qualifiedFieldReferenceHint(toolArgs, identity);
        await respondInvalidArguments(
          `invalid_arguments:${toolName}:${DETAIL_FIELD_REFERENCE_FORMAT_UNSUPPORTED}`,
          staleFormatHint,
          { retryable: false, detail_reason: DETAIL_FIELD_REFERENCE_FORMAT_UNSUPPORTED }
        );
        return;
      }
      if (normalizedRefs.normalizedCount > 0) {
        rewrittenSchemaPrefixCount = normalizedRefs.rewrittenRefCount;
        toolArgs = normalizedRefs.args;
        setAuditExecArgs(toolArgs);
      }
      const formatHint = await qualifiedFieldReferenceHint(toolArgs, identity, { detailOnly: true });
      if (formatHint) {
        await respondInvalidArguments(
          `invalid_arguments:${toolName}:${DETAIL_FIELD_REFERENCE_FORMAT_UNSUPPORTED}`,
          formatHint,
          { retryable: false, detail_reason: DETAIL_FIELD_REFERENCE_FORMAT_UNSUPPORTED }
        );
        return;
      }
      // REQ-0137 §3.2.2 + REQ-0372 B1 — run unprotected filter semantics AFTER prefix normalization.
      if (rpcMethod === "tools/call" && decision.rowPolicyProtectedSource !== true) {
        const unprotectedFilterReason = validateUnprotectedLucyFilterSemantics(toolName, toolArgs);
        if (unprotectedFilterReason) {
          await respondInvalidArguments(unprotectedFilterReason);
          return;
        }
      }
      const caliberGate = await checkCaliberBindingGate({
        identity,
        identityKey: budgetIdentityKey(identity.userId, identity.tokenHashPrefix ?? ""),
        sessionId: requestMeta.lucySessionId,
        toolName,
        args: (toolArgs && typeof toolArgs === "object" && !Array.isArray(toolArgs))
          ? toolArgs as Record<string, unknown>
          : {},
        ...(caliberBindingRawArgs ? { rawArgs: caliberBindingRawArgs } : {})
      });
      if (caliberGate.kind === "deny") {
        const denial: CaliberBindingDenial = caliberGate.denial;
        const caliberRepeatText = await repeatRejectionSuffix(traceContext, denial.code);
        const responseBody = renderFailureBody({
          jsonrpc: "2.0",
          id: requestId,
          result: {
            isError: true,
            content: [{ type: "text", text: `${denial.text}${caliberRepeatText}` }],
            data: denial.payload
          }
        }, { origin: "local", reason: denial.code, category: "governance", traceId }, { visiblePrefix: denial.text });
        res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(responseBody) });
        res.end(responseBody);
        recordRequestAudit({
          ts: new Date().toISOString(),
          userId: identity.userId,
          client: identity.client,
          tool: toolName,
          tables: queryTables.length > 0 ? queryTables : undefined,
          argsSummary,
          ...queryMeta,
          outcome: "denied",
          decisionReason: denial.code,
          errorDetail: denial.code,
          failureDimension: denial.payload.failureDimension,
          durationMs: Date.now() - start,
          responseBytes: Buffer.byteLength(responseBody),
          requestId,
          ...requestMeta,
          // 口径偏离是「效果发生前」的拒绝：本次尝试**未执行**（零上游执行）。
          executionEvidence: executionEvidenceFromObservation({
            authorizationAllowed: true,
            notExecuted: true
          }),
          ...(await auditMeta(identity, denial.code))
        });
        recordMcpTraceForTool({
          traceId,
          identity,
          toolName,
          status: "denied",
          startedAt: new Date(start).toISOString(),
          turnId: requestMeta.lucyTurnId ?? null,
          sessionId: requestMeta.lucySessionId ?? null,
          requestId,
          argsSummary,
          allowed: false,
          reason: denial.code,
          matchedRule: denial.payload.dimension
        });
        return;
      }
      // P0-4 §5.2.1 — 门禁 allow 当拍 pin；随请求携带至响应装配。
      if (toolName === "lucy_query") {
        const argsRecord =
          toolArgs && typeof toolArgs === "object" && !Array.isArray(toolArgs)
            ? toolArgs as Record<string, unknown>
            : {};
        argsBeforeRewrite = deepCopyJson(argsRecord);
        requestPinnedCaliber = await captureRequestPinnedCaliberEvidence({
          identityKey: budgetIdentityKey(identity.userId, identity.tokenHashPrefix ?? ""),
          sessionId: requestMeta.lucySessionId
        });
      }
    }
    // ─── P0-3 表级歧义门闩：ACL＋口径之后、上游／explain 成功体之前 ───
    // explain 必须在本段拦截（约本地成功体之前）；不得只挂共享 query guard。
    if (toolName && sourceAmbiguityGateAppliesToTool(toolName)) {
      const sagResolved = await effectivePermissions(identity).catch(() => null);
      // 权限／目录不可读 → fail-closed（D10／SC-24），禁止静默跳过门闩。
      if (!sagResolved?.ok) {
        const denialText = `Access denied: source_ambiguity_gate（表级歧义：目录或权限不可读，请先确认来源表）${await repeatRejectionSuffix(traceContext, "source_ambiguity_gate")}`;
        const denialPayload = {
          reason: "source_ambiguity_gate",
          failureDimension: "source_selection",
          message: "表级歧义：请先确认来源表",
          detail: "catalog_unreliable",
          candidates: [] as unknown[],
          repair: { usableTargets: [], rejected: [], factualError: "当前没有可用的合法目标：目录或权限不可读。", text: "当前没有可用的合法目标：目录或权限不可读。" }
        };
        const responseBody = renderFailureBody(
          {
            jsonrpc: "2.0",
            id: requestId,
            result: {
              isError: true,
              content: [{ type: "text", text: denialText }],
              data: denialPayload
            }
          },
          {
            origin: "local",
            reason: "source_ambiguity_gate",
            // 目录或权限状态不可读属于治理配置缺口。
            category: "governance"
          },
          { visiblePrefix: "当前目录或权限配置尚未就绪，请交治理负责人核对后再查询。" }
        );
        res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(responseBody) });
        res.end(responseBody);
        recordRequestAudit({
          ts: new Date().toISOString(),
          userId: identity.userId,
          client: identity.client,
          tool: toolName,
          tables: queryTables.length > 0 ? queryTables : undefined,
          argsSummary,
          ...queryMeta,
          outcome: "denied",
          decisionReason: "source_ambiguity_gate",
          errorDetail: "catalog_unreliable",
          failureDimension: "source_selection",
          durationMs: Date.now() - start,
          responseBytes: Buffer.byteLength(responseBody),
          requestId,
          ...requestMeta,
          executionEvidence: executionEvidenceFromObservation({
            authorizationAllowed: true,
            notExecuted: true
          }),
          ...(await auditMeta(identity, "source_ambiguity_gate"))
        });
        recordMcpTraceForTool({
          traceId,
          identity,
          toolName,
          status: "denied",
          startedAt: new Date(start).toISOString(),
          turnId: requestMeta.lucyTurnId ?? null,
          sessionId: requestMeta.lucySessionId ?? null,
          requestId,
          argsSummary,
          allowed: false,
          reason: "source_ambiguity_gate"
        });
        return;
      }
      {
        // Critical：必须装配描述／度量／健康态；缺省仅 sourceName＋table 会让中文 description 场景 zero_hits 假放行。
        const enriched = await buildMatchableSourcesForGate(sagResolved.permissions.sources);
        const toolArgsRecord =
          (toolArgs && typeof toolArgs === "object" && !Array.isArray(toolArgs))
            ? toolArgs as Record<string, unknown>
            : {};
        // REQ-0310: only a candidate denial needs schema completion evidence.
        // Keep term matching, visibility and catalog health on the main path.
        const loadRepairProbes = async () => {
          // P1-35 D5: use the full connection/schema/source/physical identity.
          const schemaProbeByIdentity = new Map<string, GateSchemaProbe>();
          const projectRoot = await resolveProjectRoot();
          const listed = await listSources(projectRoot, { skipAuthorizedCounts: true });
          // 度量名取自上面已装配的 overlay（与 measureCount 同源）；读不到名字＝空＝不合法（fail-closed）。
          const measureNamesByKey = new Map(
            enriched.matchableSources.map((m) => [repairEvidenceIdentityKey(m.identity), m.measureNames ?? []])
          );
          for (const src of listed) {
            const key = repairEvidenceIdentityKey({
              connectionId: src.conn,
              schema: src.schema,
              sourceName: src.table,
              physicalTable: src.qualifiedName || `${src.schema}.${src.table}`
            });
            schemaProbeByIdentity.set(key, {
              schemaExists: true,
              completion: src.completion,
              measureNames: measureNamesByKey.get(key) ?? []
            });
          }
          // 权限可见但 listSources 未收录 → schemaExists=false（已知不存在于语义清单）
          for (const s of sagResolved.permissions.sources) {
            const key = repairEvidenceIdentityKey({
              connectionId: s.connectionId,
              schema: s.schema,
              sourceName: s.sourceName,
              physicalTable: s.table
            });
            if (!schemaProbeByIdentity.has(key)) {
              schemaProbeByIdentity.set(key, {
                schemaExists: false,
                completion: null,
                measureNames: []
              });
            }
          }
          return schemaProbeByIdentity;
        };
        const sagOutcome = await checkSourceAmbiguityGate({
          identityKey: budgetIdentityKey(identity.userId, identity.tokenHashPrefix ?? ""),
          sessionId: requestMeta.lucySessionId,
          toolName,
          args: toolArgsRecord,
          permissions: sagResolved.permissions,
          matchableSources: enriched.matchableSources,
          loadRepairProbes
        });
        if (sagOutcome.kind === "allow" && sagOutcome.selection) {
          sourceSelectionForAv = toSelectionDisclosure(sagOutcome.selection);
        }
        if (sagOutcome.kind === "deny_caliber_unresolved") {
          const unresolvedRepeatText = await repeatRejectionSuffix(traceContext, "caliber_binding_unresolved");
          const responseBody = renderFailureBody({
            jsonrpc: "2.0",
            id: requestId,
            result: {
              isError: true,
              content: [{ type: "text", text: `${sagOutcome.text}${unresolvedRepeatText}` }],
              data: { reason: "caliber_binding_unresolved", failureDimension: "口径绑定" }
            }
          }, { origin: "local", reason: "caliber_binding_unresolved", category: "governance", traceId });
          res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(responseBody) });
          res.end(responseBody);
          recordRequestAudit({
            ts: new Date().toISOString(),
            userId: identity.userId,
            client: identity.client,
            tool: toolName,
            tables: queryTables.length > 0 ? queryTables : undefined,
            argsSummary,
            ...queryMeta,
            outcome: "denied",
            decisionReason: "caliber_binding_unresolved",
            errorDetail: "caliber_binding_unresolved",
            durationMs: Date.now() - start,
            responseBytes: Buffer.byteLength(responseBody),
            requestId,
            ...requestMeta,
            executionEvidence: executionEvidenceFromObservation({
              authorizationAllowed: true,
              notExecuted: true
            }),
            ...(await auditMeta(identity, "caliber_binding_unresolved"))
          });
          recordMcpTraceForTool({
            traceId,
            identity,
            toolName,
            status: "denied",
            startedAt: new Date(start).toISOString(),
            turnId: requestMeta.lucyTurnId ?? null,
            sessionId: requestMeta.lucySessionId ?? null,
            requestId,
            argsSummary,
            allowed: false,
            reason: "caliber_binding_unresolved"
          });
          return;
        }
        if (sagOutcome.kind === "deny") {
          const denial: SourceAmbiguityDenial = sagOutcome.denial;
          const denialText = `Access denied: ${denial.reason}（${denial.message}）${await repeatRejectionSuffix(traceContext, denial.reason)}`;
          const responseBody = renderFailureBody({
            jsonrpc: "2.0",
            id: requestId,
            result: {
              isError: true,
              content: [{ type: "text", text: denialText }],
              data: denial
            }
          }, { origin: "local", reason: denial.reason, category: "input", traceId }, { visiblePrefix: denial.message });
          res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(responseBody) });
          res.end(responseBody);
          recordRequestAudit({
            ts: new Date().toISOString(),
            userId: identity.userId,
            client: identity.client,
            tool: toolName,
            tables: queryTables.length > 0 ? queryTables : undefined,
            argsSummary,
            ...queryMeta,
            outcome: "denied",
            decisionReason: denial.reason,
            errorDetail: denial.reason,
            failureDimension: denial.failureDimension,
            durationMs: Date.now() - start,
            responseBytes: Buffer.byteLength(responseBody),
            requestId,
            ...requestMeta,
            executionEvidence: executionEvidenceFromObservation({
              authorizationAllowed: true,
              notExecuted: true
            }),
            ...(await auditMeta(identity, denial.reason))
          });
          recordMcpTraceForTool({
            traceId,
            identity,
            toolName,
            status: "denied",
            startedAt: new Date(start).toISOString(),
            turnId: requestMeta.lucyTurnId ?? null,
            sessionId: requestMeta.lucySessionId ?? null,
            requestId,
            argsSummary,
            allowed: false,
            reason: denial.reason,
            matchedRule: denial.failureDimension
          });
          return;
        }
        // allow / skip_bound → 继续既有 guardrails／上游／explain
      }
    }
    // REQ-0284: both explain and execution (including Hive) pass this point
    // after ACL / field exposure, schema-prefix binding and source ambiguity.
    if ((toolName === "lucy_query" || toolName === "lucy_explain_query")
      && hasUnprovenAggregateOrder(toolArgs)) {
      await respondInvalidArguments(ORDER_GROUPING_DENIAL[toolName], undefined, {
        retryable: false, failureDimension: "用法与语义"
      });
      return;
    }
    // REQ-0230 — 细粒度 ACL 通过后才物化／绑定；客户端 snapshot_id 在物化前拒绝。
    if (pendingOpsGovernance && toolName === "lucy_query") {
      const currentArgs =
        toolArgs && typeof toolArgs === "object" && !Array.isArray(toolArgs)
          ? (toolArgs as Record<string, unknown>)
          : {};
      if (
        clientSuppliedSnapshotIdAnywhere(currentArgs) ||
        (argsBeforeRewrite && clientSuppliedSnapshotIdAnywhere(argsBeforeRewrite))
      ) {
        await respondOpsGovernanceError(
          OPS_GOVERNANCE_SNAPSHOT_FILTER_FORBIDDEN,
          "input",
          `${OPS_GOVERNANCE_SNAPSHOT_FILTER_FORBIDDEN}: ${opsGovernanceRecoveryHint(OPS_GOVERNANCE_SNAPSHOT_FILTER_FORBIDDEN, requestToolProfile)}`
        );
        return;
      }
      try {
        const projectRoot = await resolveProjectRoot();
        const accessVer = await readAccessYamlVersion(projectRoot).catch(() => ({ version: "unknown", raw: "" }));
        const ktxDigest = await readKtxYamlDigest(projectRoot).catch(() => "unknown");
        const parsed = pendingOpsGovernance.parsed;
        const filtersDigest = digestGovFiltersForKey({
          trust: parsed.trust,
          focus: parsed.focus,
          rowFilters: parsed.rowFilters
        });
        const database = await getAdminAuditDb();
        const bound = await rebuildGovernanceSnapshotAtomic(database, {
          window: parsed.window,
          trust: parsed.trust,
          focus: parsed.focus,
          filtersDigest,
          versions: {
            accessConfigVersion: accessVer.version,
            policyVersion: ktxDigest,
            sourceMapVersion: ktxDigest,
            capabilityDigest: ktxDigest
          },
          projectRoot
        });
        governanceBindId = makeGovernanceBindId(traceId);
        bindGovernanceMaterialization(governanceBindId, bound.materializationId);
        boundGovernanceMaterializationId = bound.materializationId;
        boundGovernanceSourceName = pendingOpsGovernance.sourceName;
        onResponseCleanup(res, releaseGovernanceBind);
        const injected = injectSnapshotIdFilter(currentArgs, bound.materializationId, pendingOpsGovernance.sourceName);
        toolArgs = injected;
        setAuditExecArgs(toolArgs);
        const params =
          parsedRpc?.params && typeof parsedRpc.params === "object" && !Array.isArray(parsedRpc.params)
            ? (parsedRpc.params as Record<string, unknown>)
            : undefined;
        if (params) params.arguments = injected;
      } catch (error) {
        releaseGovernanceBind();
        const reason = error instanceof GovernanceSnapshotUnreadyError
          ? formatAuditErrorWithExternal(OPS_EVIDENCE_GOVERNANCE_UNREADY, error.message)
          : `${OPS_EVIDENCE_GOVERNANCE_UNREADY}:rebuild_failed`;
        await respondOpsGovernanceError(OPS_EVIDENCE_GOVERNANCE_UNREADY, "governance", reason);
        return;
      }
    }
    // Spec 99 §6 — Proxy-only forced_filters injection for lucy_query; strip any user-supplied alias.
    if (toolName === "lucy_query") {
      const argsRecord =
        toolArgs && typeof toolArgs === "object" && !Array.isArray(toolArgs)
          ? toolArgs as Record<string, unknown>
          : {};
      // 若口径门禁未跑到（理论上不应），仍在改写前补齐快照／pin。
      if (!argsBeforeRewrite) argsBeforeRewrite = deepCopyJson(argsRecord);
      if (!requestPinnedCaliber) {
        requestPinnedCaliber = await captureRequestPinnedCaliberEvidence({
          identityKey: budgetIdentityKey(identity.userId, identity.tokenHashPrefix ?? ""),
          sessionId: requestMeta.lucySessionId
        });
      }
      // REQ-0137 §3.0(5) / §3.2.3 + REQ-0372 B1 — forward the guard-normalized args
      // without clobbering post-ACL schema-prefix normalization already reconciled above.
      const rewrittenArgs =
        !decisionNormalizedArgsReconciled &&
        decision.normalizedArgs &&
        typeof decision.normalizedArgs === "object" &&
        !Array.isArray(decision.normalizedArgs)
          ? (decision.normalizedArgs as Record<string, unknown>)
          : argsRecord;
      // 行策略 normalizedArgs 可能丢掉刚注入的 snapshot 合取；保留改写后的业务参数并补回合取。
      const normalizedArgsRecord =
        boundGovernanceMaterializationId && boundGovernanceSourceName
          ? assertTopLevelSnapshotConjunct(
              rewrittenArgs,
              boundGovernanceSourceName,
              boundGovernanceMaterializationId
            )
            ? rewrittenArgs
            : injectSnapshotIdFilter(
                rewrittenArgs,
                boundGovernanceMaterializationId,
                boundGovernanceSourceName
              )
          : rewrittenArgs;
      originalUserFilters =
        argsBeforeRewrite.filters ?? normalizedArgsRecord.filters ?? argsRecord.filters;
      forcedFiltersForAv = decision.forcedFilters;
      scopeIntersectionEmpty = isScopeIntersectionEmpty(normalizedArgsRecord, decision.forcedFilters);
      const record = applyLucyQueryForcedFilters(normalizedArgsRecord, decision.forcedFilters, {
        ...(decision.rlsDialect ? { dialect: decision.rlsDialect } : {}),
        phase0BProven: resolveRlsAnalyticalFlags().phase0BProven
      });
      toolArgs = record;
      setAuditExecArgs(toolArgs);
      const params = parsedRpc?.params && typeof parsedRpc.params === "object" && !Array.isArray(parsedRpc.params)
        ? parsedRpc.params as Record<string, unknown>
        : undefined;
      if (params) params.arguments = record;
    }
    // L25-16 — 控制面工具分流：`lucy_ops_*` 由**代理本地**执行，
    // 绝不转发给 KTX（KTX 不认识这些工具）。
    //
    // fail-closed 的两道闸：
    // ① 上面的 ACL 判定已按 `role.allow.ops` 放行或拒绝；未在登记表里的
    //    `lucy_ops_*` 在 ACL 阶段
    //    就被判为 `tool_unclassified:` 并拒绝，不会走到这里。
    // ② 控制面自己的授权判定在 `invokeOpsTool` 内再做一次（工具级 + 逐对象）。
    if (rpcMethod === "tools/call" && toolName && isControlPlaneTool(toolName)) {
      const projectRoot = await resolveProjectRoot();
      const opsArgs = toolArgs && typeof toolArgs === "object" && !Array.isArray(toolArgs)
        ? (toolArgs as Record<string, unknown>)
        : {};
      // REQ-0171 §3 回执合同：仅两个 Wave-A WAL 路由写工具
      // （WAVE_A_OPS_WRITE_TOOL_NAMES）的**显式提交**响应是写通道校验后的
      // 终态回执，不含查询字节——concept_scan / set_canonical / reject 的回执
      // 合同不同，dry-run 预览也不是终态提交，均不在此标记。提前声明，避免
      // 本次写入自身安装的语义目录守卫在回执发送时把无具体元组的在途请求
      // 误判 unverified 而截断（写入已提交、回执被切是 REQ-0171 §3 明确要堵
      // 的「双阶段回执」缺口）；主体／Token 真实吊销、全局收窄与显式元组判定
      // 不受影响，仍会在 writeHead/write/end 发送点拦截。
      const receiptBarrier = currentBarrierHandle();
      // 「显式提交」与 invokeOpsTool 写类 commit 前置同口径：args 为已校验
      // plain record、dry_run === false，且 idempotency_key / plan_id /
      // confirm_digest 均为非空字符串（均为 dispatcher 既有必填，本守卫不
      // 新增任何强制项）。
      if (
        receiptBarrier &&
        WAVE_A_OPS_WRITE_TOOL_NAMES.includes(toolName) &&
        toolArgs && typeof toolArgs === "object" && !Array.isArray(toolArgs) &&
        opsArgs.dry_run === false &&
        typeof opsArgs.idempotency_key === "string" && opsArgs.idempotency_key.trim() !== "" &&
        typeof opsArgs.plan_id === "string" && opsArgs.plan_id.trim() !== "" &&
        typeof opsArgs.confirm_digest === "string" && opsArgs.confirm_digest.trim() !== ""
      ) {
        receiptBarrier.markControlPlaneReceipt();
      }
      const envelope = await invokeControlPlaneTool({
        toolName,
        args: opsArgs,
        userId: identity.userId,
        tokenHash: hashRequestBearer(normalizeHeader(req.headers.authorization)),
        projectRoot
      });
      const isError = envelope.ok === false;
      const payload = envelope.ok ? envelope.data : envelope.error;
      const responseBody = renderFailureBody({
        jsonrpc: "2.0",
        id: requestId,
        result: {
          ...(isError ? { isError: true } : {}),
          content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
          data: payload
        }
      }, { origin: "local", reason: envelope.ok ? undefined : envelope.error.code });
      res.writeHead(200, {
        "content-type": "application/json",
        "content-length": Buffer.byteLength(responseBody)
      });
      res.end(responseBody);
      const errorDetail = envelope.ok ? undefined : envelope.error.code;
      recordRequestAudit({
        ts: new Date().toISOString(),
        userId: identity.userId,
        client: identity.client,
        tool: toolName,
        argsSummary,
        ...queryMeta,
        outcome: isError ? "error" : "ok",
        errorDetail,
        // 控制面信封是**观测到的事实**：ok 表示这次调用走到了执行与结算；
        // 拒绝码若属于「效果发生前」的集合，则本次尝试**未执行**。
        executionEvidence: executionEvidenceFromObservation({
          authorizationAllowed: true,
          ...(isError
            ? (isOpsNoEffectDenialCode(envelope.error.code)
              ? { notExecuted: true }
              : { failed: true })
            : { executed: true })
        }),
        durationMs: Date.now() - start,
        responseBytes: Buffer.byteLength(responseBody),
        requestId,
        ...requestMeta,
        ...(await auditMeta(identity, errorDetail ?? "ops_control_plane_call"))
      });
      recordMcpTraceForTool({
        traceId,
        identity,
        toolName,
        status: isError ? "error" : "ok",
        startedAt: new Date(start).toISOString(),
        turnId: requestMeta.lucyTurnId ?? null,
        sessionId: requestMeta.lucySessionId ?? null,
        requestId,
        argsSummary,
        allowed: true,
        reason: errorDetail ?? "ops_control_plane_call",
        policySource: "access_policy"
      });
      return;
    }
    // Count before local handlers return as well as before upstream dispatch.
    // REQ-0119 OQ-3：integration 身份默认豁免对话式问询预算（影子计数）；interactive 100% 不变。
    const integrationBudgetExempt =
      resolveWorkloadClass(identity.workloadClass) === "integration" &&
      integrationQuestionBudgetExemptEnabled();
    if (
      rpcMethod === "tools/call" &&
      toolName &&
      isQuestionDataTool(toolName) &&
      questionBudgetEnabled() &&
      integrationBudgetExempt
    ) {
      // 影子：按「若未豁免将被 calls 上限拦住」累计（不拦截、不扣真实预算账本）。
      const shadowKey = budgetScopeKey(
        budgetIdentityKey(identity.userId, identity.tokenHashPrefix ?? ""),
        requestMeta.lucySessionId
      );
      const shadowCalls = ((globalThis as { __lucyIntegrationShadowCalls?: Map<string, number> }).__lucyIntegrationShadowCalls ??=
        new Map<string, number>());
      const next = (shadowCalls.get(shadowKey) ?? 0) + 1;
      shadowCalls.set(shadowKey, next);
      if (next > QUESTION_BUDGET_MAX_CALLS) {
        getMcpExecutionCapacity().noteBudgetShadowRejected();
      }
    } else if (rpcMethod === "tools/call" && toolName && isQuestionDataTool(toolName) && questionBudgetEnabled() && !integrationBudgetExempt) {
      // B16 / B24：持久化预算 + 无 turnId 时按凭证 / 会话级上限兜底。
      // 兜底作用域键取凭证指纹 + 会话，**不因重连或省略 begin_question 而重置**。
      const budgetScope = legacyBudgetFallback(identity, requestMeta.lucySessionId);
      const compiledBudget = await effectivePermissions(identity).catch(() => null);
      const allowedTools = compiledBudget && compiledBudget.ok ? (compiledBudget.permissions.tools ?? []) : [];
      // P1-74 / D7：计费问数身份即使未显式授予 continue，也按数据问数能力获得逃生可达。
      const canContinue = allowedTools.includes("lucy_continue_question") || allowedTools.includes("*") || budgetEscapeToolReachable(allowedTools);
      const canBegin = allowedTools.includes("lucy_begin_question") || allowedTools.includes("*");
      const identityKeyForBudget = budgetIdentityKey(identity.userId, identity.tokenHashPrefix ?? "");
      const consumeOpts = {
        identityKey: identityKeyForBudget,
        sessionId: requestMeta.lucySessionId,
        canContinue,
        canBegin,
        toolName
      };
      let budgetDecision = await questionBudget.consumePersisted(
        executionTurnId,
        Date.now(),
        resolveHeaderPairOrReject400(req.headers, "X-Gateway-Question-Continue", "x-lucy-question-continue") ?? undefined,
        budgetScope,
        consumeOpts
      );
      // REQ-0125 案 A：触顶后内联 continue／new_question，避免合法长会话断用。
      if (budgetDecision.action === "stop" && budgetAutoEscapeEnabled()) {
        const declareScopeKey = questionBudget.resolveScopeKey(executionTurnId, budgetScope, consumeOpts);
        const auto = await applyBudgetAutoEscape({
          budget: questionBudget,
          decision: budgetDecision,
          declareScopeKey,
          now: Date.now(),
          consumeAgain: (continueToken) => questionBudget.consumePersisted(
            executionTurnId,
            Date.now(),
            continueToken,
            budgetScope,
            consumeOpts
          )
        });
        budgetDecision = auto.decision;
        budgetAutoEscapes = auto.escapes;
        if (budgetAutoEscapes.length > 0) {
          argsSummary = {
            ...(argsSummary ?? {}),
            budgetAutoEscape: {
              applied: budgetDecision.action === "allow",
              rounds: budgetAutoEscapes
            }
          };
        }
      }
      if (budgetDecision.action === "reject") {
        // REQ-0122 D2：结构化缩并发重试信封。
        const responseBody = jsonRpcToolResult(requestId, JSON.stringify({
          reason: budgetDecision.reason,
          partial: true,
          retryable: budgetDecision.retryable,
          retryAfterMs: budgetDecision.retryAfterMs,
          next_step: budgetDecision.nextStep
        }), {
          isError: true,
          // REQ-0259 —— 预算拒绝：既有机器载荷保持可解析（reason/partial/
          // retryable/retryAfterMs/next_step 全部保留），反馈对象另附在承载节点。
          feedback: {
            origin: "local",
            reason: budgetDecision.reason,
            category: "budget",
            nextStep: budgetDecision.nextStep as InquiryFeedbackContext["nextStep"],
            retryable: budgetDecision.retryable,
            retryAfterMs: budgetDecision.retryAfterMs
          }
        });
        res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(responseBody) });
        res.end(responseBody);
        recordRequestAudit({
          ts: new Date().toISOString(),
          userId: identity.userId,
          client: identity.client,
          tool: toolName,
          argsSummary,
          ...queryMeta,
          outcome: "error",
          decisionReason: budgetDecision.reason,
          errorDetail: budgetDecision.reason,
          executionEvidence: { authorizationAllowed: true, notExecuted: true },
          durationMs: Date.now() - start,
          responseBytes: Buffer.byteLength(responseBody),
          requestId,
          ...requestMeta,
          ...(await auditMeta(identity, budgetDecision.reason)),
        });
        return;
      }
      if (budgetDecision.action === "stop") {
        // A durable-store fault is NOT a spent budget. It is refused with 503
        // and recorded as an error, so a storage fault can never be read back
        // as a legitimate `budget_stopped` credential.
        if (isBudgetUnavailable(budgetDecision)) {
          // REQ-0259 —— 预算存储不可用（503）：本地可信判定 → availability。
          const failureBody = renderFailureBody(
            {
              jsonrpc: "2.0",
              id: requestId,
              error: { code: -32000, message: "audit_unavailable", data: { reason: budgetDecision.reason } }
            },
            {
              origin: "local",
              reason: "audit_unavailable",
              category: "availability"
            }
          );
          res.writeHead(503, {
            "content-type": "application/json",
            "content-length": Buffer.byteLength(failureBody)
          });
          res.end(failureBody);
          recordRequestAudit({
            ts: new Date().toISOString(),
            userId: identity.userId,
            client: identity.client,
            tool: toolName,
            tables: queryTables.length > 0 ? queryTables : undefined,
            argsSummary,
            ...queryMeta,
            outcome: "error",
            decisionReason: "question_budget_unavailable",
            errorDetail: "question_budget_unavailable",
            durationMs: Date.now() - start,
            responseBytes: Buffer.byteLength(failureBody),
            requestId,
            ...requestMeta,
            ...(await auditMeta(identity, "question_budget_unavailable")),
          });
          return;
        }
        const budgetStopPayload = JSON.stringify({
          reason: budgetDecision.reason,
          partial: budgetDecision.partial,
          continueToken: budgetDecision.continueToken,
          continuable: budgetDecision.continuable,
          // P1-74 / D4：结构化下一步（软信封；预算终止不是权限拒绝）。
          ...(budgetDecision.nextStep ? { next_step: budgetDecision.nextStep } : {}),
          ...(budgetAutoEscapes.length > 0
            ? { budgetAutoEscape: { applied: false, rounds: budgetAutoEscapes } }
            : {})
        });
        // REQ-0259 —— 预算硬停止：信封没有 isError，但确实是语义失败；
        // 既有续查凭据与 next_step 原样保留（文本仍是可解析的机器载荷）。
        const responseBody = renderFailureBody(
          {
            jsonrpc: "2.0",
            id: requestId,
            result: {
              content: [{ type: "text", text: budgetStopPayload }]
            }
          },
          {
            origin: "local",
            reason: budgetDecision.reason,
            category: "budget",
            nextStep: budgetDecision.nextStep as InquiryFeedbackContext["nextStep"]
          },
          { assumeFailure: true }
        );
        res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(responseBody) });
        res.end(responseBody);
        recordRequestAudit({
          ts: new Date().toISOString(),
          userId: identity.userId,
          client: identity.client,
          tool: toolName,
          tables: queryTables.length > 0 ? queryTables : undefined,
          ...queryMeta,
          outcome: "budget_stop",
          decisionReason: "question_budget_exhausted",
          errorDetail: "question_budget_exhausted",
          argsSummary: {
            ...(argsSummary ?? {}),
            budgetContinuation: {
              continuationPresented: budgetDecision.continuationPresented ?? false,
              continuationMatched: budgetDecision.continuationMatched ?? false,
              continuationCreditLeft: budgetDecision.continuationCreditLeft ?? false,
              canContinueByCapability: budgetDecision.canContinueByCapability ?? false
            },
            // REQ-030-035／P1-14：预算终止行写入可复盘快照（不加进 MCP 响应体）。
            ...("budgetSnapshot" in budgetDecision && budgetDecision.budgetSnapshot
              ? { budgetSnapshot: budgetDecision.budgetSnapshot as BudgetSnapshot }
              : {})
          },
          // 闸序事实：ACL 裁决（上方 aclCheck）先于预算闸。预算终止时授权**已经
          // 裁决通过**，因此显式记录该凭据 —— 预算桶不得覆盖已发生的授权裁决，
          // 也不得反推 `not_evaluated`（Spec §4.3(b) / §18.10 F-03）。
          executionEvidence: {
            authorizationAllowed: true,
            notExecuted: true
          },
          durationMs: Date.now() - start,
          responseBytes: Buffer.byteLength(responseBody),
          requestId,
          ...requestMeta,
          ...(await auditMeta(identity, "question_budget_exhausted")),
        });
        recordMcpTraceForTool({
          traceId,
          identity,
          toolName,
          status: "ok",
          startedAt: new Date(start).toISOString(),
          turnId: requestMeta.lucyTurnId ?? null,
          sessionId: requestMeta.lucySessionId ?? null,
          requestId,
          argsSummary,
          allowed: true,
          reason: "question_budget_exhausted",
          policySource: "other"
        });
        return;
      }
      if (budgetDecision.continued) {
        // Spec 162 §6.7 / SC-30：续查生效是**独立于声明**的可区分事实，
        // 并挂到本次数据调用上（同一 requestId）。声明事实写在
        // `lucy_continue_question` 那一行的 `budgetContinuation.declared`。
        const appliedFact = {
          applied: true,
          windowId: budgetDecision.ticket?.windowId ?? null,
          round: budgetDecision.ticket?.round ?? null,
          requestId: budgetDecision.ticket?.requestId ?? null
        };
        const previousFact = (argsSummary?.budgetContinuation ?? {}) as Record<string, unknown>;
        // REQ-030-035 R3：续查换窗生效行带换窗前快照（eventKind=continuation_rollover）。
        const rolloverSnap =
          "budgetSnapshot" in budgetDecision ? budgetDecision.budgetSnapshot : undefined;
        argsSummary = {
          ...(argsSummary ?? {}),
          budgetContinuation: { ...previousFact, ...appliedFact },
          ...(rolloverSnap ? { budgetSnapshot: rolloverSnap } : {})
        };
      }
      if (budgetDecision.reopened) {
        // P1-74 / Task 2：new_question 重开在**本次数据调用**兑现 —— 换窗与准入
        // 同一事务已提交；预算行解除旧 turn 归属。清除**仍为当前值的** reported-turn
        // 指针（只 forget 旧 turnId，不碰其它候选），不新建上报 turn／BindingSession。
        const appliedReopen = {
          applied: true,
          windowId: budgetDecision.ticket?.windowId ?? null,
          round: budgetDecision.ticket?.round ?? null,
          requestId: budgetDecision.ticket?.requestId ?? null
        };
        const previousReopen = (argsSummary?.budgetReopen ?? {}) as Record<string, unknown>;
        const rolloverSnap =
          "budgetSnapshot" in budgetDecision ? budgetDecision.budgetSnapshot : undefined;
        argsSummary = {
          ...(argsSummary ?? {}),
          budgetReopen: { ...previousReopen, ...appliedReopen },
          ...(rolloverSnap ? { budgetSnapshot: rolloverSnap } : {})
        };
        if (executionTurnId) reportedTurns.forget(executionTurnId);
      }
      if (budgetDecision.ticket) {
        const ticket = budgetDecision.ticket;
        activeBudgetTicket = ticket;
        tightenSemanticReadBudget(readWait, ticket, questionBudget.snapshotScope(ticket.scopeKey));
        // Spec 162 §6.2 / SC-13：res.close 只取消上游。结算等上游 close（取消确认），
        // 或绝对执行时限。断开本身不清定时器，也不按断开时刻少计。
        bindQuestionBudgetSettlement({
          res,
          getUpstream: () => upstreamRequestHandle,
          now: () => questionBudget.monoNow(),
          startMonoMs: ticket.startMonoMs,
          absMs: QUESTION_BUDGET_ABS_EXEC_MS,
          settle: (endMonoMs, flags) => {
            // REQ-0122 D4／OQ-4：超时／断连窄封顶；工具级 failedKind 可由 ticket 预写。
            const failedKind =
              flags?.failedKind
              ?? (flags?.timeoutUnconfirmed ? "timed_out" as const : undefined)
              ?? (flags?.clientDisconnected ? "upstream_disconnect" as const : undefined)
              ?? (responseDenied(res) ? "tool_is_error" as const : ticket.failedKind);
            void questionBudget.settle(ticket, endMonoMs, {
              ...flags,
              ...(failedKind ? { failedKind } : {})
            }).then((result) => {
              if (!result.settled) return;
              noteBudgetSettlement({
                rawDeltaMs: result.rawDeltaMs,
                billedBusyMs: result.billedBusyMs,
                ...(result.failedKind ? { failedKind: result.failedKind } : {}),
                ...(result.timeoutUnconfirmed ? { timeoutUnconfirmed: true } : {}),
                ...(result.clientDisconnected ? { clientDisconnected: true } : {})
              });
            });
          },
          onDisconnected: () => {
            cancelUpstreamOnCapture = true;
            ticket.failedKind = ticket.failedKind ?? "upstream_disconnect";
            noteBudgetSettlement({ clientDisconnected: true, failedKind: "upstream_disconnect" });
          },
          onDeadline: (upstream) => {
            try {
              upstream?.destroy(new Error("absolute_execution_deadline"));
            } catch {
              // 上游句柄可能已经关闭；忽略，记账照常进行。
            }
            ticket.failedKind = "timed_out";
            noteBudgetSettlement({
              absoluteExecutionDeadlineMs: QUESTION_BUDGET_ABS_EXEC_MS,
              timeoutUnconfirmed: true,
              failedKind: "timed_out"
            });
          }
        });
      }
    }

    if (toolName === SELF_IDENTITY_GET_TOOL) {
      // REQ-0376 — local, parameter-less self inspection. Uses the metadata pool
      // (no query-round consumption), re-reads the precomputed bounded scope,
      // and guards release through `observeResponseRelease` `beforeFlush`.
      const handlerSpan = trace.start("local_handler");
      const workloadClass = resolveWorkloadClass(identity.workloadClass);
      const workloadGate = getMcpExecutionCapacity().tryAcquireIntegrationBorrow({
        agentId: identity.userId,
        workloadClass
      });
      const respondCapacity = async (
        reason: string,
        scope: string,
        active: number,
        max: number,
        retryAfterMs: number
      ): Promise<void> => {
        circuitAttempt.permit?.cancel();
        getMcpAgentUsageTracker().noteCapacityReject(identity.userId, workloadClass);
        const capacityDetail = `scope=${scope}; retry_after_ms=${retryAfterMs}`;
        const visibleText = `查询并发已达上限：active=${active}; max=${max}; ${capacityDetail}`;
        const responseBody = renderFailureBody(
          {
            jsonrpc: "2.0",
            id: requestId,
            result: {
              isError: true,
              content: [{ type: "text", text: visibleText }],
              data: {
                reason,
                retryable: true,
                retryAfterMs,
                next_step: { action: "reduce_concurrency_and_retry", max_inflight: max }
              },
              _meta: {
                lucy: {
                  capacityScope: scope,
                  retryAfterMs,
                  retryable: true,
                  next_step: { action: "reduce_concurrency_and_retry", max_inflight: max }
                }
              }
            }
          },
          {
            origin: "local",
            reason,
            category: "capacity",
            retryable: true,
            retryAfterMs,
            nextStep: { action: "reduce_concurrency_and_retry", max_inflight: max }
          },
          { visiblePrefix: visibleText }
        );
        res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(responseBody) });
        res.end(responseBody);
        handlerSpan.end({ status: "error", reasonCode: "execution_unavailable", attrs: { handler: "self_identity_get" } });
        recordRequestAudit({
          ts: new Date().toISOString(),
          userId: identity.userId,
          client: identity.client,
          tool: toolName,
          ...queryMeta,
          outcome: "denied",
          decisionReason: reason,
          errorDetail: `${reason}:active=${active};max=${max};${capacityDetail}`,
          executionEvidence: executionEvidenceFromObservation({
            authorizationAllowed: true,
            notExecuted: true
          }),
          durationMs: Date.now() - start,
          responseBytes: Buffer.byteLength(responseBody),
          requestId,
          ...requestMeta,
          ...(await auditMeta(identity, reason))
        });
        recordMcpTraceForTool({
          traceId,
          identity,
          toolName,
          status: "denied",
          startedAt: new Date(start).toISOString(),
          turnId: requestMeta.lucyTurnId ?? null,
          sessionId: requestMeta.lucySessionId ?? null,
          requestId,
          argsSummary,
          allowed: false,
          reason,
          policySource: "rate_limit"
        });
      };
      if (workloadGate && !workloadGate.allowed) {
        await respondCapacity(
          "query_concurrency_exceeded",
          workloadGate.scope,
          workloadGate.active,
          workloadGate.max,
          workloadGate.retryAfterMs
        );
        return;
      }
      const metaSlot = getMcpMetaExecutionCapacity().tryAcquire({
        tokenKey: identity.tokenHashPrefix ?? identity.userId
      });
      if (!metaSlot.allowed) {
        if (workloadGate?.allowed) workloadGate.lease.release();
        await respondCapacity(
          "meta_concurrency_exceeded",
          metaSlot.scope,
          metaSlot.active,
          metaSlot.max,
          metaSlot.retryAfterMs
        );
        return;
      }
      try {
        const runtimeScope = await resolveSelfIdentityRuntimeScope(identity).catch(() => null);
        if (!runtimeScope?.ok || !runtimeScope.granted) {
          const body = Buffer.from(stringifyInquiryResponse(
            {
              jsonrpc: "2.0",
              id: requestId,
              error: {
                code: -32003,
                message: "Access denied: authorization_revoked",
                data: { code: "authorization_revoked", reason: "authorization_revoked" }
              }
            },
            { origin: "local", reason: "authorization_revoked", category: "authorization" }
          ));
          noteResponseDenial(res, "authorization_revoked", body.byteLength);
          res.writeHead(403, { "content-type": "application/json", "content-length": body.byteLength });
          res.end(body);
          handlerSpan.end({ status: "error", reasonCode: "gate_denied", attrs: { handler: "self_identity_get" } });
          recordRequestAudit({
            ts: new Date().toISOString(),
            userId: identity.userId,
            client: identity.client,
            tool: toolName,
            ...queryMeta,
            outcome: "error",
            decisionReason: "authorization_revoked",
            errorDetail: runtimeScope?.ok ? "self_identity_not_granted" : (runtimeScope?.reason ?? "policy_unavailable"),
            executionEvidence: executionEvidenceFromObservation({
              authorizationDenied: true,
              notExecuted: true
            }),
            durationMs: Date.now() - start,
            responseBytes: body.byteLength,
            requestId,
            ...requestMeta,
            ...(await auditMeta(identity, "authorization_revoked"))
          });
          recordMcpTraceForTool({
            traceId,
            identity,
            toolName,
            status: "denied",
            startedAt: new Date(start).toISOString(),
            turnId: requestMeta.lucyTurnId ?? null,
            sessionId: requestMeta.lucySessionId ?? null,
            requestId,
            argsSummary,
            allowed: false,
            reason: "authorization_revoked",
            policySource: "access_policy"
          });
          return;
        }
        const captured = {
          policyVersion: runtimeScope.policyVersion,
          snapshotHash: runtimeScope.snapshotHash
        };
        const authHeader = normalizeHeader(req.headers.authorization);
        const matchedMeta = identity.credentialMeta ?? null;
        const matchedExpiresRaw = matchedMeta?.expiresAtRaw ?? null;
        const isStillValid = async (): Promise<string | undefined> => {
          const barrier = currentBarrierHandle();
          if (!barrier || !barrier.isCurrent()) return "barrier_not_current";
          if (barrier.sendAdmission() !== "allow") return "barrier_send_denied";
          if (isTokenExpired(matchedExpiresRaw, Date.now())) return "token_expired";
          if (isAccessRecoveryRequired()) return "access_recovery_required";
          const status = getPolicyRuntimeStatus();
          if (status.degradedGlobal || !status.policyVersion || status.policyVersion !== captured.policyVersion) {
            return "policy_changed";
          }
          const fresh = await identifyBearer(authHeader, sessionId).catch(() => null);
          if (!fresh || !fresh.ok) return "reidentify_failed";
          if (fresh.identity.userId !== identity.userId) return "subject_changed";
          const freshMeta = fresh.identity.credentialMeta ?? null;
          if (matchedMeta) {
            if (!freshMeta || freshMeta.recordKey !== matchedMeta.recordKey) return "credential_changed";
            if ((freshMeta.expiresAtRaw ?? null) !== matchedExpiresRaw) return "expires_at_drifted";
          } else if (freshMeta) {
            return "credential_metadata_changed";
          }
          if (isTokenExpired(freshMeta?.expiresAtRaw ?? matchedExpiresRaw, Date.now())) return "token_expired";
          const freshRuntime = await resolveSelfIdentityRuntimeScope(identity).catch(() => null);
          if (
            !freshRuntime?.ok
            || freshRuntime.policyVersion !== captured.policyVersion
            || freshRuntime.snapshotHash !== captured.snapshotHash
            || !freshRuntime.granted
          ) {
            return "policy_or_grant_changed";
          }
          return undefined;
        };
        const revokedBody = (): Buffer => Buffer.from(stringifyInquiryResponse(
          {
            jsonrpc: "2.0",
            id: requestId ?? null,
            error: {
              code: -32003,
              message: "Access denied: authorization_revoked",
              data: { code: "authorization_revoked", reason: "authorization_revoked" }
            }
          },
          { origin: "local", reason: "authorization_revoked", category: "authorization" }
        ));
        const respondRevoked = async (detail: string): Promise<void> => {
          const body = revokedBody();
          noteResponseDenial(res, "authorization_revoked", body.byteLength);
          res.writeHead(403, { "content-type": "application/json", "content-length": body.byteLength });
          res.end(body);
          handlerSpan.end({ status: "error", reasonCode: "gate_denied", attrs: { handler: "self_identity_get", detail } });
          recordRequestAudit({
            ts: new Date().toISOString(),
            userId: identity.userId,
            client: identity.client,
            tool: toolName,
            ...queryMeta,
            outcome: "error",
            decisionReason: "authorization_revoked",
            errorDetail: "authorization_revoked",
            executionEvidence: executionEvidenceFromObservation({
              authorizationDenied: true,
              notExecuted: true
            }),
            durationMs: Date.now() - start,
            responseBytes: body.byteLength,
            requestId,
            ...requestMeta,
            ...(await auditMeta(identity, "authorization_revoked"))
          });
          recordMcpTraceForTool({
            traceId,
            identity,
            toolName,
            status: "denied",
            startedAt: new Date(start).toISOString(),
            turnId: requestMeta.lucyTurnId ?? null,
            sessionId: requestMeta.lucySessionId ?? null,
            requestId,
            argsSummary,
            allowed: false,
            reason: "authorization_revoked",
            policySource: "access_policy"
          });
        };

        const preCheck = await isStillValid();
        if (preCheck) {
          await respondRevoked(preCheck);
          return;
        }
        const projectRoot = await resolveProjectRoot();
        const brandingState = await readBrandingState(projectRoot).catch(() => null);
        const instanceLabel = resolveSelfIdentityInstanceLabel(brandingState);
        const identityProjection = getCommittedCurrentIdentity(identity.userId)
          ?? fallbackCurrentIdentity(identity.userId);
        const visibleActions = await sessionListedToolNames(identity, sessionId, requestToolProfile).catch(() => null);
        if (!visibleActions) {
          await respondRevoked("projection_unavailable");
          return;
        }
        let rowLimit: number | null = null;
        try {
          rowLimit = resolveQueryLimitPolicy(identity.workloadClass).maxLimit;
        } catch {
          rowLimit = null;
        }
        const built = buildSelfIdentityProjection({
          asOfMs: Date.now(),
          instanceLabel,
          identity: {
            userId: identity.userId,
            tokenLabel: identity.tokenLabel,
            credentialMeta: identity.credentialMeta ?? null,
            displayName: identityProjection.displayName
          },
          roles: identityProjection.roles,
          actions: [...visibleActions],
          scope: runtimeScope.scope,
          supportRef: traceId ?? null,
          rowLimit
        });
        if (!built.ok) {
          await respondRevoked(built.reason);
          return;
        }
        const beforePrepareCheck = await isStillValid();
        if (beforePrepareCheck) {
          await respondRevoked(beforePrepareCheck);
          return;
        }
        const responseBody = JSON.stringify({
          jsonrpc: "2.0",
          id: requestId,
          result: {
            content: [{ type: "text", text: built.text }],
            structuredContent: built.card
          }
        });
        const release = observeResponseRelease(res, () => {
          // Failure is delivered through the release promise below.
        }, async () => {
          const invalid = await isStillValid();
          if (!invalid) return undefined;
          return { reason: "authorization_revoked", status: 403, body: revokedBody() };
        });
        res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(responseBody) });
        res.end(responseBody);
        const releaseFailure = await release;
        handlerSpan.end({
          status: releaseFailure ? "error" : "ok",
          reasonCode: releaseFailure ? "gate_denied" : "allowed",
          attrs: { handler: "self_identity_get" }
        });
        recordRequestAudit({
          ts: new Date().toISOString(),
          userId: identity.userId,
          client: identity.client,
          tool: toolName,
          ...queryMeta,
          outcome: releaseFailure ? "error" : "ok",
          decisionReason: releaseFailure ? releaseFailure.reason : "allowed",
          errorDetail: releaseFailure ? releaseFailure.reason : undefined,
          executionEvidence: executionEvidenceFromObservation(
            releaseFailure
              ? { authorizationDenied: true, notExecuted: true }
              : { executed: true, authorizationAllowed: true }
          ),
          durationMs: Date.now() - start,
          responseBytes: releaseFailure ? releaseFailure.bytes : Buffer.byteLength(responseBody),
          requestId,
          ...requestMeta,
          ...(await auditMeta(identity, releaseFailure ? releaseFailure.reason : "allowed"))
        });
        recordMcpTraceForTool({
          traceId,
          identity,
          toolName,
          status: releaseFailure ? "denied" : "ok",
          startedAt: new Date(start).toISOString(),
          turnId: requestMeta.lucyTurnId ?? null,
          sessionId: requestMeta.lucySessionId ?? null,
          requestId,
          argsSummary,
          allowed: !releaseFailure,
          reason: releaseFailure ? releaseFailure.reason : "allowed",
          policySource: "access_policy"
        });
        return;
      } finally {
        metaSlot.lease.release();
        if (workloadGate?.allowed) workloadGate.lease.release();
      }
    }
    if (toolName === "connection_list" || toolName === "lucy_catalog" || toolName === "kx_catalog") {
      const handler = trace.start("local_handler");
      // P0-2：独立目录读取有并发上限与客户端取消；结局不得记成功（见 settleCatalogWithoutResult）。
      const bounded = toolName === "lucy_catalog" || !!catalogDispatch?.page;
      const epoch = () => JSON.stringify([getPolicyRuntimeStatus().policyVersion, getPermissionGeneration(), getCatalogEpoch()]);
      const proof = await catalogProof(identity);
      const initialEpoch = epoch();
      const channel = unionCatalog ? "canonical" : toolName === "kx_catalog" ? "kx_catalog" : "lucy_catalog";
      const page = catalogDispatch?.page ? {
        request: catalogDispatch.page,
        principal: JSON.stringify([identity.userId, identity.tokenLabel, identity.tokenHashPrefix, channel, proof, initialEpoch]),
        signal: readWait.signal
      } : undefined;
      const settleCatalogWithoutResult = async (errorDetail: string, reasonCode: "cancelled" | "execution_unavailable") => {
        handler.end({ status: "error", reasonCode, attrs: { handler: "catalog", detail: errorDetail } });
        if (errorDetail === "client_disconnected") {
          if (!res.destroyed && !res.writableEnded) res.destroy();
        } else {
          const busyBody = renderFailureBody({
            jsonrpc: "2.0",
            id: requestId,
            result: { isError: true, content: [{ type: "text", text: "目录读取繁忙，请稍后重试。" }] }
          }, { origin: "local", reason: "catalog_busy", category: "capacity", traceId }, { visiblePrefix: "目录读取繁忙，请稍后重试。" });
          res.writeHead(200, { "content-type": "application/json" });
          res.end(busyBody);
        }
        recordRequestAudit({
          ts: new Date().toISOString(),
          userId: identity.userId,
          client: identity.client,
          tool: toolName,
          argsSummary,
          ...queryMeta,
          outcome: "error",
          errorDetail,
          executionEvidence: executionEvidenceFromObservation({ notExecuted: true, authorizationAllowed: true }),
          durationMs: Date.now() - start,
          requestId,
          ...requestMeta,
          ...(await auditMeta(identity, "allowed")),
        });
        recordMcpTraceForTool({
          traceId,
          identity,
          toolName,
          status: "error",
          startedAt: new Date(start).toISOString(),
          turnId: requestMeta.lucyTurnId ?? null,
          sessionId: requestMeta.lucySessionId ?? null,
          requestId,
          argsSummary,
          allowed: true,
          reason: "allowed",
          matchedRule: decision.reason
        });
      };
      if (page && (!proof || getPolicyRuntimeStatus().degradedGlobal)) {
        await settleCatalogWithoutResult("catalog_snapshot_unavailable", "execution_unavailable");
        return;
      }
      if (bounded && catalogWorkActive + detachedCatalogBuilds() >= (catalogWorkTestHooks.capacity ?? CATALOG_WORK_MAX_CONCURRENT)) {
        await settleCatalogWithoutResult("catalog_capacity_full", "execution_unavailable");
        return;
      }
      if (bounded) catalogWorkActive += 1;
      const catalogTimings: Record<string, number> = {};
      let data: Awaited<ReturnType<typeof lucyCatalog>> | Awaited<ReturnType<typeof kxCatalog>> | Awaited<ReturnType<typeof connectionList>>;
      try {
        if (bounded) await catalogWorkTestHooks.beforeCatalog?.(readWait.signal);
        const options = { signal: readWait.signal, timings: catalogTimings };
        if (toolName === "connection_list") {
          data = await connectionList(identity, page);
        } else if (page) {
          // Reconstruct the authorized page even on replay. Never cache an issued cursor.
          data = await lucyCatalog(identity, { ...options, channel, page });
        } else if (channel === "kx_catalog") {
          data = await kxCatalog(identity);
        } else {
          data = await cachedLucyCatalog(identity, { ...options, channel, filter: toolArgs ?? {} });
        }
      } catch (error) {
        if (bounded) catalogWorkActive -= 1;
        if (bounded && (readWait.signal.aborted || res.destroyed)) {
          await settleCatalogWithoutResult("client_disconnected", "cancelled");
          return;
        }
        if (error instanceof InvalidCatalogCursor) {
          handler.end({ status: "error", reasonCode: "validation_failed", attrs: { handler: "catalog" } });
          await respondInvalidArguments("invalid_arguments:data_catalog_list:cursor", "续页条件已失效，请移除 cursor 并按当前条件从首页重新开始。");
          return;
        }
        if (page) {
          await settleCatalogWithoutResult("catalog_page_unavailable", "execution_unavailable");
          return;
        }
        handler.end({ status: "error", reasonCode: "internal_error", attrs: { handler: "catalog" } });
        throw error;
      }
      // Keep the bounded catalog concurrency slot until the additive starter phase finishes
      // (P0-2 capacity accounting includes the full local catalog handler).
      try {
      // 构建完成时客户端若已离开，不得记成功（P0-2）。
      if (bounded && (readWait.signal.aborted || res.destroyed)) {
        await settleCatalogWithoutResult("client_disconnected", "cancelled");
        return;
      }
      // REQ-0222 D10：mysql 类型连接在 off 时裁掉 partitionKeys／partitionStatus；warn 时保留（键可见性另由目录构建约束）。
      const projectedData = toolName === "lucy_catalog" || toolName === "kx_catalog"
        ? await projectCatalogExamples(identity, await trimCatalogPartitionProjection(identity, data), requestToolProfile)
        : data;
      // REQ-0290 Wave A: additive role-scoped starterQuestions (first top-level page only).
      let responseData: unknown = projectedData;
      if ((toolName === "lucy_catalog" || toolName === "kx_catalog") && starterQuestionsRequestAllowed(toolArgs)) {
        try {
          const visibleTools = new Set(await allowedToolNames(identity).catch(() => [] as string[]));
          const catalogRecord = data && typeof data === "object" && !Array.isArray(data)
            ? data as { sources?: unknown; examples?: unknown }
            : {};
          const outcome = await buildStarterQuestionsWithDeadlineOutcome(
            identity,
            {
              catalog: {
                sources: Array.isArray(catalogRecord.sources)
                  ? catalogRecord.sources.filter((source): source is { connectionId?: string; schema?: string; sourceName: string; table?: string } =>
                      Boolean(source) && typeof source === "object"
                      && typeof (source as { sourceName?: unknown }).sourceName === "string")
                  : [],
                examples: Array.isArray(catalogRecord.examples)
                  ? catalogRecord.examples.filter((item): item is string => typeof item === "string")
                  : []
              },
              visibleTools,
              signal: readWait.signal
            },
            starterQuestionsTestHooks.catalogBudgetMs ?? STARTER_CATALOG_BUDGET_MS
          );
          if (readWait.signal.aborted || res.destroyed) {
            await settleCatalogWithoutResult("client_disconnected", "cancelled");
            return;
          }
          if (projectedData && typeof projectedData === "object" && !Array.isArray(projectedData)) {
            const starter = outcome.result;
            responseData = starter
              ? {
                  ...(projectedData as Record<string, unknown>),
                  starterQuestions: starter.starterQuestions,
                  ...(starter.reason !== "ok" ? { starterQuestionsReason: starter.reason } : {})
                }
              : {
                  ...(projectedData as Record<string, unknown>),
                  starterQuestions: [],
                  starterQuestionsReason: outcome.reason === "timeout" ? "timeout" : "unavailable"
                };
          }
        } catch (error) {
          if (readWait.signal.aborted || res.destroyed) {
            await settleCatalogWithoutResult("client_disconnected", "cancelled");
            return;
          }
          if (projectedData && typeof projectedData === "object" && !Array.isArray(projectedData)) {
            responseData = {
              ...(projectedData as Record<string, unknown>),
              starterQuestions: [],
              starterQuestionsReason: "unavailable"
            };
          }
          // Additive field is fail-open for non-abort errors: catalog read still succeeds.
        }
      }
      // P0-2 invariant: re-check disconnect after the additive starter await before recording success.
      if (readWait.signal.aborted || res.destroyed) {
        await settleCatalogWithoutResult("client_disconnected", "cancelled");
        return;
      }
      const latest = await catalogProof(identity);
      if (readWait.signal.aborted || res.destroyed) {
        await settleCatalogWithoutResult("client_disconnected", "cancelled");
        return;
      }
      const barrier = currentBarrierHandle();
      if (!proof || proof !== latest || (page && (getPolicyRuntimeStatus().degradedGlobal || initialEpoch !== epoch())) ||
        (barrier && (!barrier.isCurrent() || barrier.sendAdmission() !== "allow"))) {
        await settleCatalogWithoutResult("catalog_snapshot_changed", "execution_unavailable");
        return;
      }
      const serializeStart = performance.now();
      const responseBody = JSON.stringify({
        jsonrpc: "2.0",
        id: requestId,
        result: {
          content: [{ type: "text", text: JSON.stringify(responseData, null, 2) }]
        }
      });
      handler.end({
        status: "ok",
        reasonCode: "allowed",
        attrs: { handler: "catalog", ...catalogTimings, serialize_ms: Math.round((performance.now() - serializeStart) * 10) / 10 }
      });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(responseBody);
      recordRequestAudit({
        ts: new Date().toISOString(),
        userId: identity.userId,
        client: identity.client,
        tool: toolName,
        argsSummary,
        ...queryMeta,
        outcome: "ok",
        // 目录已在本地真实构建并返回（connectionList / lucyCatalog / kxCatalog
        // 的 await 已完成），执行成功是观测到的事实。
        executionEvidence: executionEvidenceFromObservation({
          executed: true,
          authorizationAllowed: true
        }),
        durationMs: Date.now() - start,
        responseBytes: Buffer.byteLength(responseBody),
        requestId,
        ...requestMeta,
        ...(await auditMeta(identity, "allowed")),
      });
      recordMcpTraceForTool({
        traceId,
        identity,
        toolName,
        status: "ok",
        startedAt: new Date(start).toISOString(),
        turnId: requestMeta.lucyTurnId ?? null,
        sessionId: requestMeta.lucySessionId ?? null,
        requestId,
        argsSummary,
        allowed: true,
        reason: "allowed",
        matchedRule: decision.reason
      });
      return;
      } finally {
        if (bounded) catalogWorkActive -= 1;
      }
    }
    if (toolName === "lucy_certified_route" || toolName === "lucy_report_template") {
      await writeCertifiedRouteResponse(identity, toolName, toolArgs, {
        res,
        requestId,
        start,
        requestMeta,
        argsSummary,
        queryMeta,
        traceId
      });
      return;
    }
    if (toolName === "lucy_explain_query" || toolName === "lucy_freshness") {
      // lucy_explain_query is served locally and returns before the shared
      // query gate below. The recovery admission has to run here.
      if (toolName === "lucy_explain_query") {
        const hiveHandled = await maybeWriteHiveDivertedResponse({
          identity,
          toolName: "lucy_explain_query",
          toolArgs,
          requestId,
          res,
          start,
          requestMeta,
          argsSummary,
          queryMeta,
          queryTables,
          traceId,
          forcedFilters: decision.forcedFilters,
          recordAuditEntry: recordRequestAudit
        });
        if (hiveHandled) return;
        const block = await readSemanticRecoveryDenial(toolArgs, readWait, requestId, revalidateSemanticRead);
        if (block) {
          let responseBytes: number;
          if (block.code === SERVICE_DRAINING) {
            const sent = sendUnavailableWithRetryAfter(res, { code: SERVICE_DRAINING, message: SERVICE_DRAINING_MESSAGE });
            noteReload503Rejection();
            responseBytes = sent.responseBytes;
          } else {
            const responseBody = jsonRpcToolResult(requestId, JSON.stringify({ code: block.code, message: block.message }), { isError: true });
            responseBytes = Buffer.byteLength(responseBody);
            res.writeHead(200, { "content-type": "application/json", "content-length": responseBytes });
            res.end(responseBody);
          }
          recordRequestAudit({
            ts: new Date().toISOString(),
            userId: identity.userId,
            client: identity.client,
            tool: toolName,
            argsSummary,
            ...queryMeta,
            outcome: "error",
            decisionReason: block.code,
            errorDetail: block.message,
            durationMs: Date.now() - start,
            responseBytes,
            requestId,
            ...requestMeta,
            ...(await auditMeta(identity, block.code)),
          });
          recordMcpTraceForTool({
            traceId,
            identity,
            toolName,
            status: "error",
            startedAt: new Date(start).toISOString(),
            turnId: requestMeta.lucyTurnId ?? null,
            sessionId: requestMeta.lucySessionId ?? null,
            requestId,
            argsSummary,
            allowed: false,
            reason: block.code,
            policySource: "other"
          });
          return;
        }
      }
      // REQ-0372 B2: unprotected explain runs the exact same filter-field guard as lucy_query
      // using the fenced/strict ambiguity catalog, while RLS explain preserves its wouldDeny envelope.
      let explainFilterDiagnostics: ExplainFilterDiagnostics | undefined;
      if (toolName === "lucy_explain_query") {
        if (queryGuardrailsEnabled() && decision.rowPolicyProtectedSource !== true) {
          const explainPerms = await effectivePermissions(identity);
          const explainGrant = explainPerms.ok ? buildVisibleSourceGrant(explainPerms.permissions) : null;
          if (explainGrant) {
            const contentPaths = await loadContentPaths();
            const projectRoot = await resolveProjectRoot();
            const semanticLayerDir = await servingSemanticDir(projectRoot, path.resolve(projectRoot, contentPaths.semanticLayer));
            const explainCatalogOutcome = await resolveAmbiguityCatalogForGuard({
              scope: "ordinary",
              projectRoot,
              contentPaths,
              semanticLayerDir,
              signal: readWait.signal,
              deadlineMs: readWait.budgetDeadlineMonoMs,
              now: questionBudget.monoNow,
              ...(getCachedManagedContentFenceVerifier()
                ? { verifyManagedContentFence: getCachedManagedContentFenceVerifier() }
                : {})
            });
            if (!("cancelled" in explainCatalogOutcome) && !explainCatalogOutcome.integrityError) {
              const explainFilterStop = evaluateExplainFilterFieldGuard({
                args: toolArgs,
                userFilters: isPlainRecord(toolArgs) ? toolArgs.filters : undefined,
                visibleGrant: explainGrant,
                catalog: explainCatalogOutcome.catalog
              });
              if (explainFilterStop) {
                await respondInvalidArguments(
                  explainFilterStop.reason,
                  explainFilterStop.repair,
                  explainFilterStop.data
                );
                return;
              }
            }
          }
        }
        const rawHasStringFilters = containsStringFilterItem(
          rawArgsBeforeBetween?.filters ?? (isPlainRecord(toolArgs) ? toolArgs.filters : undefined)
        );
        explainFilterDiagnostics = {
          hasStringFilters: rawHasStringFilters,
          normalizedSchemaPrefixCount: rewrittenSchemaPrefixCount,
          expandedBetweenCount,
          warnings: rawHasStringFilters
            ? [{ code: "string_filter_passthrough_risk", message: EXPLAIN_STRING_FILTER_RISK_MESSAGE }]
            : []
        };
      }
      const data = toolName === "lucy_explain_query"
        ? await lucyExplainQuery(identity, toolArgs, decision.forcedFilters, traceId, explainFilterDiagnostics)
        : await lucyFreshness(identity, toolArgs);
      // REQ-0137 §3.5.5 — explain reports its shape label; mirror it into the audit row.
      if (
        toolName === "lucy_explain_query" &&
        data &&
        typeof data === "object" &&
        typeof (data as { shape_mode?: unknown }).shape_mode === "string"
      ) {
        queryMeta = { ...queryMeta, shapeMode: (data as { shape_mode: string }).shape_mode };
      }
      const responseBody = jsonRpcToolResult(requestId, JSON.stringify(data, null, 2));
      const sourceRefs = await extractSourceRefs(toolName, toolArgs).catch(() => []);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(responseBody);
      recordRequestAudit({
        ts: new Date().toISOString(),
        userId: identity.userId,
        client: identity.client,
        tool: toolName,
        tables: sourceRefs.length > 0 ? sourceRefs.map((ref) => ref.physicalTable) : undefined,
        argsSummary,
        ...queryMeta,
        outcome: "ok",
        // explain / freshness 的计算已在本地真实完成并返回结果。
        executionEvidence: executionEvidenceFromObservation({
          executed: true,
          authorizationAllowed: true
        }),
        durationMs: Date.now() - start,
        responseBytes: Buffer.byteLength(responseBody),
        responseRowCount: 0,
        responseColumnCount: 0,
        responseTruncated: false,
        requestId,
        ...requestMeta,
        ...(await auditMeta(identity, "allowed")),
      }, sourceRefs);
      recordMcpTraceForTool({
        traceId,
        identity,
        toolName,
        status: "ok",
        startedAt: new Date(start).toISOString(),
        turnId: requestMeta.lucyTurnId ?? null,
        sessionId: requestMeta.lucySessionId ?? null,
        requestId,
        argsSummary,
        allowed: true,
        reason: "allowed",
        resultSnapshot: {
          rowCount: 0,
          columnCount: 0,
          responseBytes: Buffer.byteLength(responseBody),
          truncated: false
        },
        sourceRefs: sourceRefs.length > 0 ? sourceRefs : null
      });
      return;
    }
    if (toolName === "wiki_read") {
      const rawKey = wikiKeyFromArgs(toolArgs);
      const { page, decision } = rawKey
        ? await canAccessWikiKey(identity, rawKey)
        : { decision: { allowed: false, reason: "wiki_key_missing" } };
      const allowed = Boolean(decision.allowed && page);
      const responseBody = allowed && page
        ? jsonRpcToolResult(requestId, JSON.stringify({ key: page.key, title: page.title, content: page.body }, null, 2))
        : jsonRpcToolResult(requestId, contextExternalReason(decision.reason), { isError: true, feedback: { origin: "local", reason: contextExternalReason(decision.reason), category: contextExternalReason(decision.reason) === CONTEXT_ROLE_REQUIRED ? "governance" : "authorization", traceId } });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(responseBody);
      recordRequestAudit({
        ts: new Date().toISOString(),
        userId: identity.userId,
        client: identity.client,
        tool: toolName,
        argsSummary: rawKey ? { key: canonicalWikiKey(rawKey) ?? "<invalid>" } : argsSummary,
        ...queryMeta,
        outcome: allowed ? "ok" : "denied",
        errorDetail: allowed ? undefined : (decision.reason ?? "wiki_forbidden"),
        durationMs: Date.now() - start,
        responseBytes: Buffer.byteLength(responseBody),
        requestId,
        ...requestMeta,
        ...(await auditMeta(identity, allowed ? "allowed" : (decision.reason ?? "wiki_forbidden"))),
      });
      recordMcpTraceForTool({
        traceId,
        identity,
        toolName,
        status: allowed ? "ok" : "denied",
        startedAt: new Date(start).toISOString(),
        turnId: requestMeta.lucyTurnId ?? null,
        sessionId: requestMeta.lucySessionId ?? null,
        requestId,
        argsSummary: rawKey ? { key: canonicalWikiKey(rawKey) ?? "<invalid>" } : argsSummary,
        allowed,
        reason: allowed ? "allowed" : (decision.reason ?? "wiki_forbidden"),
        policySource: "wiki_acl"
      });
      return;
    }
    if (toolName === DATA_HANDOFF_PREPARE_TOOL) {
      const result = await executeDataHandoffPrepare(identity, toolArgs, {
        skipAudit: true,
        requestId,
        lucySessionId: requestMeta.lucySessionId,
        lucyTurnId: requestMeta.lucyTurnId
      });
      const responseBody = result.ok
        ? jsonRpcToolResult(requestId, JSON.stringify(result.payload, null, 2))
        : jsonRpcToolResult(requestId, result.message, {
            isError: true,
            feedback: {
              origin: "local",
              reason: result.reason,
              category: result.category,
              traceId
            }
          });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(responseBody);
      const outcome = result.ok
        ? "ok"
        : result.category === "authorization"
          ? "denied"
          : "error";
      const auditArgsSummary = result.ok
        ? { handoff_id: result.handoffId, table_count: result.tables.length }
        : argsSummary;
      recordRequestAudit({
        ts: new Date().toISOString(),
        userId: identity.userId,
        client: identity.client,
        tool: DATA_HANDOFF_PREPARE_TOOL,
        tables: result.ok ? result.tables : undefined,
        argsSummary: auditArgsSummary,
        ...queryMeta,
        outcome,
        errorDetail: result.ok ? undefined : result.reason,
        executionEvidence: executionEvidenceFromObservation({
          executed: result.ok,
          authorizationAllowed: outcome !== "denied"
        }),
        durationMs: Date.now() - start,
        responseBytes: Buffer.byteLength(responseBody),
        responseRowCount: 0,
        responseColumnCount: 0,
        responseTruncated: false,
        requestId,
        ...requestMeta,
        ...(await auditMeta(identity, result.ok ? "allowed" : result.reason))
      });
      recordMcpTraceForTool({
        traceId,
        identity,
        toolName: DATA_HANDOFF_PREPARE_TOOL,
        status: outcome === "ok" ? "ok" : outcome === "denied" ? "denied" : "error",
        startedAt: new Date(start).toISOString(),
        turnId: requestMeta.lucyTurnId ?? null,
        sessionId: requestMeta.lucySessionId ?? null,
        requestId,
        argsSummary: auditArgsSummary,
        allowed: outcome !== "denied",
        reason: result.ok ? "allowed" : result.reason
      });
      return;
    }
    if (toolName === "lucy_continue_question") {
      const args = (toolArgs as Record<string, unknown> | undefined) ?? {};
      const token = typeof args.token === "string" ? args.token : "";
      // P1-74 / D7：mode 缺省为 continue（旧客户端只传 token）；非法值由引擎判 invalid_arguments。
      const mode: ContinuationMode | undefined = args.mode === "new_question" || args.mode === "continue"
        ? args.mode
        : typeof args.mode === "string"
          ? (args.mode as ContinuationMode)
          : undefined;
      // IQC-05: a registration-only correlation key is not an execution turn.
      const budgetSessionId = requestMeta.lucySessionId;
      const declared = await questionBudget.declareContinuation(
        questionBudget.resolveScopeKey(executionTurnId, legacyBudgetFallback(identity, budgetSessionId), {
          identityKey: budgetIdentityKey(identity.userId, identity.tokenHashPrefix ?? ""),
          sessionId: budgetSessionId
        }),
        token,
        Date.now(),
        mode
      );
      const responseBody = jsonRpcToolResult(
        requestId,
        JSON.stringify(declared.ok
          ? {
              ok: true,
              idempotent: declared.idempotent === true,
              declared: declared.declared === true,
              ...(declared.reopen ? { reopen: true } : {})
            }
          : { ok: false, reason: declared.reason }),
        declared.ok ? {} : { isError: true }
      );
      res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(responseBody) });
      res.end(responseBody);
      const reopen = declared.ok === true && declared.reopen === true;
      recordRequestAudit({
        ts: new Date().toISOString(),
        userId: identity.userId,
        client: identity.client,
        tool: toolName,
        argsSummary: {
          tokenPresent: token.length > 0,
          mode: mode ?? "continue",
          // Spec 162 §6.7 / SC-30：续查**声明**事实。与后续数据调用上的
          // `budgetContinuation.applied` / `budgetReopen.applied` 是可区分事实。
          budgetContinuation: {
            declared: declared.ok === true && declared.declared === true,
            idempotent: declared.ok === true && declared.idempotent === true,
            reopen,
            windowId: declared.ok ? declared.windowId ?? null : null,
            round: declared.ok ? declared.round ?? null : null
          }
        },
        outcome: declared.ok ? "ok" : "error",
        decisionReason: declared.ok ? (reopen ? "budget_reopen_declared" : "budget_continuation_declared") : declared.reason,
        errorDetail: declared.ok ? undefined : declared.reason,
        durationMs: Date.now() - start,
        responseBytes: Buffer.byteLength(responseBody),
        requestId,
        ...requestMeta,
        ...(await auditMeta(identity, declared.ok ? (reopen ? "budget_reopen_declared" : "budget_continuation_declared") : declared.reason)),
      });
      return;
    }
    if (toolName === "lucy_begin_question") {
      const respondMissingBeginIntent = async (): Promise<void> => {
        const responseBody = renderFailureBody({
          jsonrpc: "2.0",
          id: requestId,
          result: { isError: true, content: [{ type: "text", text: "lucy_begin_question requires intentSummary" }], data: { reason: "invalid_arguments" } }
        }, { origin: "local", reason: "invalid_arguments", category: "input", traceId }, { visiblePrefix: "请补充本次问询的 intentSummary。" });
        res.writeHead(200, { "content-type": "application/json" });
        res.end(responseBody);
        recordRequestAudit({
          ts: new Date().toISOString(),
          userId: identity.userId,
          client: identity.client,
          tool: toolName,
          argsSummary,
          outcome: "error",
          errorDetail: "missing_intent_summary",
          durationMs: Date.now() - start,
          responseBytes: Buffer.byteLength(responseBody),
          requestId,
          ...requestMeta,
          ...(await auditMeta(identity, "allowed")),
        });
        recordMcpTraceForTool({
          traceId,
          identity,
          toolName,
          status: "error",
          startedAt: new Date(start).toISOString(),
          turnId: requestMeta.lucyTurnId ?? null,
          sessionId: requestMeta.lucySessionId ?? null,
          requestId,
          argsSummary,
          allowed: false,
          reason: "missing_intent_summary",
          policySource: "other"
        });
      };

      if (registerBeginForCall) {
        // REQ-0218 D1/D2 — 「仅登记」begin：与现有 begin 同一参数校验，但不调用
        // `beginQuestion`、不写口径绑定、不写选表旅程、不触碰问询预算。
        const args = (toolArgs as Record<string, unknown> | undefined) ?? {};
        const intentSummary = typeof args.intentSummary === "string" ? args.intentSummary.trim() : "";
        if (!intentSummary) {
          await respondMissingBeginIntent();
          return;
        }
        const rawQuestion = inquiryCapture?.text;
        let turnId = "";
        let inquiryNo = 0;
        let sessionMissing = !sessionId;
        try {
          const registered = await registerInquiry({
            userId: identity.userId,
            // REQ-0218 D6 — 留痕会话值只取准入的 `mcp-session-id`，
            // 不取可能来自客户端自报的 `x-lucy-session-id`。
            sessionId,
            tokenHashPrefix: identity.tokenHashPrefix,
            platform: requestMeta.lucyPlatform,
            client: identity.client,
            intentSummary,
            capturePath: "begin",
            tool: toolName,
            text: rawQuestion,
            followUp: inquiryCapture?.followUp,
            rpcRequestId: requestId,
            workloadClass: resolveWorkloadClass(identity.workloadClass)
          });
          turnId = registered.inquiry.turnId;
          inquiryNo = registered.inquiry.inquiryNo ?? 0;
          sessionMissing = registered.sessionMissing;
        } catch (err) {
          console.error("[lucy-proxy] failed to write registered inquiry turn", err);
          const responseBody = renderFailureBody({
            jsonrpc: "2.0",
            id: requestId,
            result: {
              isError: true,
              content: [{ type: "text", text: "lucy_begin_question failed to persist; the inquiry was not recorded" }],
              data: { reason: "persist_failed", trace: traceId }
            }
          }, { origin: "local", reason: "persist_failed", category: "availability", traceId });
          res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(responseBody) });
          res.end(responseBody);
          recordRequestAudit({
            ts: new Date().toISOString(),
            userId: identity.userId,
            client: identity.client,
            tool: toolName,
            argsSummary,
            outcome: "error",
            decisionReason: "persist_failed",
            errorDetail: "conversation_turn_write_failed",
            durationMs: Date.now() - start,
            responseBytes: Buffer.byteLength(responseBody),
            requestId,
            ...requestMeta,
            ...(await auditMeta(identity, "persist_failed")),
          });
          recordMcpTraceForTool({
            traceId,
            identity,
            toolName,
            status: "error",
            startedAt: new Date(start).toISOString(),
            turnId: null,
            sessionId: requestMeta.lucySessionId ?? null,
            requestId,
            argsSummary,
            allowed: false,
            reason: "persist_failed",
            policySource: "other"
          });
          return;
        }
        const responseBody = JSON.stringify({
          jsonrpc: "2.0",
          id: requestId,
          result: {
            content: [{
              type: "text",
              text: JSON.stringify({
                ok: true,
                correlationKey: turnId,
                inquiryNo,
                capturePath: "begin",
                note: "Question registered without opening a budget window."
              })
            }]
          }
        });
        res.writeHead(200, { "content-type": "application/json" });
        res.end(responseBody);
        recordRequestAudit({
          ts: new Date().toISOString(),
          userId: identity.userId,
          client: identity.client,
          tool: toolName,
          argsSummary,
          outcome: "ok",
          executionEvidence: executionEvidenceFromObservation({
            executed: true,
            authorizationAllowed: true
          }),
          durationMs: Date.now() - start,
          responseBytes: Buffer.byteLength(responseBody),
          requestId,
          ...requestMeta,
          lucyTurnId: turnId,
          turnAttributionMode: "explicit",
          turnAttributionConfidence: "high",
          associationStatus: "confirmed",
          originalTurnId: turnId, effectiveTurnId: turnId,
          originalAttributionMode: "explicit", effectiveAttributionMode: "explicit",
          originalAssociationStatus: "confirmed", effectiveAssociationStatus: "confirmed",
          originalAttributionConfidence: "high", effectiveAttributionConfidence: "high",
          ...(sessionMissing ? {
            turnAttributionReason: "session_missing",
            associationStatus: "unassigned",
            originalAssociationStatus: "unassigned", effectiveAssociationStatus: "unassigned",
            originalReason: "session_missing", effectiveReason: "session_missing"
          } : {}),
          ...(await auditMeta(identity, "allowed")),
        });
        recordMcpTraceForTool({
          traceId,
          identity,
          toolName,
          status: "ok",
          startedAt: new Date(start).toISOString(),
          turnId,
          sessionId: requestMeta.lucySessionId ?? null,
          requestId,
          argsSummary,
          allowed: true,
          reason: "allowed"
        });
        return;
      }
      // P1-60 §D2: inactive → begin_not_available，在生成 ID／写 turn／预算／BindingSession 前返回。
      {
        const beginScopeKey = bindingScopeKey(
          budgetIdentityKey(identity.userId, identity.tokenHashPrefix ?? ""),
          requestMeta.lucySessionId
        );
        let caliberParticipation: "inactive" | "active" | "unknown";
        try { caliberParticipation = await classifyCaliberParticipation({ scopeKey: beginScopeKey }); }
        catch { caliberParticipation = "unknown"; }
        if (caliberParticipation !== "active") {
          const reason = caliberParticipation === "inactive" ? "begin_not_available" : "caliber_binding_unresolved";
          const message = caliberParticipation === "inactive"
            ? "当前未启用问询上报，可直接按现有权限查询。"
            : "本次问询的口径绑定状态不可信，本次开题未提交。";
          const responseBody = renderFailureBody({
            jsonrpc: "2.0",
            id: requestId,
            result: {
              isError: true,
              content: [{ type: "text", text: message }],
              data: { reason, trace: traceId }
            }
          }, { origin: "local", reason, category: reason === "begin_not_available" ? "unsupported" : "governance", traceId }, { visiblePrefix: message });
          res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(responseBody) });
          res.end(responseBody);
          recordRequestAudit({
            ts: new Date().toISOString(),
            userId: identity.userId,
            client: identity.client,
            tool: toolName,
            argsSummary,
            outcome: "denied",
            decisionReason: reason,
            errorDetail: reason,
            durationMs: Date.now() - start,
            responseBytes: Buffer.byteLength(responseBody),
            requestId,
            ...requestMeta,
            ...(await auditMeta(identity, "allowed")),
          });
          return;
        }
        // unknown → 既有治理 unresolved 链，不套用 D2（Spec §3.1）。
        // active → 既有 begin 路径不变。
      }

      const args = (toolArgs as Record<string, unknown> | undefined) ?? {};
      const intentSummary = typeof args.intentSummary === "string" ? args.intentSummary.trim() : "";
      if (!intentSummary) {
        await respondMissingBeginIntent();
        return;
      }


      const turnId = `lucy_${randomUUID()}`;
      const sessionMissing = !sessionId;
      const storePreview = storeQuestionPreviewEnabled();
      const rawQuestion = inquiryCapture?.text;
      // REQ-0218 D12/D12a：原文存储值与旅程原话共用同一清洗、截断结果。
      const storedQuestion = rawQuestion === undefined
        ? undefined
        : buildStoredInquiryQuestion(rawQuestion);
      const questionText = storePreview ? (storedQuestion?.text ?? null) : null;
      const questionScrubHits = storePreview ? (storedQuestion?.scrubHits ?? null) : null;
      const questionTextSuppressed =
        !storePreview && rawQuestion !== undefined ? 1 : null;
      const activeCompareKey =
        storePreview && rawQuestion !== undefined ? inquiryCompareKey(rawQuestion) : null;
      const questionOriginalLength = storedQuestion?.originalLength;
      const questionTruncated = storedQuestion?.truncated;
      const maxChars = questionPreviewMaxChars();
      const questionPreview = storePreview && rawQuestion ? redactQuestionText(rawQuestion).slice(0, maxChars) : undefined;
      const questionHash = storePreview && rawQuestion ? createHash("sha256").update(rawQuestion).digest("hex") : undefined;

      // ─── P0-1 问题类型口径绑定：激活判定（准备阶段） ───
      // 显式 `caliberBindingId` 优先；否则按 O2 触发匹配，**恰好一条**才激活。
      // 激活错（ambiguous／显式 id 不可见或不存在）→ 拒绝，**不改旧 BindingSession**。
      const explicitBindingId = typeof args.caliberBindingId === "string" ? args.caliberBindingId.trim() : "";
      const activation = await prepareCaliberBindingActivation({
        identity,
        intentSummary,
        question: rawQuestion,
        explicitBindingId: explicitBindingId || undefined
      });
      if (!activation.ok) {
        const denial = activation.denial;
        const responseBody = renderFailureBody({
          jsonrpc: "2.0",
          id: requestId,
          result: {
            isError: true,
            content: [{ type: "text", text: denial.text }],
            data: denial.payload
          }
        }, { origin: "local", reason: denial.code, category: "governance", traceId }, { visiblePrefix: denial.text });
        res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(responseBody) });
        res.end(responseBody);
        recordRequestAudit({
          ts: new Date().toISOString(),
          userId: identity.userId,
          client: identity.client,
          tool: toolName,
          argsSummary,
          outcome: "denied",
          decisionReason: denial.code,
          errorDetail: denial.code,
          failureDimension: denial.payload.failureDimension,
          durationMs: Date.now() - start,
          responseBytes: Buffer.byteLength(responseBody),
          requestId,
          ...requestMeta,
          executionEvidence: executionEvidenceFromObservation({
            authorizationAllowed: true,
            notExecuted: true
          }),
          ...(await auditMeta(identity, denial.code))
        });
        recordMcpTraceForTool({
          traceId,
          identity,
          toolName,
          status: "denied",
          startedAt: new Date(start).toISOString(),
          turnId: null,
          sessionId: requestMeta.lucySessionId ?? null,
          requestId,
          argsSummary,
          allowed: false,
          reason: denial.code,
          policySource: "other"
        });
        return;
      }
      const chosenBinding = activation.activation.binding;
      const registryGeneration = activation.activation.registryGeneration;
      const caliberScopeKey = bindingScopeKey(
        budgetIdentityKey(identity.userId, identity.tokenHashPrefix ?? ""),
        requestMeta.lucySessionId
      );

      // ─── D11 共同提交与恢复 ───
      // 锁序：注册表激活互斥区间（与注册表提交互斥，**不仅** identityKey＋sessionId
      // 锁）→ 作用域锁。进入任何写入前复核：准备阶段 generation、当前绑定文件集合
      // ＋内容摘要＋sourceMap 解析依赖。任一不满足 → `caliber_binding_unresolved`，
      // **禁止提交旧选择**；旧 BindingSession 不变。
      const beginOutcome = await withCaliberBindingRegistryExclusion(() =>
        withCaliberBindingScopeLock(caliberScopeKey, async () => {
          const proof = await verifyCurrentBindingContentAndDependencies(registryGeneration);
          const registry = currentCaliberBindingRegistry();
          if (
            !registry
            || registry.generation !== registryGeneration
            || registrySyncPending()
            || !proof.complete
            || !proof.matchesCommitted
          ) {
            return { ok: false as const, code: "caliber_binding_unresolved" as const };
          }
          // ④ 前半段：先写 `preparing`（未完成提交）。失败时旧 Session 原样恢复。
          await beginBindingSessionPreparation(caliberScopeKey, {
            turnId,
            registryGeneration,
            bindingId: chosenBinding?.bindingId ?? null,
            boundKey: chosenBinding?.boundKey ?? null,
            caliberSnapshot: chosenBinding?.caliber ?? null
          });
          // ① turn 持久化
          try {
            await writeConversationTurn({
              turnId,
              // REQ-0218 D6 — 留痕会话值只取准入的 `mcp-session-id`。
              sessionId,
              userId: identity.userId,
              tokenHashPrefix: identity.tokenHashPrefix,
              platform: requestMeta.lucyPlatform,
              client: identity.client,
              questionHash,
              questionPreview,
              questionSummary: intentSummary,
              questionSource: "reported_tool",
              redactionVersion: "v1",
              capturePath: "begin",
              followUp: inquiryCapture?.followUp,
              questionText,
              questionScrubHits,
              questionTextSuppressed,
              compareKey: activeCompareKey,
              questionOriginalLength,
              questionTruncated,
              workloadClass: resolveWorkloadClass(identity.workloadClass)
            });
          } catch (err) {
            console.error("[lucy-proxy] failed to write conversation turn", err);
            await restorePriorBindingSession(caliberScopeKey);
            return { ok: false as const, code: "persist_failed" as const };
          }
          // ②（可选）预算开题。预算整体关闭时不受预算存储故障牵连。
          const begun = questionBudgetEnabled()
            ? await questionBudget.beginQuestion({
                identityKey: budgetIdentityKey(identity.userId, identity.tokenHashPrefix ?? ""),
                sessionId: requestMeta.lucySessionId,
                turnId
              })
            : { ok: true as const, previousTurnId: null, state: null as never };
          if (!begun.ok) {
            await restorePriorBindingSession(caliberScopeKey);
            return { ok: false as const, code: "budget_failed" as const, reason: begun.reason };
          }
          // ③ 取代旧轮次指针
          reportedTurns.supersede({
            identity,
            sessionId: requestMeta.lucySessionId,
            turnId
          }, begun.previousTurnId ?? undefined);
          await bindPriorSessionCalls({
            turnId,
            userId: identity.userId,
            tokenHashPrefix: identity.tokenHashPrefix,
            sessionId: requestMeta.lucySessionId,
            at: new Date().toISOString()
          });
          // ④ 后半段：提交点。仅 ④ 成功后才标 `committed`；失败／中断 → lost_or_conflict。
          await commitBindingSession(caliberScopeKey, {
            turnId,
            registryGeneration,
            bindingId: chosenBinding?.bindingId ?? null,
            boundKey: chosenBinding?.boundKey ?? null,
            caliberSnapshot: chosenBinding?.caliber ?? null
          });
          // P0-3：写入旅程词源；supersede 清旧确认／快照／用户证据（对齐 generation）。
          const committed = await readBindingSession(caliberScopeKey);
          const sagScope = ambiguityScopeKey(
            budgetIdentityKey(identity.userId, identity.tokenHashPrefix ?? ""),
            requestMeta.lucySessionId
          );
          await upsertJourneyOnBegin({
            scopeKey: sagScope,
            generation: committed.record?.generation ?? 1,
            intentSummary,
            question: storedQuestion?.text ?? null
          });
          return { ok: true as const, previousTurnId: begun.previousTurnId };
        })
      );

      if (!beginOutcome.ok && beginOutcome.code === "caliber_binding_unresolved") {
        const denialText = "Access denied: caliber_binding_unresolved（口径绑定无法解析）：绑定注册表状态不可信，本次开题未提交";
        const responseBody = renderFailureBody({
          jsonrpc: "2.0",
          id: requestId,
          result: {
            isError: true,
            content: [{ type: "text", text: denialText }],
            data: { reason: "caliber_binding_unresolved", failureDimension: "口径绑定" }
          }
        }, { origin: "local", reason: "caliber_binding_unresolved", category: "governance", traceId });
        res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(responseBody) });
        res.end(responseBody);
        recordRequestAudit({
          ts: new Date().toISOString(),
          userId: identity.userId,
          client: identity.client,
          tool: toolName,
          argsSummary,
          outcome: "denied",
          decisionReason: "caliber_binding_unresolved",
          errorDetail: "caliber_binding_unresolved",
          failureDimension: "口径绑定",
          durationMs: Date.now() - start,
          responseBytes: Buffer.byteLength(responseBody),
          requestId,
          ...requestMeta,
          executionEvidence: executionEvidenceFromObservation({
            authorizationAllowed: true,
            notExecuted: true
          }),
          ...(await auditMeta(identity, "caliber_binding_unresolved"))
        });
        recordMcpTraceForTool({
          traceId,
          identity,
          toolName,
          status: "denied",
          startedAt: new Date(start).toISOString(),
          turnId: null,
          sessionId: requestMeta.lucySessionId ?? null,
          requestId,
          argsSummary,
          allowed: false,
          reason: "caliber_binding_unresolved",
          policySource: "other"
        });
        return;
      }

      if (!beginOutcome.ok && beginOutcome.code === "persist_failed") {
        const responseBody = renderFailureBody({
          jsonrpc: "2.0",
          id: requestId,
          result: { isError: true, content: [{ type: "text", text: "lucy_begin_question failed to persist; the turn was not recorded" }], data: { reason: "persist_failed" } }
        }, { origin: "local", reason: "persist_failed", category: "availability", traceId });
        res.writeHead(200, { "content-type": "application/json" });
        res.end(responseBody);
        recordRequestAudit({
          ts: new Date().toISOString(),
          userId: identity.userId,
          client: identity.client,
          tool: toolName,
          argsSummary,
          outcome: "error",
          errorDetail: "conversation_turn_write_failed",
          durationMs: Date.now() - start,
          responseBytes: Buffer.byteLength(responseBody),
          requestId,
          ...requestMeta,
          ...(await auditMeta(identity, "allowed")),
        });
        recordMcpTraceForTool({
          traceId,
          identity,
          toolName,
          status: "error",
          startedAt: new Date(start).toISOString(),
          turnId: requestMeta.lucyTurnId ?? null,
          sessionId: requestMeta.lucySessionId ?? null,
          requestId,
          argsSummary,
          allowed: false,
          reason: "conversation_turn_write_failed",
          policySource: "other"
        });
        return;
      }
      // Spec 162 §7.6 / SC-39：预算整体关闭时，问询开题不受预算存储故障牵连。
      // （预算开题与轮次取代已在上面的 D11 临界区内完成。）
      if (!beginOutcome.ok && beginOutcome.code === "budget_failed") {
        const responseBody = jsonRpcToolResult(requestId, JSON.stringify({
          reason: beginOutcome.reason
        }), { isError: true });
        res.writeHead(503, { "content-type": "application/json", "content-length": Buffer.byteLength(responseBody) });
        res.end(responseBody);
        recordRequestAudit({
          ts: new Date().toISOString(),
          userId: identity.userId,
          client: identity.client,
          tool: toolName,
          argsSummary,
          outcome: "error",
          decisionReason: beginOutcome.reason,
          errorDetail: beginOutcome.reason,
          durationMs: Date.now() - start,
          responseBytes: Buffer.byteLength(responseBody),
          requestId,
          ...requestMeta,
          ...(await auditMeta(identity, beginOutcome.reason)),
        });
        return;
      }
      if (beginOutcome.ok && beginOutcome.previousTurnId) {
        // Spec 162 §6.5：同身份同会话的新问询**显式取代**旧轮次。
        // 取代事实写进本次开题的审计行（不另开一行，避免污染四桶恒等式）。
        // 审计不得回传 scopeKey / identityKey —— 只记两个 turnId。
        argsSummary = {
          ...(argsSummary ?? {}),
          budgetSupersession: { from: beginOutcome.previousTurnId, to: turnId }
        };
      }
      // spec §8.4: lazy, sampled purge trigger on the (low-frequency) report path — no background worker.
      if (Math.random() < Number(process.env.LUCY_QUESTION_PREVIEW_PURGE_SAMPLE_RATE ?? 0.01)) {
        purgeExpiredConversationTurns().catch((err) => {
          console.error("[lucy-proxy] lazy conversation-turn purge failed", err);
        });
      }

      const responseBody = JSON.stringify({
        jsonrpc: "2.0",
        id: requestId,
        result: {
          content: [{
            type: "text",
            text: JSON.stringify({
              turnId,
              // P0-1：本次问询旅程的生效绑定（未命中时为 null）。
              activeBindingId: chosenBinding?.bindingId ?? null,
              note: "Subsequent tool calls within the attach window will be associated with this turn automatically; no need to pass extra params."
            })
          }]
        }
      });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(responseBody);
      recordRequestAudit({
        ts: new Date().toISOString(),
        userId: identity.userId,
        client: identity.client,
        tool: toolName,
        argsSummary,
        outcome: "ok",
        // 问询登记已真实持久化（writeConversationTurn 成功返回后才走到这里）。
        // 执行成功是观测到的事实，不是由 outcome 反推的结论。
        executionEvidence: executionEvidenceFromObservation({
          executed: true,
          authorizationAllowed: true
        }),
        durationMs: Date.now() - start,
        responseBytes: Buffer.byteLength(responseBody),
        requestId,
        ...requestMeta,
        lucyTurnId: turnId,
        turnAttributionMode: "explicit",
        turnAttributionConfidence: "high",
        associationStatus: "confirmed",
        originalTurnId: turnId, effectiveTurnId: turnId,
        originalAttributionMode: "explicit", effectiveAttributionMode: "explicit",
        originalAssociationStatus: "confirmed", effectiveAssociationStatus: "confirmed",
        originalAttributionConfidence: "high", effectiveAttributionConfidence: "high",
        ...(sessionMissing ? {
          turnAttributionReason: "session_missing",
          associationStatus: "unassigned",
          originalAssociationStatus: "unassigned", effectiveAssociationStatus: "unassigned",
          originalReason: "session_missing", effectiveReason: "session_missing"
        } : {}),
        ...(await auditMeta(identity, "allowed")),
      });
      recordMcpTraceForTool({
        traceId,
        identity,
        toolName,
        status: "ok",
        startedAt: new Date(start).toISOString(),
        turnId,
        sessionId: requestMeta.lucySessionId ?? null,
        requestId,
        argsSummary,
        allowed: true,
        reason: "allowed"
      });
      return;
    }
  }

  const skillReadRequest = rpcMethod === "resources/read"
    || rpcMethod === "prompts/get"
    || (rpcMethod === "tools/call" && toolName === "lucy_skill_read");
  if (skillReadRequest) {
    try {
      await ensureSkillAuditReady();
    } catch (error) {
      console.error("[lucy-proxy] Skill audit schema unavailable; denying content read", error);
      const responseBody = renderFailureBody({
        jsonrpc: "2.0",
        id: requestId,
        error: { code: -32003, message: "Access denied: skill_audit_unavailable" }
      }, { origin: "local", reason: "skill_audit_unavailable", category: "availability", traceId });
      res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(responseBody) });
      res.end(responseBody);
      if (!requestAuditWritten) {
        recordRequestAudit({
          ts: new Date().toISOString(),
          userId: identity.userId,
          client: identity.client,
          tool: toolName ?? rpcMethod ?? "unknown",
          tables: queryTables.length > 0 ? queryTables : undefined,
          argsSummary,
          ...queryMeta,
          outcome: "denied",
          decisionReason: "skill_audit_unavailable",
          errorDetail: "skill_audit_unavailable",
          durationMs: Date.now() - start,
          responseBytes: Buffer.byteLength(responseBody),
          requestId,
          ...requestMeta,
          ...(await auditMeta(identity, "skill_audit_unavailable")),
        });
      }
      return;
    }
  }

  // ─── Spec 131: Governed Skills MCP Protocol Interceptions ───
  if (rpcMethod === "resources/list") {
    let resources: Array<{ uri: string; name: string; description: string; mimeType: string }> = [];
    try {
      const allSkills = await loadAllSkillsFresh();
      const accessible = await filterAccessibleSkills(identity, allSkills, "discover");
      resources = accessible.map((s) => ({
        uri: s.uri,
        name: s.name,
        description: s.description,
        mimeType: "text/markdown"
      }));
    } catch (err) {
      console.error("[lucy-proxy] failed to load resources/list", err);
    }

    const responsePayload = {
      jsonrpc: "2.0",
      id: requestId,
      result: { resources }
    };
    const responseBody = JSON.stringify(responsePayload);
    res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(responseBody) });
    res.end(responseBody);
    recordRequestAudit({
      ts: new Date().toISOString(),
      userId: identity.userId,
      client: identity.client,
      tool: rpcMethod,
      outcome: "ok",
      // resources/list：技能清单已真实加载并按可见性过滤后返回。
      // 执行成功是观测到的事实，不是由 outcome 反推的结论。
      executionEvidence: executionEvidenceFromObservation({
        executed: true,
        authorizationAllowed: true
      }),
      durationMs: Date.now() - start,
      responseBytes: Buffer.byteLength(responseBody),
      requestId,
      ...requestMeta,
      ...(await auditMeta(identity, "allowed")),
      skillAction: "discover"
    });
    return;
  }

  if (rpcMethod === "resources/read") {
    const params = parsedRpc?.params as Record<string, unknown> | undefined;
    const uri = typeof params?.uri === "string" ? params.uri.trim() : "";
    const skill = uri ? await getSkillByUri(uri, undefined, undefined, { fresh: true }) : null;
    if (!skill) {
      const errPayload = contextUnavailableRpc(requestId, "skill_not_found");
      const responseBody = JSON.stringify(errPayload);
      res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(responseBody) });
      res.end(responseBody);
      recordRequestAudit({
        ts: new Date().toISOString(),
        userId: identity.userId,
        client: identity.client,
        tool: rpcMethod,
        outcome: "error",
        errorDetail: `resource_not_found:${uri}`,
        durationMs: Date.now() - start,
        responseBytes: Buffer.byteLength(responseBody),
        requestId,
        ...requestMeta,
        ...(await auditMeta(identity, "resource_not_found")),
      });
      return;
    }

    const decision = await canAccessSkill(identity, skill, "read");
    if (!decision.allowed) {
      const errPayload = contextUnavailableRpc(requestId, decision.reason);
      const responseBody = JSON.stringify(errPayload);
      res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(responseBody) });
      res.end(responseBody);
      recordRequestAudit({
        ts: new Date().toISOString(),
        userId: identity.userId,
        client: identity.client,
        tool: rpcMethod,
        outcome: "denied",
        errorDetail: decision.reason,
        durationMs: Date.now() - start,
        responseBytes: Buffer.byteLength(responseBody),
        requestId,
        ...requestMeta,
        ...(await auditMeta(identity, decision.reason ?? "denied_skill_acl")),
        ...skillAuditFields(skill, "read", decision),
      });
      return;
    }

    const responsePayload = {
      jsonrpc: "2.0",
      id: requestId,
      result: {
        contents: [
          {
            uri: skill.uri,
            mimeType: "text/markdown",
            text: skill.raw || skill.content
          }
        ]
      }
    };
    const responseBody = JSON.stringify(responsePayload);
    res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(responseBody) });
    res.end(responseBody);
    recordRequestAudit({
      ts: new Date().toISOString(),
      userId: identity.userId,
      client: identity.client,
      tool: rpcMethod,
      outcome: "ok",
      // prompts/list：提示清单已真实加载并按可见性过滤后返回。
      // 执行成功是观测到的事实，不是由 outcome 反推的结论。
      executionEvidence: executionEvidenceFromObservation({
        executed: true,
        authorizationAllowed: true
      }),
      durationMs: Date.now() - start,
      responseBytes: Buffer.byteLength(responseBody),
      requestId,
      ...requestMeta,
      ...(await auditMeta(identity, "allowed")),
      ...skillAuditFields(skill, "read", decision),
    });
    return;
  }

  if (rpcMethod === "prompts/list") {
    let prompts: Array<{ name: string; description: string; arguments?: Array<{ name: string; description: string; required: boolean }> }> = [];
    // REQ-0290 Wave A: reserved fixed starter prompt first; Skill prompts follow.
    // REQ-0252 registry naming is canonical-only in this candidate (SC-03/SC-10 remain
    // NOT RUN until REQ-0252 lands; no heuristic legacy name source here).
    const promptVisibleTools = new Set(await allowedToolNames(identity).catch(() => [] as string[]));
    let starterListingVisible = hasStarterPromptAccess(promptVisibleTools);
    try {
      const allSkills = await loadAllSkillsFresh();
      const accessible = await filterAccessibleSkills(identity, allSkills, "discover");
      const skillPrompts = accessible
        .filter((s) => !isReservedStarterPromptName(s.name))
        .map((s) => ({
          name: s.name,
          description: s.description,
          arguments: [
            {
              name: "context",
              description: "Optional business context or focus dimension",
              required: false
            }
          ]
        }));
      if (skillPrompts.length > 0) starterListingVisible = true;
      prompts = [
        ...(starterListingVisible
          ? [{ name: STARTER_PROMPT_NAME, description: STARTER_PROMPT_DESCRIPTION, arguments: [] }]
          : []),
        ...skillPrompts
      ];
    } catch (err) {
      console.error("[lucy-proxy] failed to load prompts/list", err);
      if (starterListingVisible) {
        prompts = [{ name: STARTER_PROMPT_NAME, description: STARTER_PROMPT_DESCRIPTION, arguments: [] }];
      }
    }

    const responsePayload = {
      jsonrpc: "2.0",
      id: requestId,
      result: { prompts }
    };
    const responseBody = JSON.stringify(responsePayload);
    res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(responseBody) });
    res.end(responseBody);
    recordRequestAudit({
      ts: new Date().toISOString(),
      userId: identity.userId,
      client: identity.client,
      tool: rpcMethod,
      outcome: "ok",
      // resources/read：技能内容已真实读取并通过读取 ACL 后返回。
      // 执行成功是观测到的事实，不是由 outcome 反推的结论。
      executionEvidence: executionEvidenceFromObservation({
        executed: true,
        authorizationAllowed: true
      }),
      durationMs: Date.now() - start,
      responseBytes: Buffer.byteLength(responseBody),
      requestId,
      ...requestMeta,
      ...(await auditMeta(identity, "allowed")),
      skillAction: "discover"
    });
    return;
  }

  if (rpcMethod === "prompts/get") {
    const params = parsedRpc?.params as Record<string, unknown> | undefined;
    const promptName = typeof params?.name === "string" ? params.name.trim() : "";
    if (isReservedStarterPromptName(promptName)) {
      const promptBudget = starterQuestionsTestHooks.promptBudgetMs ?? STARTER_PROMPT_BUDGET_MS;
      let starterUnavailableReason: "timeout" | "unavailable" | null = null;
      let starter: StarterQuestionsResult = { starterQuestions: [], reason: "no_composable_material" };
      const promptVisibleTools = new Set<string>();

      // Whole reserved-prompt flow (tool visibility + access preflight + catalog + starter) shares one hard budget/abort.
      const promptStartedAt = Date.now();
      const promptController = new AbortController();
      const promptTimer = setTimeout(() => promptController.abort(), promptBudget);
      const aborted = new Promise<never>((_, reject) => {
        if (promptController.signal.aborted) reject(new Error("prompt_budget_aborted"));
        else promptController.signal.addEventListener("abort", () => reject(new Error("prompt_budget_aborted")), { once: true });
      });
      aborted.catch(() => undefined);
      let promptAccess = false;
      try {
        const allowedTools = await Promise.race([
          allowedToolNames(identity).catch(() => [] as string[]),
          aborted
        ]);
        for (const tool of allowedTools) promptVisibleTools.add(tool);
        promptAccess = hasStarterPromptAccess(promptVisibleTools);
        if (!promptAccess) {
          promptAccess = await Promise.race([
            (async () => {
              const allSkills = await loadAllSkillsFresh();
              const accessibleSkills = await filterAccessibleSkills(identity, allSkills, "discover");
              return accessibleSkills.some((skill) => !isReservedStarterPromptName(skill.name));
            })(),
            aborted
          ]);
        }
        if (promptAccess) {
          const catalog = await Promise.race([
            cachedLucyCatalog(identity, { signal: promptController.signal, filter: {} }),
            aborted
          ]);
          const remaining = Math.max(1, promptBudget - (Date.now() - promptStartedAt));
          const outcome = await Promise.race([
            buildStarterQuestionsWithDeadlineOutcome(
              identity,
              {
                catalog: { sources: catalog.sources, examples: catalog.examples },
                visibleTools: promptVisibleTools,
                signal: promptController.signal
              },
              remaining
            ),
            aborted
          ]);
          if (outcome.result) starter = outcome.result;
          else if (outcome.reason === "timeout" || outcome.reason === "aborted") starterUnavailableReason = "timeout";
          else starterUnavailableReason = "unavailable";
        }
      } catch {
        starterUnavailableReason = promptController.signal.aborted ? "timeout" : "unavailable";
      } finally {
        clearTimeout(promptTimer);
      }

      if (!promptAccess) {
        // Same denial as an unknown skill prompt (minimal disclosure).
        const errPayload = contextUnavailableRpc(requestId, "skill_not_found");
        const responseBody = JSON.stringify(errPayload);
        res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(responseBody) });
        res.end(responseBody);
        recordRequestAudit({
          ts: new Date().toISOString(),
          userId: identity.userId,
          client: identity.client,
          tool: rpcMethod,
          outcome: "error",
          errorDetail: `prompt_not_found:${promptName}`,
          durationMs: Date.now() - start,
          responseBytes: Buffer.byteLength(responseBody),
          requestId,
          ...requestMeta,
          ...(await auditMeta(identity, "prompt_not_found")),
        });
        return;
      }

      const responsePayload = {
        jsonrpc: "2.0",
        id: requestId,
        result: {
          description: STARTER_PROMPT_DESCRIPTION,
          messages: [
            {
              role: "user",
              content: {
                type: "text",
                text: starterUnavailableReason
                  ? "当前暂无法生成可问示例，请稍后再试。"
                  : renderStarterPromptText(starter)
              }
            }
          ]
        }
      };
      const responseBody = JSON.stringify(responsePayload);
      res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(responseBody) });
      res.end(responseBody);
      recordRequestAudit({
        ts: new Date().toISOString(),
        userId: identity.userId,
        client: identity.client,
        tool: rpcMethod,
        outcome: "ok",
        ...(starterUnavailableReason
          ? { errorDetail: starterUnavailableReason === "timeout" ? "starter_questions_timeout" : "starter_questions_unavailable" }
          : {}),
        executionEvidence: executionEvidenceFromObservation({
          executed: true,
          authorizationAllowed: true
        }),
        durationMs: Date.now() - start,
        responseBytes: Buffer.byteLength(responseBody),
        requestId,
        ...requestMeta,
        ...(await auditMeta(identity, "allowed")),
      });
      return;
    }
    const skill = promptName ? await getSkillByName(promptName, undefined, undefined, { fresh: true }) : null;
    if (!skill) {
      const errPayload = contextUnavailableRpc(requestId, "skill_not_found");
      const responseBody = JSON.stringify(errPayload);
      res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(responseBody) });
      res.end(responseBody);
      recordRequestAudit({
        ts: new Date().toISOString(),
        userId: identity.userId,
        client: identity.client,
        tool: rpcMethod,
        outcome: "error",
        errorDetail: `prompt_not_found:${promptName}`,
        durationMs: Date.now() - start,
        responseBytes: Buffer.byteLength(responseBody),
        requestId,
        ...requestMeta,
        ...(await auditMeta(identity, "prompt_not_found")),
      });
      return;
    }

    const decision = await canAccessSkill(identity, skill, "read");
    if (!decision.allowed) {
      const errPayload = contextUnavailableRpc(requestId, decision.reason);
      const responseBody = JSON.stringify(errPayload);
      res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(responseBody) });
      res.end(responseBody);
      recordRequestAudit({
        ts: new Date().toISOString(),
        userId: identity.userId,
        client: identity.client,
        tool: rpcMethod,
        outcome: "denied",
        errorDetail: decision.reason,
        durationMs: Date.now() - start,
        responseBytes: Buffer.byteLength(responseBody),
        requestId,
        ...requestMeta,
        ...(await auditMeta(identity, decision.reason ?? "denied_skill_acl")),
        ...skillAuditFields(skill, "read", decision),
      });
      return;
    }

    const responsePayload = {
      jsonrpc: "2.0",
      id: requestId,
      result: {
        description: skill.description,
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: `## Active Governed Skill: ${skill.title}\n\n${skill.content}`
            }
          }
        ]
      }
    };
    const responseBody = JSON.stringify(responsePayload);
    res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(responseBody) });
    res.end(responseBody);
    recordRequestAudit({
      ts: new Date().toISOString(),
      userId: identity.userId,
      client: identity.client,
      tool: rpcMethod,
      outcome: "ok",
      // prompts/get：提示内容已真实读取并通过读取 ACL 后返回。
      // 执行成功是观测到的事实，不是由 outcome 反推的结论。
      executionEvidence: executionEvidenceFromObservation({
        executed: true,
        authorizationAllowed: true
      }),
      durationMs: Date.now() - start,
      responseBytes: Buffer.byteLength(responseBody),
      requestId,
      ...requestMeta,
      ...(await auditMeta(identity, "allowed")),
      ...skillAuditFields(skill, "read", decision),
    });
    return;
  }

  if (rpcMethod === "tools/call" && toolName === "lucy_skill_search") {
    const rawArgs = toolArgs as Record<string, unknown> | undefined;
    const query = typeof rawArgs?.query === "string" ? rawArgs.query.trim().toLowerCase() : (typeof rawArgs?.q === "string" ? rawArgs.q.trim().toLowerCase() : "");
    const domainFilter = typeof rawArgs?.domain === "string" ? rawArgs.domain.trim().toLowerCase() : "";

    const allSkills = await loadAllSkillsFresh();
    const accessible = await filterAccessibleSkills(identity, allSkills, "discover");

    const matches = accessible.filter((s) => {
      if (domainFilter && s.domain.toLowerCase() !== domainFilter) return false;
      if (!query) return true;
      const matchName = s.name.toLowerCase().includes(query);
      const matchTitle = s.title.toLowerCase().includes(query);
      const matchTriggers = s.triggers.some((t) => t.toLowerCase().includes(query));
      const matchDesc = s.description.toLowerCase().includes(query);
      return matchName || matchTitle || matchTriggers || matchDesc;
    });

    const result = {
      query: (rawArgs?.query ?? rawArgs?.q ?? "") as string,
      count: matches.length,
      skills: matches.map((s) => ({
        name: s.name,
        title: s.title,
        domain: s.domain,
        uri: s.uri,
        version: s.version,
        triggers: s.triggers,
        description: s.description
      }))
    };

    const responseBody = jsonRpcToolResult(requestId, JSON.stringify(result, null, 2));
    res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(responseBody) });
    res.end(responseBody);
    recordRequestAudit({
      ts: new Date().toISOString(),
      userId: identity.userId,
      client: identity.client,
      tool: toolName,
      argsSummary,
      outcome: "ok",
      // lucy_skill_search：技能集合已真实加载并完成匹配后返回。
      // 执行成功是观测到的事实，不是由 outcome 反推的结论。
      executionEvidence: executionEvidenceFromObservation({
        executed: true,
        authorizationAllowed: true
      }),
      durationMs: Date.now() - start,
      responseBytes: Buffer.byteLength(responseBody),
      requestId,
      ...requestMeta,
      ...(await auditMeta(identity, "allowed")),
      skillAction: "discover"
    });
    recordMcpTraceForTool({
      traceId,
      identity,
      toolName,
      status: "ok",
      startedAt: new Date(start).toISOString(),
      turnId: requestMeta.lucyTurnId ?? null,
      sessionId: requestMeta.lucySessionId ?? null,
      requestId,
      argsSummary,
      allowed: true,
      reason: "allowed",
      policySource: "access_policy"
    });
    return;
  }

  if (rpcMethod === "tools/call" && toolName === "lucy_skill_read") {
    const rawArgs = toolArgs as Record<string, unknown> | undefined;
    const target = typeof rawArgs?.skill_name === "string" ? rawArgs.skill_name.trim() : (typeof rawArgs?.name === "string" ? rawArgs.name.trim() : "");
    const skill = target.startsWith("lucy-skill://")
      ? await getSkillByUri(target, undefined, undefined, { fresh: true })
      : await getSkillByName(target, undefined, undefined, { fresh: true });

    if (!skill) {
      const responseBody = jsonRpcToolResult(requestId, contextExternalReason("skill_not_found"), { isError: true, feedback: { origin: "local", reason: CONTEXT_NOT_AVAILABLE, category: "authorization", traceId } });
      res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(responseBody) });
      res.end(responseBody);
      recordRequestAudit({
        ts: new Date().toISOString(),
        userId: identity.userId,
        client: identity.client,
        tool: toolName,
        argsSummary,
        outcome: "error",
        errorDetail: `skill_not_found:${target}`,
        durationMs: Date.now() - start,
        responseBytes: Buffer.byteLength(responseBody),
        requestId,
        ...requestMeta,
        ...(await auditMeta(identity, "skill_not_found")),
      });
      return;
    }

    const decision = await canAccessSkill(identity, skill, "read");
    if (!decision.allowed) {
      const responseBody = jsonRpcToolResult(requestId, contextExternalReason(decision.reason), { isError: true, feedback: { origin: "local", reason: contextExternalReason(decision.reason), category: contextExternalReason(decision.reason) === CONTEXT_ROLE_REQUIRED ? "governance" : "authorization", traceId } });
      res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(responseBody) });
      res.end(responseBody);
      recordRequestAudit({
        ts: new Date().toISOString(),
        userId: identity.userId,
        client: identity.client,
        tool: toolName,
        argsSummary,
        outcome: "denied",
        errorDetail: decision.reason,
        durationMs: Date.now() - start,
        responseBytes: Buffer.byteLength(responseBody),
        requestId,
        ...requestMeta,
        ...(await auditMeta(identity, decision.reason ?? "denied_skill_acl")),
        ...skillAuditFields(skill, "read", decision),
      });
      return;
    }

    const responseBody = jsonRpcToolResult(requestId, skill.raw || skill.content);
    res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(responseBody) });
    res.end(responseBody);
    recordRequestAudit({
      ts: new Date().toISOString(),
      userId: identity.userId,
      client: identity.client,
      tool: toolName,
      argsSummary,
      outcome: "ok",
      // lucy_skill_read：技能内容已真实读取并通过读取 ACL 后返回。
      // 执行成功是观测到的事实，不是由 outcome 反推的结论。
      executionEvidence: executionEvidenceFromObservation({
        executed: true,
        authorizationAllowed: true
      }),
      durationMs: Date.now() - start,
      responseBytes: Buffer.byteLength(responseBody),
      requestId,
      ...requestMeta,
      ...(await auditMeta(identity, "allowed")),
      ...skillAuditFields(skill, "read", decision),
    });
    recordMcpTraceForTool({
      traceId,
      identity,
      toolName,
      status: "ok",
      startedAt: new Date(start).toISOString(),
      turnId: requestMeta.lucyTurnId ?? null,
      sessionId: requestMeta.lucySessionId ?? null,
      requestId,
      argsSummary,
      allowed: true,
      reason: "allowed",
      policySource: "access_policy"
    });
    return;
  }

  if (rpcMethod === "tools/call" && toolName === METRIC_SEARCH_TOOL) {
    const rawArgs = toolArgs as Record<string, unknown> | undefined;
    const resolvedPermissions = await effectivePermissions(identity).catch(() => null);
    if (!resolvedPermissions?.ok) {
      const errPayload = JSON.stringify({ error: "metric_not_found", message: "未找到可见的已认证指标" });
      const responseBody = jsonRpcToolResult(requestId, errPayload, { isError: true, feedback: { origin: "local", reason: "permissions_unavailable", category: "governance", traceId } });
      res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(responseBody) });
      res.end(responseBody);
      recordRequestAudit({
        ts: new Date().toISOString(),
        userId: identity.userId,
        client: identity.client,
        tool: toolName,
        argsSummary,
        outcome: "denied",
        errorDetail: resolvedPermissions?.reason ?? "permissions_unavailable",
        durationMs: Date.now() - start,
        responseBytes: Buffer.byteLength(responseBody),
        requestId,
        ...requestMeta,
        ...(await auditMeta(identity, resolvedPermissions?.reason ?? "permissions_unavailable"))
      });
      return;
    }
    const result = await executeMetricSearch(rawArgs, resolvedPermissions.permissions);
    const unavailable = !result.ok && result.error === "tool_not_available";
    const payloadText = result.ok
      ? JSON.stringify(result.data, null, 2)
      : JSON.stringify({ error: result.error, message: result.message });
    const responseBody = jsonRpcToolResult(requestId, payloadText, result.ok ? undefined : { isError: true, feedback: { origin: "local", reason: result.error, category: result.error === "invalid_arguments" || result.error === "metric_not_found" ? "input" : "unknown", traceId } });
    res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(responseBody) });
    res.end(responseBody);
    recordRequestAudit({
      ts: new Date().toISOString(),
      userId: identity.userId,
      client: identity.client,
      tool: toolName,
      argsSummary,
      outcome: unavailable ? "denied" : result.ok ? "ok" : "error",
      ...(result.ok ? {} : { errorDetail: result.error }),
      executionEvidence: executionEvidenceFromObservation(
        unavailable
          ? { executed: false, authorizationAllowed: false }
          : { executed: true, authorizationAllowed: true }
      ),
      durationMs: Date.now() - start,
      responseBytes: Buffer.byteLength(responseBody),
      requestId,
      ...requestMeta,
      ...(await auditMeta(identity, result.ok ? "allowed" : result.error))
    });
    recordMcpTraceForTool({
      traceId,
      identity,
      toolName,
      status: result.ok ? "ok" : "error",
      startedAt: new Date(start).toISOString(),
      turnId: requestMeta.lucyTurnId ?? null,
      sessionId: requestMeta.lucySessionId ?? null,
      requestId,
      argsSummary,
      allowed: !unavailable,
      reason: unavailable ? "tool_not_available" : result.ok ? "allowed" : result.error,
      policySource: "access_policy"
    });
    return;
  }

  if (rpcMethod === "tools/call" && toolName === METRIC_READ_TOOL) {
    const rawArgs = toolArgs as Record<string, unknown> | undefined;
    const resolvedPermissions = await effectivePermissions(identity).catch(() => null);
    if (!resolvedPermissions?.ok) {
      const errPayload = JSON.stringify({ error: "metric_not_found", message: "未找到可见的已认证指标" });
      const responseBody = jsonRpcToolResult(requestId, errPayload, { isError: true, feedback: { origin: "local", reason: "permissions_unavailable", category: "governance", traceId } });
      res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(responseBody) });
      res.end(responseBody);
      recordRequestAudit({
        ts: new Date().toISOString(),
        userId: identity.userId,
        client: identity.client,
        tool: toolName,
        argsSummary,
        outcome: "denied",
        errorDetail: resolvedPermissions?.reason ?? "permissions_unavailable",
        durationMs: Date.now() - start,
        responseBytes: Buffer.byteLength(responseBody),
        requestId,
        ...requestMeta,
        ...(await auditMeta(identity, resolvedPermissions?.reason ?? "permissions_unavailable"))
      });
      return;
    }
    noteCostDecision("local_read", resolvedPermissions.permissions.snapshotHash);
    const result = await executeMetricRead(rawArgs, resolvedPermissions.permissions);
    if (result.ok && result.data && typeof (result.data as { id?: unknown }).id === "string") {
      const metricId = (result.data as { id: string }).id;
      noteCostAsset(normalizeAssetRef({
        kind: "metric",
        resourceKey: metricId,
        action: "read",
        stage: "resolved",
        versionRef: null,
        versionSource: "unknown",
        extraction: "resolved_producer",
        confidence: "high",
        provenance: "metric_catalog",
        namespace: emptyNamespace()
      }));
    } else if (typeof rawArgs?.id === "string" && rawArgs.id.trim()) {
      noteCostAsset(normalizeAssetRef({
        kind: "metric",
        resourceKey: rawArgs.id.trim(),
        action: result.ok ? "read" : "requested_ref",
        stage: result.ok ? "resolved" : "requested",
        versionRef: null,
        versionSource: "unknown",
        extraction: result.ok ? "resolved_producer" : "declared_reference",
        confidence: result.ok ? "high" : "low",
        provenance: result.ok ? "metric_catalog" : "declared_reference",
        namespace: emptyNamespace()
      }));
    }
    const unavailable = !result.ok && result.error === "tool_not_available";
    const payloadText = result.ok
      ? JSON.stringify(result.data, null, 2)
      : JSON.stringify({ error: result.error, message: result.message });
    const responseBody = jsonRpcToolResult(requestId, payloadText, result.ok ? undefined : { isError: true, feedback: { origin: "local", reason: result.error, category: result.error === "invalid_arguments" || result.error === "metric_not_found" ? "input" : "unknown", traceId } });
    res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(responseBody) });
    res.end(responseBody);
    recordRequestAudit({
      ts: new Date().toISOString(),
      userId: identity.userId,
      client: identity.client,
      tool: toolName,
      argsSummary,
      outcome: unavailable ? "denied" : result.ok ? "ok" : "error",
      ...(result.ok ? {} : { errorDetail: result.error }),
      executionEvidence: executionEvidenceFromObservation(
        unavailable
          ? { executed: false, authorizationAllowed: false }
          : { executed: true, authorizationAllowed: true }
      ),
      durationMs: Date.now() - start,
      responseBytes: Buffer.byteLength(responseBody),
      requestId,
      ...requestMeta,
      ...(await auditMeta(identity, result.ok ? "allowed" : result.error))
    });
    recordMcpTraceForTool({
      traceId,
      identity,
      toolName,
      status: result.ok ? "ok" : "error",
      startedAt: new Date(start).toISOString(),
      turnId: requestMeta.lucyTurnId ?? null,
      sessionId: requestMeta.lucySessionId ?? null,
      requestId,
      argsSummary,
      allowed: !unavailable,
      reason: unavailable ? "tool_not_available" : result.ok ? "allowed" : result.error,
      policySource: "access_policy"
    });
    return;
  }

  if (
    queryGuardrailsEnabled()
    && rpcMethod === "tools/call"
    && (toolName === "lucy_query" || toolName === "lucy_read_source")
    && toolArgs
    && typeof toolArgs === "object"
  ) {
    // REQ-0173 T01：普通入口逐请求以当前 IPC 建立的数据面快照裁决授权；目录
    // 事实仅在「发布证明＋内容围栏」俱验时并入同代共享构建（有界 singleflight，
    // digest 核实的字节），证明缺失／未知／未托管一律严格当前读取——进程 TTL、
    // mtime、watcher 均不能作为权威，不为普通问数新增控制面依赖。
    const barrierOnEntry = currentBarrierHandle();
    if (barrierOnEntry && !barrierOnEntry.isCurrent()) throw new AuthorizationRevokedError();
    const resolvedPermissions = await effectivePermissions(identity).catch(() => null);
    // REQ-0173 T01：普通入口同样逐请求以当前规范化授权过滤修复提示与别名目标。
    const visibleGrant = resolvedPermissions?.ok ? buildVisibleSourceGrant(resolvedPermissions.permissions) : null;
    const projectRoot = await resolveProjectRoot();
    const contentPaths = await loadContentPaths();
    const semanticLayerDir = await servingSemanticDir(projectRoot,path.resolve(projectRoot, contentPaths.semanticLayer));
    // `lucy_read_source` builds its own five-component coherent bundle below;
    // the shared ambiguity catalog is only for `lucy_query`.
    const resolution: GuardCatalogOutcome = toolName === "lucy_read_source"
      ? {
          catalog: { sources: [], aliases: [], aggregatedMeasures: [] },
          provenance: "strict",
          expectation: null,
          confirmCurrent: async () => true
        }
      : await resolveAmbiguityCatalogForGuard({
          scope: "ordinary",
          projectRoot,
          contentPaths,
          semanticLayerDir,
          signal: readWait.signal,
          deadlineMs: readWait.budgetDeadlineMonoMs,
          now: questionBudget.monoNow,
          ...(getCachedManagedContentFenceVerifier()
            ? { verifyManagedContentFence: getCachedManagedContentFenceVerifier() }
            : {})
        });
    if ("cancelled" in resolution) {
      // 合并等待已按原请求截止／取消结束：沿用既有「等待已结束」反馈。
      const responseBody = jsonRpcToolResult(requestId, JSON.stringify({
        code: "semantic_recovery_required",
        message: "本次等待已结束，请在维护完成后重试原问题。"
      }), { isError: true });
      res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(responseBody) });
      res.end(responseBody);
      recordRequestAudit({
        ts: new Date().toISOString(),
        userId: identity.userId,
        client: identity.client,
        tool: toolName,
        tables: queryTables.length > 0 ? queryTables : undefined,
        argsSummary,
        ...queryMeta,
        outcome: "error",
        decisionReason: "semantic_recovery_required",
        errorDetail: "本次等待已结束，请在维护完成后重试原问题。",
        durationMs: Date.now() - start,
        responseBytes: Buffer.byteLength(responseBody),
        requestId,
        ...requestMeta,
        ...(await auditMeta(identity, "semantic_recovery_required")),
      });
      recordMcpTraceForTool({
        traceId,
        identity,
        toolName,
        status: "error",
        startedAt: new Date(start).toISOString(),
        turnId: requestMeta.lucyTurnId ?? null,
        sessionId: requestMeta.lucySessionId ?? null,
        requestId,
        argsSummary,
        allowed: false,
        reason: "semantic_recovery_required",
        policySource: "other"
      });
      return;
    }
    let guard: LucyCallGuard;
    let sharedCatalogCurrent = true;
    if (toolName === "lucy_read_source") {
      // REQ-0282 §3.4 — already resolved before the ACL gate; forwarding uses
      // the canonical execution arguments bound above.
      guard = { action: "allow", args: toolArgs as Record<string, unknown> };
    } else if (resolution.integrityError) {
      guard = {
        action: "stop",
        reason: "semantic_catalog_unavailable",
        repair: "语义目录配置校验未通过或快照暂不可用，请稍后重试或联系治理方/运维排查。",
        failureDimension: "系统可用性"
      };
    } else {
      guard = applyLucyCallGuard({
        toolName,
        args: toolArgs,
        userFilters: originalUserFilters,
        visibleGrant,
        catalog: resolution.catalog
      });
      sharedCatalogCurrent = resolution.provenance !== "shared" || await resolution.confirmCurrent();
    }
    const barrierOnDecision = currentBarrierHandle();
    if (barrierOnDecision && !barrierOnDecision.isCurrent()) throw new AuthorizationRevokedError();
    // Discard decisions from a superseded catalog before forwarding or returning a repair hint.
    if (!sharedCatalogCurrent) {
      const block = await runSemanticReadRevalidation({ strictOnly: true });
      if (block) {
        const responseBody = jsonRpcToolResult(requestId, JSON.stringify({ code: block.code, message: block.message }), { isError: true });
        res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(responseBody) });
        res.end(responseBody);
        recordRequestAudit({
          ts: new Date().toISOString(),
          userId: identity.userId,
          client: identity.client,
          tool: toolName,
          tables: queryTables.length > 0 ? queryTables : undefined,
          argsSummary,
          ...queryMeta,
          outcome: "error",
          decisionReason: block.code,
          errorDetail: block.message,
          durationMs: Date.now() - start,
          responseBytes: Buffer.byteLength(responseBody),
          requestId,
          ...requestMeta,
          ...(await auditMeta(identity, block.code)),
        });
        recordMcpTraceForTool({
          traceId,
          identity,
          toolName,
          status: "error",
          startedAt: new Date(start).toISOString(),
          turnId: requestMeta.lucyTurnId ?? null,
          sessionId: requestMeta.lucySessionId ?? null,
          requestId,
          argsSummary,
          allowed: false,
          reason: block.code,
          policySource: "other"
        });
        return;
      }
      // 重验成功已改写 toolArgs/params/argsSummary（含目录护栏复判）；继续既有流程。
    } else if (guard.action === "stop") {
      if (QUERY_GUARD_INPUT_REASONS.has(guard.reason)) {
        // REQ-0291 / REQ-0279 — deterministic input validation shares the same
        // envelope as other pre-dispatch argument failures: retryable=false,
        // not-executed audit evidence, and a stable repair hint.
        await respondInvalidArguments(
          guard.reason,
          guard.repair,
          {
            ...(guard.data ?? {}),
            reason: guard.reason,
            repair: guard.repair,
            retryable: false,
            failureDimension: guard.failureDimension
          },
          { reason: guard.reason, detail: guard.repair }
        );
        return;
      }
      const responseBody = jsonRpcToolResult(requestId, JSON.stringify({
        reason: guard.reason,
        repair: guard.repair,
        failureDimension: guard.failureDimension,
        ...(guard.data ?? {})
      }), { isError: true });
      res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(responseBody) });
      res.end(responseBody);
      recordRequestAudit({
        ts: new Date().toISOString(),
        userId: identity.userId,
        client: identity.client,
        tool: toolName,
        tables: queryTables.length > 0 ? queryTables : undefined,
        argsSummary,
        ...queryMeta,
        outcome: "error",
        decisionReason: guard.reason,
        errorDetail: guard.repair,
        failureDimension: guard.failureDimension,
        durationMs: Date.now() - start,
        responseBytes: Buffer.byteLength(responseBody),
        requestId,
        ...requestMeta,
        ...(await auditMeta(identity, guard.reason)),
      });
      recordMcpTraceForTool({
        traceId,
        identity,
        toolName,
        status: "error",
        startedAt: new Date(start).toISOString(),
        turnId: requestMeta.lucyTurnId ?? null,
        sessionId: requestMeta.lucySessionId ?? null,
        requestId,
        argsSummary,
        allowed: false,
        reason: guard.reason,
        policySource: "other"
      });
      return;
    } else {
      toolArgs = guard.args;
      argsSummary = preserveBudgetAuditArgs(
        argsSummary,
        summarizeArgsForAudit(toolName, guard.args)
      );
    }
  }

  // KTX requires dotted query-time segments. Check only what remains after
  // single-source qualification, ACL and ambiguity checks. Do not guess an
  // owner from the catalog or disclose a segment name from the request.
  if (canonicalDatabaseQuery && toolName === "lucy_query" && queryGuardrailsEnabled()
    && isPlainRecord(toolArgs) && Array.isArray(toolArgs.segments)
    && toolArgs.segments.some(segment => typeof segment === "string" && !segment.includes("."))) {
    await respondInvalidArguments(UNQUALIFIED_SEGMENT, undefined, {
      detail_reason: "unqualified_segment", repair: SEGMENT_REPAIR, retryable: false, failureDimension: "用法与语义"
    });
    return;
  }

  // L25-11 §7.2 / D3 — an unresolved semantic write closes the affected Lucy
  // read. This runs before the query slot is taken and before the call is
  // forwarded, so a blocked asset never reaches KTX.
  if (
    rpcMethod === "tools/call"
    && (toolName === "lucy_query" || toolName === "lucy_read_source" || toolName === "lucy_explain_query")
  ) {
    const block = await readSemanticRecoveryDenial(toolArgs, readWait, requestId, revalidateSemanticRead);
    if (block) {
      let responseBytes: number;
      if (block.code === SERVICE_DRAINING) {
        const sent = sendUnavailableWithRetryAfter(res, { code: SERVICE_DRAINING, message: SERVICE_DRAINING_MESSAGE });
        noteReload503Rejection();
        responseBytes = sent.responseBytes;
      } else {
        const responseBody = jsonRpcToolResult(requestId, JSON.stringify({ code: block.code, message: block.message }), { isError: true });
        responseBytes = Buffer.byteLength(responseBody);
        res.writeHead(200, { "content-type": "application/json", "content-length": responseBytes });
        res.end(responseBody);
      }
      recordRequestAudit({
        ts: new Date().toISOString(),
        userId: identity.userId,
        client: identity.client,
        tool: toolName,
        tables: queryTables.length > 0 ? queryTables : undefined,
        argsSummary,
        ...queryMeta,
        outcome: "error",
        decisionReason: block.code,
        errorDetail: block.message,
        durationMs: Date.now() - start,
        responseBytes,
        requestId,
        ...requestMeta,
        ...(await auditMeta(identity, block.code)),
      });
      recordMcpTraceForTool({
        traceId,
        identity,
        toolName,
        status: "error",
        startedAt: new Date(start).toISOString(),
        turnId: requestMeta.lucyTurnId ?? null,
        sessionId: requestMeta.lucySessionId ?? null,
        requestId,
        argsSummary,
        allowed: false,
        reason: block.code,
        policySource: "other"
      });
      return;
    }
  }

  // P1-82／REQ-0122 D2：上游语义工具走容量舱壁；lucy_read_source 走独立元数据池（仍留在 UPSTREAM_SEMANTIC_TOOLS）。
  // REQ-0119：integration 全工具类（含轻元数据）计入 borrowMax；元数据池不构成绕过。
  if (rpcMethod === "tools/call" && typeof toolName === "string" && requestWouldHitUpstreamSemanticExecution(toolName)) {
    const argsRecord = toolArgs && typeof toolArgs === "object" && !Array.isArray(toolArgs) ? toolArgs as Record<string, unknown> : {};
    const useMetaPool = toolName === "lucy_read_source";
    const workloadClass = resolveWorkloadClass(identity.workloadClass);
    const guardRefs = toolName === "lucy_query"
      ? await extractSourceRefs(toolName, toolArgs).catch(() => [] as SourceRef[])
      : [];
    const guardConnectionId =
      guardRefs[0]?.connectionId ??
      (typeof argsRecord.connectionId === "string" ? argsRecord.connectionId.trim() : "");
    guardConnectionIdForCircuit = guardConnectionId;
    if (toolName === "lucy_query") {
      const guardDecision = await evaluateQueryGuard({
        projectRoot: await resolveProjectRoot(),
        refs: guardRefs,
        filters: originalUserFilters
      });
      if (guardDecision.action === "deny") {
        if (activeBudgetTicket) {
          await questionBudget.refundQueryAdmission(activeBudgetTicket).catch(() => undefined);
        }
        const reason = "missing_required_filter";
        // REQ-0259 —— 缺必需过滤是**入参问题**，不是权限拒绝：可见文本不再写
        // “Access denied”，改为事实性中文 + 反馈模块的中文三段。
        const guardVisibleText = `缺少必需过滤条件：source=${guardDecision.source}; required=${guardDecision.requiredFilterColumns.join(",")}${guardDecision.recommendedWindowHint ? `; hint=${guardDecision.recommendedWindowHint}` : ""}`;
        const responseBody = renderFailureBody(
          {
            jsonrpc: "2.0",
            id: requestId,
            result: {
              isError: true,
              content: [{
                type: "text",
                text: guardVisibleText
              }],
              data: {
                reason,
                retryable: true,
                source: guardDecision.source,
                requiredFilterColumns: guardDecision.requiredFilterColumns,
                ...(guardDecision.recommendedWindowHint
                  ? { recommendedWindowHint: guardDecision.recommendedWindowHint }
                  : {})
              },
              _meta: {
                lucy: {
                  reason,
                  retryable: true,
                  source: guardDecision.source,
                  requiredFilterColumns: guardDecision.requiredFilterColumns,
                  ...(guardDecision.recommendedWindowHint
                    ? { recommendedWindowHint: guardDecision.recommendedWindowHint }
                    : {})
                }
              }
            }
          },
          {
            origin: "local",
            reason,
            category: "input",
            retryable: true
          },
          { visiblePrefix: guardVisibleText }
        );
        res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(responseBody) });
        res.end(responseBody);
        if (!requestAuditWritten) {
          recordRequestAudit({
            ts: new Date().toISOString(),
            userId: identity.userId,
            client: identity.client,
            tool: toolName,
            tables: queryTables.length > 0 ? queryTables : undefined,
            argsSummary,
            ...queryMeta,
            outcome: "denied",
            decisionReason: reason,
            errorDetail: `${reason}:source=${guardDecision.source}`,
            durationMs: Date.now() - start,
            responseBytes: Buffer.byteLength(responseBody),
            requestId,
            ...requestMeta,
            ...(await auditMeta(identity, reason))
          }, guardRefs);
        }
        recordMcpTraceForTool({
          traceId,
          identity,
          toolName,
          status: "denied",
          startedAt: new Date(start).toISOString(),
          turnId: requestMeta.lucyTurnId ?? null,
          sessionId: requestMeta.lucySessionId ?? null,
          requestId,
          argsSummary,
          allowed: false,
          reason,
          policySource: "other"
        });
        return;
      }
      if (guardDecision.warning) queryGuardWarning = guardDecision.warning;
    }
    if (guardConnectionId) {
      const circuit = getConnectionCircuitBreaker().allowRequest(guardConnectionId);
      if (!circuit.allowed) {
        if (activeBudgetTicket) {
          await questionBudget.refundQueryAdmission(activeBudgetTicket).catch(() => undefined);
        }
        const reason = "source_circuit_open";
        // REQ-0259 —— 熔断是**可用性**问题，不是权限拒绝：可见文本改为事实性
        // 中文 + 反馈模块的中文三段；retryAfterMs / capacityScope 原样保留。
        const circuitVisibleText = `来源暂不可用（熔断中）：connection=${guardConnectionId}; retry_after_ms=${circuit.retryAfterMs}`;
        const responseBody = renderFailureBody(
          {
            jsonrpc: "2.0",
            id: requestId,
            result: {
              isError: true,
              content: [{ type: "text", text: circuitVisibleText }],
              data: { reason, retryable: true, retryAfterMs: circuit.retryAfterMs, sourceConnectionId: guardConnectionId },
              _meta: {
                lucy: {
                  reason,
                  retryable: true,
                  retryAfterMs: circuit.retryAfterMs,
                  capacityScope: "connection",
                  sourceConnectionId: guardConnectionId
                }
              }
            }
          },
          {
            origin: "local",
            reason,
            category: "availability",
            retryable: true,
            retryAfterMs: circuit.retryAfterMs
          },
          { visiblePrefix: circuitVisibleText }
        );
        res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(responseBody) });
        res.end(responseBody);
        if (!requestAuditWritten) {
          recordRequestAudit({
            ts: new Date().toISOString(),
            userId: identity.userId,
            client: identity.client,
            tool: toolName,
            tables: queryTables.length > 0 ? queryTables : undefined,
            argsSummary,
            ...queryMeta,
            outcome: "denied",
            decisionReason: reason,
            errorDetail: `${reason}:connection=${guardConnectionId}`,
            durationMs: Date.now() - start,
            responseBytes: Buffer.byteLength(responseBody),
            requestId,
            ...requestMeta,
            ...(await auditMeta(identity, reason))
          }, guardRefs);
        }
        recordMcpTraceForTool({
          traceId,
          identity,
          toolName,
          status: "denied",
          startedAt: new Date(start).toISOString(),
          turnId: requestMeta.lucyTurnId ?? null,
          sessionId: requestMeta.lucySessionId ?? null,
          requestId,
          argsSummary,
          allowed: false,
          reason,
          policySource: "rate_limit"
        });
        return;
      }
      circuitAttempt.permit = circuit.permit;
    }
    const workloadGate = useMetaPool
      ? getMcpExecutionCapacity().tryAcquireIntegrationBorrow({ agentId: identity.userId, workloadClass })
      : null;
    if (workloadGate && !workloadGate.allowed) {
      circuitAttempt.permit?.cancel();
      getMcpAgentUsageTracker().noteCapacityReject(identity.userId, workloadClass);
      const reason = "query_concurrency_exceeded";
      const capacityDetail = `scope=${workloadGate.scope}; retry_after_ms=${workloadGate.retryAfterMs}`;
      if (questionBudgetEnabled() && isQuestionDataTool(toolName)) {
        await questionBudget
          .refundMetaAdmission(
            budgetScopeKey(budgetIdentityKey(identity.userId, identity.tokenHashPrefix ?? ""), requestMeta.lucySessionId)
          )
          .catch(() => undefined);
      }
      // REQ-0259 —— 并发容量闸是**容量**问题，不是权限拒绝：可见文本改为
      // 事实性中文 + 反馈模块的中文三段；next_step/retryAfterMs 原样保留。
      const workloadVisibleText = `查询并发已达上限：active=${workloadGate.active}; max=${workloadGate.max}; ${capacityDetail}`;
      const responseBody = renderFailureBody(
        {
          jsonrpc: "2.0",
          id: requestId,
          result: {
            isError: true,
            content: [{
              type: "text",
              text: workloadVisibleText
            }],
            data: {
              reason,
              retryable: true,
              retryAfterMs: workloadGate.retryAfterMs,
              next_step: { action: "reduce_concurrency_and_retry", max_inflight: workloadGate.max }
            },
            _meta: {
              lucy: {
                capacityScope: workloadGate.scope,
                retryAfterMs: workloadGate.retryAfterMs,
                retryable: true,
                next_step: { action: "reduce_concurrency_and_retry", max_inflight: workloadGate.max }
              }
            }
          }
        },
        {
          origin: "local",
          reason,
          category: "capacity",
          retryable: true,
          retryAfterMs: workloadGate.retryAfterMs,
          nextStep: { action: "reduce_concurrency_and_retry", max_inflight: workloadGate.max }
        },
        { visiblePrefix: workloadVisibleText }
      );
      res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(responseBody) });
      res.end(responseBody);
      if (!requestAuditWritten) {
        recordRequestAudit({
          ts: new Date().toISOString(),
          userId: identity.userId,
          client: identity.client,
          tool: toolName,
          tables: queryTables.length > 0 ? queryTables : undefined,
          argsSummary,
          ...queryMeta,
          outcome: "denied",
          decisionReason: reason,
          errorDetail: `${reason}:active=${workloadGate.active};max=${workloadGate.max};${capacityDetail}`,
          durationMs: Date.now() - start,
          responseBytes: Buffer.byteLength(responseBody),
          requestId,
          ...requestMeta,
          ...(await auditMeta(identity, reason)),
        });
      }
      return;
    }
    const slot = useMetaPool
      ? getMcpMetaExecutionCapacity().tryAcquire({ tokenKey: identity.tokenHashPrefix })
      : getMcpExecutionCapacity().tryAcquire({
          agentId: identity.userId,
          tokenKey: identity.tokenHashPrefix,
          connectionId: typeof argsRecord.connectionId === "string" ? argsRecord.connectionId.trim() : "",
          enforceToken: true,
          workloadClass
        });
    if (!slot.allowed) {
      circuitAttempt.permit?.cancel();
      if (workloadGate?.allowed) workloadGate.lease.release();
      getMcpAgentUsageTracker().noteCapacityReject(identity.userId, workloadClass);
      // REQ-0122／UAT F3：query 池拒绝 reason 与 Spec D2／D7 指引统一为
      // question_budget_concurrency_exceeded（meta 池保留专名，SC-03 对其只要求
      // 「同等可执行重试信号」）。信封语义不变。
      const reason = useMetaPool ? "meta_concurrency_exceeded" : "question_budget_concurrency_exceeded";
      const capacityDetail = `scope=${slot.scope}; retry_after_ms=${slot.retryAfterMs}`;
      const maxInflight = slot.max;
      // REQ-0122／UAT F1：预算层 consume 先于本容量闸；拒绝时对称退账，
      // 保证「拒绝不扣 calls／busyMs」（busyMs 本就不结算，calls/metaCalls 在此退回）。
      // 退账提交完成后再响应，客户端立即重试时读到的是已退账状态。
      if (useMetaPool) {
        if (questionBudgetEnabled() && isQuestionDataTool(toolName)) {
          await questionBudget
            .refundMetaAdmission(
              budgetScopeKey(budgetIdentityKey(identity.userId, identity.tokenHashPrefix ?? ""), requestMeta.lucySessionId)
            )
            .catch(() => undefined);
        }
      } else if (activeBudgetTicket) {
        await questionBudget.refundQueryAdmission(activeBudgetTicket).catch(() => undefined);
      }
      // REQ-0259 —— 并发容量闸是**容量**问题，不是权限拒绝：可见文本改为
      // 事实性中文 + 反馈模块的中文三段；next_step/retryAfterMs 原样保留。
      const slotVisibleText = `查询并发已达上限：active=${slot.active}; max=${slot.max}; ${capacityDetail}`;
      const responseBody = renderFailureBody(
        {
          jsonrpc: "2.0",
          id: requestId,
          result: {
            isError: true,
            content: [{
              type: "text",
              text: slotVisibleText
            }],
            // REQ-0122 D2：与预算层同形的可执行缩并发信封。
            data: {
              reason,
              retryable: true,
              retryAfterMs: slot.retryAfterMs,
              next_step: { action: "reduce_concurrency_and_retry", max_inflight: maxInflight }
            },
            _meta: {
              lucy: {
                capacityScope: slot.scope,
                retryAfterMs: slot.retryAfterMs,
                retryable: true,
                next_step: { action: "reduce_concurrency_and_retry", max_inflight: maxInflight }
              }
            }
          }
        },
        {
          origin: "local",
          reason,
          category: "capacity",
          retryable: true,
          retryAfterMs: slot.retryAfterMs,
          nextStep: { action: "reduce_concurrency_and_retry", max_inflight: maxInflight }
        },
        { visiblePrefix: slotVisibleText }
      );
      res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(responseBody) });
      res.end(responseBody);
      let sourceRefs: SourceRef[] = [];
      try {
        sourceRefs = await extractSourceRefs(toolName, toolArgs);
      } catch {
        // source attribution is best-effort for guardrail denials.
      }
      const structuredTables = sourceRefs.map((ref) => ref.physicalTable);
      const tables = [...new Set([...structuredTables, ...queryTables])];
      recordRequestAudit({
        ts: new Date().toISOString(),
        userId: identity.userId,
        client: identity.client,
        tool: toolName,
        tables: tables.length > 0 ? tables : undefined,
        argsSummary,
        ...queryMeta,
        outcome: "denied",
        errorDetail: `${reason}:active=${slot.active};max=${slot.max};scope=${slot.scope}`,
        durationMs: Date.now() - start,
        responseBytes: Buffer.byteLength(responseBody),
        requestId,
        ...requestMeta,
        ...(await auditMeta(identity, reason)),
      }, sourceRefs);
      recordMcpTraceForTool({
        traceId,
        identity,
        toolName,
        status: "denied",
        startedAt: new Date(start).toISOString(),
        turnId: requestMeta.lucyTurnId ?? null,
        sessionId: requestMeta.lucySessionId ?? null,
        requestId,
        argsSummary,
        allowed: false,
        reason,
        policySource: "rate_limit"
      });
      return;
    }
    // 租约在真实上游工作结束、响应提交完成后才归还；下游连接提前关闭不会提前腾出容量（Spec D6）。
    // 客户端在拿到回答前离开时，Lucy 会取消上游 socket，但 KTX 不会取消已发出的数据库语句（Docker 实测：断连后
    // 语句仍运行约 8 秒）。上游 close 因此不是「真实结束」；名额再保留一段有限时间，防止「发起—断开—再发起」绕过容量。
    // REQ-0119：meta 路径的 workload borrow 租约与四层／meta 租约同时点释放。
    getMcpAgentUsageTracker().noteStart(identity.userId, workloadClass);
    const releaseLease = () => {
      slot.lease.release();
      if (workloadGate?.allowed) workloadGate.lease.release();
      getMcpAgentUsageTracker().noteEnd(identity.userId, Date.now() - start, workloadClass);
    };
    const settleLease = (info: { upstreamStarted: boolean }) => {
      if (info.upstreamStarted && !res.writableFinished && CANCEL_UNCONFIRMED_HOLD_MS > 0) {
        const timer = setTimeout(releaseLease, CANCEL_UNCONFIRMED_HOLD_MS);
        timer.unref?.();
        return;
      }
      releaseLease();
    };
    if (!onMcpWorkSettled(settleLease)) releaseOnResponseEnd(res, releaseLease);
  }

  if (
    rpcMethod === "tools/call"
    && (toolName === "lucy_query" || toolName === "lucy_read_source")
  ) {
    const hiveHandled = await maybeWriteHiveDivertedResponse({
      identity,
      toolName,
      toolArgs,
      requestId,
      res,
      start,
      requestMeta,
      argsSummary,
      queryMeta,
      queryTables,
      traceId,
      argsBeforeRewrite,
      requestPinnedCaliber,
      sourceSelection: sourceSelectionForAv,
      forcedFilters: forcedFiltersForAv,
      rowPolicyScopedReadSource,
      circuitPermit: circuitAttempt.permit,
      readSourceBundle,
      recordAuditEntry: recordRequestAudit
    });
    if (hiveHandled) {
      releaseGovernanceBind();
      return;
    }
  }

  // REQ-0183: plan against activated bytes, then check every final field.
  if (rpcMethod === "tools/call" && toolName === "lucy_query") {
    const prepared = await planLucyDetailQuery(toolArgs, {
      userFilters: originalUserFilters,
      forcedFilters: forcedFiltersForAv as ForcedFiltersPayload | undefined
    });
    if (prepared.denyReason) {
      const data = prepared.detailReason
        ? await detailFailureData(identity, argsBeforeRewrite ?? toolArgs, prepared.detailReason, traceId)
        : undefined;
      const audit = prepared.detailReason === "detail_grain_internal_error"
        ? { reason: "detail_grain_internal_error", detail: prepared.auditDetail }
        : prepared.auditDetail
          ? { reason: prepared.denyReason, detail: prepared.auditDetail }
          : undefined;
      const traceDetailExecution = prepared.denyReason === "field_exposure_unavailable"
        ? buildFieldExposureRejectionDetailExecution({
            stage: "planning",
            detailReason: prepared.detailReason
          })
        : undefined;
      releaseGovernanceBind();
      await respondInvalidArguments(prepared.denyReason, prepared.hint, data, audit, traceDetailExecution);
      return;
    }
    toolArgs = prepared.args;
    setAuditExecArgs(toolArgs);
    detailQueryAdaptation = prepared.adaptation;
    detailExecutionView = prepared.view;
  }

  let outboundBody = body;
  if (rpcMethod === "tools/call" && parsedRpc && toolName) {
    // REQ-0218 D5：分流后 forwarded tools/call 一律用执行参数重建上游 body，
    // 避免原始 `question` / `followUp` 随未改写的 body 到达上游。
    let upstreamTool = toolName;
    let upstreamArgs = toolArgs && typeof toolArgs === "object" && !Array.isArray(toolArgs)
      ? toolArgs as Record<string, unknown>
      : {};
    if (toolName === "lucy_read_source") {
      upstreamTool = "sl_read_source";
      upstreamArgs = lucyReadSourceUpstreamArgs(toolArgs);
      const rawConn = typeof upstreamArgs.connectionId === "string" ? upstreamArgs.connectionId.trim() : "";
      const rawSource = typeof upstreamArgs.sourceName === "string" ? upstreamArgs.sourceName.trim() : "";
      if (rawConn && rawSource) {
        const sourceMap = await committedSourceMap().catch(() => null);
        if (sourceMap && !sourceMap.compileError) {
          const direct = await resolveCanonicalSourceKey(rawConn, rawSource, { sourceMap }).catch(() => null);
          if (direct?.sourceName) {
            upstreamArgs = { ...upstreamArgs, sourceName: direct.sourceName };
          } else {
            const parts = rawSource.split(".");
            if (parts.length === 2 && parts[0] && parts[1]) {
              const short = await resolveCanonicalSourceKey(rawConn, parts[1], { sourceMap }).catch(() => null);
              if (short && short.schema.toLowerCase() === parts[0].toLowerCase()) {
                upstreamArgs = { ...upstreamArgs, sourceName: short.sourceName };
              }
            }
          }
        }
      }
    } else if (toolName === "lucy_query") {
      upstreamTool = "sl_query";
      upstreamArgs = lucyQueryUpstreamArgs(toolArgs, identity.workloadClass);
      if (boundGovernanceMaterializationId && boundGovernanceSourceName) {
        if (!assertTopLevelSnapshotConjunct(
          upstreamArgs,
          boundGovernanceSourceName,
          boundGovernanceMaterializationId
        )) {
          releaseGovernanceBind();
          await respondOpsGovernanceError(
            OPS_EVIDENCE_GOVERNANCE_UNREADY,
            "governance",
            `${OPS_EVIDENCE_GOVERNANCE_UNREADY}:snapshot_conjunct_missing`
          );
          return;
        }
      } else if (pendingOpsGovernance) {
        releaseGovernanceBind();
        await respondOpsGovernanceError(
          OPS_EVIDENCE_GOVERNANCE_UNREADY,
          "governance",
          `${OPS_EVIDENCE_GOVERNANCE_UNREADY}:bind_missing`
        );
        return;
      }
    } else if (toolName === "wiki_search") {
      upstreamArgs = wikiSearchUpstreamArgs(toolArgs);
    }
    outboundBody = rewriteToolCall(parsedRpc, upstreamTool, upstreamArgs);
  }

  // `initialize`, `tools/list` and `tools/call` responses are all buffered before
  // being rewritten, so they are read here once and passed down. Only these paths
  // can recover a refused upstream session (a piped response cannot be retried).
  // P1-37 U3a：`ping` 也走带恢复的缓冲路径（失效会话上 ping 同样得到 404）。
  const bufferedUpstream = rpcMethod === "initialize" || rpcMethod === "tools/list" || rpcMethod === "tools/call" || rpcMethod === "ping";
  // Strat-B DRAIN：KTX 上游语义 tools/call 计入在途，供 beginAdmissionDrain 有界排空。
  const trackKtxUpstream =
    rpcMethod === "tools/call" &&
    typeof toolName === "string" &&
    requestWouldHitUpstreamSemanticExecution(toolName);
  let upstream: IncomingMessage;
  let upstreamBody = "";
  let upstreamSession: UpstreamSessionState | undefined;
  // G1-02：initialize 的动态指引与上游握手并行（deadline 仍自 ingress）；同 identity 合流见 decideInitializeInstructions。
  let pendingInitializeInstructions: Promise<InstructionsDecision> | null = null;
  if (
    rpcMethod === "initialize" &&
    instructionsInjectionEnabled() &&
    resolveWorkloadClass(identity.workloadClass) !== "integration"
  ) {
    pendingInitializeInstructions = decideInitializeInstructions(identity, requestMeta.lucySessionId, {
      ingressMonoMs: readWait.ingressMonoMs,
      clientSignal: readWait.signal
    });
  }
  if (detailExecutionView) {
    const viewState = await detailGrainViewIsCurrent(detailExecutionView);
    if (viewState !== "current") {
      const reason: LucyDetailGrainDenyReason = viewState === "error"
        ? "detail_grain_internal_error"
        : "definition_or_generation_unavailable";
      const audit = viewState === "error"
        ? { reason: "detail_grain_internal_error", detail: formatDetailGrainAuditDetail("execution_recheck_error") }
        : { reason: "field_exposure_unavailable", detail: formatDetailGrainAuditDetail("execution_recheck_stale") };
      releaseGovernanceBind();
      await respondInvalidArguments(
        "field_exposure_unavailable",
        hintForDetailGrainDenial(reason),
        await detailFailureData(identity, argsBeforeRewrite ?? toolArgs, reason),
        audit,
        buildFieldExposureRejectionDetailExecution({
          stage: "view",
          detailReason: reason
        })
      );
      return;
    }
  }
  try {
    if (rpcMethod === "tools/call" && toolName) {
      traceContext.timeoutDiagnostics?.setRequestFingerprint(toolName, argsBeforeRewrite ?? toolArgs);
    }
  } catch { /* fail-open */ }
  if (
    rpcMethod === "tools/call"
    && toolName === "lucy_query"
    && detailExecutionView
    && detailQueryAdaptation?.mode === "grain_row_projection"
    && isPlainRecord(argsBeforeRewrite)
  ) {
    const handled = await maybeWritePlainMysqlDetailResponse({
      toolProfile: requestToolProfile,
      identity,
      permissionSnapshotHash: queryPermissionSnapshotHash,
      admissionCurrent: () =>
        !["DRAINING", "STOPPING", "STOPPED"].includes(getProcessLifecyclePhase())
        && (readWait.budgetCurrent?.() !== false || readWait.inFlightContinuation?.() === true),
      view: detailExecutionView,
      adaptation: detailQueryAdaptation,
      requestArgs: argsBeforeRewrite,
      effectiveLimit: numericLimitForWorkload(argsBeforeRewrite.limit, identity.workloadClass),
      hasForcedPolicy: Boolean(forcedFiltersForAv),
      forcedFilters: forcedFiltersForAv as ForcedFiltersPayload | undefined,
      requestId,
      res,
      start,
      requestMeta,
      argsSummary,
      queryMeta,
      queryTables,
      traceId,
      originalUserFilters,
      argsBeforeRewrite,
      requestPinnedCaliber,
      sourceSelection: sourceSelectionForAv,
      scopeIntersectionEmpty,
      budgetTicket: activeBudgetTicket,
      budgetAutoEscape: budgetAutoEscapes.length > 0
        ? { applied: true, rounds: budgetAutoEscapes }
        : undefined,
      queryGuardWarning,
      circuitPermit: circuitAttempt.permit,
      signal: readWait.signal,
      timeoutMs: Math.min(12_000, Math.floor(
        Math.min(readWait.waitDeadlineMonoMs, readWait.budgetDeadlineMonoMs ?? Number.POSITIVE_INFINITY)
        - questionBudget.monoNow()
      ))
    });
    if (handled) {
      releaseGovernanceBind();
      return;
    }
  }
  if (trackKtxUpstream) trackUpstreamSemanticEnter();
  try {
    if (rpcMethod === "initialize") {
      // `initialize` is what establishes the session; never inject one into it.
      // 上游握手走槽位限额，避免 20 路同发 thrash（见 UPSTREAM_INITIALIZE_MAX_CONCURRENT）。
      ({ upstream, body: upstreamBody } = await withUpstreamInitializeSlot(async () => {
        const u = await withUpstreamSpan("upstream_handshake", () => forwardToKtx(req.method ?? "POST", MCP_UPSTREAM_PATH, headersWithOwnedSession(identity, req.headers), outboundBody, undefined, captureUpstreamRequest));
        const body = await readUpstreamBody(u, {
          agentId: identity.userId,
          workloadClass: resolveWorkloadClass(identity.workloadClass)
        });
        return { upstream: u, body };
      }));
    } else if (bufferedUpstream) {
      const forwarded = await forwardToKtxWithSession(
        identity,
        req.method ?? "POST",
        MCP_UPSTREAM_PATH,
        req.headers,
        outboundBody,
        captureUpstreamRequest,
        {
          toolName: typeof toolName === "string" ? toolName : undefined,
          replaySafe: typeof toolName === "string"
            ? isReplaySafeSessionTool(toolName)
            : (rpcMethod === "tools/list" || rpcMethod === "ping")
        }
      );
      upstream = forwarded.upstream;
      upstreamBody = forwarded.body;
      upstreamSession = forwarded.session;
    } else {
      upstream = await withUpstreamSpan("upstream_call", () => forwardToKtx(
        req.method ?? "POST",
        MCP_UPSTREAM_PATH,
        headersWithOwnedSession(identity, req.headers),
        outboundBody,
        resolveOutboundSession(identity, req.headers),
        captureUpstreamRequest
      ));
    }
  } catch (err) {
    if (err instanceof UpstreamBodyLimitError) {
      const reason = err.reason;
      const responseBody = renderFailureBody({
        jsonrpc: "2.0",
        id: requestId,
        result: {
          isError: true,
          content: [{ type: "text", text: `Access denied: ${reason}` }],
          data: { reason, retryable: false },
          _meta: { lucy: { reason, retryable: false } }
        }
      }, { origin: "local", reason, category: reason === "memory_pressure" ? "capacity" : "unsupported", retryable: false, traceId });
      res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(responseBody) });
      res.end(responseBody);
      if (!requestAuditWritten) {
        recordRequestAudit({
          ts: new Date().toISOString(),
          userId: identity.userId,
          client: identity.client,
          tool: toolName ?? rpcMethod ?? "unknown_method",
          argsSummary,
          ...queryMeta,
          outcome: "error",
          errorDetail: reason,
          durationMs: Date.now() - start,
          responseBytes: Buffer.byteLength(responseBody),
          requestId,
          ...requestMeta,
          ...(await auditMeta(identity, reason)),
        });
      }
      return;
    }
    if (rpcMethod === "initialize") {
      // The client gets a 200 but KTX holds no session, so anything cached for
      // this Token is stale; drop it and let the next data call re-handshake.
      clearUpstreamSession(upstreamSessionOwner(identity));
      if (pendingInitializeInstructions) {
        const coalesceKey = identity.userId;
        const sharedExisting = instructionsBuildInflightByIdentity.get(coalesceKey);
        if (sharedExisting) {
          sharedExisting.abort.abort();
          instructionsBuildInflightByIdentity.delete(coalesceKey);
        }
        void pendingInitializeInstructions.catch(() => undefined);
        pendingInitializeInstructions = null;
      }
      // P1-75 §2.2：本地协议回退走同一指引决策，只下发基础指引。
      let instructions: string | undefined;
      if (instructionsInjectionEnabled()) {
        const decision = await decideInitializeInstructions(identity, requestMeta.lucySessionId, {
          ingressMonoMs: readWait.ingressMonoMs, clientSignal: readWait.signal, protocolFallback: true
        });
        if (decision.kind === "disconnected" || decision.kind === "revoked") {
          const settled = settleInitializeWithoutInstructions(decision, res);
          recordRequestAudit({
            ts: new Date().toISOString(),
            userId: identity.userId,
            client: identity.client,
            tool: rpcMethod,
            outcome: settled.outcome,
            errorDetail: settled.errorDetail,
            durationMs: Date.now() - start,
            responseBytes: 0,
            requestId,
            ...requestMeta,
            ...(await auditMeta(identity, settled.errorDetail)),
            skillAction: "discover"
          });
          return;
        }
        instructions = await instructionsForSession(identity, requestMeta.lucySessionId, decision.text, requestToolProfile);
      }
      currentTrace()?.mark("local_handler", { status: "ok", attrs: { handler: "initialize_fallback" } });
      const payload = localInitializePayload(requestId, instructions);
      const responseBody = JSON.stringify(payload);
      res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(responseBody) });
      res.end(responseBody);
      recordRequestAudit({
        ts: new Date().toISOString(),
        userId: identity.userId,
        client: identity.client,
        tool: rpcMethod,
        outcome: "ok",
        errorDetail: formatAuditErrorWithExternal("upstream_unavailable", err instanceof Error ? err.message : String(err)),
        durationMs: Date.now() - start,
        responseBytes: Buffer.byteLength(responseBody),
        requestId,
        ...requestMeta,
        ...(await auditMeta(identity, "local_initialize_fallback")),
        skillAction: "discover"
      });
      return;
    }
    if (rpcMethod === "tools/list") {
      // Spec 178 / T1 — compile failure takes priority over the local fallback;
      // never serve `tools: []` for a failed identity.
      const compiled = await effectivePermissions(identity).catch(() => null);
      if (compiled && !compiled.ok && isToolsListCompileDenialReason(compiled.reason)) {
        const envelope = compileDeniedToolsListEnvelope(requestId, compiled.reason);
        const responseBytes = Buffer.byteLength(envelope.body);
        res.writeHead(envelope.statusCode, { "content-type": "application/json", "content-length": responseBytes });
        res.end(envelope.body);
        const compilerReason = formatIdentityCompilerReason(compiled.diagnostic);
        recordRequestAudit({
          ts: new Date().toISOString(),
          userId: identity.userId,
          client: identity.client,
          tool: rpcMethod,
          outcome: "denied",
          errorDetail: compiled.reason,
          durationMs: Date.now() - start,
          responseBytes,
          requestId,
          ...requestMeta,
          ...(await auditMeta(identity, compiled.reason, compilerReason ? { compilerReason } : undefined)),
        });
        return;
      }
      const payload = await localToolsListPayload(
        identity,
        requestId,
        requestMeta.lucySessionId,
        explicitTurnId ?? requestMeta.lucyTurnId,
        requestToolProfile
      );
      const responseBody = JSON.stringify(payload);
      res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(responseBody) });
      res.end(responseBody);
      recordRequestAudit({
        ts: new Date().toISOString(),
        userId: identity.userId,
        client: identity.client,
        tool: rpcMethod,
        outcome: "ok",
        errorDetail: formatAuditErrorWithExternal("upstream_unavailable", err instanceof Error ? err.message : String(err)),
        durationMs: Date.now() - start,
        responseBytes: Buffer.byteLength(responseBody),
        requestId,
        ...requestMeta,
        ...(await auditMeta(identity, "local_tools_list_fallback")),
      });
      return;
    }

    if (rpcMethod === "tools/call" && toolName === "wiki_search") {
      const { query, limit } = wikiQueryFromArgs(toolArgs);
      const results = query ? await searchAccessibleWikiPages(identity, query, limit) : [];
      // REQ-0219 §2.1 — err.message 外部文本替换。
      await respondLocalWikiSearch(query, limit, results, formatAuditErrorWithExternal("upstream_unavailable", err instanceof Error ? err.message : String(err)));
      return;
    }
    if (rpcMethod === "tools/call") {
      const draining = readWait.waited && ["DRAINING", "STOPPING", "STOPPED"].includes(getProcessLifecyclePhase());
      const reason = draining ? SERVICE_DRAINING : upstreamFailureReason(err);
      // REQ-0208 SC-05 — fetch 超时／连接中断（无 HTTP 5xx 响应）同样要计入连接
      // 熔断；否则连续 aborted／timeout 永远不会打开 `source_circuit_open`。
      if (
        !draining && !readWait.signal.aborted && !res.destroyed
        && !(err instanceof AuthorizationRevokedError)
      ) {
        if (isConnectionCircuitFailure({ reason, transportError: err })) circuitAttempt.permit?.complete(true);
      }
      let responseBody = draining
        ? ""
        : JSON.stringify(rpcErrorResponse(requestId, "KTX upstream unavailable", upstreamFailureReason(err)));
      const recovery = !draining && toolName === "lucy_query" && !(err instanceof AuthorizationRevokedError)
        ? recoveryForDispatchFailure({ requestSent: wasUpstreamRequestSent(), traceId })
        : undefined;
      try {
        const diag = traceContext.timeoutDiagnostics;
        if (diag) {
          if (draining) {
            diag.recordTrigger({ kind: "drain_abort", originLayer: "mcp_gateway", proven: true, detail: SERVICE_DRAINING, trustedDetail: true });
          }
          if (recovery?.executionStatus === "not_executed") {
            diag.recordDatabaseOutcome({ status: "not_executed", proven: true, evidence_source: "local_pre_dispatch", reason });
          }
          diag.recordObservedError({
            category: reason.includes("timeout") ? "timeout" : "upstream_unavailable",
            originLayer: draining ? "mcp_gateway" : "unknown",
            code: reason,
            rawSource: draining ? "local_timer" : "upstream_http",
            externalMessage: err instanceof Error ? err.message : String(err)
          });
        }
      } catch { /* fail-open */ }
      let responseBytes: number;
      if (draining) {
        const sent = sendUnavailableWithRetryAfter(res, { code: SERVICE_DRAINING, message: SERVICE_DRAINING_MESSAGE });
        noteReload503Rejection();
        responseBytes = sent.responseBytes;
      } else {
        if (recovery) responseBody = withRecovery(responseBody, recovery);
        responseBytes = Buffer.byteLength(responseBody);
        res.writeHead(200, { "content-type": "application/json", "content-length": responseBytes });
        res.end(responseBody);
      }

      let sourceRefs: SourceRef[] = [];
      try {
        sourceRefs = toolName ? await extractSourceRefs(toolName, toolArgs) : [];
      } catch {
        // Source attribution is best-effort on upstream failure.
      }
      const structuredTables = sourceRefs.map((ref) => ref.physicalTable);
      const tables = [...new Set([...structuredTables, ...queryTables])];
      recordRequestAudit({
        ts: new Date().toISOString(),
        userId: identity.userId,
        client: identity.client,
        tool: toolName ?? "tools/call",
        tables: tables.length > 0 ? tables : undefined,
        argsSummary,
        ...queryMeta,
        outcome: "error",
        ...(recovery && { executionEvidence: executionEvidenceFromObservation({
          authorizationAllowed: true, notExecuted: recovery.executionStatus === "not_executed"
        }) }),
        ...(draining ? { decisionReason: SERVICE_DRAINING } : {}),
        // REQ-0219 §2.1 — err.message 为网络库文本，属外部文本，替换为受控占位。
        errorDetail: formatAuditErrorWithExternal(reason, err instanceof Error ? err.message : String(err)),
        durationMs: Date.now() - start,
        responseBytes,
        requestId,
        traceId,
        ...requestMeta,
        ...(await auditMeta(identity, reason)),
      }, sourceRefs);
      recordMcpTraceForTool({
        traceId,
        identity,
        toolName: toolName ?? "tools/call",
        status: "error",
        startedAt: new Date(start).toISOString(),
        turnId: requestMeta.lucyTurnId ?? null,
        sessionId: requestMeta.lucySessionId ?? null,
        requestId,
        argsSummary,
        allowed: true,
        reason,
        policySource: "other"
      });
      return;
    }
    throw err;
  } finally {
    if (trackKtxUpstream) trackUpstreamSemanticLeave();
    // REQ-0230：上游 SQLite 读取完成即释放绑定；close 路径幂等。
    releaseGovernanceBind();
  }

  // Classify the complete, original upstream response exactly once. JSON-RPC
  // and tool error envelopes (JSON or SSE) can carry a timeout even under HTTP
  // 200; successful data containing those words must not trip the circuit.
  const circuitPayload = decodeUpstreamPayload(upstreamBody, String(upstream.headers["content-type"] ?? ""), requestId);
  circuitAttempt.permit?.complete(isConnectionCircuitFailure({
    upstreamStatus: upstream.statusCode,
    payload: circuitPayload,
    ...(circuitPayload === undefined && (upstream.statusCode ?? 200) >= 400 ? { detail: upstreamBody } : {})
  }));

  if (upstreamSession?.recovered) {
    console.warn(`[lucy-proxy] re-established KTX upstream session user=${identity.userId} tool=${toolName ?? rpcMethod}`);
  }
  if (upstreamSession?.recoveryFailed) {
    console.error(`[lucy-proxy] KTX upstream session recovery failed user=${identity.userId} tool=${toolName ?? rpcMethod}`);
  }

  if (rpcMethod === "initialize") {
    const responseSessionId = normalizeHeader(upstream.headers["mcp-session-id"]);
    // Hold the session KTX just created, so a client that does not retain
    // `Mcp-Session-Id` still reaches KTX-bound tools on its next call.
    if (responseSessionId && (upstream.statusCode ?? 200) < 400) {
      setUpstreamSession(upstreamSessionOwner(identity), responseSessionId);
    }
    if (responseSessionId) {
      requestMeta.lucySessionId = responseSessionId;
      bindSessionToolProfile(responseSessionId, requestToolProfile);
    }
    if (initializeContextBlocksVersion === 1 && responseSessionId) {
      setSessionContextBlocks(responseSessionId, initializeContextBlocksVersion);
    }
    if (responseSessionId && initializeClientInfo) {
      setSessionClient(
        responseSessionId,
        identity.userId,
        identity.tokenLabel,
        initializeClientInfo.name,
        initializeClientInfo.version
      );
    }
  }

  if (rpcMethod === "initialize" && instructionsInjectionEnabled()) {
    // REQ-0119 OQ-7／SC-13：integration 走进程内静态极简指引，不进 decideInitializeInstructions、不占 instructionsWork 槽。
    const integrationStatic =
      resolveWorkloadClass(identity.workloadClass) === "integration";
    let decision: InstructionsDecision;
    if (integrationStatic) {
      await loadDataQaInstructions();
      const integrationBarrier = currentBarrierHandle();
      // REQ-0179: never emit an identity snapshot after revocation during the handshake.
      decision = integrationBarrier && !integrationBarrier.isCurrent()
        ? { kind: "revoked" }
        : {
            kind: "basic",
            text: buildBasicInstructions(),
            reason: "protocol_fallback"
          };
    } else {
      // P1-75 §2.2：动态指引自 ingress 起 1 秒内决策（可与上游握手并行）；到点／失败／容量满走基础指引。
      decision = await (pendingInitializeInstructions ?? decideInitializeInstructions(identity, requestMeta.lucySessionId, {
        ingressMonoMs: readWait.ingressMonoMs, clientSignal: readWait.signal
      }));
    }
    if (decision.kind === "disconnected" || decision.kind === "revoked") {
      const settled = settleInitializeWithoutInstructions(decision, res);
      recordRequestAudit({
        ts: new Date().toISOString(),
        userId: identity.userId,
        client: identity.client,
        tool: rpcMethod,
        outcome: settled.outcome,
        errorDetail: settled.errorDetail,
        durationMs: Date.now() - start,
        responseBytes: 0,
        requestId,
        ...requestMeta,
        ...(await auditMeta(identity, settled.errorDetail)),
        skillAction: "discover"
      });
      return;
    }
    const initResult = await writeInitializeResponse(
      upstream,
      upstreamBody,
      res,
      requestId,
      (await instructionsForSession(identity, requestMeta.lucySessionId, decision.text, requestToolProfile)) ?? decision.text
    );
    recordRequestAudit({
      ts: new Date().toISOString(),
      userId: identity.userId,
      client: identity.client,
      tool: rpcMethod,
      outcome: "ok",
      // initialize：上游握手响应已真实读取并写出。
      // 执行成功是观测到的事实，不是由 outcome 反推的结论。
      executionEvidence: executionEvidenceFromObservation({
        executed: true,
        authorizationAllowed: true
      }),
      errorDetail: initResult.injectionFailed
        ? initResult.errorDetail
        : decision.kind === "basic"
          ? (integrationStatic ? "instructions_basic:integration_static" : `instructions_basic:${decision.reason}`)
          : undefined,
      durationMs: Date.now() - start,
      responseBytes: initResult.responseBytes,
      requestId,
      ...requestMeta,
      ...(await auditMeta(identity, initResult.injectionFailed ? "instructions_injection_failed" : "allowed")),
      skillAction: "discover"
    });
    return;
  }

  if (rpcMethod === "tools/list") {
    const toolsList = await writeToolsListResponse(
      identity,
      upstream,
      upstreamBody,
      res,
      requestId,
      upstreamSession,
      requestMeta.lucySessionId,
      explicitTurnId ?? requestMeta.lucyTurnId,
      requestToolProfile
    );
    // Spec 178 / T1 — compile failure short-circuits inside writeToolsListResponse
    // (HTTP 403 + JSON-RPC -32003 already on the wire). Audit must record the
    // denial with the full machine reason and the structured diagnostic;
    // `role_ids` stays empty because permissionSnapshot is undefined on failure.
    if (toolsList.compileDenied) {
      const compiled = await effectivePermissions(identity).catch(() => null);
      const compilerReason = compiled && !compiled.ok
        ? formatIdentityCompilerReason(compiled.diagnostic)
        : undefined;
      const denialReason = compiled && !compiled.ok ? compiled.reason : (toolsList.errorDetail ?? "denied");
      recordRequestAudit({
        ts: new Date().toISOString(),
        userId: identity.userId,
        client: identity.client,
        tool: rpcMethod,
        outcome: "denied",
        errorDetail: denialReason,
        durationMs: Date.now() - start,
        responseBytes: toolsList.responseBytes,
        requestId,
        ...requestMeta,
        ...(await auditMeta(
          identity,
          denialReason,
          compilerReason ? { compilerReason } : undefined
        )),
      });
      return;
    }
    // Spec 177 — successful compile: the structured diagnostic still rides on
    // `compiler_reason` for admin review, never into the client body.
    const compiled = await effectivePermissions(identity).catch(() => null);
    const compilerReason = compiled && !compiled.ok
      ? formatIdentityCompilerReason(compiled.diagnostic)
      : undefined;
    recordRequestAudit({
      ts: new Date().toISOString(),
      userId: identity.userId,
      client: identity.client,
      tool: rpcMethod,
      outcome: toolsList.upstreamFailure ? "error" : "ok",
      errorDetail: toolsList.errorDetail,
      durationMs: Date.now() - start,
      responseBytes: toolsList.responseBytes,
      requestId,
      ...requestMeta,
      ...(await auditMeta(
        identity,
        withUpstreamSessionNote(
          toolsList.upstreamFailure ?? (toolsList.filterFailed ? "tools_list_filter_failed" : "allowed"),
          upstreamSession
        ),
        compilerReason ? { compilerReason } : undefined
      )),
    });
    return;
  }

  if (rpcMethod === "tools/call" && toolName === "wiki_search") {
    const originalBody = upstreamBody;
    const contentType = String(upstream.headers["content-type"] ?? "");
    const wikiUpstreamFailure = classifyUpstreamFailure(upstream.statusCode, contentType, originalBody, requestId, upstreamSession);
    if (wikiUpstreamFailure) {
      await writeUpstreamFailureResponse(wikiUpstreamFailure, {
        identity,
        upstream,
        res,
        requestId,
        toolName,
        start,
        requestMeta,
        argsSummary,
        queryMeta,
        tables: queryTables,
        sourceRefs: [],
        traceId,
        executionArgs: canonicalExecutionArgsRecord(toolArgs)
      });
      return;
    }
    let body = originalBody;
    let filterFailed: string | undefined;
    let filteredCount = 0;
    let forceJson = false;

    try {
      if (contentType.includes("text/event-stream")) {
        const payload = decodeSseMessage(originalBody, requestId);
        if (!payload) throw new Error("missing SSE data frame");
        const filtered = await filterWikiSearchPayload(identity, payload);
        if (filtered.failed) {
          filterFailed = filtered.failed;
          body = JSON.stringify(rpcErrorResponse(requestId, "wiki_search filtering failed", filtered.failed));
        } else {
          filteredCount = filtered.filtered;
          body = JSON.stringify(ensureJsonRpcEnvelope(filtered.payload, requestId));
        }
        forceJson = true;
      } else if (contentType.includes("application/json")) {
        const filtered = await filterWikiSearchPayload(identity, JSON.parse(originalBody));
        if (filtered.failed) {
          filterFailed = filtered.failed;
          body = JSON.stringify(rpcErrorResponse(requestId, "wiki_search filtering failed", filtered.failed));
          forceJson = true;
        } else {
          filteredCount = filtered.filtered;
          body = JSON.stringify(ensureJsonRpcEnvelope(filtered.payload, requestId));
          forceJson = true;
        }
      } else {
        filterFailed = `wiki_search_filter_failed:unsupported_content_type:${contentType || "<missing>"}`;
        body = JSON.stringify(rpcErrorResponse(requestId, "wiki_search filtering failed", filterFailed));
        forceJson = true;
      }
    } catch (err) {
      // REQ-0219 §2.1 — err.message 可能含外部内容，替换为受控占位。
      filterFailed = formatAuditErrorWithExternal("wiki_search_filter_failed", err instanceof Error ? err.message : String(err));
      body = JSON.stringify(rpcErrorResponse(requestId, "wiki_search filtering failed", "wiki_search_filter_failed"));
      forceJson = true;
    }

    // Preserve upstream search and ACL filtering. A canonical keyword fallback
    // fills a successful empty index result; it never masks upstream/filter errors.
    if (!filterFailed && wikiSearchPayloadIsEmpty(JSON.parse(body))) {
      const { query, limit } = wikiQueryFromArgs(toolArgs);
      const results = query ? await searchAccessibleWikiPages(identity, query, limit) : [];
      if (results.length > 0) {
        await respondLocalWikiSearch(query, limit, results);
        return;
      }
    }

    const finalized = finalizeDecodedFailure(body, filterFailed
      ? { origin: "local", reason: "wiki_search_filter_failed", category: "governance" }
      : { origin: "upstream" }, undefined, undefined, false, (upstream.statusCode ?? 200) >= 400);
    if (finalized !== body) { body = finalized; forceJson = true; }

    const headers = forceJson ? bufferedJsonHeaders(upstream) : passthroughBodyHeaders(upstream);
    const responseBytes = Buffer.byteLength(body);
    headers["content-length"] = responseBytes;
    res.writeHead(upstream.statusCode ?? 200, headers);
    res.end(body);
    recordRequestAudit({
      ts: new Date().toISOString(),
      userId: identity.userId,
      client: identity.client,
      tool: toolName,
      argsSummary,
      ...queryMeta,
      outcome: filterFailed ? "error" : "ok",
      errorDetail: filterFailed,
      durationMs: Date.now() - start,
      responseBytes,
      requestId,
      ...requestMeta,
      ...(await auditMeta(identity, withUpstreamSessionNote(
        filterFailed ? "wiki_search_filter_failed" : filteredCount > 0 ? `wiki_filtered:${filteredCount}` : "allowed",
        upstreamSession
      ))),
    });
    recordMcpTraceForTool({
      traceId,
      identity,
      toolName,
      status: filterFailed ? "error" : "ok",
      startedAt: new Date(start).toISOString(),
      turnId: requestMeta.lucyTurnId ?? null,
      sessionId: requestMeta.lucySessionId ?? null,
      requestId,
      argsSummary,
      allowed: !filterFailed,
      reason: withUpstreamSessionNote(
        filterFailed ?? (filteredCount > 0 ? `wiki_filtered:${filteredCount}` : "allowed"),
        upstreamSession
      ),
      policySource: "wiki_acl"
    });
    return;
  }

  let publishedDetailFeedback: InquiryFeedbackContext | undefined;
  if (rpcMethod === "tools/call" && toolName === "lucy_query" && upstream.statusCode === 200) {
    const fallback = await readPublishedDorisDetail({ identity, view: detailExecutionView, adaptation: detailQueryAdaptation,
      args: toolArgs, forced: forcedFiltersForAv as ForcedFiltersPayload | undefined, body: upstreamBody,
      contentType: String(upstream.headers["content-type"] ?? ""), requestId });
    if (fallback) {
      upstreamBody = fallback; upstream.headers["content-type"] = "application/json";
      publishedDetailFeedback = { origin: "local", reason: "raw_detail_execution_unavailable", category: "availability", traceId };
    }
  }

  if (rpcMethod === "tools/call" && (toolName === "lucy_query" || toolName === "lucy_read_source")) {
    // REQ-0208 SC-01 — resolve the guard config for `lucy_read_source` so the
    // response can expose `queryGuard` before an agent composes a query.
    let queryGuardConfig: QueryGuardConfig | undefined;
    if (toolName === "lucy_read_source") {
      const argsRecord =
        toolArgs && typeof toolArgs === "object" && !Array.isArray(toolArgs)
          ? (toolArgs as Record<string, unknown>)
          : {};
      const connId = typeof argsRecord.connectionId === "string" ? argsRecord.connectionId.trim() : "";
      const srcName = typeof argsRecord.sourceName === "string" ? argsRecord.sourceName.trim() : "";
      if (connId && srcName) {
        queryGuardConfig =
          (await resolveQueryGuardForSource(await resolveProjectRoot(), connId, srcName).catch(
            () => null
          )) ?? undefined;
      }
    }
    await writeLucySemanticResponse(
      identity,
      upstream,
      upstreamBody,
      res,
      requestId,
      toolName,
      toolArgs,
      start,
      requestMeta,
      argsSummary,
      queryMeta,
      queryTables,
      traceId,
      upstreamSession,
      {
        toolProfile: requestToolProfile,
        scopeIntersectionEmpty,
        originalUserFilters,
        argsBeforeRewrite,
        requestPinnedCaliber,
        sourceSelection: sourceSelectionForAv,
        forcedFilters: forcedFiltersForAv,
        rowPolicyScopedReadSource,
        detailAdaptation: detailQueryAdaptation,
        budgetTicket: activeBudgetTicket,
        budgetAutoEscape: budgetAutoEscapes.length > 0
          ? { applied: true, rounds: budgetAutoEscapes }
          : undefined,
        queryGuardWarning,
        queryGuardConfig,
        connectionId: guardConnectionIdForCircuit,
        failureFeedback: publishedDetailFeedback,
        readSourceBundle,
        contextTask: requestContextTask
      }
    );
    return;
  }

  // For tool calls: normalize finite SSE to JSON (Streamable HTTP clients such as
  // Cursor / Claude Code hang on Content-Length + keep-alive SSE).
  // Non-SSE JSON still passes through with original headers.
  if (rpcMethod === "tools/call") {
    const responseBody = Buffer.from(upstreamBody);
    const contentType = String(upstream.headers["content-type"] ?? "");
    let sourceRefs: SourceRef[] = [];
    let tables: string[] | undefined;
    if (toolName) {
      try {
        const extracted = await extractTables(toolName, toolArgs);
        const merged = new Set([...extracted, ...queryTables]);
        if (merged.size > 0) tables = [...merged];
      } catch {
        // don't fail the request
      }
      if (!tables && queryTables.length > 0) tables = queryTables;
      try {
        const structuredRefs = await extractSourceRefs(toolName, toolArgs);
        const coveredTables = new Set(structuredRefs.map((ref) => ref.physicalTable));
        const fallbackTables = queryTables.filter((table) => !coveredTables.has(table));
        const fallbackRefs = fallbackTables.length > 0 ? await resolveSourceRefsForTables(fallbackTables) : [];
        sourceRefs = [...structuredRefs, ...fallbackRefs];
      } catch {
        // source normalization is best-effort; never block the response
      }
    }
    const callUpstreamFailure = classifyUpstreamFailure(upstream.statusCode, contentType, upstreamBody, requestId, upstreamSession);
    if (callUpstreamFailure) {
      await writeUpstreamFailureResponse(callUpstreamFailure, {
        identity,
        upstream,
        res,
        requestId,
        toolName: toolName ?? "tools/call",
        start,
        requestMeta,
        argsSummary,
        queryMeta,
        tables: tables ?? queryTables,
        sourceRefs,
        traceId,
        executionArgs: canonicalExecutionArgsRecord(toolArgs)
      });
      return;
    }

    let outBody = responseBody;
    let headers: Record<string, string | string[] | number>;
    let forceJson = false;

    if (contentType.includes("text/event-stream")) {
      try {
        const payload = decodeSseMessage(responseBody.toString(), requestId);
        if (!payload) throw new Error("missing SSE data frame");
        outBody = Buffer.from(JSON.stringify(ensureJsonRpcEnvelope(payload, requestId)));
        forceJson = true;
      } catch {
        // Keep original body if we cannot decode; still prefer JSON headers when
        // we successfully rewrite below. On decode failure, pass through as-is.
        forceJson = false;
      }
    }

    // REQ-0259 —— 只有失败的上游内容才按不可信来源投影（成功内容原样透传）。
    // 投影后的字节才是最终发送字节，随后重算 UTF-8 content-length。
    if (forceJson || contentType.includes("application/json")) {
      const projected = projectUpstreamToolFailure(outBody.toString(), requestId, (upstream.statusCode ?? 200) >= 400);
      if (projected !== undefined) outBody = Buffer.from(projected);
    }

    if (forceJson) {
      headers = bufferedJsonHeaders(upstream);
    } else {
      headers = {};
      for (const [k, v] of Object.entries(upstream.headers)) {
        if (v !== undefined) headers[k] = v;
      }
    }
    // Full body is buffered; never emit Content-Length together with chunked TE.
    delete headers["transfer-encoding"];
    if (forceJson) delete headers["connection"];
    headers["content-length"] = outBody.byteLength;
    res.writeHead(upstream.statusCode ?? 200, headers);
    res.end(outBody);

    const callUpstreamStatus = upstream.statusCode ?? 200;
    let outcome: "ok" | "error" = callUpstreamStatus >= 400 ? "error" : "ok";
    let errorDetail: string | undefined = callUpstreamStatus >= 400
      ? `upstream_status=${callUpstreamStatus}`
      : undefined;
    try {
      const sniffType = forceJson ? "application/json" : contentType;
      if (sniffType.includes("application/json")) {
        const parsed = JSON.parse(outBody.toString()) as Record<string, unknown>;
        if (parsed.error || (parsed.result as Record<string, unknown> | undefined)?.isError) {
          outcome = "error";
          // REQ-0219 §2.1 — parsedDetail 为上游错误体，属外部文本，替换为受控占位。
          const rawDetail = JSON.stringify(parsed.error ?? (parsed.result as Record<string, unknown>)?.content);
          const externalPlaceholder = formatExternalAuditText(rawDetail);
          errorDetail = errorDetail ? `${errorDetail};${externalPlaceholder}` : externalPlaceholder;
        }
      }
    } catch {
      // best-effort sniff; don't fail the request
    }

    const responseMeta = responseAuditMeta(responseBody, upstream.headers["content-type"]);
    recordRequestAudit({
      ts: new Date().toISOString(),
      userId: identity.userId,
      client: identity.client,
      tool: toolName ?? "tools/call",
      tables,
      argsSummary,
      ...queryMeta,
      outcome,
      errorDetail,
      // 上游响应已真实读取并 sniff 解析（上面的 JSON.parse 已判定 outcome），
      // 因此登记的是观测到的事实，不是由 outcome 反推的结论。
      executionEvidence: executionEvidenceFromObservation(
        outcome === "ok"
          ? { executed: true, authorizationAllowed: true }
          : { failed: true, authorizationAllowed: true }
      ),
      durationMs: Date.now() - start,
      ...responseMeta,
      requestId,
      ...requestMeta,
      ...(await auditMeta(identity, withUpstreamSessionNote(outcome === "ok" ? "allowed" : "upstream_error", upstreamSession))),
    }, sourceRefs);
    recordMcpTraceForTool({
      traceId,
      identity,
      toolName: toolName ?? "tools/call",
      status: outcome,
      startedAt: new Date(start).toISOString(),
      turnId: requestMeta.lucyTurnId ?? null,
      sessionId: requestMeta.lucySessionId ?? null,
      requestId,
      argsSummary,
      allowed: true,
      reason: withUpstreamSessionNote(outcome === "ok" ? "allowed" : "upstream_error", upstreamSession),
      resultSnapshot: resultSnapshotFromAuditMeta(responseMeta),
      sourceRefs: sourceRefs.length > 0 ? sourceRefs : null
    });
  } else {
    // REQ-0218 T08 — streamed responses may trip the SC-06 meter after headers
    // are sent. Settle exactly one audit row, including the body-limit error.
    let streamAuditSettled = false;
    const settleStreamAudit = (bodyLimitError?: UpstreamBodyLimitError): void => {
      const method = rpcMethod;
      if (!method || streamAuditSettled) return;
      streamAuditSettled = true;
      const statusCode = upstream.statusCode ?? 200;
      const reason = bodyLimitError?.reason
        ?? (statusCode >= 400 ? "upstream_error" : "allowed");
      // A socket close can run outside the request AsyncLocalStorage scope.
      // Re-enter the owner context before resolving metadata and claiming its row.
      void runWithTrace(traceContext, async () => {
        const meta = await auditMeta(identity, reason);
        recordRequestAudit({
          ts: new Date().toISOString(),
          userId: identity.userId,
          client: identity.client,
          tool: method,
          outcome: bodyLimitError || statusCode >= 400 ? "error" : "ok",
          errorDetail: bodyLimitError?.reason
            ?? (statusCode >= 400 ? `upstream_status=${statusCode}` : undefined),
          durationMs: Date.now() - start,
          requestId,
          ...requestMeta,
          ...meta
        });
      }).catch((err) => {
        console.error("[lucy-proxy] failed to build stream audit meta", err);
      });
    };
    if (bufferedUpstream) {
      // Body was already consumed for session handling (e.g. `initialize` with
      // instructions injection disabled); replay it instead of piping an empty
      // stream.
      const headers = passthroughBodyHeaders(upstream);
      headers["content-length"] = Buffer.byteLength(upstreamBody);
      res.writeHead(upstream.statusCode ?? 200, headers);
      res.end(upstreamBody);
    } else {
      pipeResponse(upstream, res, {
        toolName: typeof toolName === "string" ? toolName : undefined,
        agentId: identity.userId,
        workloadClass: resolveWorkloadClass(identity.workloadClass),
        onBodyLimit: settleStreamAudit
      });
    }
    if (rpcMethod) {
      if (res.writableFinished) {
        settleStreamAudit();
      } else {
        onResponseCleanup(res, () => settleStreamAudit());
      }
    }
  }
}

// REQ-0319 SC-05. Only GET handshakes reach this helper, after the durable
// response gate is installed. No session id in the response, no request replay.
function writeExpiredGet(res: ServerResponse): void {
  const body = JSON.stringify(buildMcpSessionExpiredPayload());
  res.writeHead(404, {
    "content-type": "application/json", "cache-control": "no-store",
    "content-length": Buffer.byteLength(body)
  });
  res.end(body);
}

async function handleGetNotFound(upstream: IncomingMessage, res: ServerResponse, identity: Identity): Promise<void> {
  const type = normalizeHeader(upstream.headers["content-type"])?.split(";", 1)[0].trim().toLowerCase();
  const opts = { agentId: identity.userId, workloadClass: resolveWorkloadClass(identity.workloadClass) };
  if (upstream.headers["content-encoding"] || (type && type !== "text/plain" && type !== "application/json")) {
    pipeResponse(upstream, res, opts);
    return;
  }
  // A buffered writeHead starts the finite response deadline. Only the
  // installed gate may settle the operation, including timeout and close.
  res.writeHead(404, passthroughBodyHeaders(upstream));
  onResponseCleanup(res, () => upstream.destroy());
  let body: string;
  try {
    body = await readUpstreamBody(upstream, opts);
  } catch {
    if (!res.destroyed && !res.writableEnded && !res.headersSent) {
      res.writeHead(502, { "content-type": "application/json", "cache-control": "no-store" });
      res.end(JSON.stringify({ error: { code: "upstream_unavailable" } }));
    }
    return;
  }
  if (isSessionExpiredResponse(404, body)) return writeExpiredGet(res);
  res.end(body);
}

async function handlePassthrough(req: IncomingMessage, res: ServerResponse, admitted: AdmittedRequest): Promise<void> {
  const { identity } = admitted;
  const start = Date.now();
  const capture: AuditCapture = { attempts: [], assetRefs: [], observed: {} };
  const heldSession = resolveOutboundSession(identity, req.headers);
  // After process loss there may be no usable session left. Preserve the
  // owner's default when present and leave headerless discovery alone.
  if (req.method === "GET" && !heldSession && normalizeHeader(req.headers["mcp-session-id"])) {
    writeExpiredGet(res);
    recordAudit({
      ts: new Date().toISOString(), userId: identity.userId, client: identity.client,
      tool: "GET", outcome: "error", errorDetail: MCP_SESSION_EXPIRED, durationMs: Date.now() - start,
      requestId: "", operationId: admitted.ingress?.operationId, ingressEventId: admitted.ingress?.ingressEventId,
      endpointId: admitted.ingress?.endpointId, attemptId: admitted.ingress?.attemptId, ingressKind: "stream"
    });
    return;
  }
  // `DELETE /mcp` terminates the MCP session; a cached id would otherwise be
  // replayed on the next data call against a session KTX has already dropped.
  // Only a session this Token holds can be terminated here.
  if (heldSession && req.method === "DELETE") clearUpstreamSession(upstreamSessionOwner(identity), heldSession);
  let upstream: IncomingMessage;
  try {
    upstream = await forwardToKtx(
      req.method ?? "GET",
      MCP_UPSTREAM_PATH,
      headersWithOwnedSession(identity, req.headers),
      undefined,
      heldSession,
      undefined,
      { capture }
    );
  } catch (err) {
    // REQ-0219 A2b: let the outer error path persist the pre-send failure attempt.
    if (err && typeof err === "object") {
      (err as { [AUDIT_CAPTURE_ERROR_KEY]?: AuditCapture })[AUDIT_CAPTURE_ERROR_KEY] = capture;
    }
    throw err;
  }
  if (req.method === "GET" && heldSession && upstream.statusCode === 404) {
    await handleGetNotFound(upstream, res, identity);
  } else {
    pipeResponse(upstream, res, {
      agentId: identity.userId,
      workloadClass: resolveWorkloadClass(identity.workloadClass)
    });
  }
  let settled = false;
  const settle = (): void => {
    if (settled) return;
    settled = true;
    const status = upstream.statusCode ?? 200;
    recordAudit({
      ts: new Date().toISOString(),
      userId: identity.userId,
      client: identity.client,
      tool: req.method ?? "GET",
      outcome: status >= 400 ? "error" : "ok",
      errorDetail: status >= 400 ? `upstream_status=${status}` : undefined,
      durationMs: Date.now() - start,
      requestId: "",
      operationId: admitted.ingress?.operationId,
      ingressEventId: admitted.ingress?.ingressEventId,
      endpointId: admitted.ingress?.endpointId,
      attemptId: admitted.ingress?.attemptId,
      ingressKind: req.method === "GET" ? "stream" : "protocol",
      attempts: capture.attempts
    });
  };
  if (res.writableFinished) settle();
  else {
    onResponseCleanup(res, settle);
  }
}

/**
 * V5 — lucy-skills passthrough.
 * Routes requests hitting `/mcp/skills*` to the lucy-skills upstream
 * (default 127.0.0.1:7881). Strips the `/mcp/skills` prefix so the upstream
 * sees a normal `/mcp` path. No KTX-specific post-processing (no
 * instructions injection, no ACL, no audit/trace write — those are
 * KTX-shaped and would produce noise for a read-only resources server).
 *
 * To be revisited: if skills need trace evidence or ACL, fold them in here.
 */
async function handleSkillsPassthrough(req: IncomingMessage, res: ServerResponse, admitted: AdmittedRequest): Promise<void> {
  const { body, identity } = admitted;
  const start = Date.now();
  const upstream = await forwardToUpstream(
    { host: LUCY_SKILLS_HOST, port: LUCY_SKILLS_PORT },
    req.method ?? "GET",
    MCP_UPSTREAM_PATH,
    req.headers,
    body.byteLength > 0 ? body : undefined,
    "lucy-skills"
  );
  pipeResponse(upstream, res, {
    toolName: "lucy_skill_read",
    agentId: identity.userId,
    workloadClass: resolveWorkloadClass(identity.workloadClass)
  });
  let settled = false;
  const settle = (): void => {
    if (settled) return;
    settled = true;
    const status = upstream.statusCode ?? 200;
    recordAudit({
      ts: new Date().toISOString(),
      userId: identity.userId,
      client: identity.client,
      tool: "lucy_skill_read",
      outcome: status >= 400 ? "error" : "ok",
      errorDetail: status >= 400 ? `upstream_status=${status}` : undefined,
      durationMs: Date.now() - start,
      requestId: "",
      operationId: admitted.ingress?.operationId,
      ingressEventId: admitted.ingress?.ingressEventId,
      endpointId: admitted.ingress?.endpointId,
      attemptId: admitted.ingress?.attemptId,
      ingressKind: "protocol"
    });
  };
  if (res.writableFinished) settle();
  else {
    onResponseCleanup(res, settle);
  }
}

function normalizeHeader(v: string | string[] | undefined): string | undefined {
  if (!v) return undefined;
  return Array.isArray(v) ? v[0] : v;
}

/** Same gate as a live lucy_query: authorize, then forward the call to KTX (or Hive). */
export async function forwardAuthorizedLucyQuery(
  identity: Identity,
  args: Record<string, unknown>,
  onRequest?: (request: ClientRequest) => void
): Promise<{ ok: true; payload: unknown } | { ok: false; reason: string }> {
  const decision = await authorizeAndRewrite(identity, "lucy_query", args);
  if (!decision.allowed) return { ok: false, reason: decision.reason ?? "acl_denied" };
  // P1-72: use the same mandatory carrier as the public MCP path. Bundled
  // KTX ignores forced_filters, so forwarding only that field would lose RLS.
  let outbound: Record<string, unknown>;
  try {
    outbound = applyLucyQueryForcedFilters(args, decision.forcedFilters);
  } catch {
    return { ok: false, reason: "row_policy_forced_filters_invalid" };
  }
  const projectRoot = await resolveProjectRoot();
  const hiveDecision = await resolveAndMaybeServeHiveTool({
    projectRoot,
    tool: "lucy_query",
    connectionId: firstConnectionIdFromArgs(outbound),
    args,
    authorize: (id) => hiveQueryAuthority(identity, id, "lucy_query", decision.forcedFilters),
    beforeExecution: () => (currentBarrierHandle()?.sendAdmission() ?? "allow") === "allow",
    maxRows: resolveQueryLimitPolicy(identity.workloadClass).maxLimit
  });
  if (hiveDecision.action === "error") {
    noteHiveTargetAttempt(undefined, "internal_route", hiveDecision.reason);
    return { ok: false, reason: hiveDecision.reason };
  }
  if (hiveDecision.action === "serve_hive") {
    const hiveResult = (hiveDecision.response as { result?: { targetStatement?: TargetStatementFact } }).result;
    noteHiveTargetAttempt(
      hiveResult?.targetStatement,
      "internal_route",
      (hiveDecision.response as { payload?: { reason?: unknown } }).payload?.reason as string | undefined
    );
    const payload = hiveBridgePayload(hiveDecision.response);
    if (payload.ok === false) {
      return { ok: false, reason: typeof payload.reason === "string" ? payload.reason : "hive_query_failed" };
    }
    return { ok: true, payload };
  }
  try {
    const held = getUpstreamSession(upstreamSessionOwner(identity));
    const sessionId = held ?? (await (async () => {
      const recovery = await handshakeUpstreamSession(identity);
      return recovery.ok ? recovery.sessionId : undefined;
    })());
    if (!sessionId) return { ok: false, reason: "execution_interrupted" };
    const body = Buffer.from(JSON.stringify({
      jsonrpc: "2.0",
      id: `lucy-offline-batch-${randomUUID()}`,
      method: "tools/call",
      params: { name: "sl_query", arguments: lucyQueryUpstreamArgs(outbound, identity.workloadClass) }
    }));
    const upstream = await forwardToKtx(
      "POST", "/mcp", { "content-type": "application/json" }, body, sessionId, onRequest,
      { via: "internal_route" }
    );
    const text = await readUpstreamBody(upstream);
    if ((upstream.statusCode ?? 200) >= 400) return { ok: false, reason: "execution_interrupted" };
    return {
      ok: true,
      payload: decodeUpstreamPayload(text, String(upstream.headers["content-type"] ?? ""), "offline-batch")
    };
  } catch {
    return { ok: false, reason: "execution_interrupted" };
  }
}

const ADMISSION_AUDIT: AdmissionAudit = {
  record: (entry) => recordAudit(entry),
  meta: auditMeta,
  correlation: correlationMeta
};

/** Method / tool name / id for the ledger; never arguments or content. */
function ledgerRequestShape(req: IncomingMessage, body: Buffer): {
  method: string;
  tool?: string;
  requestId: string | number | null;
} {
  const verb = req.method ?? "GET";
  if (body.byteLength === 0) return { method: verb, requestId: null };
  try {
    const parsed = JSON.parse(body.toString()) as {
      method?: unknown;
      id?: unknown;
      params?: { name?: unknown };
    };
    const method = typeof parsed.method === "string" ? parsed.method : verb;
    const tool = method === "tools/call" && typeof parsed.params?.name === "string" ? parsed.params.name : undefined;
    const id = typeof parsed.id === "string" || typeof parsed.id === "number" ? parsed.id : null;
    return { method, tool, requestId: id };
  } catch {
    return { method: verb, requestId: null };
  }
}

export type BuildProxyOptions = {
  /** Tests only: override buffer / wall-clock limits. Production reads tighten-only env. */
  responseCommit?: ResponseCommitConfig;
  /** Tests only: ledger with an injected store provider. */
  ledger?: ReleaseLedger;
  /** Called after an operation reaches a terminal ledger state (projection trigger). */
  onOperationSettled?: () => void;
  /** Standalone admission uses the locally confirmed policy and Bearer snapshot. */
  dataPlane?: {
    isReady: () => boolean;
    identifyBearer: IdentifyBearer;
    invokeControlPlaneTool?: (invocation: ControlToolInvocation) => Promise<OpsEnvelope>;
  };
  /** Tests only: inject a deterministic compile provider / loader / barrier and sync hooks. */
  compile?: {
    candidateCompiler?: CompileCandidateProvider;
    testHooks?: CompileTestSyncHooks;
    barrier?: CompileSendBarrier;
    loader?: CompileSnapshotLoader;
    now?: () => number;
    daemon?: import("../hive/compile-bridge.js").HiveDaemonCommand;
    spawner?: import("../hive/compile-bridge.js").HiveSpawner;
    env?: NodeJS.ProcessEnv;
  };
};

let pendingMcpCalls = 0;

/**
 * B16：构造预算持久化适配器。
 *
 * 审计模块在部分测试里被整体 mock，此时持久化导出不存在 —— 此时返回
 * `null` 表示**未装配**（降级为进程内计数），而不是在请求路径上抛错。
 */
function createBudgetPersistence(): BudgetPersistence | null {
  try {
    const load = loadBudgetState;
    const save = saveBudgetState;
    const list = listBudgetScopes;
    if (typeof load !== "function" || typeof save !== "function" || typeof list !== "function") {
      return null;
    }
    return {
      load: (scopeKey) => load(scopeKey),
      save: (scopeKey, state, idempotencyKey) => save(scopeKey, state, idempotencyKey),
      listScopes: () => list()
    };
  } catch {
    return null;
  }
}

/**
 * 宿主确认提交 HTTP（非 MCP tools/call）。
 * POST /mcp/host/source-ambiguity/confirm
 * Body: { sessionId, generation, selectedIdentity }
 * Auth: Bearer + `actorKind=person` + `x-lucy-host-attestation`；
 * 禁止 automation／未标注 actor／缺宿主头用同一 MCP Bearer 自证。
 */
async function handleSourceAmbiguityHostConfirm(
  req: IncomingMessage,
  res: ServerResponse,
  identifyBearer: IdentifyBearer
): Promise<boolean> {
  const pathname = (req.url ?? "").split("?")[0];
  if (pathname !== SOURCE_AMBIGUITY_CONFIRM_PATH && pathname !== `${SOURCE_AMBIGUITY_CONFIRM_PATH}/`) {
    return false;
  }
  if ((req.method ?? "").toUpperCase() !== "POST") {
    const body = JSON.stringify({ error: "Method not allowed" });
    res.writeHead(405, {
      "content-type": "application/json",
      "content-length": Buffer.byteLength(body),
      allow: "POST"
    });
    res.end(body);
    return true;
  }
  const sessionHeader =
    normalizeHeader(req.headers["mcp-session-id"])
    || (resolveHeaderPairOrReject400(req.headers, "X-Gateway-Session-Id", "x-lucy-session-id") ?? undefined);
  const identify = await identifyBearer(req.headers.authorization, sessionHeader);
  if (!identify.ok) {
    const body = JSON.stringify({ error: "Unauthorized" });
    res.writeHead(401, { "content-type": "application/json", "content-length": Buffer.byteLength(body) });
    res.end(body);
    return true;
  }
  const hostAttestation =
    resolveHeaderPairOrReject400(
      req.headers,
      GATEWAY_HOST_ATTESTATION_HEADER,
      LUCY_HOST_ATTESTATION_HEADER,
      { sensitive: true }
    ) ?? undefined;
  const hostAdmit = admitHostConfirmRequest({
    identity: identify.identity,
    hostAttestationHeader: hostAttestation
  });
  if (!hostAdmit.ok) {
    const body = JSON.stringify({
      error: "Forbidden",
      reason: hostAdmit.reason,
      detail: "Source confirmation requires actorKind=person and X-Gateway-Host-Attestation"
    });
    res.writeHead(403, { "content-type": "application/json", "content-length": Buffer.byteLength(body) });
    res.end(body);
    return true;
  }
  let payload: {
    sessionId?: unknown;
    generation?: unknown;
    selectedIdentity?: unknown;
  };
  try {
    const raw = await readBody(req);
    payload = JSON.parse(raw.toString("utf8")) as typeof payload;
  } catch {
    const body = JSON.stringify({ error: "Invalid JSON body" });
    res.writeHead(400, { "content-type": "application/json", "content-length": Buffer.byteLength(body) });
    res.end(body);
    return true;
  }
  const sessionId =
    typeof payload.sessionId === "string" && payload.sessionId.trim()
      ? payload.sessionId.trim()
      : sessionHeader;
  const generation = typeof payload.generation === "number" ? payload.generation : Number.NaN;
  const selected = payload.selectedIdentity;
  const identityOk =
    selected
    && typeof selected === "object"
    && !Array.isArray(selected)
    && typeof (selected as SourceIdentity).connectionId === "string"
    && typeof (selected as SourceIdentity).schema === "string"
    && typeof (selected as SourceIdentity).sourceName === "string"
    && typeof (selected as SourceIdentity).physicalTable === "string";
  if (!sessionId || !Number.isInteger(generation) || !identityOk) {
    const body = JSON.stringify({
      error: "Invalid confirm payload",
      detail: "sessionId, generation, selectedIdentity required"
    });
    res.writeHead(400, { "content-type": "application/json", "content-length": Buffer.byteLength(body) });
    res.end(body);
    return true;
  }
  const identityKey = budgetIdentityKey(
    identify.identity.userId,
    identify.identity.tokenHashPrefix ?? ""
  );
  const scopeKey = ambiguityScopeKey(identityKey, sessionId);
  const attested = await attestSourceConfirmation({
    scopeKey,
    generation,
    selectedIdentity: selected as SourceIdentity
  });
  if (!attested.ok) {
    const body = JSON.stringify({ ok: false, reason: attested.reason });
    res.writeHead(409, { "content-type": "application/json", "content-length": Buffer.byteLength(body) });
    res.end(body);
    return true;
  }
  const body = JSON.stringify({
    ok: true,
    confirmedSourceKey: attested.journey.confirmedSourceKey,
    generation: attested.journey.generation
  });
  res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(body) });
  res.end(body);
  return true;
}

const MCP_ACCESS_LOG_ROUTES = new Set(["/", "/mcp", "/livez", "/readyz", SOURCE_AMBIGUITY_CONFIRM_PATH]);

export function buildProxy(options: BuildProxyOptions = {}) {
  assertSkillsPassthroughPolicy();
  if (!getHiveProxyExecutionContext()) registerHiveProxyExecutionContext(createProductionHiveContext());
  const dataPlane = options.dataPlane;
  if (dataPlane && (typeof dataPlane.isReady !== "function" || typeof dataPlane.identifyBearer !== "function")) {
    throw new Error("standalone_data_plane_admission_required");
  }
  const identifyBearer = dataPlane ? dataPlane.identifyBearer : identifyRequestDetailed;
  const invokeControlPlaneTool: (invocation: ControlToolInvocation) => Promise<OpsEnvelope> = dataPlane
    ? dataPlane.invokeControlPlaneTool ?? (async ({ toolName }: ControlToolInvocation) => isProbeToolName(toolName)
      ? opsDeny("control_plane_unavailable", { retryable: true }, "控制面暂不可用，请稍后重试。")
      : opsDeny(
        "ACCESS_CONTROL_WRITER_UNAVAILABLE", { retryable: true }, "配置写入暂不可用，请在服务恢复后重试。"
      ))
    : invokeOpsTool;
  // P1-82／REQ-0122 D2：重查询主池＋轻元数据独立池按本次启动环境装配。
  // REQ-0119：borrowMax 与 SC-06 字节顶一并装配。
  const capacityResolved = resolveCapacityLimits();
  getMcpExecutionCapacity().configure(
    capacityResolved.limits,
    resolveBorrowMax(process.env, capacityResolved.limits.global)
  );
  getMcpMetaExecutionCapacity().configure(resolveMetaCapacityLimits());
  getUpstreamBodyBudget().configure(resolveUpstreamBodyCaps());
  let stopCapacityWatcher: (() => void) | undefined;
  if (process.env.NODE_ENV !== "test") {
    void resolveProjectRoot()
      .then((root) => {
        stopCapacityWatcher = startConnectionCapacityWatcher(root);
      })
      .catch((error) => {
        console.warn(
          "[mcp-capacity] failed to start per-connection capacity watcher:",
          error instanceof Error ? error.message : error
        );
      });
  }
  buildBasicInstructions(); // 预热进程级基础指引：降级路径只同步取值。
  // REQ-0377 T4 — resolve & cache the read-only ktx daemon command at startup
  // (build/KTX version keyed); never discovered per compile request.
  if (process.env.NODE_ENV !== "test") {
    void prepareCompileDaemonRuntime();
  }
  const ledger = options.ledger ?? new ReleaseLedger();
  const skillsPassthroughEnabled = skillsPassthroughRequested();
  const port = Number(process.env.LUCY_PROXY_PORT ?? 7879);
  const host = process.env.LUCY_PROXY_HOST ?? "127.0.0.1";

  // B16：装配**持久化**预算（重启不丢，Spec §10.5「以账本为准幂等重建计数」）。
  //
  // 持久层**未装配**（审计模块在测试中被整体 mock）→ 降级为进程内计数：
  // 预算仍然生效，只是不跨进程。持久层已装配但读写失败仍然失败关闭。
  installBudgetPersistence(createBudgetPersistence());

  // B25：装配账本序号解析器 —— `access_log.ledger_seq` 记录行写入时
  // canonical ledger 的已提交上界，供 as-of S 视图纳入。
  setLedgerSeqResolver(async () => {
    const store = await getSecurityStore();
    if (!store.ok) return null;
    const max = store.value.maxEventSeq();
    return max.ok ? max.value : null;
  });
  void ensureAttributionJournalBaseline();

  // B7：启动时**从账本**派生未闭合操作并幂等追加恢复标记；不重放业务。
  void runStartupRecoveryScan();

  const ingressReady = recoveryIngress("proxy");
  const server = createServer(guardDailyMcp(async (req: IncomingMessage, res: ServerResponse) => {
    const guard = await ingressReady;
    const route = req.url?.split("?", 1)[0] ?? "";
    const probe = ["/livez", "/readyz", "/health"].includes(route);
    if (!probe && guard?.state && !permitsMcp(await guard.state(), hashRequestBearer(req.headers.authorization))) {
      res.writeHead(503, { "content-type": "application/json", "cache-control": "no-store" });
      res.end(JSON.stringify(recoveryDenied));
      return;
    }
    const leave = !probe && guard?.freeze ? guard.freeze.enter() : undefined;
    if (leave === null) {
      res.writeHead(503, { "content-type": "application/json", "retry-after": "1" });
      res.end(JSON.stringify(freezeDenied));
      return;
    }
    try {
    // Never logs Authorization, bodies, query values, or arbitrary paths; logging failures must not affect the request.
    const diagStartMs = Date.now();
    const diagPath = req.url?.split("?", 1)[0] ?? "";
    const diagRoute = MCP_ACCESS_LOG_ROUTES.has(diagPath.replace(/\/+$/, "") || "/") ? diagPath.replace(/\/+$/, "") || "/" : "<other>";
    const diagRequestId = randomUUID();
    let responseSettled = false;
    let tracksDemand = false;
    let liveIngressId: string | undefined;
    try {
      registerInFlight({ requestId: diagRequestId, route: diagRoute, method: req.method ?? "GET", startMs: diagStartMs });
    } catch { /* ignore */ }
    // One transport lifetime for access logs, live receipts and channel demand.
    // Actual work and commit settlement remain independent of client close.
    const settleTransport = () => {
      if (responseSettled) return;
      responseSettled = true;
      if (tracksDemand) {
        pendingMcpCalls -= 1;
        setChannelDemand("mcp", pendingMcpCalls > 0);
      }
      if (liveIngressId) markIngressSettled(liveIngressId);
      try {
        unregisterInFlight(diagRequestId);
        const durationMs = Date.now() - diagStartMs;
        if (diagRoute === "/livez" && res.statusCode === 200 && durationMs < 200) return;
        if ((req.method ?? "GET") === "GET" && (diagRoute === "/mcp" || diagRoute === "/mcp/") && res.statusCode === 404) {
          noteMcpGet404();
        }
        writeAccessLogEntry(buildAccessLogEntry({
          requestId: diagRequestId,
          method: req.method ?? "GET",
          route: diagRoute,
          url: diagRoute,
          statusCode: res.statusCode,
          durationMs,
          clientAborted: !res.writableEnded
        }));
      } catch { /* ignore */ }
    };
    onResponseCleanup(res, settleTransport);

    // REQ-0262 SC-02: conflicting canonical/legacy inbound gateway headers fail
    // closed before admission. Error body/log carry header names + code only.
    try {
      assertNoAmbiguousInboundGatewayHeaders(req.headers);
    } catch (error) {
      if (error instanceof AmbiguousProtocolHeaderError) {
        console.warn("[mcp-proxy] AMBIGUOUS_PROTOCOL_HEADER", ambiguousHeaderLogFields(error));
        const body = JSON.stringify({
          ok: false,
          error: {
            code: AMBIGUOUS_PROTOCOL_HEADER,
            message: "协议头取值冲突，请求已拒绝",
            detail: error.detail
          }
        });
        res.writeHead(400, {
          "content-type": "application/json",
          "cache-control": "no-store",
          "content-length": Buffer.byteLength(body)
        });
        res.end(body);
        return;
      }
      throw error;
    }

    const reloadPath = req.url?.split("?", 1)[0] ?? "";
    // A session close can race STOP just after the last query completes.
    // Wait before claiming an RPC ticket, then check identity and session
    // ownership as usual. Do not acknowledge a DELETE the upstream never saw.
    if ((req.method === "POST" || req.method === "GET" || req.method === "DELETE") &&
        (reloadPath === "/mcp" || reloadPath === "/mcp/")) {
      const pending = waitForReloadAdmission(res);
      const admissionOutcome = pending ? await pending : undefined;
      if (admissionOutcome === "aborted") return;
      if (admissionOutcome === "reload_failed" || admissionOutcome === "timeout") {
        const sent = sendUnavailableWithRetryAfter(res, {
          code: EXECUTION_RUNTIME_RELOADING,
          message: EXECUTION_RUNTIME_RELOADING_MESSAGE,
          reloadGeneration: currentMcpReloadGeneration()
        });
        noteReload503Rejection();
        recordDirectWriteRow({
          httpMethod: req.method ?? "",
          tool: req.method ?? "unknown",
          outcome: "denied",
          errorDetail: EXECUTION_RUNTIME_RELOADING,
          responseBytes: sent.responseBytes
        });
        return;
      }
      if (res.destroyed || req.aborted) return;
    }
    const phase = getProcessLifecyclePhase();
    if (dataPlane) {
      const probePath = req.method === "GET" || req.method === "HEAD"
        ? req.url?.split("?", 1)[0]
        : undefined;
      const liveProbe = probePath === "/livez";
      let ready = false;
      if (!liveProbe && phase === "SERVING") {
        try {
          ready = dataPlane.isReady() === true;
        } catch {
          // An unprovable local state cannot admit business traffic.
        }
      }
      if (liveProbe || probePath === "/readyz") {
        const ok = liveProbe || ready;
        res.writeHead(ok ? 200 : 503, {
          "content-type": "application/json",
          "cache-control": "no-store"
        });
        res.end(req.method === "HEAD" ? undefined : JSON.stringify({ ok }));
        return;
      }
      if (phase === "BOOTING" || (phase === "SERVING" && !ready)) {
        const responseBody = renderFailureBody({ ok: false, error: {
          code: "ACCESS_RECOVERY_REQUIRED",
          message: "访问控制配置尚未就绪，请在服务恢复后重试。"
        } }, { origin: "local", reason: "ACCESS_RECOVERY_REQUIRED", category: "governance" });
        res.writeHead(503, {
          "content-type": "application/json",
          "cache-control": "no-store"
        });
        res.end(responseBody);
        recordDirectWriteRow({
          httpMethod: req.method ?? "",
          tool: req.method ?? "unknown",
          outcome: "denied",
          errorDetail: "ACCESS_RECOVERY_REQUIRED",
          responseBytes: Buffer.byteLength(responseBody)
        });
        return;
      }
    }

    // Atomic SERVING check + ticket precedes every async admission/dispatch step.
    // GET is an idle transport subscription, not an accepted business RPC.
    const work = req.method === "GET" ? null : admitMcpProcessWork(res);
    if ((work && !work.ok) || phase === "DRAINING" || phase === "STOPPING" || phase === "STOPPED") {
      const denied = work && !work.ok ? work.error : null;
      const code = denied?.code ?? SERVICE_DRAINING;
      const deniedDetail = denied && typeof denied === "object" ? denied as {
        message?: string; requestId?: string | number; deadlineAt?: number;
        deadlineMonoMs?: number; rejectedAt?: number;
      } : undefined;
      const sent = sendUnavailableWithRetryAfter(res, {
        code,
        message: denied?.message ?? SERVICE_DRAINING_MESSAGE,
        ...(deniedDetail?.requestId !== undefined ? { requestId: deniedDetail.requestId } : {}),
        ...(deniedDetail?.deadlineAt !== undefined ? { deadlineAt: deniedDetail.deadlineAt } : {}),
        ...(deniedDetail?.deadlineMonoMs !== undefined ? { deadlineMonoMs: deniedDetail.deadlineMonoMs } : {}),
        ...(deniedDetail?.rejectedAt !== undefined ? { rejectedAt: deniedDetail.rejectedAt } : {}),
        ...(code === "EXECUTION_RUNTIME_RELOADING" ? { reloadGeneration: currentMcpReloadGeneration() } : {})
      });
      noteReload503Rejection();
      recordDirectWriteRow({
        httpMethod: req.method ?? "",
        tool: req.method ?? "unknown",
        outcome: "denied",
        errorDetail: code,
        responseBytes: sent.responseBytes
      });
      return;
    }
    const idleReloadError = req.method === "GET" ? mcpReloadAdmissionError() : null;
    if (idleReloadError) {
      const sent = sendUnavailableWithRetryAfter(res, {
        code: idleReloadError.code,
        message: idleReloadError.message,
        requestId: idleReloadError.requestId,
        deadlineAt: idleReloadError.deadlineAt,
        deadlineMonoMs: idleReloadError.deadlineMonoMs,
        rejectedAt: idleReloadError.rejectedAt,
        reloadGeneration: currentMcpReloadGeneration()
      });
      noteReload503Rejection();
      recordDirectWriteRow({
        httpMethod: req.method ?? "",
        tool: req.method ?? "unknown",
        outcome: "denied",
        errorDetail: idleReloadError.code,
        responseBytes: sent.responseBytes,
        ingressKind: "stream"
      });
      return;
    }
    const readWait = createSemanticReadWaitContext(req, res, "");
    const authorizationStamp = beginAuthorizationAdmission();
    onResponseCleanup(res, authorizationStamp.release);
    const handle = async () => {
    let ingress: IngressIdentity | undefined;
    let shape: ReturnType<typeof ledgerRequestShape> | undefined;
    try {
      // 宿主 attested 确认：非 tools/call，先于 MCP 准入信封校验。
      if (await handleSourceAmbiguityHostConfirm(req, res, identifyBearer)) return;

      // ─── Lucy v0.25 / L25-09 S02 / B6 / D3 ────────────────────────────────
      // 入口身份在**准入之前**分配：operation_id / attempt_id / ingress_event_id
      // 同时分配（D3）。被拒绝的请求也有 attempt_id，只是 execution=not_executed。
      const ingressIdentity = allocateIngressIdentity({ endpointId: "mcp-http", operationPrefix: "mcp" });
      ingress = ingressIdentity;
      readWait.ingressId = ingressIdentity.operationId;
      const admitted = await admitMcpRequest(req, res, ADMISSION_AUDIT, {
        skillsPassthroughEnabled,
        identifyBearer,
        readBody,
        ingress: ingressIdentity,
        // 入口持久化屏障：`received` 写入成功才允许后续的授权 / 分派。
        onReceived: async ({ identity, sessionId }) => {
          const store = await getSecurityStore();
          if (!store.ok) return { ok: false, reason: "security_store_unavailable" };
          const append = () => appendIngressReceived({
            operationId: ingressIdentity.operationId,
            attemptId: ingressIdentity.attemptId,
            endpointId: ingressIdentity.endpointId,
            actor: identity.userId,
            actorType: "agent",
            networkInfo: req.socket?.remoteAddress,
            sessionFingerprint: identity.tokenHashPrefix,
            method: req.method ?? "",
            sessionId,
            appender: (event) => {
              const committed = store.value.appendEvent({
                eventId: event.eventId,
                operationId: event.operationId,
                phase: event.phase,
                actor: event.actor,
                actorType: event.actorType,
                networkInfo: event.networkInfo,
                sessionFingerprint: event.sessionFingerprint,
                endpointId: event.endpointId,
                verdict: event.verdict,
                resultSummary: event.resultSummary
              });
              if (!committed.ok) return { ok: false, reason: committed.reason };
              return { ok: true, seq: committed.value.seq };
            }
          });
          const appended = dailyWriterEnabled()
            ? await dailySqlite(store.value.database, "mcp-ingress", () => {
              const result = append();
              if (!result.ok) throw new Error("ingress_write_failed");
              return result;
            })
            : append();
          if (!appended.ok) return { ok: false, reason: appended.reason };
          // REQ-0219 D4 — a committed `received` enters the process in-flight set.
          markIngressLive(ingressIdentity.operationId);
          // Share the transport diagnostics listener. A close can precede
          // the durable receipt while admission waits for the store.
          liveIngressId = ingressIdentity.operationId;
          if (responseSettled) markIngressSettled(liveIngressId);
          // U12：仅在 received 已提交后回传三项审计关联头。
          const headers = buildCorrelationHeaders(ingressIdentity);
          for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);
          return { ok: true };
        }
      });
      const closed = admitted.ok
        ? (res.destroyed || res.writableEnded ? admitted : undefined)
        : admitted.disconnected;
      if (closed) {
        // No response was written and no work was admitted. Close the original
        // receipt without inventing a direct-write observation or RPC fields.
        const method = req.method ?? "unknown";
        const observed = closed.body && ledgerRequestShape(req, closed.body);
        recordAudit({
          ts: new Date().toISOString(),
          userId: closed.identity.userId,
          client: closed.identity.client,
          tool: observed?.tool ?? observed?.method ?? method,
          outcome: "error",
          errorDetail: "client_closed_before_dispatch",
          durationMs: 0,
          requestId: observed?.requestId ?? "",
          operationId: ingressIdentity.operationId,
          ingressEventId: ingressIdentity.ingressEventId,
          endpointId: ingressIdentity.endpointId,
          attemptId: ingressIdentity.attemptId,
          ingressKind: !observed && method === "POST" ? "admission_reject" : ingressKindOf(observed?.method, method)
        });
        await ledger.failed({
          operationId: ingressIdentity.operationId,
          actor: closed.identity.userId,
          actorType: "agent",
          networkInfo: req.socket?.remoteAddress,
          sessionFingerprint: closed.identity.tokenHashPrefix,
          method
        }, "client_closed_before_send");
        options.onOperationSettled?.();
        return;
      }
      if (!admitted.ok) return;
      // REQ-0377 T4 — raw JSON-RPC envelope guard runs INSIDE the existing
      // body-size & identity gates and BEFORE JSON.parse / splitInquiryCaptureArgs
      // / translateIncomingToolCall / generic audit argument capture.
      if (admitted.route === "mcp" && req.method === "POST" && admitted.body && admitted.body.byteLength > 0) {
        const rawEnvelopeText = admitted.body.toString("utf8");
        const rawEnvelope = inspectRawCompileJsonRpcEnvelope(rawEnvelopeText);
        if (rawEnvelope.decision === "reject") {
          authorizationStamp.release();
          res.off("close", authorizationStamp.release);
          const rejection = rawEnvelope.rejection!;
          const rpcId = rawEnvelope.id ?? null;
          const rejectBody = JSON.stringify({
            jsonrpc: "2.0",
            id: rpcId,
            error: {
              code: rejection.jsonRpcCode,
              message: rejection.reason === "invalid_arguments" ? "Invalid params" : "Invalid Request",
              data: { reason: rejection.reason, detail: rejection.detail }
            }
          });
          res.writeHead(rejection.httpStatus, {
            "content-type": "application/json",
            "content-length": Buffer.byteLength(rejectBody)
          });
          res.end(rejectBody);
          const rejectTraceId = `trace_${randomUUID()}`;
          const rejectRequestId = rpcId === null || rpcId === undefined ? "" : String(rpcId);
          const rejectOutcome = "denied" as const;
          try {
            const auditWriter = createProductionCompileAuditWriter();
            await auditWriter.writeAdmission({
              operationId: ingressIdentity.operationId,
              traceId: rejectTraceId,
              requestId: rejectRequestId,
              principalId: admitted.identity.userId,
              outcome: rejectOutcome,
              decisionReason: rejection.reason,
              durationMs: 0,
              deliveryStatus: "unknown",
              ingressEventId: ingressIdentity.ingressEventId,
              endpointId: ingressIdentity.endpointId,
              attemptId: ingressIdentity.attemptId,
              ...(rejectRequestId ? { rpcRequestId: rejectRequestId } : {}),
              ...(admitted.identity.client ? { client: admitted.identity.client } : {})
            });
          } catch {
            // Audit failure must not forward the malformed / duplicate compile request.
          }
          try {
            recordCompileUsage({ outcome: "denied", reason: rejection.reason, durationMs: 0 });
          } catch {
            // ignore usage failures
          }
          await ledger.failed({
            operationId: ingressIdentity.operationId,
            actor: admitted.identity.userId,
            actorType: "agent",
            networkInfo: req.socket?.remoteAddress,
            sessionFingerprint: admitted.identity.tokenHashPrefix,
            traceId: rejectTraceId,
            method: "tools/call",
            tool: COMPILE_TOOL_FOR_T4
          }, rejection.reason).catch(() => undefined);
          options.onOperationSettled?.();
          return;
        }
        if (rawEnvelope.decision === "compile") {
          const compileSessionId = normalizeHeader(req.headers["mcp-session-id"]);
          const compileProfileCheck = resolveRequestToolProfile(
            compileSessionId,
            req.headers[MCP_TOOL_PROFILE_HEADER]
          );
          if (!compileProfileCheck.ok) {
            authorizationStamp.release();
            res.off("close", authorizationStamp.release);
            const profileErrBody = JSON.stringify({
              jsonrpc: "2.0",
              id: null,
              error: {
                code: -32602,
                message: compileProfileCheck.message,
                data: { code: compileProfileCheck.code }
              }
            });
            res.writeHead(400, {
              "content-type": "application/json",
              "content-length": Buffer.byteLength(profileErrBody)
            });
            res.end(profileErrBody);
            return;
          }
          let parsedCompileBody: Record<string, unknown> | undefined;
          try {
            parsedCompileBody = JSON.parse(rawEnvelopeText) as Record<string, unknown>;
          } catch {
            parsedCompileBody = undefined;
          }
          const rawParams = parsedCompileBody?.params;
          const compileParams =
            rawParams && typeof rawParams === "object" && !Array.isArray(rawParams)
              ? (rawParams as Record<string, unknown>)
              : {};
          const rawId = parsedCompileBody?.id;
          const compileRequestId =
            typeof rawId === "string" || typeof rawId === "number" || rawId === null
              ? rawId
              : null;
          const compileArgs = compileParams.arguments;
          const compileTraceId = `trace_${randomUUID()}`;
          const compileBarrier = beginGuardedRequest(admitted.identity, res, authorizationStamp, {
            checksCatalogScope: true
          });
          res.off("close", authorizationStamp.release);
          const compileDisconnect = new AbortController();
          const onCompileResClose = (): void => {
            if (!res.writableFinished) compileDisconnect.abort();
          };
          res.once("close", onCompileResClose);
          try {
            const compileOptions = options.compile;
            const compileDeps = await createProductionCompileDeps({
              identity: admitted.identity,
              ledger,
              ...(compileOptions?.barrier ? { barrier: compileOptions.barrier } : {}),
              ...(compileOptions?.candidateCompiler
                ? { candidateCompiler: compileOptions.candidateCompiler }
                : {}),
              ...(compileOptions?.testHooks ? { testHooks: compileOptions.testHooks } : {}),
              ...(compileOptions?.now ? { now: compileOptions.now } : {}),
              ...(compileOptions?.daemon ? { daemon: compileOptions.daemon } : {}),
              ...(compileOptions?.spawner ? { spawner: compileOptions.spawner } : {}),
              ...(compileOptions?.env ? { env: compileOptions.env } : {})
            });
            if (compileOptions?.loader) compileDeps.loadSnapshot = compileOptions.loader;
            const compileTarget = createNodeCompileDeliveryTarget(res, {
              sendAdmission: () => {
                const handle = currentBarrierHandle();
                return handle ? handle.sendAdmission() : "missing";
              }
            });
            await runWithBarrier(compileBarrier, async () => {
              await handleCompileCall(compileDeps, {
                requestId: compileRequestId,
                traceId: compileTraceId,
                operationId: ingressIdentity.operationId,
                identity: admitted.identity,
                args: compileArgs,
                ...(rawEnvelope.argumentsRaw !== undefined
                  ? { rawArgumentsJson: rawEnvelope.argumentsRaw }
                  : {}),
                mode: compileProfileCheck.profile === "canonical" ? "canonical" : "legacy",
                transport: compileTarget,
                signal: compileDisconnect.signal,
                auditMeta: {
                  ingressEventId: ingressIdentity.ingressEventId,
                  endpointId: ingressIdentity.endpointId,
                  attemptId: ingressIdentity.attemptId,
                  ...(compileRequestId !== null && compileRequestId !== ""
                    ? { rpcRequestId: String(compileRequestId) }
                    : {}),
                  ...(admitted.identity.client ? { client: admitted.identity.client } : {})
                }
              });
            });
          } finally {
            res.off("close", onCompileResClose);
          }
          options.onOperationSettled?.();
          return;
        }
      }
      // T07 / Spec §5.1: durable `request_admitted` before any upstream work;
      // content is released only after a durable `response_prepared`.
      shape = ledgerRequestShape(req, admitted.body);
      // initialize can include the Agent's visible sources in its instructions.
      const protocolOnly = admitted.route === "mcp" && req.method === "POST" &&
        (shape.method === "notifications/initialized" || shape.method === "ping");
      const barrier = beginGuardedRequest(admitted.identity, res, authorizationStamp, { checksCatalogScope: !protocolOnly });
      // beginGuardedRequest synchronously releases the pending admission
      // and installs its own close/finish guard. Retire the old listener now.
      res.off("close", authorizationStamp.release);
      if (!responseSettled && req.method === "POST" && shape.method === "tools/call") {
        tracksDemand = true;
        pendingMcpCalls += 1;
        setChannelDemand("mcp", true);
      }
      const context: ReleaseOperationContext = {
        // 复用入口分配的 operation_id —— `received` 与 `request_admitted` 属同一操作。
        operationId: ingress.operationId,
        actor: admitted.identity.userId,
        actorType: "agent",
        networkInfo: req.socket?.remoteAddress,
        sessionFingerprint: admitted.identity.tokenHashPrefix,
        method: shape.method,
        tool: shape.tool
      };
      // T07 / Plan baseline: public MCP long SSE must not fall into the finite
      // response-commit buffer (wall-clock → 504). Use the same outbound session
      // resolution as POST tools (client-owned id or Token default after initialize),
      // including Last-Event-ID resume, then keep the durable per-frame gate open.
      const subscriptionOwner = upstreamSessionOwner(admitted.identity);
      const subscriptionSessionId = resolveOutboundSession(admitted.identity, req.headers);
      const acceptsSse = normalizeHeader(req.headers.accept)?.split(",")
        .some((value) => value.trim().split(";", 1)[0].toLowerCase() === "text/event-stream");
      if (admitted.route === "mcp" && req.method === "GET" && acceptsSse &&
          subscriptionSessionId && ownsUpstreamSession(subscriptionOwner, subscriptionSessionId)) {
        const receipt = await ledger.admit(context, "sse");
        if (!receipt.ok) {
          writeAuditUnavailable(res, null);
          recordDirectWriteRow({
            ingress,
            httpMethod: req.method ?? "GET",
            tool: shape?.tool ?? shape?.method ?? "stream",
            outcome: "error",
            errorDetail: "AUDIT_UNAVAILABLE",
            requestId: shape?.requestId ?? "",
            ingressKind: "stream"
          });
          return;
        }
        const isCurrent = () => barrier.sendAdmission() === "allow" &&
          ownsUpstreamSession(subscriptionOwner, subscriptionSessionId);
        if (!isCurrent() || res.destroyed || res.writableEnded) {
          if (!res.destroyed && !res.writableEnded) res.destroy();
          await ledger.failed(context, "subscription_admission_revoked");
          recordAudit({
            ts: new Date().toISOString(),
            userId: admitted.identity.userId,
            client: admitted.identity.client,
            tool: "GET",
            outcome: "denied",
            errorDetail: "subscription_admission_revoked",
            durationMs: 0,
            requestId: "",
            operationId: ingressIdentity.operationId,
            ingressEventId: ingressIdentity.ingressEventId,
            endpointId: ingressIdentity.endpointId,
            attemptId: ingressIdentity.attemptId,
            ingressKind: "stream"
          });
          return;
        }
        await runWithBarrier(barrier, async () => {
          let active: ClientRequest | undefined;
          const capture: AuditCapture = { attempts: [], assetRefs: [], observed: {} };
          const stop = () => active?.destroy();
          onResponseCleanup(res, stop);
          try {
            const upstream = await forwardToKtx("GET", MCP_UPSTREAM_PATH,
              headersWithOwnedSession(admitted.identity, req.headers), undefined, subscriptionSessionId, (request) => {
                active = request;
                if (res.destroyed) request.destroy();
              }, { capture });
            const type = normalizeHeader(upstream.headers["content-type"])?.split(";", 1)[0].trim().toLowerCase();
            if (upstream.statusCode === 200 && type === "text/event-stream") {
              active?.setTimeout(0);
              let reloadGraceful = false;
              registerReloadSseSubscription(res, () => { reloadGraceful = true; });
              const notifyIfReloading = () => {
                if (flushPendingReloadSseNotice(res)) return;
                const window = currentMcpReloadWindow();
                if (!window) return;
                notifyReloadSseSubscription(res, {
                  reason: EXECUTION_RUNTIME_RELOADING,
                  retryAfterMs: computeRetryAfterMs(window.deadlineAt),
                  generation: currentMcpReloadGeneration()
                });
              };
              notifyIfReloading();
              try {
                await forwardDurableSubscription(upstream, res, {
                  ledger,
                  context,
                  isCurrent,
                  onSettled: options.onOperationSettled,
                  isGracefulReload: () => reloadGraceful,
                  onHandshakeOpen: notifyIfReloading
                });
              } finally {
                recordAudit({
                  ts: new Date().toISOString(),
                  userId: admitted.identity.userId,
                  client: admitted.identity.client,
                  tool: "GET",
                  outcome: res.writableFinished ? "ok" : "error",
                  errorDetail: res.writableFinished ? undefined : "subscription_closed_before_finish",
                  durationMs: 0,
                  requestId: "",
                  operationId: ingressIdentity.operationId,
                  ingressEventId: ingressIdentity.ingressEventId,
                  endpointId: ingressIdentity.endpointId,
                  attemptId: ingressIdentity.attemptId,
                  ingressKind: "stream",
                  attempts: capture.attempts
                });
              }
              return;
            }
            installGatedResponseForAdmittedRequest(res, {
              ledger, context, requestId: null, isCurrent, config: options.responseCommit,
              onSettled: options.onOperationSettled,
              onHandlerEnd: (handlerBufferBytes) => {
                const capture = auditCaptureOf();
                if (capture) {
                  capture.responsePreparedBytes = handlerBufferBytes;
                  capture.observed.responsePreparedBytes = handlerBufferBytes;
                }
                currentTraceContext()?.lockCostEnd("handler_response_end_return");
              }
            });
            onResponseCleanup(res, () => upstream.destroy());
            if (upstream.statusCode === 404) {
              await handleGetNotFound(upstream, res, admitted.identity);
              recordAudit({
                ts: new Date().toISOString(), userId: admitted.identity.userId, client: admitted.identity.client,
                tool: "GET", outcome: "error", errorDetail: "upstream_status=404", durationMs: 0,
                requestId: "", operationId: ingressIdentity.operationId, ingressEventId: ingressIdentity.ingressEventId,
                endpointId: ingressIdentity.endpointId, attemptId: ingressIdentity.attemptId, ingressKind: "stream",
                attempts: capture.attempts
              });
            } else {
              pipeResponse(upstream, res);
            }
          } catch (error) {
            if (!res.headersSent) {
              await ledger.failed(context, "subscription_upstream_unavailable");
              options.onOperationSettled?.();
              recordAudit({
                ts: new Date().toISOString(),
                userId: admitted.identity.userId,
                client: admitted.identity.client,
                tool: "GET",
                outcome: "error",
                errorDetail: "subscription_upstream_unavailable",
                durationMs: 0,
                requestId: "",
                operationId: ingressIdentity.operationId,
                ingressEventId: ingressIdentity.ingressEventId,
                endpointId: ingressIdentity.endpointId,
                attemptId: ingressIdentity.attemptId,
                ingressKind: "stream",
                attempts: capture.attempts
              });
            }
            throw error;
          } finally {
            res.off("close", stop);
          }
        });
        return;
      }
      const gated = await beginGatedResponse(res, {
        ledger,
        context,
        requestId: shape.requestId,
        isCurrent: () => barrier.isCurrent(),
        config: options.responseCommit,
        onWorkRegistered: trackMcpResponseCommit,
        onSettled: options.onOperationSettled,
        onHandlerEnd: (handlerBufferBytes) => {
          const capture = auditCaptureOf();
          if (capture) {
            capture.responsePreparedBytes = handlerBufferBytes;
            capture.observed.responsePreparedBytes = handlerBufferBytes;
          }
          currentTraceContext()?.lockCostEnd("handler_response_end_return");
        },
        onDiagnosticEvent: (ev) => {
          const diag = responseGateRecorders.get(res);
          if (!diag) return;
          if (ev.kind === "response_timeout") {
            diag.recordDeadline({
              name: "response_wall_clock",
              scope: "response_commit",
              limitMs: ev.wallClockMs ?? null,
              configSource: process.env.LUCY_RESPONSE_WALL_CLOCK_MS ? "runtime_override" : "default",
              known: ev.wallClockMs !== undefined,
              renewable: false,
              firedAt: new Date().toISOString()
            });
            diag.recordTrigger({ kind: "lucy_response_gate_timeout", originLayer: "lucy_response_gate", proven: true, detail: "response_timeout", trustedDetail: true });
            diag.recordObservedError({ category: "timeout", originLayer: "lucy_response_gate", code: "response_timeout", httpStatus: 504, rawSource: "response_gate", trustedMessage: "response_timeout" });
          } else {
            diag.recordTrigger({ kind: "client_close", originLayer: "client", proven: true, detail: ev.kind, trustedDetail: true });
            diag.recordCancelEvent({ initiator: "client", transport: "http_close", state: "requested", detail: ev.kind, trustedDetail: true });
          }
        }
      });
      if (!gated) {
        recordDirectWriteRow({
          ingress,
          httpMethod: req.method ?? "",
          tool: shape?.tool ?? shape?.method ?? "unknown",
          outcome: "error",
          errorDetail: "AUDIT_UNAVAILABLE",
          requestId: shape?.requestId ?? "",
          ingressKind: ingressKindOf(shape?.method, req.method ?? "")
        });
        return;
      }
      await runWithBarrier(barrier, async () => {
        if (admitted.route === "skills") {
          await handleSkillsPassthrough(req, res, admitted);
        } else if (req.method === "POST") {
          await handlePost(req, res, admitted, readWait, invokeControlPlaneTool, identifyBearer);
        } else {
          await handlePassthrough(req, res, admitted);
        }
      });
    } catch (err) {
      const barrier = currentBarrierHandle();
      if (barrier?.sendAdmission() === "unverified" && !res.headersSent) {
        const body = policyScopeUnverifiedBody(null);
        res.writeHead(403, { "content-type": "application/json", "content-length": Buffer.byteLength(body) });
        res.end(body);
        recordDirectWriteRow({
          ingress,
          httpMethod: req.method ?? "",
          tool: shape?.tool ?? shape?.method ?? "unknown",
          outcome: "denied",
          errorDetail: "policy_scope_unverified",
          requestId: shape?.requestId ?? "",
          responseBytes: Buffer.byteLength(body),
          ingressKind: ingressKindOf(shape?.method, req.method ?? "")
        });
        return;
      }
      if (!res.headersSent) {
        const statusCode = err instanceof BodyTooLargeError ? err.statusCode : 502;
        // Use fixed code form for audit; BodyTooLargeError.message has spaces which don't pass gatekeeper.
        const detail = err instanceof BodyTooLargeError ? "request_body_too_large" : "proxy_error";
        const responseBody = renderFailureBody({ error: "Proxy error", detail }, { origin: "local", reason: detail, category: err instanceof BodyTooLargeError ? "unsupported" : "availability" });
        res.writeHead(statusCode, { "content-type": "application/json" });
        res.end(responseBody);
        recordDirectWriteRow({
          ingress,
          httpMethod: req.method ?? "",
          tool: shape?.tool ?? shape?.method ?? "unknown",
          outcome: "error",
          // REQ-0219 §2.1 — use Lucy fixed codes; non-BodyTooLargeError.message is external.
          errorDetail: err instanceof BodyTooLargeError ? "request_body_too_large" : (err instanceof Error ? formatAuditErrorWithExternal("proxy_error", err.message) : "proxy_error"),
          requestId: shape?.requestId ?? "",
          responseBytes: Buffer.byteLength(responseBody),
          ingressKind: shape ? ingressKindOf(shape.method, req.method ?? "") : "admission_reject",
          attempts: attemptsFromError(err)
        });
      } else if (ingress) {
        recordAudit({
          ts: new Date().toISOString(),
          userId: "",
          tool: shape?.tool ?? shape?.method ?? req.method ?? "unknown",
          outcome: "error",
          // REQ-0219 §2.1 — UpstreamBodyLimitError.reason is a Lucy fixed code; other err.message is external.
          errorDetail: err instanceof UpstreamBodyLimitError ? err.reason : (err instanceof Error ? formatAuditErrorWithExternal("proxy_error", err.message) : "proxy_error"),
          durationMs: 0,
          requestId: shape?.requestId ?? "",
          operationId: ingress.operationId,
          ingressEventId: ingress.ingressEventId,
          endpointId: ingress.endpointId,
          attemptId: ingress.attemptId,
          ingressKind: shape ? ingressKindOf(shape.method, req.method ?? "") : "protocol",
          attempts: attemptsFromError(err)
        });
      }
    }
    };
    try {
      await withExecutionPins(() => work?.ok ? work.run(handle) : handle());
    } finally {
      authorizationStamp.release();
      res.off("close", authorizationStamp.release);
      readWait.close();
    }
    } finally {
      leave?.();
    }
  }));

  server.once("close", () => { void ingressReady.then(gate => gate?.freeze?.close()); });
  server.once("close", () => stopCapacityWatcher?.());
  return { server, host, port };
}

export {
  filterAndAddAllowedTools,
  localToolsListPayload,
  lucyExplainQuery,
  lucyQueryUpstreamArgs,
  responseAuditMeta,
  withLucyResultMeta
};
