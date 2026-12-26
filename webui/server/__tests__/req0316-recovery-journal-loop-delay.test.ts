import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  loadRecoveryRuntime,
  recordCommittedAccessWrite,
  resetRecoveryRuntimeForTests,
  recoveryLedger
} from "../admin/row-policy-recovery-runtime.js";

const tempDirs: string[] = [];

afterEach(async () => {
  resetRecoveryRuntimeForTests();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});

async function measureLoopDelay(work: () => Promise<void>): Promise<number> {
  let maxDelayMs = 0;
  let last = performance.now();
  const timer = setInterval(() => {
    const now = performance.now();
    maxDelayMs = Math.max(maxDelayMs, now - last - 10);
    last = now;
  }, 10);
  try {
    await work();
    await new Promise<void>((resolve) => setImmediate(resolve));
    await new Promise<void>((resolve) => setTimeout(resolve, 20));
  } finally {
    clearInterval(timer);
  }
  return maxDelayMs;
}

function largeRecoveryJournal(entryCount: number, roleCount: number): string {
  const roles: Record<string, unknown> = {};
  for (let i = 0; i < roleCount; i += 1) {
    const id = String(i).padStart(3, "0");
    roles[`uat_role_${id}`] = {
      description: `REQ-0316 bulk row policy fixture ${id}`,
      permission_model_version: 2,
      allow: {
        connections: ["sqlite-demo"],
        tools: ["data_catalog_list", "data_query_run"],
        tableSelectors: [{
          connection: "sqlite-demo",
          schema: "main",
          names: ["orders"],
          row_access: "scoped",
          row_policy: { predicates: [{ field: "region", op: "eq", value: "East" }] }
        }]
      }
    };
  }
  const config = { roles, users: [], defaults: { deny_tools: ["sql_execution"] } };
  const entries = [];
  for (let i = 1; i <= entryCount; i += 1) {
    entries.push({
      seq: i,
      prev_hash: "0".repeat(64),
      entry_hash: "1".repeat(64),
      operation_id: `write-${i}`,
      committed_at: "2026-12-25T00:00:00.000Z",
      op_type: "update_role",
      target_subject: "access",
      canonical_replay_payload: {
        opType: "update_role",
        targetSubject: "access",
        targetState: { config }
      }
    });
  }
  return JSON.stringify({
    window: null,
    ledger: {
      entries,
      latestSeq: entryCount,
      latestHash: "1".repeat(64),
      cutoverFrozen: false,
      seenOperations: entries.map((entry) => [entry.operation_id, "2".repeat(64)])
    },
    checkpoint: null,
    verifiedPlan: null
  });
}

describe("REQ-0316 recovery journal must not stall the event loop", () => {
  it("keeps loop delay under 50ms while loading a multi-megabyte recovery journal", async () => {
    const projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-0316-recovery-"));
    tempDirs.push(projectRoot);
    const filePath = path.join(projectRoot, ".ktx-ui", "row-policy-recovery.json");
    await mkdir(path.dirname(filePath), { recursive: true });
    const raw = largeRecoveryJournal(80, 200);
    expect(raw.length).toBeGreaterThan(4 * 1024 * 1024);
    await writeFile(filePath, raw, "utf8");

    const delayMs = await measureLoopDelay(async () => {
      await loadRecoveryRuntime(projectRoot, { reload: true });
      expect(recoveryLedger().exportState().entries).toHaveLength(80);
    });
    expect(delayMs).toBeLessThan(50);
  });

  it("keeps loop delay under 50ms while persisting a multi-megabyte recovery journal", async () => {
    const projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-0316-recovery-"));
    tempDirs.push(projectRoot);
    const filePath = path.join(projectRoot, ".ktx-ui", "row-policy-recovery.json");
    await mkdir(path.dirname(filePath), { recursive: true });
    const raw = largeRecoveryJournal(80, 200);
    expect(raw.length).toBeGreaterThan(4 * 1024 * 1024);
    await writeFile(filePath, raw, "utf8");
    await loadRecoveryRuntime(projectRoot, { reload: true });

    const delayMs = await measureLoopDelay(async () => {
      await recordCommittedAccessWrite(
        projectRoot,
        { roles: {}, users: [] },
        { changeType: "update_role", targetId: "east_role", idempotencyKey: "delay-write-1" }
      );
    });
    const written = JSON.parse(await readFile(filePath, "utf8")) as { ledger?: { entries?: unknown[] } };
    expect(written.ledger?.entries).toHaveLength(81);
    expect(delayMs).toBeLessThan(50);
  });
});
