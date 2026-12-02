/**
 * REQ-0171 T05c — data-plane cold-start helper contract tests.
 *
 * Injects a fake cold-proof provider (AccessDataPlaneReader), a fake
 * activator and real-but-ephemeral HTTP servers. Asserts:
 *   - strong order: proof → activate → build → listen
 *   - no readiness before the proof resolves
 *   - every reject class (unavailable / recovery-required / pending-class
 *     status / activation failure / build failure / listen failure)
 *   - close semantics: server released, reader closed exactly once
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it, vi } from "vitest";

import type { AccessColdProof, AccessColdSnapshot, AccessDataPlaneReader } from "../access-store/types.js";
import {
  MCP_PROXY_START_CODES,
  McpProxyStartError,
  startMcpProxyDataPlane,
  type BuiltProxy
} from "../runtime/mcp-proxy-start.js";

function makeSnapshot(overrides: Partial<AccessColdSnapshot> = {}): AccessColdSnapshot {
  return {
    config: { users: [] },
    raw: "users: []\n",
    version: "1700000000000-deadbeef",
    mtimeMs: 1_700_000_000_000,
    revokedTokens: [
      { tokenHash: "sha256:revoked", revokedAt: "2026-12-02T00:00:00.000Z", reason: "test" }
    ],
    guards: [],
    recovery: { required: false },
    authority: {
      accessYamlPath: "/tmp/access.yaml",
      auditDbPath: "/tmp/audit.sqlite",
      revokedTokenCount: 1,
      guardCount: 0,
      loadedAtMs: 1_700_000_000_001
    },
    ...overrides
  };
}

function makeReader(proof: Promise<AccessColdProof> | AccessColdProof) {
  const proofPromise = Promise.resolve(proof);
  const reader: AccessDataPlaneReader & { closedCount: number } = {
    closedCount: 0,
    loadColdProof: () => proofPromise,
    isTokenRevoked: async () => ({ ok: true, value: false }),
    readGuardState: async () => null,
    async close() {
      reader.closedCount += 1;
    }
  };
  return reader;
}

function makeBuild(events: string[], server?: Server) {
  const built: BuiltProxy = { server: server ?? createServer(), host: "127.0.0.1", port: 0 };
  built.server.once("listening", () => events.push("listen"));
  return {
    built,
    buildProxy: vi.fn(() => {
      events.push("build");
      return built;
    })
  };
}

describe("startMcpProxyDataPlane", () => {
  it("activates the confirmed snapshot before building and binding, in strong order", async () => {
    const events: string[] = [];
    const snapshot = makeSnapshot();
    const reader = makeReader({ status: "ok", snapshot });
    reader.loadColdProof = () => {
      events.push("proof");
      return Promise.resolve({ status: "ok", snapshot });
    };
    const { buildProxy } = makeBuild(events);
    const activateConfirmedPolicy = vi.fn(() => {
      events.push("activate");
    });

    const handle = await startMcpProxyDataPlane({ reader, activateConfirmedPolicy, buildProxy });

    expect(events).toEqual(["proof", "activate", "build", "listen"]);
    expect(activateConfirmedPolicy).toHaveBeenCalledTimes(1);
    expect(activateConfirmedPolicy).toHaveBeenCalledWith(snapshot);
    expect(handle.host).toBe("127.0.0.1");
    expect(handle.server.listening).toBe(true);
    const bound = handle.server.address() as AddressInfo;
    expect(bound.port).toBeGreaterThan(0);
    await handle.close();
  });

  it("exposes no readiness before the cold proof resolves", async () => {
    const events: string[] = [];
    let resolveProof!: (proof: AccessColdProof) => void;
    const pending = new Promise<AccessColdProof>((res) => {
      resolveProof = res;
    });
    const reader = makeReader(pending);
    const { buildProxy } = makeBuild(events);
    const activateConfirmedPolicy = vi.fn();

    const startPromise = startMcpProxyDataPlane({ reader, activateConfirmedPolicy, buildProxy });
    let settled = false;
    void startPromise.then(
      () => { settled = true; },
      () => { settled = true; }
    );

    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    expect(settled).toBe(false);
    expect(activateConfirmedPolicy).not.toHaveBeenCalled();
    expect(buildProxy).not.toHaveBeenCalled();
    expect(events).toEqual([]);

    resolveProof({ status: "ok", snapshot: makeSnapshot() });
    const handle = await startPromise;
    expect(events).toEqual(["build", "listen"]);
    await handle.close();
  });

  it("rejects an unresolved authority (unavailable) without activating or binding", async () => {
    const reader = makeReader({ status: "unavailable", stage: "audit_db", reason: "db corrupt" });
    const { buildProxy } = makeBuild([]);
    const activateConfirmedPolicy = vi.fn();

    const err = await startMcpProxyDataPlane({ reader, activateConfirmedPolicy, buildProxy })
      .then(() => null, (e: unknown) => e);

    expect(err).toBeInstanceOf(McpProxyStartError);
    expect(err).toMatchObject({
      stage: "cold_proof",
      code: MCP_PROXY_START_CODES.authorityUnavailable
    });
    expect(String((err as Error).message)).toContain("audit_db");
    expect(String((err as Error).message)).not.toContain("db corrupt");
    expect(activateConfirmedPolicy).not.toHaveBeenCalled();
    expect(buildProxy).not.toHaveBeenCalled();
    expect(reader.closedCount).toBe(1);
  });

  it("rejects any non-ok pending-class proof status defensively", async () => {
    const weird = { status: "pending", stage: "access_yaml", reason: "sync in flight" } as unknown as AccessColdProof;
    const reader = makeReader(weird);
    const activateConfirmedPolicy = vi.fn();

    const err = await startMcpProxyDataPlane({
      reader,
      activateConfirmedPolicy,
      buildProxy: () => {
        throw new Error("must not build");
      }
    }).then(() => null, (e: unknown) => e);

    expect(err).toBeInstanceOf(McpProxyStartError);
    expect(err).toMatchObject({ stage: "cold_proof", code: MCP_PROXY_START_CODES.authorityUnavailable });
    expect(activateConfirmedPolicy).not.toHaveBeenCalled();
    expect(reader.closedCount).toBe(1);
  });

  it("rejects when the proof itself throws", async () => {
    const reader = makeReader(Promise.reject(new Error("io failure")));
    const activateConfirmedPolicy = vi.fn();
    const { buildProxy } = makeBuild([]);

    const err = await startMcpProxyDataPlane({ reader, activateConfirmedPolicy, buildProxy })
      .then(() => null, (e: unknown) => e);

    expect(err).toBeInstanceOf(McpProxyStartError);
    expect(err).toMatchObject({ stage: "cold_proof", code: MCP_PROXY_START_CODES.authorityUnavailable });
    expect((err as Error & { cause?: unknown }).cause).toBeInstanceOf(Error);
    expect(activateConfirmedPolicy).not.toHaveBeenCalled();
    expect(buildProxy).not.toHaveBeenCalled();
    expect(reader.closedCount).toBe(1);
  });

  it("rejects a snapshot whose recovery is required (marker or pending intent)", async () => {
    const snapshot = makeSnapshot({
      recovery: { required: true, reason: "unterminated write intent", operationId: "op-9" }
    });
    const reader = makeReader({ status: "ok", snapshot });
    const { buildProxy } = makeBuild([]);
    const activateConfirmedPolicy = vi.fn();

    const err = await startMcpProxyDataPlane({ reader, activateConfirmedPolicy, buildProxy })
      .then(() => null, (e: unknown) => e);

    expect(err).toBeInstanceOf(McpProxyStartError);
    expect(err).toMatchObject({ stage: "recovery", code: MCP_PROXY_START_CODES.recoveryRequired });
    expect(String((err as Error).message)).not.toContain("op-9");
    expect(activateConfirmedPolicy).not.toHaveBeenCalled();
    expect(buildProxy).not.toHaveBeenCalled();
    expect(reader.closedCount).toBe(1);
  });

  it("requires an explicit recovered state in the proof", async () => {
    const snapshot = { ...makeSnapshot(), recovery: undefined } as unknown as AccessColdSnapshot;
    const reader = makeReader({ status: "ok", snapshot });
    const { buildProxy } = makeBuild([]);
    const activateConfirmedPolicy = vi.fn();
    await expect(startMcpProxyDataPlane({ reader, activateConfirmedPolicy, buildProxy }))
      .rejects.toMatchObject({ stage: "recovery", code: MCP_PROXY_START_CODES.recoveryRequired });
    expect(activateConfirmedPolicy).not.toHaveBeenCalled();
    expect(buildProxy).not.toHaveBeenCalled();
    expect(reader.closedCount).toBe(1);
  });

  it("rejects when activation fails and never builds the server", async () => {
    const cause = new Error("guard replay failed");
    const reader = makeReader({ status: "ok", snapshot: makeSnapshot() });
    const events: string[] = [];
    const { buildProxy } = makeBuild(events);

    const err = await startMcpProxyDataPlane({
      reader,
      activateConfirmedPolicy: () => {
        throw cause;
      },
      buildProxy
    }).then(() => null, (e: unknown) => e);

    expect(err).toBeInstanceOf(McpProxyStartError);
    expect(err).toMatchObject({ stage: "activation", code: MCP_PROXY_START_CODES.activationFailed });
    expect((err as Error & { cause?: unknown }).cause).toBe(cause);
    expect(buildProxy).not.toHaveBeenCalled();
    expect(events).toEqual([]);
    expect(reader.closedCount).toBe(1);
  });

  it("rejects when buildProxy throws after activation", async () => {
    const cause = new Error("assembly failed");
    const reader = makeReader({ status: "ok", snapshot: makeSnapshot() });
    const activateConfirmedPolicy = vi.fn();

    const err = await startMcpProxyDataPlane({
      reader,
      activateConfirmedPolicy,
      buildProxy: () => {
        throw cause;
      }
    }).then(() => null, (e: unknown) => e);

    expect(err).toBeInstanceOf(McpProxyStartError);
    expect(err).toMatchObject({ stage: "build", code: MCP_PROXY_START_CODES.buildFailed });
    expect((err as Error & { cause?: unknown }).cause).toBe(cause);
    expect(activateConfirmedPolicy).toHaveBeenCalledTimes(1);
    expect(reader.closedCount).toBe(1);
  });

  it("rejects when bind fails (port already in use) and releases everything", async () => {
    const occupant = createServer();
    await new Promise<void>((resolve, reject) => {
      occupant.once("error", reject);
      occupant.listen(0, "127.0.0.1", resolve);
    });
    try {
      const occupiedPort = (occupant.address() as AddressInfo).port;
      const events: string[] = [];
      const failingServer = createServer();
      const { buildProxy } = makeBuild(events, failingServer);
      const reader = makeReader({ status: "ok", snapshot: makeSnapshot() });

      const err = await startMcpProxyDataPlane({
        reader,
        activateConfirmedPolicy: () => {
          events.push("activate");
        },
        buildProxy: () => ({ ...buildProxy(), port: occupiedPort })
      }).then(() => null, (e: unknown) => e);

      expect(err).toBeInstanceOf(McpProxyStartError);
      expect(err).toMatchObject({ stage: "listen", code: MCP_PROXY_START_CODES.listenFailed });
      expect((err as Error & { cause?: NodeJS.ErrnoException }).cause?.code).toBe("EADDRINUSE");
      expect(events).toEqual(["activate", "build"]);
      expect(failingServer.listening).toBe(false);
      expect(reader.closedCount).toBe(1);
    } finally {
      await new Promise<void>((resolve) => occupant.close(() => resolve()));
    }
  });

  it("close() releases the server and closes the reader exactly once, idempotently", async () => {
    const reader = makeReader({ status: "ok", snapshot: makeSnapshot() });
    const { built, buildProxy } = makeBuild([]);
    const handle = await startMcpProxyDataPlane({
      reader,
      activateConfirmedPolicy: () => {},
      buildProxy
    });

    expect(built.server.listening).toBe(true);
    await Promise.all([handle.close(), handle.close()]);
    expect(built.server.listening).toBe(false);
    expect(built.server.address()).toBeNull();
    expect(reader.closedCount).toBe(1);

    await handle.close();
    await handle.close();
    expect(reader.closedCount).toBe(1);
  });

  it("releases the authority exactly once when the binding closes externally", async () => {
    const reader = makeReader({ status: "ok", snapshot: makeSnapshot() });
    const { buildProxy } = makeBuild([]);
    const handle = await startMcpProxyDataPlane({ reader, activateConfirmedPolicy: () => {}, buildProxy });
    await new Promise<void>((resolve) => handle.server.close(() => resolve()));
    await handle.close();
    expect(reader.closedCount).toBe(1);
  });
});
