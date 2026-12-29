import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { verifyManagedSubmission } from "../managed-batch-consumption";
import { makeVerifyInput, makeSpi, makeArgs } from "./managed-fixtures";

// REQ-0249 exists on the integration branch only. Exercise its own store, lock and audit path.
const baseModule = "../staging.ts";
const present = existsSync(new URL(baseModule, import.meta.url));

it.skipIf(!present)("checks the receipt again under the base lock and deduplicates after reopen", async () => {
  const { executeGovStagingSubmit, FileStagingStore } = await import(/* @vite-ignore */ baseModule);
  const root = await mkdtemp(path.join(os.tmpdir(), "managed-reuse-"));
  const auth = { userId: "svc1", tokenLabel: "synthetic", tokenHashPrefix: "test" };
  const audit = vi.fn(async () => 1);
  const send = (input: ReturnType<typeof makeVerifyInput>, revoke = false) => {
    const context = {
      principal_id: input.principal_id,
      session: input.session,
      registry: input.registry,
      spi: input.spi,
      actualRead: input.actualRead
    };
    let checks = 0;
    return executeGovStagingSubmit(auth, input.raw, {
      config: {
        modules: {
          data_modeling: {
            enabled: true,
            managed_batch_v1: { enabled: true }
          }
        }
      } as never,
      deps: {
        store: new FileStagingStore(root),
        checkToolChannel: async () => {
          if (++checks === 2 && revoke) {
            context.spi = makeSpi(async () => ({ ok: false, code: "unauthorized" })).spi;
          }
          return { allowed: (await verifyManagedSubmission({ ...input, spi: context.spi })).ok };
        },
        managedBatch: {
          resolveSubmission: () => ({ kind: "managed" as const, context })
        },
        recordConfigChange: audit,
      }
    });
  };
  try {
    expect(await send(makeVerifyInput(), true)).toMatchObject({ ok: false });
    expect(await new FileStagingStore(root).listBatches()).toHaveLength(0);
    const first = await send(makeVerifyInput());
    expect(first).toMatchObject({ ok: true, status: "staged", deduplicated: false });
    expect(await send(makeVerifyInput())).toMatchObject({ ok: true, batchId: first.batchId, deduplicated: true });
    const raw = makeArgs();
    raw.bundle.exported_at = "2026-12-28T10:00:01Z";
    expect(await send(makeVerifyInput({ raw }))).toMatchObject({ ok: false });
    expect(await new FileStagingStore(root).listBatches()).toHaveLength(1);
    expect(audit).toHaveBeenCalledTimes(1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
