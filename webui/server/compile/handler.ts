/**
 * REQ-0377 T4 — end-to-end MCP `data_query_compile` handler.
 *
 * Ordering guarantees (Spec §核心流程 / §同步发送与审计):
 *   1. canonical-only mode, explicit ACL/disclosure authorization, budget and
 *      dedicated concurrency governor;
 *   2. immutable snapshot capture + request barrier attachment (pre-queue and
 *      pre-spawn re-checks);
 *   3. isolated compile pipeline & dual-dialect AST proof (never executes SQL
 *      against any DB; no sl_query / JDBC / preview / sample / EXPLAIN);
 *   4. re-verify barrier, write the minimal admission audit row and await
 *      durable `request_admitted` + `response_prepared` in security/ledger.ts
 *      BEFORE any SQL can be released;
 *   5. pre-serialize frozen response bytes; at the ACTUAL underlying send
 *      boundary (zero `await` between check and write) synchronously verify
 *      credential expiry, evidence TTL, snapshot version/invalidation,
 *      cancellation and `sendAdmission === "allow"`, then write the frozen
 *      bytes;
 *   6. record `response_delivered` on stream finish/ack, or keep delivery
 *      `unknown` on premature close / crash (never assume HTTP 200 means
 *      delivered, never redeliver on restart);
 *   7. finally release the governor lease, detach the barrier listener, clean
 *      up child processes and release budget slots — never cache SQL, never
 *      fall back to execution, never retry in the background.
 */
import { createHash } from "node:crypto";
import { DATA_QUERY_COMPILE_TOOL } from "./constants.js";
import type { CompileDecisionReason } from "./constants.js";
import {
  CompileResourceGovernor,
  executeSemanticCompile,
  type CompileCandidateProvider,
  type ExecuteSemanticCompileResult
} from "./runner.js";
import {
  getCompileSendBarrier,
  type CompileBarrierCheck,
  type CompileRequestBarrier,
  type CompileRequestSnapshot,
  type CompileSendBarrier,
  type CompileSnapshotLoader,
  type SendAdmissionDecision
} from "./barrier.js";
import {
  normalizeCompileDecisionReason,
  normalizeCompileDeliveryStatus,
  type CompileDeliveryStatus
} from "./audit-columns.js";
import {
  recordCompileUsage,
  type CompileDeliveryOutcome,
  type CompileUsageRecorder
} from "./usage.js";
import { parseCompileAclTargetArgs } from "./arguments.js";
import { DORIS_VERIFIED_SESSION_MODE } from "./dialect-ast.js";
import {
  getCachedKtxDaemonCommand,
  resolveAndCacheKtxDaemonCommand,
  type HiveDaemonCommand,
  type HiveDaemonResolution,
  type HiveSpawner
} from "../hive/compile-bridge.js";
import type { QueryLimitPolicy } from "../proxy/query-limit-policy.js";
import type { ReleaseOperationContext, PreparedResponseSummary } from "../security/ledger.js";
import { stringifyInquiryResponse, type InquiryFailureCategory } from "../proxy/inquiry-feedback.js";
import {
  compileSourceKey,
  computeCompileDefinitionDigest,
  evaluateCompileDisclosureBinding,
  evaluateCompileRowDisclosure,
  getCompileDisclosureRecord,
  type CompileDisclosure
} from "./disclosure.js";
import {
  checkCompileConfirmationInvalidation,
  type CompileSourceRef
} from "./invalidation.js";
import {
  evaluateBaseTableEvidence,
  resolveCompileTargetRouting
} from "./evidence.js";
import { loadSemanticSourceForCompile } from "./admin.js";
import { readCompileEvidenceSnapshot } from "../object-types-sidecar.js";
import { readOrCreateSemanticInstanceId } from "../semantic-release-snapshots.js";
import { readPublishBaseline } from "../publish-workbench-state.js";
import { splitCatalogDatabase } from "../catalog-database.js";
import { readUnifiedConnections } from "../project.js";
import { readAccessYaml } from "../admin/access-config.js";
import { authorizeAndRewrite, effectivePermissions } from "../proxy/acl.js";
import { lookupFinalRows } from "../proxy/agent-constraints.js";
import { tokenHashPrefixOf } from "../proxy/authorization-barrier.js";
import { resolveQueryLimitPolicy } from "../proxy/query-limit-policy.js";
import type { Identity } from "../proxy/identity.js";
import { resolveProjectRoot } from "../project.js";

// ─── Test synchronization hooks ──────────────────────────────────────────────

export interface CompileTestSyncHooks {
  /** Pause after compile completion and before ledger admit + admission audit. */
  onBeforeAdmission?: () => Promise<void> | void;
  /** Pause after durable `response_prepared` and before the final write gate. */
  onAfterPrepared?: () => Promise<void> | void;
  /** Pause immediately before the synchronous final send critical section. */
  onBeforeFinalWrite?: () => Promise<void> | void;
}

// ─── Delivery transport abstraction ──────────────────────────────────────────

export interface CompileFrozenDelivery {
  /** Resolves true on transport finish/ack, false on premature close. */
  readonly completed: Promise<boolean>;
}

export interface CompileDeliveryTarget {
  headersSent(): boolean;
  isClosed(): boolean;
  /**
   * Synchronously sample the authorization send admission at the actual send
   * boundary. A missing barrier handle reports `"missing"` and blocks.
   */
  sampleSendAdmission(): SendAdmissionDecision;
  /**
   * Synchronously hand the frozen bytes to the underlying response stream.
   * Implementations MUST NOT await anything before writeHead/write/end.
   */
  writeFrozenNow(bytes: Buffer): CompileFrozenDelivery;
  /** Synchronously write a sanitized isError response before headers are sent. */
  writeErrorNow(bytes: Buffer): void;
}

// ─── Authorization / ledger / audit interfaces ───────────────────────────────

export interface CompileAuthorizeInput {
  identity: Identity;
  args: unknown;
}

export interface CompileAuthorizeResult {
  allowed: boolean;
  reason?: string;
  detail?: string;
  /** Optional approved permission summary hash. */
  permissionSnapshotHash?: string;
  /** Optional role ids for audit trace (never persisted on compile rows). */
  roleIds?: readonly string[];
}

export interface CompileLedgerLike {
  admit(context: ReleaseOperationContext): Promise<{ ok: boolean; code?: string }>;
  prepare(
    context: ReleaseOperationContext,
    response: PreparedResponseSummary
  ): Promise<{ ok: boolean; code?: string }>;
  delivered(context: ReleaseOperationContext): Promise<{ ok: boolean }>;
  failed(context: ReleaseOperationContext, reason: string): Promise<{ ok: boolean }>;
}

export interface CompileAuditAdmissionEntry {
  operationId: string;
  traceId: string;
  requestId: string;
  principalId: string;
  outcome: "ok" | "denied" | "error";
  decisionReason: string | null;
  durationMs: number;
  permissionSnapshotHash?: string;
  deliveryStatus: CompileDeliveryStatus;
  ingressEventId?: string;
  endpointId?: string;
  attemptId?: string;
  rpcRequestId?: string;
  client?: string;
}

export interface CompileAuditWriter {
  writeAdmission(entry: CompileAuditAdmissionEntry): Promise<void>;
  update(
    operationId: string,
    patch: {
      deliveryStatus?: CompileDeliveryStatus;
      outcome?: "ok" | "denied" | "error";
      decisionReason?: string | null;
    }
  ): Promise<void>;
}

export interface CompileHandlerDeps {
  barrier?: CompileSendBarrier;
  governor?: CompileResourceGovernor;
  ledger?: CompileLedgerLike;
  now?: () => number;
  authorize: (input: CompileAuthorizeInput) => Promise<CompileAuthorizeResult> | CompileAuthorizeResult;
  loadSnapshot: CompileSnapshotLoader;
  candidateCompiler?: CompileCandidateProvider;
  daemon?: HiveDaemonCommand;
  spawner?: HiveSpawner;
  env?: NodeJS.ProcessEnv;
  buildVersion?: string;
  ktxRuntimeVersion?: string;
  audit?: CompileAuditWriter;
  usage?: Pick<CompileUsageRecorder, "record">;
  testHooks?: CompileTestSyncHooks;
}

export interface HandleCompileCallInput {
  requestId: string | number | null;
  traceId: string;
  operationId: string;
  identity: Identity;
  args: unknown;
  rawArgumentsJson?: string;
  mode: "canonical" | "legacy";
  transport: CompileDeliveryTarget;
  /** Client disconnect / cancellation signal. */
  signal?: AbortSignal;
  auditMeta?: {
    ingressEventId?: string;
    endpointId?: string;
    attemptId?: string;
    rpcRequestId?: string;
    client?: string;
    permissionSnapshotHash?: string;
  };
}

export type HandleCompileCallResult = {
  outcome: "ok" | "denied" | "error" | "canceled";
  reason?: CompileDecisionReason;
  detail?: string;
  responseWritten: boolean;
  deliveryStatus: CompileDeliveryStatus;
  wroteSql: boolean;
  ledgerEvents: string[];
};

// ─── Failure envelopes ───────────────────────────────────────────────────────

const REASON_CATEGORY: Record<CompileDecisionReason, InquiryFailureCategory> = {
  tool_forbidden: "authorization",
  invalid_arguments: "input",
  compile_unsupported: "unsupported",
  compile_stale: "governance",
  compile_unavailable: "availability"
};

function isCompileDecisionReason(value: string): value is CompileDecisionReason {
  return (
    value === "tool_forbidden" ||
    value === "invalid_arguments" ||
    value === "compile_unsupported" ||
    value === "compile_stale" ||
    value === "compile_unavailable"
  );
}

export function buildCompileToolErrorEnvelope(
  requestId: string | number | null,
  reason: CompileDecisionReason,
  traceId: string
): string {
  const contentText = JSON.stringify({ reason, trace_id: traceId });
  const envelope = {
    jsonrpc: "2.0",
    id: requestId,
    result: {
      isError: true,
      content: [{ type: "text", text: contentText }]
    }
  };
  return stringifyInquiryResponse(
    envelope,
    {
      origin: "local",
      reason,
      category: REASON_CATEGORY[reason],
      traceId
    },
    { assumeFailure: true }
  );
}

export function buildCompileSuccessEnvelope(
  requestId: string | number | null,
  result: {
    dialect: string;
    sql: string;
    semantic_version: string;
    trace_id: string;
  }
): string {
  // Strictly five required fields, in a stable order; never rows/stats/cursor.
  const payload = {
    executed: false,
    dialect: result.dialect,
    sql: result.sql,
    semantic_version: result.semantic_version,
    trace_id: result.trace_id
  };
  return JSON.stringify({
    jsonrpc: "2.0",
    id: requestId,
    result: {
      content: [{ type: "text", text: JSON.stringify(payload) }]
    }
  });
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function sha256Hex(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function mapAclFailureReason(raw: string | undefined): CompileDecisionReason {
  if (raw === "invalid_arguments") return "invalid_arguments";
  if (raw === "compile_unsupported") return "compile_unsupported";
  if (
    raw &&
    (raw.startsWith("policy_degraded") ||
      raw === "policy_runtime_preparing" ||
      raw === "policy_lazy_compiling" ||
      raw === "policy_scope_unverified" ||
      raw === "role_compile_unavailable")
  ) {
    return "compile_unavailable";
  }
  // Unknown / unauthorized / disabled / revoked all map uniformly to
  // tool_forbidden so target existence never leaks.
  return "tool_forbidden";
}

function auditOutcomeFor(reason: CompileDecisionReason): "denied" | "error" {
  if (reason === "tool_forbidden" || reason === "invalid_arguments" || reason === "compile_stale") {
    return "denied";
  }
  return "error";
}

function usageOutcomeFor(
  reason: CompileDecisionReason,
  detail: string
): "denied" | "error" | "canceled" {
  if (detail.includes("cancel") || detail.includes("disconnect")) return "canceled";
  if (reason === "tool_forbidden" || reason === "invalid_arguments" || reason === "compile_stale") {
    return "denied";
  }
  return "error";
}

let defaultGovernor: CompileResourceGovernor | undefined;
export function getDefaultCompileGovernor(): CompileResourceGovernor {
  if (!defaultGovernor) defaultGovernor = new CompileResourceGovernor();
  return defaultGovernor;
}

let daemonReadyPromise: Promise<HiveDaemonResolution> | null = null;

/**
 * Resolve and cache the read-only KTX daemon command at startup (build/KTX
 * version keyed). Subsequent calls reuse the cached resolution; the compile
 * request path never rediscovers the environment.
 */
export function prepareCompileDaemonRuntime(options: {
  env?: NodeJS.ProcessEnv;
  buildVersion?: string;
  ktxRuntimeVersion?: string;
  reset?: boolean;
} = {}): Promise<HiveDaemonResolution> {
  if (options.reset) daemonReadyPromise = null;
  if (!daemonReadyPromise) {
    daemonReadyPromise = resolveAndCacheKtxDaemonCommand({
      ...(options.env ? { env: options.env } : {}),
      ...(options.buildVersion !== undefined ? { buildVersion: options.buildVersion } : {}),
      ...(options.ktxRuntimeVersion !== undefined
        ? { ktxRuntimeVersion: options.ktxRuntimeVersion }
        : {})
    }).catch(
      (): HiveDaemonResolution => ({
        ok: false,
        reason: "hive_compile_daemon_unavailable",
        detail: "daemon_resolution_failed"
      })
    );
  }
  return daemonReadyPromise;
}

export function resetCompileHandlerRuntimeForTests(): void {
  defaultGovernor = undefined;
  daemonReadyPromise = null;
}

function operationContext(input: HandleCompileCallInput): ReleaseOperationContext {
  return {
    operationId: input.operationId,
    actor: input.identity.userId,
    actorType: "agent",
    sessionFingerprint: input.identity.tokenHashPrefix,
    traceId: input.traceId,
    method: "tools/call",
    tool: DATA_QUERY_COMPILE_TOOL
  };
}

// ─── Main handler ────────────────────────────────────────────────────────────

export async function handleCompileCall(
  deps: CompileHandlerDeps,
  input: HandleCompileCallInput
): Promise<HandleCompileCallResult> {
  const now = deps.now ?? Date.now;
  const startedAt = now();
  const barrier = deps.barrier ?? getCompileSendBarrier();
  const governor = deps.governor ?? getDefaultCompileGovernor();
  const ledgerEvents: string[] = [];

  let auditWritten = false;
  let auditOutcome: "ok" | "denied" | "error" = "error";
  let auditReason: string | null = null;
  let auditDeliveryStatus: CompileDeliveryStatus = "unknown";
  let auditDurationMs = 0;
  let permissionSnapshotHash = input.auditMeta?.permissionSnapshotHash;
  let usageRecorded = false;
  let responseWritten = false;
  let wroteSql = false;
  let finalResult: HandleCompileCallResult | undefined;

  const usageOutcome = (
    outcome: "ok" | "denied" | "error" | "canceled",
    reason?: string,
    deliveryStatus?: CompileDeliveryOutcome
  ): void => {
    if (usageRecorded) return;
    usageRecorded = true;
    try {
      const recorder = deps.usage ?? { record: recordCompileUsage };
      recorder.record({
        outcome,
        ...(reason ? { reason } : {}),
        durationMs: Math.max(0, now() - startedAt),
        ...(deliveryStatus ? { deliveryStatus } : {})
      });
    } catch {
      // Usage must never break delivery.
    }
  };

  const writeAuditAdmission = async (
    outcome: "ok" | "denied" | "error",
    reason: string | null,
    deliveryStatus: CompileDeliveryStatus
  ): Promise<boolean> => {
    if (!deps.audit || auditWritten) return true;
    auditWritten = true;
    auditOutcome = outcome;
    auditReason = normalizeCompileDecisionReason(reason);
    auditDeliveryStatus = deliveryStatus;
    auditDurationMs = Math.max(0, now() - startedAt);
    try {
      await deps.audit.writeAdmission({
        operationId: input.operationId,
        traceId: input.traceId,
        requestId: input.requestId === null || input.requestId === undefined ? "" : String(input.requestId),
        principalId: input.identity.userId,
        outcome,
        decisionReason: auditReason,
        durationMs: auditDurationMs,
        ...(permissionSnapshotHash ? { permissionSnapshotHash } : {}),
        deliveryStatus,
        ...(input.auditMeta?.ingressEventId ? { ingressEventId: input.auditMeta.ingressEventId } : {}),
        ...(input.auditMeta?.endpointId ? { endpointId: input.auditMeta.endpointId } : {}),
        ...(input.auditMeta?.attemptId ? { attemptId: input.auditMeta.attemptId } : {}),
        ...(input.auditMeta?.rpcRequestId ? { rpcRequestId: input.auditMeta.rpcRequestId } : {}),
        ...(input.auditMeta?.client ? { client: input.auditMeta.client } : {})
      });
      return true;
    } catch {
      return false;
    }
  };

  const updateAudit = async (patch: {
    deliveryStatus?: CompileDeliveryStatus;
    outcome?: "ok" | "denied" | "error";
    decisionReason?: string | null;
  }): Promise<boolean> => {
    if (patch.deliveryStatus) auditDeliveryStatus = patch.deliveryStatus;
    if (patch.outcome) auditOutcome = patch.outcome;
    if (patch.decisionReason !== undefined) auditReason = normalizeCompileDecisionReason(patch.decisionReason);
    if (!deps.audit || !auditWritten) return true;
    try {
      await deps.audit.update(input.operationId, {
        ...(patch.deliveryStatus ? { deliveryStatus: patch.deliveryStatus } : {}),
        ...(patch.outcome ? { outcome: patch.outcome } : {}),
        ...(patch.decisionReason !== undefined
          ? { decisionReason: normalizeCompileDecisionReason(patch.decisionReason) }
          : {})
      });
      return true;
    } catch {
      return false;
    }
  };

  const writeErrorResponse = (reason: CompileDecisionReason): boolean => {
    if (responseWritten || input.transport.headersSent() || input.transport.isClosed()) return false;
    const bytes = Buffer.from(buildCompileToolErrorEnvelope(input.requestId, reason, input.traceId), "utf8");
    input.transport.writeErrorNow(bytes);
    responseWritten = true;
    return true;
  };

  /** Failure before any ledger admission. */
  const failEarly = async (
    reason: CompileDecisionReason,
    detail: string,
    options: { audit?: boolean } = {}
  ): Promise<HandleCompileCallResult> => {
    const outcome = auditOutcomeFor(reason);
    if (options.audit !== false) {
      await writeAuditAdmission(outcome, reason, "unknown");
    }
    usageOutcome(usageOutcomeFor(reason, detail), reason);
    writeErrorResponse(reason);
    return {
      outcome: outcome === "denied" ? "denied" : usageOutcomeFor(reason, detail) === "canceled" ? "canceled" : "error",
      reason,
      detail,
      responseWritten,
      deliveryStatus: "unknown",
      wroteSql: false,
      ledgerEvents
    };
  };

  let requestBarrier: CompileRequestBarrier | undefined;
  let compileController: AbortController | undefined;
  let unlinkDisconnect: (() => void) | undefined;
  let snapshot: CompileRequestSnapshot | undefined;

  try {
    // 1. Canonical-only mode.
    if (input.mode !== "canonical") {
      return await failEarly("tool_forbidden", "compile_canonical_only");
    }

    // 2. Explicit ACL / disclosure target authorization (uniform tool_forbidden
    // for unknown vs unauthorized targets).
    let authorized: CompileAuthorizeResult;
    try {
      authorized = await deps.authorize({ identity: input.identity, args: input.args });
    } catch {
      authorized = { allowed: false, reason: "tool_forbidden" };
    }
    if (!authorized.allowed) {
      const reason = mapAclFailureReason(authorized.reason);
      return await failEarly(reason, reason === "tool_forbidden" ? "authorization_denied" : `${reason}`);
    }
    if (authorized.permissionSnapshotHash) permissionSnapshotHash = authorized.permissionSnapshotHash;

    // Shape must be strict; never alias-rewrite or accept execution switches.
    const parsed = parseCompileAclTargetArgs(input.args);
    if (!parsed.ok) {
      const reason: CompileDecisionReason = parsed.reason;
      return await failEarly(reason, parsed.detail);
    }

    // 3. Immutable snapshot + request barrier.
    compileController = new AbortController();
    if (input.signal) {
      if (input.signal.aborted) compileController.abort("compile_canceled");
      else {
        const onAbort = (): void => compileController?.abort("compile_canceled");
        input.signal.addEventListener("abort", onAbort, { once: true });
        unlinkDisconnect = () => input.signal?.removeEventListener("abort", onAbort);
      }
    }
    const captured = await barrier.captureImmutableSnapshot({
      principalId: input.identity.userId,
      credentialId: input.identity.tokenHashPrefix ?? input.identity.tokenLabel,
      connectionId: parsed.connectionId,
      sourceName: parsed.sourceName,
      traceId: input.traceId,
      loader: deps.loadSnapshot,
      signal: compileController.signal
    });
    if (!captured.ok) {
      const canceled = captured.detail.includes("cancel");
      const result = await failEarly(captured.reason, captured.detail);
      return canceled ? { ...result, outcome: "canceled" } : result;
    }
    snapshot = captured.snapshot;
    requestBarrier = barrier.attachRequestBarrier(snapshot, compileController, {
      onRevoked: () => {
        try {
          compileController?.abort("compile_revoked");
        } catch {
          // ignore
        }
      }
    });
    // Client disconnect aborts the in-flight compile and blocks delivery.
    input.signal?.addEventListener("abort", () => requestBarrier?.notifyDisconnect(), { once: true });

    // Pre-queue check.
    const preQueue = requestBarrier.assertPreQueue(now());
    if (!preQueue.allowed) {
      return await failEarly(
        preQueue.reason,
        preQueue.detail,
        { audit: true }
      );
    }

    // 4. Isolated compile pipeline & dual-dialect AST proof.
    let daemon = deps.daemon;
    if (!deps.candidateCompiler && !daemon) {
      const cached = getCachedKtxDaemonCommand({
        ...(deps.env ? { env: deps.env } : {}),
        ...(deps.buildVersion !== undefined ? { buildVersion: deps.buildVersion } : {}),
        ...(deps.ktxRuntimeVersion !== undefined ? { ktxRuntimeVersion: deps.ktxRuntimeVersion } : {})
      });
      if (cached && cached.ok) {
        daemon = cached.command;
      } else {
        // Startup-cached resolution (shared promise; not per-request discovery).
        const resolution = await prepareCompileDaemonRuntime({
          ...(deps.env ? { env: deps.env } : {}),
          ...(deps.buildVersion !== undefined ? { buildVersion: deps.buildVersion } : {}),
          ...(deps.ktxRuntimeVersion !== undefined ? { ktxRuntimeVersion: deps.ktxRuntimeVersion } : {})
        });
        if (!resolution.ok) {
          return await failEarly("compile_unavailable", "hive_compile_daemon_unavailable");
        }
        daemon = resolution.command;
      }
    }

    let candidateCompiler = deps.candidateCompiler;
    if (!candidateCompiler) {
      // Use the default isolated bridge with the pre-resolved daemon.
      candidateCompiler = undefined;
    } else {
      // Re-check the barrier immediately before spawning the compiler.
      const baseCompiler = candidateCompiler;
      candidateCompiler = async (ctx) => {
        const preSpawn = requestBarrier!.assertPreSpawn(now());
        if (!preSpawn.allowed) {
          return {
            ok: false,
            reason: preSpawn.reason,
            detail: preSpawn.detail,
            closeConfirmed: true
          };
        }
        return baseCompiler(ctx);
      };
    }

    const compileResult: ExecuteSemanticCompileResult = await executeSemanticCompile({
      governor,
      args: input.args,
      ...(input.rawArgumentsJson !== undefined
        ? { rawArgumentsJson: input.rawArgumentsJson }
        : {}),
      principalId: input.identity.userId,
      signal: compileController.signal,
      source: snapshot.source,
      routing: snapshot.routing,
      evidence: snapshot.evidence,
      rowPredicate: snapshot.rowPredicate,
      limitPolicy: snapshot.limitPolicy,
      semanticVersion: snapshot.semanticVersion,
      traceId: input.traceId,
      sessionMode:
        snapshot.sessionMode ??
        (snapshot.routing.dialect === "doris" ? DORIS_VERIFIED_SESSION_MODE : "default"),
      ...(snapshot.candidateDialect !== undefined
        ? { candidateDialect: snapshot.candidateDialect }
        : {}),
      ...(candidateCompiler ? { candidateCompiler } : {}),
      ...(daemon ? { daemon } : {}),
      ...(deps.spawner ? { spawner: deps.spawner } : {}),
      ...(deps.env ? { env: deps.env } : {}),
      ...(deps.buildVersion !== undefined ? { buildVersion: deps.buildVersion } : {}),
      ...(deps.ktxRuntimeVersion !== undefined
        ? { ktxRuntimeVersion: deps.ktxRuntimeVersion }
        : {}),
      ...(snapshot.maxSqlBytes !== undefined ? { maxSqlBytes: snapshot.maxSqlBytes } : {}),
      ...(snapshot.literalPolicy ? { literalPolicy: snapshot.literalPolicy } : {}),
      ...(snapshot.partitionGovernance
        ? { partitionGovernance: snapshot.partitionGovernance }
        : {}),
      ...(snapshot.systemPredicates
        ? { systemPredicates: snapshot.systemPredicates }
        : {})
    });
    if (!compileResult.ok) {
      const canceled = compileResult.detail.includes("cancel") || compileResult.detail.includes("revoked");
      const result = await failEarly(compileResult.reason, compileResult.detail);
      return canceled ? { ...result, outcome: "canceled" } : result;
    }

    // 5. Re-verify barrier after compile, before admission.
    const postCompile = requestBarrier.assertPreSpawn(now());
    if (!postCompile.allowed) {
      return await failEarly(postCompile.reason, postCompile.detail);
    }

    // Sync point: pause before ledger admit + admission audit.
    if (deps.testHooks?.onBeforeAdmission) {
      await deps.testHooks.onBeforeAdmission();
    }
    if (requestBarrier.isAborted()) {
      const check = requestBarrier.assertPreSpawn(now());
      return await failEarly(check.allowed ? "compile_unavailable" : check.reason, check.allowed ? "compile_canceled" : check.detail);
    }
    const afterHook = requestBarrier.assertPreSpawn(now());
    if (!afterHook.allowed) {
      return await failEarly(afterHook.reason, afterHook.detail);
    }
    // Re-check authorization so tool revocation / scope narrowing / principal
    // disable changes are respected even if no invalidation event reached us.
    let reauthorized: CompileAuthorizeResult;
    try {
      reauthorized = await deps.authorize({ identity: input.identity, args: input.args });
    } catch {
      reauthorized = { allowed: false, reason: "tool_forbidden" };
    }
    if (!reauthorized.allowed) {
      const reason = mapAclFailureReason(reauthorized.reason);
      return await failEarly(reason, reason === "tool_forbidden" ? "authorization_denied" : reason);
    }
    const afterReauth = requestBarrier.assertPreSpawn(now());
    if (!afterReauth.allowed) {
      return await failEarly(afterReauth.reason, afterReauth.detail);
    }

    // Pre-serialize frozen response bytes.
    const successEnvelopeText = buildCompileSuccessEnvelope(input.requestId, {
      dialect: compileResult.dialect,
      sql: compileResult.sql,
      semantic_version: compileResult.semantic_version,
      trace_id: compileResult.trace_id
    });
    const frozenResponseBytes = Buffer.from(successEnvelopeText, "utf8");
    // Drop our local SQL string reference; only the frozen bytes remain until
    // the synchronous send gate either writes or discards them.
    const frozenSqlBytes = frozenResponseBytes;

    const context = operationContext(input);

    // Durable `request_admitted`.
    const ledger = deps.ledger;
    if (ledger) {
      const admitted = await ledger.admit(context).catch(() => ({ ok: false as const, code: "admit_failed" }));
      if (!admitted.ok) {
        return await failEarly("compile_unavailable", "audit_admission_failed");
      }
      ledgerEvents.push("request_admitted");
    }

    // Minimal admission audit row BEFORE response_prepared.
    const auditOk = await writeAuditAdmission("ok", "allowed", "unknown");
    if (!auditOk) {
      if (ledger) {
        await ledger.failed(context, "audit_unavailable").catch(() => undefined);
        ledgerEvents.push("response_failed");
      }
      return await failEarly("compile_unavailable", "audit_persistence_failed", { audit: false });
    }

    // Durable `response_prepared`.
    if (ledger) {
      const summary: PreparedResponseSummary = {
        status: 200,
        bytes: frozenResponseBytes.byteLength,
        sha256: sha256Hex(frozenResponseBytes)
      };
      const prepared = await ledger.prepare(context, summary).catch(() => ({
        ok: false as const,
        code: "prepare_failed"
      }));
      if (!prepared.ok) {
        await ledger.failed(context, "audit_prepare_failed").catch(() => undefined);
        ledgerEvents.push("response_failed");
        await updateAudit({
          deliveryStatus: "unknown",
          outcome: "error",
          decisionReason: "compile_unavailable"
        });
        usageOutcome("error", "compile_unavailable");
        writeErrorResponse("compile_unavailable");
        return {
          outcome: "error",
          reason: "compile_unavailable",
          detail: "audit_prepare_failed",
          responseWritten,
          deliveryStatus: "unknown",
          wroteSql: false,
          ledgerEvents
        };
      }
      ledgerEvents.push("response_prepared");
    }
    const preparedAuditOk = await updateAudit({ deliveryStatus: "prepared" });
    if (!preparedAuditOk) {
      if (ledger) {
        await ledger.failed(context, "audit_unavailable").catch(() => undefined);
        ledgerEvents.push("response_failed");
      }
      usageOutcome("error", "compile_unavailable");
      writeErrorResponse("compile_unavailable");
      return {
        outcome: "error",
        reason: "compile_unavailable",
        detail: "audit_persistence_failed",
        responseWritten,
        deliveryStatus: "unknown",
        wroteSql: false,
        ledgerEvents
      };
    }

    // Sync point after durable PREPARE.
    if (deps.testHooks?.onAfterPrepared) {
      await deps.testHooks.onAfterPrepared();
    }
    if (deps.testHooks?.onBeforeFinalWrite) {
      await deps.testHooks.onBeforeFinalWrite();
    }

    // 7. CRITICAL SYNCHRONOUS FINAL SEND GATE — ZERO `await` between the check
    // and the underlying writeHead/end.
    let finalCheck: CompileBarrierCheck;
    let delivery: CompileFrozenDelivery | undefined;
    {
      const sendNow = now();
      const admissionDecision = input.transport.sampleSendAdmission();
      finalCheck = requestBarrier.assertFinalSendSync(sendNow, admissionDecision);
      if (finalCheck.allowed) {
        if (input.transport.headersSent() || input.transport.isClosed()) {
          finalCheck = {
            allowed: false,
            reason: "compile_unavailable",
            detail: "transport_closed_before_send",
            discardSql: true
          };
        } else {
          delivery = input.transport.writeFrozenNow(frozenSqlBytes);
          wroteSql = true;
          responseWritten = true;
        }
      }
    }

    if (!finalCheck.allowed) {
      // Discard SQL immediately; never retry or fall back.
      frozenSqlBytes.fill(0);
      if (ledger) {
        await ledger.failed(context, finalCheck.reason).catch(() => undefined);
        ledgerEvents.push("response_failed");
      }
      const outcome = finalCheck.reason === "tool_forbidden" ? "denied" : "error";
      await updateAudit({
        deliveryStatus: "unknown",
        outcome,
        decisionReason: finalCheck.reason
      });
      usageOutcome(usageOutcomeFor(finalCheck.reason, finalCheck.detail), finalCheck.reason, "failed");
      writeErrorResponse(finalCheck.reason);
      return {
        outcome,
        reason: finalCheck.reason,
        detail: finalCheck.detail,
        responseWritten,
        deliveryStatus: "unknown",
        wroteSql: false,
        ledgerEvents
      };
    }

    const delivered = await (delivery as CompileFrozenDelivery).completed;
    if (delivered) {
      if (ledger) {
        await ledger.delivered(context).catch(() => undefined);
        ledgerEvents.push("response_delivered");
      }
      await updateAudit({ deliveryStatus: "sent" });
      usageOutcome("ok", "allowed", "sent");
      finalResult = {
        outcome: "ok",
        responseWritten: true,
        deliveryStatus: "sent",
        wroteSql: true,
        ledgerEvents
      };
    } else {
      // Premature close after prepared: delivery is unknown, never redeliver.
      if (ledger) {
        await ledger.failed(context, "client_closed_before_finish").catch(() => undefined);
        ledgerEvents.push("response_failed");
      }
      await updateAudit({ deliveryStatus: "unknown" });
      usageOutcome("ok", "delivery_unknown", "unknown");
      finalResult = {
        outcome: "ok",
        responseWritten: true,
        deliveryStatus: "unknown",
        wroteSql: true,
        ledgerEvents
      };
    }
    return finalResult;
  } finally {
    unlinkDisconnect?.();
    requestBarrier?.release();
    try {
      compileController?.abort("compile_finally");
    } catch {
      // ignore
    }
    if (!finalResult && !usageRecorded) {
      // Unexpected exception path: release resources; never deliver SQL.
      usageOutcome("error", "compile_unexpected_error");
    }
  }
}

// ─── Node HTTP delivery target (used by the proxy) ───────────────────────────

export interface NodeCompileDeliveryTargetOptions {
  sendAdmission: () => SendAdmissionDecision;
}

export function createNodeCompileDeliveryTarget(
  res: import("node:http").ServerResponse,
  options: NodeCompileDeliveryTargetOptions
): CompileDeliveryTarget {
  return {
    headersSent: () => res.headersSent,
    isClosed: () => res.destroyed || res.writableEnded,
    sampleSendAdmission: options.sendAdmission,
    writeFrozenNow(bytes: Buffer): CompileFrozenDelivery {
      let resolveCompleted!: (delivered: boolean) => void;
      const completed = new Promise<boolean>((resolve) => {
        resolveCompleted = resolve;
      });
      let settled = false;
      const finish = (delivered: boolean): void => {
        if (settled) return;
        settled = true;
        resolveCompleted(delivered);
      };
      res.once("finish", () => finish(res.statusCode === 200));
      res.once("close", () => finish(res.writableFinished && res.statusCode === 200));
      res.writeHead(200, {
        "content-type": "application/json",
        "content-length": bytes.byteLength
      });
      res.end(bytes);
      return { completed };
    },
    writeErrorNow(bytes: Buffer): void {
      if (res.writableEnded || res.destroyed || res.headersSent) return;
      res.writeHead(200, {
        "content-type": "application/json",
        "content-length": bytes.byteLength
      });
      res.end(bytes);
    }
  };
}

// ─── Production audit writer ─────────────────────────────────────────────────

export function createProductionCompileAuditWriter(): CompileAuditWriter {
  return {
    async writeAdmission(entry) {
      const { writeLog } = await import("../proxy/audit.js");
      await writeLog({
        ts: new Date().toISOString(),
        userId: entry.principalId,
        tool: DATA_QUERY_COMPILE_TOOL,
        outcome: entry.outcome,
        durationMs: entry.durationMs,
        requestId: entry.requestId,
        ...(entry.traceId ? { traceId: entry.traceId } : {}),
        ...(entry.operationId ? { operationId: entry.operationId } : {}),
        ...(entry.ingressEventId ? { ingressEventId: entry.ingressEventId } : {}),
        ...(entry.endpointId ? { endpointId: entry.endpointId } : {}),
        ...(entry.attemptId ? { attemptId: entry.attemptId } : {}),
        ...(entry.rpcRequestId ? { rpcRequestId: entry.rpcRequestId } : {}),
        ...(entry.permissionSnapshotHash
          ? { permissionSnapshotHash: entry.permissionSnapshotHash }
          : {}),
        ...(entry.decisionReason ? { decisionReason: entry.decisionReason } : {}),
        deliveryStatus: entry.deliveryStatus
      });
    },
    async update(operationId, patch) {
      const { updateCompileAccessLogRow } = await import("../proxy/audit.js");
      await updateCompileAccessLogRow(operationId, patch);
    }
  };
}

// ─── Production snapshot loader ──────────────────────────────────────────────

function physicalSegments(
  physicalTableRaw: string,
  bindingSchema: string
): { catalog: string | null; schema: string; table: string } {
  const parts = physicalTableRaw.split(".").map((part) => part.trim()).filter(Boolean);
  if (parts.length >= 3) {
    return { catalog: parts[0]!, schema: parts[1]!, table: parts.slice(2).join(".") };
  }
  if (parts.length === 2) {
    return { catalog: null, schema: parts[0]!, table: parts[1]! };
  }
  return { catalog: null, schema: bindingSchema, table: parts[0] ?? physicalTableRaw };
}

function compileCatalogForConnection(connection: {
  engine?: string;
  catalog?: string;
  database?: string;
}): string | null {
  const engine = (connection.engine ?? "").trim().toLowerCase();
  if (engine === "doris" || engine === "apache-doris") {
    const split = splitCatalogDatabase(connection.database);
    return connection.catalog?.trim() || split?.catalog || "internal";
  }
  return "";
}

function parseExpiresAtMs(raw: unknown): number | undefined {
  if (raw === undefined || raw === null || raw === "") return undefined;
  const parsed = raw instanceof Date ? raw.getTime() : Date.parse(String(raw));
  return Number.isFinite(parsed) ? parsed : undefined;
}

export interface ProductionCompileDepsOptions {
  identity: Identity;
  projectRoot?: string;
  barrier?: CompileSendBarrier;
  governor?: CompileResourceGovernor;
  ledger?: CompileLedgerLike;
  audit?: CompileAuditWriter;
  candidateCompiler?: CompileCandidateProvider;
  daemon?: HiveDaemonCommand;
  spawner?: HiveSpawner;
  env?: NodeJS.ProcessEnv;
  now?: () => number;
  testHooks?: CompileTestSyncHooks;
}

/**
 * Build production handler dependencies for one authenticated identity.
 *
 * The snapshot loader reads published semantic manifests/overlays, the v2
 * object-types evidence sidecar, effective permissions, persisted compile
 * disclosures and the invalidation ledger. It never probes a business DB.
 */
export async function createProductionCompileDeps(
  options: ProductionCompileDepsOptions
): Promise<CompileHandlerDeps> {
  const projectRoot = options.projectRoot ?? (await resolveProjectRoot());
  const identity = options.identity;

  const loadSnapshot: CompileSnapshotLoader = async (ctx) => {
    const resolved = await effectivePermissions(identity);
    if (!resolved.ok) {
      const reason: CompileDecisionReason =
        resolved.reason.includes("compile") || resolved.reason.includes("policy")
          ? "compile_unavailable"
          : "tool_forbidden";
      return { ok: false, reason, detail: "permission_resolution_failed" };
    }
    const permissions = resolved.permissions;
    if (permissions.legacyAllow || permissions.roleIds.length === 0) {
      return { ok: false, reason: "tool_forbidden", detail: "authorization_denied" };
    }
    const bindings = (permissions.compileBindings ?? []).filter(
      (binding) => binding.connectionId === ctx.connectionId && binding.sourceName === ctx.sourceName
    );
    if (bindings.length === 0) {
      return { ok: false, reason: "tool_forbidden", detail: "authorization_denied" };
    }

    const access = await readAccessYaml(projectRoot);
    const config = access.config as unknown as {
      users?: Array<Record<string, unknown>>;
      roles?: Record<string, Record<string, unknown>>;
    };
    const user = (config.users ?? []).find((item) => item.id === identity.userId);
    if (!user || user.enabled === false) {
      return { ok: false, reason: "tool_forbidden", detail: "credential_inactive" };
    }
    const tokens = Array.isArray(user.tokens) ? (user.tokens as Array<Record<string, unknown>>) : [];
    const token =
      tokens.find((item) => tokenHashPrefixOf(item as { hash?: unknown; value?: unknown }) === identity.tokenHashPrefix) ??
      (tokens.length === 1 ? tokens[0] : undefined);
    const credentialExpiresAt = token ? parseExpiresAtMs(token.expires_at) : undefined;

    const connections = await readUnifiedConnections(projectRoot);
    const connection = connections.find((item) => item.id === ctx.connectionId);
    if (!connection) {
      return { ok: false, reason: "compile_unavailable", detail: "connection_unavailable" };
    }

    const instanceId = await readOrCreateSemanticInstanceId(projectRoot);
    const baseline = await readPublishBaseline(projectRoot).catch(() => null);
    const semanticVersion = baseline?.releaseId ?? "pub-local";

    let lastFailure: { reason: CompileDecisionReason; detail: string } = {
      reason: "compile_unsupported",
      detail: "no_valid_compile_binding"
    };

    for (const binding of bindings) {
      const semantic = await loadSemanticSourceForCompile(
        projectRoot,
        ctx.connectionId,
        binding.schema,
        ctx.sourceName
      );
      if (!semantic.ok) {
        lastFailure = {
          reason: semantic.reason === "unavailable" ? "compile_unavailable" : "compile_unsupported",
          detail: semantic.detail
        };
        continue;
      }
      if (semantic.tableShapeUnsupported) {
        lastFailure = { reason: "compile_unsupported", detail: "table_shape_unsupported" };
        continue;
      }
      const segments = physicalSegments(semantic.physicalTableRaw, binding.schema);
      const computedCatalog = compileCatalogForConnection(connection);
      const catalog =
        segments.catalog !== null
          ? computedCatalog === ""
            ? ""
            : segments.catalog
          : computedCatalog ?? "";
      const expectedSchema = segments.schema || binding.schema;
      const expectedTable = segments.table;
      const tuple = {
        instanceId,
        connectionId: ctx.connectionId,
        catalog,
        schema: expectedSchema,
        table: expectedTable
      };
      const lookup = await readCompileEvidenceSnapshot(projectRoot, tuple);
      const evidenceEval = evaluateBaseTableEvidence({ lookup, expected: tuple });
      if (!evidenceEval.ok) {
        lastFailure = { reason: evidenceEval.reason, detail: evidenceEval.detail };
        continue;
      }
      const routing = resolveCompileTargetRouting({
        connection,
        instanceId,
        evidence: evidenceEval.evidence
      });
      if (!routing.ok) {
        lastFailure = { reason: "compile_unsupported", detail: routing.detail };
        continue;
      }
      const finalRows = lookupFinalRows(
        permissions.finalRowsBySource,
        ctx.connectionId,
        ctx.sourceName,
        binding.rowGrant
      ) as never;
      const rowDisclosure = evaluateCompileRowDisclosure(finalRows, {
        visibleColumns: semantic.directVisibleColumns.map((column) => column.name),
        isConstantDisclosable: () => true,
        sourceName: ctx.sourceName
      });
      if (!rowDisclosure.ok) {
        lastFailure = { reason: "compile_unsupported", detail: rowDisclosure.detail };
        continue;
      }
      const definitionDigest = computeCompileDefinitionDigest({
        engine: routing.dialect,
        instanceId,
        catalog: routing.catalog,
        database: routing.database,
        table: routing.table,
        tableType: evidenceEval.evidence.tableType,
        evidenceKind: evidenceEval.evidence.evidenceKind,
        columns: semantic.columns,
        measures: semantic.measures,
        partitionKeys: evidenceEval.evidence.partitionKeys ?? semantic.partitionKeys,
        rowPredicate: rowDisclosure.predicate
      });
      const role = config.roles?.[binding.roleId] as
        | { compileDisclosure?: CompileDisclosure }
        | undefined;
      const record = getCompileDisclosureRecord(
        role?.compileDisclosure,
        ctx.connectionId,
        ctx.sourceName
      );
      const bindingEval = evaluateCompileDisclosureBinding({
        record,
        currentDigest: definitionDigest
      });
      if (!bindingEval.ok) {
        lastFailure = { reason: "compile_stale", detail: bindingEval.detail };
        continue;
      }
      const invalidation = checkCompileConfirmationInvalidation({
        roleId: binding.roleId,
        connectionId: ctx.connectionId,
        sourceName: ctx.sourceName,
        confirmedAt: bindingEval.record.confirmedAt
      });
      if (!invalidation.valid) {
        lastFailure = { reason: "compile_stale", detail: "confirmation_invalidated" };
        continue;
      }

      const evidenceObservedAt = Date.parse(evidenceEval.evidence.observedAt);
      if (!Number.isFinite(evidenceObservedAt)) {
        lastFailure = { reason: "compile_unavailable", detail: "evidence_observed_invalid" };
        continue;
      }
      const limitPolicy = resolveQueryLimitPolicy(identity.workloadClass, options.env ?? process.env);

      return {
        ok: true,
        state: {
          credentialActive: user.enabled !== false,
          ...(credentialExpiresAt !== undefined ? { credentialExpiresAt } : {}),
          grantRevision: `${binding.roleId}:${bindingEval.record.grantRevision}`,
          sourceDefinitionDigest: definitionDigest,
          semanticVersion,
          rowPolicyDigest: JSON.stringify(rowDisclosure.predicate),
          evidenceSyncSeq: evidenceEval.evidence.syncSeq,
          evidenceObservedAt,
          roleIds: [...permissions.roleIds],
          compileGrantRef: `${binding.roleId}:${ctx.connectionId}:${ctx.sourceName}`,
          physicalTable: routing.physicalTable,
          dialect: routing.dialect,
          ...(permissions.snapshotHash ? { permissionSnapshotHash: permissions.snapshotHash } : {})
        },
        source: {
          name: ctx.sourceName,
          grain: semantic.grain,
          columns: semantic.columns.map((column) => ({
            name: column.name,
            type: column.type,
            visible: column.visible
          })),
          measures: semantic.measures.map((measure) => ({
            name: measure.name,
            aggregation: "SUM",
            column: measure.column
          })),
          partitionKeys: []
        },
        routing,
        evidence: evidenceEval.evidence,
        rowPredicate: rowDisclosure.predicate,
        limitPolicy
      };
    }
    return { ok: false, ...lastFailure };
  };

  return {
    ...(options.barrier ? { barrier: options.barrier } : {}),
    ...(options.governor ? { governor: options.governor } : {}),
    ...(options.ledger ? { ledger: options.ledger } : {}),
    now: options.now ?? Date.now,
    authorize: async ({ identity: authIdentity, args }) => {
      const decision = await authorizeAndRewrite(authIdentity, DATA_QUERY_COMPILE_TOOL, args);
      if (!decision.allowed) {
        return { allowed: false, ...(decision.reason ? { reason: decision.reason } : {}) };
      }
      return { allowed: true };
    },
    loadSnapshot,
    ...(options.candidateCompiler ? { candidateCompiler: options.candidateCompiler } : {}),
    ...(options.daemon ? { daemon: options.daemon } : {}),
    ...(options.spawner ? { spawner: options.spawner } : {}),
    ...(options.env ? { env: options.env } : {}),
    audit: options.audit ?? createProductionCompileAuditWriter(),
    ...(options.testHooks ? { testHooks: options.testHooks } : {})
  };
}
