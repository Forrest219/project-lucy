/**
 * REQ-0249 (I2) — Conditional Admin REST routes for Data Modeling Staging Queue.
 *
 * Strictly gated by `isDataModelingEnabled()`: when disabled (`false`, default),
 * all endpoints return HTTP 404 (`DATA_MODELING_MODULE_DISABLED`) with zero side effects.
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { AccessConfigWithTemplates } from "../../admin/row-policy-templates.js";
import { getAccessConfig } from "../../proxy/identity.js";
import { trustedActorFromRequest } from "../../security/request-actor.js";
import { isDataModelingEnabled, resolveDataModelingEndpoint, type DataModelingConfigOptions } from "./config.js";
import {
  hydrateModeledProductsFromStaging,
  listCachedProductStatuses,
  refreshAllModeledProducts,
  type ProductLifecycleStatus
} from "./freshness-cache.js";
import {
  approveStagingBatch,
  buildStagingAclPrefill,
  createDefaultStagingStore,
  type StagingApprovalInput,
  type StagingStore
} from "./staging.js";

export interface RegisterStagingRoutesOptions extends DataModelingConfigOptions {
  store?: StagingStore;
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

function resolveAdminActorId(request: FastifyRequest): string {
  try {
    return trustedActorFromRequest(request).actorId;
  } catch {
    return "local-admin";
  }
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
            (v) => v.row_policy_inheritance.requires_row_policy && !v.row_policy_inheritance.waiver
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
      return reply.send({
        ok: true,
        data: {
          batch,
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
      const adminActor = resolveAdminActorId(request);
      const result = await approveStagingBatch(request.params.batchId, approval, {
        ...options,
        adminActor,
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
            : result.code === "row_policy_hard_gate_blocked"
              ? 422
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
    await hydrateModeledProductsFromStaging(store).catch(() => 0);
    const batches = await store.listBatches();
    const endpoint = resolveDataModelingEndpoint(options);

    let engineUnavailable = false;
    let items: ProductLifecycleStatus[] = [];

    if (endpoint) {
      const refreshed = await refreshAllModeledProducts({
        ...options,
        store,
        fetchImpl: options.fetchImpl
      });
      engineUnavailable = refreshed.engineUnavailable;
      items = refreshed.statuses;
    } else {
      const cached = listCachedProductStatuses();
      if (cached.length > 0) {
        items = cached;
      } else {
        engineUnavailable = batches.length > 0;
        items = batches.map((b) => ({
          product_id: b.bundle.product.id,
          product_name: b.bundle.product.name,
          status: b.status === "approved_published" ? "prod_ready" : "in_review",
          handoff_id: b.bundle.product.handoff_id ?? null,
          last_prod_run_at: null,
          next_scheduled_at: null,
          freshness_state: "unknown",
          sync_state: b.status === "approved_published" ? "published" : "staged",
          data_as_of: null,
          batch_id: b.batchId,
          updated_at: b.updatedAt
        }));
      }
    }

    return reply.send({
      ok: true,
      data: {
        enabled: true,
        engineUnavailable,
        ...(engineUnavailable ? { engineMessage: "加工引擎状态暂不可用" } : {}),
        totalCount: items.length,
        items
      }
    });
  });
}
