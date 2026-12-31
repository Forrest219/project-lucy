/**
 * REQ-0273 SC-11 / SC-17 / SC-18 — owner operator entries for the controlled
 * downgrade maintenance window and checkpoint recovery.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { notifyCompileDependencyChanging } from "../compile/invalidation.js";
import { requireOwnerForOps } from "../auth/guard.js";
import { readAccessYaml, writeAccessYaml, type YamlAccessConfig } from "./access-config.js";
import { resolveProjectRoot } from "../project.js";
import {
  applyReplayPayload,
  assertGovernanceWriteAllowed,
  currentCheckpoint,
  currentVerifiedPlan,
  isRecoveryLogUnreadable,
  loadRecoveryRuntime,
  persistRecoveryRuntime,
  recoveryLedger,
  recoveryWindow,
  setCheckpoint,
  setVerifiedPlan
} from "./row-policy-recovery-runtime.js";
import {
  scanConfigForV2RowPolicies,
  verifyCheckpointReplayIntegrity,
  verifyCutoverZeroDelta
} from "./row-policy-downgrade.js";

const GOVERNANCE_WRITE = /\/api\/admin\/(roles|agents|row-policy)\b/;

function isMaintenancePath(url: string): boolean {
  return url.startsWith("/api/admin/row-policy/downgrade") || url.startsWith("/api/admin/row-policy/checkpoint");
}

async function requireOwner(request: FastifyRequest, reply: FastifyReply): Promise<boolean> {
  return requireOwnerForOps(request, reply, "仅所有者可执行行级策略降级与检查点恢复");
}

export function registerRowPolicyDowngradeRoutes(app: FastifyInstance): void {
  app.addHook("preHandler", async (request, reply) => {
    const method = request.method.toUpperCase();
    if (method === "GET" || method === "HEAD" || method === "OPTIONS") return;
    const url = request.url.split("?")[0] ?? "";
    if (!GOVERNANCE_WRITE.test(url) || isMaintenancePath(url)) return;
    const projectRoot = await resolveProjectRoot();
    await loadRecoveryRuntime(projectRoot);
    const allowed = assertGovernanceWriteAllowed();
    if (!allowed.ok) {
      return reply.status(409).send({
        ok: false,
        error: { code: allowed.reason, message: allowed.reason }
      });
    }
  });

  app.get("/api/admin/row-policy/downgrade/scan", async (request, reply) => {
    if (!(await requireOwner(request, reply))) return;
    const projectRoot = await resolveProjectRoot();
    await loadRecoveryRuntime(projectRoot);
    const file = await readAccessYaml(projectRoot);
    return { ok: true, data: scanConfigForV2RowPolicies(file.config) };
  });

  app.post("/api/admin/row-policy/downgrade/enter", async (request, reply) => {
    if (!(await requireOwner(request, reply))) return;
    const projectRoot = await resolveProjectRoot();
    await loadRecoveryRuntime(projectRoot);
    const file = await readAccessYaml(projectRoot);
    const entered = recoveryWindow().enterAndPlan(file.config);
    await persistRecoveryRuntime(projectRoot);
    if (!entered.ok) {
      return reply.status(409).send({ ok: false, error: { code: entered.reason, message: entered.reason }, data: entered.scan });
    }
    return { ok: true, data: { session: entered.session, scan: entered.scan } };
  });

  app.post<{ Body: { maintenanceToken?: string } }>("/api/admin/row-policy/downgrade/convert", async (request, reply) => {
    if (!(await requireOwner(request, reply))) return;
    const token = typeof request.body?.maintenanceToken === "string" ? request.body.maintenanceToken : "";
    const projectRoot = await resolveProjectRoot();
    await loadRecoveryRuntime(projectRoot);
    const file = await readAccessYaml(projectRoot);
    let persisted: YamlAccessConfig | null = null;
    const result = recoveryWindow().applyNextStep(
      token,
      () => file.config,
      (next) => {
        persisted = next;
      }
    );
    if (!result.ok) {
      return reply.status(409).send({ ok: false, error: { code: result.reason, message: result.reason } });
    }
    if (persisted) {
      notifyCompileDependencyChanging({ kind: "row_policy", reason: "row_policy_downgrade_maintenance", allSources: true, projectRoot });
      const write = await writeAccessYaml(projectRoot, persisted, {
        enabled: true,
        changeType: "row_policy_downgrade_convert",
        targetId: "access"
      });
      if (write.status !== "committed") {
        return reply.status(409).send({ ok: false, error: { code: "DOWNGRADE_WRITE_FAILED", message: write.status } });
      }
    }
    await persistRecoveryRuntime(projectRoot);
    return { ok: true, data: result };
  });

  app.post<{ Body: { maintenanceToken?: string } }>("/api/admin/row-policy/downgrade/complete", async (request, reply) => {
    if (!(await requireOwner(request, reply))) return;
    const token = typeof request.body?.maintenanceToken === "string" ? request.body.maintenanceToken : "";
    const projectRoot = await resolveProjectRoot();
    await loadRecoveryRuntime(projectRoot);
    const file = await readAccessYaml(projectRoot);
    const ready = recoveryWindow().verifyReadyForLegacyCutover(token, file.config);
    if (!ready.ok) {
      return reply.status(409).send({ ok: false, error: { code: ready.reason, message: ready.reason } });
    }
    recoveryWindow().exitWindow();
    await persistRecoveryRuntime(projectRoot);
    return { ok: true, data: ready };
  });

  app.post("/api/admin/row-policy/checkpoint", async (request, reply) => {
    if (!(await requireOwner(request, reply))) return;
    const projectRoot = await resolveProjectRoot();
    await loadRecoveryRuntime(projectRoot);
    const file = await readAccessYaml(projectRoot);
    const created = recoveryLedger().createCheckpoint(file.config);
    setCheckpoint(created);
    setVerifiedPlan(null);
    await persistRecoveryRuntime(projectRoot);
    return { ok: true, data: created };
  });

  app.get("/api/admin/row-policy/checkpoint", async (request, reply) => {
    if (!(await requireOwner(request, reply))) return;
    const projectRoot = await resolveProjectRoot();
    await loadRecoveryRuntime(projectRoot);
    return {
      ok: true,
      data: {
        checkpoint: currentCheckpoint(),
        watermark: recoveryLedger().getWatermark()
      }
    };
  });

  app.post("/api/admin/row-policy/checkpoint/preview-cutover", async (request, reply) => {
    if (!(await requireOwner(request, reply))) return;
    const projectRoot = await resolveProjectRoot();
    await loadRecoveryRuntime(projectRoot, { reload: true });
    if (isRecoveryLogUnreadable()) {
      return reply.status(409).send({ ok: false, error: { code: "recovery_log_unreadable", message: "recovery_log_unreadable" } });
    }
    const ckpt = currentCheckpoint();
    if (!ckpt) {
      return reply.status(409).send({ ok: false, error: { code: "checkpoint_missing", message: "checkpoint_missing" } });
    }
    const watermark = recoveryLedger().getWatermark();
    const exported = recoveryLedger().exportRange(ckpt.checkpoint_seq, watermark.latestCommittedSeq);
    const verified = verifyCheckpointReplayIntegrity({
      checkpoint: ckpt,
      targetEndSeq: watermark.latestCommittedSeq,
      targetEndHash: watermark.latestLogHash,
      exportedLogs: exported
    });
    if (!verified.ok) {
      return reply.status(409).send({ ok: false, error: { code: verified.reason, message: verified.reason } });
    }
    recoveryLedger().freezeForCutover();
    const zero = verifyCutoverZeroDelta(verified, recoveryLedger());
    setVerifiedPlan({
      checkpointSeq: verified.checkpointSeq,
      targetEndSeq: verified.targetEndSeq,
      targetEndHash: verified.targetEndHash
    });
    await persistRecoveryRuntime(projectRoot);
    if (!zero.ok) {
      return reply.status(409).send({ ok: false, error: { code: zero.reason, message: zero.reason } });
    }
    return { ok: true, data: { verified, watermark } };
  });

  app.post("/api/admin/row-policy/checkpoint/cutover", async (request, reply) => {
    if (!(await requireOwner(request, reply))) return;
    const projectRoot = await resolveProjectRoot();
    await loadRecoveryRuntime(projectRoot, { reload: true });
    if (isRecoveryLogUnreadable()) {
      return reply.status(409).send({ ok: false, error: { code: "recovery_log_unreadable", message: "recovery_log_unreadable" } });
    }
    const ckpt = currentCheckpoint();
    const plan = currentVerifiedPlan();
    if (!ckpt || !plan) {
      return reply.status(409).send({ ok: false, error: { code: "checkpoint_preview_required", message: "checkpoint_preview_required" } });
    }
    const watermark = recoveryLedger().getWatermark();
    if (watermark.latestCommittedSeq !== plan.targetEndSeq || watermark.latestLogHash !== plan.targetEndHash) {
      return reply.status(409).send({
        ok: false,
        error: { code: "recovery_watermark_advanced_before_cutover", message: "recovery_watermark_advanced_before_cutover" }
      });
    }
    const exported = recoveryLedger().exportRange(ckpt.checkpoint_seq, plan.targetEndSeq);
    const verified = verifyCheckpointReplayIntegrity({
      checkpoint: ckpt,
      targetEndSeq: plan.targetEndSeq,
      targetEndHash: plan.targetEndHash,
      exportedLogs: exported
    });
    if (!verified.ok) {
      return reply.status(409).send({ ok: false, error: { code: verified.reason, message: verified.reason } });
    }
    let next = JSON.parse(JSON.stringify(ckpt.snapshot)) as YamlAccessConfig;
    for (const entry of verified.orderedEntries) {
      next = applyReplayPayload(next, entry);
    }
    notifyCompileDependencyChanging({ kind: "row_policy", reason: "row_policy_checkpoint_cutover", allSources: true, projectRoot });
    const write = await writeAccessYaml(projectRoot, next, {
      enabled: true,
      changeType: "row_policy_checkpoint_cutover",
      targetId: "access",
      idempotencyKey: `cutover-${ckpt.checkpoint_id}`
    });
    if (write.status !== "committed") {
      return reply.status(409).send({ ok: false, error: { code: "CHECKPOINT_CUTOVER_WRITE_FAILED", message: write.status } });
    }
    recoveryLedger().unfreezeAfterCutover();
    setVerifiedPlan(null);
    await persistRecoveryRuntime(projectRoot);
    return { ok: true, data: { restoredSeq: plan.targetEndSeq, written: true } };
  });
}
