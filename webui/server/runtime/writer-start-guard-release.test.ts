/**
 * REQ-0171 D171-02 — writer-start guard convergence across repeated control
 * plane replacements, over a REAL temporary SQLite authority. The data-plane
 * release is a scripted double: the epoch-exact UDS exchange is covered by
 * `access-guard-client.test.ts` / `access-guard-channel.test.ts`.
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createOperationClaimWriter } from "../access-store/wal-operation-claims.js";
import { openControlWriterConnection, type WalConnection } from "../access-store/wal-schema.js";
import { releaseOrphanedGuardsAtWriterStart } from "./split-wal-write-runtime.js";

let dir: string;
let dbPath: string;
const connections: WalConnection[] = [];

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "req0171-d17102-"));
  dbPath = path.join(dir, "access.sqlite");
});

afterEach(async () => {
  for (const connection of connections.splice(0)) connection.close();
  await rm(dir, { recursive: true, force: true });
});

/** One control-plane generation: its own sole-writer connection. */
function startGeneration(): WalConnection {
  const connection = openControlWriterConnection(dbPath);
  connections.push(connection);
  return connection;
}

function exitGeneration(connection: WalConnection): void {
  connection.close();
}

function claimWithPendingGuard(connection: WalConnection, operationId: string, writerGeneration: number): void {
  expect(createOperationClaimWriter(connection).claim({ operationId, actor: "admin-a", requestDigest: "sha256:aa" }))
    .toEqual({ status: "claimed" });
  connection.db.prepare(
    `INSERT INTO revocation_guards (operation_id, writer_generation, state, guard, installed_at)
     VALUES (?, ?, 'pending', '{}', ?)`
  ).run(operationId, writerGeneration, new Date().toISOString());
}

function guardRow(connection: WalConnection, operationId: string) {
  return connection.db.prepare("SELECT state, resolved_at FROM revocation_guards WHERE operation_id = ?")
    .get(operationId) as { state: string; resolved_at: string | null };
}

describe("releaseOrphanedGuardsAtWriterStart — REQ-0171 D171-02", () => {
  it("sweeps before returning, so the new writer can claim right after", async () => {
    const first = startGeneration();
    claimWithPendingGuard(first, "op-1", 1);
    exitGeneration(first);

    const second = startGeneration();
    const claims = createOperationClaimWriter(second);
    const releaseUncommitted = vi.fn().mockResolvedValue(undefined);
    const done = releaseOrphanedGuardsAtWriterStart(claims, { releaseUncommitted }, { intervalMs: 0 });
    expect(guardRow(second, "op-1").state).toBe("not_committed");
    expect(claims.claim({ operationId: "op-2", actor: "admin-a", requestDigest: "sha256:bb" })).toEqual({ status: "claimed" });

    await expect(done).resolves.toEqual({ owed: 1, confirmed: 1 });
    expect(releaseUncommitted).toHaveBeenCalledWith({ operationId: "op-1", writerGeneration: 1 });
    expect(guardRow(second, "op-1").resolved_at).toBeTruthy();
  });

  it("re-sends the release after a second replacement that never got a confirmation", async () => {
    const first = startGeneration();
    claimWithPendingGuard(first, "op-1", 1);
    exitGeneration(first);

    // Generation 2 sweeps, but the data plane refuses every release before it exits.
    const second = startGeneration();
    const refused = vi.fn().mockRejectedValue(new Error("access_guard_release_unconfirmed"));
    await expect(releaseOrphanedGuardsAtWriterStart(createOperationClaimWriter(second), { releaseUncommitted: refused },
      { attempts: 2, intervalMs: 0 })).resolves.toEqual({ owed: 1, confirmed: 0 });
    expect(guardRow(second, "op-1")).toEqual({ state: "not_committed", resolved_at: null });
    exitGeneration(second);

    // Generation 3: the claim row is no longer `claimed`, yet the release is still owed and re-sent.
    const third = startGeneration();
    const accepted = vi.fn().mockResolvedValue(undefined);
    await expect(releaseOrphanedGuardsAtWriterStart(createOperationClaimWriter(third), { releaseUncommitted: accepted },
      { intervalMs: 0 })).resolves.toEqual({ owed: 1, confirmed: 1 });
    expect(accepted).toHaveBeenCalledWith({ operationId: "op-1", writerGeneration: 1 });
    expect(guardRow(third, "op-1").resolved_at).toBeTruthy();
    exitGeneration(third);

    // Generation 4 has nothing left to send.
    const fourth = startGeneration();
    const idle = vi.fn();
    await expect(releaseOrphanedGuardsAtWriterStart(createOperationClaimWriter(fourth), { releaseUncommitted: idle }))
      .resolves.toEqual({ owed: 0, confirmed: 0 });
    expect(idle).not.toHaveBeenCalled();
  });
});
