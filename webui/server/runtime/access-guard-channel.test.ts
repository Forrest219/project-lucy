import { chmod, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createUdsIpcClient, createUdsIpcServer } from "../ipc/uds-provider.js";
import { awaitDataPlaneGuardActive } from "./access-guard-ack.js";
import { ACCESS_POLICY_CONFIRM_CURRENT, confirmCurrentWalPolicy } from "./access-guard-client.js";
import {
  ACCESS_GUARD_INSTALL, ACCESS_GUARD_PROCESS, ACCESS_GUARD_RELEASE, ACCESS_GUARD_CUTOFF, createAccessGuardHandlers,
  narrowingGuardDigest
} from "./access-guard-channel.js";
import {
  admissionAgainstGuard, activeNarrowingGuards, GUARD_SCHEMA_VERSION,
  resetAuthorizationWriteLivenessForTests, type NarrowingGuard
} from "./authorization-write-liveness.js";

const dataPlaneEpoch = "proxy-fixture";
type GuardOptions = Parameters<typeof createAccessGuardHandlers>[0];
type DurableState = Awaited<ReturnType<GuardOptions["readDurableState"]>>;

function guard(operationId: string, writerGeneration = 7): NarrowingGuard {
  return {
    operationId, writerGeneration, schemaVersion: GUARD_SCHEMA_VERSION, versionRef: "before", policyRef: "after",
    affected: [], effect: "revoke", revokedSubjects: ["affected"]
  };
}

async function withPeer(
  options: Pick<GuardOptions, "readDurableState" | "canReleaseCommitted" | "hasActivatedPolicy">,
  run: (client: ReturnType<typeof createUdsIpcClient>) => Promise<void>,
  handlers?: Parameters<typeof createUdsIpcServer>[0]["handlers"]
) {
  const dir = await mkdtemp("/tmp/lucy-guard-");
  await chmod(dir, 0o700);
  const socketPath = join(dir, "proxy.sock");
  try {
    const server = await createUdsIpcServer({
      socketPath, handlers: { ...createAccessGuardHandlers({ dataPlaneEpoch, ...options }), ...handlers }
    });
    try {
      await run(createUdsIpcClient({ socketPath }));
    } finally {
      await server.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

afterEach(resetAuthorizationWriteLivenessForTests);

describe("access guard channel over Unix Domain Socket", () => {
  it("confirms a cold WAL receipt only for the exact listening process and version", async () => {
    const expected = { operationId: "migration-1", rev: 1, version: "wal-1-digest" };
    const handler = vi.fn((_payload: unknown) => ({ status: "active", ...expected, dataPlaneEpoch }));
    await withPeer({ readDurableState: async () => null, canReleaseCommitted: () => false }, async (client) => {
      const signal = new AbortController().signal;
      await expect(confirmCurrentWalPolicy(client, expected, signal)).resolves.toBe(true);
      expect(handler.mock.calls[0]?.[0]).toEqual({ ...expected, dataPlaneEpoch });
      handler.mockReturnValueOnce({ status: "active", ...expected, dataPlaneEpoch: "retired" });
      await expect(confirmCurrentWalPolicy(client, expected, signal)).resolves.toBe(false);
      await expect(confirmCurrentWalPolicy(client, { ...expected, version: "old" }, signal)).resolves.toBe(false);
      await expect(confirmCurrentWalPolicy(client, expected, AbortSignal.abort())).resolves.toBe(false);
      expect(handler).toHaveBeenCalledTimes(3);
    }, { [ACCESS_POLICY_CONFIRM_CURRENT]: handler });
  });
  it("activates an exact durable guard with process correlation while allowing unrelated Agents", async () => {
    const expected = guard("guard-1");
    const readDurableState = vi.fn(async (): Promise<DurableState> => ({ state: "pending", guard: expected }));
    const canReleaseCommitted = vi.fn(() => false);
    await withPeer({ readDurableState, canReleaseCommitted }, async (client) => {
      await expect(client.call(ACCESS_GUARD_PROCESS)).resolves.toEqual({ dataPlaneEpoch });
      const request = { dataPlaneEpoch, guard: expected };
      await expect(client.call(ACCESS_GUARD_INSTALL, { ...request, dataPlaneEpoch: "retired" })).rejects.toMatchObject({
        code: "ACCESS_GUARD_SYNC_UNAVAILABLE"
      });
      await expect(client.call(ACCESS_GUARD_INSTALL, { ...request, guard: { ...expected, revokedSubjects: ["other"] } }))
        .rejects.toMatchObject({ code: "ACCESS_GUARD_SYNC_UNAVAILABLE" });
      expect(activeNarrowingGuards()).toEqual([]);
      for (let attempt = 0; attempt < 2; attempt += 1) {
        await expect(client.call(ACCESS_GUARD_INSTALL, request)).resolves.toEqual({
          status: "installed", dataPlaneEpoch, operationId: expected.operationId, writerGeneration: expected.writerGeneration
        });
        expect(activeNarrowingGuards()).toHaveLength(1);
      }
      await expect(awaitDataPlaneGuardActive({ client, dataPlaneEpoch, guard: expected }))
        .resolves.toEqual({ status: "active", mode: "installed" });
      const [active] = activeNarrowingGuards();
      expect(admissionAgainstGuard(active, "affected", "", [])).toBe("revoke");
      expect(admissionAgainstGuard(active, "unrelated", "", [])).toBe("allow");
      expect(canReleaseCommitted).not.toHaveBeenCalled();
    });
  });

  it("D171-05: installs a wide guard beyond the IPC request limit by identity and digest only", async () => {
    const affected = Array.from({ length: 5_600 }, (_, index) => ({
      subjectId: `agent-${index % 40}`, tool: "lucy_query",
      sourceKey: `conn.schema.table_with_a_long_name_${index}`, rowGrantRef: `row-${index}`
    }));
    const wide: NarrowingGuard = { ...guard("guard-wide"), affected };
    expect(JSON.stringify(wide).length).toBeGreaterThan(128 * 1024);
    const readDurableState = vi.fn(async (): Promise<DurableState> => ({ state: "pending", guard: wide }));
    await withPeer({ readDurableState, canReleaseCommitted: () => false }, async (client) => {
      await expect(awaitDataPlaneGuardActive({ client, dataPlaneEpoch, guard: wide, legacyAuditId: 9 }))
        .resolves.toEqual({ status: "active", mode: "installed" });
      expect(readDurableState).toHaveBeenCalledWith({
        operationId: wide.operationId, writerGeneration: wide.writerGeneration, legacyAuditId: 9
      });
      expect(activeNarrowingGuards()).toEqual([wide]);
    });
  });

  it("D171-05: rejects a digest or identity that does not match the durable guard", async () => {
    const expected = guard("guard-1");
    const readDurableState = vi.fn(async (): Promise<DurableState> => ({ state: "pending", guard: expected }));
    await withPeer({ readDurableState, canReleaseCommitted: () => false }, async (client) => {
      const ref = { operationId: expected.operationId, writerGeneration: expected.writerGeneration };
      const tampered = narrowingGuardDigest({ ...expected, revokedSubjects: ["other"] });
      for (const request of [
        { guardRef: ref, guardDigest: tampered },
        { guardRef: { ...ref, writerGeneration: 8 }, guardDigest: narrowingGuardDigest(expected) },
        { guardRef: ref, guardDigest: "not-a-digest" },
        { guardRef: ref }
      ]) {
        await expect(client.call(ACCESS_GUARD_INSTALL, { dataPlaneEpoch, ...request }))
          .rejects.toMatchObject({ code: "ACCESS_GUARD_SYNC_UNAVAILABLE" });
      }
      expect(activeNarrowingGuards()).toEqual([]);
    });
  });

  it("releases only the exact operation after a durable outcome and retains other guards", async () => {
    const first = guard("guard-1");
    const other = guard("guard-2");
    const authority = new Map<string, DurableState>([
      [first.operationId, { state: "pending", guard: first }],
      [other.operationId, { state: "pending", guard: other }]
    ]);
    const readDurableState: GuardOptions["readDurableState"] = async (key) => authority.get(key.operationId) ?? null;
    let drained = false;
    const canReleaseCommitted = vi.fn(() => drained);
    await withPeer({ readDurableState, canReleaseCommitted }, async (client) => {
      await client.call(ACCESS_GUARD_INSTALL, { dataPlaneEpoch, guard: first });
      await client.call(ACCESS_GUARD_INSTALL, { dataPlaneEpoch, guard: other });
      const release = { dataPlaneEpoch, operationId: first.operationId, writerGeneration: first.writerGeneration };
      await expect(client.call(ACCESS_GUARD_RELEASE, release)).rejects.toMatchObject({ code: "ACCESS_GUARD_SYNC_UNAVAILABLE" });
      authority.set(first.operationId, { state: "committed_and_drained", identity: first, policyRev: 10 });
      await expect(client.call(ACCESS_GUARD_RELEASE, release)).rejects.toMatchObject({ code: "ACCESS_GUARD_SYNC_UNAVAILABLE" });
      expect(activeNarrowingGuards()).toHaveLength(2);
      drained = true;
      await expect(client.call(ACCESS_GUARD_RELEASE, { ...release, writerGeneration: 99 }))
        .rejects.toMatchObject({ code: "ACCESS_GUARD_SYNC_UNAVAILABLE" });
      await expect(client.call(ACCESS_GUARD_RELEASE, release)).resolves.toEqual({ status: "released", ...release });
      await expect(client.call(ACCESS_GUARD_RELEASE, release)).resolves.toEqual({ status: "released", ...release });
      await expect(client.call(ACCESS_GUARD_INSTALL, { dataPlaneEpoch, guard: first }))
        .rejects.toMatchObject({ code: "ACCESS_GUARD_SYNC_UNAVAILABLE" });
      expect(activeNarrowingGuards()).toEqual([other]);
      authority.set(other.operationId, { state: "not_committed", identity: other });
      await expect(client.call(ACCESS_GUARD_RELEASE, {
        dataPlaneEpoch, operationId: other.operationId, writerGeneration: other.writerGeneration
      })).resolves.toMatchObject({ status: "released" });
      expect(activeNarrowingGuards()).toEqual([]);
    });
  });

  it("returns a cutoff receipt only after the matching committed policy is active, with the guard still installed", async () => {
    const expected = guard("bounded-cutoff");
    let durable: DurableState = { state: "pending", guard: expected };
    let activeRev = 8;
    await withPeer({ readDurableState: async () => durable, canReleaseCommitted: () => false,
      hasActivatedPolicy: (rev) => activeRev === rev }, async (client) => {
      await client.call(ACCESS_GUARD_INSTALL, { dataPlaneEpoch, guard: expected });
      const cutoff = { dataPlaneEpoch, operationId: expected.operationId, writerGeneration: expected.writerGeneration, policyRev: 8 };
      await expect(client.call(ACCESS_GUARD_CUTOFF, cutoff)).rejects.toMatchObject({ code: "ACCESS_GUARD_SYNC_UNAVAILABLE" });
      durable = { state: "committed_pending_cutoff", guard: expected, policyRev: 8 };
      activeRev = 7;
      await expect(client.call(ACCESS_GUARD_CUTOFF, cutoff)).rejects.toMatchObject({ code: "ACCESS_GUARD_SYNC_UNAVAILABLE" });
      activeRev = 8;
      await expect(client.call(ACCESS_GUARD_CUTOFF, cutoff)).resolves.toMatchObject({ ...cutoff, status: "downstream_cut" });
      expect(activeNarrowingGuards()).toEqual([expected]);
    });
  });

  it("T07: ACCESS_GUARD_CUTOFF drains an affected in-flight stream inside 2s and keeps the guard", async () => {
    const { EventEmitter } = await import("node:events");
    const { beginGuardedRequest, currentAuthorizationSequence, inflightRequestCount } =
      await import("../proxy/authorization-barrier.js");
    const expected = guard("inflight-cutoff");
    const response = Object.assign(new EventEmitter(), {
      destroyed: false,
      headersSent: true,
      writableEnded: false,
      writeHead: vi.fn(),
      write: vi.fn(() => true),
      end: vi.fn(),
      destroy() { response.destroyed = true; }
    });
    let durable: DurableState = { state: "pending", guard: expected };
    try {
      await withPeer({
        readDurableState: async () => durable,
        canReleaseCommitted: () => false,
        hasActivatedPolicy: (rev) => rev === 3
      }, async (client) => {
        await client.call(ACCESS_GUARD_INSTALL, { dataPlaneEpoch, guard: expected });
        // Old stream still open after activation: Step 4 cutoff must prove drain ≤2s.
        const handle = beginGuardedRequest(
          { userId: "affected", tokenHashPrefix: "fixture" },
          response as never,
          currentAuthorizationSequence()
        );
        expect(inflightRequestCount({ agentId: "affected" })).toBe(1);
        durable = { state: "committed_pending_cutoff", guard: expected, policyRev: 3 };
        const started = performance.now();
        const cutoff = {
          dataPlaneEpoch,
          operationId: expected.operationId,
          writerGeneration: expected.writerGeneration,
          policyRev: 3
        };
        await expect(client.call(ACCESS_GUARD_CUTOFF, cutoff))
          .resolves.toMatchObject({ ...cutoff, status: "downstream_cut" });
        expect(performance.now() - started).toBeLessThan(2_000);
        expect(response.destroyed).toBe(true);
        expect(handle.isCurrent()).toBe(false);
        expect(inflightRequestCount({ agentId: "affected" })).toBe(0);
        expect(activeNarrowingGuards()).toEqual([expected]);
      });
    } finally {
      response.emit("close");
    }
  });
});
