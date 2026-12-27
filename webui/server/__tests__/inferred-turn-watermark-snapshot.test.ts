import Database from "better-sqlite3";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

/**
 * Adapted from 84becc34 onto lucy P1-50 contracts:
 * watermark is the read-snapshot ceilingId as a decimal string (not a separate watermark_id column).
 */

async function isolateAuditDb(): Promise<{ root: string; auditDb: string }> {
  const root = await mkdtemp(path.join(os.tmpdir(), "lucy-watermark-"));
  const auditDb = path.join(root, "audit.sqlite");
  await writeFile(path.join(root, "ktx.yaml"), "connections: {}\n");
  process.env.KTX_PROJECT_ROOT = root;
  process.env.LUCY_CONTENT_ROOT = ".";
  process.env.LUCY_AUDIT_DB = auditDb;
  return { root, auditDb };
}

afterEach(async () => {
  const { closeAuditDb } = await import("../proxy/audit.js");
  await closeAuditDb();
  const root = process.env.KTX_PROJECT_ROOT;
  delete process.env.LUCY_AUDIT_DB;
  delete process.env.KTX_PROJECT_ROOT;
  delete process.env.LUCY_CONTENT_ROOT;
  if (root) await rm(root, { recursive: true, force: true });
});

async function logCall(userId: string, requestId: string, ts: string): Promise<void> {
  const { writeLog } = await import("../proxy/audit.js");
  await writeLog({
    ts,
    userId,
    tool: "lucy_query",
    outcome: "ok",
    durationMs: 1,
    requestId
  });
}

describe("inferred rebuild watermark (P1-50 id string)", () => {
  it("does not treat a call inserted during rebuild as already covered", async () => {
    const { auditDb } = await isolateAuditDb();
    const { rebuildInferredTurns, closeAuditDb } = await import("../proxy/audit.js");
    const { createInferredTurnMaintainer } = await import("../admin/inferred-turn-maintainer.js");
    await logCall("race-user", "initial", new Date(Date.now() - 3_600_000).toISOString());
    const pending = rebuildInferredTurns("race-user");
    await new Promise<void>((resolve, reject) => {
      setImmediate(() => {
        logCall("race-user", "during-rebuild", new Date(Date.now() - 60_000).toISOString()).then(
          () => resolve(),
          reject
        );
      });
    });
    await pending;
    await closeAuditDb();

    const db = new Database(auditDb);
    try {
      const state = db
        .prepare(`SELECT watermark FROM inferred_rebuild_state WHERE user_id = ?`)
        .get("race-user") as { watermark: string };
      const linked = db
        .prepare(`SELECT COALESCE(MAX(access_log_id), 0) AS id FROM inferred_turn_access_logs`)
        .get() as { id: number };
      expect(/^\d+$/.test(state.watermark)).toBe(true);
      expect(Number(state.watermark)).toBe(linked.id);

      const rebuilt: string[] = [];
      const maintainer = createInferredTurnMaintainer({
        getDb: async () => db,
        rebuild: async (userId) => {
          rebuilt.push(userId);
          await rebuildInferredTurns(userId);
        }
      });
      await maintainer.catchUp();
      const links = db.prepare(`SELECT COUNT(*) AS n FROM inferred_turn_access_logs`).get() as { n: number };
      const rows = db.prepare(`SELECT COUNT(*) AS n FROM access_log`).get() as { n: number };
      expect(rows.n).toBe(2);
      expect(links.n).toBe(2);
      if (linked.id < 2) expect(rebuilt).toContain("race-user");
    } finally {
      db.close();
      await closeAuditDb();
    }
  });

  it("rebuilds a same-timestamp call and a delayed older-timestamp call, and skips a user with no new id", async () => {
    await isolateAuditDb();
    const { rebuildInferredTurns } = await import("../proxy/audit.js");
    const { createInferredTurnMaintainer } = await import("../admin/inferred-turn-maintainer.js");
    const sameTs = new Date(Date.now() - 3_600_000).toISOString();
    const olderTs = new Date(Date.now() - 7_200_000).toISOString();
    const newerTs = new Date(Date.now() - 30 * 60_000).toISOString();
    await logCall("same-ts", "first", sameTs);
    await logCall("quiet", "only", sameTs);
    await logCall("delayed", "first", newerTs);
    await rebuildInferredTurns("same-ts");
    await rebuildInferredTurns("quiet");
    await rebuildInferredTurns("delayed");
    await logCall("same-ts", "second-same-ts", sameTs);
    await logCall("delayed", "backdated", olderTs);

    const db = new Database(process.env.LUCY_AUDIT_DB!);
    try {
      const rebuilt: string[] = [];
      const maintainer = createInferredTurnMaintainer({
        getDb: async () => db,
        rebuild: async (userId) => {
          rebuilt.push(userId);
        }
      });
      await maintainer.catchUp();
      expect(rebuilt).toContain("same-ts");
      expect(rebuilt).toContain("delayed");
      expect(rebuilt).not.toContain("quiet");
    } finally {
      db.close();
    }
  });
});
