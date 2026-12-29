import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Fastify from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Identity } from "../../../proxy/identity.js";
import type { DataModelingRuntimeConfig } from "../config.js";
import type { StagedBatchRecord } from "../staging.js";
import {
  MANAGED_BATCH_APPROVAL_BARRIER_CODE,
  createStagingManagedBase,
  executeManagedBatchPreview,
  executeManagedBatchStatus,
  restoreManagedBatchMonitors,
  type ManagedBatchSubmissionContext,
  type ManagedBatchSubmitWiring
} from "../managed-batch-wiring.js";
import {
  approveStagingBatch,
  defaultSettleAndReloadStagingBatch,
  executeGovStagingSubmit,
  FileStagingStore,
  InMemoryStagingStore
} from "../staging.js";
import { registerDataModelingStagingRoutes } from "../staging-routes.js";
import {
  getDataModelingCacheDiagnostics,
  hydrateModeledProductsFromStaging,
  lookupCachedFreshnessForSources,
  registerModeledProductFromBatch,
  stopDataModelingFreshnessRefresh
} from "../freshness-cache.js";
import { executeDataModelingPreview, executeDataModelingStatus } from "../orchestration.js";
import { digest } from "../managed-batch.js";
import {
  AT,
  KEY,
  PROOF,
  REV_A,
  makeActualRead,
  makeArgs,
  makeProof,
  makeRegistry,
  makeReviewer,
  makeSession,
  makeSpi,
  type SpiImpl
} from "./managed-fixtures.js";

const CONFIG = {
  modules: {
    data_modeling: {
      enabled: true,
      managed_batch_v1: { enabled: true }
    }
  }
} as unknown as DataModelingRuntimeConfig;

const IDENTITY: Identity = {
  userId: "svc1",
  tokenLabel: "synthetic-service",
  tokenHashPrefix: "test"
};

function makeContext(spiImpl: SpiImpl = {}): ManagedBatchSubmissionContext {
  return {
    principal_id: "svc1",
    session: makeSession(),
    registry: makeRegistry(),
    spi: makeSpi(spiImpl).spi,
    actualRead: makeActualRead()
  };
}

function managedWiring(
  context: ManagedBatchSubmissionContext,
  overrides: Partial<ManagedBatchSubmitWiring> = {}
): ManagedBatchSubmitWiring {
  return {
    resolveSubmission: () => ({ kind: "managed", context }),
    ...overrides
  };
}

async function withTempStore<T>(fn: (root: string) => Promise<T>): Promise<T> {
  const root = await mkdtemp(path.join(os.tmpdir(), "managed-wiring-"));
  try {
    return await fn(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

function makeLegacyArgs() {
  const bundle = makeArgs().bundle;
  const { batch: _batch, ...evidence } = bundle.evidence_summary as Record<string, unknown>;
  return {
    bundle: {
      ...bundle,
      product: {
        id: "legacy_product",
        name: "Legacy Product",
        handoff_id: "hoff_legacy",
        git_sha: "abc1234"
      },
      idempotency_key: "modeling:legacy_product:git_abc1234:prod",
      publish_id: "pub_legacy_001",
      target_storage: {
        ...bundle.target_storage,
        engine: "postgres",
        connection_id: undefined,
        views: [
          {
            name: "dm_legacy_summary",
            grain: ["biz_date"],
            overlay_file: "legacy/summary.yaml",
            upstream_lineage: ["dwd.dwd_orders"],
            row_policy_inheritance: {
              requires_row_policy: false,
              preserved_keys: [],
              inherited_from_tables: []
            }
          }
        ]
      },
      wiki_files: [],
      evidence_summary: evidence
    },
    overlays: {
      "legacy/summary.yaml": "name: dm_legacy_summary\ngrain:\n  - biz_date\ncolumns:\n  - name: biz_date\n    type: date\n"
    },
    wiki_contents: {}
  };
}

afterEach(() => {
  stopDataModelingFreshnessRefresh();
  vi.useRealTimers();
});

describe("L1 formal staging wiring", () => {
  it("stages through the real executeGovStagingSubmit lock/store/audit path and survives reopen", async () => {
    await withTempStore(async (root) => {
      const audit = vi.fn(async (_input: unknown) => 1);
      const submit = (
        raw: unknown = makeArgs(),
        context: ManagedBatchSubmissionContext = makeContext(),
        wiring: ManagedBatchSubmitWiring = managedWiring(context)
      ) =>
        executeGovStagingSubmit(IDENTITY, raw, {
          config: CONFIG,
          deps: {
            store: new FileStagingStore(root),
            checkToolChannel: async () => ({ allowed: true }),
            recordConfigChange: audit,
            now: () => new Date(AT),
            managedBatch: wiring
          }
        });

      const first = await submit();
      expect(first).toMatchObject({
        ok: true,
        status: "staged",
        deduplicated: false,
        managed: true,
        receiptId: "r1",
        requestDigest: PROOF.request_digest
      });
      if (!first.ok) return;
      expect(first.batch.managedBatch).toMatchObject({
        batch_id: first.batchId,
        receipt_id: "r1",
        run_id: "u1",
        state: "staged",
        request_digest: PROOF.request_digest,
        generation: 0,
        state_seq: 0
      });
      expect(first.batch.managedBatch?.updated_at).toBe(AT);
      expect(audit).toHaveBeenCalledTimes(1);
      expect(audit.mock.calls[0][0]).toMatchObject({
        changeType: "data_modeling_staging_submit",
        newSummary: expect.objectContaining({
          managed_batch_v1: true,
          receipt_id: "r1",
          request_digest: PROOF.request_digest,
          run_id: "u1"
        })
      });

      const reopened = new FileStagingStore(root);
      const replay = await executeGovStagingSubmit(IDENTITY, makeArgs(), {
        config: CONFIG,
        deps: {
          store: reopened,
          checkToolChannel: async () => ({ allowed: true }),
          recordConfigChange: audit,
          now: () => new Date(AT),
          managedBatch: managedWiring(makeContext())
        }
      });
      expect(replay).toMatchObject({
        ok: true,
        batchId: first.batchId,
        deduplicated: true,
        managed: true
      });
      expect(await reopened.listBatches()).toHaveLength(1);
      expect(audit).toHaveBeenCalledTimes(1);

      const base = createStagingManagedBase(reopened);
      const status = await executeManagedBatchStatus(
        { idempotency_key: KEY, receipt_id: "r1" },
        {
          principal_id: "svc1",
          session: makeSession(),
          registry: makeRegistry(),
          base,
          spi: makeSpi().spi
        }
      );
      expect(status.ok).toBe(true);
      if (status.ok) {
        expect(status.payload).toMatchObject({
          batch_id: first.batchId,
          receipt_id: "r1",
          state: "staged",
          generation: 0,
          state_seq: 0,
          active_receipt_id: null
        });
      }

      const preview = await executeManagedBatchPreview(
        {
          scope: {
            org_id: "o1",
            environment: "prod",
            product_id: "sample",
            revision_id: REV_A,
            run_id: "u1",
            receipt_id: "r1",
            logical_id: "items"
          },
          limit: 500
        },
        {
          principal_id: "svc1",
          session: makeSession(),
          registry: makeRegistry(),
          base,
          spi: makeSpi().spi,
          reviewer: makeReviewer()
        }
      );
      expect(preview.ok).toBe(true);
      if (preview.ok) {
        expect(preview.preview).toMatchObject({
          receipt_id: "r1",
          revision_id: REV_A,
          logical_id: "items",
          limit: 50,
          row_count: 51,
          sample_count: 50,
          truncated: true,
          preview_only: true,
          publish_approval_required: true
        });
      }
    });
  });

  it("uses the full managed digest for idempotency and re-validates revoked/expired proofs on replay", async () => {
    await withTempStore(async (root) => {
      const audit = vi.fn(async () => 1);
      const send = (raw: unknown, context: ManagedBatchSubmissionContext) =>
        executeGovStagingSubmit(IDENTITY, raw, {
          config: CONFIG,
          deps: {
            store: new FileStagingStore(root),
            checkToolChannel: async () => ({ allowed: true }),
            recordConfigChange: audit,
            managedBatch: managedWiring(context)
          }
        });

      expect(await send(makeArgs(), makeContext())).toMatchObject({ ok: true });
      const changed = makeArgs();
      changed.bundle.exported_at = "2026-12-28T10:00:01Z";
      const changedProof = makeProof({ request_digest: digest(changed) });
      expect(
        await send(changed, makeContext({ getReceipt: async () => ({ ok: true, data: changedProof }) }))
      ).toMatchObject({ ok: false, reason: "idempotency_conflict" });

      const revokedProof = makeProof({ revoked: true });
      expect(
        await send(makeArgs(), makeContext({ getReceipt: async () => ({ ok: true, data: revokedProof }) }))
      ).toMatchObject({ ok: false });

      const expiredContext = makeContext();
      expiredContext.session.serverNowSeconds = Date.parse(PROOF.expires_at) / 1000 - 4;
      expect(await send(makeArgs(), expiredContext)).toMatchObject({ ok: false });

      const store = new FileStagingStore(root);
      expect(await store.listBatches()).toHaveLength(1);
      expect(audit).toHaveBeenCalledTimes(1);
    });
  });

  it("fails closed for marked requests without trusted wiring and keeps unmarked legacy paths working", async () => {
    await withTempStore(async (root) => {
      const audit = vi.fn(async () => 1);
      const store = new FileStagingStore(root);
      const baseDeps = {
        store,
        checkToolChannel: async () => ({ allowed: true }),
        recordConfigChange: audit
      };

      expect(
        await executeGovStagingSubmit(IDENTITY, makeArgs(), {
          config: CONFIG,
          deps: baseDeps
        })
      ).toMatchObject({ ok: false, reason: "managed_batch_wiring_required" });
      expect(await store.listBatches()).toHaveLength(0);

      const legacy = await executeGovStagingSubmit(IDENTITY, makeLegacyArgs(), {
        config: CONFIG,
        deps: { ...baseDeps, managedBatch: { resolveSubmission: () => ({ kind: "none" }) } }
      });
      expect(legacy).toMatchObject({ ok: true, status: "staged", deduplicated: false });
      if (!legacy.ok) return;
      expect(legacy.batch.managedBatch).toBeUndefined();

      const unmarked = makeArgs();
      delete (unmarked.bundle.evidence_summary as unknown as Record<string, unknown>).batch;
      expect(
        await executeGovStagingSubmit(IDENTITY, unmarked, {
          config: CONFIG,
          deps: {
            ...baseDeps,
            managedBatch: managedWiring(makeContext())
          }
        })
      ).toMatchObject({ ok: false, reason: "managed_batch_marker_required" });
      expect(await store.listBatches()).toHaveLength(1);

      expect(
        await executeGovStagingSubmit(IDENTITY, makeLegacyArgs(), {
          config: CONFIG,
          deps: {
            ...baseDeps,
            managedBatch: { resolveSubmission: () => ({ kind: "deny", reason: "registered_legacy_blocked" }) }
          }
        })
      ).toMatchObject({ ok: false, reason: "registered_legacy_blocked" });
      expect(await store.listBatches()).toHaveLength(1);
      expect(audit).toHaveBeenCalledTimes(1);
    });
  });

  it("refuses legacy collisions, pending intent and retries pending audit without fake success", async () => {
    await withTempStore(async (root) => {
      const audit = vi.fn(async () => 1);
      const store = new FileStagingStore(root);
      const submit = (
        raw: unknown,
        context: ManagedBatchSubmissionContext,
        wiring: ManagedBatchSubmitWiring
      ) =>
        executeGovStagingSubmit(IDENTITY, raw, {
          config: CONFIG,
          deps: {
            store,
            checkToolChannel: async () => ({ allowed: true }),
            recordConfigChange: audit,
            managedBatch: wiring
          }
        });

      expect(
        await submit(makeArgs(), makeContext(), {
          resolveSubmission: () => ({ kind: "managed", context: makeContext() }),
          hasPendingIntent: () => true
        })
      ).toMatchObject({ ok: false, reason: "pending_intent_recovery_required" });
      expect(await store.listBatches()).toHaveLength(0);
      expect(audit).not.toHaveBeenCalled();

      const failingAudit = vi.fn(async () => undefined);
      const failed = await executeGovStagingSubmit(IDENTITY, makeArgs(), {
        config: CONFIG,
        deps: {
          store,
          checkToolChannel: async () => ({ allowed: true }),
          recordConfigChange: failingAudit,
          managedBatch: managedWiring(makeContext())
        }
      });
      expect(failed).toMatchObject({ ok: false });
      const [pendingBatch] = await store.listBatches();
      expect(pendingBatch?.submissionAuditPending).toBe(true);

      const recovered = await submit(makeArgs(), makeContext(), managedWiring(makeContext()));
      expect(recovered).toMatchObject({
        ok: true,
        batchId: pendingBatch?.batchId,
        deduplicated: true
      });
      const [cleared] = await store.listBatches();
      expect(cleared?.submissionAuditPending).toBe(false);

      const legacySameKey = {
        ...makeArgs(),
        bundle: {
          ...makeArgs().bundle,
          evidence_summary: {
            check_result: "PASS",
            checked_at: "2026-12-28T10:00:00Z",
            row_policy_preservation: "PASS",
            zero_leak: "PASS"
          }
        }
      };
      expect(
        await executeGovStagingSubmit(IDENTITY, legacySameKey, {
          config: CONFIG,
          deps: {
            store,
            checkToolChannel: async () => ({ allowed: true }),
            recordConfigChange: audit,
            managedBatch: { resolveSubmission: () => ({ kind: "none" }) }
          }
        })
      ).toMatchObject({ ok: false, reason: "managed_batch_idempotency_conflict" });
      expect(await store.listBatches()).toHaveLength(1);
    });
  });
});

describe("L1 barriers and cache isolation", () => {
  it("blocks ordinary approval and the REST approve route before settlement or audit", async () => {
    await withTempStore(async (root) => {
      const store = new FileStagingStore(root);
      const audit = vi.fn(async () => 1);
      const submit = await executeGovStagingSubmit(IDENTITY, makeArgs(), {
        config: CONFIG,
        deps: {
          store,
          checkToolChannel: async () => ({ allowed: true }),
          recordConfigChange: audit,
          managedBatch: managedWiring(makeContext())
        }
      });
      if (!submit.ok) throw new Error("submit failed");

      const settle = vi.fn(async () => ({
        reloaded: true,
        publishedTables: ["served.v_x1"],
        settledAt: new Date().toISOString()
      }));
      const approved = await approveStagingBatch(
        submit.batchId,
        { targetRoles: ["analyst"] },
        {
          config: CONFIG,
          adminActor: "admin_alice",
          deps: { store, settleAndReload: settle, recordConfigChange: audit }
        }
      );
      expect(approved).toMatchObject({ ok: false, code: MANAGED_BATCH_APPROVAL_BARRIER_CODE });
      expect(settle).not.toHaveBeenCalled();
      expect((await store.getBatch(submit.batchId))?.status).toBe("staged");

      await expect(
        defaultSettleAndReloadStagingBatch({
          batch: submit.batch,
          approval: { targetRoles: ["analyst"] },
          adminActor: "admin_alice",
          settledAt: new Date().toISOString()
        })
      ).rejects.toMatchObject({ code: MANAGED_BATCH_APPROVAL_BARRIER_CODE });

      const app = Fastify();
      app.addHook("onRequest", async (request) => {
        (request as unknown as { lucyAdmin: { authMode: "open" } }).lucyAdmin = { authMode: "open" };
      });
      try {
        registerDataModelingStagingRoutes(app, { config: CONFIG, store });
        const response = await app.inject({
          method: "POST",
          url: `/api/admin/data-modeling/staging/${submit.batchId}/approve`,
          payload: { targetRoles: ["analyst"] }
        });
        expect(response.statusCode).toBe(409);
        expect(response.json().error.code).toBe(MANAGED_BATCH_APPROVAL_BARRIER_CODE);
      } finally {
        await app.close();
      }
      expect(audit).toHaveBeenCalledTimes(1);
    });
  });

  it("never hydrates managed staged batches into the active freshness/product cache", async () => {
    stopDataModelingFreshnessRefresh();
    await withTempStore(async (root) => {
      const store = new FileStagingStore(root);
      const submit = await executeGovStagingSubmit(IDENTITY, makeArgs(), {
        config: CONFIG,
        deps: {
          store,
          checkToolChannel: async () => ({ allowed: true }),
          recordConfigChange: async () => 1,
          managedBatch: managedWiring(makeContext())
        }
      });
      if (!submit.ok) throw new Error("submit failed");

      registerModeledProductFromBatch(submit.batch);
      await hydrateModeledProductsFromStaging(store);
      expect(getDataModelingCacheDiagnostics().registeredProductCount).toBe(0);
      expect(getDataModelingCacheDiagnostics().registeredViewCount).toBe(0);
      expect(
        lookupCachedFreshnessForSources(
          [{ schema: "served", table: "v_x1" }],
          { env: { LUCY_MODULE_DATA_MODELING_ENABLED: "true" } }
        )
      ).toBeUndefined();

      const legacyBatch: StagedBatchRecord = {
        ...submit.batch,
        batchId: "legacy_batch",
        idempotencyKey: "modeling:legacy_product:git_abc1234:prod",
        managedBatch: undefined,
        bundle: makeLegacyArgs().bundle as unknown as StagedBatchRecord["bundle"]
      };
      const legacyStore = new InMemoryStagingStore();
      await legacyStore.saveNewBatch(legacyBatch);
      await hydrateModeledProductsFromStaging(legacyStore);
      expect(getDataModelingCacheDiagnostics().registeredProductCount).toBe(1);
    });
  });
});

describe("L1 receipt preview, status and renewal bridge", () => {
  it("previews only by receipt and refuses legacy fallback for managed products or missing wiring", async () => {
    await withTempStore(async (root) => {
      const store = new FileStagingStore(root);
      const submit = await executeGovStagingSubmit(IDENTITY, makeArgs(), {
        config: CONFIG,
        deps: {
          store,
          checkToolChannel: async () => ({ allowed: true }),
          recordConfigChange: async () => 1,
          managedBatch: managedWiring(makeContext())
        }
      });
      if (!submit.ok) throw new Error("submit failed");
      const base = createStagingManagedBase(store);
      const fetchImpl = vi.fn();
      const commonDeps = {
        checkToolChannel: async () => ({ allowed: true }),
        writeAuditLog: async () => 1
      };
      const enabledWithEndpoint = {
        modules: {
          data_modeling: {
            enabled: true,
            endpoint: "http://engine.invalid",
            managed_batch_v1: { enabled: true }
          }
        }
      } as unknown as DataModelingRuntimeConfig;

      const service = {
        principal_id: "svc1",
        session: makeSession(),
        registry: makeRegistry(),
        base,
        spi: makeSpi().spi,
        reviewer: makeReviewer()
      };
      const resolved = await executeDataModelingPreview(
        {
          product_id: "sample",
          limit: 500,
          receipt_id: "r1",
          revision_id: REV_A,
          run_id: "u1",
          logical_id: "items"
        },
        IDENTITY,
        {
          config: enabledWithEndpoint,
          fetchImpl,
          deps: {
            ...commonDeps,
            managedBatch: {
              resolvePreview: () => ({
                kind: "managed",
                scope: {
                  org_id: "o1",
                  environment: "prod",
                  product_id: "sample",
                  revision_id: REV_A,
                  run_id: "u1",
                  receipt_id: "r1",
                  logical_id: "items"
                },
                limit: 50,
                service
              })
            }
          }
        }
      );
      expect(resolved).toMatchObject({
        ok: true,
        preview_only: true,
        publish_approval_required: true,
        receipt_id: "r1",
        revision_id: REV_A,
        run_id: "u1",
        logical_id: "items",
        row_count: 51,
        sample_count: 50,
        truncated: true
      });
      if (resolved.ok) {
        expect(resolved.sample).toHaveLength(50);
        expect(resolved.rows).toHaveLength(50);
        expect(resolved.coverage).toMatchObject({ start: "p1", end: "p1" });
      }
      expect(fetchImpl).not.toHaveBeenCalled();

      const noLocator = await executeDataModelingPreview(
        { product_id: "sample", limit: 10 },
        IDENTITY,
        {
          config: enabledWithEndpoint,
          fetchImpl,
          deps: {
            ...commonDeps,
            managedBatch: { isManagedProduct: () => true }
          }
        }
      );
      expect(noLocator).toMatchObject({ ok: false, errorCode: "managed_batch_receipt_required" });

      const noWiring = await executeDataModelingPreview(
        {
          product_id: "sample",
          receipt_id: "r1",
          revision_id: REV_A,
          run_id: "u1",
          logical_id: "items"
        },
        IDENTITY,
        { config: enabledWithEndpoint, fetchImpl, deps: commonDeps }
      );
      expect(noWiring).toMatchObject({ ok: false, errorCode: "managed_batch_wiring_required" });

      const status = await executeDataModelingStatus(
        { product_id: "sample" },
        IDENTITY,
        {
          config: enabledWithEndpoint,
          fetchImpl,
          deps: {
            ...commonDeps,
            managedBatch: { isManagedProduct: () => true }
          }
        }
      );
      expect(status).toMatchObject({ ok: false, errorCode: "managed_batch_status_separated" });
      expect(fetchImpl).not.toHaveBeenCalled();

      const wrongReceipt = await executeManagedBatchPreview(
        {
          scope: {
            org_id: "o1",
            environment: "prod",
            product_id: "sample",
            revision_id: REV_A,
            run_id: "u1",
            receipt_id: "r_missing",
            logical_id: "items"
          }
        },
        service
      );
      expect(wrongReceipt).toMatchObject({ ok: false, code: "denied" });
    });
  });

  it("restores renewal monitors from the store on reopen and invalidates on revocation or expiry", async () => {
    await withTempStore(async (root) => {
      const store = new FileStagingStore(root);
      const submit = await executeGovStagingSubmit(IDENTITY, makeArgs(), {
        config: CONFIG,
        deps: {
          store,
          checkToolChannel: async () => ({ allowed: true }),
          recordConfigChange: async () => 1,
          managedBatch: managedWiring(makeContext())
        }
      });
      if (!submit.ok) throw new Error("submit failed");

      vi.useFakeTimers();
      const reopened = new FileStagingStore(root);
      const guard = makeSession().receiptGuard;
      let elapsed = 0;
      const probe = vi.fn(async () => {
        const session = makeSession({ receiptGuard: guard });
        session.monotonicNowSeconds = session.monotonicRequestStartedSeconds! + elapsed;
        session.serverNowSeconds = Date.parse(PROOF.issued_at) / 1000 + elapsed;
        return {
          raw: makeArgs(),
          header: KEY,
          principal_id: "svc1",
          session,
          registry: makeRegistry(),
          spi: makeSpi().spi,
          actualRead: makeActualRead(),
          guard
        };
      });
      const watches = await restoreManagedBatchMonitors(reopened, {
        buildProbe: probe,
        nowSeconds: () => elapsed
      });
      try {
        expect(watches.records).toHaveLength(1);
        expect(watches.valid("r1")).toBe(false);
        await vi.advanceTimersByTimeAsync(1);
        expect(watches.valid("r1")).toBe(true);
        expect(watches.valid("r_other")).toBe(false);
        const retained = await reopened.listBatches();
        watches.reconcile(retained);
        expect(watches.valid("r1")).toBe(true);
        expect(probe).toHaveBeenCalledTimes(1);
        const snapshot = watches.snapshot("r1")!;
        snapshot.proof.run_id = "changed";
        expect(watches.snapshot("r1")?.proof.run_id).toEqual(PROOF.run_id);
        expect(() => watches.reconcile([...retained,...retained])).toThrow("ambiguous");
        expect(watches.valid("r1")).toBe(true);

        guard.markRevoked("r1");
        expect(watches.valid("r1")).toBe(false);
        elapsed = 55;
        expect(watches.valid("r1")).toBe(false);
      } finally {
        watches.stop();
        await vi.advanceTimersByTimeAsync(20_000);
      }
      expect(probe).toHaveBeenCalledTimes(1);
    });
  });
});
