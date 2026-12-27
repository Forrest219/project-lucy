/** W-B. Use the common operation/target/audit transaction, but never the
 * partial-batch executor or an outer publish lock. L25-11 owns all effects. */
import type Database from "better-sqlite3";
import { stableJson, computePolicyDigest as digest } from "../config-digest.js";
import { consumeSemanticBatch, previewBatchConsumption, readSemanticAssetRelease, retryConsumedBatchIndex,
  type SemanticAssetReleaseRecord } from "../semantic-assets.js";
import { resolveSemanticInstanceId } from "../semantic-scopes.js";
import { claimAttemptTransaction, persistTargetProgress, updateAuditById } from "./ops-audit.js";
import { opsDeny, opsOk, type OpsEnvelope } from "./ops-envelope.js";
import { authorizeOpsTargets, type OpsGrant } from "./ops-grants.js";
import { auditKey, finalizeOperationRow, getOpsDatabase, loadOperationMembers,
  loadOperationRow, loadPlanRow, operationKey, savePlanRow, scanNonTerminalOperations,
  targetKey } from "./ops-idempotency.js";
import { buildPublishPlan, publishInput, publishSpec, publishTool, releaseOutcome, type PublishPlan } from "./ops-semantic-plan-adapter.js";
import type { OpsToolInvocation } from "./ops-tools.js";

function authorized(plan: PublishPlan, grants: OpsGrant[]) {
  return plan.perTarget.length > 0 && authorizeOpsTargets(grants, publishSpec, plan.perTarget.map(t =>
    ({ id: t.id, connectionId: t.connection_id }))).ok;
}

function claim(db: Database.Database, key: string, plan: PublishPlan, releaseId: string) {
  const { receipt } = plan;
  claimAttemptTransaction(db, {
    operationKey: operationKey(key, publishTool), toolName: publishTool, actor: receipt.consumer,
    delegatedFrom: receipt.issuer, planId: receipt.validationId, planDigest: receipt.planDigest,
    attempt: 1, execSet: receipt.effectiveTargets, groupIds: [receipt.batchId], plan: { ...plan, releaseId },
    operationFilePath: "semantic-layer/", operationChangeType: "semantic_batch_publish",
    operationAssetKind: "publish",
    targets: plan.perTarget.map(t => ({
      targetKey: targetKey(key, publishTool, t.id), targetId: t.id, groupId: t.group_id,
      descriptor: { changeType: "semantic_batch_publish_target", assetKind: "publish",
        targetId: t.id, filePath: t.id, oldSummary: { batchId: receipt.batchId, creator: receipt.creator },
        newSummary: { releaseId, origin: t.change } },
      before: null, after: { releaseId }
    }))
  });
}

/** Settle all targets together. A missing/foreign receipt can never upgrade an
 * operation. No replay or startup path applies files or retries an index. */
function settle(db: Database.Database, opKey: string, record: SemanticAssetReleaseRecord) {
  const op = loadOperationRow(db, opKey);
  const proof = record.consumption;
  if (!op || !proof || record.trigger !== "mcp_publish" || !record.idempotencyKey ||
      op.toolName !== publishTool || op.operationKey !== operationKey(record.idempotencyKey, publishTool) ||
      op.plan.releaseId !== record.id || op.planId !== proof.validationId || op.actor !== record.actor ||
      record.actor !== proof.consumer || op.delegatedFrom !== proof.issuer || op.planDigest !== proof.planDigest ||
      record.batchId !== proof.batchId || record.scopeId !== proof.scopeId || record.planDigest !== proof.planDigest ||
      stableJson(op.plan.receipt) !== stableJson(proof) || stableJson(op.execSet) !== stableJson(proof.effectiveTargets))
    throw new Error("release_binding");
  const outcome = releaseOutcome(record);
  const members = loadOperationMembers(db, opKey);
  const audit = db.prepare("SELECT id FROM config_change_log WHERE idempotency_key=?")
    .get(auditKey(opKey, op.attempt)) as { id: number } | undefined;
  if (!audit || !members.length || members.length !== op.execSet.length ||
      members.some(t => !t.auditId || t.groupId !== record.batchId || !op.execSet.includes(t.targetId) ||
        t.targetKey !== targetKey(record.idempotencyKey!, publishTool, t.targetId))) throw new Error("missing_audit");
  // A replay that read reindexing before the asynchronous callback must not
  // downgrade a later terminal or recovery disposition.
  if ((op.status === "succeeded" || op.status === "failed" || op.status === "recovery_required")
      && outcome.kind === "pending_activation") return op.result as Record<string, unknown>;
  const result = {
    mode: "commit", operation_id: opKey, plan_id: op.planId, batch_id: proof.batchId,
    atomicity: publishSpec.atomicity, execution_set: op.execSet, ...outcome,
    query_ready: outcome.ok === true && record.semanticExecutionStatus === "confirmed",
    per_target: op.execSet.map(id => ({ id, group_id: proof.batchId, ...outcome }))
  };
  db.transaction(() => {
    for (const member of members) {
      persistTargetProgress(db, {
        targetKey: member.targetKey, status: outcome.kind, auditId: member.auditId,
        attempt: op.attempt, result: outcome, releaseId: record.id,
        effectPhase: outcome.ok ? "activated" : record.files.length ? "written" : "none"
      });
      if (outcome.ok !== null) updateAuditById(db, member.auditId, outcome.ok ? "committed" : "failed", outcome.code);
    }
    if (outcome.ok !== null) updateAuditById(db, audit.id, outcome.ok ? "committed" : "failed", outcome.code);
    finalizeOperationRow(db, opKey, outcome.kind, result);
  })();
  return result;
}

export async function reconcileSemanticOperations(projectRoot: string, db: Database.Database) {
  for (const op of scanNonTerminalOperations(db)) {
    if (op.toolName !== publishTool || typeof op.plan.releaseId !== "string") continue;
    try {
      const release = await readSemanticAssetRelease(projectRoot, op.plan.releaseId);
      if (release?.consumption?.instanceId === await resolveSemanticInstanceId(projectRoot))
        settle(db, op.operationKey, release);
    } catch { console.warn("[lucy-ops] 语义发布回执仍待核验"); }
  }
}

export async function invokeSemanticPublish(
  input: OpsToolInvocation, grants: OpsGrant[], key: string | null
): Promise<OpsEnvelope> {
  if (!input.tokenHash || input.authority || input.dataPlane)
    return opsDeny("ops_authority_unavailable", undefined, "当前无法核实本实例授权，请由有权人员在发布工作台处理。");
  const parsed = publishInput.safeParse(input.args);
  if (!parsed.success) return opsDeny("ops_invalid_arguments", undefined, "请核对暂存标识、批内表及预演返回的确认信息。");
  const args = parsed.data;
  const identity = { userId: input.userId, tokenHash: input.tokenHash };
  const root = input.projectRoot;
  const id = args.validation_id;
  const denied = () => opsDeny("ops_batch_not_owned", undefined, "请向所有者核对暂存批次、授权、有效期和完整影响范围。");
  const db = await getOpsDatabase();
  const planKey = (authority: string) => "publish_" + digest({ actor: identity.userId, id, authority });
  if (args.dry_run !== false) {
    const receipt = await previewBatchConsumption(root, identity, id).catch(() => null);
    if (!receipt) return denied();
    const plan = buildPublishPlan(receipt, args.targets);
    if (!plan) return opsDeny("ops_target_out_of_batch");
    if (!authorized(plan, grants)) return opsDeny("ops_grant_unmatched");
    savePlanRow(db, { planId: planKey(plan.authorizationDigest), toolName: publishTool,
      actor: identity.userId, delegatedFrom: receipt.issuer, planDigest: receipt.planDigest, plan,
      createdAt: new Date().toISOString(), expiresAt: receipt.expiresAt });
    return opsOk({
      mode: "preview", plan_id: id, validation_id: id, batch_id: receipt.batchId, expires_at: receipt.expiresAt,
      confirm_digest: receipt.planDigest, plan_digest: receipt.planDigest, authorization_digest: plan.authorizationDigest,
      creator: receipt.creator, consumer: receipt.consumer, issuer: receipt.issuer, atomicity: publishSpec.atomicity,
      requested_refs: args.targets, execution_set: receipt.effectiveTargets, groups: plan.groups, per_target: plan.perTarget,
      blockers: [], next_step: "核对所有生效对象，包括同批带入的其他待生效变更。确认后带回完整计划及授权摘要，提交时保留幂等键。"
    });
  }

  if (!key || args.plan_id !== id || (args.plan_digest && args.plan_digest !== args.confirm_digest))
    return opsDeny("ops_plan_digest_mismatch");
  const opKey = operationKey(key, publishTool);
  const existing = loadOperationRow(db, opKey);
  const stored = existing ?? loadPlanRow(db, planKey(args.authorization_digest));
  if (!stored) return opsDeny("ops_plan_not_found");
  if (stored.actor !== identity.userId || stored.toolName !== publishTool) return denied();
  if ("expiresAt" in stored && !(Date.parse(stored.expiresAt) > Date.now())) return opsDeny("ops_plan_expired");
  const plan = stored.plan as unknown as PublishPlan;
  if (!plan.receipt || plan.receipt.validationId !== id || plan.receipt.consumer !== identity.userId ||
      plan.receipt.planDigest !== args.confirm_digest || stored.planDigest !== args.confirm_digest ||
      plan.authorizationDigest !== args.authorization_digest) return opsDeny("ops_confirm_digest_mismatch");
  const rebuilt = buildPublishPlan(plan.receipt, args.targets);
  if (!rebuilt || stableJson({ ...rebuilt, releaseId: existing?.plan.releaseId }) !== stableJson(plan))
    return opsDeny("ops_plan_param_target_mismatch");
  if (!authorized(plan, grants)) return opsDeny("ops_grant_unmatched");
  let claimed = false;
  try {
    if (args.retry_index) {
      if (!existing || existing.status !== "pending_activation" || existing.plan.releaseId !== args.retry_index.release_id)
        return opsDeny("ops_plan_blocked");
      const record = await retryConsumedBatchIndex(root, identity, {
        validationId: id, planDigest: args.confirm_digest, idempotencyKey: key,
        confirmationDigest: plan.receipt.confirmationDigest
      }, args.retry_index, {
        verify: failed => {
          if (loadOperationRow(db, opKey)?.status !== "pending_activation" ||
              settle(db, opKey, failed).kind !== "pending_activation") throw new Error("retry_operation");
        },
        settle: release => { settle(db, opKey, release); }
      });
      return opsOk({ ...settle(db, opKey, record), replayed: false });
    }
    const record = await consumeSemanticBatch(root, identity, {
      validationId: id, planDigest: args.confirm_digest, idempotencyKey: key,
      confirmationDigest: plan.receipt.confirmationDigest
    }, existing ? "replayOnly" : {
      claim: releaseId => { claim(db, key, plan, releaseId); claimed = true; },
      settle: release => { settle(db, opKey, release); }
    });
    return opsOk({ ...settle(db, opKey, record), replayed: !claimed });
  } catch (error) {
    const code = (error as { code?: string })?.code;
    if (code === "ops_batch_not_owned") return denied();
    if (code === "PUBLISH_IN_PROGRESS") return opsDeny("ops_publish_window_busy");
    if (code === "semantic_recovery_required") return opsDeny("ops_operation_recovery_required");
    // A synchronous promote failure can already have a durable rollback
    // verdict. Re-read with current authority, without attempting the write.
    if (claimed) {
      const release = await consumeSemanticBatch(root, identity, {
        validationId: id, planDigest: args.confirm_digest, idempotencyKey: key,
        confirmationDigest: plan.receipt.confirmationDigest
      }, "replayOnly").catch(() => null);
      if (release && release.status === "promote_failed")
        return opsOk({ ...settle(db, opKey, release), replayed: false });
    }
    if (claimed || existing) return opsDeny("ops_operation_recovery_required", { operation_id: opKey },
      "请保留原幂等键，核实发布记录和恢复状态，切勿另行提交。");
    return opsDeny("ops_plan_blocked", undefined, "整批提交未获准，请重新核实计划或由有权人员在工作台查看。");
  }
}
