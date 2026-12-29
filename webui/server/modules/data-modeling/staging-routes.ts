/**
 * REQ-0249 (I2) — Conditional Admin REST routes for Data Modeling Staging Queue.
 *
 * Strictly gated by `isDataModelingEnabled()`: when disabled (`false`, default),
 * all endpoints return HTTP 404 (`DATA_MODELING_MODULE_DISABLED`) with zero side effects.
 */

import type { FastifyInstance, FastifyReply } from "fastify";
import type { AccessConfigWithTemplates } from "../../admin/row-policy-templates.js";
import { getAccessConfig } from "../../proxy/identity.js";
import { trustedActorFromRequest } from "../../security/request-actor.js";
import { isDataModelingEnabled, resolveDataModelingEndpoint, type DataModelingConfigOptions } from "./config.js";
import {
  MANAGED_BATCH_APPROVAL_BARRIER_CODE,
  isManagedBatchStagedRecord
} from "./managed-batch-wiring.js";
import {
  listCachedProductStatuses,
  refreshAllModeledProducts,
  type ProductLifecycleStatus
} from "./freshness-cache.js";
import {
  approveStagingBatch,
  buildStagingAclPrefill,
  createDefaultStagingStore,
  requiresRowPolicyGate,
  type StagingApprovalInput,
  type StagingStore
} from "./staging.js";

export interface RegisterStagingRoutesOptions extends DataModelingConfigOptions {
  store?: StagingStore;
  managedSwitch?: import("./managed/switch.js").ManagedSwitch;
  getAccessConfig?: () => Promise<AccessConfigWithTemplates>;
  projectRoot?: string;
  settleAndReload?: NonNullable<
    import("./staging.js").ApproveStagingBatchOptions["deps"]
  >["settleAndReload"];
  fetchImpl?: typeof fetch;
}

function sendModuleDisabled(reply: FastifyReply) {
  return reply.code(404).send({
    ok: false,
    error: {
      code: "DATA_MODELING_MODULE_DISABLED",
      message: "Data modeling module is disabled."
    }
  });
}

export function registerDataModelingStagingRoutes(
  app: FastifyInstance,
  options: RegisterStagingRoutesOptions = {}
): void {
  const getStore = async () => options.store ?? (await createDefaultStagingStore());
  const loadAccess = async () =>
    options.getAccessConfig
      ? options.getAccessConfig()
      : ((await getAccessConfig()) as AccessConfigWithTemplates);

  app.get("/api/admin/data-modeling/staging", async (_request, reply) => {
    if (!isDataModelingEnabled(options)) {
      return sendModuleDisabled(reply);
    }
    const store = await getStore();
    const batches = await store.listBatches();
    const pendingCount = batches.filter((b) => b.status === "staged").length;
    return reply.send({
      ok: true,
      data: {
        enabled: true,
        pendingCount,
        batches: batches.map((b) => ({
          batchId: b.batchId,
          publishId: b.publishId,
          idempotencyKey: b.idempotencyKey,
          status: b.status,
          createdAt: b.createdAt,
          updatedAt: b.updatedAt,
          submittedBy: b.submittedBy,
          approvedBy: b.approvedBy,
          approvedAt: b.approvedAt,
          product: b.bundle.product,
          targetSchema: b.bundle.target_storage.schema,
          targetEngine: b.bundle.target_storage.engine,
          viewNames: b.bundle.target_storage.views.map((v) => v.name),
          evidenceSummary: b.bundle.evidence_summary,
          requiresRowPolicyCount: b.bundle.target_storage.views.filter(
            (v) => requiresRowPolicyGate(v.row_policy_inheritance)
          ).length
        }))
      }
    });
  });

  app.get<{ Params: { batchId: string } }>(
    "/api/admin/data-modeling/staging/:batchId",
    async (request, reply) => {
      if (!isDataModelingEnabled(options)) {
        return sendModuleDisabled(reply);
      }
      const store = await getStore();
      const batch = await store.getBatch(request.params.batchId);
      if (!batch) {
        return reply.code(404).send({
          ok: false,
          error: {
            code: "STAGING_BATCH_NOT_FOUND",
            message: `Staged batch "${request.params.batchId}" was not found.`
          }
        });
      }
      const accessConfig = await loadAccess();
      const prefill = buildStagingAclPrefill(batch, accessConfig);
      let managedReview;
      let managedLoaded;
      if (isManagedBatchStagedRecord(batch) && options.managedSwitch) {
        const actor = trustedActorFromRequest(request);
        if (actor.authMode === "required" && actor.sessionId && actor.accountUid) {
          if (batch.managedBatch?.state === "active") {
            managedLoaded = await options.managedSwitch.loaded(batch.batchId).catch(() => false);
          } else if (batch.managedBatch?.state === "staged") {
            managedReview = await options.managedSwitch.review(batch.batchId, actor.accountUid)
              .catch(() => undefined);
          }
        }
      }
      return reply.send({
        ok: true,
        data: {
          batch,
          managedReview,
          managedLoaded,
          prefill
        }
      });
    }
  );

  app.post<{ Params: { batchId: string }; Body: Partial<StagingApprovalInput> }>(
    "/api/admin/data-modeling/staging/:batchId/approve",
    async (request, reply) => {
      if (!isDataModelingEnabled(options)) {
        return sendModuleDisabled(reply);
      }
      const admin = trustedActorFromRequest(request);
      const body = (request.body ?? {}) as Partial<StagingApprovalInput>;
      const approval: StagingApprovalInput = {
        targetRoles: Array.isArray(body.targetRoles)
          ? body.targetRoles.filter((r): r is string => typeof r === "string")
          : [],
        rowPoliciesByView: body.rowPoliciesByView,
        waiverConfirmed: body.waiverConfirmed === true,
        waiverReason: typeof body.waiverReason === "string" ? body.waiverReason : undefined
      };
      const store = await getStore();
      const existing = await store.getBatch(request.params.batchId);
      if (existing && isManagedBatchStagedRecord(existing)) {
        const generation = (body as { expectedGeneration?: unknown }).expectedGeneration;
        const requested = (body as { operation?: unknown }).operation;
        const operation = requested === undefined ? "approve" : requested;
        if ((operation === "approve" || operation === "restore") &&
            options.managedSwitch && admin.authMode === "required" && admin.sessionId &&
            admin.accountUid && typeof generation === "number" && !approval.waiverConfirmed &&
            Array.isArray(body.targetRoles) && body.targetRoles.length === approval.targetRoles.length &&
            !Object.keys(body.rowPoliciesByView ?? {}).length) {
          try {
            await options.managedSwitch.approve(existing.batchId, admin.accountUid,
              approval.targetRoles, generation, operation);
            return reply.send({ok:true,data:{
              batch: await store.getBatch(existing.batchId), waiverUsed:false
            }});
          } catch {
            return reply.code(409).send({ok:false,error:{code:MANAGED_BATCH_APPROVAL_BARRIER_CODE,
              message:"批次未开放，请刷新后核对版本、授权和执行状态。"}});
          }
        }
        return reply.code(409).send({
          ok: false,
          error: {
            code: MANAGED_BATCH_APPROVAL_BARRIER_CODE,
            message: "当前批次需要独立审批和可用的受管加载服务，请刷新后重新核对。"
          }
        });
      }
      const result = await approveStagingBatch(request.params.batchId, approval, {
        ...options,
        adminActor: admin.actorId,
        sessionId: admin.sessionId,
        projectRoot: options.projectRoot,
        requestId: request.id,
        deps: {
          store,
          getAccessConfig: loadAccess,
          ...(options.settleAndReload ? { settleAndReload: options.settleAndReload } : {})
        }
      });

      if (!result.ok) {
        const statusCode =
          result.code === "staging_batch_not_found"
            ? 404
            : result.code === "managed_batch_approval_barrier"
              ? 409
            : result.code === "row_policy_hard_gate_blocked"
              ? 422
              : result.code === "staging_approval_audit_pending" || result.code === "staging_approval_write_failed"
                ? 503
                : result.code.startsWith("staging_settlement_")
                ? 502
                : 400;
        return reply.code(statusCode).send({
          ok: false,
          error: {
            code: result.code,
            message: result.message,
            ...(result.blockedViews ? { detail: { blockedViews: result.blockedViews } } : {})
          }
        });
      }

      return reply.send({
        ok: true,
        data: {
          batch: result.batch,
          waiverUsed: result.waiverUsed
        }
      });
    }
  );

  /**
   * REQ-0250 (I3) — Conditional Read-Only Thin Status API (SC-07, SC-08, SC-09, SC-10, SC-11).
   * Returns 404 DATA_MODELING_MODULE_DISABLED when disabled.
   * When enabled, returns cached / bounded-timeout lifecycle & freshness status list
   * with graceful degradation (`engineUnavailable: true`) when upstream engine is unreachable.
   */
  app.get("/api/admin/data-modeling/status", async (_request, reply) => {
    if (!isDataModelingEnabled(options)) {
      return sendModuleDisabled(reply);
    }

    const store = await getStore();
    const endpoint = resolveDataModelingEndpoint(options);
    const refreshed = endpoint
      ? await refreshAllModeledProducts({ ...options, store, fetchImpl: options.fetchImpl })
      : null;
    const batches = await store.listBatches();
    const cached = refreshed?.statuses ?? listCachedProductStatuses();
    const byProduct = new Map(cached.map(item => [item.product_id, item]));
    // The local queue owns approval and jump targets. A cached or remote
    // snapshot can lag behind a new submission or an administrator's decision.
    const localProducts = new Set(batches.map(batch => batch.bundle.product.id));
    const items: ProductLifecycleStatus[] = cached.filter(item => !localProducts.has(item.product_id));
    for (const batch of batches) {
      const product = batch.bundle.product;
      if (batch.status === "rejected" || !localProducts.delete(product.id)) continue;
      const snapshot = byProduct.get(product.id);
      const current = snapshot?.batch_id === batch.batchId ? snapshot : undefined;
      const published = batch.status === "approved_published";
      items.push({
        ...(current ?? {
          status: published ? "degraded" : "in_review",
          last_prod_run_at: null,
          next_scheduled_at: null,
          freshness_state: "unknown",
          data_as_of: null,
          updated_at: batch.updatedAt
        }),
        product_id: product.id,
        product_name: product.name,
        handoff_id: product.handoff_id ?? current?.handoff_id ?? null,
        batch_id: batch.batchId,
        sync_state: published ? "published" : "staged"
      });
    }
    const engineUnavailable = refreshed?.engineUnavailable ?? items.length > 0;

    return reply.send({
      ok: true,
      data: {
        enabled: true,
        engineUnavailable,
        ...(engineUnavailable ? { engineMessage: "部分加工状态暂不可用" } : {}),
        totalCount: items.length,
        items
      }
    });
  });
}
