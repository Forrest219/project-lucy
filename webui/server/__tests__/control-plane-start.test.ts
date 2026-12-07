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

/**
 * REQ-0173 集成验收 — WAL 写剖面已接线后必须放行的既有受治理 GET/HEAD 读面：
 * 使用概况完整明细与显式排行、手动/自动 live-schemas 守护探测、观察受守护 Ops
 * 来源导入/恢复的 /api/sources 读端点。这里只做 split 门禁级断言（真值桩占位
 * 四个正式路由口，路由口契约由 split-wal-write-runtime.test.ts 覆盖），既有
 * 授权钩子与控制准入暂停保持原样，只读剖面维持关闭。
 */
describe("REQ-0173 split WAL write profile governed read surface (admission gate)", () => {
  const gateStub = {} as import("../runtime/split-wal-write-runtime.js").SplitWalWriteRuntimePorts;

  it("admits the exact REQ-0173 reads into their existing handlers in the WAL write profile", async () => {
    const { buildServer } = await import("../index.js");
    const { resetAuditDbForTests } = await import("../admin/audit.js");
    resetAuditDbForTests();
    const app = buildServer({ splitReadOnlyTest: true, splitWalWrite: gateStub });
    try {
      // 完整明细与显式排行共用同一路径的两种投影形状。
      for (const url of ["/api/admin/governance/agents?hours=168",
        "/api/admin/governance/agents?hours=168&limit=10&projection=rank"]) {
        const res = await app.inject({ method: "GET", url });
        expect(res.statusCode).toBe(200);
        expect(res.json().ok).toBe(true);
      }
      const liveSchemas = await app.inject({
        method: "GET", url: "/api/connections/missing/live-schemas?refresh=1&purpose=manual"
      });
      expect(liveSchemas.statusCode).toBe(404);
      expect(liveSchemas.json()).toMatchObject({ error: { code: "CONNECTION_NOT_FOUND" } });
      const sources = await app.inject({ method: "GET", url: "/api/sources" });
      expect(sources.statusCode).toBe(200);
      expect(sources.json().ok).toBe(true);
      const headSources = await app.inject({ method: "HEAD", url: "/api/sources" });
      expect(headSources.statusCode).toBe(200);
      const source = await app.inject({ method: "GET", url: "/api/sources/mysql/dataforai/orders" });
      expect(source.statusCode).toBe(404);
      expect(source.json()).toMatchObject({ error: { code: "SCHEMA_MANIFEST_NOT_FOUND" } });
      const versions = await app.inject({ method: "GET", url: "/api/sources/mysql/dataforai/orders/versions" });
      expect(versions.statusCode).toBe(200);
      expect(versions.json().ok).toBe(true);
      const version = await app.inject({ method: "GET", url: "/api/sources/mysql/dataforai/orders/versions/v1" });
      expect(version.statusCode).toBe(404);
      expect(version.json()).toMatchObject({ error: { code: "SCHEMA_MANIFEST_NOT_FOUND" } });
    } finally {
      await app.close();
    }
  });

  it("keeps mutations on those paths and out-of-scope reads closed in the WAL write profile", async () => {
    const { buildServer } = await import("../index.js");
    const app = buildServer({ splitReadOnlyTest: true, splitWalWrite: gateStub });
    try {
      const closed = { status: 503, code: "ACCESS_GUARD_SYNC_UNAVAILABLE" };
      const mutations = [
        { method: "PUT", url: "/api/sources/mysql/dataforai/orders", payload: { patch: {} } },
        { method: "POST", url: "/api/sources/mysql/dataforai/orders/import", payload: { yaml: "" } },
        { method: "POST", url: "/api/sources/mysql/dataforai/orders/validate", payload: {} },
        { method: "POST", url: "/api/sources/mysql/dataforai/orders/versions/v1/restore", payload: {} },
        { method: "POST", url: "/api/sources/mysql/dataforai/orders/versions/v1/restore/preview", payload: {} },
        { method: "PUT", url: "/api/connections/mysql/enabled-tables", payload: { enabledTables: [] } }
      ] as const;
      for (const attempt of mutations) {
        const res = await app.inject(attempt);
        expect(res.statusCode).toBe(closed.status);
        expect(res.json()).toMatchObject({ error: { code: closed.code } });
      }
      // 收窄证据：非本次范围的治理读与写路径形状（即使 GET）同样不放行。
      const outOfScopeReads = [
        "/api/admin/governance/overview?hours=24",
        "/api/admin/governance/roles?hours=24",
        "/api/sources/mysql/dataforai/orders/import"
      ];
      for (const url of outOfScopeReads) {
        const res = await app.inject({ method: "GET", url });
        expect(res.statusCode).toBe(closed.status);
        expect(res.json()).toMatchObject({ error: { code: closed.code } });
      }
    } finally {
      await app.close();
    }
  });

  it("keeps the same reads closed in the plain read-only split profile", async () => {
    const { buildServer } = await import("../index.js");
    const app = buildServer({ splitReadOnlyTest: true });
    try {
      const reads = [
        "/api/admin/governance/agents?hours=168",
        "/api/connections/mysql/live-schemas?purpose=automatic",
        "/api/sources",
        "/api/sources/mysql/dataforai/orders",
        "/api/sources/mysql/dataforai/orders/versions"
      ];
      for (const url of reads) {
        const res = await app.inject({ method: "GET", url });
        expect(res.statusCode).toBe(503);
        expect(res.json()).toMatchObject({ error: { code: "ACCESS_GUARD_SYNC_UNAVAILABLE" } });
      }
    } finally {
      await app.close();
    }
  });

  it("reaches the ops-step UAT injection surface only under the explicit UAT flag (REQ-0171 D171-01)", async () => {
    const { buildServer } = await import("../index.js");
    const previous = process.env.LUCY_OPS_STEP_UAT;
    try {
      process.env.LUCY_OPS_STEP_UAT = "1";
      const open = buildServer({ splitReadOnlyTest: true });
      try {
        const res = await open.inject({ method: "GET", url: "/api/admin/ops-step-uat/display-hold" });
        expect(res.statusCode).not.toBe(503);
      } finally {
        await open.close();
      }
      delete process.env.LUCY_OPS_STEP_UAT;
      const closed = buildServer({ splitReadOnlyTest: true });
      try {
        const res = await closed.inject({ method: "GET", url: "/api/admin/ops-step-uat/display-hold" });
        expect(res.statusCode).toBe(503);
        expect(res.json()).toMatchObject({ error: { code: "ACCESS_GUARD_SYNC_UNAVAILABLE" } });
      } finally {
        await closed.close();
      }
    } finally {
      if (previous === undefined) delete process.env.LUCY_OPS_STEP_UAT;
      else process.env.LUCY_OPS_STEP_UAT = previous;
    }
  });

  it("subjects the admitted heavy reads to the control admission pause", async () => {
    const { buildServer } = await import("../index.js");
    const { resetAuditDbForTests } = await import("../admin/audit.js");
    resetAuditDbForTests();
    const controlAdmissionPaused = vi.fn(async () => false);
    const app = buildServer({ splitReadOnlyTest: true, splitWalWrite: gateStub, controlAdmissionPaused });
    try {
      const heavyReads = [
        "/api/admin/governance/agents?hours=168",
        "/api/connections/mysql/live-schemas?refresh=1&purpose=manual",
        "/api/sources"
      ];
      controlAdmissionPaused.mockResolvedValue(true);
      for (const url of heavyReads) {
        const paused = await app.inject({ method: "GET", url });
        expect(paused.statusCode).toBe(429);
        expect(paused.headers["retry-after"]).toBe("1");
        expect(paused.json()).toMatchObject({ error: { code: "WORKLOAD_CAPACITY_BUSY" } });
      }
      expect((await app.inject({ method: "GET", url: "/api/livez" })).statusCode).toBe(200);
      controlAdmissionPaused.mockResolvedValue(false);
      expect((await app.inject({ method: "GET", url: "/api/sources" })).statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

});

/**
 * REQ-0213 SC-03 (H-C) — the control admission pause also gates the heavy
 * preview / mutation branches the split write profile admits. Liveness, auth
 * and the access-write-status read are never gated (main path + escape).
 */
describe("REQ-0213 control admission pause on heavy preview and mutation branches", () => {
  const stubs = {
    splitWalWrite: {} as import("../runtime/split-wal-write-runtime.js").SplitWalWriteRuntimePorts,
    splitWalRoleWrite: {} as import("../runtime/split-wal-role-write.js").SplitWalRoleWritePort,
    rowPolicyPreviewAuthority: async () => null,
    accessWriteStatusWalLookup: { lookupOperationReceipt: () => ({ status: "unknown" }) } as never
  };
  type Call = { method: "GET" | "POST" | "PATCH" | "DELETE"; url: string; payload?: object };
  const gated: Call[] = [
    { method: "POST", url: "/api/admin/roles/preview-row-policy", payload: { roleId: "r", tables: [] } },
    { method: "POST", url: "/api/admin/row-policy/templates/batch", payload: { tables: [] } },
    { method: "PATCH", url: "/api/admin/roles/some_role", payload: {} },
    { method: "PATCH", url: "/api/admin/agents/some_agent", payload: {} },
    { method: "POST", url: "/api/admin/roles", payload: {} },
    { method: "DELETE", url: "/api/admin/agents/some_agent" }
  ];
  const ungated: Call[] = [
    { method: "GET", url: "/api/livez" },
    { method: "GET", url: "/api/readyz" },
    { method: "GET", url: "/api/health" },
    { method: "GET", url: "/api/admin/access-write-status/op_1" },
    { method: "POST", url: "/api/auth/login", payload: {} },
    { method: "POST", url: "/api/auth/logout", payload: {} }
  ];

  it("returns 429 WORKLOAD_CAPACITY_BUSY + Retry-After while paused, never gates the escape routes, and restores original statuses afterwards", async () => {
    const { buildServer } = await import("../index.js");
    const { resetAuditDbForTests } = await import("../admin/audit.js");
    resetAuditDbForTests();
    const controlAdmissionPaused = vi.fn(async () => false);
    const app = buildServer({ splitReadOnlyTest: true, controlAdmissionPaused, ...stubs });
    const statuses = async (calls: Call[]) => {
      const out: number[] = [];
      for (const call of calls) {
        const res = await app.inject({ method: call.method, url: call.url, payload: call.payload });
        out.push(res.statusCode);
      }
      return out;
    };
    try {
      const gatedBefore = await statuses(gated);
      const ungatedBefore = await statuses(ungated);
      expect(gatedBefore).not.toContain(429);
      expect(ungatedBefore).not.toContain(429);

      controlAdmissionPaused.mockResolvedValue(true);
      for (const call of gated) {
        const res = await app.inject({ method: call.method, url: call.url, payload: call.payload });
        expect([call.method, call.url, res.statusCode]).toEqual([call.method, call.url, 429]);
        expect(res.headers["retry-after"]).toBe("1");
        expect(res.json()).toMatchObject({ error: { code: "WORKLOAD_CAPACITY_BUSY" } });
      }
      expect(await statuses(ungated)).toEqual(ungatedBefore);

      controlAdmissionPaused.mockResolvedValue(false);
      expect(await statuses(gated)).toEqual(gatedBefore);
      expect(await statuses(ungated)).toEqual(ungatedBefore);
    } finally {
      await app.close();
    }
  });

  it("does not consult the pause for routes the profile never admits (default-deny unchanged)", async () => {
    const { buildServer } = await import("../index.js");
    const controlAdmissionPaused = vi.fn(async () => true);
    const app = buildServer({ splitReadOnlyTest: true, controlAdmissionPaused });
    try {
      const res = await app.inject({ method: "POST", url: "/api/admin/roles", payload: {} });
      expect(res.statusCode).toBe(503);
      expect(res.json()).toMatchObject({ error: { code: "ACCESS_GUARD_SYNC_UNAVAILABLE" } });
    } finally {
      await app.close();
    }
  });
});
