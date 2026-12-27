import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parse } from "yaml";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { preparePendingJoins } from "../pending-join-publish.js";
import { withPublishCoordinator } from "../publish-coordinator.js";
import { readPublishPendingSnapshot } from "../publish-workbench-state.js";
import * as recovery from "../semantic-recovery-journal.js";
import {
  armSharedIndexMutationBarrier, resetFieldExposureRuntimeForTests, settleSharedIndexMutationBarrier
} from "../proxy/field-exposure.js";

const pending = `tables:
  orders:
    # retain provenance
    columns: [{ name: customer_id, type: number }, { name: channel_id, type: number }]
    joins:
      - { to: channels, "on": orders.channel_id = channels.id, relationship: many_to_one, extra: original }
    x_lucy_pending_joins:
      - { to: customers, "on": orders.customer_id = customers.id, relationship: many_to_one, source: formal }
  customers:
    table: sales.customers
    columns: [{ name: id, type: number, pk: true }]
`;
const context = { actor: "test-admin", operationId: "att_manual_01", releaseId: "idx_01" };
const rel = "semantic-layer/retail/_schema/sales.yaml";
let root: string;
let author: string;
let sibling: string;
const snapshot = () => readPublishPendingSnapshot(root, undefined, { bypassCache: true });
async function plan() {
  const result = await preparePendingJoins(root, await snapshot(), context);
  expect(result).toBeDefined();
  return result!;
}
async function inWindow(action: () => Promise<void>) {
  await withPublishCoordinator("manual_reindex", async () => {
    expect(await armSharedIndexMutationBarrier({ projectRoot: root, waitMs: 0 })).toBe(true);
    await action();
  }, { projectRoot: root });
}

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "pending-join-"));
  vi.stubEnv("KTX_PROJECT_ROOT", root);
  vi.stubEnv("LUCY_CONTENT_ROOT", "config");
  author = path.join(root, "config", rel);
  sibling = path.join(root, rel);
  for (const file of [author, sibling]) {
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, pending);
  }
});

afterEach(async () => {
  vi.restoreAllMocks();
  recovery.resetSemanticRecoveryAdmissionForTests();
  resetFieldExposureRuntimeForTests();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

describe("manual publication of pending joins", () => {
  it("does no work for legacy manifests or deleted targets and writes nothing while preparing", async () => {
    await writeFile(author, "tables: { orders: {} }\n");
    const state = await snapshot();
    expect(await preparePendingJoins(root, state)).toBeUndefined();
    expect(await preparePendingJoins(root, { ...state, changes: state.changes.map(c => ({ ...c, changeType: "deleted" })) }))
      .toBeUndefined();
    await writeFile(author, pending);
    const prepared = await plan();
    expect(prepared.targets).toEqual([{ conn: "retail", schema: "sales", table: "orders" }]);
    await prepared.rollback();
    expect(await readFile(author, "utf8")).toBe(pending);
    expect(await readdir(root)).not.toContain(".ktx-ui");
  });

  it("appends only at publish, closes the correct journal after activation and preserves other fields", async () => {
    await inWindow(async () => {
      const batch = await plan();
      await batch.promote();
      const text = await readFile(author, "utf8");
      expect(await readFile(sibling, "utf8")).toBe(text);
      expect(text).toContain("# retain provenance");
      expect(text).not.toContain("x_lucy_pending_joins");
      expect(parse(text).tables.orders.joins).toEqual([
        expect.objectContaining({ to: "channels", extra: "original" }),
        expect.objectContaining({ to: "customers", source: "formal" })
      ]);
      expect(await recovery.isRecoveryRequired(root)).toBe(false);
      const [journal] = await recovery.listOpenRecoveryJournals(root);
      expect(journal).toMatchObject({ ...context, phase: "files_saved", applied: [0] });
      await settleSharedIndexMutationBarrier({
        projectRoot: root, outcome: "index_succeeded_align", generationId: "gen-" + context.releaseId
      });
      await batch.commit();
      await batch.rollback();
      expect(await recovery.listOpenRecoveryJournals(root)).toEqual([]);
      expect(await readFile(author, "utf8")).toBe(text);
      expect(await preparePendingJoins(root, await snapshot())).toBeUndefined();
    });
  });

  it.each([
    pending.replace("source: formal", "source: candidate"),
    pending.replace("orders.customer_id = customers.id", "orders.x = other.id"),
    pending.replace("source: formal", "source: formal, untrusted: true"),
    pending.replace("to: customers", "to: channels").replace("orders.customer_id = customers.id", "channels.id = orders.channel_id"),
    pending.replace("joins:\n", "joins: &shared\n"),
    pending.replace("customers:\n", "customers: [\n"),
    pending.split("  customers:\n")[0],
    pending.replace("name: customer_id", "name: deleted"),
    pending.replace("name: id", "name: deleted"),
    pending.replace("name: id", "name: id, visibility: hidden"),
    pending.replace("type: number, pk", "type: string, pk")
  ])("rejects malformed or ambiguous changes before any write %#", async invalid => {
    await writeFile(author, invalid);
    await expect(preparePendingJoins(root, await snapshot())).rejects.toMatchObject({ code: "INVALID_PENDING_JOIN" });
    expect(await readFile(author, "utf8")).toBe(invalid);
    expect(await readFile(sibling, "utf8")).toBe(pending);
    expect(await recovery.listOpenRecoveryJournals(root)).toEqual([]);
  });

  it("rechecks an unchanged referenced schema after preview and before writing", async () => {
    const [source, target] = pending.split("  customers:\n");
    const other = author.replace("sales.yaml", "dim.yaml");
    await writeFile(author, source);
    await writeFile(other, "tables:\n  customers:\n" + target.replace("sales.customers", "dim.customers"));
    const state = await snapshot();
    const batch = await preparePendingJoins(root, {
      ...state, changes: state.changes.filter(c => c.logicalPath === rel)
    }, context);
    expect(batch).toBeDefined();
    await rm(other);
    await inWindow(async () => {
      await expect(batch!.promote()).rejects.toMatchObject({ code: "PUBLISH_CONTENT_VERSION_CHANGED" });
      await batch!.rollback();
      expect(await readFile(author, "utf8")).toBe(source);
      expect(await recovery.listOpenRecoveryJournals(root)).toEqual([]);
    });
  });

  it("rejects ambiguous references or incomplete inventory", async () => {
    await expect(preparePendingJoins(root, { ...await snapshot(), complete: false }))
      .rejects.toMatchObject({ code: "PUBLISH_CONTENT_VERSION_CHANGED" });
    await writeFile(author.replace("sales.yaml", "dim.yaml"), "tables:\n  CUSTOMERS:\n    columns: []\n");
    await expect(preparePendingJoins(root, await snapshot())).rejects.toMatchObject({ code: "INVALID_PENDING_JOIN" });
    expect(await readFile(author, "utf8")).toBe(pending);
    expect(await recovery.listOpenRecoveryJournals(root)).toEqual([]);
  });

  it("requires a live manual publish window and drained admission", async () => {
    const batch = await plan();
    await expect(batch.promote()).rejects.toThrow();
    await withPublishCoordinator("manual_reindex", async () => {
      await expect(batch.promote()).rejects.toThrow();
      await batch.rollback();
    }, { projectRoot: root });
    expect(await readFile(author, "utf8")).toBe(pending);
    expect(await recovery.listOpenRecoveryJournals(root)).toEqual([]);
  });

  it("rejects changed bytes before promotion without overwriting an intervening edit", async () => {
    const batch = await plan();
    await writeFile(author, pending + "# edit\n");
    await inWindow(async () => {
      await expect(batch.promote()).rejects.toMatchObject({ code: "PUBLISH_CONTENT_VERSION_CHANGED" });
      await batch.rollback();
    });
    expect(await readFile(author, "utf8")).toBe(pending + "# edit\n");
    expect(await recovery.listOpenRecoveryJournals(root)).toEqual([]);
  });

  it("refuses an unsafe sibling before writing the author manifest", async () => {
    const batch = await plan();
    await rm(sibling);
    await symlink(author, sibling);
    await inWindow(async () => {
      await expect(batch.promote()).rejects.toMatchObject({ code: "INVALID_PENDING_JOIN" });
      await batch.rollback();
    });
    expect(await readFile(author, "utf8")).toBe(pending);
  });

  it("restores a partial write even when the first applied marker failed", async () => {
    const second = author.replace("/retail/", "/retail2/");
    await mkdir(path.dirname(second), { recursive: true });
    await writeFile(second, pending);
    await inWindow(async () => {
      const batch = await plan();
      expect(batch.targets).toHaveLength(2);
      vi.spyOn(recovery, "markRecoveryEntryApplied").mockRejectedValueOnce(new Error("marker failure"));
      await expect(batch.promote()).rejects.toThrow("marker failure");
      expect(await readFile(author, "utf8")).not.toBe(pending);
      await batch.rollback();
      expect(await readFile(second, "utf8")).toBe(pending);
      expect(await readFile(author, "utf8")).toBe(pending);
      expect(await readFile(sibling, "utf8")).toBe(pending);
      expect(await recovery.listOpenRecoveryJournals(root)).toEqual([]);
    });
  });

  it.each(["config", "."])("restores both surfaces after a known index failure, root %s", async layout => {
    vi.stubEnv("LUCY_CONTENT_ROOT", layout);
    await inWindow(async () => {
      const batch = await plan();
      await batch.promote();
      expect(await readFile(sibling, "utf8")).not.toBe(pending);
      await batch.rollback();
      await batch.rollback();
      expect(await readFile(author, "utf8")).toBe(pending);
      expect(await readFile(sibling, "utf8")).toBe(pending);
      expect(await recovery.listOpenRecoveryJournals(root)).toEqual([]);
    });
  });

  it.each(["author", "sibling"])("retains third-party %s edits and closes writes on conflict", async location => {
    await inWindow(async () => {
      const batch = await plan();
      await batch.promote();
      const file = location === "author" ? author : sibling;
      await writeFile(file, "# concurrent edit\n");
      await expect(batch.rollback()).rejects.toMatchObject({ code: "semantic_recovery_required" });
      expect(await readFile(file, "utf8")).toBe("# concurrent edit\n");
      expect(await recovery.isRecoveryRequired(root)).toBe(true);
      expect(await recovery.listOpenRecoveryJournals(root)).toMatchObject([{ status: "recovery_required" }]);
    });
  });

  it("closes admission if restoring the journal fails", async () => {
    await inWindow(async () => {
      const batch = await plan();
      await batch.promote();
      vi.spyOn(recovery, "restoreRecoveryJournal").mockRejectedValueOnce(new Error("restore I/O"));
      await expect(batch.rollback()).rejects.toMatchObject({ code: "semantic_recovery_required" });
      expect(recovery.isSemanticRecoveryAdmissionLatched()).toBe(true);
      expect(await recovery.listOpenRecoveryJournals(root)).toMatchObject([{ status: "recovery_required" }]);
    });
  });

  it("never rolls back activated bytes if the terminal journal cannot be sealed", async () => {
    await inWindow(async () => {
      const batch = await plan();
      await batch.promote();
      const activated = await readFile(author, "utf8");
      await settleSharedIndexMutationBarrier({
        projectRoot: root, outcome: "index_succeeded_align", generationId: "gen-" + context.releaseId
      });
      vi.spyOn(recovery, "completeRecoveryJournal").mockResolvedValueOnce(null);
      vi.spyOn(recovery, "markRecoveryJournalBlocked").mockRejectedValueOnce(new Error("storage unavailable"));
      await expect(batch.commit()).rejects.toMatchObject({ code: "semantic_recovery_required" });
      await expect(batch.rollback()).rejects.toThrow();
      expect(recovery.isSemanticRecoveryAdmissionLatched()).toBe(true);
      expect(await readFile(author, "utf8")).toBe(activated);
      expect(await readFile(sibling, "utf8")).toBe(activated);
    });
  });
});
