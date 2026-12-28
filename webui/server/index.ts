import { registerRecoveryIngress } from "./recovery/admission.js";
import { registerDailyWriter } from "./runtime/daily-writer.js";
import { createReadStream } from "node:fs";
import { lstat, readFile, readdir } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Fastify, { type FastifyError, type FastifyReply, type FastifyRequest } from "fastify";
import { parse, parseDocument } from "yaml";
import { buildProxy, getDataQaInstructionsStatus, loadDataQaInstructions } from "./proxy/mcp-proxy.js";
import { setWebUiListeningForPolicy } from "./proxy/policy-warmup.js";
import { serveStaticAsset } from "./static-assets";
import { addTiming, registerEntryPerformanceTiming, withRequestTiming } from "./entry-performance-timing";
import { displayGenerations, onDisplayGenerationChange, withDisplayWriteBarrier } from "./display-generation";
import { withKtxYamlWriteLock } from "./ktx-yaml-write-lock";
import { parseProbePurpose, ProbeScheduler, type ProbeTiming } from "./background-probes";
import { automaticProbeFallback, displayBudgetFor, markProbeCacheOwner, rememberProbeResult, replyIfDegradedRead, setBusyReasonHeaders } from "./display-http";
import {
  AMBIGUOUS_PROTOCOL_HEADER,
  AmbiguousProtocolHeaderError,
  ambiguousHeaderLogFields,
  assertNoAmbiguousInboundGatewayHeaders
} from "./http-protocol-headers.js";
import {
  getDisplaySnapshot,
  prewarmDisplaySnapshots,
  registerDisplayPrewarmer,
  ensureDisplayReconciler,
  SOURCES_SCOPES,
  type DisplayRequestBudget
} from "./display-snapshot";
import { changedFiles, previewDiff, type SessionWrittenFile } from "./diff";
function makeDiff(oldText: string, newText: string): string {
  return previewDiff(oldText, newText, "ktx.yaml");
}

import {
  enabledTableError,
  patchConnectionEnabledTablesYaml,
  releaseEnabledTablesWrite,
  scannedTableCatalog,
  scannedTableCatalogCached,
  tryAcquireEnabledTablesWrite,
  validateEnabledTables,
  type EnabledTableWarning
} from "./enabled-tables";
import { isSqlServerDriver, normalizeEnabledTableNames } from "../src/lib/enabled-table-identity.js";
import { prepareExposurePublication } from "./governance/exposure-publish.js";
import { preparePendingJoins } from "./pending-join-publish.js";
import { pendingJoinExposureViolations } from "./manifest-join-exposure.js";
import { decideJoinSuggestion, readJoinSuggestions } from "./join-suggestions.js";
import { joinCandidatesPath, readJoinCandidates, writeJoinCandidates, type JoinCandidate } from "./joins-sidecar";
import { formatConnectionErrorMessage } from "./connection-errors";
import { peekKtxRuntimeStatus, readKtxRuntimeStatusCached } from "./ktx-runtime";
import {
  resolveLucyIdentity,
  toPublicLucyIdentity,
  type LucyIdentityOptions,
  type LucyProcessIdentity
} from "./lucy-version.js";
import { reindexProject, validateSource, testConnection, type ValidationResult } from "./ktx";
import { applyColumnTypeContractToValidation } from "./publish-gate";
import {
  clearLiveCatalogCache,
  listLiveSchemas,
  LiveCatalogConnectionNotFoundError,
  peekLiveSchemasCache
} from "./live-catalog";
import { previewSchemaStructure, SchemaStructureError } from "./schema-structure";
import { readSchemaTableRejection } from "../shared/schema-table-rejection.js";
import { SCHEMA_REQUEST_TIMEOUT_MS } from "./schema-read-deadline.js";
import { CALL_BUDGET_MS, parseRequestedTables } from "./schema-structure-batch";
import { withHeavyWorkPermit, WorkloadCapacityBusyError } from "./runtime/heavy-work-capacity.js";
import { serializeRequestForLog } from "./runtime/log-redaction.js";
import {
  reconciliationReservedBytes,
  tryReserveBackgroundHelper
} from "./admin/reconciliation-memory-budget.js";
import { hashSessionJti } from "./security/store.js";
import {
  addSchema,
  createConnection,
  ktxYamlWithBlockConnections,
  KtxYamlParseError,
  probeConnection,
  readUnifiedProject,
  readUnifiedConnections,
  resolveProjectRoot,
  removeConnection,
  removeSchema,
  readPartitionGuardMode,
  setPartitionGuardMode,
  updateConnectionEndpoint,
  updateSqliteConnectionPath
} from "./project";
import { migrateLegacyExposureLedgers } from "./exposure-migration.js";
import { loadContentPaths, resolveContentPaths } from "./paths";
// P0-1 问题类型口径绑定（Spec v0.9 O1）。
import {
  commitCaliberBindingRegistry,
  loadCaliberBindingCandidate,
  recoverCaliberBindingRegistry
} from "./proxy/caliber-binding-registry";
import { withCaliberBindingRegistryExclusion } from "./proxy/caliber-binding-lock";
import { collectContentLayout, mirrorOnlySemanticRelPaths, type ContentLayoutStatus } from "./content-layout";
import { buildSemanticModelIndex, createSemanticPhaseReadContext, SemanticIdentityError } from "./semantic-identity";
import { applySharedSemanticLegality } from "./semantic-checks";
import {
  // Ingest sidecar is M13 legacy. M14 keeps the helpers for the deprecated
  // `/api/connections/:connId/ingest` alias compatibility route.
  readIngestRuns as readLegacyIngestRuns,
  type IngestRunsResponse
} from "./ingest-runs";
import {
  reloadCatalog,
  readCatalogReloads,
  type CatalogReloadsResponse
} from "./catalog-reload";
import {
  CatalogAssetOverwriteRequiredError,
  CatalogAssetReadError,
  CatalogAssetValidationError,
  readCatalogAssetUploads,
  readCatalogSchemaManifest,
  uploadCatalogAsset,
  validateCatalogAsset,
  type CatalogSchemaManifestReadRequest,
  type CatalogAssetUploadRequest,
  type CatalogAssetValidateRequest
} from "./catalog-assets";
import type { TablePatch } from "./model";
import {
  listSourcesWithManifests,
  sourcesDisplayMeta,
  type SourcesDisplayMeta,
  previewSourcePatch,
  previewSourceYamlImport,
  readChangedSourceColumnContracts,
  readSource,
  writeSourcePatch,
  writeSourceYamlImport
} from "./semantic-layer";
import {
  planSchemaManifestAppend,
  writeSchemaManifestAppend
} from "./schema-manifest-append";
import {
  listPerTableOverlays,
  previewPerTableOverlayDelete,
  deletePerTableOverlay,
  OverlayNotFoundError,
  OverlayDeleteForbiddenError,
  OverlayBusinessEnrichmentProtectedError
} from "./semantic-overlay-lifecycle";
import { assertAllowedKeys } from "./request-body";
import {
  createTableYamlVersionSnapshot,
  listTableYamlVersions,
  previewTableYamlVersionRestore,
  readTableYamlVersion,
  restoreTableYamlVersionDraft
} from "./table-yaml-history";
import {
  createWikiDirectory,
  commitWikiUpload,
  deleteWiki,
  deleteWikiDirectory,
  listWiki,
  listWikiDirectories,
  getWikiSummariesCached,
  listWikiVersions,
  moveWiki,
  previewWikiDirectoryRename,
  previewWikiMove,
  previewWikiUpload,
  previewWikiVersionRestore,
  previewWikiWrite,
  readWiki,
  readWikiVersion,
  renameWikiDirectory,
  restoreWikiVersion,
  writeWiki,
  type WikiDirectoryCreateInput,
  type WikiDirectoryRenameInput,
  type WikiMoveInput,
  type WikiUploadInput,
  type WikiWriteInput
} from "./wiki";
import { FRONTMATTER_ENGINE_FORBIDDEN } from "./markdown-frontmatter";
import {
  readHelpDiagram,
  readHelpGuideAsset,
  resolveHelpGuideRedirect
} from "./help.js";
import {
  HelpPageNotFoundError,
  readHelpHandbookCached,
  readHelpLlmsFullTxt,
  readHelpLlmsTxt,
  readHelpNav,
  readHelpPage,
  readHelpPageMarkdown,
  searchHelpHandbookV2,
  withHelpBrandingHeader
} from "./help-pages.js";
import { registerResponseCompression } from "./response-compression.js";
import { registerAgentRoutes } from "./admin/agents.js";
import { registerRoleRoutes } from "./admin/roles.js";
import { registerTokenRoutes } from "./admin/tokens.js";
import { registerPolicyRuntimeRoutes } from "./admin/policy-runtime.js";
import {
  ackKtxWritePolicyRuntime,
  getPolicyRuntimeStatus,
  isPolicyRuntimeHealthy,
  runtimeConsistencyForInputs,
  warmPreviewSourceMap,
  type DisplayPolicyInputs
} from "./proxy/acl.js";
import {
  markPolicyDiskWrite,
  readPolicySyncHealthSnapshot,
  sanitizePolicySyncErrorSummary
} from "./proxy/policy-sync-state.js";
import { getAuditDb, prewarmAuditSourcesDefaultCache, recordConfigChange, registerAgentAuditRoutes, registerAuditRoutes } from "./admin/audit.js";
import { registerAuditReconciliationRoutes } from "./admin/audit-reconciliation-routes.js";
import { registerAuditTestFaultRoutes } from "./admin/routes/audit-test-faults.js";
import { registerAuditTestReconcileRoutes } from "./admin/routes/audit-test-reconcile.js";
import { configureReconciliationPorts } from "./admin/reconciliation.js";
import {
  createProductionAuditCoveragePort,
  productionPrimaryStatusPort
} from "./admin/reconciliation-ports.js";
import { registerRowPolicyRoutes, type RowPolicyAuthorityLookup } from "./admin/row-policy-routes.js";
import { registerRowPolicySetupWizardRoutes } from "./admin/row-policy-setup-wizard.js";
// Lucy v0.25 / L25-14 R1 — 行策略模板与按表反查（P1-1）。
import { registerRowPolicyTemplateRoutes } from "./admin/routes/row-policy.js";
import { registerRowPolicyDowngradeRoutes } from "./admin/row-policy-downgrade-routes.js";
import { registerSemanticTaskRoutes } from "./admin/semantic-tasks.js";
// Lucy v0.25 / L25-01 — Agent 与角色授权摘要（P1-2）。
import { registerAuthorizationSummaryRoutes } from "./admin/routes/authorization-summary.js";
// Lucy v0.25 / L25-08 — 访问关系图（P1-3）。
import { registerAccessMapRoutes } from "./admin/routes/access-map.js";
import { makeWALAccessSnapshot } from "./admin/permission-display.js";
import { beginGovernanceListRead, endGovernanceListRead, noteGovernanceReadServed, registerAccessWriteStatusRoutes } from "./admin/access-write-status.js";
import type { WalOperationReceiptLookup } from "./access-store/wal-receipt-status.js";
import { registerCausalDiagnosticsRoutes } from "./admin/causal-diagnostics-routes.js";
import { registerDiagnosticsIncidentBundleRoutes } from "./admin/diagnostics-incident-bundle.js";
// Lucy v0.25 / L25-10 — Hive 直连的配置面（P1-4，仅编译侧）。
import { hivePublication } from "./hive/publication.js";
import { updateHiveEnabledTables } from "./hive/enabled-tables.js";
import { registerHiveConnectionRoutes } from "./admin/routes/hive.js";
import { warmAuditDatabases } from "./admin/audit-warmup.js";
import { prewarmGovernanceAuditWorker } from "./admin/governance-audit-worker-client.js";
import { sweepStaleAuditExportTempZips } from "./proxy/zip-store.js";
import { auditedWriteFile } from "./admin/config-audit-write.js";
import { registerMcpToolsRoutes } from "./admin/mcp-tools.js";
import { registerMcpPlaygroundRoutes } from "./admin/mcp-playground.js";
import {
  peekExecutionProbe,
  registerMcpRuntimeRoutes,
  runMcpRuntimeCanary,
  startExecutionProbeRefresh,
  stopExecutionProbeRefresh
} from "./admin/mcp-runtime.js";
import { markExecutionRuntimePending } from "./admin/mcp-runtime-reload.js";
import { readKtxYamlDigest, snapshotExecutionRuntimeObservations } from "./mcp-runtime-state.js";
import {
  collectDiagnosticIo,
  diagnosticCollectCooldownRemainingMs,
  noteDiagnosticCollectorSkip,
  readDiagnosticCollectorGate,
  type DiagnosticStepHold
} from "./runtime/diagnostic-collector.js";
import { getMcpGet404Total } from "./proxy/mcp-get-404-counter.js";
import {
  createOpsStepId,
  getOpsStepJournal,
  opsStepReasonFromError
} from "./runtime/ops-step-journal.js";
import { registerOpsStepRoutes } from "./admin/ops-steps.js";
import { opsStepUatBusyError, registerOpsStepUatRoutes } from "./admin/ops-step-uat.js";
import { reloadKtxMcpAfterConfigWrite } from "./ktx-mcp-reload.js";
type ExecutionRuntimeSettlement = {
  executionRuntimePending: boolean;
  reloadScheduled: boolean;
  targetGeneration: number;
};

const NO_RELOAD_SETTLEMENT: ExecutionRuntimeSettlement = {
  executionRuntimePending: false,
  reloadScheduled: false,
  targetGeneration: 0
};

async function settleExecutionRuntime(
  projectRoot: string,
  digestBefore: string,
  connectionId?: string,
  enabledTables = false,
  reloadContext: { actor?: string; changeType?: string; targetScope?: string } = {}
): Promise<ExecutionRuntimeSettlement> {
  const reload = await reloadKtxMcpAfterConfigWrite(projectRoot, connectionId, enabledTables, reloadContext);
  await pendingAfterConfigReload(projectRoot, digestBefore, reload);
  const settlement: ExecutionRuntimeSettlement = {
    executionRuntimePending: false,
    reloadScheduled: reload.reloadScheduled ?? true,
    targetGeneration: reload.targetGeneration ?? 0
  };
  if (reload.status === "reloaded" || reload.status === "started") return settlement;
  const err = new Error("配置已保存，但执行层未加载。") as Error & {
    statusCode: number; code: string; reloadScheduled?: boolean; targetGeneration?: number;
  };
  err.statusCode = 503;
  err.code = "EXECUTION_RUNTIME_NOT_LOADED";
  err.reloadScheduled = settlement.reloadScheduled;
  err.targetGeneration = settlement.targetGeneration;
  throw err;
}
import { registerRiskReviewRoutes } from "./admin/risk-review.js";
import { registerReleaseReadinessRoutes } from "./admin/release-readiness-package.js";
import { removeLegacyLicenseFile } from "./remove-legacy-license-file.js";
import { registerImportScopeRoutes } from "./admin/import-scope.js";
import { registerLiveDiscoveryRoutes } from "./admin/live-discovery.js";
import { startDiscoveryWorker } from "./live-table-worker.js";
import { registerGovernanceObservabilityRoutes } from "./admin/governance-observability.js";
import { registerUiUsageRoutes } from "./admin/ui-usage.js";
import { registerAuthRoutes, registerAdminAccountRoutes } from "./auth/routes.js";
import { buildAdminOpenApiDocument } from "./admin/openapi-document.js";
import { registerOidcRoutes } from "./auth/oidc-routes.js";
import { registerBrandingRoutes } from "./branding.js";
import { registerPublicStartRoutes } from "./public-start.js";
import { classifyPublicEntrySurface, publicEntryHeavyWorkCounters, runAsPublicEntry } from "./public-entry-surface.js";
import { registerDutyHooks, visibleWiki, guardedWikiSave } from "./auth/duty-endpoints.js";
import { actorIdFromRequest, requireWebuiAuthHook } from "./auth/guard.js";
import { ActorUnresolvedError, auditActorFields, trustedActorFromRequest } from "./security/request-actor.js";
import { assertStartupPolicy, resolveCookieSecure } from "./auth/deployment-mode.js";
import { reconcileBootstrapOnStartup } from "./auth/bootstrap.js";
import { closeSecurityStore, getSecurityStore } from "./security/instance.js";
import {
  getWikiAccessSummary,
  previewWikiAccess,
  saveWikiAccess
} from "./wiki-access.js";
import {
  commitWikiAccessBatch,
  getWikiAccessBatchResult,
  previewWikiAccessBatch
} from "./wiki-access-batch.js";
import { loadWikiAccessConfigSnapshot } from "./wiki-access-effects.js";
import { recoverWikiAccessOperations } from "./wiki-access-recovery.js";
import { createProjectionScheduler, registerProjectionTrigger } from "./security/projector.js";
import { bindInferredTurnMaintainer, createInferredTurnMaintainer, isInferredMaintainerPaused, stopInferredTurnMaintainer } from "./admin/inferred-turn-maintainer.js";
import { attachTraceReadOwnerAdapter, INFERRED_TURN_REBUILD_LOOKBACK_HOURS, rebuildInferredTurns } from "./proxy/audit.js";
import { setLedgerSeqResolver } from "./proxy/audit-reconcile.js";
import { isWebuiReady, markControlPlaneReady, markWebuiWarmupComplete, whenWebuiReady } from "./runtime/readiness.js";
import { registerProbeFastPath } from "./runtime/probe-fast-path.js";
import {
  readHealthObservabilitySnapshot,
  startHealthObservabilityRefresh
} from "./runtime/health-observability.js";
import { isSelfHealNotReady, selfHealSnapshot, startSelfHeal, stopSelfHeal } from "./runtime/self-heal.js";
import {
  configureProcessDrainIpc,
  drainIpcPathsForProject,
  getProcessLifecyclePhase,
  installProcessDrainSignalHandlers,
  SERVICE_DRAINING,
  SERVICE_DRAINING_MESSAGE,
  setProcessExitTestament,
  startWatchingParentDrainRequest,
  tryAdmitBusinessWork,
  type AdmitTicket
} from "./runtime/process-drain.js";
import { initRuntimeBlackbox, recordProcessExitTestament } from "./runtime/runtime-blackbox.js";
import { initAccessLog, buildAccessLogEntry, writeAccessLogEntry } from "./runtime/http-access-log.js";
import { registerInFlight, unregisterInFlight } from "./runtime/in-flight-requests.js";
import { initEventLoopStallDetection } from "./runtime/event-loop-delay.js";
import {
  bindDiagnosticSnapshotService,
  DiagnosticSnapshotService,
  type DiagnosticData,
  type DiagnosticsMeta
} from "./runtime/diagnostic-snapshot.js";
import { backgroundSlotBusy, tryAcquireBackgroundSlot, withBackgroundSlot } from "./runtime/background-slot.js";
import { runInAccessConfigParseScope } from "./proxy/access-config-parse-scope.js";
import { beginHeavyWrite } from "./runtime/heavy-write-activity.js";
import { recoverControlProjectionCursor, recoverProxyResponseLedger } from "./runtime/response-ledger-startup.js";
import { recordProjectionStatus } from "./proxy/audit-write-health.js";
import { registerWebSecurity } from "./web-security.js";
import { registerSkillsRoutes } from "./admin/skills.js";
import { registerMetricRoutes } from "./metrics.js";
import { registerNotificationRoutes } from "./admin/notifications.js";
import { initNotifications } from "./notifications/init.js";
import { registerCaseRoutes } from "./eval/cases.js";
import { registerSecurityCandidateRoutes } from "./eval/security-candidates.js";
import { registerSuiteImportRoutes } from "./eval/suite-import.js";
import { registerRunnerRoutes } from "./eval/runner.js";
import { registerMonitorRoutes } from "./eval/monitor.js";
import { registerFieldQuestionRoutes } from "./eval/field-questions.js";
import { registerJourneyDraftRoutes } from "./eval/journey-drafts.js";
import { mapImpactToEvalDomains } from "./eval/domain-mapping.js";
import { enqueuePublishSmoke } from "./eval/publish-smoke.js";
import { registerR1ObservabilityRoutes } from "./observability.js";
import { registerCallMonitorRoutes } from "./ops/call-monitor.js";
import { safeWrite } from "./fs-safe.js";
import { isPublishCoordinatorBusy, withPublishCoordinator } from "./publish-coordinator.js";
import {
  armSharedIndexMutationBarrier,
  markUpstreamIndexAdvanced,
  settleSharedIndexMutationBarrier
} from "./proxy/field-exposure.js";
import {
  activateFieldExposureServingFromSnapshot,
  beginPublishConsumptionEvidence,
  commitPublishConsumptionEvidence,
  describePendingReleaseAssets,
  publishSemanticAssets,
  readSemanticAssetRelease,
  readSemanticAssetReleases,
  recordManualReindex,
  newManualReindexId,
  updateReleaseRecord,
  reconcilePublishWorkbenchAttempts,
  SemanticAssetValidationError,
  validateSemanticAssets,
  assertQueryBindAckForSourceWrite,
  type SemanticAssetPublishRequest,
  type SemanticAssetReleaseListQuery,
  type SemanticAssetReleaseRecord,
  type SemanticAssetReleaseTrigger,
  type SemanticAssetValidateRequest,
  persistSemanticBatchSnapshot
} from "./semantic-assets.js";
import { reconcileSemanticBatchOrphans } from "./runtime/semantic-batch-orphan-reconcile.js";
import {
  readPublishPendingSnapshot,
  readPublishBaseline,
  readPublishBlob,
  computePendingChanges,
  scanPublishContent,
  type PublishContentScan,
  type PublishPendingSnapshot
} from "./publish-workbench-state.js";
import {
  buildPublishImpact,
  evidenceRefFor,
  isOverlayLogicalPath,
  readPublishEvidence,
  type PublishImpact
} from "./publish-impact.js";
import { checkDiffSize, PublishDiffError, runPublishDiff } from "./publish-impact-client.js";
import { readPublishAuthority } from "./publish-authority.js";
import { evaluateSourcePublishAuthority, invalidateSourcePendingCache } from "./publish-authority-source.js";
import { buildZeroChangeReconfirmationMeta } from "./detail-readiness-self-check.js";
import {
  getCachedDetailReadinessReport,
  parseReindexCounts,
  recordReindexExecutionHealthRefresh,
  runDetailReadinessSelfCheck
} from "./detail-readiness-runtime.js";
import { exportSemanticAssetPackage, recordSemanticAssetExport } from "./semantic-asset-export.js";
import { recoverSemanticJournalsAtStartup, isRecoveryRequired, latchSemanticRecoveryAdmission } from "./semantic-recovery-journal.js";
import { setInMemoryRecoveryRequiredSync, verifyAccessRecoveryOnStartup } from "./access-recovery.js";
import { rebuildNarrowingGuardsFromAudit, reconcileInterruptedAccessWrite } from "./admin/access-config.js";
import { markWebuiReadyForSupervisor } from "./runtime/authorization-write-liveness.js";
import { registerPruningRoutes } from "./governance/pruning-routes.js";
import { registerSemanticBatchRoutes } from "./semantic-batch-routes.js";
import { SEMANTIC_BATCH_LIMITS } from "./semantic-limits.js";
import { SqlServerTableIdentityError } from "./semantic-table-name";
import { StarRocksIdentifierQuoteError } from "./starrocks-identifier-scan";
import {
  assertSemanticHttpBodySize,
  exportSemanticMaintenancePackage,
  isMaintenancePackageZip,
  parseSemanticValidateEnvelope,
  stageSemanticMaintenanceImport,
  SemanticBatchError
} from "./semantic-batch-service.js";
import { resolveSemanticInstanceId } from "./semantic-scopes.js";
import { readMaintenanceExportBaseline } from "./semantic-maintenance-package.js";
import {
  buildSemanticBatchAuditPayload,
  buildSemanticBatchAuditRecord
} from "./semantic-batch-audit.js";
import {
  buildPublishHistoryCsvRows,
  formatPublishHistoryExportFilenameStamp,
  projectPublicRelease as projectReleaseStatus
} from "../src/lib/publishHistoryLabels.js";
import {
  buildSemanticRestorePackage,
  previewSemanticRestore,
  readRestoreIndexScope,
  reconcileSemanticReleaseStartup,
  retryRestoreIndex,
  SemanticRestoreError,
  submitSemanticRestore
} from "./semantic-release-restore.js";
import {
  settleSemanticExecution,
  retrySemanticExecution,
  type SettlementOutcome
} from "./semantic-execution-settle.js";
import {
  computeSemanticExecutionSets,
  type SemanticExecutionFileText,
  type SemanticExecutionSourceSets
} from "./semantic-execution-defs.js";

/**
 * REQ-0148 — 手动「同步索引并生效」的确认集计算：before=基线 blob（或基线
 * 证明缺失），after=当前盘面。只比较 semantic-layer 的独立源文件与 Schema
 * Manifest；基线未初始化或 blob 缺失时按「无法证明前像」处理——为避免把
 * 未经证明的口径差异静默当成无变化，此时对涉及源按定义变更对待（进入确认集，
 * 由内部读回裁决）。不使用 changedSources 整表名单，也不用整文件哈希。
 */
async function computeManualReindexExecutionSets(
  projectRoot: string
): Promise<SemanticExecutionSourceSets> {
  const [baseline, pendingSnapshot] = await Promise.all([
    readPublishBaseline(projectRoot),
    // REQ-0156 mandatory bypass: this pending read DECIDES the manual reindex
    // execution set — the same strong-consistency defense line as the
    // `confirmedPendingDigest` re-verification below. A hot-path cache hit
    // must never decide a write.
    readPublishPendingSnapshot(projectRoot, undefined, { bypassCache: true })
  ]);
  const pendingChanges = baseline
    ? computePendingChanges(pendingSnapshot.currentFiles, baseline)
    : [];
  const semanticChanges = pendingChanges.filter(
    (change) => change.kind === "semantic_overlay" || change.kind === "schema_manifest"
  );
  const paths = new Set(semanticChanges.map((change) => change.logicalPath));
  if (paths.size === 0) {
    return {
      changed: [],
      acceptedBySource: {},
      described: [],
      describedTotal: 0,
      readbackTruncated: false
    };
  }
  const contentPaths = await resolveContentPaths(projectRoot);
  const before: SemanticExecutionFileText[] = [];
  const after: SemanticExecutionFileText[] = [];
  for (const logicalPath of [...paths].sort()) {
    const baselineDigest = baseline?.files[logicalPath];
    let beforeText: string | null = null;
    let provable = baselineDigest !== undefined;
    if (baselineDigest) {
      const blob = await readPublishBlob(projectRoot, baselineDigest);
      if (blob === null) provable = false;
      else beforeText = blob.toString("utf8");
    }
    if (!provable) {
      // 无法证明前像：把当前盘面视为定义有变，交给内部读回裁决。
      beforeText = null;
      const disk = await readConfigText(contentPaths, logicalPath);
      const afterText = disk;
      before.push({ targetPath: logicalPath, text: null });
      after.push({ targetPath: logicalPath, text: afterText });
      continue;
    }
    before.push({ targetPath: logicalPath, text: beforeText });
    after.push({ targetPath: logicalPath, text: await readConfigText(contentPaths, logicalPath) });
  }
  return computeSemanticExecutionSets(before, after);
}

async function readConfigText(
  contentPaths: Awaited<ReturnType<typeof resolveContentPaths>>,
  logicalPath: string
): Promise<string | null> {
  try {
    return await readFile(path.join(contentPaths.configDir, logicalPath), "utf8");
  } catch {
    return null;
  }
}

type ErrorEnvelope = {
  ok: false;
  error: {
    code: string;
    message: string;
    detail?: unknown;
  };
  /** P1-89 D8 — 请求体校验等错误的机器可读下一步（`data.nextSteps`）。 */
  data?: unknown;
};

type SupportedError = FastifyError & {
  code?: string;
  statusCode?: number;
  detail?: unknown;
};

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function endpointMatchList(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    if (typeof row.id !== "string") return [];
    return [{
      id: row.id,
      driver: typeof row.driver === "string" ? row.driver : "",
      host: typeof row.host === "string" ? row.host : "",
      port: typeof row.port === "string" ? row.port : "",
      database: typeof row.database === "string" ? row.database : "",
      username: typeof row.username === "string" ? row.username : "",
      schemas: stringList(row.schemas)
    }];
  });
}

function endpointGateDetail(detail: unknown): unknown {
  if (!detail || typeof detail !== "object") return undefined;
  const source = detail as Record<string, unknown>;
  if (
    source.reason === "multiple" ||
    source.reason === "username_differs" ||
    source.reason === "reuse_existing_credentials" ||
    source.reason === "shared_endpoint" ||
    source.reason === "same_server_different_database"
  ) {
    return {
      reason: source.reason,
      ...(typeof source.schema === "string" ? { schema: source.schema } : {}),
      ...(typeof source.requestedDatabase === "string"
        ? { requestedDatabase: source.requestedDatabase }
        : {}),
      matches: endpointMatchList(source.matches)
    };
  }
  if (typeof source.connectionId === "string" && typeof source.schema === "string" && !("matches" in source)) {
    return { connectionId: source.connectionId, schema: source.schema };
  }
  if (typeof source.actual === "number") {
    return { actual: source.actual };
  }
  if (typeof source.requestedDatabase === "string") {
    return {
      matches: endpointMatchList(source.matches),
      requestedDatabase: source.requestedDatabase
    };
  }
  return undefined;
}

function supportedErrorDetail(error: SupportedError): unknown {
  if (error.code === "SCHEMA_NAME_INVALID") {
    const detail = error.detail;
    if (
      detail &&
      typeof detail === "object" &&
      "pattern" in detail &&
      typeof (detail as { pattern?: unknown }).pattern === "string"
    ) {
      return { pattern: (detail as { pattern: string }).pattern };
    }
  }
  if (error.code === "CONNECTION_ID_INVALID") {
    const detail = error.detail;
    if (
      detail &&
      typeof detail === "object" &&
      "pattern" in detail &&
      typeof (detail as { pattern?: unknown }).pattern === "string"
    ) {
      return { pattern: (detail as { pattern: string }).pattern };
    }
  }
  if (
    error.code === "ENDPOINT_ALREADY_CONNECTED" ||
    error.code === "ENDPOINT_EDIT_CONFLICT" ||
    error.code === "SCHEMA_ALREADY_ON_CONNECTION" ||
    error.code === "ENDPOINT_SCHEMA_COUNT" ||
    error.code === "SAME_SERVER_DIFFERENT_DATABASE"
  ) {
    return endpointGateDetail(error.detail);
  }
  if (
    error.code === "CONNECTION_ENDPOINT_INVALID_FIELD" ||
    error.code === "CONNECTION_ENDPOINT_NO_CHANGE" ||
    error.code === "CONNECTION_ENDPOINT_UNSUPPORTED_DRIVER" ||
    error.code === "CONNECTION_ENDPOINT_FORBIDDEN" ||
    error.code === "CONNECTION_PASSWORD_SOURCE_NOT_EDITABLE"
  ) {
    const detail = error.detail;
    if (detail && typeof detail === "object" && "field" in detail) {
      return { field: (detail as { field?: string }).field };
    }
    return undefined;
  }
  if (error.code === "CONNECTION_TEST_FAILED") {
    const detail = error.detail;
    if (detail && typeof detail === "object") {
      const source = detail as Record<string, unknown>;
      return Object.fromEntries(
        ["stdout", "stderr", "reason"]
          .filter((key) => typeof source[key] === "string")
          .map((key) => [key, source[key]])
      );
    }
  }
  if (error.code === "READ_FAILED") {
    const detail = error.detail;
    if (!detail || typeof detail !== "object") return undefined;
    const source = detail as Record<string, unknown>;
    const tableRejection = readSchemaTableRejection(source.tableRejection);
    // SQL and driver stderr stay in server logs only — never on the wire.
    return {
      ...(typeof source.connectionId === "string" ? { connectionId: source.connectionId } : {}),
      ...(typeof source.schema === "string" ? { schema: source.schema } : {}),
      ...(typeof source.table === "string" ? { table: source.table } : {}),
      ...(typeof source.phase === "string" ? { phase: source.phase } : {}),
      ...(tableRejection ? { tableRejection } : {}),
      ...(typeof source.opsStepId === "string" ? { opsStepId: source.opsStepId } : {})
    };
  }
  if (error.code === "connection_references_remain") {
    // Spec 179 §3 / §5: blockers let the Admin client say which of 角色 / 用户 /
    // 业务 Wiki / 本地 YAML 资产 still block deletion. Pinned shape — only `{kind, id}`.
    const detail = error.detail;
    if (detail && typeof detail === "object" && Array.isArray((detail as { blockers?: unknown }).blockers)) {
      const blockers = (detail as { blockers: unknown[] }).blockers
        .filter(
          (entry): entry is { kind: string; id: string } =>
            !!entry &&
            typeof entry === "object" &&
            typeof (entry as { kind?: unknown }).kind === "string" &&
            typeof (entry as { id?: unknown }).id === "string"
        )
        .map((entry) => ({ kind: entry.kind, id: entry.id }));
      return { blockers };
    }
  }
  return undefined;
}

const DEFAULT_WEBUI_PORT = 5174;

function distDir(): string {
  return process.env.LUCY_WEBUI_DIST_DIR
    ? path.resolve(process.env.LUCY_WEBUI_DIST_DIR)
    : path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../dist");
}

/**
 * Apply a local patch to a single connection's `enabled_tables` list while
 * preserving every other connection, field, comment and quoting in the file.
 *
 * Previously the endpoint round-tripped through `parse() -> mutate -> stringify()`,
 * which reordered keys and produced a large noisy diff for a 1-table change.
 * This helper validates the structure with the YAML parser, then applies a
 * line-level replacement to the target block so unrelated bytes stay untouched.
 */

/**
 * Spec 191 §11.1 — after a ktx.yaml write the write path attempts an automatic
 * execution-layer reload. Mark `reload_required` only when that attempt did not
 * complete (`reloaded` / `started`); a successful reload must not be overwritten
 * back to pending.
 */
async function noteExecutionRuntimePending(
  projectRoot: string,
  digestBefore: string
): Promise<boolean> {
  try {
    return await markExecutionRuntimePending(projectRoot, digestBefore);
  } catch (error) {
    console.error("[execution-runtime] failed to record the pending activation", error);
    return false;
  }
}

async function pendingAfterConfigReload(
  projectRoot: string,
  digestBefore: string,
  reload: { status: string }
): Promise<boolean> {
  if (reload.status === "reloaded" || reload.status === "started") {
    return false;
  }
  return noteExecutionRuntimePending(projectRoot, digestBefore);
}

/** The configuration digest as it was BEFORE a write, for the pending check. */
async function ktxDigestSnapshot(projectRoot: string): Promise<string> {
  return readKtxYamlDigest(projectRoot).catch(() => "");
}

function isExecutionRuntimeNotLoaded(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { statusCode?: unknown; code?: unknown };
  return candidate.statusCode === 503 || candidate.code === "EXECUTION_RUNTIME_NOT_LOADED";
}

function sanitizeWrittenFilePaths(files: Array<{ filePath: string }>, projectRoot: string): string[] {
  return files.map(({ filePath }) => {
    const normalized = filePath.replace(/\\/g, "/");
    let relative = normalized;
    if (path.isAbsolute(normalized)) {
      const candidate = path.relative(projectRoot, normalized).replace(/\\/g, "/");
      relative = candidate.startsWith("..") ? path.basename(normalized) : candidate;
    } else {
      relative = normalized.replace(/^\.\//, "");
    }
    return relative.startsWith(".ktx/secrets/")
      ? `${relative.slice(0, relative.lastIndexOf("/") + 1)}<redacted>`
      : relative;
  });
}

async function executionAckForConnection(connectionId: string): Promise<{
  executionRuntimeAck: boolean;
  executionRuntimeStatus: "unknown" | "ok" | "stale" | "unavailable" | "error";
  executionDecisionReason: string;
  executionRuntimeError?: string;
}> {
  try {
    const canary = await runMcpRuntimeCanary({ connectionId, mode: "connection" });
    const executionRuntimeStatus = canary.executionRuntimeAck
      ? "ok"
      : canary.decisionReason === "execution_config_stale"
        ? "stale"
        : canary.decisionReason === "execution_runtime_unavailable"
          ? "unavailable"
          : canary.decisionReason === "upstream_error"
            ? "error"
            : "unknown";
    const executionRuntimeError = canary.checks.slice().reverse().find(
      (check) => check.status !== "pass"
    )?.detail;
    return {
      executionRuntimeAck: canary.executionRuntimeAck,
      executionRuntimeStatus,
      executionDecisionReason: canary.decisionReason,
      ...(executionRuntimeError ? { executionRuntimeError } : {})
    };
  } catch (error) {
    return {
      executionRuntimeAck: false,
      executionRuntimeStatus: "error",
      executionDecisionReason: "upstream_error",
      executionRuntimeError: error instanceof Error ? error.message : String(error)
    };
  }
}

type SourcesSnapshotSidecar = {
  policyInputs: DisplayPolicyInputs | null;
  meta: Pick<SourcesDisplayMeta, "snapshotVersion" | "generatedAt" | "authorizedCountsState">;
};

/**
 * Spec 174 §3.2 — `/api/sources` envelope as a versioned, pre-serialized display
 * snapshot. The cached payload ends right before `meta`; §3.3 runtimeConsistency
 * is evaluated against the current runtime policy for every response.
 */
function getSourcesDisplaySnapshot(projectRoot: string, budget?: DisplayRequestBudget) {
  return getDisplaySnapshot("sources", SOURCES_SCOPES, async (version) => {
    const listing = await listSourcesWithManifests(projectRoot);
    const started = performance.now();
    const payload = `{"ok":true,"data":{"tables":${JSON.stringify(listing.tables)},"manifestSchemas":${JSON.stringify(listing.manifestSchemas)},"meta":`;
    const sidecar: SourcesSnapshotSidecar = {
      policyInputs: listing.policyInputs,
      meta: { snapshotVersion: version, generatedAt: new Date().toISOString(), authorizedCountsState: listing.authorizedCountsState }
    };
    addTiming("serialize", performance.now() - started);
    return { payload, sidecar: JSON.stringify(sidecar) };
  }, { budget });
}

function sourcesResponseBody(snapshot: { payload: string; sidecar?: string }): string {
  const sidecar = JSON.parse(snapshot.sidecar ?? "null") as SourcesSnapshotSidecar;
  const meta = sourcesDisplayMeta(sidecar.meta, runtimeConsistencyForInputs(sidecar.policyInputs));
  return `${snapshot.payload}${JSON.stringify(meta)}}}`;
}

registerDisplayPrewarmer("sources", async () => getSourcesDisplaySnapshot(await resolveProjectRoot()));

/** Client disconnect (not normal completion) aborts this request's probe subscription. */
function clientAbortSignal(reply: FastifyReply): AbortSignal {
  const controller = new AbortController();
  reply.raw.once("close", () => {
    if (!reply.raw.writableFinished) controller.abort();
  });
  return controller.signal;
}

function logProbeTiming(request: FastifyRequest, kind: string, purpose: string, timing: ProbeTiming): void {
  addTiming("queue", timing.queueMs);
  request.log.info({ probe: { kind, purpose, queueMs: Math.round(timing.queueMs), executionMs: Math.round(timing.executionMs), totalMs: Math.round(timing.totalMs), shared: timing.shared } }, "connection probe");
}

/**
 * Build the pending file list for `/api/diff`.
 *
 * Each entry carries the change type and a diff that compares the last
 * PROVEN content version with the current bytes. A path with no trustworthy
 * previous version gets an empty diff — the UI then says "暂无可比较的生效
 * 版本" instead of pretending the Git diff is the before/after view.
 */
async function buildPendingChangedFiles(
  projectRoot: string,
  snapshot: PublishPendingSnapshot,
  scan: PublishContentScan,
  contentPaths: Awaited<ReturnType<typeof resolveContentPaths>>,
  signal: AbortSignal
): Promise<Array<{ filePath: string; status: string; diff: string }>> {
  let payloadBytes = 0;
  return mapLimit(snapshot.changes, 4, async (change) => {
    signal.throwIfAborted();
    const evidence = await readPublishEvidence(
      projectRoot,
      evidenceRefFor(change.logicalPath, "diff"),
      scan,
      contentPaths
    );
    const row = {
      filePath: change.logicalPath,
      status: change.changeType,
      diff: evidence?.kind === "diff" ? evidence.content : ""
    };
    // Never accumulate an unbounded list or return a truncated diff.
    checkDiffSize(payloadBytes + Buffer.byteLength(row.diff));
    payloadBytes += Buffer.byteLength(JSON.stringify(row));
    checkDiffSize(payloadBytes);
    return row;
  });
}

/**
 * Build the impact model, degrading to an explicitly incomplete result when
 * the model cannot be resolved. An incomplete impact is never dressed up as
 * an exact confirmation.
 */
async function buildPublishImpactSafely(
  projectRoot: string,
  snapshot: PublishPendingSnapshot
): Promise<PublishImpact> {
  try {
    return await buildPublishImpact({ projectRoot, snapshot });
  } catch (error) {
    return {
      pendingDigest: snapshot.pendingDigest,
      complete: false,
      counts: { files: snapshot.changes.length, tables: 0, manifests: 0, wikiPages: 0 },
      tables: [],
      wikiChanges: [],
      schemaChanges: [],
      relatedScope: [],
      otherChanges: [],
      unresolved: [
        {
          filePath: "",
          reason: `影响范围解析失败：${error instanceof Error ? error.message : String(error)}`,
          blocking: true
        }
      ]
    };
  }
}

/**
 * Resolve the tables whose semantics must be validated for this batch.
 *
 * The scope comes from the content snapshot, so a file edited outside this
 * process is validated too. A DELETED overlay has no semantics left to
 * validate — it is a file-level change, not a table failure.
 */
async function resolvePendingValidationTargets(
  projectRoot: string,
  snapshot: PublishPendingSnapshot
) {
  // PublishWorkbench automatically validates even a Wiki-only batch.
  // Only live overlays can ever yield a table validation target.
  const overlays = snapshot.changes.filter(change =>
    change.changeType !== "deleted" && isOverlayLogicalPath(change.logicalPath)
  );
  if (overlays.length === 0) return null;
  const targets: Array<{ conn: string; schema: string; table: string }> = [];
  const seen = new Set<string>();
  const phase = await createSemanticPhaseReadContext(projectRoot, { offloadLargeYaml: true });
  const modelIndex = await buildSemanticModelIndex(projectRoot, phase);
  for (const change of overlays) {
    const owners = modelIndex.overlayOwners.get(change.logicalPath) ?? [];
    if (owners.length !== 1) {
      throw new SemanticIdentityError("SEMANTIC_MODEL_UNREADABLE", "无法唯一确定待校验表。");
    }
    const entry = modelIndex.byKey.get(owners[0]!);
    if (!entry) throw new SemanticIdentityError("SEMANTIC_MODEL_UNREADABLE", "待校验表不存在。");
    const key = `${entry.identity.connectionId}/${entry.identity.schema}/${entry.identity.table}`;
    if (seen.has(key)) continue;
    seen.add(key);
    targets.push({
      conn: entry.identity.connectionId,
      schema: entry.identity.schema,
      table: entry.identity.table
    });
  }
  return { targets, index: modelIndex, readContext: phase };
}

let contentLayoutCache: { at: number; value: ContentLayoutStatus | null } | null = null;
const CONTENT_LAYOUT_TTL_MS = 30_000;

/**
 * Full diagnostic collect for the P1-61 background snapshot.
 * May perform file / subprocess / network I/O — never call from probe handlers.
 */
async function collectDependencyDiagnostics(
  signal: AbortSignal,
  uatTrigger: { opId: string; steps: DiagnosticStepHold["steps"]; holdMs: number } | undefined,
  identity: LucyProcessIdentity
): Promise<DiagnosticData> {
  const policy = getPolicyRuntimeStatus();
  const reusedLayout = contentLayoutCache?.value && Date.now() - contentLayoutCache.at < CONTENT_LAYOUT_TTL_MS
    ? contentLayoutCache.value : undefined;
  const io = await collectDiagnosticIo(signal, {
    probe: peekExecutionProbe(),
    observations: snapshotExecutionRuntimeObservations(),
    ktxRuntime: peekKtxRuntimeStatus(),
    ...(reusedLayout ? { contentLayout: reusedLayout } : {}),
    ...(uatTrigger
      ? { opId: uatTrigger.opId, uatHold: { steps: uatTrigger.steps, holdMs: uatTrigger.holdMs } }
      : {})
  });
  const { ktxRuntime } = io;
  const contentLayout = io.contentLayout ?? contentLayoutCache?.value;
  if (io.contentLayout && !reusedLayout) contentLayoutCache = { at: Date.now(), value: io.contentLayout };
  const policyHealthy = isPolicyRuntimeHealthy(policy);
  const executionHardFailure = ["stale", "unavailable", "error"].includes(io.execution.status);
  const healthy = policyHealthy && ktxRuntime.ready && !executionHardFailure;
  return {
    status: healthy ? "ok" : "degraded",
    ...(resolveCookieSecure().insecureTestProfile ? { insecureTestProfile: true } : {}),
    productVersion: identity.productVersion,
    lucyVersion: identity.lucyVersion,
    gitSha: identity.gitSha,
    gitDirty: identity.gitDirty,
    bundledKtxVersion: identity.bundledKtxVersion,
    ktxRuntime: {
      ready: ktxRuntime.ready,
      status: ktxRuntime.status,
      ...(ktxRuntime.detail ? { detail: ktxRuntime.detail } : {})
    },
    policy: {
      policyVersion: policy.policyVersion,
      degradedGlobal: policy.degradedGlobal,
      degradedAgents: policy.degradedAgents,
      healthy: policyHealthy
    },
    execution: io.execution,
    dataQaInstructions: getDataQaInstructionsStatus(),
    mcpGet404Total: getMcpGet404Total(),
    mcp_get_404_total: getMcpGet404Total(),
    diagnosticCollector: readDiagnosticCollectorGate(),
    ...(contentLayout ? { contentLayout } : {})
  };
}

/**
 * Memory-only unknown placeholder when no successful snapshot exists yet.
 * Uses peeks / env / already-cached process identity — no diagnostic I/O.
 */
function unknownDiagnosticData(processIdentity: {
  productVersion: string;
  lucyVersion: string;
  gitSha: string;
  gitDirty: boolean;
  bundledKtxVersion: string;
}): DiagnosticData {
  const policy = getPolicyRuntimeStatus();
  const policyHealthy = isPolicyRuntimeHealthy(policy);
  const ktxRuntime = peekKtxRuntimeStatus();
  const probe = peekExecutionProbe();
  const execution = probe
    ? {
        status: probe.status === "reachable" ? ("unknown" as const) : probe.status,
        lastCheckedAt: probe.checkedAt,
        ...(probe.error ? { lastError: probe.error } : {})
      }
    : { status: "unknown" as const, lastCheckedAt: "1970-01-01T00:00:00.000Z" };
  const executionHardFailure = ["stale", "unavailable", "error"].includes(execution.status);
  const healthy = policyHealthy && ktxRuntime.ready && !executionHardFailure;
  return {
    // Never forge healthy solely because diagnostics are unknown: when ktx is
    // uncached and execution unverified, status stays degraded.
    status: healthy ? "ok" : "degraded",
    ...(resolveCookieSecure().insecureTestProfile ? { insecureTestProfile: true } : {}),
    productVersion: processIdentity.productVersion,
    lucyVersion: processIdentity.lucyVersion,
    gitSha: processIdentity.gitSha,
    gitDirty: processIdentity.gitDirty,
    bundledKtxVersion: processIdentity.bundledKtxVersion,
    ktxRuntime: {
      ready: ktxRuntime.ready,
      status: ktxRuntime.status,
      ...(ktxRuntime.detail ? { detail: ktxRuntime.detail } : {})
    },
    policy: {
      policyVersion: policy.policyVersion,
      degradedGlobal: policy.degradedGlobal,
      degradedAgents: policy.degradedAgents,
      healthy: policyHealthy
    },
    execution,
    dataQaInstructions: getDataQaInstructionsStatus(),
    mcpGet404Total: getMcpGet404Total(),
    mcp_get_404_total: getMcpGet404Total(),
    diagnosticCollector: readDiagnosticCollectorGate()
  };
}

function probeDataFromMemory(
  processIdentity: {
    productVersion: string;
    lucyVersion: string;
    gitSha: string;
    gitDirty: boolean;
    bundledKtxVersion: string;
  },
  snapshot: { readPublished: () => { data: DiagnosticData | null; diagnostics: DiagnosticsMeta } }
): { data: DiagnosticData; diagnostics: DiagnosticsMeta } {
  const published = snapshot.readPublished();
  const data = published.data ?? unknownDiagnosticData(processIdentity);
  return { data, diagnostics: published.diagnostics };
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  let failed = false;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (!failed && next < items.length) {
      const index = next;
      next += 1;
      try {
        results[index] = await fn(items[index]);
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  });
  // Account for outstanding evidence reads before handing the slot back.
  const settled = await Promise.allSettled(workers);
  for (const result of settled) if (result.status === "rejected") throw result.reason;
  return results;
}

const SPLIT_TEST_READS = new Set([
  "/api/health", "/api/version", "/api/livez", "/api/readyz", "/api/auth/me", "/api/auth/status",
  "/api/admin/roles", "/api/admin/agents", "/api/admin/policy-runtime",
  // REQ-0143 — the parent supervisor samples business progress over loopback
  // only (the fast-path hook enforces that). Without this entry the split
  // read-only gate answers 503 ACCESS_GUARD_SYNC_UNAVAILABLE and stall
  // detection degrades to a permanently last-observed sample.
  "/api/internal/liveness-progress"
]);
const SPLIT_GOVERNANCE_READ = /^\/api\/admin\/(roles|agents)(?:\/[A-Za-z0-9_-]+)?$/;
const SPLIT_WAL_ROLE_DESCRIPTION_WRITE = /^\/api\/admin\/roles\/[A-Za-z0-9_-]+$/;
const SPLIT_WAL_SUMMARY = /^\/api\/admin\/authorization-summary\/(agent|role)\/[A-Za-z0-9_-]+$/;
const SPLIT_WAL_ADDITIONAL_READS = [
  // Owner delegation setup reads the same WAL Agent snapshot as C3.
  /^\/api\/admin\/admins(?:\/(?:duty-policy|mcp-delegations))?$/,
  /^\/api\/admin\/roles\/[A-Za-z0-9_-]+\/context-access$/,
  /^\/api\/admin\/agents\/[A-Za-z0-9_-]+\/effective-permissions$/,
  /^\/api\/admin\/tokens$/,
  /^\/api\/admin\/row-policy\/templates$/,
  /^\/api\/admin\/mcp-tools$/,
  /^\/api\/connections(?:\/[^/]+\/tables)?$/,
  // REQ-0173 集成验收：WAL 分进程候选必须能服务下列既有受治理读面——使用概况
  // 完整明细与显式排行（同一路径的两种投影）、手动/自动 live-schemas 守护探测，
  // 以及观察受守护 Ops 来源导入/恢复结果的来源读端点。收窄到精确路径：这些路径
  // 不携带写（import/restore/validate/PUT 仍被门禁拦截），只读剖面维持关闭，
  // 上述重读与其他治理读一样受控制准入暂停约束。
  /^\/api\/admin\/governance\/agents$/,
  /^\/api\/connections\/[^/]+\/live-schemas$/,
  /^\/api\/sources(?:\/[^/]+\/[^/]+\/[^/]+(?:\/versions(?:\/[^/]+)?)?)?$/
];
const SPLIT_WAL_MUTATIONS: Record<string, RegExp[]> = {
  POST: [
    /^\/api\/admin\/admins\/duty-policy\/(?:resume|abort)$/,
    /^\/api\/admin\/admins\/mcp-delegations\/(?:create|revoke)\/(?:preview|commit)$/,
    /^\/api\/admin\/(roles|agents)$/,
    /^\/api\/admin\/roles\/(?:_preview|[A-Za-z0-9_-]+\/copy)$/,
    /^\/api\/admin\/agents\/[A-Za-z0-9_-]+\/tokens(?:\/[^/]+\/renew)?$/,
    /^\/api\/admin\/row-policy\/templates(?:\/(?:batch|validate))?$/
  ],
  PATCH: [
    /^\/api\/admin\/(roles|agents)\/[A-Za-z0-9_-]+$/,
    /^\/api\/admin\/row-policy\/templates\/[^/]+$/
  ],
  DELETE: [
    /^\/api\/admin\/(roles|agents)\/[A-Za-z0-9_-]+$/,
    /^\/api\/admin\/agents\/[A-Za-z0-9_-]+\/tokens\/[^/]+$/,
    /^\/api\/admin\/row-policy\/templates\/[^/]+$/
  ]
};

export function buildServer(options: {
  splitReadOnlyTest?: boolean;
  controlAdmissionPaused?: () => Promise<boolean>;
  /**
   * REQ-0171 T09 — caller-validated authoritative WAL receipt lookup for this
   * app instance only. Pure pass-through: no enablement logic and no startup
   * wiring here; the split-plane starter opens and closes the actual source.
   */
  accessWriteStatusWalLookup?: WalOperationReceiptLookup | null;
  rowPolicyPreviewAuthority?: RowPolicyAuthorityLookup;
  splitWalRoleWrite?: import("./runtime/split-wal-role-write.js").SplitWalRoleWritePort;
  splitWalWrite?: import("./runtime/split-wal-write-runtime.js").SplitWalWriteRuntimePorts;
  hivePublicationRuntime?: import("./runtime/wal-ops-dependency-runtime.js").WalOpsDependencyRuntime;
  /** Test seam for the frozen process identity sources (REQ-030-072 T4). */
  buildIdentity?: LucyIdentityOptions;
} = {}) {
  assertStartupPolicy(); // invalid mode, Chart-mode override or insecure customer cookie refuses to start
  // REQ-0289 R4 / SC-05a — request URL sanitizer at logger creation (first access record on):
  // raw reconciliation cursors, credentials and raw filter values never reach logs.
  const app = Fastify({
    logger: {
      serializers: {
        req: serializeRequestForLog
      }
    }
  });
  registerRecoveryIngress(app);
  registerDailyWriter(app);
  markProbeCacheOwner(); // REQ-0228 A2: this process owns the in-memory last-probe results.
  if (options.splitReadOnlyTest) {
    app.addHook("onRequest", (request, reply, done) => {
      if (request.method !== "GET" && request.method !== "HEAD" && request.url.startsWith("/api/admin/")) {
        reply.raw.once("close", beginHeavyWrite());
        // One parse per distinct access.yaml text for the whole write (REQ-0172).
        runInAccessConfigParseScope(() => done());
        return;
      }
      done();
    });
    app.addHook("onRequest", async (request, reply) => {
      const route = request.url.split("?", 1)[0];
      const read = request.method === "GET" || request.method === "HEAD";
      if (read && options.accessWriteStatusWalLookup && /^\/api\/admin\/access-write-status\/[^/]+$/.test(route)) return;
      if (options.hivePublicationRuntime && (
        (read && (route === "/api/project" || route === "/api/connections"))
        || (route === "/api/admin/hive/connections" && (read || request.method === "POST"))
        || (request.method === "POST" && /^\/api\/admin\/hive\/connections\/(?:probe|[^/]+\/(?:test|sync-metadata))$/.test(route))
        || (request.method === "DELETE" && /^\/api\/admin\/hive\/connections\/[^/]+$/.test(route))
        || (request.method === "PUT" && /^\/api\/connections\/[^/]+\/enabled-tables$/.test(route))
      )) return;
      const governanceRead = read && SPLIT_GOVERNANCE_READ.test(route);
      const walGovernanceRead = read && (
        (options.rowPolicyPreviewAuthority && (route === "/api/admin/access-map" || SPLIT_WAL_SUMMARY.test(route))) ||
        (options.splitWalWrite && SPLIT_WAL_ADDITIONAL_READS.some((allowed) => allowed.test(route)))
      );
      if ((governanceRead || walGovernanceRead) && await options.controlAdmissionPaused?.()) {
        const error = new WorkloadCapacityBusyError();
        await reply.header("Retry-After", String(error.retryAfterSeconds)).code(error.statusCode).send({
          ok: false,
          error: { code: error.code, message: error.message }
        });
        return;
      }
      if (read && (!route.startsWith("/api/") || SPLIT_TEST_READS.has(route) || governanceRead || walGovernanceRead)) return;
      if (request.method === "POST" && (route === "/api/auth/login" || route === "/api/auth/logout")) return;
      // The writable split profile must support first-owner claim on a fresh
      // volume. This endpoint writes the independent WebUI identity store;
      // its bootstrap-token, first-owner and auth-audit gates remain intact.
      if (request.method === "POST" && options.splitWalWrite && route === "/api/auth/bootstrap") return;
      if (request.method === "POST" && options.rowPolicyPreviewAuthority && (
        route === "/api/admin/roles/preview-row-policy" || route === "/api/admin/row-policy/setup-wizard" ||
        (route.endsWith("/preview") && SPLIT_WAL_SUMMARY.test(route.slice(0, -"/preview".length)))
      )) return;
      // REQ-0171 T09 — 单独显式开关放行的唯一写口：既有正式 Role 的 description-only PATCH。
      if (request.method === "PATCH" && options.splitWalRoleWrite && SPLIT_WAL_ROLE_DESCRIPTION_WRITE.test(route)) return;
      if (options.splitWalWrite && SPLIT_WAL_MUTATIONS[request.method]?.some((allowed) => allowed.test(route))) return;
      // REQ-0171 D171-01 — 行为注入面只在显式 UAT 开关下放行；未开时仍落入下方默认拒绝兜底。
      if (process.env.LUCY_OPS_STEP_UAT === "1" && route.startsWith("/api/admin/ops-step-uat/")) return;
      await reply.code(503).send({
        ok: false,
        error: { code: "ACCESS_GUARD_SYNC_UNAVAILABLE", message: "配置写入暂不可用，请在服务恢复后重试。" }
      });
    });
  }
  // Capture process identity once at server build so probe handlers never read VERSION/git.
  // REQ-0262 SC-04 + REQ-030-072 §3.1/§3.2: one frozen snapshot feeds both probes.
  const identityOptions: LucyIdentityOptions = options.buildIdentity ?? {};
  const processIdentity = resolveLucyIdentity({
    ...identityOptions,
    warn: identityOptions.warn ?? ((message: string) => console.warn(message))
  });
  const publicProcessIdentity = Object.freeze(toPublicLucyIdentity(processIdentity));

  // Global access log hooks — registered before auth hooks (note: splitReadOnlyTest hooks
  // above are registered earlier) so they capture 401/403 rejections.
  // Strictly sanitized: no headers/cookies/body/raw query values.
  // Unmatched routes log a fixed label: raw paths may carry identifiers or secrets.
  const diagRoute = (request: FastifyRequest) =>
    (request.routeOptions as { url?: string } | undefined)?.url ?? "<unmatched>";
  type DiagRequest = FastifyRequest & { _diagSettle?: (aborted: boolean) => void };
  app.addHook("onRequest", (request, reply, done) => {
    const startMs = Date.now();
    const route = diagRoute(request);
    registerInFlight({
      requestId: request.id,
      route,
      method: request.method,
      startMs,
      hasSince: request.url.includes("since=") ? true : undefined,
    });
    // onResponse does not run when the client disconnects first, so the socket close also settles.
    let settled = false;
    const settle = (clientAborted: boolean) => {
      if (settled) return;
      settled = true;
      try {
        unregisterInFlight(request.id);
        const durationMs = Date.now() - startMs;
        if (route === "/api/livez" && reply.statusCode === 200 && durationMs < 200 && !clientAborted) return;
        writeAccessLogEntry(buildAccessLogEntry({
          requestId: request.id,
          method: request.method,
          route,
          url: request.url,
          statusCode: reply.statusCode,
          durationMs,
          clientAborted,
        }));
      } catch { /* diagnostics must not affect the request */ }
    };
    (request as DiagRequest)._diagSettle = settle;
    reply.raw.once("close", () => settle(!reply.raw.writableEnded));
    done();
  });
  app.addHook("onResponse", (request, _reply, done) => {
    (request as DiagRequest)._diagSettle?.(false);
    done();
  });
  // P1-61 — background diagnostic snapshot; probe routes only read memory.
  // REQ-0289: defer periodic diagnostic tsx forks while an active reconciliation
  // page holds a memory reservation so 2C containers are not CPU-throttled by
  // competing diagnostic collector forks (resumes immediately once the page finishes).
  const diagnosticSnapshot = new DiagnosticSnapshotService({
    deferTick: () =>
      (Boolean(options.splitReadOnlyTest) && backgroundSlotBusy()) ||
      reconciliationReservedBytes() > 0,
    cooldownActive: () => diagnosticCollectCooldownRemainingMs() > 0,
    onSkip: () => noteDiagnosticCollectorSkip(),
    async collect(signal, uatTrigger) {
      if (await options.controlAdmissionPaused?.()) throw new WorkloadCapacityBusyError();
      // Hold the shared slot while the collector child runs. The slot is the
      // single-resident guarantee (RWD-FUP-07): when it is taken between the
      // tick gate and here, do not fork a parallel helper; keep the last snapshot.
      const release = options.splitReadOnlyTest ? tryAcquireBackgroundSlot() : undefined;
      if (options.splitReadOnlyTest && !release) throw new WorkloadCapacityBusyError();
      // REQ-0289 F09: the diagnostic helper always shares the single memory reserve
      // table with reconciliation pages; no fork when admission is denied.
      const admission = await tryReserveBackgroundHelper("diagnostic_collector");
      if (!admission.ok) {
        release?.();
        throw new WorkloadCapacityBusyError();
      }
      try {
        return await collectDependencyDiagnostics(signal, uatTrigger, processIdentity);
      } finally {
        admission.release();
        release?.();
      }
    }
  });
  bindDiagnosticSnapshotService(diagnosticSnapshot);
  let inferredMaintainer: ReturnType<typeof createInferredTurnMaintainer> | null = null;
  let stopHealthObservability: () => void = () => undefined;
  app.addHook("onReady", async () => {
    stopHealthObservability = startHealthObservabilityRefresh();
    // SC-06 startup self-check: publish loader status before the first initialize.
    void loadDataQaInstructions().catch((error) => {
      app.log.warn({ err: error }, "[lucy-proxy] data-qa-instructions startup load failed");
    });
  });
  // REQ-0314 PR2 ASPG-10: async best-effort startup sweep of orphaned
  // `lucy-audit-export-*.zip` temp files older than 1h (e.g. left by a killed
  // process). Fire-and-forget, no sync I/O, never blocks readiness.
  app.addHook("onReady", async () => {
    try {
      const removed = await sweepStaleAuditExportTempZips();
      if (removed > 0) {
        console.info(`[audit-export] swept ${removed} stale temp zip file(s)`);
      }
    } catch {
      /* best-effort */
    }
  });
  app.addHook("onClose", async () => {
    stopHealthObservability();
  });
  app.addHook("onReady", async () => {
    if (inferredMaintainer) return;
    if (isInferredMaintainerPaused()) {
      app.log.warn("[inferred-turns] LUCY_INFERRED_MAINTAINER=off: background inferred-turn rebuild is paused");
      return;
    }
    inferredMaintainer = createInferredTurnMaintainer({
      getDb: getAuditDb,
      rebuild: (userId) => rebuildInferredTurns(userId, { lookbackHours: INFERRED_TURN_REBUILD_LOOKBACK_HOURS })
    });
    bindInferredTurnMaintainer(inferredMaintainer);
    // Tests read the audit page as soon as the app is ready, so the first pass
    // finishes first. Production listen does not wait; users are rebuilt one by one.
    // Outside tests, defer background inferred-turn rebuild and first diagnostic
    // snapshot worker tick until startup warmup completes (with a 60s safety cap)
    // so cold 10k boot under 2C/4Gi finishes within startup_deadline without stall.
    const underTest = process.env.VITEST === "true";
    const afterWarmup = underTest
      ? undefined
      : new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, 60_000);
          timer.unref();
          void whenWebuiReady().then(() => {
            clearTimeout(timer);
            resolve();
          });
        });
    await inferredMaintainer.start({ awaitInitial: underTest, after: afterWarmup });
  });
  app.addHook("onReady", async () => {
    // 分进程剖面首轮及生产冷启均等一个 interval tick 再采集，避开首次就绪与诊断 worker
    // 同框的 CPU/内存尖峰；Vitest 非分进程单测保持立即首轮。
    diagnosticSnapshot.start({
      deferFirstTick: options.splitReadOnlyTest === true || process.env.VITEST !== "true"
    });
  });
  app.addHook("onClose", async () => {
    inferredMaintainer?.stop();
    bindInferredTurnMaintainer(null);
    inferredMaintainer = null;
  });
  app.addHook("onClose", async () => {
    await diagnosticSnapshot.close();
    bindDiagnosticSnapshotService(null);
  });
  const writtenFiles: SessionWrittenFile[] = [];
  const changedSources = new Map<string, { conn: string; schema: string; table: string }>();

  registerProbeFastPath(app);
  registerWebSecurity(app);
  registerEntryPerformanceTiming(app);
  // Spec 174 §5 — one bounded probe queue per server; config changes cancel stale work.
  const probeScheduler = new ProbeScheduler({ currentGeneration: () => displayGenerations().L });
  const stopProbeInvalidation = onDisplayGenerationChange((scopes) => {
    if (!scopes.includes("L")) return;
    probeScheduler.invalidateGeneration();
    clearLiveCatalogCache();
    // P1-61 — project/config generation change must discard late diagnostic publishes.
    diagnosticSnapshot.bumpGeneration();
  });
  // Spec 174 §3.2 — display snapshots are only served while a reconciler verifies them.
  let stopOwnReconciler: () => void = () => undefined;
  app.addHook("onReady", async () => {
    try {
      stopOwnReconciler = await ensureDisplayReconciler();
    } catch (error) {
      console.warn("[display-snapshot] reconciler unavailable; display reads stay busy:", error);
    }
  });
  // Spec 175: a leftover deployment-license file is not a credential store. Delete it, do not back it up.
  app.addHook("onReady", async () => {
    try {
      await removeLegacyLicenseFile(await resolveProjectRoot());
    } catch (error) {
      console.warn("[license] leftover license.yaml was not removed:", error);
    }
  });
  // Close an interrupted first-owner bootstrap before anything can clear admins.yaml (Spec §3.1 item 7).
  app.addHook("onReady", async () => {
    try {
      await reconcileBootstrapOnStartup();
    } catch (error) {
      console.warn("[auth] bootstrap reconciliation failed; bootstrap re-checks on the next attempt:", error);
    }
  });
  // Spec 193 §8.2 — reconstruct the widening hold before the Agent Wiki
  // channel accepts requests. A crash between the durable audit terminal and
  // the security operation commit leaves a `pending` operation; the recovery
  // either commits it (the bytes already prove the narrowing) or parks it in
  // `needs_review` and KEEPS the hold. It never re-writes a document and
  // never ratifies a widening on its own.
  app.addHook("onReady", async () => {
    try {
      const report = await recoverWikiAccessOperations();
      if (report.committed.length || report.aborted.length || report.needsReview.length) {
        console.warn(
          `[wiki-access] recovered ${report.committed.length} committed / ${report.aborted.length} aborted / ${report.needsReview.length} needs-review access operation(s)`
        );
      }
    } catch (error) {
      console.warn("[wiki-access] access operation recovery failed; the hold stays in place:", error);
    }
  });
  // Spec 190 §8.2 — continuous discovery worker. It only queries a database for
  // connections whose operator enabled the switch, and it keeps its own probe
  // quota so it never competes with `test` / `live-schemas`.
  let stopDiscoveryWorker: () => void = () => undefined;
  app.addHook("onReady", async () => {
    stopDiscoveryWorker = startDiscoveryWorker();
  });
  app.addHook("onClose", async () => {
    stopDiscoveryWorker();
  });
  app.addHook("onClose", async () => {
    stopSelfHeal();
    closeSecurityStore();
    stopOwnReconciler();
    stopProbeInvalidation();
    probeScheduler.close();
  });
  // P1-63 — shared Web admit barrier before auth (probes are not business in-flight).
  app.addHook("onRequest", async (request, reply) => {
    const pathOnly = (request.url.split("?")[0] ?? request.url).split("#")[0] ?? "";
    if (
      pathOnly === "/api/livez" ||
      pathOnly === "/api/readyz" ||
      pathOnly === "/api/health" ||
      pathOnly === "/api/version" ||
      !pathOnly.startsWith("/api/")
    ) {
      return;
    }
    const admitted = tryAdmitBusinessWork();
    if (!admitted.ok) {
      return reply.status(503).send({
        ok: false,
        error: { code: SERVICE_DRAINING, message: SERVICE_DRAINING_MESSAGE }
      });
    }
    const ticket = admitted.ticket;
    (request as FastifyRequest & { lucyDrainTicket?: AdmitTicket }).lucyDrainTicket = ticket;
    // Default retire on response finish. Adapters may replace settle via
    // registerSettle before the first await; bare client disconnect does not retire.
    let retired = false;
    const retire = () => {
      if (retired) return;
      retired = true;
      void ticket.retireWhenSettled();
    };
    reply.raw.on("finish", retire);
  });

  // REQ-0262 SC-02: reject conflicting canonical/legacy gateway headers at the edge.
  app.addHook("onRequest", async (request) => {
    assertNoAmbiguousInboundGatewayHeaders(request.headers);
  });

  app.addHook("onRequest", requireWebuiAuthHook);
  registerDutyHooks(app);

  app.setErrorHandler((error: SupportedError, request, reply) => {
    // REQ-0262 SC-02: conflicting X-Gateway-* / x-lucy-* headers fail closed (names only, never values).
    if (error instanceof AmbiguousProtocolHeaderError || error.code === AMBIGUOUS_PROTOCOL_HEADER) {
      const ambiguous =
        error instanceof AmbiguousProtocolHeaderError
          ? ambiguousHeaderLogFields(error)
          : { code: AMBIGUOUS_PROTOCOL_HEADER };
      request.log.warn(ambiguous, "AMBIGUOUS_PROTOCOL_HEADER");
      const detail =
        error instanceof AmbiguousProtocolHeaderError ? error.detail : undefined;
      reply.status(400).send({
        ok: false,
        error: {
          code: AMBIGUOUS_PROTOCOL_HEADER,
          message: "协议头取值冲突，请求已拒绝",
          ...(detail ? { detail } : {})
        }
      } satisfies ErrorEnvelope);
      return;
    }
    // P1-75 §2.5.1: A-class display refusals are 200 `pending`, never a retryable 503.
    if (replyIfDegradedRead(error, request, reply)) return;
    if (error.code === "FST_ERR_CTP_BODY_TOO_LARGE") {
      const limitMiB = request.routeOptions.bodyLimit / 1024 / 1024;
      reply.status(413).send({
        ok: false,
        error: {
          code: error.code,
          message: `请求体超过 ${limitMiB} MiB 上限，请减少本次提交内容后重试。`
        }
      } satisfies ErrorEnvelope);
      return;
    }
    if (error.code === FRONTMATTER_ENGINE_FORBIDDEN) {
      // V-08: reads of an already-stored file are 422; upload/save/restore are 400.
      const reading = request.method === "GET";
      reply.status(reading ? 422 : 400).send({
        ok: false,
        error: {
          code: "WIKI_FRONTMATTER_UNSUPPORTED",
          message: reading ? "仅支持 YAML 格式的文档属性，请修复该文档后再读取。" : "仅支持 YAML 格式的文档属性。"
        }
      } satisfies ErrorEnvelope);
      return;
    }
    const statusCode = error.statusCode ?? 500;
    const code = error.code ?? (statusCode === 500 ? "INTERNAL" : "BAD_REQUEST");
    const payload: ErrorEnvelope = {
      ok: false,
      error: {
        code,
        message: error.message || "Internal server error"
      }
    };
    const detail = supportedErrorDetail(error);
    if (detail !== undefined) {
      payload.error.detail = detail;
    }
    // P1-89 D8 — 错误携带 data（如 nextSteps）时原样透传到响应顶层。
    const errorData = (error as { data?: unknown }).data;
    if (errorData !== undefined && errorData !== null && typeof errorData === "object") {
      payload.data = errorData;
    }
    const retryAfter = (error as { retryAfterSeconds?: unknown }).retryAfterSeconds;
    if (typeof retryAfter === "number") reply.header("Retry-After", String(retryAfter));
    // P0-1：忙碌原因（固定枚举，无敏感信息）随响应头返回，供现场与 UAT 归因。
    const busyReason = (error as { reason?: unknown }).reason;
    if (code === "DISPLAY_SNAPSHOT_BUSY" && typeof busyReason === "string") setBusyReasonHeaders(reply, busyReason);

    reply.status(statusCode).send(payload);
  });

  // P1-61 — probe handlers read only in-memory lifecycle + published diagnostics.
  // P1-63 — probes are not business in-flight; DRAINING → readyz 503; livez 200
  // while listening; health keeps diagnostic semantics.
  app.get("/api/livez", { logLevel: "silent" }, async () => ({ ok: true }));

  app.get("/api/readyz", async (_request, reply) => {
    const { data, diagnostics } = probeDataFromMemory(processIdentity, diagnosticSnapshot);
    if (!isWebuiReady()) {
      reply.code(503);
      const phase = getProcessLifecyclePhase();
      const reason =
        phase === "DRAINING" || phase === "STOPPING" || phase === "STOPPED" ? "draining" : "warming_up";
      return { ok: false, reason, data, diagnostics };
    }
    // P1-81 SC-03 — an instance that declared itself stuck must not keep reporting ready.
    if (isSelfHealNotReady()) {
      reply.code(503);
      return { ok: false, reason: "stuck", data: { ...data, selfHeal: selfHealSnapshot() }, diagnostics };
    }
    return { ok: true, data, diagnostics };
  });

  app.get("/api/health", async () => {
    const { data, diagnostics } = probeDataFromMemory(processIdentity, diagnosticSnapshot);
    const observability = readHealthObservabilitySnapshot();
    const detailReadiness = getCachedDetailReadinessReport();
    return {
      ok: true,
      data: {
        ...data,
        ...observability,
        policySync: readPolicySyncHealthSnapshot(),
        ...(detailReadiness ? { detailReadiness } : {}),
        // REQ-030-072 §3.2: frozen process identity overrides diagnostic data.
        ...publicProcessIdentity
      },
      diagnostics
    };
  });

  app.get("/api/version", async () => {
    return { ok: true, data: { ...publicProcessIdentity } };
  });

  // Test seam: same instance the probe routes close over (avoids ESM dual-bind flakes).
  (app as { diagnosticSnapshot?: DiagnosticSnapshotService }).diagnosticSnapshot = diagnosticSnapshot;

  app.get("/api/project", async () => {
    const projectRoot = await resolveProjectRoot();
    return {
      ok: true,
      data: await readUnifiedProject(projectRoot, { partitionSummary: true })
    };
  });

  app.get("/api/sources", async (request, reply) => withRequestTiming(request, async () => {
    beginGovernanceListRead();
    try {
      const projectRoot = await resolveProjectRoot();
      // Spec 195 §6 — the request budget covers the whole request: at most
      // three attempts and one shared recovery wait.
      const snapshot = await getSourcesDisplaySnapshot(projectRoot, displayBudgetFor(request));
      noteGovernanceReadServed();
      return reply.type("application/json; charset=utf-8").send(sourcesResponseBody(snapshot));
    } finally {
      endGovernanceListRead();
    }
  }));

  app.get<{
    Params: { conn: string; schema: string; table: string };
  }>("/api/sources/:conn/:schema/:table", async (request) => {
    const projectRoot = await resolveProjectRoot();
    const { conn, schema, table } = request.params;
    return {
      ok: true,
      data: await readSource(projectRoot, conn, schema, table)
    };
  });

  app.put<{
    Params: { conn: string; schema: string; table: string };
    Body: {
      patch?: TablePatch;
      dryRun?: boolean;
      restoredFromVersionId?: string;
      acknowledgeQueryBindRisk?: boolean;
    };
  }>("/api/sources/:conn/:schema/:table", async (request, reply) => {
    // P1-89 D2/D8 — 合同外顶层字段显式 400，不再静默忽略。
    assertAllowedKeys(
      request.body,
      ["patch", "dryRun", "restoredFromVersionId", "acknowledgeQueryBindRisk"],
      "INVALID_SOURCE_PATCH_BODY",
      "修改表描述请用 patch.tableDescription，列描述请用 patch.columns[].description，详见 03-api-spec.md PUT 小节",
      ["PUT /api/sources/<conn>/<schema>/<table> with { patch: { tableDescription }, dryRun }"]
    );
    const dryRun = request.body?.dryRun !== false;
    const projectRoot = await resolveProjectRoot();
    const { conn, schema, table } = request.params;
    const patch = request.body?.patch ?? {};
    if (dryRun) {
      const data = await previewSourcePatch(projectRoot, conn, schema, table, patch);
      // P1-89 D5 — dryRun 显式返回无变更信号。
      return reply.send({ ok: true, data: { ...data, noChanges: data.files.length === 0 } });
    }

    // P1-89 D1 — 零文件预览短路：不写盘，不创建版本快照，不登记 changedSources，
    // 不触发显示缓存失效；validation 仍返回当前源有效性。
    const pending = await previewSourcePatch(projectRoot, conn, schema, table, patch);
    if (pending.files.length === 0) {
      const validation = await applySharedSemanticLegality(
        projectRoot,
        { connectionId: conn, schema, table },
        await validateSource(projectRoot, conn, schema, table)
      );
      const files = await changedFiles(projectRoot, writtenFiles);
      return reply.send({
        ok: true,
        data: { written: false, noChanges: true, writtenFiles: [], validation, changedFiles: files }
      });
    }

    const overlayCandidate = pending.files.find((file) =>
      file.filePath.endsWith(`/${table}.yaml`)
    )?.proposedYaml;
    if (overlayCandidate) {
      try {
        await assertQueryBindAckForSourceWrite(
          projectRoot,
          { connectionId: conn, schema, table },
          overlayCandidate,
          request.body?.acknowledgeQueryBindRisk === true
        );
      } catch (error) {
        if (error instanceof SemanticAssetValidationError) {
          reply.status(error.statusCode);
          return reply.send({
            ok: false,
            error: { code: error.code, message: error.message },
            data: { ...(error.data ?? {}), errors: error.errors }
          });
        }
        throw error;
      }
    }
    const preview = await writeSourcePatch(
      projectRoot,
      conn,
      schema,
      table,
      patch,
      trustedActorFromRequest(request)
    );
    for (const file of preview.files) {
      writtenFiles.push({ filePath: file.filePath });
    }
    changedSources.set(`${conn}/${schema}/${table}`, { conn, schema, table });
    const validation = await applySharedSemanticLegality(
      projectRoot,
      { connectionId: conn, schema, table },
      await validateSource(projectRoot, conn, schema, table)
    );
    const files = await changedFiles(projectRoot, writtenFiles);
    const nextSource = await readSource(projectRoot, conn, schema, table);
    const version = await createTableYamlVersionSnapshot(
      projectRoot,
      conn,
      schema,
      table,
      nextSource.rawYaml,
      {
        operation: request.body?.restoredFromVersionId ? "restore" : "save",
        restoredFromVersionId: request.body?.restoredFromVersionId,
        affectedFiles: preview.files.map((file) => file.filePath)
      }
    );
    return reply.send({
      ok: true,
      data: {
        written: true,
        noChanges: false,
        writtenFiles: preview.files.map((file) => file.filePath),
        validation,
        changedFiles: files,
        version,
        warnings: preview.warnings ?? []
      }
    });
  });

  app.post<{
    Params: { conn: string; schema: string; table: string };
    Body: {
      yaml?: string;
      dryRun?: boolean;
      sourceFileName?: string;
      restoredFromVersionId?: string;
      acknowledgeQueryBindRisk?: boolean;
    };
  }>("/api/sources/:conn/:schema/:table/import", async (request, reply) => {
    // P1-89 D2/D8 — 合同外顶层字段显式 400，不再静默忽略。
    assertAllowedKeys(
      request.body,
      ["yaml", "dryRun", "sourceFileName", "restoredFromVersionId", "acknowledgeQueryBindRisk"],
      "INVALID_SOURCE_PATCH_BODY",
      "导入表 YAML 请传 yaml 字段（单表片段或含 tables.<table> 的 Schema YAML），详见 03-api-spec.md import 小节",
      ["POST /api/sources/<conn>/<schema>/<table>/import with { yaml: \"<table yaml>\", dryRun }"]
    );
    const dryRun = request.body?.dryRun !== false;
    const yaml = request.body?.yaml;
    if (typeof yaml !== "string" || !yaml.trim()) {
      return reply.status(400).send({
        ok: false,
        error: {
          code: "INVALID_IMPORT_YAML",
          message: "Imported YAML must be a non-empty string"
        }
      });
    }
    const projectRoot = await resolveProjectRoot();
    const { conn, schema, table } = request.params;
    if (dryRun) {
      const data = await previewSourceYamlImport(projectRoot, conn, schema, table, yaml);
      // P1-89 D5 — dryRun 显式返回无变更信号。
      return reply.send({ ok: true, data: { ...data, noChanges: data.files.length === 0 } });
    }

    // P1-89 D1 — 零文件预览短路：不写盘，不创建版本快照，不登记 changedSources，
    // 不触发显示缓存失效；被丢弃的 schema 键告警仍随响应透出。
    const pending = await previewSourceYamlImport(projectRoot, conn, schema, table, yaml);
    if (pending.files.length === 0) {
      const validation = await applySharedSemanticLegality(
        projectRoot,
        { connectionId: conn, schema, table },
        await validateSource(projectRoot, conn, schema, table)
      );
      const files = await changedFiles(projectRoot, writtenFiles);
      return reply.send({
        ok: true,
        data: {
          written: false,
          noChanges: true,
          writtenFiles: [],
          validation,
          changedFiles: files,
          warnings: pending.warnings ?? []
        }
      });
    }

    const overlayCandidate = pending.files.find((file) =>
      file.filePath.endsWith(`/${table}.yaml`)
    )?.proposedYaml;
    const droppedKeys =
      pending.warnings
        ?.filter((warning) => warning.code === "IMPORT_SCHEMA_KEYS_IGNORED")
        .flatMap((warning) => warning.keys ?? []) ?? [];
    if (overlayCandidate) {
      try {
        await assertQueryBindAckForSourceWrite(
          projectRoot,
          { connectionId: conn, schema, table },
          overlayCandidate,
          request.body?.acknowledgeQueryBindRisk === true,
          droppedKeys
        );
      } catch (error) {
        if (error instanceof SemanticAssetValidationError) {
          reply.status(error.statusCode);
          return reply.send({
            ok: false,
            error: { code: error.code, message: error.message },
            data: { ...(error.data ?? {}), errors: error.errors }
          });
        }
        throw error;
      }
    }
    const preview = await writeSourceYamlImport(projectRoot, conn, schema, table, yaml, trustedActorFromRequest(request));
    for (const file of preview.files) {
      writtenFiles.push({ filePath: file.filePath });
    }
    changedSources.set(`${conn}/${schema}/${table}`, { conn, schema, table });
    const validation = await applySharedSemanticLegality(
      projectRoot,
      { connectionId: conn, schema, table },
      await validateSource(projectRoot, conn, schema, table)
    );
    const files = await changedFiles(projectRoot, writtenFiles);
    const nextSource = await readSource(projectRoot, conn, schema, table);
    const version = await createTableYamlVersionSnapshot(
      projectRoot,
      conn,
      schema,
      table,
      nextSource.rawYaml,
      {
        operation: request.body?.restoredFromVersionId ? "restore" : "import",
        sourceFileName: request.body?.sourceFileName,
        restoredFromVersionId: request.body?.restoredFromVersionId,
        affectedFiles: preview.files.map((file) => file.filePath)
      }
    );
    return reply.send({
      ok: true,
      data: {
        written: true,
        noChanges: false,
        writtenFiles: preview.files.map((file) => file.filePath),
        validation,
        changedFiles: files,
        version,
        warnings: preview.warnings ?? []
      }
    });
  });

  app.get<{
    Params: { conn: string; schema: string; table: string };
  }>("/api/sources/:conn/:schema/:table/versions", async (request) => {
    const projectRoot = await resolveProjectRoot();
    const { conn, schema, table } = request.params;
    return {
      ok: true,
      data: await listTableYamlVersions(projectRoot, conn, schema, table)
    };
  });

  app.get<{
    Params: { conn: string; schema: string; table: string; versionId: string };
  }>("/api/sources/:conn/:schema/:table/versions/:versionId", async (request) => {
    const projectRoot = await resolveProjectRoot();
    const { conn, schema, table, versionId } = request.params;
    const current = await readSource(projectRoot, conn, schema, table);
    return {
      ok: true,
      data: await readTableYamlVersion(projectRoot, conn, schema, table, versionId, current.rawYaml)
    };
  });

  app.post<{
    Params: { conn: string; schema: string; table: string; versionId: string };
  }>("/api/sources/:conn/:schema/:table/versions/:versionId/restore/preview", async (request) => {
    const projectRoot = await resolveProjectRoot();
    const { conn, schema, table, versionId } = request.params;
    const current = await readSource(projectRoot, conn, schema, table);
    return {
      ok: true,
      data: await previewTableYamlVersionRestore(projectRoot, conn, schema, table, versionId, current.rawYaml)
    };
  });

  app.post<{
    Params: { conn: string; schema: string; table: string; versionId: string };
  }>("/api/sources/:conn/:schema/:table/versions/:versionId/restore", async (request) => {
    const projectRoot = await resolveProjectRoot();
    const { conn, schema, table, versionId } = request.params;
    const current = await readSource(projectRoot, conn, schema, table);
    return {
      ok: true,
      data: await restoreTableYamlVersionDraft(projectRoot, conn, schema, table, versionId, current.rawYaml)
    };
  });

  app.post<{
    Params: { conn: string; schema: string; table: string };
  }>("/api/sources/:conn/:schema/:table/validate", async (request) => {
    const projectRoot = await resolveProjectRoot();
    const { conn, schema, table } = request.params;
    return {
      ok: true,
      data: await applySharedSemanticLegality(
        projectRoot,
        { connectionId: conn, schema, table },
        await validateSource(projectRoot, conn, schema, table)
      )
    };
  });

  app.post<{
    Params: { conn: string; schema: string };
    Body: { table?: string; yaml?: string; dryRun?: boolean };
  }>("/api/schema-manifests/:conn/:schema/tables", async (request, reply) => {
    // P1-90 D8 — 合同外顶层字段显式 400（create-only 按表追加端点）。
    assertAllowedKeys(
      request.body,
      ["table", "yaml", "dryRun"],
      "INVALID_SCHEMA_APPEND_BODY",
      "仅支持 table / yaml / dryRun 字段，详见 03-api-spec.md schema-manifests 小节",
      ["POST /api/schema-manifests/<conn>/<schema>/tables with { table, yaml, dryRun }"]
    );
    const table = request.body?.table ?? "";
    const yaml = request.body?.yaml;
    if (!table || typeof yaml !== "string" || !yaml.trim()) {
      return reply.status(400).send({
        ok: false,
        error: { code: "INVALID_SCHEMA_APPEND_BODY", message: "需要 table 与非空 yaml 字段" },
        data: {
          allowedKeys: ["table", "yaml", "dryRun"],
          nextSteps: ["POST /api/schema-manifests/<conn>/<schema>/tables with { table, yaml, dryRun }"]
        }
      });
    }
    const dryRun = request.body?.dryRun !== false;
    const projectRoot = await resolveProjectRoot();
    const { conn, schema } = request.params;
    const plan = await planSchemaManifestAppend(projectRoot, conn, schema, table, yaml);
    if (dryRun) {
      return reply.send({
        ok: true,
        data: {
          diff: plan.diff,
          proposedYaml: plan.proposedYaml,
          files: [{ filePath: plan.relPath, diff: plan.diff, proposedYaml: plan.proposedYaml }],
          noChanges: false,
          warnings: plan.warnings
        }
      });
    }
    await writeSchemaManifestAppend(projectRoot, conn, schema, table, plan, trustedActorFromRequest(request));
    writtenFiles.push({ filePath: plan.relPath });
    changedSources.set(`${conn}/${schema}/${table}`, { conn, schema, table });
    // P1-90 — 静态目录重载，使 /api/sources 立即可见新表。
    await reloadCatalog(projectRoot);
    const validation = await applySharedSemanticLegality(
      projectRoot,
      { connectionId: conn, schema, table },
      await validateSource(projectRoot, conn, schema, table)
    );
    const files = await changedFiles(projectRoot, writtenFiles);
    return reply.send({
      ok: true,
      data: {
        written: true,
        noChanges: false,
        writtenFiles: [plan.relPath],
        validation,
        changedFiles: files,
        warnings: plan.warnings,
        nextSteps: [`PUT /api/connections/${conn}/enabled-tables`, "POST /api/semantic-assets/reindex"]
      }
    });
  });

  // P1-91 F-a — per-table overlay 只读盘点（消除盲删缺口）。
  app.get<{
    Querystring: { conn?: string };
  }>("/api/semantic-assets/overlays", async (request, reply) => {
    const query = request.query ?? {};
    const unknownKeys = Object.keys(query).filter((key) => key !== "conn");
    if (unknownKeys.length > 0) {
      return reply.status(400).send({
        ok: false,
        error: {
          code: "INVALID_OVERLAY_LIST_QUERY",
          message: `无法识别的查询参数 ${unknownKeys.join("、")}；仅支持 conn`
        },
        data: {
          allowedKeys: ["conn"],
          nextSteps: ["GET /api/semantic-assets/overlays?conn=<conn>"]
        }
      });
    }
    const conn = typeof query.conn === "string" && query.conn.trim() ? query.conn.trim() : undefined;
    try {
      const items = await listPerTableOverlays(await resolveProjectRoot(), conn);
      return reply.send({ ok: true, data: { items } });
    } catch (error) {
      if (error instanceof OverlayDeleteForbiddenError) {
        return reply.status(error.statusCode).send({
          ok: false,
          error: { code: error.code, message: error.message }
        });
      }
      throw error;
    }
  });

  // P1-91 F-a（OQ-6）— per-table overlay 受控删除（standalone 直删；业务合并型需显式确认）。
  app.delete<{
    Params: { conn: string; sourceName: string };
    Querystring: { dryRun?: string; confirmBusinessOverlayDelete?: string };
  }>("/api/semantic-assets/overlay/:conn/:sourceName", async (request, reply) => {
    try {
      assertAllowedKeys(
        request.query,
        ["dryRun", "confirmBusinessOverlayDelete"],
        "INVALID_OVERLAY_DELETE_QUERY",
        "仅支持 dryRun / confirmBusinessOverlayDelete 查询参数",
        ["DELETE /api/semantic-assets/overlay/<conn>/<sourceName>?dryRun=false"]
      );
    } catch (error) {
      const data = (error as { data?: unknown }).data;
      return reply.status(400).send({
        ok: false,
        error: { code: "INVALID_OVERLAY_DELETE_QUERY", message: (error as Error).message },
        ...(data && typeof data === "object" ? { data } : {})
      });
    }
    const { conn, sourceName } = request.params;
    const dryRun = request.query.dryRun !== "false";
    const confirmBusinessOverlayDelete = request.query.confirmBusinessOverlayDelete === "true";
    const projectRoot = await resolveProjectRoot();
    try {
      const outcome = await previewPerTableOverlayDelete(projectRoot, conn, sourceName);
      if (outcome.kind === "merge_overlay" && !confirmBusinessOverlayDelete) {
        throw new OverlayBusinessEnrichmentProtectedError(
          "目标为业务合并型 overlay（不含 table/sql），删除将清空该表业务口径（grain/measures/segments）。",
          outcome.kind,
          ["确认清空业务口径请传 confirmBusinessOverlayDelete=true 重试"]
        );
      }
      if (dryRun) {
        return reply.send({
          ok: true,
          data: {
            diff: outcome.diff,
            files: [outcome.relPath],
            noChanges: false,
            kind: outcome.kind,
            dryRun: true
          }
        });
      }
      await deletePerTableOverlay(projectRoot, conn, sourceName, outcome, trustedActorFromRequest(request));
      await reloadCatalog(projectRoot);
      return reply.send({
        ok: true,
        data: {
          deleted: true,
          noChanges: false,
          deletedFiles: [outcome.relPath],
          kind: outcome.kind,
          fallback:
            outcome.kind === "standalone"
              ? "该表读取已回落 Schema Manifest 定义"
              : "该表业务合并口径已清除",
          nextSteps: ["POST /api/semantic-assets/reindex"]
        }
      });
    } catch (error) {
      if (error instanceof OverlayNotFoundError || error instanceof OverlayDeleteForbiddenError) {
        return reply.status(error.statusCode).send({
          ok: false,
          error: { code: error.code, message: error.message }
        });
      }
      if (error instanceof OverlayBusinessEnrichmentProtectedError) {
        return reply.status(error.statusCode).send({
          ok: false,
          error: { code: error.code, message: error.message },
          data: error.data
        });
      }
      throw error;
    }
  });

  /**
   * GET /api/diff-summary — REQ-0150 light pending summary for the /overview
   * "待处理事项" region. Count + digest only: unlike /api/diff this never
   * reads per-file diff evidence (no buildPendingChangedFiles / no
   * readPublishEvidence), so the overview does not download the whole batch
   * just to show a count. The publish workbench keeps using the full
   * /api/diff, which shares the same snapshot generation.
   *
   * `complete`/`baselineState` are always surfaced: an incomplete scan or a
   * broken baseline must never be dressed up as "no pending files" (the
   * publish-workbench-state invariant), so the client can refuse to show a
   * fabricated zero.
   */
  app.get("/api/diff-summary", async () => {
    const projectRoot = await resolveProjectRoot();
    const contentPaths = await resolveContentPaths(projectRoot);
    const scan = await scanPublishContent(projectRoot, contentPaths);
    const snapshot = await readPublishPendingSnapshot(projectRoot, contentPaths, { scan });
    return {
      ok: true,
      data: {
        pendingFileCount: snapshot.changes.length,
        pendingDigest: snapshot.pendingDigest,
        complete: snapshot.complete,
        baselineState: snapshot.baselineState
      }
    };
  });

  app.get("/api/diff", async (request, reply) => {
    const controller = new AbortController();
    const ticket = (request as FastifyRequest & { lucyDrainTicket?: AdmitTicket }).lucyDrainTicket;
    const close = () => {
      if (reply.raw.writableFinished) return;
      controller.abort();
      void ticket?.retireWhenSettled();
    };
    reply.raw.once("close", close);
    const result = runPublishDiff(async (analyze, signal) => {
      const projectRoot = await resolveProjectRoot();
      const contentPaths = await resolveContentPaths(projectRoot);
      let mirrorOnlySemanticFiles: string[] = [];
      let mirrorDriftTruncated = false;
      try {
        const layout = await collectContentLayout(projectRoot, contentPaths);
        mirrorOnlySemanticFiles = mirrorOnlySemanticRelPaths(layout);
        mirrorDriftTruncated = layout.driftTruncated;
      } catch {
        // Spec 180: drift is advisory and must not fail the pending-change read.
      }
      signal.throwIfAborted();
      // One shared scan for both snapshot and evidence. Only the worker's
      // final drift check re-reads content independently of the scan cache.
      const scan = await scanPublishContent(projectRoot, contentPaths);
      if (scan.truncated || scan.problems.some(issue => issue.reason === "file_too_large")) {
        throw new PublishDiffError("LIMIT");
      }
      if (scan.problems.length > 0) throw new PublishDiffError("UNAVAILABLE");
      signal.throwIfAborted();
      const snapshot = await readPublishPendingSnapshot(projectRoot, contentPaths, { scan });
      const files = await buildPendingChangedFiles(projectRoot, snapshot, scan, contentPaths, signal);
      const impact = await analyze({ projectRoot, configDir: contentPaths.configDir, snapshot });
      if (await resolveProjectRoot() !== projectRoot ||
          (await resolveContentPaths(projectRoot)).configDir !== contentPaths.configDir) {
        throw new PublishDiffError("CHANGED");
      }
      const body = JSON.stringify({
        ok: true,
        data: {
          files,
          pendingDigest: snapshot.pendingDigest,
          baselineState: snapshot.baselineState,
          baselineGeneration: snapshot.baselineGeneration,
          impact,
          evalDomains: mapImpactToEvalDomains(impact),
          mirrorOnlySemanticFiles,
          mirrorDriftTruncated
        }
      });
      checkDiffSize(Buffer.byteLength(body));
      return body;
    }, controller.signal, ticket);
    if (reply.raw.destroyed) close();
    const body = await result;
    return reply.type("application/json; charset=utf-8").send(body);
  });

  /**
   * GET /api/publish-workbench/evidence
   *
   * Resolve ONE evidence reference from the impact model into its content.
   * The reference names a logical path that must be inside the current
   * snapshot or the current baseline — the server never reads an arbitrary
   * path from a client-supplied string.
   */
  app.get<{
    Querystring: { ref?: string };
  }>("/api/publish-workbench/evidence", async (request, reply) => {
    const projectRoot = await resolveProjectRoot();
    const ref = typeof request.query.ref === "string" ? request.query.ref : "";
    if (!ref) {
      reply.status(400);
      return reply.send({
        ok: false,
        error: { code: "EVIDENCE_REF_REQUIRED", message: "缺少证据引用。" }
      });
    }
    const evidence = await readPublishEvidence(projectRoot, ref);
    if (!evidence) {
      reply.status(404);
      return reply.send({
        ok: false,
        error: { code: "EVIDENCE_NOT_FOUND", message: "证据不存在或已过期，请重新预览。" }
      });
    }
    return { ok: true, data: evidence };
  });

  app.post("/api/validate-changed", async () => {
    const projectRoot = await resolveProjectRoot();
    // Spec §6 — the validation scope is derived from the SAME content snapshot
    // the list and the confirmation use, not from an in-process set of written
    // files. A file edited outside this process is validated too.
    const snapshot = await readPublishPendingSnapshot(projectRoot);
    const results: Array<{ conn: string; schema: string; table: string; validation: ValidationResult }> = [];
    if (!snapshot.complete || snapshot.baselineState === "needs_verification") {
      throw new SemanticAssetValidationError("VALIDATION_GATE_FAILED", "待发布范围不完整，请核对基线后重试。", [], 422);
    }
    try {
      const batch = await resolvePendingValidationTargets(projectRoot, snapshot);
      if (batch) {
        for (const { conn, schema, table } of batch.targets) {
          const validation = await validateSource(projectRoot, conn, schema, table);
          const contracts = await readChangedSourceColumnContracts(projectRoot, conn, schema, table);
          const withContract = applyColumnTypeContractToValidation(validation, contracts);
          results.push({
            conn,
            schema,
            table,
            validation: await applySharedSemanticLegality(
              projectRoot,
              { connectionId: conn, schema, table },
              withContract,
              batch
            )
          });
        }
        // One index per read-only batch. Never reuse it for a publish or a subsequent request.
        const current = await readPublishPendingSnapshot(projectRoot, undefined, { bypassCache: true });
        if (!current.complete || current.pendingDigest !== snapshot.pendingDigest ||
            current.baselineState !== snapshot.baselineState) throw new PublishDiffError("CHANGED");
      }
    } catch (error) {
      if (error instanceof PublishDiffError) throw error;
      if (error instanceof SemanticIdentityError || (error instanceof Error && /YamlParseError|YAMLParseError/.test(error.name))) {
        throw new SemanticAssetValidationError(
          "VALIDATION_GATE_FAILED", "无法解析或唯一确定待校验表，请核对语义清单后重试。", [], 422
        );
      }
      throw new PublishDiffError("UNAVAILABLE");
    }
    const exposure = await prepareExposurePublication(projectRoot, snapshot);
    for (const conflict of [...await pendingJoinExposureViolations(projectRoot, snapshot), ...exposure.conflicts]) {
      results.push({
        conn: conflict.connectionId, schema: conflict.schema, table: conflict.sourceName,
        validation: { ok: false, exitCode: 1, stdout: "", stderr: conflict.message, issues: [{ message: conflict.message }] }
      });
    }
    // Manifest-only changes have no overlay validator. Report each verified
    // pending source without masking an existing failure for the same table.
    const prepared = await preparePendingJoins(projectRoot, snapshot);
    const ledgerTargets = exposure.files.map(f => ({ conn: f.connectionId, schema: f.schema, table: f.sourceName }));
    for (const target of [...prepared?.targets ?? [], ...ledgerTargets]) {
      if (!results.some(r => r.conn === target.conn && r.schema === target.schema && r.table === target.table)) {
        results.push({
          ...target,
          validation: { ok: true, exitCode: 0, stdout: "", stderr: "", issues: [] }
        });
      }
    }
    return {
      ok: true,
      data: {
        results,
        pendingDigest: snapshot.pendingDigest,
        baselineState: snapshot.baselineState
      }
    };
  });

  app.get("/api/wiki", async (request) => {
    const projectRoot = await resolveProjectRoot();
    // One aggregate response: every row carries its authorization status and
    // the Role / Agent configuration is read exactly once (Spec 193 §6.1).
    const snapshot = await loadWikiAccessConfigSnapshot(projectRoot);
    // REQ-0160 SC-07 — ONE full scan per request (cached, TTL ≤ 60s);
    // directories derive from the same summary plane, never a second scan.
    const bases = await getWikiSummariesCached(projectRoot);
    const [pages, directories] = await Promise.all([
      listWiki(projectRoot, snapshot, bases),
      listWikiDirectories(projectRoot, bases)
    ]);
    return {
      ok: true,
      data: {
        ...visibleWiki(request, pages, directories),
        role_channel_version: snapshot.role_channel_version
      }
    };
  });

  app.post<{
    Body: WikiDirectoryCreateInput;
  }>("/api/wiki/directories", async (request) => {
    const projectRoot = await resolveProjectRoot();
    const result = await createWikiDirectory(projectRoot, request.body);
    writtenFiles.push({ filePath: "wiki/.lucy-directories.json" });
    writtenFiles.push({ filePath: result.filePath });
    return {
      ok: true,
      data: result
    };
  });

  app.post<{
    Body: WikiDirectoryRenameInput;
  }>("/api/wiki/directories/rename/preview", async (request) => {
    const projectRoot = await resolveProjectRoot();
    return {
      ok: true,
      data: await previewWikiDirectoryRename(projectRoot, request.body ?? { sourcePath: "", newName: "" })
    };
  });

  app.post<{
    Body: WikiDirectoryRenameInput;
  }>("/api/wiki/directories/rename", async (request) => {
    const projectRoot = await resolveProjectRoot();
    const result = await renameWikiDirectory(
      projectRoot,
      request.body ?? { sourcePath: "", newName: "" }
    );
    for (const filePath of result.writtenFiles) {
      writtenFiles.push({ filePath });
    }
    return {
      ok: true,
      data: result
    };
  });

  app.delete<{
    Params: { path: string };
  }>("/api/wiki/directories/:path", async (request) => {
    const projectRoot = await resolveProjectRoot();
    const result = await deleteWikiDirectory(projectRoot, request.params.path);
    writtenFiles.push({ filePath: "wiki/.lucy-directories.json" });
    writtenFiles.push({ filePath: result.filePath });
    return {
      ok: true,
      data: result
    };
  });

  app.delete<{
    Params: { key: string };
    Querystring: { expected_version?: string };
  }>("/api/wiki/:key", async (request) => {
    const projectRoot = await resolveProjectRoot();
    const result = await deleteWiki(
      projectRoot,
      request.params.key,
      trustedActorFromRequest(request),
      request.query?.expected_version
    );
    writtenFiles.push({ filePath: result.filePath });
    writtenFiles.push({ filePath: "wiki/.lucy-history/index.json" });
    return {
      ok: true,
      data: result
    };
  });

  app.post<{
    Params: { key: string };
    Body: { targetDirectory?: string };
  }>("/api/wiki/:key/move/preview", async (request) => {
    const projectRoot = await resolveProjectRoot();
    const targetDirectory = request.body?.targetDirectory ?? "";
    return {
      ok: true,
      data: await previewWikiMove(projectRoot, request.params.key, targetDirectory)
    };
  });

  app.post<{
    Params: { key: string };
    Body: WikiMoveInput & { expected_version?: string };
  }>("/api/wiki/:key/move", async (request, reply) => {
    const projectRoot = await resolveProjectRoot();
    const targetDirectory = request.body?.targetDirectory ?? "";
    const result = await moveWiki(
      projectRoot,
      request.params.key,
      targetDirectory,
      trustedActorFromRequest(request),
      request.body?.expected_version
    );
    writtenFiles.push({ filePath: result.filePath });
    writtenFiles.push({ filePath: "wiki/.lucy-history/index.json" });
    writtenFiles.push({ filePath: "wiki/.lucy-directories.json" });
    return reply.send({ ok: true, data: result });
  });

  app.get<{
    Params: { key: string };
  }>("/api/wiki/:key/raw", async (request, reply) => {
    const projectRoot = await resolveProjectRoot();
    const page = await readWiki(projectRoot, request.params.key);
    reply
      .header("Content-Type", "text/markdown; charset=utf-8")
      .header("Content-Disposition", `attachment; filename="${path.posix.basename(page.key)}"`);
    // The reply MUST be returned. A handler that sends and then falls through makes
    // Fastify send a SECOND response: `reply.sent` is only true once the response has
    // ENDED, so the framework's own send races the first one and `writeHead` throws
    // `ERR_HTTP_HEADERS_SENT` from the onSend hook chain — an uncaught exception that
    // kills the whole server process. A plain wiki download could therefore take the
    // instance down.
    return reply.send(page.rawMarkdown);
  });

  app.post<{
    Body: WikiUploadInput;
  }>("/api/wiki/upload/preview", async (request) => {
    const projectRoot = await resolveProjectRoot();
    return {
      ok: true,
      data: await previewWikiUpload(projectRoot, request.body)
    };
  });

  app.post<{
    Body: WikiUploadInput;
  }>("/api/wiki/upload/commit", async (request) => {
    const projectRoot = await resolveProjectRoot();
    const preview = await commitWikiUpload(projectRoot, request.body, trustedActorFromRequest(request));
    writtenFiles.push({ filePath: preview.filePath });
    writtenFiles.push({ filePath: "wiki/.lucy-history/index.json" });
    return {
      ok: true,
      data: preview
    };
  });

  app.get<{
    Params: { key: string };
  }>("/api/wiki/:key/versions", async (request) => {
    const projectRoot = await resolveProjectRoot();
    return {
      ok: true,
      data: await listWikiVersions(projectRoot, request.params.key)
    };
  });

  app.get<{
    Params: { key: string; versionId: string };
  }>("/api/wiki/:key/versions/:versionId", async (request) => {
    const projectRoot = await resolveProjectRoot();
    return {
      ok: true,
      data: await readWikiVersion(projectRoot, request.params.key, request.params.versionId)
    };
  });

  app.post<{
    Params: { key: string; versionId: string };
  }>("/api/wiki/:key/versions/:versionId/restore/preview", async (request) => {
    const projectRoot = await resolveProjectRoot();
    return {
      ok: true,
      data: await previewWikiVersionRestore(projectRoot, request.params.key, request.params.versionId)
    };
  });

  app.post<{
    Params: { key: string; versionId: string };
    Body: { expected_version?: string };
  }>("/api/wiki/:key/versions/:versionId/restore", async (request) => {
    const projectRoot = await resolveProjectRoot();
    const result = await restoreWikiVersion(
      projectRoot,
      request.params.key,
      request.params.versionId,
      trustedActorFromRequest(request),
      request.body?.expected_version
    );
    writtenFiles.push({ filePath: result.filePath });
    writtenFiles.push({ filePath: "wiki/.lucy-history/index.json" });
    return {
      ok: true,
      data: result
    };
  });

  // ─── Spec 193: business Wiki access management ────────────────────────────
  //
  // The authorization of a document is an object fact of its Markdown file.
  // These routes manage it WITHOUT touching the body.

  app.get<{
    Params: { key: string };
  }>("/api/wiki/:key/access", async (request) => {
    const projectRoot = await resolveProjectRoot();
    return {
      ok: true,
      data: await getWikiAccessSummary(projectRoot, request.params.key)
    };
  });

  app.post<{
    Params: { key: string };
    Body: { allowed_roles?: unknown; expected_version?: string };
  }>("/api/wiki/:key/access/preview", async (request) => {
    const projectRoot = await resolveProjectRoot();
    return {
      ok: true,
      data: await previewWikiAccess(projectRoot, request.params.key, {
        allowed_roles: request.body?.allowed_roles,
        expected_version: request.body?.expected_version
      })
    };
  });

  app.put<{
    Params: { key: string };
    Body: { allowed_roles?: unknown; expected_version?: string; preview_digest?: string };
  }>("/api/wiki/:key/access", async (request) => {
    const projectRoot = await resolveProjectRoot();
    const result = await saveWikiAccess(
      projectRoot,
      request.params.key,
      {
        allowed_roles: request.body?.allowed_roles,
        expected_version: request.body?.expected_version,
        preview_digest: request.body?.preview_digest
      },
      trustedActorFromRequest(request)
    );
    writtenFiles.push({ filePath: `wiki/${request.params.key}` });
    writtenFiles.push({ filePath: "wiki/.lucy-history/index.json" });
    return {
      ok: true,
      data: result
    };
  });

  app.post<{
    Body: {
      items?: Array<{ key: string; expected_version?: string }>;
      action?: unknown;
      operation_id?: string;
    };
  }>("/api/wiki/access/batch/preview", async (request) => {
    const projectRoot = await resolveProjectRoot();
    return {
      ok: true,
      data: await previewWikiAccessBatch(projectRoot, {
        items: request.body?.items,
        action: request.body?.action,
        operation_id: request.body?.operation_id
      })
    };
  });

  app.post<{
    Body: {
      operation_id?: string;
      plan_digest?: string;
      idempotency_key?: string;
      items?: Array<{ key: string; expected_version?: string }>;
      action?: unknown;
      confirmed_empty?: boolean;
      confirmed_all?: boolean;
    };
  }>("/api/wiki/access/batch/commit", async (request) => {
    const projectRoot = await resolveProjectRoot();
    const result = await commitWikiAccessBatch(
      projectRoot,
      {
        operation_id: request.body?.operation_id,
        plan_digest: request.body?.plan_digest,
        idempotency_key: request.body?.idempotency_key,
        items: request.body?.items,
        action: request.body?.action,
        confirmed_empty: request.body?.confirmed_empty,
        confirmed_all: request.body?.confirmed_all
      },
      trustedActorFromRequest(request)
    );
    return {
      ok: true,
      data: result
    };
  });

  app.get<{
    Params: { operationId: string };
  }>("/api/wiki/access/batches/:operationId", async (request, reply) => {
    const result = await getWikiAccessBatchResult(request.params.operationId);
    if (!result) {
      return reply.status(404).send({
        ok: false,
        error: { code: "wiki_batch_not_found", message: "未找到该批量授权操作。" }
      });
    }
    return { ok: true, data: result };
  });

  app.get<{
    Params: { key: string };
  }>("/api/wiki/:key", async (request) => {
    const projectRoot = await resolveProjectRoot();
    return {
      ok: true,
      data: await readWiki(projectRoot, request.params.key)
    };
  });

  app.put<{
    Params: { key: string };
    Body: { dryRun?: boolean; frontmatter?: WikiWriteInput["frontmatter"]; content?: string; expected_version?: string };
  }>("/api/wiki/:key", async (request) => {
    const projectRoot = await resolveProjectRoot();
    const writeInput: WikiWriteInput = {
      frontmatter: request.body?.frontmatter,
      content: request.body?.content,
      expected_version: request.body?.expected_version
    };
    const preview = request.body?.dryRun === false
      ? await guardedWikiSave(request, contentOnly => writeWiki(projectRoot, request.params.key, writeInput, trustedActorFromRequest(request), contentOnly))
      : await previewWikiWrite(projectRoot, request.params.key, writeInput);
    if (request.body?.dryRun === false) {
      writtenFiles.push({ filePath: preview.filePath });
      writtenFiles.push({ filePath: "wiki/.lucy-history/index.json" });
    }
    return {
      ok: true,
      data: preview
    };
  });

  function applyHelpEtag(request: FastifyRequest, reply: FastifyReply, rawEtag: string): boolean {
    const quoted = `"${rawEtag}"`;
    reply.header("ETag", quoted).header("Cache-Control", "public, max-age=0, must-revalidate");
    const inm = request.headers["if-none-match"];
    if (typeof inm === "string" && (inm === quoted || inm === `W/${quoted}` || inm === rawEtag)) {
      reply.code(304).send();
      return true;
    }
    return false;
  }

  app.get("/api/help/handbook", async (request, reply) => {
    const data = await withHelpBrandingHeader(await readHelpHandbookCached());
    if (applyHelpEtag(request, reply, data.etag)) return reply;
    return { ok: true, data };
  });

  app.get("/api/help/nav", async (request, reply) => {
    const data = await withHelpBrandingHeader(await readHelpNav());
    if (applyHelpEtag(request, reply, data.etag)) return reply;
    return { ok: true, data };
  });

  app.get<{
    Params: { pageId: string };
  }>("/api/help/pages/:pageId", async (request, reply) => {
    const rawId = request.params.pageId ?? "";
    if (rawId.endsWith(".md")) {
      const slug = rawId.slice(0, -3);
      try {
        const { page, markdown } = await readHelpPageMarkdown(slug);
        if (applyHelpEtag(request, reply, `${page.etag}:${page.id}`)) return reply;
        return reply.type("text/markdown; charset=utf-8").send(markdown);
      } catch (error) {
        if (error instanceof HelpPageNotFoundError) {
          return reply.code(404).type("text/plain; charset=utf-8").send(`Not found: ${slug}.md\n`);
        }
        throw error;
      }
    }
    const data = await readHelpPage(rawId);
    // JSON and raw Markdown used to share a validator. Keep the original
    // Markdown tag and bind JSON to the envelope actually sent over the wire.
    const body = JSON.stringify({ ok: true, data });
    const digest = createHash("sha256").update(body).digest("hex");
    if (applyHelpEtag(request, reply, `${data.etag}:${data.id}:json-v2:${digest}`)) return reply;
    return reply.type("application/json; charset=utf-8").send(body);
  });

  app.get("/api/help/llms.txt", async (request, reply) => {
    const { text, etag } = await readHelpLlmsTxt();
    if (applyHelpEtag(request, reply, `${etag}:llms`)) return reply;
    return reply.type("text/plain; charset=utf-8").send(text);
  });

  app.get("/api/help/llms-full.txt", async (request, reply) => {
    const { text, etag } = await readHelpLlmsFullTxt();
    if (applyHelpEtag(request, reply, `${etag}:llms-full`)) return reply;
    return reply.type("text/plain; charset=utf-8").send(text);
  });

  app.get<{
    Querystring: { q?: string; limit?: string };
  }>("/api/help/search", async (request) => {
    const rawLimit = request.query.limit;
    const parsedLimit =
      rawLimit === undefined || rawLimit === "" ? undefined : Number.parseInt(rawLimit, 10);
    const limit =
      parsedLimit !== undefined && Number.isFinite(parsedLimit) ? parsedLimit : undefined;
    return {
      ok: true,
      data: await searchHelpHandbookV2(request.query.q ?? "", { limit })
    };
  });

  // Product architecture HTML diagrams (SSOT: docs/user-guide/*.html).
  app.get<{
    Params: { id?: string };
  }>("/api/help/diagrams/:id", async (request, reply) => {
    const diagram = await readHelpDiagram(request.params.id ?? "");
    return reply.type("text/html; charset=utf-8").send(diagram.html);
  });

  app.get<{ Params: { "*": string } }>("/api/help/guide/*", async (request, reply) => {
    const name = request.params["*"];
    const redirectTarget = resolveHelpGuideRedirect(name);
    if (redirectTarget) return reply.redirect(redirectTarget, 302);
    const asset = await readHelpGuideAsset(name);
    reply.type(asset.contentType).header("x-content-type-options", "nosniff");
    if (asset.filename) reply.header("content-disposition", `attachment; filename="${asset.filename}"`);
    return reply.send(asset.body);
  });

  type JoinRoute = { Params: { conn: string; schema: string; table: string } };
  const joinRequest = async <T,>(run: () => Promise<T>) => {
    try {
      return { ok: true, data: await run() };
    } catch (error) {
      // Never propagate an invalid YAML/SQLite payload (or its source text).
      const { code } = error as { code?: string };
      if (code?.startsWith("JOIN_") || code === "INVALID_JOIN_DECISION" ||
        code === "ACTOR_UNRESOLVED" || code === "PUBLISH_COORDINATOR_BUSY") throw error;
      throw Object.assign(new Error("关联请求未完成，请刷新并核对当前配置。"), {
        code: "JOIN_REQUEST_FAILED", statusCode: 503
      });
    }
  };
  app.get<JoinRoute>("/api/sources/:conn/:schema/:table/join-suggestions", async (request) =>
    joinRequest(async () => {
      trustedActorFromRequest(request);
      return readJoinSuggestions(await resolveProjectRoot(), request.params);
    })
  );
  app.post<JoinRoute>("/api/sources/:conn/:schema/:table/join-suggestions/keep", async (request) =>
    joinRequest(async () => decideJoinSuggestion(
      await resolveProjectRoot(), request.params, request.body, "keep", trustedActorFromRequest(request)
    ))
  );
  app.post<JoinRoute>("/api/sources/:conn/:schema/:table/join-suggestions/ignore", async (request) =>
    joinRequest(async () => decideJoinSuggestion(
      await resolveProjectRoot(), request.params, request.body, "ignore", trustedActorFromRequest(request)
    ))
  );
  app.post<JoinRoute>("/api/sources/:conn/:schema/:table/join-suggestions/accept", async (request) =>
    joinRequest(async () => {
      const { conn, schema, table } = request.params;
      const projectRoot = await resolveProjectRoot();
      const result = await decideJoinSuggestion(projectRoot, request.params, request.body, "accept", trustedActorFromRequest(request));
      if (!("saved" in result)) throw new Error("unexpected join decision");
      for (const filePath of result.files) writtenFiles.push({ filePath });
      changedSources.set(`${conn}/${schema}/${table}`, { conn, schema, table });
      try {
        const source = await readSource(projectRoot, conn, schema, table);
        await createTableYamlVersionSnapshot(projectRoot, conn, schema, table, source.rawYaml, {
          operation: "save", affectedFiles: result.files
        });
      } catch {
        // The manifest and terminal audit were already committed. Do not ask the user to replay the write.
        return { saved: true, activated: false, warning: "VERSION_SNAPSHOT_FAILED" };
      }
      return { saved: true, activated: false };
    })
  );

  app.get("/api/joins/candidates", async () => {
    const projectRoot = await resolveProjectRoot();
    return {
      ok: true,
      data: await readJoinCandidates(projectRoot)
    };
  });

  app.put<{
    Body: { candidates?: JoinCandidate[] };
  }>("/api/joins/candidates", async (request) => {
    const projectRoot = await resolveProjectRoot();
    const data = await withPublishCoordinator("semantic_table_save", () =>
      writeJoinCandidates(projectRoot, request.body?.candidates ?? []), { projectRoot });
    writtenFiles.push({ filePath: joinCandidatesPath() });
    return {
      ok: true,
      data
    };
  });

  // ─── Database connection routes ───────────────────────────────────────────

  app.get("/api/connections", async () => {
    const projectRoot = await resolveProjectRoot();
    const connections = await readUnifiedConnections(projectRoot);
    return { ok: true, data: { connections } };
  });

  const VALID_CREATE_DRIVERS = new Set([
    "mysql",
    "postgres",
    "sqlserver",
    "oracle",
    "sqlite",
    "athena",
    "clickhouse",
    "duckdb"
  ]);

  // Spec 124 Phase A: create connection (secret one-shot write + ktx.yaml patch).
  // dryRun defaults to true. No UI in this spike — API + security tests only.
  app.post<{
    Body: {
      id?: string;
      driver?: string;
      engine?: string;
      wireProtocol?: string;
      readonly?: boolean;
      encrypt?: boolean;
      trustServerCertificate?: boolean;
      ssl?: boolean;
      host?: string;
      port?: number;
      database?: string;
      username?: string;
      password?: string;
      schemas?: string[];
      region?: string;
      s3StagingDir?: string;
      workgroup?: string;
      catalog?: string;
      dryRun?: boolean;
      acknowledgeSeparateConnection?: boolean;
      acknowledgeDifferentDatabase?: boolean;
    };
  }>("/api/connections", async (request, reply) => {
    const projectRoot = await resolveProjectRoot();
    const body = request.body ?? {};
    const dryRun = body.dryRun !== false;
    if (typeof body.id !== "string") {
      throw enabledTableError("BAD_REQUEST", "id is required");
    }
    if (!VALID_CREATE_DRIVERS.has(body.driver ?? "")) {
      throw enabledTableError(
        "BAD_REQUEST",
        "driver must be one of mysql, postgres, sqlserver, oracle, sqlite, athena, clickhouse, duckdb"
      );
    }
    const skipsHost = body.driver === "sqlite" || body.driver === "duckdb" || body.driver === "athena";
    if (typeof body.database !== "string" || !body.database.trim()) {
      throw enabledTableError("BAD_REQUEST", "database is required");
    }
    if (body.driver === "athena") {
      if (typeof body.region !== "string" || !body.region.trim()) {
        throw enabledTableError("BAD_REQUEST", "region is required");
      }
      if (typeof body.s3StagingDir !== "string" || !body.s3StagingDir.trim()) {
        throw enabledTableError("BAD_REQUEST", "s3StagingDir is required");
      }
    } else if (!skipsHost) {
      if (typeof body.host !== "string" || !body.host.trim()) {
        throw enabledTableError("BAD_REQUEST", "host is required");
      }
      if (typeof body.port !== "number") {
        throw enabledTableError("BAD_REQUEST", "port is required");
      }
      if (typeof body.username !== "string" || !body.username.trim()) {
        throw enabledTableError("BAD_REQUEST", "username is required");
      }
    }
    const digestBefore = await ktxDigestSnapshot(projectRoot);
    const result = await createConnection(
      projectRoot,
      {
        id: body.id,
        driver: body.driver as "mysql" | "postgres" | "sqlserver" | "oracle" | "sqlite" | "athena" | "clickhouse" | "duckdb",
        ...(typeof body.engine === "string" ? { engine: body.engine } : {}),
        ...(typeof body.wireProtocol === "string" ? { wireProtocol: body.wireProtocol } : {}),
        readonly: body.readonly,
        ...(typeof body.encrypt === "boolean" ? { encrypt: body.encrypt } : {}),
        ...(typeof body.trustServerCertificate === "boolean"
          ? { trustServerCertificate: body.trustServerCertificate }
          : {}),
        ...(typeof body.ssl === "boolean" ? { ssl: body.ssl } : {}),
        host: body.host,
        port: body.port,
        database: body.database,
        username: body.username,
        ...(typeof body.password === "string" ? { password: body.password } : {}),
        ...(Array.isArray(body.schemas) ? { schemas: body.schemas } : {}),
        ...(typeof body.region === "string" ? { region: body.region } : {}),
        ...(typeof body.s3StagingDir === "string" ? { s3StagingDir: body.s3StagingDir } : {}),
        ...(typeof body.workgroup === "string" ? { workgroup: body.workgroup } : {}),
        ...(typeof body.catalog === "string" ? { catalog: body.catalog } : {})
      },
      dryRun,
      {
        recordConfigChange,
        endpointFlags: {
          acknowledgeSeparateConnection: body.acknowledgeSeparateConnection === true,
          acknowledgeDifferentDatabase: body.acknowledgeDifferentDatabase === true
        }
      }
    );
    if (!dryRun) {
      const connectionWrittenFiles: SessionWrittenFile[] = [{ filePath: "ktx.yaml" }];
      if ("secretRelPath" in result && result.secretRelPath) {
        connectionWrittenFiles.push({ filePath: result.secretRelPath });
      }
      writtenFiles.push(...connectionWrittenFiles);
      markPolicyDiskWrite("connection_create");
      const writtenFilePaths = sanitizeWrittenFilePaths(connectionWrittenFiles, projectRoot);

      let catalogRuntimeAck = false;
      try {
        const catalogRun = await reloadCatalog(projectRoot, { connectionId: body.id });
        catalogRuntimeAck = catalogRun.status === "success" && !catalogRun.warnings.some(
          (warning) => warning.code === "SCHEMA_MANIFEST_MISSING"
        );
      } catch (error) {
        console.error("[connection-create] catalog reload failed", error);
      }

      let executionRuntimePending = false;
      let executionReload: ExecutionRuntimeSettlement = NO_RELOAD_SETTLEMENT;
      let reloadError: unknown = null;
      let unexpectedError: unknown = null;
      try {
        executionReload = await settleExecutionRuntime(projectRoot, digestBefore, body.id, false, {
          actor: actorIdFromRequest(request),
          changeType: "connection_create"
        });
        executionRuntimePending = executionReload.executionRuntimePending;
      } catch (error) {
        if (isExecutionRuntimeNotLoaded(error)) {
          reloadError = error;
        } else {
          unexpectedError = error;
        }
      }

      let policyCompiled = false;
      let policyVersion = "";
      let policyRuntimeAck = false;
      let policyRuntimeIssues: Array<{ reason?: string }> = [];
      let policyCompileError: string | null = null;
      try {
        const { scheduleCoalescedPolicyCompile } = await import("./proxy/acl.js");
        const status = await scheduleCoalescedPolicyCompile();
        policyCompiled = true;
        policyVersion = status.policyVersion;
        const ack = ackKtxWritePolicyRuntime(status);
        policyRuntimeAck = ack.policyRuntimeAck;
        policyRuntimeIssues = ack.policyRuntimeIssues;
        if (!policyRuntimeAck) {
          policyCompileError = sanitizePolicySyncErrorSummary(
            policyRuntimeIssues
              .map((issue) => issue.reason)
              .filter((reason): reason is string => typeof reason === "string" && reason.length > 0)
              .slice(0, 3)
              .join(", ") || "policy_runtime_ack_false"
          );
        }
      } catch (error) {
        console.error("[connection-create] policy runtime commit failed", error);
        policyCompileError = sanitizePolicySyncErrorSummary(error);
      }

      if (unexpectedError !== null) {
        throw unexpectedError;
      }

      if (reloadError !== null) {
        const reloadFields = reloadError as { reloadScheduled?: boolean; targetGeneration?: number };
        return reply
          .code(503)
          .header("Retry-After", "3")
          .send({
            ok: false,
            error: {
              code: "EXECUTION_RUNTIME_NOT_LOADED",
              message:
                "连接配置已保存，但执行层重载忙或暂未就绪，请稍后刷新状态或重试重载（无需重复新建）。",
              ...(reloadFields.reloadScheduled !== undefined ? { reloadScheduled: reloadFields.reloadScheduled } : {}),
              ...(reloadFields.targetGeneration !== undefined ? { targetGeneration: reloadFields.targetGeneration } : {}),
              detail: {
                connectionId: body.id,
                written: true,
                writtenFiles: writtenFilePaths,
                policyCompiled,
                policyVersion: policyVersion || null,
                policyRuntimeAck,
                retryable: true,
                nextAction: "retry_reload_or_refresh",
                reloadHint:
                  "等待当前重载完成后刷新连接列表，或调用运行时重载入口使执行层加载最新配置。",
                ...(policyCompileError ? { policyCompileError } : {})
              }
            }
          });
      }

      const executionAck = await executionAckForConnection(body.id);

      return {
        ok: true,
        data: {
          ...result,
          policyVersion,
          policyRuntimeAck,
          policyRuntimeIssues,
          catalogRuntimeAck,
          ...executionAck,
          executionRuntimePending,
          reloadScheduled: executionReload.reloadScheduled,
          targetGeneration: executionReload.targetGeneration,
          runtimeAck: policyRuntimeAck
        }
      };
    }
    return { ok: true, data: result };
  });

  app.post<{
    Body: {
      driver?: string;
      engine?: string;
      wireProtocol?: string;
      readonly?: boolean;
      encrypt?: boolean;
      trustServerCertificate?: boolean;
      ssl?: boolean;
      host?: string;
      port?: number;
      database?: string;
      username?: string;
      password?: string;
      region?: string;
      s3StagingDir?: string;
      workgroup?: string;
      catalog?: string;
    };
  }>("/api/connections/probe", async (request) => {
    const projectRoot = await resolveProjectRoot();
    const body = request.body ?? {};
    if (!VALID_CREATE_DRIVERS.has(body.driver ?? "")) {
      throw enabledTableError(
        "BAD_REQUEST",
        "driver must be one of mysql, postgres, sqlserver, oracle, sqlite, athena, clickhouse, duckdb"
      );
    }
    const skipsHost = body.driver === "sqlite" || body.driver === "duckdb" || body.driver === "athena";
    if (typeof body.database !== "string" || !body.database.trim()) {
      throw enabledTableError("BAD_REQUEST", "database is required");
    }
    if (body.driver === "athena") {
      if (typeof body.region !== "string" || !body.region.trim()) {
        throw enabledTableError("BAD_REQUEST", "region is required");
      }
      if (typeof body.s3StagingDir !== "string" || !body.s3StagingDir.trim()) {
        throw enabledTableError("BAD_REQUEST", "s3StagingDir is required");
      }
    } else if (!skipsHost) {
      if (typeof body.host !== "string" || !body.host.trim()) {
        throw enabledTableError("BAD_REQUEST", "host is required");
      }
      if (typeof body.port !== "number") {
        throw enabledTableError("BAD_REQUEST", "port is required");
      }
      if (typeof body.username !== "string" || !body.username.trim()) {
        throw enabledTableError("BAD_REQUEST", "username is required");
      }
      if (typeof body.password !== "string" || body.password.length === 0) {
        throw enabledTableError("CONNECTION_PASSWORD_REQUIRED", "数据库密码为必填项");
      }
    }
    const data = await probeConnection({
      driver: body.driver as "mysql" | "postgres" | "sqlserver" | "oracle" | "sqlite" | "athena" | "clickhouse" | "duckdb",
      ...(typeof body.engine === "string" ? { engine: body.engine } : {}),
      ...(typeof body.wireProtocol === "string" ? { wireProtocol: body.wireProtocol } : {}),
      readonly: body.readonly,
      ...(typeof body.encrypt === "boolean" ? { encrypt: body.encrypt } : {}),
      ...(typeof body.trustServerCertificate === "boolean"
        ? { trustServerCertificate: body.trustServerCertificate }
        : {}),
      ...(typeof body.ssl === "boolean" ? { ssl: body.ssl } : {}),
      host: body.host,
      port: body.port,
      database: body.database,
      username: body.username,
      password: body.password,
      ...(typeof body.region === "string" ? { region: body.region } : {}),
      ...(typeof body.s3StagingDir === "string" ? { s3StagingDir: body.s3StagingDir } : {}),
      ...(typeof body.workgroup === "string" ? { workgroup: body.workgroup } : {}),
      ...(typeof body.catalog === "string" ? { catalog: body.catalog } : {})
    }, { projectRoot });
    return { ok: true, data };
  });

  app.get<{
    Params: { connId: string };
  }>("/api/connections/:connId/tables", async (request) => {
    const projectRoot = await resolveProjectRoot();
    const { connId } = request.params;
    const catalog = await scannedTableCatalogCached(projectRoot, connId, {
      // REQ-0158 C2：UAT 抓容器日志打假 cacheHit／coalesced／scanMs；HTTP 响应体不变。
      telemetry: ({ cacheHit, coalesced, scanMs }) =>
        request.log.info({ catalogTables: { connId, cacheHit, coalesced, scanMs } }, "catalog tables served")
    });
    return {
      ok: true,
      data: { tables: catalog.logicalNames, physicalNames: catalog.physicalNames }
    };
  });

  app.post<{
    Params: { connId: string };
    Body: { schema?: string; tables?: string[] };
  }>("/api/connections/:connId/schema-structure", async (request, reply) => {
    const schema = request.body?.schema;
    if (typeof schema !== "string" || !schema.trim()) {
      throw enabledTableError("BAD_REQUEST", "schema is required");
    }
    const parsed = parseRequestedTables(request.body?.tables);
    if (!parsed.ok) throw enabledTableError("BAD_REQUEST", parsed.message);
    const { tables } = parsed;
    const opsStepId = createOpsStepId();
    const signal = clientAbortSignal(reply);
    // P1-62: capacity before project/DB/channel open; queue wait counts into CALL_BUDGET_MS.
    const moduleStartedAt = Date.now();
    const callBudgetMs = tables ? CALL_BUDGET_MS : SCHEMA_REQUEST_TIMEOUT_MS;
    return withHeavyWorkPermit({
      class: "schema_discovery",
      identity: trustedActorFromRequest(request).actorId,
      deadlineMs: Math.max(0, callBudgetMs - (Date.now() - moduleStartedAt)),
      revalidate: async () => {
        const ctx = request.lucyAdmin;
        if (ctx?.authMode === "open") return;
        if (!ctx?.admin) throw new ActorUnresolvedError();
        if (!ctx.session) return;
        const store = await getSecurityStore();
        if (!store.ok) {
          throw Object.assign(new Error("认证状态暂不可用，请稍后重试或联系部署人员"), {
            code: "AUTH_STATE_UNAVAILABLE",
            statusCode: 503
          });
        }
        const validation = store.value.validateSession(hashSessionJti(ctx.session.jti));
        if (!validation.ok || !validation.value.valid) throw new ActorUnresolvedError();
      },
      run: async () => {
        const remainingBudget = Math.max(0, callBudgetMs - (Date.now() - moduleStartedAt));
        const projectRoot = await resolveProjectRoot();
        try {
          const data = await previewSchemaStructure(projectRoot, request.params.connId, schema, {
            requestTimeoutMs: SCHEMA_REQUEST_TIMEOUT_MS,
            opsStepId,
            signal,
            ...(tables ? { tables, callBudgetMs: remainingBudget } : {})
          });
          return {
            ok: true,
            data: {
              ...data,
              ...((data.rejections?.length ?? 0) > 0 || (data.deferred?.length ?? 0) > 0
                ? { opsStepId }
                : {})
            }
          };
        } catch (err) {
          if (err instanceof SchemaStructureError) {
            console.error("[schema-structure] preview API failed", {
              connectionId: request.params.connId,
              schema,
              code: err.code,
              message: err.message,
              detail: err.detail ?? null
            });
            throw enabledTableError(err.code, err.message, {
              ...(err.detail && typeof err.detail === "object" ? err.detail : {}),
              opsStepId
            });
          }
          console.error("[schema-structure] preview API unexpected failure", {
            connectionId: request.params.connId,
            schema,
            detail: err instanceof Error ? err.message : String(err)
          });
          throw err;
        }
      }
    });
  });

  app.get<{
    Params: { connId: string };
    Querystring: { refresh?: string; purpose?: string };
  }>("/api/connections/:connId/live-schemas", async (request, reply) => withRequestTiming(request, async () => {
    const purpose = parseProbePurpose(request.query?.purpose);
    if (!purpose) throw enabledTableError("BAD_REQUEST", "purpose must be automatic or manual");
    const projectRoot = await resolveProjectRoot();
    const { connId } = request.params;
    const refresh =
      request.query?.refresh === "1" ||
      request.query?.refresh === "true" ||
      request.query?.refresh === "yes";
    try {
      // Spec 107 10-minute success cache; refresh=1 skips completed results but
      // still merges with an in-flight probe of the same config generation.
      const generation = displayGenerations().L;
      const cached = refresh ? null : peekLiveSchemasCache(projectRoot, connId, generation);
      if (cached) return { ok: true, data: cached };
      const { value: data, timing } = await probeScheduler.submit({
        key: `${projectRoot}\u0000L${generation}\u0000${connId}\u0000live-schemas`,
        generation,
        purpose,
        signal: clientAbortSignal(reply),
        run: () => listLiveSchemas(projectRoot, connId, { refresh: true }, {
          generation,
          currentGeneration: () => displayGenerations().L
        })
      });
      logProbeTiming(request, "live-schemas", purpose, timing);
      rememberProbeResult("live-schemas", projectRoot, connId, data);
      return { ok: true, data };
    } catch (err) {
      if (err instanceof LiveCatalogConnectionNotFoundError) {
        throw enabledTableError(err.code, err.message);
      }
      // P1-75 X4: an automatic probe refused by the queue shows the latest result with its age, or pending.
      const fallback = automaticProbeFallback(err, purpose, "live-schemas", projectRoot, connId, request);
      if (fallback) return fallback;
      throw err;
    }
  }));

  app.put<{
    Params: { connId: string };
    Body: { enabledTables?: string[]; dryRun?: boolean };
  }>("/api/connections/:connId/enabled-tables", async (request, reply) => {
    const projectRoot = await resolveProjectRoot();
    const { connId } = request.params;
    const { enabledTables } = request.body ?? {};
    const dryRun = request.body?.dryRun !== false;
    const hive = await updateHiveEnabledTables(projectRoot, connId, enabledTables, dryRun,
      hivePublication(options.hivePublicationRuntime, trustedActorFromRequest(request).actorId)
    );
    if (hive) return { ok: true, data: hive };
    if (options.splitReadOnlyTest) {
      return reply.code(503).send({
        ok: false, error: { code: "ACCESS_GUARD_SYNC_UNAVAILABLE", message: "配置写入暂不可用，请在服务恢复后重试。" }
      });
    }
    // REQ-0162：非 dryRun 进程内单飞，避免叠写放大写窗。
    let writeSlotHeld = false;
    if (!dryRun) {
      if (!tryAcquireEnabledTablesWrite()) {
        reply.header("Retry-After", "1");
        throw enabledTableError("CONFIG_WRITE_BUSY", "配置写入较多，请稍后重试。");
      }
      writeSlotHeld = true;
    }
    try {
    const yamlPath = path.join(projectRoot, "ktx.yaml");
    const yamlText = await readFile(yamlPath, "utf8");
    const config = parse(yamlText) as Record<string, unknown>;
    const connections = config.connections as Record<string, Record<string, unknown>> | undefined;
    if (!connections || !connections[connId]) {
      throw enabledTableError("CONNECTION_NOT_FOUND", `Connection '${connId}' not found in ktx.yaml`);
    }
    // 保存前校验默认直扫磁盘、不经读入口短缓存（REQ-0158），不得脏读。
    const catalog = await scannedTableCatalog(projectRoot, connId);
    const driver = typeof connections[connId].driver === "string" ? connections[connId].driver : "";
    const normalized = normalizeEnabledTableNames(
      enabledTables,
      catalog.entries,
      isSqlServerDriver(driver)
    );
    const oldEnabledTables = Array.isArray(connections[connId].enabled_tables)
      ? connections[connId].enabled_tables.filter((item): item is string => typeof item === "string")
      : [];
    const { tables: newEnabledTables, warnings } = validateEnabledTables(
      normalized.tables,
      catalog.physicalTables,
      new Set(oldEnabledTables),
      driver
    );

    const journal = dryRun ? undefined : getOpsStepJournal();
    const opId = dryRun ? undefined : createOpsStepId();
    let writeConfigOpen = !dryRun;
    const failWriteConfig = (error: unknown) => {
      if (!writeConfigOpen || !journal || !opId) return;
      writeConfigOpen = false;
      journal.writeStep({
        op: "enabled_tables_save",
        opId,
        step: "write_config",
        phase: "fail",
        reasonCode: opsStepReasonFromError(error)
      });
    };
    if (journal && opId) {
      journal.writeStep({ op: "enabled_tables_save", opId, step: "write_config", phase: "enter" });
    }

    try {
      if (dryRun) {
        // M45: local patch preserves order, comments and unknown
        // fields in unrelated parts of ktx.yaml so the dry-run diff only shows
        // the enabled_tables sequence change.
        const { proposedYaml } = patchConnectionEnabledTablesYaml(yamlText, connId, newEnabledTables);
        const diff = makeDiff(yamlText, proposedYaml);
        return { ok: true, data: { diff, proposedYaml, oldEnabledTables, newEnabledTables, warnings } };
      }

      // Spec 174 §3.2 — barrier spans ktx.yaml write → catalog reload → policy commit.
      // L25-16 N05 / G17 — the legacy write entry joins the SAME ktx.yaml write lock as the
      // control-plane batch service; otherwise the batch service's mutual-exclusion promise
      // does not hold (the legacy entry could interleave while the batch holds the lock).
      const persisted = await withKtxYamlWriteLock(() =>
      withDisplayWriteBarrier(["C", "D", "P", "L"], async () => {
      // Re-read and re-patch inside the write lock so concurrent schema/config
      // writes committed while this request waited are never clobbered.
      const lockedYamlText = await readFile(yamlPath, "utf8");
      const lockedConfig = parse(lockedYamlText) as Record<string, unknown>;
      const lockedConnections = lockedConfig.connections as Record<string, Record<string, unknown>> | undefined;
      if (!lockedConnections || !lockedConnections[connId]) {
        throw enabledTableError("CONNECTION_NOT_FOUND", `Connection '${connId}' not found in ktx.yaml`);
      }
      const lockedOldEnabledTables = Array.isArray(lockedConnections[connId].enabled_tables)
        ? lockedConnections[connId].enabled_tables.filter((item): item is string => typeof item === "string")
        : [];
      const lockedValidation = validateEnabledTables(
        normalized.tables,
        catalog.physicalTables,
        new Set(lockedOldEnabledTables),
        driver
      );
      const lockedNewEnabledTables = lockedValidation.tables;
      const lockedWarnings = lockedValidation.warnings;
      const lockedPatch = patchConnectionEnabledTablesYaml(lockedYamlText, connId, lockedNewEnabledTables);
      const lockedProposedYaml = lockedPatch.proposedYaml;
      const lockedDiff = makeDiff(lockedYamlText, lockedProposedYaml);
      const digestBefore = await ktxDigestSnapshot(projectRoot);
      const { auditId } = await auditedWriteFile(projectRoot, "ktx.yaml", lockedProposedYaml, {
        enabled: true,
        changeType: "enabled_tables_update",
        assetKind: "governance",
        ...auditActorFields(trustedActorFromRequest(request)),
        source: "connections_enabled_tables_api",
        targetId: connId,
        oldSummary: { count: lockedOldEnabledTables.length, enabledTables: lockedOldEnabledTables },
        newSummary: { count: lockedNewEnabledTables.length, enabledTables: lockedNewEnabledTables },
        diff: lockedDiff
      });
      journal?.writeStep({ op: "enabled_tables_save", opId: opId!, step: "write_config", phase: "leave" });
      writeConfigOpen = false;

      let catalogRuntimeAck = false;
      try {
        await journal!.runStep({
          op: "enabled_tables_save",
          opId: opId!,
          step: "catalog_reload",
          body: () => reloadCatalog(projectRoot, { connectionId: connId }),
          classifyReturn: (catalogRun) => {
            const manifestMissing = catalogRun.warnings.some(
              (warning) => warning.code === "SCHEMA_MANIFEST_MISSING"
            );
            catalogRuntimeAck = catalogRun.status === "success" && !manifestMissing;
            return catalogRuntimeAck
              ? { ok: true }
              : { ok: false, reasonCode: manifestMissing ? "missing" : "unreadable" };
          }
        });
      } catch (err) {
        console.error("[enabled-tables] ktx.yaml written but catalog reload failed", err);
      }

      // Spec 131 / P1-1: catalog_bound capabilities depend on enabled_tables — recompile now.
      // P1-64 D9 — also fail Policy ack when Source Map compile issues are present.
      let policyVersion = "";
      let policyRuntimeAck = false;
      let policyRuntimeIssues: Array<{ reason?: string }> = [];
      try {
        const status = await journal!.runStep({
          op: "enabled_tables_save",
          opId: opId!,
          step: "policy_commit",
          body: async () => {
            const { commitEffectivePolicy } = await import("./proxy/acl.js");
            return commitEffectivePolicy();
          },
          classifyReturn: (policyStatus) => {
            policyVersion = policyStatus.policyVersion;
            const ack = ackKtxWritePolicyRuntime(policyStatus);
            policyRuntimeAck = ack.policyRuntimeAck;
            policyRuntimeIssues = ack.policyRuntimeIssues;
            return policyRuntimeAck ? { ok: true } : { ok: false, reasonCode: "unreadable" };
          }
        });
        if (!policyRuntimeAck) {
          console.error("[enabled-tables] ktx.yaml written but policy runtime not acknowledged", {
            connId,
            policyVersion: status.policyVersion,
            degradedGlobal: status.degradedGlobal,
            policyRuntimeIssues
          });
        }
      } catch (err) {
        console.error("[enabled-tables] ktx.yaml written but commitEffectivePolicy failed", err);
        policyRuntimeAck = false;
      }

      return {
        auditId,
        oldEnabledTables: lockedOldEnabledTables,
        newEnabledTables: lockedNewEnabledTables,
        warnings: lockedWarnings,
        catalogRuntimeAck,
        policyVersion,
        policyRuntimeAck,
        policyRuntimeIssues,
        digestBefore
      };
      })
      );
      if (writeSlotHeld) {
        releaseEnabledTablesWrite();
        writeSlotHeld = false;
      }

      // REQ-0162：配置已落盘后 settle 失败改为 pending，不整单硬 503。
      const executionReload = await journal!.runStep({
        op: "enabled_tables_save",
        opId: opId!,
        step: "execution_reload",
        body: async () => {
          try {
            return await settleExecutionRuntime(projectRoot, persisted.digestBefore, connId, true, {
              actor: actorIdFromRequest(request),
              changeType: "enabled_tables_update"
            });
          } catch (error) {
            const code =
              error && typeof error === "object" && "code" in error
                ? String((error as { code: unknown }).code)
                : "";
            const statusCode =
              error && typeof error === "object" && "statusCode" in error
                ? Number((error as { statusCode: unknown }).statusCode)
                : 0;
            if (code === "EXECUTION_RUNTIME_NOT_LOADED" || statusCode === 503) {
              console.error(
                "[enabled-tables] ktx.yaml written but execution runtime pending",
                error
              );
              const fields = error && typeof error === "object"
                ? error as { reloadScheduled?: boolean; targetGeneration?: number }
                : {};
              return {
                executionRuntimePending: true,
                reloadScheduled: fields.reloadScheduled ?? true,
                targetGeneration: fields.targetGeneration ?? 0
              } satisfies ExecutionRuntimeSettlement;
            }
            throw error;
          }
        }
      });
      const executionRuntimePending = executionReload.executionRuntimePending;

      const executionAck = await journal!.runStep({
        op: "enabled_tables_save",
        opId: opId!,
        step: "execution_ack",
        body: async () => {
          if (executionRuntimePending === true) {
            return { executionRuntimeAck: false, executionRuntimePending: true };
          }
          return executionAckForConnection(connId);
        },
        classifyReturn: (ack) => {
          if (executionRuntimePending === true) return { ok: true };
          return ack.executionRuntimeAck
            ? { ok: true }
            : { ok: false, reasonCode: "unreadable" };
        }
      });

      return {
        ok: true,
        data: {
          written: true,
          auditId: persisted.auditId,
          oldEnabledTables: persisted.oldEnabledTables,
          newEnabledTables: persisted.newEnabledTables,
          warnings: persisted.warnings,
          policyVersion: persisted.policyVersion,
          policyRuntimeAck: persisted.policyRuntimeAck,
          policyRuntimeIssues: persisted.policyRuntimeIssues,
          catalogRuntimeAck: persisted.catalogRuntimeAck,
          ...executionAck,
          executionRuntimePending,
          reloadScheduled: executionReload.reloadScheduled,
          targetGeneration: executionReload.targetGeneration,
          runtimeAck: persisted.policyRuntimeAck
        }
      };
    } catch (error) {
      failWriteConfig(error);
      throw error;
    }
    } finally {
      if (writeSlotHeld) releaseEnabledTablesWrite();
    }
  });

  app.post<{
    Params: { connId: string };
    Body: { purpose?: string };
  }>("/api/connections/:connId/test", async (request, reply) => withRequestTiming(request, async () => {
    const purpose = parseProbePurpose(request.body?.purpose);
    if (!purpose) throw enabledTableError("BAD_REQUEST", "purpose must be automatic or manual");
    const projectRoot = await resolveProjectRoot();
    const { connId } = request.params;
    // Spec 174 §5 — bounded shared queue; latencyMs stays the KTX command time only.
    const generation = displayGenerations().L;
    try {
      const { value: result, timing } = await probeScheduler.submit({
        key: `${projectRoot}\u0000L${generation}\u0000${connId}\u0000test`,
        generation,
        purpose,
        signal: clientAbortSignal(reply),
        run: () => testConnection(projectRoot, connId)
      });
      logProbeTiming(request, "test", purpose, timing);
      rememberProbeResult("test", projectRoot, connId, result);
      return { ok: true, data: result };
    } catch (err) {
      // P1-75 X4: an automatic probe refused by the queue shows the latest result with its age, or pending.
      const fallback = automaticProbeFallback(err, purpose, "test", projectRoot, connId, request);
      if (fallback) return fallback;
      throw err;
    }
  }));

  app.post<{
    Params: { connId: string };
    Body: {
      path?: string;
      readonly?: boolean;
      encrypt?: boolean;
      trustServerCertificate?: boolean;
      ssl?: boolean;
      host?: string;
      port?: number;
      username?: string;
      password?: string;
      dryRun?: boolean;
      acknowledgeSharedEndpoint?: boolean;
      acknowledgeSameServerDifferentDatabase?: boolean;
    };
  }>("/api/connections/:connId/endpoint", async (request) => {
    const projectRoot = await resolveProjectRoot();
    const { connId } = request.params;
    const body = request.body ?? {};
    const dryRun = body.dryRun !== false;
    // REQ-0191 D3 / REQ-0115 D1 — sqlite/duckdb path edits carry { path, dryRun } only
    // and bypass the network-endpoint gate entirely (explicit `readonly: false` still throws
    // 400 SQLITE_READONLY_REQUIRED / DUCKDB_READONLY_REQUIRED).
    if (typeof body.path === "string") {
      const digestBeforeSqlite = await ktxDigestSnapshot(projectRoot);
      const sqliteResult = await updateSqliteConnectionPath(
        projectRoot,
        connId,
        { path: body.path, ...(typeof body.readonly === "boolean" ? { readonly: body.readonly } : {}) },
        dryRun,
        { recordConfigChange }
      );
      if (!dryRun) {
        writtenFiles.push({ filePath: "ktx.yaml" });
      }
      const sqliteSettlement = dryRun
        ? NO_RELOAD_SETTLEMENT
        : await settleExecutionRuntime(projectRoot, digestBeforeSqlite, connId, false, {
          actor: actorIdFromRequest(request),
          changeType: "connection_path_update"
        });
      const sqlitePending = sqliteSettlement.executionRuntimePending;
      if (dryRun) {
        return {
          ok: true,
          data: {
            ...sqliteResult,
            executionRuntimePending: sqlitePending,
            reloadScheduled: sqliteSettlement.reloadScheduled,
            targetGeneration: sqliteSettlement.targetGeneration
          }
        };
      }
      const sqliteAck = await executionAckForConnection(connId);
      return {
        ok: true,
        data: {
          ...sqliteResult,
          executionRuntimePending: sqlitePending,
          ...sqliteAck,
          reloadScheduled: sqliteSettlement.reloadScheduled,
          targetGeneration: sqliteSettlement.targetGeneration
        }
      };
    }
    if (typeof body.host !== "string" || !body.host.trim()) {
      throw enabledTableError("BAD_REQUEST", "host is required");
    }
    if (typeof body.port !== "number") {
      throw enabledTableError("BAD_REQUEST", "port is required");
    }
    if (typeof body.username !== "string" || !body.username.trim()) {
      throw enabledTableError("BAD_REQUEST", "username is required");
    }
    const digestBefore = await ktxDigestSnapshot(projectRoot);
    const result = await updateConnectionEndpoint(
      projectRoot,
      connId,
      {
        host: body.host,
        port: body.port,
        username: body.username,
        ...(typeof body.password === "string" ? { password: body.password } : {}),
        ...(typeof body.readonly === "boolean" ? { readonly: body.readonly } : {}),
        ...(typeof body.encrypt === "boolean" ? { encrypt: body.encrypt } : {}),
        ...(typeof body.trustServerCertificate === "boolean"
          ? { trustServerCertificate: body.trustServerCertificate }
          : {}),
        ...(typeof body.ssl === "boolean" ? { ssl: body.ssl } : {})
      },
      dryRun,
      {
        recordConfigChange,
        endpointFlags: {
          acknowledgeSharedEndpoint: body.acknowledgeSharedEndpoint === true,
          acknowledgeSameServerDifferentDatabase: body.acknowledgeSameServerDifferentDatabase === true
        }
      }
    );
    if (!dryRun) {
      writtenFiles.push({ filePath: "ktx.yaml" });
    }
    const settlement = dryRun
      ? NO_RELOAD_SETTLEMENT
      : await settleExecutionRuntime(projectRoot, digestBefore, connId, false, {
        actor: actorIdFromRequest(request),
        changeType: "endpoint_update"
      });
    const executionRuntimePending = settlement.executionRuntimePending;
    if (dryRun) {
      return { ok: true, data: { ...result, executionRuntimePending, reloadScheduled: settlement.reloadScheduled, targetGeneration: settlement.targetGeneration } };
    }
    const executionAck = await executionAckForConnection(connId);
    return {
      ok: true,
      data: {
        ...result,
        executionRuntimePending,
        reloadScheduled: settlement.reloadScheduled,
        targetGeneration: settlement.targetGeneration,
        ...executionAck
      }
    };
  });

  // REQ-0222：管理员专用；不进导航／无 WebUI 控件。一期仅 off｜warn。
  app.get<{ Params: { connId: string } }>(
    "/api/connections/:connId/partition-guard",
    async (request) => {
      const projectRoot = await resolveProjectRoot();
      const mode = await readPartitionGuardMode(projectRoot, request.params.connId);
      return { ok: true, data: { mode } };
    }
  );

  app.put<{
    Params: { connId: string };
    Body: { mode?: unknown };
  }>("/api/connections/:connId/partition-guard", async (request, reply) => {
    const projectRoot = await resolveProjectRoot();
    const result = await setPartitionGuardMode(
      projectRoot,
      request.params.connId,
      request.body?.mode
    );
    if (!result.ok) {
      return reply.code(404).send({
        ok: false,
        error: { code: result.reason, message: `Connection '${request.params.connId}' not found` }
      });
    }
    writtenFiles.push({ filePath: "ktx.yaml" });
    return { ok: true, data: { mode: result.mode } };
  });

  app.post<{
    Params: { connId: string };
    Body: { dryRun?: boolean; deleteSecret?: boolean; deleteAssets?: boolean };
  }>("/api/connections/:connId/remove", async (request) => {
    const projectRoot = await resolveProjectRoot();
    const { connId } = request.params;
    const body = request.body ?? {};
    const dryRun = body.dryRun !== false;
    const digestBefore = await ktxDigestSnapshot(projectRoot);
    const result = await removeConnection(projectRoot, connId, dryRun, {
      recordConfigChange,
      deleteSecret: body.deleteSecret,
      deleteAssets: body.deleteAssets
    });
    if (!dryRun) {
      writtenFiles.push({ filePath: "ktx.yaml" });
      if ("deletedFiles" in result) {
        for (const filePath of result.deletedFiles) {
          writtenFiles.push({ filePath });
        }
      }
    }
    const settlement = dryRun
      ? NO_RELOAD_SETTLEMENT
      : await settleExecutionRuntime(projectRoot, digestBefore, undefined, false, {
        actor: actorIdFromRequest(request),
        changeType: "connection_remove"
      });
    return {
      ok: true,
      data: {
        ...result,
        executionRuntimePending: settlement.executionRuntimePending,
        reloadScheduled: settlement.reloadScheduled,
        targetGeneration: settlement.targetGeneration
      }
    };
  });

  app.post<{
    Params: { connId: string };
    Body: { schema?: string; dryRun?: boolean };
  }>("/api/connections/:connId/schemas", async (request) => {
    const projectRoot = await resolveProjectRoot();
    const { connId } = request.params;
    const body = request.body ?? {};
    const dryRun = body.dryRun !== false;
    if (typeof body.schema !== "string") {
      throw enabledTableError("BAD_REQUEST", "schema is required");
    }
    const digestBefore = await ktxDigestSnapshot(projectRoot);
    const result = await addSchema(projectRoot, connId, body.schema, dryRun, {
      recordConfigChange
    });
    if (!dryRun) {
      writtenFiles.push({ filePath: "ktx.yaml" });
    }
    const settlement = dryRun
      ? NO_RELOAD_SETTLEMENT
      : await settleExecutionRuntime(projectRoot, digestBefore, connId, false, {
        actor: actorIdFromRequest(request),
        changeType: "schema_add"
      });
    return {
      ok: true,
      data: {
        ...result,
        executionRuntimePending: settlement.executionRuntimePending,
        reloadScheduled: settlement.reloadScheduled,
        targetGeneration: settlement.targetGeneration
      }
    };
  });

  app.post<{
    Params: { connId: string };
    Body: { schema?: string; dryRun?: boolean; deleteManifest?: boolean; deleteOverlays?: boolean };
  }>("/api/connections/:connId/schemas/remove", async (request) => {
    const projectRoot = await resolveProjectRoot();
    const { connId } = request.params;
    const body = request.body ?? {};
    const dryRun = body.dryRun !== false;
    if (typeof body.schema !== "string") {
      throw enabledTableError("BAD_REQUEST", "schema is required");
    }
    const digestBefore = await ktxDigestSnapshot(projectRoot);
    const result = await removeSchema(projectRoot, connId, body.schema, dryRun, {
      recordConfigChange,
      deleteManifest: body.deleteManifest,
      deleteOverlays: body.deleteOverlays
    });
    if (!dryRun) {
      writtenFiles.push({ filePath: "ktx.yaml" });
      if ("deletedFiles" in result) {
        for (const filePath of result.deletedFiles) {
          writtenFiles.push({ filePath });
        }
      }
    }
    const settlement = dryRun
      ? NO_RELOAD_SETTLEMENT
      : await settleExecutionRuntime(projectRoot, digestBefore, connId, false, {
        actor: actorIdFromRequest(request),
        changeType: "schema_remove"
      });
    return {
      ok: true,
      data: {
        ...result,
        executionRuntimePending: settlement.executionRuntimePending,
        reloadScheduled: settlement.reloadScheduled,
        targetGeneration: settlement.targetGeneration
      }
    };
  });

  // M14: deprecated alias for `/api/connections/:connId/ingest`. The M13
  // route used to shell out to `ktx ingest <conn>`, which transitively
  // required LLM/embedding/enrichment configuration. We now satisfy the
  // request by reloading the static local catalog and return a `deprecated:
  // true` envelope so legacy clients get a structured 200 response instead
  // of a 404 or an enrichment-misconfiguration crash.
  app.post<{
    Params: { connId: string };
    Body: { schema?: string };
  }>("/api/connections/:connId/ingest", async (request) => {
    const projectRoot = await resolveProjectRoot();
    const { connId } = request.params;
    const body = request.body ?? {};
    const schema = typeof body.schema === "string" && body.schema.trim().length > 0
      ? body.schema.trim()
      : undefined;
    const reload = await reloadCatalog(projectRoot, {
      connectionId: connId,
      ...(schema ? { schema } : {}),
      deprecatedIngestAlias: true
    });
    return {
      ok: true,
      data: {
        deprecated: true,
        replacement: "/api/catalog/reload",
        message: "WebUI no longer executes ktx ingest. Static catalog reload completed.",
        reload
      }
    };
  });

  app.get<{
    Params: { connId?: string };
  }>("/api/connections/ingest-runs", async (request) => {
    const projectRoot = await resolveProjectRoot();
    const data: IngestRunsResponse = await readLegacyIngestRuns(projectRoot);
    if (request.params.connId && data.lastByConnection[request.params.connId] === undefined) {
      // No history for that connection: still return an empty record so the
      // frontend can render "未运行" without falling back to the global view.
      return { ok: true, data: { runs: [], lastByConnection: {} } };
    }
    return { ok: true, data };
  });

  // M14: the new core catalog refresh endpoints. They read only the local
  // filesystem and never shell out to the ktx CLI. They are the replacement
  // for the M13 ingest route (which is preserved as a deprecated alias above).
  app.post<{
    Body: { connectionId?: string; schema?: string };
  }>("/api/catalog/reload", async (request) => {
    const projectRoot = await resolveProjectRoot();
    const body = request.body ?? {};
    const connectionId =
      typeof body.connectionId === "string" && body.connectionId.trim().length > 0
        ? body.connectionId.trim()
        : undefined;
    const schema =
      typeof body.schema === "string" && body.schema.trim().length > 0
        ? body.schema.trim()
        : undefined;
    const run = await reloadCatalog(projectRoot, {
      ...(connectionId ? { connectionId } : {}),
      ...(schema ? { schema } : {})
    });
    return { ok: true, data: run };
  });

  app.get("/api/catalog/reloads", async () => {
    const projectRoot = await resolveProjectRoot();
    const data: CatalogReloadsResponse = await readCatalogReloads(projectRoot);
    return { ok: true, data };
  });

  // ─── M17: Controlled YAML catalog asset upload ───────────────────────────
  // WebUI uses these endpoints to let analysts commit a schema manifest
  // without going through ops. The target path is server-computed, never
  // client-supplied. Symlink chains and arbitrary writes are rejected.

  app.post<{
    Body: Partial<CatalogAssetValidateRequest>;
  }>("/api/catalog/assets/validate", { bodyLimit: SEMANTIC_BATCH_LIMITS.maxHttpBodyBytes }, async (request, reply) => {
    const projectRoot = await resolveProjectRoot();
    const body = request.body ?? {};
    const rawAssetKind = (body as { assetKind?: unknown }).assetKind;
    const rawAssetType = (body as { assetType?: unknown }).assetType;
    const validation = await validateCatalogAsset(projectRoot, {
      connectionId: typeof body.connectionId === "string" ? body.connectionId : "",
      schema: typeof body.schema === "string" ? body.schema : "",
      assetKind: rawAssetKind as CatalogAssetValidateRequest["assetKind"],
      assetType: rawAssetType as CatalogAssetValidateRequest["assetType"],
      filename: typeof body.filename === "string" ? body.filename : "",
      content: typeof body.content === "string" ? body.content : ""
    });
    return reply.send({ ok: true, data: validation });
  });

  app.post<{
    Body: Partial<CatalogAssetUploadRequest>;
  }>("/api/catalog/assets/upload", { bodyLimit: SEMANTIC_BATCH_LIMITS.maxHttpBodyBytes }, async (request, reply) => {
    const projectRoot = await resolveProjectRoot();
    const body = request.body ?? {};
    const rawAssetKind = (body as { assetKind?: unknown }).assetKind;
    const rawAssetType = (body as { assetType?: unknown }).assetType;
    const upload: CatalogAssetUploadRequest = {
      connectionId: typeof body.connectionId === "string" ? body.connectionId : "",
      schema: typeof body.schema === "string" ? body.schema : "",
      assetKind: rawAssetKind as CatalogAssetUploadRequest["assetKind"],
      assetType: rawAssetType as CatalogAssetUploadRequest["assetType"],
      filename: typeof body.filename === "string" ? body.filename : "",
      content: typeof body.content === "string" ? body.content : "",
      confirmOverwrite: body.confirmOverwrite === true,
      deferCatalogReload: body.deferCatalogReload === true
    };
    try {
      const result = await uploadCatalogAsset(projectRoot, upload);
      return reply.send({ ok: true, data: result });
    } catch (error) {
      if (error instanceof CatalogAssetValidationError) {
        reply.status(error.statusCode);
        return reply.send({
          ok: false,
          error: { code: error.code, message: error.message },
          data: { validation: error.validation }
        });
      }
      if (error instanceof CatalogAssetOverwriteRequiredError) {
        reply.status(409);
        return reply.send({
          ok: false,
          error: { code: error.code, message: error.message },
          data: { validation: error.validation }
        });
      }
      throw error;
    }
  });

  app.get("/api/catalog/assets/uploads", async () => {
    const projectRoot = await resolveProjectRoot();
    return { ok: true, data: await readCatalogAssetUploads(projectRoot) };
  });

  app.get<{
    Querystring: Partial<CatalogSchemaManifestReadRequest>;
  }>("/api/catalog/assets/schema-manifest", async (request, reply) => {
    const projectRoot = await resolveProjectRoot();
    try {
      const data = await readCatalogSchemaManifest(projectRoot, {
        connectionId: typeof request.query.connectionId === "string" ? request.query.connectionId : "",
        schema: typeof request.query.schema === "string" ? request.query.schema : ""
      });
      return reply.send({ ok: true, data });
    } catch (error) {
      if (error instanceof CatalogAssetReadError) {
        reply.status(error.statusCode);
        return reply.send({
          ok: false,
          error: { code: error.code, message: error.message }
        });
      }
      throw error;
    }
  });

  // ─── M19: Semantic Asset Self-Service Publish And Export ────────────────

  app.post<{
    Body: Partial<SemanticAssetValidateRequest>;
  }>("/api/semantic-assets/validate", { bodyLimit: SEMANTIC_BATCH_LIMITS.maxHttpBodyBytes }, async (request, reply) => {
    const projectRoot = await resolveProjectRoot();

    // ★ Lucy v0.25 / L25-11 §8 (D11): the envelope is validated BEFORE any
    // unpacking or semantic check. A single malformed entry rejects the WHOLE
    // batch — the old behaviour filtered the bad entries out and then
    // validated the rest, which silently accepted a 29-valid + 1-broken batch.
    let envelope;
    try {
      assertSemanticHttpBodySize(Buffer.byteLength(JSON.stringify(request.body ?? {}), "utf8"));
      envelope = parseSemanticValidateEnvelope(request.body ?? {});
    } catch (error) {
      if (error instanceof SemanticBatchError) {
        reply.status(error.statusCode);
        return reply.send({
          ok: false,
          error: { code: error.code, message: error.message },
          data: { errors: error.errors }
        });
      }
      throw error;
    }

    // ★ L25-11 §5 / §12 (D12): a maintenance package is staged against the
    // SERVER-SIDE export baseline. The client cannot re-authorize anything.
    // The package declares its kind in its metadata — a generic ZIP of YAML
    // files keeps its existing meaning.
    const uploadedPackages = envelope.packages.map((file) => ({
      filename: file.filename,
      buffer: Buffer.from(file.contentBase64, "base64")
    }));
    const maintenancePackage = uploadedPackages.find((file) =>
      isMaintenancePackageZip(file.buffer)
    );
    if (maintenancePackage) {
      try {
        const instanceId = await resolveSemanticInstanceId(projectRoot);
        const actor = actorIdFromRequest(request);
        const staged = await stageSemanticMaintenanceImport(projectRoot, {
          actor,
          instanceId,
          zip: maintenancePackage.buffer
        });        // ★ L25-11 §3.2: the import only writes the CONTROLLED STAGING. The
        // formal files and the index stay untouched until the publish
        // workbench confirms the complete plan.
        let batchQueryBind = { queryBindRisks: [] as Array<Record<string, unknown>>, riskDigest: "" };
        if (staged.status === "staged") {
          batchQueryBind = await persistSemanticBatchSnapshot(projectRoot, {
            validationId: staged.validationId,
            batchId: staged.batchId,
            scopeId: staged.scopeId,
            exportId: staged.exportId,
            instanceId,
            actor,
            creatorUid: request.lucyAdmin?.admin?.account_uid,
            candidateDigest: staged.candidateDigest,
            planDigest: staged.planDigest,
            refs: staged.refs,
            dependencies: staged.dependencies,
            targetDigests: staged.targetDigests,
            overwriteSet: staged.overwriteSet,
            candidates: staged.candidates,
            changedSources: staged.changedSources,
            diff: staged.diff
          });
        }

        // ★ L25-11 §7.3 (D22): the staging is audited as "staged" — never as a
        // publish. The staging itself has no formal effect.
        const stagePayload = buildSemanticBatchAuditPayload({
          actor,
          actorType: "ui_admin",
          operationId: `stage_${staged.batchId}`,
          outcome: staged.status === "staged" ? "staged" : "validated",
          scopeId: staged.scopeId,
          planDigest: staged.planDigest,
          candidateDigest: staged.candidateDigest,
          objectCount: staged.candidates.length,
          recovery: { recoveryRequired: false, activationStatus: "unknown" },
          details: {
            batchId: staged.batchId,
            validationId: staged.validationId,
            creatorUid: request.lucyAdmin?.admin?.account_uid,
            instanceId,
            exportId: staged.exportId,
            status: staged.status,
            overwriteSet: staged.overwriteSet,
            dependencyCount: staged.dependencies.length
          }
        });
        await recordConfigChange(buildSemanticBatchAuditRecord(stagePayload));
        return reply.send({
          ok: true,
          data: {
            valid: staged.status === "staged",
            validationId: staged.validationId,
            batchId: staged.batchId,
            status: staged.status,
            noChange: staged.status === "no_change",
            scopeId: staged.scopeId,
            exportId: staged.exportId,
            candidateDigest: staged.candidateDigest,
            planDigest: staged.planDigest,
            targetDigests: staged.targetDigests,
            overwriteSet: staged.overwriteSet,
            dependencies: staged.dependencies,
            readonlyEntries: staged.readonlyEntries,
            files: staged.candidates.map((candidate) => ({
              originalFilename: `${candidate.identity.connectionId}/${candidate.identity.table}.yaml`,
              kind: "semanticSource" as const,
              targetPath: candidate.targetPath,
              exists: !candidate.absentBefore,
              sizeBytes: Buffer.byteLength(candidate.content, "utf8"),
              sha256: createHash("sha256").update(Buffer.from(candidate.content, "utf8")).digest("hex"),
              connectionId: candidate.identity.connectionId,
              schema: candidate.identity.schema,
              sourceName: candidate.identity.table,
              physicalTable: `${candidate.identity.schema}.${candidate.identity.table}`,
              warnings: []
            })),
            changedSources: staged.changedSources,
            diff: staged.diff,
            warnings: staged.warnings,
            errors: [],
            ...(batchQueryBind.queryBindRisks.length > 0
              ? {
                  queryBindRisks: batchQueryBind.queryBindRisks,
                  riskDigest: batchQueryBind.riskDigest
                }
              : {})
          }
        });
      } catch (error) {
        if (error instanceof SemanticBatchError) {
          reply.status(error.statusCode);
          return reply.send({
            ok: false,
            error: { code: error.code, message: error.message },
            data: { errors: error.errors }
          });
        }
        // REQ-0246 D1/D4 — staging 预检复用共享发布门禁；拒绝时透传稳定
        // 错误码与定向 nextSteps，而不是退化成 500。
        if (
          error instanceof SqlServerTableIdentityError ||
          error instanceof StarRocksIdentifierQuoteError
        ) {
          reply.status(422);
          return reply.send({
            ok: false,
            error: { code: error.code, message: error.message },
            data: { ...(error.data ?? {}) }
          });
        }
        throw error;
      }
    }

    const result = await validateSemanticAssets(projectRoot, {
      files: envelope.files,
      packages: envelope.packages,
      defaultConnectionId: envelope.defaultConnectionId,
      defaultSchema: envelope.defaultSchema
    });
    return reply.send({ ok: true, data: result });
  });

  app.post<{
    Body: Partial<SemanticAssetPublishRequest>;
  }>("/api/semantic-assets/publish", async (request, reply) => {
    const projectRoot = await resolveProjectRoot();
    const body = request.body ?? {};
    const validationId =
      typeof body.validationId === "string" ? body.validationId : "";
    try {
      const result = await publishSemanticAssets(
        projectRoot,
        {
          validationId,
          confirmOverwrite: body.confirmOverwrite === true,
          allowManifestShadow: body.allowManifestShadow === true,
          acknowledgeQueryBindRisk: body.acknowledgeQueryBindRisk === true,
          ...(typeof body.planDigest === "string" ? { planDigest: body.planDigest } : {}),
          ...(Array.isArray(body.overwriteTargets)
            ? { overwriteTargets: body.overwriteTargets.filter((t): t is string => typeof t === "string") }
            : {}),
          ...(typeof body.idempotencyKey === "string" ? { idempotencyKey: body.idempotencyKey } : {}),
          ...(body.exemption ? { exemption: body.exemption } : {})
        },
        { actor: actorIdFromRequest(request) }
      );
      return reply.send({ ok: true, data: result });
    } catch (error) {
      if (error instanceof SemanticAssetValidationError) {
        reply.status(error.statusCode);
        return reply.send({
          ok: false,
          error: { code: error.code, message: error.message },
          data: {
            errors: error.errors,
            // P1-91 D2/D8 — pendingConfirmations／nextSteps 原样透传。
            ...(error.data ? { ...error.data } : {}),
            ...(error.release ? { release: error.release } : {})
          }
        });
      }
      throw error;
    }
  });

  // Keep delegated authority and the consumer's replay key on the server.
  function projectPublicRelease(record: SemanticAssetReleaseRecord) {
    if (!record.consumption && record.trigger !== "mcp_publish") return projectReleaseStatus(record);
    const { consumption: _receipt, idempotencyKey: _clientKey, ...publicRecord } = record;
    return projectReleaseStatus(publicRecord);
  }

  function parseReleaseListQuery(q: {
    since?: string;
    until?: string;
    trigger?: string;
    reindexStatus?: string;
    actor?: string;
    limit?: string;
    offset?: string;
    businessChangesOnly?: string;
  }): SemanticAssetReleaseListQuery {
    const trigger =
      q.trigger === "webui_publish" ||
      q.trigger === "webui_manual_reindex" ||
      q.trigger === "mcp_publish" ||
      q.trigger === "webui_restore"
        ? (q.trigger as SemanticAssetReleaseTrigger)
        : undefined;
    const reindexStatus =
      q.reindexStatus === "success" ||
      q.reindexStatus === "failed" ||
      q.reindexStatus === "running" ||
      q.reindexStatus === "not_run"
        ? q.reindexStatus
        : undefined;
    const limitRaw = q.limit != null && q.limit !== "" ? Number(q.limit) : undefined;
    const offsetRaw = q.offset != null && q.offset !== "" ? Number(q.offset) : undefined;
    return {
      businessChangesOnly:
        q.businessChangesOnly === "true" || q.businessChangesOnly === "1" ? true : undefined,
      since: q.since || undefined,
      until: q.until || undefined,
      trigger,
      reindexStatus,
      actor: q.actor || undefined,
      limit: limitRaw != null && Number.isFinite(limitRaw) ? limitRaw : undefined,
      offset: offsetRaw != null && Number.isFinite(offsetRaw) ? offsetRaw : undefined
    };
  }

  // REQ-0225 P3 — read-only view of the publish authority's verdict. It only
  // names the reason and the recovery action; nothing here recovers or opens
  // the data plane (the fail-closed rule stays).
  app.get<{
    Querystring: { connectionId?: string; sourceName?: string; schema?: string };
  }>("/api/semantic-assets/publish-authority", async (request) => {
    const projectRoot = await resolveProjectRoot();
    const [data, detailReadinessReport] = await Promise.all([
      evaluateSourcePublishAuthority(projectRoot, {
        connectionId: typeof request.query?.connectionId === "string" ? request.query.connectionId : undefined,
        sourceName: typeof request.query?.sourceName === "string" ? request.query.sourceName : undefined,
        schema: typeof request.query?.schema === "string" ? request.query.schema : undefined
      }),
      runDetailReadinessSelfCheck(projectRoot)
    ]);
    return { ok: true, data: { ...data, detailReadinessReport } };
  });

  app.get<{
    Querystring: {
      since?: string;
      until?: string;
      trigger?: string;
      reindexStatus?: string;
      actor?: string;
      limit?: string;
      offset?: string;
      /** Spec §6 — keep only the batches that carried a business change. */
      businessChangesOnly?: string;
    };
  }>("/api/semantic-assets/releases", async (request) => {
    const projectRoot = await resolveProjectRoot();
    const query = parseReleaseListQuery(request.query);
    const listed = await readSemanticAssetReleases(projectRoot, query);
    return {
      ok: true,
      data: { ...listed, records: listed.records.map((record) => projectPublicRelease(record)) }
    };
  });

  app.get<{
    Querystring: {
      since?: string;
      until?: string;
      trigger?: string;
      reindexStatus?: string;
      actor?: string;
    };
  }>("/api/semantic-assets/releases/export.csv", async (request, reply) => {
    const projectRoot = await resolveProjectRoot();
    const query = parseReleaseListQuery(request.query);
    // Export ignores pagination — full filtered set.
    delete query.limit;
    delete query.offset;
    const listed = await readSemanticAssetReleases(projectRoot, query);
    const records = listed.records.map((record) => projectPublicRelease(record));
    const stamp = formatPublishHistoryExportFilenameStamp();
    const filename = `publish-history-${stamp}.csv`;
    reply.header("Content-Type", "text/csv; charset=utf-8");
    reply.header("Content-Disposition", `attachment; filename="${filename}"`);
    return reply.send(buildPublishHistoryCsvRows(records));
  });

  app.get<{
    Params: { id: string };
  }>("/api/semantic-assets/releases/:id/status", async (request, reply) => {
    const projectRoot = await resolveProjectRoot();
    const record = await readSemanticAssetRelease(projectRoot, request.params.id);
    if (!record) {
      reply.status(404);
      return reply.send({
        ok: false,
        error: {
          code: "RELEASE_NOT_FOUND",
          message: `Release ${request.params.id} was not found`
        }
      });
    }
    return { ok: true, data: { release: projectPublicRelease(record) } };
  });

  // REQ-0148 — 只针对一条 failed release 的问数面装载重试。与正式发布同一
  // 管理员面；不是全局重载，不改变全局重载的所有者门槛。
  app.post<{ Params: { id: string } }>(
    "/api/semantic-assets/releases/:id/retry-semantic-execution",
    async (request, reply) => {
      const projectRoot = await resolveProjectRoot();
      const record = await readSemanticAssetRelease(projectRoot, request.params.id);
      if (!record) {
        reply.status(404);
        return reply.send({
          ok: false,
          error: {
            code: "RELEASE_NOT_FOUND",
            message: `Release ${request.params.id} was not found`
          }
        });
      }
      const verdict = await retrySemanticExecution({
        projectRoot,
        release: record,
        actor: actorIdFromRequest(request),
        updateReleaseRecord
      });
      if (verdict.kind === "not_failed") {
        reply.status(409);
        return reply.send({
          ok: false,
          error: {
            code: "SEMANTIC_RETRY_NOT_FAILED",
            message: "这条发布的问数面不是未装载，不能重试装载"
          }
        });
      }
      if (verdict.kind === "cooling_down") {
        reply.status(429);
        reply.header("retry-after", String(verdict.retryAfterSeconds));
        return reply.send({
          ok: false,
          error: {
            code: "SEMANTIC_RETRY_COOLING_DOWN",
            message: "问数面装载刚刚重试过，请稍后再试"
          }
        });
      }
      if (verdict.kind === "already_running") {
        return {
          ok: true,
          data: {
            releaseId: record.id,
            reloadStatus: "already_running",
            detail: "上一次问数面装载仍在进行中，未发起第二次停止"
          }
        };
      }
      return {
        ok: true,
        data: {
          releaseId: record.id,
          semanticExecutionStatus: verdict.outcome.status,
          reloadRequestId: verdict.outcome.reloadRequestId,
          windowStartedAt: verdict.outcome.windowStartedAt,
          windowFinishedAt: verdict.outcome.windowFinishedAt,
          ...(verdict.outcome.detail ? { detail: verdict.outcome.detail } : {})
        }
      };
    }
  );

  app.post<{ Params: { id: string } }>(
    "/api/semantic-assets/releases/:id/restore/preview",
    async (request, reply) => {
      const projectRoot = await resolveProjectRoot();
      try {
        const preview = await previewSemanticRestore(
          projectRoot,
          request.params.id,
          actorIdFromRequest(request)
        );
        return { ok: true, data: preview };
      } catch (error) {
        if (error instanceof SemanticRestoreError) {
          reply.status(error.statusCode);
          return { ok: false, error: { code: error.code, message: error.message } };
        }
        throw error;
      }
    }
  );

  app.post<{
    Params: { id: string };
    Body: { previewId?: string; planDigest?: string; idempotencyKey?: string };
  }>("/api/semantic-assets/releases/:id/restore", async (request, reply) => {
    const projectRoot = await resolveProjectRoot();
    const body = request.body ?? {};
    try {
      const result = await submitSemanticRestore(projectRoot, {
        sourceReleaseId: request.params.id,
        previewId: typeof body.previewId === "string" ? body.previewId : "",
        planDigest: typeof body.planDigest === "string" ? body.planDigest : "",
        idempotencyKey: typeof body.idempotencyKey === "string" ? body.idempotencyKey : "",
        actor: actorIdFromRequest(request)
      });
      return { ok: true, data: { ...result, release: projectPublicRelease(result.release) } };
    } catch (error) {
      if (error instanceof SemanticRestoreError) {
        reply.status(error.statusCode);
        return { ok: false, error: { code: error.code, message: error.message } };
      }
      throw error;
    }
  });

  app.get<{ Params: { id: string } }>(
    "/api/semantic-assets/releases/:id/restore-package",
    async (request, reply) => {
      const projectRoot = await resolveProjectRoot();
      try {
        const packed = await buildSemanticRestorePackage(projectRoot, request.params.id);
        reply.header("Content-Type", "application/zip");
        reply.header("Content-Disposition", `attachment; filename="${packed.filename}"`);
        return reply.send(packed.body);
      } catch (error) {
        if (error instanceof SemanticRestoreError) {
          reply.status(error.statusCode);
          return { ok: false, error: { code: error.code, message: error.message } };
        }
        throw error;
      }
    }
  );

  /**
   * L25-15 §5.6 — the index range confirmation object of a restore batch.
   *
   * It confirms the index scope without recomputing a content restore plan.
   * A pre-check against the source batch would fail the CAS (the restore
   * already landed); a pre-check against the restore batch would build a
   * reverse restore.
   */
  app.get<{ Params: { id: string } }>(
    "/api/semantic-assets/releases/:id/restore-index-scope",
    async (request, reply) => {
      const projectRoot = await resolveProjectRoot();
      try {
        return { ok: true, data: await readRestoreIndexScope(projectRoot, request.params.id) };
      } catch (error) {
        if (error instanceof SemanticRestoreError) {
          reply.status(error.statusCode);
          return { ok: false, error: { code: error.code, message: error.message } };
        }
        throw error;
      }
    }
  );

  /**
   * L25-15 §5.6 — the restore batch's own index retry.
   *
   * The restore write set is not written again. The retry re-runs the index
   * with the mode the release record persisted and keeps the original failed
   * attempt.
   */
  app.post<{
    Params: { id: string };
    Body: { scopeDigest?: string; idempotencyKey?: string };
  }>("/api/semantic-assets/releases/:id/restore-retry-index", async (request, reply) => {
    const projectRoot = await resolveProjectRoot();
    const body = request.body ?? {};
    try {
      const result = await retryRestoreIndex(projectRoot, {
        releaseId: request.params.id,
        scopeDigest: typeof body.scopeDigest === "string" ? body.scopeDigest : "",
        idempotencyKey: typeof body.idempotencyKey === "string" ? body.idempotencyKey : "",
        actor: actorIdFromRequest(request)
      });
      return { ok: true, data: { ...result, release: projectPublicRelease(result.release) } };
    } catch (error) {
      if (error instanceof SemanticRestoreError) {
        reply.status(error.statusCode);
        return { ok: false, error: { code: error.code, message: error.message } };
      }
      throw error;
    }
  });

  app.post<{
    Body: { force?: boolean; pendingDigest?: string };
  }>("/api/semantic-assets/reindex", async (request, reply) => {
    const projectRoot = await resolveProjectRoot();
    const force = request.body?.force === true;
    const confirmedPendingDigest =
      typeof request.body?.pendingDigest === "string" && request.body.pendingDigest.trim()
        ? request.body.pendingDigest.trim()
        : null;
    // Lucy v0.25 (L25-11 D4) — the manual reindex shares the publish window. A lock
    // left behind by a crashed process is reclaimed by the coordinator, so a stale
    // lock file must not block the reindex forever.
    const busy = await isPublishCoordinatorBusy(projectRoot);
    if (busy.busy) {
      reply.status(409);
      return reply.send({
        ok: false,
        error: {
          code: "REINDEX_IN_PROGRESS",
          message: "已有发布批次正在重建索引，请等待当前批次完成后再试"
        }
      });
    }
    const startedAt = new Date().toISOString();
    const consumedFiles = writtenFiles.slice();
    const consumedSourceEntries = [...changedSources.entries()];
    const attemptId = `att_manual_${randomUUID()}`;
    // Capture the pre-sync Eval domain mapping BEFORE the index consumes the
    // pending set. Mapping errors degrade to no smoke; they never affect sync.
    let evalDomains: ReturnType<typeof mapImpactToEvalDomains> = [];
    try {
      const preSnapshot = await readPublishPendingSnapshot(projectRoot);
      const preImpact = await buildPublishImpactSafely(projectRoot, preSnapshot);
      evalDomains = mapImpactToEvalDomains(preImpact);
      if (evalDomains.length === 0) {
        evalDomains = mapImpactToEvalDomains(preSnapshot.changes.map((change) => change.logicalPath));
      }
    } catch {
      evalDomains = mapImpactToEvalDomains(consumedFiles.map((file) => file.filePath));
    }
    try {
      // The history record is part of the same critical section as the index
      // (L25-11 §7.2). Writing it after the coordinator returns would let
      // another writer in before the terminal record exists.
      const outcome = await withPublishCoordinator(
        "manual_reindex",
        async () => {
          // Spec §6 — the confirmation is bound to a content version. The
          // version is re-checked INSIDE the publish window, because the
          // content can change between the confirmation and the submission.
          const pendingJoins = await readPublishPendingSnapshot(projectRoot, undefined, { bypassCache: true });
          if (confirmedPendingDigest) {
            // REQ-0156 mandatory bypass: the reindex window re-verification is
            // a write gate — re-read every file, never serve a cache hit.
            if (pendingJoins.pendingDigest !== confirmedPendingDigest) {
              throw new SemanticAssetValidationError(
                "PUBLISH_CONTENT_VERSION_CHANGED",
                "待发布内容已变化，本次确认已失效，请重新核对后再提交。",
                [],
                409
              );
            }
          }
          // Lucy v0.25 / L25-11 §7.1–§7.2 (D3): the recovery check must run
          // BEFORE the index is rebuilt. Reindexing while a semantic write is
          // unresolved would derive an index state from targets whose write
          // outcome is still unknown.
          if (await isRecoveryRequired(projectRoot)) {
            throw new SemanticAssetValidationError(
              "semantic_recovery_required",
              "上一笔语义写入存在未决恢复日志，恢复核验完成前不允许手动索引。",
              [],
              409
            );
          }
          const exposure = await prepareExposurePublication(projectRoot, pendingJoins);
          const conflicts = [...await pendingJoinExposureViolations(projectRoot, pendingJoins), ...exposure.conflicts];
          if (conflicts.length) {
            throw new SemanticAssetValidationError("VALIDATION_GATE_FAILED", conflicts[0].message,
              conflicts.map(({ message, filePath }) => ({ code: "CONTRACT_VIOLATION", message, filePath })), 409);
          }
          const publicationId = newManualReindexId();
          const joinPromotion = await preparePendingJoins(projectRoot, pendingJoins, {
            actor: actorIdFromRequest(request), operationId: attemptId, releaseId: publicationId
          });
          if (exposure.files.length && (!confirmedPendingDigest || !pendingJoins.complete)) {
            throw new SemanticAssetValidationError("PUBLISH_CONTENT_VERSION_CHANGED",
              "字段暴露待发布，请先核对并确认本次待发布内容。", [], 409);
          }
          if (joinPromotion && !confirmedPendingDigest) {
            throw new SemanticAssetValidationError(
              "PUBLISH_CONTENT_VERSION_CHANGED",
              "关联待发布，请先重新校验并确认本次待发布内容。",
              [], 409
            );
          }
          // Ordinary reindex keeps its existing path. When a pending edge is
          // promoted, evidence must describe the bytes KTX will actually read.
          let consumption = joinPromotion ? null :
            await beginPublishConsumptionEvidence(projectRoot, attemptId, exposure.files.length ? publicationId : "pending");
          if (exposure.files.length && !joinPromotion && consumption?.pendingDigest !== pendingJoins.pendingDigest) {
            throw new SemanticAssetValidationError("PUBLISH_CONTENT_VERSION_CHANGED", "待发布内容已变化，请重新确认。", [], 409);
          }
          // REQ-0148 — 基线推进前按单源度量定义计算确认集：before=基线 blob，
          // after=当前盘面。无定义且无描述变化的重载不得触碰执行层。
          const executionSets = await computeManualReindexExecutionSets(projectRoot);
          // ─── P0-1（O1 §4.1②／§4.1⑦）—— 绑定注册表在同一发布窗口内提交 ───
          // 顺序固定：先读候选并校验（失败 → 整批不成功，**不得**借 KTX 成功推进
          // 绑定基线）→ KTX 重建索引 → 绑定注册表提交（①②③）→ 基线 CAS。
          // 「KTX 失败也不得先激活候选绑定」：提交在 reindex 成功之后。
          const bindingCandidate = await loadCaliberBindingCandidate();
          if (!bindingCandidate.ok) {
            throw new SemanticAssetValidationError(
              "caliber_binding_candidate_failed",
              `口径绑定候选校验失败（${bindingCandidate.reason}${bindingCandidate.detail ? `:${bindingCandidate.detail}` : ""}），本次发布批次未成功。`,
              [],
              409
            );
          }
          // D23／SC-26 Strat-B：手动 reindex 与 publish runReindex 共用同一屏障。
          // STOP→DRAIN→mutate；成功对齐代次再 OPEN；索引已成功／绑定不一致则禁 OPEN。
          const armed = await armSharedIndexMutationBarrier({ projectRoot });
          if (!armed) {
            throw new SemanticAssetValidationError(
              "admission_stop_failed",
              "字段暴露准入无法进入 STOP／DRAIN，禁止在 OPEN 下改写共享索引。",
              [],
              409
            );
          }
          let admissionSettled = false;
          let executionSettlement: SettlementOutcome | undefined;
          let reindex: { exitCode: number; stdout: string; stderr: string };
          try {
            if (joinPromotion) {
              await joinPromotion.promote();
              consumption = await beginPublishConsumptionEvidence(projectRoot, attemptId, publicationId);
              if (!consumption) {
                throw new SemanticAssetValidationError(
                  "PUBLISH_EVIDENCE_MISSING", "无法记录待发布关联，已中止本次重建。", [], 409
                );
              }
            }
            reindex = await reindexProject(projectRoot, { force });
          } catch (error) {
            // A failed rollback must leave admission closed and the journal
            // available for recovery. Never reopen from a finally block.
            await joinPromotion?.rollback();
            await settleSharedIndexMutationBarrier({
              projectRoot,
              outcome: "index_failed"
            }).catch(() => undefined);
            admissionSettled = true;
            throw error;
          }
          if (reindex.exitCode !== 0) await joinPromotion?.rollback();
          const finishedAt = new Date().toISOString();
          const reindexRecord = {
            ok: reindex.exitCode === 0,
            exitCode: reindex.exitCode,
            stdout: reindex.stdout,
            stderr: reindex.stderr
          };
          // M32: write a lightweight history record so /publish/history can show
          // the reindex result alongside normal publish batches. The snapshot is
          // the pending set at sync start, so a write that lands during reindex
          // stays on the workbench for the next sync.
          //
          // P0-1 —— 绑定文件同样进发布记录（O1 §4.1①）。
          // REQ-0156: explicitly allowed to hit the incremental digest cache —
          // this read only names binding files for the history record; the
          // write decision was already gated by the bypassed reads above.
          const pendingSnapshot = await readPublishPendingSnapshot(projectRoot);
          const bindingFilePaths = pendingSnapshot.currentFiles
            .filter((file) => file.kind === "caliber_binding")
            .map((file) => file.logicalPath);
          const pending = await describePendingReleaseAssets(projectRoot, {
            filePaths: [...new Set([
              ...consumedFiles.map((file) => file.filePath), ...bindingFilePaths,
              ...exposure.files.map(f => f.targetPath),
              ...(joinPromotion?.targets ?? []).map(t => `semantic-layer/${t.conn}/_schema/${t.schema}.yaml`)
            ])],
            sources: [...consumedSourceEntries.map(([, source]) => source), ...(joinPromotion?.targets ?? [])]
          });
          const historyRecord = await recordManualReindex(projectRoot, {
            reservedReleaseId: publicationId,
            actor: actorIdFromRequest(request),
            force,
            startedAt,
            reindex: reindexRecord,
            files: pending.files,
            changedSources: pending.changedSources,
            connectionIds: pending.connectionIds
          });
          if (!reindexRecord.ok) {
            await settleSharedIndexMutationBarrier({
              projectRoot,
              outcome: "index_failed"
            });
            admissionSettled = true;
            return {
              historyRecord,
              finishedAt,
              reindexRecord,
              previousGeneration: pendingSnapshot.baselineGeneration,
              pendingFilesCount: pending.files.length,
              triggeredExecutionReload: false
            };
          }
          // 索引 mutate 已成功：耐久拉开 upstream≠serving，激活／align 前禁 index_failed→OPEN。
          await markUpstreamIndexAdvanced({ projectRoot });
          try {
            await exposure.verify();
            // ①②③ —— 原子持久化提交凭据 → 切换内存 generation → 完成终态登记。
            // 与 begin 提交互斥（`registryActivationCommitExclusion`）。
            const bindingCommit = await withCaliberBindingRegistryExclusion(() =>
              commitCaliberBindingRegistry(bindingCandidate, {
                releaseId: historyRecord.id,
                attemptId
              })
            );
            if (!bindingCommit.ok) {
              await settleSharedIndexMutationBarrier({
                projectRoot,
                outcome: "index_succeeded_keep_stop"
              }).catch(() => undefined);
              admissionSettled = true;
              throw new SemanticAssetValidationError(
                "caliber_binding_commit_failed",
                `口径绑定注册表提交失败（${bindingCommit.reason}），本次发布批次未成功。`,
                [],
                409
              );
            }

            // 索引已成功：对齐 ExecutionGeneration（upstream==serving）后再 OPEN。
            if (exposure.files.length) {
              await activateFieldExposureServingFromSnapshot(projectRoot, exposure, historyRecord.id);
            } else {
              await settleSharedIndexMutationBarrier({
                projectRoot,
                outcome: "index_succeeded_align",
                generationId: `gen-${historyRecord.id}`
              });
            }
            admissionSettled = true;
            // REQ-0225 P6 — index success + aligned/OPEN admission is exactly the
            // evidence `activationStatus` names; without it every successful
            // manual reindex shows 「生效状态待确认」 in the history.
            await updateReleaseRecord(projectRoot, historyRecord.id, {
              activationStatus: "confirmed"
            });

            await joinPromotion?.commit();
            const consumed = new Set(consumedFiles);
            for (let index = writtenFiles.length - 1; index >= 0; index -= 1) {
              if (consumed.has(writtenFiles[index])) writtenFiles.splice(index, 1);
            }
            for (const [key, value] of consumedSourceEntries) {
              if (changedSources.get(key) === value) changedSources.delete(key);
            }
            // The terminal evidence is durable. Advance the baseline in the
            // SAME serial window: index success → terminal audit → baseline
            // CAS → attempt finalized → window released. A drift between the
            // capture and this point keeps the baseline unchanged, so the
            // content stays pending and must be re-checked.
            // REQ-0225 — same rule as the formal publish (REQ-0183): when no
            // measure or description changed there is nothing to settle in the
            // execution layer, so the record must reach a confirmed execution
            // status; otherwise the publish authority keeps denying a release
            // that touched `semantic-layer/` (`execution_view_unconfirmed`).
            if (executionSets.changed.length === 0 && executionSets.described.length === 0) {
              await updateReleaseRecord(projectRoot, historyRecord.id, {
                semanticExecutionStatus: "confirmed"
              });
            }
            await commitPublishConsumptionEvidence(
              projectRoot,
              attemptId,
              historyRecord.id,
              consumption
            );
            // REQ-0148 — 待发布内容含度量定义或描述变化时，「同步索引并生效」
            // 进入与正式发布同一套的问数面装载；无这些变化时不触碰执行层。
            if (executionSets.changed.length > 0 || executionSets.described.length > 0) {
              try {
                executionSettlement = await settleSemanticExecution({
                  projectRoot,
                  releaseId: historyRecord.id,
                  actor: actorIdFromRequest(request),
                  trigger: "manual_reindex",
                  changed: executionSets.changed,
                  acceptedBySource: executionSets.acceptedBySource,
                  described: executionSets.described,
                  describedTotal: executionSets.describedTotal,
                  readbackTruncated: executionSets.readbackTruncated,
                  updateReleaseRecord
                });
              } catch (settleError) {
                console.error(
                  `[lucy-semantic] manual reindex ${historyRecord.id} settlement threw:`,
                  settleError instanceof Error ? settleError.message : settleError
                );
              }
            }
          } catch (error) {
            if (!admissionSettled) {
              await settleSharedIndexMutationBarrier({
                projectRoot,
                outcome: "index_succeeded_keep_stop"
              }).catch(() => undefined);
            }
            throw error;
          }
          invalidateSourcePendingCache(projectRoot);
          return {
            historyRecord,
            finishedAt,
            reindexRecord,
            previousGeneration: pendingSnapshot.baselineGeneration,
            pendingFilesCount: pending.files.length,
            triggeredExecutionReload: executionSets.changed.length > 0 || executionSets.described.length > 0,
            executionSettlement
          };
        },
        { projectRoot }
      );
      // REQ-0156: explicitly allowed to hit the incremental digest cache —
      // this is the post-reindex "after" report. File digests are unchanged by
      // reindexing and the baseline is re-read fresh, so the pending digest
      // reflects the new generation without a full re-hash.
      const after = await readPublishPendingSnapshot(projectRoot);
      // REQ-0286 D1 & §2.2: explicit zero-change generation reconfirmation + honest timestamp refresh.
      const counts = parseReindexCounts(outcome.reindexRecord.stdout, outcome.pendingFilesCount);
      const reconfirmationMeta = buildZeroChangeReconfirmationMeta({
        updatedCount: counts.updatedCount,
        deletedCount: counts.deletedCount,
        previousGeneration: outcome.previousGeneration,
        newGeneration: after.baselineGeneration
      });
      if (outcome.reindexRecord.ok) {
        await updateReleaseRecord(projectRoot, outcome.historyRecord.id, {
          ...reconfirmationMeta,
          updatedCount: counts.updatedCount,
          deletedCount: counts.deletedCount
        }).catch(() => undefined);
        recordReindexExecutionHealthRefresh({
          checkedAt: outcome.finishedAt,
          triggeredExecutionReload: outcome.triggeredExecutionReload
        });
      }
      const readinessReport = await runDetailReadinessSelfCheck(projectRoot);
      // REQ-030-025 D5/D10/D14/O3 — post-publish advisory smoke enqueue.
      // Failure here is recorded and never rolls back the successful sync.
      let publishSmoke: Awaited<ReturnType<typeof enqueuePublishSmoke>> | null = null;
      if (outcome.reindexRecord.ok && evalDomains.length > 0) {
        try {
          publishSmoke = await enqueuePublishSmoke({
            projectRoot,
            domains: evalDomains,
            triggerReason: "post-publish advisory smoke",
            triggeredBy: actorIdFromRequest(request)
          });
        } catch (smokeError) {
          console.error(
            "[lucy-eval] publish smoke enqueue failed (advisory; publish is not rolled back):",
            smokeError instanceof Error ? smokeError.message : smokeError
          );
        }
      }
      return {
        ok: true,
        data: {
          id: outcome.historyRecord.id,
          force,
          startedAt,
          finishedAt: outcome.finishedAt,
          reindex: outcome.reindexRecord,
          pendingDigest: after.pendingDigest,
          baselineState: after.baselineState,
          baselineGeneration: after.baselineGeneration,
          ...reconfirmationMeta,
          updatedCount: counts.updatedCount,
          deletedCount: counts.deletedCount,
          readinessReport,
          evalDomains,
          ...(outcome.executionSettlement?.reloadScheduled !== undefined
            ? { reloadScheduled: outcome.executionSettlement.reloadScheduled }
            : {}),
          ...(outcome.executionSettlement?.targetGeneration !== undefined
            ? { targetGeneration: outcome.executionSettlement.targetGeneration }
            : {}),
          ...(publishSmoke ? { publishSmoke } : {})
        }
      };
    } catch (error) {
      if (error instanceof SemanticAssetValidationError) {
        reply.status(error.statusCode);
        return reply.send({
          ok: false,
          error: { code: error.code, message: error.message }
        });
      }
      throw error;
    }
  });

  app.post<{
    Body: {
      scope?: { connectionId?: string; schema?: string };
      includeWiki?: boolean;
      includeEvals?: boolean;
      includeSkills?: boolean;
      includeSanitizedKtxYaml?: boolean;
      /** Lucy v0.25 / L25-11 §8 — the explicit maintenance-package mode. */
      packageKind?: string;
      scopeId?: string;
    };
  }>("/api/semantic-assets/export", async (request, reply) => {
    const projectRoot = await resolveProjectRoot();
    const body = request.body ?? {};

    // ★ Lucy v0.25 / L25-11 §5 / §8 (D4/D7/D11): the maintenance package is a
    // DIFFERENT format with its own explicit kind. It is built from a scope
    // snapshot and carries a server-side export baseline; the generic export
    // keeps its existing meaning.
    if (body.packageKind === "semantic-maintenance-package/v1") {
      try {
        const scopeId = typeof body.scopeId === "string" ? body.scopeId : "";
        const instanceId = await resolveSemanticInstanceId(projectRoot);
        const actor = actorIdFromRequest(request);
        const result = await exportSemanticMaintenancePackage(projectRoot, {
          actor,
          instanceId,
          scopeId,
          // ★ L25-11 §7.3 (D22): the export audit is persisted BEFORE the
          // package is handed out. A failed audit fails the export closed.
          beforeDeliver: async (info) => {
            const payload = buildSemanticBatchAuditPayload({
              actor,
              actorType: "ui_admin",
              operationId: `export_${info.exportId}`,
              outcome: "exported",
              scopeId,
              baselineDigest: undefined,
              objectCount: info.selectedCount,
              recovery: { recoveryRequired: false, activationStatus: "unknown" },
              details: {
                exportId: info.exportId,
                packageDigest: info.packageDigest,
                entryCount: info.entryCount,
                dependencyCount: info.dependencyCount
              }
            });
            await recordConfigChange(buildSemanticBatchAuditRecord(payload));
          }
        });
        return reply.send({ ok: true, data: result });
      } catch (error) {
        if (error instanceof SemanticBatchError) {
          reply.status(error.statusCode);
          return reply.send({
            ok: false,
            error: { code: error.code, message: error.message },
            data: { errors: error.errors }
          });
        }
        throw error;
      }
    }

    const scope =
      body.scope && typeof body.scope === "object" && !Array.isArray(body.scope)
        ? {
            connectionId:
              typeof body.scope.connectionId === "string" ? body.scope.connectionId : undefined,
            schema: typeof body.scope.schema === "string" ? body.scope.schema : undefined
          }
        : undefined;
    const exportRequest = {
      ...(scope ? { scope } : {}),
      includeWiki: body.includeWiki === true,
      includeEvals: body.includeEvals === true,
      includeSkills: body.includeSkills === true,
      includeSanitizedKtxYaml: body.includeSanitizedKtxYaml !== false
    };
    const result = await exportSemanticAssetPackage(projectRoot, exportRequest);
    await recordSemanticAssetExport(actorIdFromRequest(request), exportRequest, result);
    return { ok: true, data: result };
  });

  app.get<{
    Params: { exportId: string };
  }>("/api/semantic-assets/exports/:exportId/download", async (request, reply) => {
    const projectRoot = await resolveProjectRoot();
    const exportId = request.params.exportId;
    if (!/^exp_\d{8}_\d{6}_\d{3}_[0-9a-f]{8}$/.test(exportId)) {
      reply.status(404);
      return reply.send({
        ok: false,
        error: {
          code: "EXPORT_NOT_FOUND",
          message: `Export ${exportId} 不存在或已过期`
        }
      });
    }
    // ★ Lucy v0.25 / L25-11 §4.5: a maintenance package download re-checks the
    // operator that produced it. An export id is not a bearer token.
    const baseline = await readMaintenanceExportBaseline(projectRoot, exportId);
    if (baseline?.actor && baseline.actor !== actorIdFromRequest(request)) {
      reply.status(403);
      return reply.send({
        ok: false,
        error: {
          code: "EXPORT_FORBIDDEN",
          message: "该导出记录属于其他操作者，不能直接下载。"
        }
      });
    }
    const exportsDir = path.resolve(projectRoot, ".ktx-ui", "exports");
    const zipPath = path.join(exportsDir, `${exportId}.zip`);
    let exists = false;
    try {
      const info = await lstat(zipPath);
      exists = info.isFile() && !info.isSymbolicLink();
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    }
    if (!exists) {
      reply.status(404);
      return reply.send({
        ok: false,
        error: {
          code: "EXPORT_NOT_FOUND",
          message: `Export ${exportId} 不存在或已过期`
        }
      });
    }
    reply.type("application/zip");
    reply.header(
      "Content-Disposition",
      `attachment; filename="lucy-semantic-asset-${exportId}.zip"`
    );
    return reply.send(createReadStream(zipPath));
  });

  // ★ Lucy v0.25 / L25-11 §8 (D11/D10): the batch loop routes — scope
  // creation, the independent batch check, and the operation polling/cancel.
  registerSemanticBatchRoutes(app);
  registerPruningRoutes(app, resolveProjectRoot);

  app.get("/api/openapi.json", async () => buildAdminOpenApiDocument());
  registerAuthRoutes(app);
  registerAdminAccountRoutes(app, options.splitWalWrite?.agents);
  registerOidcRoutes(app);
  registerBrandingRoutes(app);
  registerPublicStartRoutes(app);
  registerResponseCompression(app);
  registerAgentRoutes(app, options.splitWalWrite?.agents);
  registerRoleRoutes(app, {
    splitWalRoleWrite: options.splitWalRoleWrite,
    walRoleRoutes: options.splitWalWrite?.roles
  });
  registerTokenRoutes(app, options.splitWalWrite?.tokens ? { wal: options.splitWalWrite.tokens } : undefined);
  registerPolicyRuntimeRoutes(app);
  registerAuditRoutes(app);
  registerAgentAuditRoutes(app);
  // Lucy v0.25 / P0-4 E1 — the reconciliation view reuses L25-09's own
  // derivation and coverage sources instead of owning a second set of rules.
  configureReconciliationPorts({
    primaryStatus: productionPrimaryStatusPort,
    auditCoverage: createProductionAuditCoveragePort()
  });
  // Lucy v0.25 / L25-14 R2 — 行级策略预览（只读，不进入发布协调器）。
  registerRowPolicyRoutes(app, options.rowPolicyPreviewAuthority);
  // REQ-0125 — 行权限配置任务向导编排。
  registerRowPolicySetupWizardRoutes(app, options.rowPolicyPreviewAuthority);
  // Lucy v0.25 / L25-14 R1 — 行策略模板管理 + 按表反查（模板写入口走共享协调器）。
  registerRowPolicyTemplateRoutes(app, { walTemplateStore: options.splitWalWrite?.templates });
  registerRowPolicyDowngradeRoutes(app);
  // REQ-030-114 — 任务绑定治理入口（Lane B 地基）。
  registerSemanticTaskRoutes(app);
  // Lucy v0.25 / L25-01 — Agent 与角色授权摘要（只读）。
  const readGovernanceAuthority = options.rowPolicyPreviewAuthority;
  const governanceSnapshotSource = readGovernanceAuthority && (async () => {
    const snapshot = await readGovernanceAuthority();
    return snapshot ? makeWALAccessSnapshot({ raw: snapshot.raw, version: snapshot.version }) : null;
  });
  registerAuthorizationSummaryRoutes(app, { snapshotSource: governanceSnapshotSource });
  // Lucy v0.25 / L25-08 — 访问关系图（只读）。
  registerAccessMapRoutes(app, undefined, { snapshotSource: governanceSnapshotSource });
  // P1-59 RACS — read-only save outcome by client operationId; REQ-0171 T09
  // injects the caller-validated WAL receipt authority for this app only.
  registerAccessWriteStatusRoutes(app, options.accessWriteStatusWalLookup ?? null);
  // REQ-0141 SC-06 — persistent causal diagnostic ring (admin-only).
  registerCausalDiagnosticsRoutes(app);
  // incident bundle export and runtime summary (admin-only).
  registerDiagnosticsIncidentBundleRoutes(app);
  // Lucy v0.25 / L25-10 — Hive 连接配置面（凭据只存引用；本轮不含 JDBC 执行）。
  registerHiveConnectionRoutes(app, undefined, options.hivePublicationRuntime);
  // Lucy v0.25 / L25-02、L25-03 — 审计只读对账视图（三端点）。
  registerAuditReconciliationRoutes(app);
  // REQ-0219 Wf — mounted only when LUCY_AUDIT_TEST_FAULTS=1.
  registerAuditTestFaultRoutes(app);
  registerAuditTestReconcileRoutes(app);
  registerMcpToolsRoutes(app);
  registerMcpPlaygroundRoutes(app);
  registerMcpRuntimeRoutes(app);
  registerOpsStepRoutes(app);
  registerOpsStepUatRoutes(app, {
    startDiagnostic: (input) => {
      const opId = createOpsStepId();
      if (input.lifecycle === "production") {
        const accepted = diagnosticSnapshot.tickForceForUat({
          opId,
          steps: input.steps,
          holdMs: input.holdMs
        });
        if (!accepted) {
          throw opsStepUatBusyError("诊断采集正在进行，请稍后重试");
        }
        return { opId };
      }
      if (diagnosticSnapshot.isCollecting()) {
        throw opsStepUatBusyError("生产诊断正在进行，请先等待结束");
      }
      if (diagnosticSnapshot.isBackgroundEnabled()) {
        throw opsStepUatBusyError("请先暂停后台诊断，再启动独立观察");
      }
      const controller = new AbortController();
      const cleanup = setTimeout(() => controller.abort(), input.holdMs + 10_000);
      cleanup.unref?.();
      void collectDependencyDiagnostics(controller.signal, {
        opId,
        steps: input.steps,
        holdMs: input.holdMs
      }, processIdentity).catch(() => undefined).finally(() => clearTimeout(cleanup));
      return { opId };
    },
    setBackgroundEnabled: (enabled) => diagnosticSnapshot.setBackgroundEnabledForUat(enabled),
    waitForIdle: () => diagnosticSnapshot.waitUntilIdle(),
    readDiagnosticState: () => ({
      ...readDiagnosticCollectorGate(),
      backgroundEnabled: diagnosticSnapshot.isBackgroundEnabled()
    })
  });
  registerGovernanceObservabilityRoutes(app);
  registerUiUsageRoutes(app);
  registerCaseRoutes(app);
  registerSecurityCandidateRoutes(app);
  registerSuiteImportRoutes(app);
  registerRunnerRoutes(app);
  registerMonitorRoutes(app);
  registerFieldQuestionRoutes(app);
  registerJourneyDraftRoutes(app);
  registerR1ObservabilityRoutes(app);
  registerCallMonitorRoutes(app);
  registerRiskReviewRoutes(app);
  registerReleaseReadinessRoutes(app);
  registerImportScopeRoutes(app);
  // Spec 190 §7 — live table list, reconciliation, structure diff, discovery config.
  registerLiveDiscoveryRoutes(app);
  registerSkillsRoutes(app);
  registerMetricRoutes(app);
  // Lucy v0.25 / L25-05 — 可选 SMTP 通知：只读状态端点（owner-only）。
  registerNotificationRoutes(app);

  app.setNotFoundHandler(async (request, reply) => {
    if (request.url.startsWith("/api/")) {
      return reply.status(404).send({
        ok: false,
        error: {
          code: "NOT_FOUND",
          message: `Route ${request.method} ${request.url} not found`
        }
      } satisfies ErrorEnvelope);
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      return reply.status(404).send({
        ok: false,
        error: {
          code: "NOT_FOUND",
          message: `Route ${request.method} ${request.url} not found`
        }
      } satisfies ErrorEnvelope);
    }
    // P1-84 — 公共入口 A 类（静态只读）在标记上下文内服务：SC-07 计数只在此上下文累计，
    // 证明公开快路径未触发 MCP 上游／展示全量构建／重审计扫描。
    if (classifyPublicEntrySurface(request.method, request.url) === "A_static") {
      return runAsPublicEntry(() => serveStaticAsset(request, reply, distDir()));
    }
    return serveStaticAsset(request, reply, distDir());
  });

  return app;
}

export type StartupTimings = {
  policyMs: number;
  catalogScanMs: number;
  listenMs: number;
  displayReadyMs: number | null;
};

type ControlPlaneApp = ReturnType<typeof buildServer>;

type ColdControlPlaneStartup = {
  app: ControlPlaneApp;
  host: string;
  port: number;
  timings: StartupTimings;
};

/**
 * REQ-0171 T05b — cold control-plane start shared by the combined entry
 * (startServer) and the control-plane-only entry (startControlPlane):
 * access recovery, ops evidence, EffectivePolicy compile, the initial catalog
 * scan, notifications, journal/convergence/audit warmup, the WebUI listen,
 * and display prewarming. Response-ledger recovery belongs to the
 * process that owns the MCP Proxy.
 * The caller supplies the app creation callback explicitly: this task does
 * not enumerate permission write routes.
 */
async function startColdControlPlane(options: {
  createApp: () => ControlPlaneApp;
  displayPrewarm?: boolean;
  beforeListen?: () => Promise<void>;
  preparePolicyAfterRecovery?: () => Promise<void>;
  /**
   * REQ-0171 T09 — WAL write profile only: the WAL store IS the access
   * authority, so the legacy interrupted-access-write YAML reconciliation must
   * NOT run against it. Default (unset) preserves every other mode's
   * existing recovery chain.
   */
  skipLegacyAccessRecovery?: boolean;
}): Promise<ColdControlPlaneStartup> {
  const t0 = performance.now();
  try {
    const { configureCompiledManifestStore } = await import("./compiled-manifest-store.js");
    if (!(await configureCompiledManifestStore(await resolveProjectRoot()))) {
      console.warn("[compiled-manifest] private directory unverified; Manifests are parsed from YAML");
    }
  } catch (error) {
    console.warn("[compiled-manifest] store unavailable; Manifests are parsed from YAML:", error);
  }
  // Spec §14.3.1 — the access-configuration recovery is verified BEFORE the
  // affected data plane and the access writes are opened. The durable marker
  // AND the unterminated row-policy intents are both checked; a source that
  // cannot be read, is corrupt or cannot be decided closes the gate
  // conservatively. A corrupt marker is never overwritten automatically.
  if (!options.skipLegacyAccessRecovery) {
    try {
      const recoveryRoot = await resolveProjectRoot();
      await reconcileInterruptedAccessWrite(recoveryRoot);
      const verification = await verifyAccessRecoveryOnStartup(recoveryRoot);
      await rebuildNarrowingGuardsFromAudit();
      if (!verification.ok) {
        console.error(
          `[access-recovery] access configuration recovery is required (${verification.reason ?? "unknown"}); the affected data plane and the access writes stay closed until an administrator verifies the recovery`
        );
      }
    } catch (error) {
      setInMemoryRecoveryRequiredSync({ reason: "recovery_state_unprovable:awl_startup" });
      console.error("[access-recovery] the recovery state could not be established:", error);
    }
  }
  // Spec 149 §8 — 运维问数连接的确保在**策略编译之前**：
  // 视图、连接块、内容根资产与项目根镜像都要在 EffectivePolicy 提交前就位，
  // 否则目录能看见连接而执行层不认。失败只关闭这一个连接，不影响其它数据面。
  try {
    const { ensureOpsEvidence } = await import("./ops-evidence/ensure.js");
    const opsEvidence = await ensureOpsEvidence();
    if (opsEvidence.readiness !== "current") {
      console.warn(
        `[ops-evidence] readiness=${opsEvidence.readiness}` +
          `${opsEvidence.detail ? ` (${opsEvidence.detail})` : ""}; the ops evidence connection is not queryable`
      );
    }
  } catch (error) {
    console.error(
      "[ops-evidence] ensure failed; the ops evidence connection stays unavailable:",
      error
    );
  }
  // Spec 98 §8.3 — compile verified EffectivePolicy before accepting traffic.
  // Empty policyVersion must not be the steady-state after a clean start.
  if (!options.preparePolicyAfterRecovery) {
    const { commitEffectivePolicy } = await import("./proxy/acl.js");
    await commitEffectivePolicy();
  }
  const t1 = performance.now();

  // Perform initial catalog scan so local YAML assets are ready on cold boot
  try {
    const projectRoot = await resolveProjectRoot();
    await reloadCatalog(projectRoot);
  } catch (error) {
    console.warn("[catalog-reload] initial scan failed on startup:", error);
  }
  // REQ-0242 — build the metric health index before listeners accept traffic.
  // The health endpoint's cold-read budget is measured from a real request, so
  // paying the one-time parse here keeps the first request inside 150ms.
  try {
    const { prewarmMetricHealth } = await import("./metric-checks.js");
    await prewarmMetricHealth(await resolveProjectRoot());
  } catch (error) {
    console.warn("[metric-checks] health prewarm skipped:", error);
  }
  const t2 = performance.now();

  // Lucy v0.25 / L25-05 — 通知在监听端口前初始化；失败只关闭通知本身。
  await initNotifications();

  // ★ Lucy v0.25 / L25-11 §7.2 (D18): the semantic recovery journals are
  // resolved BEFORE the WebUI starts listening. A journal that cannot be
  // decided must not be reachable through the API: the listener, the asset
  // writes, the publish and the manual reindex all have to be gated by the
  // recovery admission. Running this after `app.listen()` would leave a
  // window in which the API accepted writes on an unverified target.
  const auditStartupSince = performance.now();
  await recoverSemanticJournals();
  // Move legacy ledgers only after journals referring to the old paths settle.
  try {
    const projectRoot = await resolveProjectRoot();
    if (!(await isRecoveryRequired(projectRoot))) await migrateLegacyExposureLedgers(projectRoot);
  } catch {
    latchSemanticRecoveryAdmission();
    console.error("[lucy-semantic] exposure migration needs verification; writes closed until repaired and restarted");
  }

  // ★ Lucy v0.25 / L25-16 §6.2 (F6-01 / G33): the control plane's non-terminal
  // convergence entry. The operations that the previous process left in a
  // non-terminal state are scanned and converged BEFORE the listener accepts
  // traffic, so no operation can be "in flight" at that moment. Without this,
  // the two non-terminal states would only ever refuse a new attempt and never
  // converge (Spec §6.2 / G33).
  await recoverOpsControlPlane();

  // P0-01 / F-02: 账本序号解析器必须在审计库预热前装配，否则 `openProxyAuditDb()`
  // 首次打开审计库时拿不到账本上界，导致 `attribution_journal_baseline_seq` 缺失、
  // 对账路由返回 409 `RECONCILIATION_AS_OF_S_UNPROVABLE`（单进程与分进程控制面均适用）。
  setLedgerSeqResolver(async () => {
    const store = await getSecurityStore();
    if (!store.ok) return null;
    const max = store.value.maxEventSeq();
    return max.ok ? max.value : null;
  });

  // P1-39: 审计库两个连接的打开、建表迁移与外键盘点在监听之前完成，
  // 冷盘上不再落进 onReady 钩子（10 秒超时即进程退出）或首个请求。
  await warmAuditDatabases({ since: auditStartupSince });
  // REQ-0260 缺陷 B：宽角色 preview 的 source map 全量构建在监听前预热，
  // 避免首个 /admin/roles 预览吃冷盘（AWL-08：2.6s → 门禁 2s 内）。
  await warmPreviewSourceMap();
  const { registerIorUatFixtures } = await import("./proxy/ior-uat-fixtures.js");
  await registerIorUatFixtures();
  const { registerIorV043ReceiptBridge } = await import("./proxy/ior-v043-receipt-bridge.js");
  await registerIorV043ReceiptBridge();
  await options.preparePolicyAfterRecovery?.();
  await options.beforeListen?.();

  const app = options.createApp();
  const host = process.env.LUCY_WEBUI_HOST ?? "127.0.0.1";
  const port = Number(process.env.LUCY_WEBUI_PORT ?? DEFAULT_WEBUI_PORT);
  await app.listen({ host, port });
  setWebUiListeningForPolicy(true);
  // REQ-0314 PR2 ASPG-11: warm the governance read-only worker off the listen
  // path so the first overview/agents/tokens request skips the cold tsx spawn.
  void prewarmGovernanceAuditWorker().catch(() => undefined);
  // REQ-0314 PR2 ASPG-09: warm the audit-sources worker + default 30d cache off
  // the listen path so the first default `/api/admin/audit/sources` call is a
  // cache hit (cold worker spawn was 3.5 s). Skipped under Vitest.
  if (!process.env.VITEST && process.env.NODE_ENV !== "test") {
    void prewarmAuditSourcesDefaultCache().catch(() => undefined);
  }
  // P1-46 (REQ-030-067): do NOT markWebuiWarmupComplete here.
  // /api/readyz must stay 503 until the MCP proxy port is also listening.
  const t3 = performance.now();
  let displayReadyMs: number | null = null;
  if (options.displayPrewarm !== false) {
    await prewarmDisplaySnapshots();
    displayReadyMs = performance.now() - t3;
  }

  return {
    app,
    host,
    port,
    timings: { policyMs: t1 - t0, catalogScanMs: t2 - t1, listenMs: t3 - t2, displayReadyMs }
  };
}

function prepareControlBackgroundWork(controlAdmissionPaused?: () => Promise<boolean>) {
  const projection = createProjectionScheduler({
    getStore: getSecurityStore,
    getTarget: getAuditDb,
    onStatus: recordProjectionStatus
  });
  registerProjectionTrigger(() => projection.trigger());
  startExecutionProbeRefresh(undefined, controlAdmissionPaused);
  const refreshKtx = () => {
    void (async () => {
      if (!await controlAdmissionPaused?.()) await withBackgroundSlot(() => readKtxRuntimeStatusCached());
    })().catch(() => undefined);
  };
  refreshKtx();
  const ktxRefresh = setInterval(refreshKtx, 60_000);
  ktxRefresh.unref();
  const stopBackgroundWork = () => {
    projection.stop();
    registerProjectionTrigger(null);
    stopInferredTurnMaintainer();
    stopExecutionProbeRefresh();
    clearInterval(ktxRefresh);
  };
  return { projection, stopBackgroundWork };
}

/**
 * REQ-0171 T05b — control-plane-only start. Internal test seam at this
 * point: no CLI or production wiring starts this entry. It resolves after
 * its own WebUI readiness, marks readiness through the control-plane-only
 * mark (never the legacy mark-after-both) and never creates a Proxy
 * instance. The caller MUST supply an explicit guarded app creation
 * callback — the mandatory auth fence for the permission write routes is
 * implemented by the future integration before anything starts this entry
 * at runtime. Combined-mode callers keep using startServer with buildServer
 * and never change behavior.
 */
export async function startControlPlane(options: {
  createApp: () => ControlPlaneApp;
  controlAdmissionPaused?: () => Promise<boolean>;
  displayPrewarm?: boolean;
  beforeListen?: () => Promise<void>;
  preparePolicyAfterRecovery?: () => Promise<void>;
  /** REQ-0171 T09 — optional recovery seam for the WAL write profile (see startColdControlPlane). */
  skipLegacyAccessRecovery?: boolean;
}): Promise<{
  app: ControlPlaneApp;
  host: string;
  port: number;
  timings: StartupTimings;
}> {
  if (typeof options?.createApp !== "function") {
    throw new Error(
      "startControlPlane requires an explicit guarded app creation callback (options.createApp)"
    );
  }
  const { app, host, port, timings } = await startColdControlPlane(options);
  await recoverControlProjectionCursor();
  const { projection, stopBackgroundWork } = prepareControlBackgroundWork(options.controlAdmissionPaused);
  app.server.once("close", stopBackgroundWork);
  projection.start();
  markControlPlaneReady();
  // REQ-0143 — the split control plane IS the WebUI process. Without this the
  // parent supervisor reads `startupReady:false` forever and never samples
  // business progress (stall detection degrades to the last observed sample).
  markWebuiReadyForSupervisor();
  console.log(`Lucy WebUI listening on http://${host}:${port}`);
  return { app, host, port, timings };
}

/** Spec 174 T0 — shared startup sequence (also used by the performance fixture server). */
export async function startServer(options: { displayPrewarm?: boolean } = {}): Promise<{
  app: ReturnType<typeof buildServer>;
  proxy: ReturnType<typeof buildProxy>["server"];
  host: string;
  port: number;
  timings: StartupTimings;
}> {
  const cold = await startColdControlPlane({
    createApp: buildServer,
    displayPrewarm: options.displayPrewarm
  });
  const { app, host, port, timings } = cold;
  await recoverProxyResponseLedger();
  await recoverControlProjectionCursor();
  const { projection, stopBackgroundWork } = prepareControlBackgroundWork();
  const { server: proxy, host: proxyHost, port: proxyPort } = buildProxy({
    onOperationSettled: () => projection.trigger()
  });
  // REQ-0220 DTO-2a: the default Docker composition process owns both the WebUI
  // HTTP server and the proxy live registry, so the trace-read adapter is the
  // same-owner registry (no IPC, no per-token cache).
  attachTraceReadOwnerAdapter();
  proxy.on("close", stopBackgroundWork);
  projection.start();
  await new Promise<void>((resolve, reject) => {
    proxy.listen(proxyPort, proxyHost, resolve);
    proxy.on("error", reject);
  });
  // P1-46 (REQ-030-067): MCP proxy is now listening; mark WebUI ready so that
  // /api/readyz returns 200 only after both the web port AND the MCP port are
  // bound.  Moving this call here closes the startup window where readyz could
  // return 200 while the MCP port was still not yet listening.
  markWebuiWarmupComplete();
  markWebuiReadyForSupervisor();
  // P1-81 — start the stuck-state watchdog only once the instance is serving.
  if (process.env.VITEST !== "true") {
    try {
      const projectRoot = await resolveProjectRoot();
      startSelfHeal(projectRoot);
      // REQ-0286 §2.1 — non-blocking read-only detail readiness self-check after startup (zero writes, zero auto-reindex).
      void runDetailReadinessSelfCheck(projectRoot).catch((error) => {
        console.warn("[detail-readiness] startup self-check failed:", error instanceof Error ? error.message : error);
      });
    } catch (error) {
      console.warn("[self-heal] watchdog not started:", error instanceof Error ? error.message : error);
    }
  }

  // runtime blackbox init (heartbeat + autopsy) and stall detection.
  try {
    const projectRoot = await resolveProjectRoot();
    initAccessLog(projectRoot);
    await initRuntimeBlackbox(projectRoot);
    initEventLoopStallDetection();
    setProcessExitTestament(recordProcessExitTestament);
    // Only orderly drains may mark a clean exit. The container's preloaded
    // webui-exit-monitor records fatal errors before Node terminates.
  } catch (error) {
    console.warn("[runtime-blackbox] init skipped:", error instanceof Error ? error.message : error);
  }

  // P1-63 — whole-instance drain IPC + signals (parent entrypoint owns shutdown).
  try {
    const projectRoot = await resolveProjectRoot();
    configureProcessDrainIpc(drainIpcPathsForProject(projectRoot));
    startWatchingParentDrainRequest();
  } catch (error) {
    console.warn("[process-drain] IPC configure skipped:", error instanceof Error ? error.message : error);
  }
  if (process.env.VITEST !== "true") {
    installProcessDrainSignalHandlers();
  }

  console.log(`Lucy WebUI listening on http://${host}:${port}`);
  console.log(`MCP proxy listening on http://${proxyHost}:${proxyPort}/mcp`);
  return {
    app,
    proxy,
    host,
    port,
    timings
  };
}

/**
 * Lucy v0.25 / L25-11 §7.1–§7.2 (D3/D18) — semantic recovery journal recovery.
 *
 * Runs at boot, BEFORE the WebUI listens and before publishing or a manual
 * reindex is allowed. A journal whose target bytes match neither the recorded
 * old nor the recorded new digest is not guessed: it is left for a human, and
 * `isRecoveryRequired()` then keeps publishing and manual reindexing closed.
 */
async function recoverSemanticJournals(): Promise<void> {
  const projectRoot = await resolveProjectRoot();
  const result = await recoverSemanticJournalsAtStartup(projectRoot);
  await reconcileSemanticReleaseStartup(projectRoot).catch((error: unknown) => {
    console.error(
      "[lucy-semantic] release startup reconciliation failed",
      error instanceof Error ? error.message : "unknown"
    );
  });
  // Spec §5.3 — a crash between "the terminal record is durable" and "the
  // baseline advanced" is closed here, idempotently. An attempt without
  // proven terminal evidence keeps the old baseline and is marked uncertain:
  // the reconciliation never rebuilds the index, never rolls content back and
  // never writes a success that was not proven.
  await reconcilePublishWorkbenchAttempts(projectRoot).catch((error: unknown) => {
    console.error(
      "[lucy-publish-workbench] pending baseline reconciliation failed",
      error instanceof Error ? error.message : "unknown"
    );
  });
  await reconcileSemanticBatchOrphans(projectRoot).catch((error: unknown) => {
    console.error(
      "[lucy-semantic-batch] orphan task reconciliation failed",
      error instanceof Error ? error.message : "unknown"
    );
  });
  // P0-1（O1 §4.1⑥）—— 绑定注册表的启动恢复。以持久化的 `activeGeneration`
  // 提交凭据为权威：凭据已提交且引用完整 → 恢复同一 generation；只有 prepared、
  // 凭据缺失或引用不完整 → **拒绝新 begin**。不把当前作者目录自动视为已发布。
  await recoverCaliberBindingRegistry().catch((error: unknown) => {
    console.error(
      "[lucy-caliber-binding] registry recovery failed",
      error instanceof Error ? error.message : "unknown"
    );
  });
  if (!result) return;
  if (result.recovered.length > 0) {
    console.warn(`[lucy-semantic] recovered ${result.recovered.length} unfinished semantic journal(s)`);
  }
  if (result.needsRepair.length > 0) {
    console.error(
      `[lucy-semantic] ${result.needsRepair.length} semantic journal(s) need manual repair; ` +
        "publishing and manual reindex stay closed until they are resolved"
    );
  }
  if (result.activationPending.length > 0) {
    // The files are saved and verified, but the activation was never proven.
    // The release keeps `activationStatus = unconfirmed`; the index can be
    // retried from the publish workbench.
    console.warn(
      `[lucy-semantic] ${result.activationPending.length} semantic journal(s) have saved files with an unconfirmed activation`
    );
  }
}

/**
 * Lucy v0.25 / L25-16 §6.2 (F6-01 / G33) — the control plane's convergence
 * entry at boot.
 *
 * Two entries are required by the contract, and neither may be delegated to
 * the existing release-status endpoint (that endpoint only returns records and
 * never writes the control-plane state back):
 *
 * 1. **Recovery scan** — scan the non-terminal operations by operation record
 *    and walk each of them through the §6.2 convergence order.
 * 2. **Release convergence** — write the release terminal state back onto the
 *    targets and the operation.
 *
 * The exclusive ownership of the convergence is held by `recoverPending`
 * (the `recovering` set in `ops-recovery.ts`), so a concurrent recovery of the
 * same operation key is refused rather than entered twice.
 *
 * A failure here is logged and leaves the stricter state: the operation keeps
 * its non-terminal state, and the proxy still fails closed per request.
 */
async function recoverOpsControlPlane(): Promise<void> {
  try {
    const { getOpsDatabase } = await import("./ops/ops-idempotency.js");
    const { recoverNonTerminalOperations, convergePendingActivation } = await import(
      "./ops/ops-recovery.js"
    );
    const { opsAdapterFor } = await import("./ops/ops-tools.js");
    const projectRoot = await resolveProjectRoot();
    const database = await getOpsDatabase();

    const { reconcileSemanticOperations } = await import("./ops/ops-semantic-publish.js");
    await reconcileSemanticOperations(projectRoot, database);
    const recovery = await recoverNonTerminalOperations({
      adapterFor: opsAdapterFor,
      projectRoot,
      actor: "system",
      delegatedFrom: null,
      database
    });
    const scanned =
      (recovery.ok ? (recovery.data as { scanned?: number }).scanned : undefined) ?? 0;
    if (scanned > 0) {
      console.warn(`[lucy-ops] converged ${scanned} non-terminal control-plane operation(s)`);
    }

    const activation = await convergePendingActivation({ adapterFor: opsAdapterFor, database });
    const converged = (
      activation.ok ? (activation.data as { converged?: unknown[] }).converged : undefined
    ) ?? [];
    if (converged.length > 0) {
      console.warn(`[lucy-ops] wrote back ${converged.length} pending_activation target(s)`);
    }
  } catch (error) {
    console.error(
      "[lucy-ops] control-plane convergence failed",
      error instanceof Error ? error.message : "unknown"
    );
  }
}

async function start() {
  await startServer();
}

if (import.meta.url === `file://${process.argv[1]}`) {
  start().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
