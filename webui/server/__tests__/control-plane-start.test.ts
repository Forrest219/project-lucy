import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * REQ-0171 T05b — control-plane-only start seam (startControlPlane).
 * Resolves after its own WebUI readiness, never creates a Proxy instance and
 * marks readiness through the control-plane-only mark; the legacy
 * mark-after-both stays exclusive to the combined startServer().
 */

vi.mock("../proxy/mcp-proxy.js", () => ({
  buildProxy: () => {
    throw new Error("REQ-0171 T05b: control-plane-only start must never build a Proxy instance");
  },
  getDataQaInstructionsStatus: () => ({ source: "default", length: 0, lastError: null, loadedAt: null })
}));

const ENV_KEYS = [
  "KTX_PROJECT_ROOT",
  "LUCY_CONTENT_ROOT",
  "LUCY_AUDIT_DB",
  "LUCY_WEBUI_HOST",
  "LUCY_WEBUI_PORT"
];

let projectRoot: string;
let previous: Record<string, string | undefined>;

beforeEach(async () => {
  vi.resetModules();
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-cp-start-"));
  await mkdir(projectRoot, { recursive: true });
  await writeFile(path.join(projectRoot, "ktx.yaml"), "connections: {}\n", "utf8");
  previous = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  process.env.LUCY_AUDIT_DB = path.join(projectRoot, "audit.sqlite");
  process.env.LUCY_WEBUI_HOST = "127.0.0.1";
  // Port 0 — the seam test binds an ephemeral port and never collides with a
  // running instance or with the MCP proxy port.
  process.env.LUCY_WEBUI_PORT = "0";
});

afterEach(async () => {
  for (const key of ENV_KEYS) {
    if (previous[key] === undefined) delete process.env[key];
    else process.env[key] = previous[key];
  }
  const { resetWebuiWarmupForTests } = await import("../runtime/readiness.js");
  resetWebuiWarmupForTests();
  const { resetKtxRuntimeCacheForTests } = await import("../ktx-runtime.js");
  resetKtxRuntimeCacheForTests();
  const { closeSecurityStore } = await import("../security/instance.js");
  closeSecurityStore();
  await rm(projectRoot, { recursive: true, force: true });
});

describe("REQ-0171 T05b startControlPlane (control-plane-only start seam)", () => {
  it("requires an explicit guarded app creation callback", async () => {
    const { startControlPlane } = await import("../index.js");
    await expect(
      // @ts-expect-error — runtime guard: the callback is mandatory
      startControlPlane()
    ).rejects.toThrow(/guarded app creation callback/);
    await expect(
      // @ts-expect-error — runtime guard: the callback is mandatory
      startControlPlane({})
    ).rejects.toThrow(/guarded app creation callback/);
  });

  it("resolves after its own WebUI readiness and never builds a Proxy", async () => {
    const readiness = await import("../runtime/readiness.js");
    readiness.resetWebuiWarmupForTests();
    expect(readiness.isWebuiReady()).toBe(false);
    const { setKtxRuntimeStatusForTests } = await import("../ktx-runtime.js");
    setKtxRuntimeStatusForTests({ ready: false, status: "missing", detail: "down" });
    const { buildServer, startControlPlane } = await import("../index.js");
    const createApp = vi.fn(() => buildServer());

    const { ReleaseLedger } = await import("../security/ledger.js");
    const { getSecurityStore } = await import("../security/instance.js");
    const activeQueryId = "req0171-proxy-still-running";
    const ledger = new ReleaseLedger();
    const admitted = await ledger.admit({
      operationId: activeQueryId,
      actor: "fixture_agent",
      actorType: "agent",
      method: "tools/call",
      tool: "lucy_query"
    });
    expect(admitted.ok).toBe(true);

    const started = await startControlPlane({ displayPrewarm: false, createApp });
    const stored = await getSecurityStore();
    expect(stored.ok).toBe(true);
    if (stored.ok) {
      const events = stored.value.listEventsByOperation(activeQueryId);
      expect(events.ok).toBe(true);
      if (events.ok) expect(events.value.map((event) => event.phase)).toEqual(["request_admitted"]);
    }

    // The caller-supplied callback is the only app factory in play.
    expect(createApp).toHaveBeenCalledTimes(1);
    expect(started.host).toBe("127.0.0.1");
    expect(started.port).toBe(0);
    expect(started.timings.policyMs).toEqual(expect.any(Number));
    // No MCP Proxy is created on the control-plane-only path — buildProxy is
    // mocked to throw, and the resolved shape carries no proxy handle.
    expect("proxy" in started).toBe(false);
    // Readiness comes from the control-plane-only mark: no MCP listener was
    // ever bound in this process, yet the WebUI readiness probe passes.
    expect(readiness.isWebuiReady()).toBe(true);
    const readyz = await started.app.inject({ method: "GET", url: "/api/readyz" });
    expect(readyz.statusCode).toBe(200);
    expect(readyz.json().ok).toBe(true);
    // The returned app owns the background-work cleanup.
    await expect(started.app.close()).resolves.toBeUndefined();
    expect(started.app.server.listening).toBe(false);
  }, 60_000);

  it("keeps configuration mutations closed in the split test profile", async () => {
    const { buildServer } = await import("../index.js");
    const app = buildServer({ splitReadOnlyTest: true });
    try {
      const mutation = await app.inject({ method: "PATCH", url: "/api/admin/agents/fixture", payload: { name: "changed" } });
      expect(mutation.statusCode).toBe(503);
      expect(mutation.json()).toMatchObject({ error: { code: "ACCESS_GUARD_SYNC_UNAVAILABLE" } });
      expect((await app.inject({ method: "GET", url: "/api/livez" })).statusCode).toBe(200);
      const unclassified = await app.inject({ method: "GET", url: "/api/admin/unreviewed-fixture" });
      expect(unclassified.statusCode).toBe(503);
    } finally {
      await app.close();
    }
  });

  it("pauses new governance reads while keeping the split liveness endpoint available", async () => {
    const { buildServer } = await import("../index.js");
    const controlAdmissionPaused = vi.fn(async () => false);
    const app = buildServer({ splitReadOnlyTest: true, controlAdmissionPaused });
    try {
      const governanceRead = () => app.inject({ method: "GET", url: "/api/admin/agents?limit=10" });
      const initial = await governanceRead();
      controlAdmissionPaused.mockResolvedValue(true);
      const paused = await governanceRead();
      expect(paused.statusCode).toBe(429);
      expect(paused.headers["retry-after"]).toBe("1");
      expect(paused.json()).toMatchObject({ error: { code: "WORKLOAD_CAPACITY_BUSY" } });
      expect((await app.inject({ method: "GET", url: "/api/livez" })).statusCode).toBe(200);
      controlAdmissionPaused.mockResolvedValue(false);
      const resumed = await governanceRead();
      expect(resumed.statusCode).toBe(initial.statusCode);
      expect(resumed.body).toBe(initial.body);
    } finally {
      await app.close();
    }
  });

});
