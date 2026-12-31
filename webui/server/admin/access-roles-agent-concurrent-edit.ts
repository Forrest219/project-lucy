/**
 * P1-59 — object-version write protocol for Role / Agent saves (Wave 2 core).
 *
 * Authority: docs/specs/lucy-20261119-roles-agent-concurrent-edit-spec.md §3–§4
 *
 * Routes read fresh compiler inputs on preview and commit. Client digests
 * are diagnostics only, never authoritative inputs to a save.
 */
import { sha256Hex, stableJson } from "../config-digest.js";
import { isLiveCompilePreviewToken } from "../compile/preview-token.js";
import { randomUUID } from "node:crypto";
import { evaluateGovernanceOverride, type AccessGovernanceOverrideRequest, type AccessGovernanceGateDecision } from "../access-governance-gate.js";
import { expandRowPolicyTemplatesInConfig, type AccessConfigWithTemplates } from "./row-policy-templates.js";
import type { YamlAccessConfig, YamlRole, YamlUser } from "./access-config.js";
import {
  buildRacsReceipt,
  embedRacsReceiptInSummary,
  evaluateRacsIdempotencyClaim,
  isValidClientOperationId,
  parseRacsReceiptFromSummary,
  racsIdempotencyKey,
  type RacsIdempotencyClaimResult,
  type RacsIdempotencyRejectCode,
  type RacsObjectKind,
  type RacsReceipt
} from "./access-write-status.js";
import { getAuditDb } from "./audit.js";
import { computeCandidateConfigDigest } from "./access-object-version.js";
import { trustedActorFromRequest, type TrustedActor } from "../security/request-actor.js";
import { buildAdminPermissionContext, roleCompileInputClosureForAdmin, resolveRoleIds, type RoleCompileMemo, type SourceMapState } from "../proxy/acl.js";
import { parseAccessConfigText } from "../proxy/identity.js";
import { stringifySafe } from "../yaml-safe";
import { requireWebuiAuthHook } from "../auth/guard.js";
import { readAccessRecoveryState } from "../access-recovery.js";
import type { FastifyReply, FastifyRequest } from "fastify";
import { readPublishCoordinatorLock, withPublishCoordinator, PublishCoordinatorBusyError, publishCoordinatorAcquiredAtMs, publishWaitConfigFromEnv, type PublishEntryKind, type PublishLockHolder } from "../publish-coordinator.js";
import { connectionCapabilityFenceAcquiredAtMs, withConnectionCapabilityFence } from "./connection-capability-fence.js";
import { withPublishVerificationTiming, type PublishVerificationTiming } from "../runtime/publish-verification-timing.js";
import { prepareAccessCandidateOutsideLock } from "../proxy/acl.js";
import {
  accessWriteBusyRefusal,
  accessWritePreparationTimeoutRefusal,
  AccessWriteCandidateChangedError,
  advanceChannelProgress,
  allowCandidateRebuild,
  claimInFlight,
  inFlightReplayRefusal,
  preparationWallBudgetMsFromEnv,
  publicBusyHolder,
  releaseCandidateHolder,
  releaseInFlight,
  reserveCandidateTicket,
  withAccessWriteCandidate,
  type AccessWriteBusyReason,
  type AccessWriteRefusal
} from "../runtime/authorization-write-liveness.js";

/** REQ-0143 — count real edit phases after admission, not slot waits. */
export function noteAccessWriteEditPhase(): void {
  advanceChannelProgress("accessWrite");
}
import {
  ACCESS_OBJECT_VERSION_VOCABULARY,
  type BaseObjectVersion,
  type GovernanceEffectFacts,
  baseObjectVersionForAbsence,
  baseObjectVersionsEqual,
  collectAgentPreviewDependencies,
  collectRolePreviewDependencies,
  computeAgentBaseObjectVersion,
  computePreviewDependenciesDigest,
  computePreviewEffectDigest,
  computeRoleBaseObjectVersion,
  digestNormalizedPatch,
  serializeBaseObjectVersion
} from "./access-object-version.js";

export const PREVIEW_TOKEN_VOCABULARY = "racs-v1-preview-1";
export const PREVIEW_INPUT_CHANGED_CODE = "PREVIEW_INPUT_CHANGED";
export const MIXED_VERSION_PROTOCOL_CODE = "MIXED_VERSION_PROTOCOL";

export class MixedVersionProtocolError extends Error {
  readonly code = MIXED_VERSION_PROTOCOL_CODE;
  readonly statusCode = 400;

  constructor() {
    super("version and baseObjectVersion cannot be sent together; use legacy file version or object version protocol");
    this.name = "MixedVersionProtocolError";
  }
}

export class AccessObjectTargetChangedError extends Error {
  readonly code = "OBJECT_TARGET_CHANGED";
  readonly statusCode = 409;

  constructor(message = "target object changed or was removed; refresh and compare") {
    super(message);
    this.name = "AccessObjectTargetChangedError";
  }
}

export class AccessObjectVersionMismatchError extends Error {
  readonly code = "VERSION_CONFLICT";
  readonly statusCode = 409;
  readonly conflictKind = "object_version";

  constructor(
    readonly currentObjectVersion?: string,
    readonly requestedObjectVersion?: string
  ) {
    super("配置已变化：目标对象版本不一致，请比较后重新预览");
    this.name = "AccessObjectVersionMismatchError";
  }
}

export class PreviewInputChangedError extends Error {
  readonly code = PREVIEW_INPUT_CHANGED_CODE;
  readonly statusCode = 409;

  constructor() {
    super("preview inputs changed; re-run dryRun and confirm again");
    this.name = "PreviewInputChangedError";
  }
}

export class PreviewTokenRequiredError extends Error {
  readonly code = "PREVIEW_TOKEN_REQUIRED";
  readonly statusCode = 409;

  constructor() {
    super("previewToken is required for object-version saves");
    this.name = "PreviewTokenRequiredError";
  }
}

export type AccessWriteVersionMode =
  | { mode: "legacy" }
  | { mode: "object"; baseObjectVersion: BaseObjectVersion };

export interface AccessWriteProtocolFields {
  version?: string;
  baseObjectVersion?: string;
  previewToken?: string;
  operationId?: string;
  compileInputsDigest?: string;
  /** REQ-0377 T3 — included in the request digest when present. */
  compileIntent?: unknown;
  compileConfirmation?: unknown;
}

export function parseSerializedBaseObjectVersion(serialized: string): BaseObjectVersion | undefined {
  const parts = serialized.split(":");
  if (parts.length < 3) return undefined;
  const kind = parts[0];
  const objectId = parts[1];
  const canonicalWritableObjectDigest = parts.slice(2).join(":");
  if (kind !== "role" && kind !== "agent") return undefined;
  if (!objectId || !canonicalWritableObjectDigest) return undefined;
  return {
    vocabulary: ACCESS_OBJECT_VERSION_VOCABULARY,
    kind,
    objectId,
    canonicalWritableObjectDigest
  };
}

/** Re-export for routes that already import from access-object-version. */
export { serializeBaseObjectVersion };

export function resolveAccessWriteVersionMode(fields: AccessWriteProtocolFields): AccessWriteVersionMode {
  const hasLegacy = typeof fields.version === "string" && fields.version.length > 0;
  const hasObject =
    typeof fields.baseObjectVersion === "string" && fields.baseObjectVersion.trim().length > 0;
  if (hasLegacy && hasObject) {
    throw new MixedVersionProtocolError();
  }
  if (hasObject) {
    const parsed = parseSerializedBaseObjectVersion(fields.baseObjectVersion!.trim());
    if (!parsed) {
      throw new Error("invalid baseObjectVersion");
    }
    return { mode: "object", baseObjectVersion: parsed };
  }
  return { mode: "legacy" };
}

/**
 * Caller-supplied compile closure digest; when absent a stable placeholder is used
 * (routes must not claim the full closure was read automatically).
 */
export function resolveCompileInputsDigest(provided: unknown): string {
  if (typeof provided === "string" && /^[0-9a-f]{64}$/i.test(provided.trim())) {
    return provided.trim().toLowerCase();
  }
  return sha256Hex(
    stableJson({
      vocabulary: ACCESS_OBJECT_VERSION_VOCABULARY,
      marker: "compile_inputs_unspecified"
    })
  );
}

export function governanceFactsFromGate(gate: AccessGovernanceGateDecision): GovernanceEffectFacts {
  const tiers = Object.entries(gate.tierSummary ?? {}) as Array<[string, { count: number }]>;
  const active = tiers.filter(([, t]) => t.count > 0).map(([k]) => k);
  const riskLevel = active.length > 0 ? active.sort().join("+") : "none";
  return {
    decision: gate.decision,
    riskLevel,
    requiresConfirmation: gate.decision === "override_required",
    sensitiveSourceKeys: gate.findings.map((finding) => `${finding.tier}:${finding.code}`).sort(),
    rawCallCount: gate.findings?.length ?? 0
  };
}

export async function readRolesAgentCompileInputsDigest(
  kind: "role" | "agent", objectId: string, config: YamlAccessConfig,
  before?: { role?: YamlRole; user?: YamlUser },
  reuse?: { sourceMap?: SourceMapState; enabledTables?: Map<string, Set<string>>; roleCompileMemo?: RoleCompileMemo; useExistingConfig?: boolean }
): Promise<string> {
  // REQ-0172 C2（WRC-01 整库 YAML 往返消除）— 当调用方持有已解析的 `AccessConfig`
  //（`useExistingConfig: true`），跳过 `stringifySafe(config)` → `parseAccessConfigText` 整库
  // 往返（约上万行序列化＋再解析的成本）；`useExistingConfig` 仅当调用方保证 `config`
  // 已含目标对象最新语义时传入的 optimum。既有调用方不传该键时维持原 roundtrip 行为，
  // 防止边界处的引用别名风险。
  const context = await buildAdminPermissionContext(
    reuse?.useExistingConfig === true ? config : parseAccessConfigText(stringifySafe(config)),
    reuse
  );
  const subject = config.users.find((user) => user.id === objectId);
  const resolved = subject ? resolveRoleIds(subject) : undefined;
  const previousRoles = before?.user ? resolveRoleIds(before.user) : undefined;
  const ids = kind === "role" ? [objectId] : [...new Set([
    ...(resolved?.ok ? resolved.roleIds : []), ...(previousRoles?.ok ? previousRoles.roleIds : [])
  ])];
  const roles = await Promise.all([...ids].sort().map(async (id) => ({
    id, inputs: await roleCompileInputClosureForAdmin(id, context, reuse?.roleCompileMemo)
  })));
  const previousRole = kind === "role" && before?.role
    ? await roleCompileInputClosureForAdmin(objectId, { ...context,
        config: parseAccessConfigText(stringifySafe({ ...config, roles: { ...config.roles, [objectId]: before.role } })) },
        reuse?.roleCompileMemo)
    : undefined;
  return sha256Hex(stableJson({ roles, previousRole,
    // Legacy inline grants cannot prove a narrower compiler closure.
    ...(kind === "agent" && (subject?.allow || before?.user?.allow) ? {
      legacySourceMap: context.sourceMapVersion, legacyEnabled: context.enabledTablesDigest
    } : {}), classification: context.toolClassificationVersion
  }));
}

/** Request-start authentication is not the publish-window authentication. */
export async function recheckRolesAgentWriteAccess(
  request: FastifyRequest, reply: FastifyReply, projectRoot: string
): Promise<boolean> {
  await requireWebuiAuthHook(request, reply);
  if (reply.sent) return false;
  if ((await readAccessRecoveryState(projectRoot)).required) {
    await reply.status(503).send({ ok: false, error: {
      code: "ACCESS_RECOVERY_REQUIRED", message: "访问控制配置处于待恢复状态，请先完成恢复核验后重试。"
    } });
    return false;
  }
  return true;
}

/** Buffer an explicit reply until the durable write AND lock release complete.
 * Fastify's real reply is thenable: sending it inside the coordinator lets the
 * next HTTP request race the coordinator's finally/unlink. Only this request's
 * facade is buffered; headers and status remain normal Fastify operations.
 */
export type RolesAgentPublishWindowOptions = {
  /** REQ-0143 — map publish-slot exhaustion to 409 ACCESS_WRITE_BUSY for edit PATCH only. */
  mapPublishBusyToAccessWrite?: boolean;
  deadlineAt?: number;
};

export type RolesAgentPublishWindowTiming = PublishVerificationTiming;

export type RolesAgentMutationRequestOptions = {
  walAuthority?: boolean;
  useAccessWriteBusyRefusal?: boolean;
  racsObjectKind?: RacsObjectKind;
  racsObjectId?: string;
};

function publishHolderForAccessWriteBusy(holder: PublishLockHolder | null) {
  return publicBusyHolder(holder
    ? { kind: holder.kind, acquiredAt: holder.acquiredAt, ...(holder.phase ? { phase: holder.phase } : {}) }
    : null);
}

export function sendAccessWriteRefusal(reply: FastifyReply, refusal: AccessWriteRefusal): FastifyReply {
  reply
    .status(refusal.statusCode)
    .header("Retry-After", String(refusal.retryAfterSeconds));
  for (const [key, value] of Object.entries(refusal.headers ?? {})) {
    reply.header(key, value);
  }
  return reply.send(refusal.body);
}

/** Release process-local claim when persistence failed with no durable side effect. */
export function releaseRolesAgentInFlightClaim(operationId: string | undefined): void {
  if (!operationId?.trim() || !isValidClientOperationId(operationId.trim())) return;
  releaseInFlight(operationId.trim());
}

let connectionFenceWaiters = 0;
const connectionFenceBusy = Symbol("roles-agent-connection-fence-busy");
const connectionFenceBusyErrors = new WeakSet<PublishCoordinatorBusyError>();

function createConnectionFenceBusyError(
  kind: PublishEntryKind,
  retryAfterSeconds: number
): PublishCoordinatorBusyError {
  const syntheticHolder = {
    kind: "connection_capability_fence",
    operationId: "connection_fence",
    acquiredAt: new Date().toISOString(),
    phase: "connection_fence"
  } as unknown as PublishLockHolder;
  const err = new PublishCoordinatorBusyError(syntheticHolder, kind, retryAfterSeconds);
  connectionFenceBusyErrors.add(err);
  return err;
}

/** Preserve REQ-0117 bounded admission before the outer capability mutex. */
async function withRolesAgentConnectionFence<T>(
  kind: PublishEntryKind,
  fn: (waitDeadline?: number) => Promise<T>,
  deadlineAt?: number
): Promise<T> {
  const wait = publishWaitConfigFromEnv();
  const deadline = Math.min(deadlineAt ?? Infinity, performance.now() + wait.budgetMs);
  let waiting = false;
  try {
    for (;;) {
      if (waiting && performance.now() >= deadline) throw createConnectionFenceBusyError(kind, wait.retryAfterSeconds);
      try {
        return await withConnectionCapabilityFence(() => {
          const waitDeadline = waiting ? deadline : deadlineAt;
          if (waiting) {
            connectionFenceWaiters -= 1;
            waiting = false;
          }
          return fn(waitDeadline);
        }, {
          ifBusy: () => { throw connectionFenceBusy; }
        });
      } catch (error) {
        if (error !== connectionFenceBusy) throw error;
      }
      if (!waiting) {
        if (connectionFenceWaiters >= wait.maxWaiters) throw createConnectionFenceBusyError(kind, wait.retryAfterSeconds);
        connectionFenceWaiters += 1;
        waiting = true;
      }
      const remaining = deadline - performance.now();
      if (remaining <= 0) throw createConnectionFenceBusyError(kind, wait.retryAfterSeconds);
      await new Promise<void>((resolve) => setTimeout(resolve, Math.min(wait.pollIntervalMs, remaining)));
    }
  } finally {
    if (waiting) connectionFenceWaiters -= 1;
  }
}

export async function runPreparationWithBudget<T>(input: {
  budgetMs: number;
  roleId?: string;
  operationId?: string;
  fn: (isAborted: () => boolean) => Promise<T>;
}): Promise<
  | { ok: true; value: T }
  | { ok: false; timedOut: true; refusal: AccessWriteRefusal; settled: Promise<unknown> }
> {
  const startedAt = performance.now();
  let aborted = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const prepPromise = input.fn(() => aborted);
  const timeoutPromise = new Promise<"__prep_timeout__">((resolve) => {
    timer = setTimeout(() => resolve("__prep_timeout__"), Math.max(0, input.budgetMs));
    timer.unref?.();
  });
  try {
    const raced = await Promise.race([
      prepPromise.then((value) => ({ kind: "value" as const, value })),
      timeoutPromise.then(() => ({ kind: "timeout" as const }))
    ]);
    if (raced.kind === "timeout") {
      aborted = true;
      const elapsedMs = Math.round(performance.now() - startedAt);
      console.warn(
        `[access-write-prep-timeout] roleId=${input.roleId ?? "unknown"} operationId=${input.operationId ?? "none"} elapsedMs=${elapsedMs} budgetMs=${input.budgetMs}`
      );
      const settled = prepPromise.catch(() => undefined);
      return {
        ok: false,
        timedOut: true,
        refusal: accessWritePreparationTimeoutRefusal({ elapsedMs, budgetMs: input.budgetMs }),
        settled
      };
    }
    return { ok: true, value: raced.value };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export async function runRolesAgentPublishWindow<T>(
  kind: PublishEntryKind, projectRoot: string, reply: FastifyReply,
  fn: (deferredReply: FastifyReply, timing: RolesAgentPublishWindowTiming) => Promise<T>,
  options?: RolesAgentPublishWindowOptions
): Promise<T | FastifyReply> {
  let pending: { payload: unknown } | undefined;
  const facade: FastifyReply = new Proxy(reply, {
    get(target, property) {
      if (property === "then") return undefined;
      if (property === "sent") return Boolean(pending) || target.sent;
      if (property === "send") return (payload: unknown) => { pending = { payload }; return facade; };
      const value = Reflect.get(target, property, target);
      if (typeof value !== "function") return value;
      return (...args: unknown[]) => {
        const result = value.apply(target, args);
        return result === target ? facade : result;
      };
    }
  });
  let result: T;
  const waitStartedAtMs = performance.now();
  try {
    result = await withRolesAgentConnectionFence(kind, (waitDeadline) => withPublishCoordinator(kind, async () => {
      // Capture before the callback's authentication, recovery and baseline
      // reads. Starting a route-local timer after those reads undercounts the
      // verification work performed while both fences are occupied. Reentrant
      // route windows reuse the outer mutation window, rather than resetting
      // the clock after its authentication and preparation have already run.
      const enteredAtMs = Math.max(
        publishCoordinatorAcquiredAtMs() ?? waitStartedAtMs,
        connectionCapabilityFenceAcquiredAtMs() ?? waitStartedAtMs
      );
      return withPublishVerificationTiming({
        projectRoot, enteredAtMs, waitMs: Math.max(0, enteredAtMs - waitStartedAtMs)
      }, (timing) => fn(facade, timing));
    }, {
      projectRoot,
      deadlineAt: waitDeadline,
      ...(options?.deadlineAt === undefined ? {} : { wait: { maxWaiters: 1, retryAfterSeconds: 5 } })
    }), options?.deadlineAt);
  }
  catch (error) {
    if ((error as { code?: string }).code !== "PUBLISH_COORDINATOR_BUSY") throw error;
    const busy = error as PublishCoordinatorBusyError;
    if (options?.mapPublishBusyToAccessWrite) {
      const reason: AccessWriteBusyReason = connectionFenceBusyErrors.has(busy)
        ? "connection_fence_busy"
        : "lock_held";
      let effectiveHolder = busy.holder;
      if (reason === "lock_held" && !effectiveHolder) {
        effectiveHolder = await readPublishCoordinatorLock(projectRoot).catch(() => null);
      }
      const publicHolder = publishHolderForAccessWriteBusy(effectiveHolder);
      console.warn(
        `[access-write-busy] kind=${kind} reason=${reason} holderKind=${publicHolder?.kind ?? "none"} lockAgeMs=${publicHolder?.lockAgeMs ?? "na"}`
      );
      return sendAccessWriteRefusal(reply, accessWriteBusyRefusal(publicHolder, reason));
    }
    const retryAfter = typeof busy.retryAfterSeconds === "number" ? busy.retryAfterSeconds : 5;
    return reply.status(503)
      .header("Retry-After", String(retryAfter))
      .send({ ok: false, error: { code: "PUBLISH_COORDINATOR_BUSY",
        message: "有变更正在保存，请稍后重试。",
        detail: { holder: busy.holder, requestedKind: busy.requestedKind, retryAfterSeconds: retryAfter } } });
  }
  return pending ? reply.send(pending.payload) : result;
}

/** New writes claim the window before expensive compilation. Recorded operations
 * keep their existing read-only replay path even while another writer is busy. */
const responseAfterPublish = Symbol("roles-agent-response-after-publish");
export function rolesAgentResponseAfterPublish<T>(fn: (reply: FastifyReply) => Promise<T>) {
  return { [responseAfterPublish]: fn };
}
type EditAdmission =
  | { action: "handled" }
  | { action: "skip_publish" }
  | { action: "continue"; ticketOperationId: string; racsOperationId: string | null; deadlineAt: number };

async function resolveEditAdmission(
  request: FastifyRequest,
  reply: FastifyReply,
  projectRoot: string,
  options: RolesAgentMutationRequestOptions,
  fields: AccessWriteProtocolFields | undefined
): Promise<EditAdmission> {
  let versionMode: AccessWriteVersionMode;
  try {
    versionMode = resolveAccessWriteVersionMode(fields ?? {});
  } catch {
    return { action: "skip_publish" };
  }
  const actor = trustedActorFromRequest(request);
  const racsOp = resolveRolesAgentRacsOperation(versionMode, fields?.operationId);
  if (racsOp.kind === "reject") return { action: "skip_publish" };
  let claimedRacsOperationId: string | null = null;
  const requestDigest = rolesAgentRequestDigest({
    ...fields,
    patch: (request.body as { patch?: unknown } | undefined)?.patch
  });

  if (racsOp.kind === "racs") {
    const db = await getAuditDb();
    const row = db.prepare("SELECT 1 FROM config_change_log WHERE idempotency_key = ? LIMIT 1")
      .get(racsIdempotencyKey(racsOp.operationId));
    if (row) return { action: "skip_publish" };
    const inflight = claimInFlight({
      operationId: racsOp.operationId,
      accountUid: actor.accountUid,
      actorId: actor.actorId,
      objectKind: options.racsObjectKind!,
      objectId: options.racsObjectId!,
      action: "edit",
      requestDigest
    });
    if (inflight.kind === "actor_mismatch") {
      const mapped = mapRacsIdempotencyRejectToHttp("idempotency_actor_mismatch");
      await reply.status(mapped.status).send({ ok: false, error: { code: mapped.code, message: mapped.message } });
      return { action: "handled" };
    }
    if (inflight.kind === "payload_mismatch") {
      const mapped = mapRacsIdempotencyRejectToHttp("idempotency_payload_mismatch");
      await reply.status(mapped.status).send({ ok: false, error: { code: mapped.code, message: mapped.message } });
      return { action: "handled" };
    }
    if (inflight.kind === "in_progress") {
      sendAccessWriteRefusal(reply, inFlightReplayRefusal(inflight.claim));
      return { action: "handled" };
    }
    claimedRacsOperationId = racsOp.operationId;
  }

  const ticketOperationId = racsOp.kind === "racs"
    ? racsOp.operationId
    : randomUUID();
  const prepareBudgetMs = preparationWallBudgetMsFromEnv();
  const reservation = reserveCandidateTicket(ticketOperationId, performance.now(), prepareBudgetMs);
  if (!reservation.ok) {
    if (claimedRacsOperationId) releaseInFlight(claimedRacsOperationId);
    sendAccessWriteRefusal(reply, reservation.refusal);
    return { action: "handled" };
  }
  if (reservation.role === "holder" && options.racsObjectKind === "role") {
    try {
      const prep = await runPreparationWithBudget({
        budgetMs: prepareBudgetMs,
        roleId: options.racsObjectId,
        operationId: claimedRacsOperationId ?? ticketOperationId,
        fn: (isAborted) => prepareAccessCandidateOutsideLock({
          operationId: ticketOperationId,
          projectRoot,
          roleId: options.racsObjectId,
          patch: (request.body as { patch?: Partial<YamlRole> } | undefined)?.patch,
          aborted: isAborted
        })
      });
      if (!prep.ok) {
        sendAccessWriteRefusal(reply, prep.refusal);
        void prep.settled.finally(() => {
          releaseCandidateHolder(ticketOperationId);
          if (claimedRacsOperationId) releaseInFlight(claimedRacsOperationId);
        });
        return { action: "handled" };
      }
      if (!prep.value.ok) {
        releaseCandidateHolder(ticketOperationId);
        if (claimedRacsOperationId) releaseInFlight(claimedRacsOperationId);
        if ("refusal" in prep.value) {
          sendAccessWriteRefusal(reply, prep.value.refusal);
        }
        return { action: "handled" };
      }
    } catch (error) {
      releaseCandidateHolder(ticketOperationId);
      if (claimedRacsOperationId) releaseInFlight(claimedRacsOperationId);
      throw error;
    }
  }
  return { action: "continue", ticketOperationId, racsOperationId: claimedRacsOperationId, deadlineAt: reservation.deadlineAtMs };
}

export async function runRolesAgentMutationRequest<T>(
  kind: PublishEntryKind, projectRoot: string, request: FastifyRequest, reply: FastifyReply,
  dryRun: boolean, fn: (deferredReply: FastifyReply) => Promise<T>,
  options?: RolesAgentMutationRequestOptions
): Promise<unknown> {
  const finish = (value: unknown) => value && typeof value === "object" && responseAfterPublish in value
    ? (value as ReturnType<typeof rolesAgentResponseAfterPublish>)[responseAfterPublish](reply) : value;
  const fields = request.body as AccessWriteProtocolFields | undefined;
  const mapBusy = Boolean(options?.useAccessWriteBusyRefusal);
  if (!options?.walAuthority && !dryRun && mapBusy && options?.racsObjectId && options?.racsObjectKind) {
    const admission = await resolveEditAdmission(request, reply, projectRoot, options, fields);
    if (admission.action === "handled") return;
    if (admission.action === "skip_publish") return finish(await fn(reply));
    // REQ-0294: 锁外准备预算（默认 45s）与进锁等待预算（默认 15s）解耦，
    // 不再将准备阶段 deadlineAt 透传给 publish window。
    const publish = () => runRolesAgentPublishWindow(kind, projectRoot, reply, async (deferred) => {
      if (!(await recheckRolesAgentWriteAccess(request, deferred, projectRoot))) return;
      return withAccessWriteCandidate(admission.ticketOperationId, () => fn(deferred));
    }, { mapPublishBusyToAccessWrite: mapBusy });
    let deferredRelease = false;
    try {
      try {
        return finish(await publish());
      } catch (error) {
        if (!(error instanceof AccessWriteCandidateChangedError)) throw error;
      }
      const rebuild = allowCandidateRebuild(admission.ticketOperationId, performance.now());
      if (!rebuild.ok) return sendAccessWriteRefusal(reply, rebuild.refusal);
      const rebuildBudgetMs = Math.max(0, rebuild.deadlineAtMs - performance.now());
      const prep = await runPreparationWithBudget({
        budgetMs: rebuildBudgetMs,
        roleId: options.racsObjectId,
        operationId: admission.racsOperationId ?? admission.ticketOperationId,
        fn: (isAborted) => prepareAccessCandidateOutsideLock({
          operationId: admission.ticketOperationId,
          projectRoot,
          roleId: options.racsObjectId,
          patch: (request.body as { patch?: Partial<YamlRole> } | undefined)?.patch,
          aborted: isAborted
        })
      });
      if (!prep.ok) {
        deferredRelease = true;
        sendAccessWriteRefusal(reply, prep.refusal);
        void prep.settled.finally(() => {
          releaseCandidateHolder(admission.ticketOperationId);
          if (admission.racsOperationId) releaseInFlight(admission.racsOperationId);
        });
        return;
      }
      if (!prep.value.ok) {
        if ("refusal" in prep.value) return sendAccessWriteRefusal(reply, prep.value.refusal);
        return;
      }
      try {
        return finish(await publish());
      } catch (error) {
        if (!(error instanceof AccessWriteCandidateChangedError)) throw error;
        return sendAccessWriteRefusal(reply, accessWriteBusyRefusal(null, "candidate_rebuild_exhausted"));
      }
    } finally {
      if (!deferredRelease) {
        releaseCandidateHolder(admission.ticketOperationId);
        if (admission.racsOperationId) releaseInFlight(admission.racsOperationId);
      }
    }
  } else if (!options?.walAuthority && !dryRun && fields?.baseObjectVersion &&
      typeof fields.operationId === "string" && isValidClientOperationId(fields.operationId.trim())) {
    const recorded = (await getAuditDb()).prepare("SELECT 1 FROM config_change_log WHERE idempotency_key=? LIMIT 1")
      .get(racsIdempotencyKey(fields.operationId));
    if (recorded) return finish(await fn(reply));
  }
  if (dryRun) return finish(await fn(reply));
  const result = await runRolesAgentPublishWindow(kind, projectRoot, reply, async (deferred) => {
    if (!(await recheckRolesAgentWriteAccess(request, deferred, projectRoot))) return;
    return fn(deferred);
  }, { mapPublishBusyToAccessWrite: mapBusy });
  return finish(result);
}

export function rolesAgentRequestDigest(fields: AccessWriteProtocolFields & { patch?: unknown }): string {
  const compileFields =
    fields.compileIntent !== undefined || fields.compileConfirmation !== undefined
      ? {
          compileIntent: fields.compileIntent ?? null,
          compileConfirmation: fields.compileConfirmation ?? null
        }
      : {};
  return sha256Hex(stableJson({ baseObjectVersion: fields.baseObjectVersion,
    previewToken: fields.previewToken, patch: digestNormalizedPatch(fields.patch ?? {}), ...compileFields }));
}

/** Creation/copy/deletion use the same preview, receipt and confirmation contract. */
export async function prepareRolesAgentMutation(input: {
  request: FastifyRequest; reply: FastifyReply; kind: RacsObjectKind; objectId: string;
  action: "create" | "delete"; dryRun: boolean; config: YamlAccessConfig;
  candidate: YamlAccessConfig; gate: AccessGovernanceGateDecision;
  fields: AccessWriteProtocolFields; value?: unknown; copySourceId?: string;
  /**
   * WAL 端口模式：跳过 legacy SQLite 幂等认领/回执读取（WAL 的
   * service.replay 是唯一 claim 仲裁源）；预览证明的校验与 baseline 断言不受影响。
   */
  skipLegacyClaim?: boolean;
}): Promise<{ preview: Record<string, string>; audit: { idempotencyKey?: string; racsReceipt?: RacsReceipt } } | null> {
  const { kind, objectId, fields, config, candidate, request, reply } = input;
  if (!input.dryRun && (input.gate.decision === "block" || (input.gate.decision === "override_required"
      && !evaluateGovernanceOverride((request.body as { override?: AccessGovernanceOverrideRequest })?.override, input.gate).ok))) {
    await reply.status(409).send({ ok: false, error: { code: "GOVERNANCE_GATE_BLOCKED", message: "当前权限影响已变化，请重新预览并确认。" } }); return null;
  }
  if (!input.dryRun && !fields.baseObjectVersion) return { preview: {}, audit: {} }; // legacy
  const baseline = input.action === "create" ? baseObjectVersionForAbsence(kind, objectId)
    : kind === "role" ? readRoleBaseObjectVersion(config, objectId) : readAgentBaseObjectVersion(config, objectId);
  if (!baseline) throw new AccessObjectTargetChangedError();
  const mode = resolveAccessWriteVersionMode({ ...fields, ...(fields.baseObjectVersion ? {} : { version: undefined }),
    baseObjectVersion: fields.baseObjectVersion ?? serializeBaseObjectVersion(baseline) });
  if (mode.mode !== "object") throw new MixedVersionProtocolError();
  if (input.action === "create") {
    if (kind === "role") assertRoleCreateAbsenceBaseline(config, objectId, mode.baseObjectVersion);
    else assertAgentCreateAbsenceBaseline(config, objectId, mode.baseObjectVersion);
  } else if (kind === "role") assertRoleObjectBaseline(config, objectId, mode.baseObjectVersion);
  else assertAgentObjectBaseline(config, objectId, mode.baseObjectVersion);
  const patch = { action: input.action, value: input.value ?? null, copySourceId: input.copySourceId ?? null };
  const bindingConfig = input.action === "create" ? candidate : config;
  const compileInputsDigest = await readRolesAgentCompileInputsDigest(kind, objectId, bindingConfig);
  const binding = computeRoleAgentPreviewBinding({ kind, objectId, baseObjectVersion: mode.baseObjectVersion,
    config: bindingConfig, patch, compileInputsDigest, gate: input.gate, actor: trustedActorFromRequest(request),
    absence: input.action === "create", copySourceObjectVersion: input.copySourceId
      ? readRoleBaseObjectVersion(config, input.copySourceId) : undefined
  });
  const preview = { baseObjectVersion: serializeBaseObjectVersion(mode.baseObjectVersion),
    previewToken: binding.previewToken, compileInputsDigest };
  if (input.dryRun) return { preview, audit: {} };
  assertPreviewTokenMatches(fields.previewToken, binding.previewEffectDigest);
  const operation = resolveRolesAgentRacsOperation(mode, fields.operationId);
  if (operation.kind !== "racs") {
    if (operation.kind === "reject") await reply.status(operation.status).send({ ok: false, error: operation });
    return null;
  }
  // WAL 端口模式（REQ-0171 T09）：预览证明照常校验，receipt/认领仲裁由 WAL
  // service.replay 承担 —— 这里绝不读 legacy 审计回执，也不发 legacy 幂等键。
  if (input.skipLegacyClaim) return { preview, audit: {} };
  const receipt = buildRolesAgentRacsReceipt({ actor: trustedActorFromRequest(request), objectKind: kind, objectId,
    previewEffectDigest: binding.previewEffectDigest, baseObjectVersionSerialized: preview.baseObjectVersion,
    candidateConfig: candidate, requestDigest: rolesAgentRequestDigest({ ...fields, patch }) });
  const claim = await evaluateRolesAgentRacsIdempotencyClaim(operation.operationId, receipt);
  if (claim.kind === "reject") {
    const error = mapRacsIdempotencyRejectToHttp(claim.code);
    await reply.status(error.status).send({ ok: false, error }); return null;
  }
  if (claim.kind === "replay") {
    const { respondRacsIdempotencyReplay } = await import("./access-config.js");
    const replay = await respondRacsIdempotencyReplay(claim.auditId, { operationId: operation.operationId });
    await reply.status(replay.statusCode).send(replay.body); return null;
  }
  return { preview, audit: { idempotencyKey: claim.idempotencyKey, racsReceipt: receipt } };
}

/** Existing operations are resolved before comparing today's object baseline. */
export async function replayRecordedRolesAgentWrite(
  request: FastifyRequest, reply: FastifyReply, mode: AccessWriteVersionMode,
  kind: RacsObjectKind, objectId: string,
  fields: AccessWriteProtocolFields & { patch?: unknown }
): Promise<boolean> {
  const operation = resolveRolesAgentRacsOperation(mode, fields.operationId);
  if (operation.kind === "legacy") return false;
  if (operation.kind === "reject") {
    await reply.status(operation.status).send({ ok: false, error: operation });
    return true;
  }
  const db = await getAuditDb();
  const row = db.prepare("SELECT id, new_summary FROM config_change_log WHERE idempotency_key = ? LIMIT 1")
    .get(racsIdempotencyKey(operation.operationId)) as { id: number; new_summary: string | null } | undefined;
  if (!row) return false;
  let summary: unknown;
  try { summary = JSON.parse(row.new_summary ?? "null"); } catch { summary = null; }
  const receipt = parseRacsReceiptFromSummary(summary);
  const actor = trustedActorFromRequest(request);
  const code = !receipt ? "idempotency_receipt_missing"
    : receipt.submitterAccountUid !== actor.accountUid || receipt.submitterActorId !== actor.actorId
      ? "idempotency_actor_mismatch"
      : receipt.objectKind !== kind || receipt.objectId !== objectId || receipt.requestDigest !== rolesAgentRequestDigest(fields)
        ? "idempotency_payload_mismatch" : undefined;
  if (code) {
    const mapped = mapRacsIdempotencyRejectToHttp(code);
    await reply.status(mapped.status).send({ ok: false, error: mapped });
  } else {
    const { respondRacsIdempotencyReplay } = await import("./access-config.js");
    const replay = await respondRacsIdempotencyReplay(row.id, { operationId: operation.operationId });
    await reply.status(replay.statusCode).send(replay.body);
  }
  return true;
}

export interface RoleAgentPreviewBindingInput {
  kind: "role" | "agent";
  objectId: string;
  baseObjectVersion: BaseObjectVersion;
  config: YamlAccessConfig;
  patch: unknown;
  compileInputsDigest: string;
  gate: AccessGovernanceGateDecision;
  actor?: Pick<TrustedActor, "accountUid" | "actorId" | "role">;
  /** Create / copy-from-absent metadata (DEP-11). */
  copySourceObjectVersion?: BaseObjectVersion | null;
  absence?: boolean;
}

export function computeRoleAgentPreviewBinding(input: RoleAgentPreviewBindingInput): {
  previewEffectDigest: string;
  previewDependenciesDigest: string;
  previewToken: string;
} {
  const expansion = expandRowPolicyTemplatesInConfig(input.config as AccessConfigWithTemplates);
  // Expansion returns an envelope. Dependencies need its configuration, while
  // preserving the caller's required users and the expanded role definitions.
  const expanded = { ...input.config, roles: expansion.config.roles as YamlAccessConfig["roles"] };
  const patchDigest = digestNormalizedPatch(input.patch);
  const depInput =
    input.kind === "role"
      ? collectRolePreviewDependencies(
          expanded,
          input.objectId,
          input.config.roles?.[input.objectId] as YamlRole,
          input.compileInputsDigest
        )
      : collectAgentPreviewDependencies(
          expanded,
          input.objectId,
          input.config.users.find((u) => u.id === input.objectId) as YamlUser,
          input.compileInputsDigest
        );
  if (input.copySourceObjectVersion) {
    depInput.copySourceObjectVersion = input.copySourceObjectVersion;
  }
  if (input.absence) {
    depInput.absence = true;
  }
  const previewDependenciesDigest = computePreviewDependenciesDigest(depInput);
  const previewEffectDigest = computePreviewEffectDigest({
    baseObjectVersion: input.baseObjectVersion,
    normalizedPatchDigest: input.actor ? sha256Hex(stableJson({ patchDigest, actor: {
      accountUid: input.actor.accountUid, actorId: input.actor.actorId, role: input.actor.role
    } })) : patchDigest,
    previewDependenciesDigest,
    governanceFacts: governanceFactsFromGate(input.gate)
  });
  return {
    previewDependenciesDigest,
    previewEffectDigest,
    previewToken: mintRolesAgentPreviewToken(previewEffectDigest)
  };
}

export function mintRolesAgentPreviewToken(previewEffectDigest: string): string {
  return `${PREVIEW_TOKEN_VOCABULARY}:${previewEffectDigest}`;
}

export function previewEffectDigestFromToken(previewToken: string): string | undefined {
  if (!previewToken.startsWith(`${PREVIEW_TOKEN_VOCABULARY}:`)) return undefined;
  const digest = previewToken.slice(PREVIEW_TOKEN_VOCABULARY.length + 1);
  return /^[0-9a-f]{64}$/i.test(digest) ? digest.toLowerCase() : undefined;
}

export function assertPreviewTokenMatches(previewToken: string | undefined, recomputedEffectDigest: string): void {
  if (!previewToken?.trim()) {
    throw new PreviewTokenRequiredError();
  }
  const trimmed = previewToken.trim();
  // REQ-0377 T3 — a compile preview token is bound to operator, role, base
  // version, candidate body, sources and dependency digests and is verified
  // (and consumed) by the compile confirmation path before this assertion.
  if (trimmed.startsWith("compile-v1-preview:") && isLiveCompilePreviewToken(trimmed)) {
    return;
  }
  const bound = previewEffectDigestFromToken(trimmed);
  if (!bound || bound !== recomputedEffectDigest.toLowerCase()) {
    throw new PreviewInputChangedError();
  }
}

export function readRoleBaseObjectVersion(
  config: YamlAccessConfig,
  roleId: string
): BaseObjectVersion | undefined {
  const role = config.roles?.[roleId];
  if (!role?.allow) return undefined;
  return computeRoleBaseObjectVersion(roleId, role);
}

export function readAgentBaseObjectVersion(
  config: YamlAccessConfig,
  agentId: string
): BaseObjectVersion | undefined {
  const user = config.users.find((u) => u.id === agentId);
  if (!user) return undefined;
  return computeAgentBaseObjectVersion(agentId, user);
}

export function assertRoleObjectBaseline(
  config: YamlAccessConfig,
  roleId: string,
  expected: BaseObjectVersion
): void {
  const current = readRoleBaseObjectVersion(config, roleId);
  if (!current) {
    throw new AccessObjectTargetChangedError();
  }
  if (!baseObjectVersionsEqual(current, expected)) {
    throw new AccessObjectVersionMismatchError(
      serializeBaseObjectVersion(current),
      serializeBaseObjectVersion(expected)
    );
  }
}

export function assertAgentObjectBaseline(
  config: YamlAccessConfig,
  agentId: string,
  expected: BaseObjectVersion
): void {
  const current = readAgentBaseObjectVersion(config, agentId);
  if (!current) {
    throw new AccessObjectTargetChangedError();
  }
  if (!baseObjectVersionsEqual(current, expected)) {
    throw new AccessObjectVersionMismatchError(
      serializeBaseObjectVersion(current),
      serializeBaseObjectVersion(expected)
    );
  }
}

export function assertRoleCreateAbsenceBaseline(config: YamlAccessConfig, roleId: string, expected: BaseObjectVersion): void {
  if (config.roles?.[roleId]) {
    throw new AccessObjectTargetChangedError(`role '${roleId}' already exists`);
  }
  const absent = baseObjectVersionForAbsence("role", roleId);
  if (!baseObjectVersionsEqual(absent, expected)) {
    throw new AccessObjectVersionMismatchError(serializeBaseObjectVersion(absent), serializeBaseObjectVersion(expected));
  }
}

export function assertAgentCreateAbsenceBaseline(config: YamlAccessConfig, agentId: string, expected: BaseObjectVersion): void {
  if (config.users.some((u) => u.id === agentId)) {
    throw new AccessObjectTargetChangedError(`agent '${agentId}' already exists`);
  }
  const absent = baseObjectVersionForAbsence("agent", agentId);
  if (!baseObjectVersionsEqual(absent, expected)) {
    throw new AccessObjectVersionMismatchError(serializeBaseObjectVersion(absent), serializeBaseObjectVersion(expected));
  }
}

export function mergeConfigWithRole(config: YamlAccessConfig, roleId: string, role: YamlRole): YamlAccessConfig {
  return {
    ...config,
    roles: { ...(config.roles ?? {}), [roleId]: role }
  };
}

export function mergeConfigWithAgent(config: YamlAccessConfig, user: YamlUser): YamlAccessConfig {
  const users = [...config.users];
  const index = users.findIndex((u) => u.id === user.id);
  if (index === -1) {
    return { ...config, users: [...users, user] };
  }
  users[index] = user;
  return { ...config, users };
}

export type RolesAgentRacsOperationResolution =
  | { kind: "legacy" }
  | { kind: "racs"; operationId: string }
  | { kind: "reject"; status: number; code: string; message: string };

export function resolveRolesAgentRacsOperation(
  versionMode: AccessWriteVersionMode,
  operationId: string | undefined
): RolesAgentRacsOperationResolution {
  if (versionMode.mode !== "object") return { kind: "legacy" };
  const trimmed = operationId?.trim();
  if (!trimmed) return { kind: "reject", status: 400, code: "OPERATION_ID_REQUIRED", message: "请重新预览并确认保存，以生成本次保存的请求编号。" };
  if (!isValidClientOperationId(trimmed)) {
    const mapped = mapRacsIdempotencyRejectToHttp("operation_id_invalid");
    return { kind: "reject", ...mapped };
  }
  return { kind: "racs", operationId: trimmed };
}

export function mapRacsIdempotencyRejectToHttp(code: RacsIdempotencyRejectCode): {
  status: number;
  code: string;
  message: string;
} {
  switch (code) {
    case "operation_id_invalid":
      return { status: 400, code: "INVALID_OPERATION_ID", message: "operationId 必须是客户端 UUID。" };
    case "idempotency_payload_mismatch":
      return {
        status: 409,
        code: "RACS_IDEMPOTENCY_PAYLOAD_MISMATCH",
        message: "同 operationId 已绑定不同请求摘要，请使用新的 operationId。"
      };
    case "idempotency_actor_mismatch":
      return {
        status: 403,
        code: "RACS_IDEMPOTENCY_ACTOR_MISMATCH",
        message: "同 operationId 已由其他账号认领，不能重复提交。"
      };
    case "idempotency_receipt_missing":
      return {
        status: 409,
        code: "RACS_IDEMPOTENCY_RECEIPT_MISSING",
        message: "审计回执不完整，不能认领幂等键。"
      };
  }
}

export function buildRolesAgentRacsReceipt(input: {
  actor: TrustedActor;
  objectKind: RacsObjectKind;
  objectId: string;
  previewEffectDigest: string;
  baseObjectVersionSerialized: string;
  candidateConfig: YamlAccessConfig;
  requestDigest?: string;
}): RacsReceipt {
  return buildRacsReceipt({
    submitterAccountUid: input.actor.accountUid,
    submitterActorId: input.actor.actorId,
    objectKind: input.objectKind,
    objectId: input.objectId,
    requestDigest: input.requestDigest ?? input.previewEffectDigest.toLowerCase(),
    baseObjectVersion: input.baseObjectVersionSerialized,
    committedObjectVersion: serializeBaseObjectVersion(
      (input.objectKind === "role" ? readRoleBaseObjectVersion(input.candidateConfig, input.objectId)
        : readAgentBaseObjectVersion(input.candidateConfig, input.objectId))
      ?? baseObjectVersionForAbsence(input.objectKind, input.objectId)
    ),
    candidateConfigDigest: computeCandidateConfigDigest(input.candidateConfig).toLowerCase()
  });
}

export async function evaluateRolesAgentRacsIdempotencyClaim(
  operationId: string,
  receipt: RacsReceipt
): Promise<RacsIdempotencyClaimResult> {
  const database = await getAuditDb();
  return evaluateRacsIdempotencyClaim(database, { operationId, receipt });
}

export function attachRacsReceiptToNewSummary(
  newSummary: Record<string, unknown>,
  receipt: RacsReceipt
): Record<string, unknown> {
  return embedRacsReceiptInSummary(newSummary, receipt);
}

export function mapConcurrentEditError(error: unknown): { status: number; code: string; message: string; detail?: Record<string, unknown> } | undefined {
  if (error instanceof MixedVersionProtocolError) {
    return { status: error.statusCode, code: error.code, message: error.message };
  }
  if (error instanceof PreviewInputChangedError) {
    return { status: error.statusCode, code: error.code, message: error.message };
  }
  if (error instanceof PreviewTokenRequiredError) {
    return { status: error.statusCode, code: error.code, message: error.message };
  }
  if (error instanceof AccessObjectTargetChangedError) {
    return { status: error.statusCode, code: error.code, message: error.message, detail: { conflictKind: "target_changed" } };
  }
  if (error instanceof AccessObjectVersionMismatchError) {
    return {
      status: error.statusCode,
      code: error.code,
      message: error.message,
      detail: {
        conflictKind: error.conflictKind,
        currentObjectVersion: error.currentObjectVersion,
        requestedObjectVersion: error.requestedObjectVersion
      }
    };
  }
  return undefined;
}
