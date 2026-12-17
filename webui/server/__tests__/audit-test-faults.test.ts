import { createServer, request as httpRequest, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  AUDIT_TEST_FAULTS_CONFIG_ENV,
  awaitAuditOrderTurn,
  configureAuditTestFaultsForTests,
  consumeLedgerAdmitFailure,
  consumeUpstreamRoute,
  enterAuditTestProjectionWrite,
  hitAuditTestStopPoint,
  loadAuditTestFaultsFromEnv,
  noteAuditOrderDone,
  normalizeAuditTestFaultConfig,
  readAuditTestFaultState,
  resetAuditTestFaultsForTests
} from "../proxy/audit-test-faults.js";
import { registerAuditTestFaultRoutes } from "../admin/routes/audit-test-faults.js";
import { ReleaseLedger, type ReleaseOperationContext } from "../security/ledger.js";
import { beginGatedResponse, resolveResponseCommitConfig } from "../security/response-commit.js";
import { createProjectionScheduler } from "../security/projector.js";
import type { SecurityEvent, SecurityResult } from "../security/types.js";

const TEST_ENV = { NODE_ENV: "test" } as NodeJS.ProcessEnv;
const ok: SecurityResult<SecurityEvent> = { ok: true, value: {} as SecurityEvent };

beforeEach(() => resetAuditTestFaultsForTests());
afterEach(() => resetAuditTestFaultsForTests());

describe("REQ-0219 Wf control surface", () => {
  it("stays inert in production and only keeps known, well-typed keys", () => {
    expect(configureAuditTestFaultsForTests({ responseWriteFailures: 1 }, { NODE_ENV: "production" })).toBe(false);
    expect(readAuditTestFaultState().config).toEqual({});
    expect(
      normalizeAuditTestFaultConfig({
        responseWriteFailures: 2,
        projectionWriteDelayMs: "x",
        stopAt: ["response_before_send", "bogus"],
        stopAction: "exit",
        order: "terminal_before_projection",
        ledgerAdmitFailures: { post: 1, sse: -1 },
        unknown: true
      })
    ).toEqual({
      responseWriteFailures: 2,
      stopAt: ["response_before_send"],
      stopAction: "exit",
      order: "terminal_before_projection",
      ledgerAdmitFailures: { post: 1 }
    });
  });

  it("loads the env JSON only behind the switch", () => {
    const json = JSON.stringify({ responsePrepareFailures: 3 });
    expect(loadAuditTestFaultsFromEnv({ [AUDIT_TEST_FAULTS_CONFIG_ENV]: json } as NodeJS.ProcessEnv)).toBe(false);
    expect(loadAuditTestFaultsFromEnv({ LUCY_AUDIT_TEST_FAULTS: "1", [AUDIT_TEST_FAULTS_CONFIG_ENV]: json } as NodeJS.ProcessEnv))
      .toBe(true);
    expect(readAuditTestFaultState().config.responsePrepareFailures).toBe(3);
    expect(loadAuditTestFaultsFromEnv({ LUCY_AUDIT_TEST_FAULTS: "1", [AUDIT_TEST_FAULTS_CONFIG_ENV]: "{" } as NodeJS.ProcessEnv))
      .toBe(false);
  });

  it("mounts the admin route only when LUCY_AUDIT_TEST_FAULTS=1", () => {
    const routes: string[] = [];
    const app = {
      get: (path: string) => routes.push(`GET ${path}`),
      put: (path: string) => routes.push(`PUT ${path}`),
      delete: (path: string) => routes.push(`DELETE ${path}`),
      post: (path: string) => routes.push(`POST ${path}`)
    } as never;
    expect(registerAuditTestFaultRoutes(app, { NODE_ENV: "test" } as NodeJS.ProcessEnv)).toBe(false);
    expect(routes).toEqual([]);
    expect(registerAuditTestFaultRoutes(app, { LUCY_AUDIT_TEST_FAULTS: "1" } as NodeJS.ProcessEnv)).toBe(true);
    expect(routes).toHaveLength(4);
  });
});

describe("REQ-0219 S2 upstreamRoute fault", () => {
  it("accepts only a valid host/port/calls triple", () => {
    expect(normalizeAuditTestFaultConfig({ upstreamRoute: { host: "host.docker.internal", port: 18991, calls: 2 } }))
      .toEqual({ upstreamRoute: { host: "host.docker.internal", port: 18991, calls: 2 } });
    for (const bad of [
      { host: "a b", port: 1, calls: 1 }, { host: "x;y", port: 1, calls: 1 }, { host: "ok", port: 0, calls: 1 },
      { host: "ok", port: 70_000, calls: 1 }, { host: "ok", port: 1.5, calls: 1 }, { host: "ok", port: 80, calls: 0 },
      { host: 7, port: 80, calls: 1 }, "x"
    ]) {
      expect(normalizeAuditTestFaultConfig({ upstreamRoute: bad })).toEqual({});
    }
  });

  it("re-routes exactly the armed number of calls, records them, and is inert in production", () => {
    expect(consumeUpstreamRoute()).toBeNull();
    configureAuditTestFaultsForTests({ upstreamRoute: { host: "mock.local", port: 18991, calls: 2 } }, TEST_ENV);
    expect(consumeUpstreamRoute("op-1")).toEqual({ host: "mock.local", port: 18991 });
    expect(consumeUpstreamRoute("op-2")).toEqual({ host: "mock.local", port: 18991 });
    expect(consumeUpstreamRoute("op-3")).toBeNull();
    expect(readAuditTestFaultState().events.filter((event) => event.kind === "upstream_route").map((event) => event.operationId))
      .toEqual(["op-1", "op-2"]);
    resetAuditTestFaultsForTests();
    expect(configureAuditTestFaultsForTests({ upstreamRoute: { host: "mock.local", port: 1, calls: 1 } }, { NODE_ENV: "production" })).toBe(false);
    expect(consumeUpstreamRoute()).toBeNull();
  });
});

describe("REQ-0219 Wf ledger.admit fault (POST and SSE counted separately)", () => {
  it("fails admit only for the armed scope and records the injected operation", async () => {
    configureAuditTestFaultsForTests({ ledgerAdmitFailures: { post: 1, sse: 1 } }, TEST_ENV);
    const ledger = new ReleaseLedger((async () => ({ ok: false, code: "SECURITY_STORE_UNAVAILABLE", reason: "io_error", message: "x" })) as never);
    const ctx: ReleaseOperationContext = { operationId: "op-admit", actor: "a", actorType: "agent", method: "POST" };
    const post = await ledger.admit(ctx);
    expect(post.ok).toBe(false);
    expect(consumeLedgerAdmitFailure("post")).toBe(false);
    expect(consumeLedgerAdmitFailure("sse", "op-sse")).toBe(true);
    expect(readAuditTestFaultState().events.map((e) => [e.kind, e.operationId])).toEqual([
      ["ledger_admit_failure_post", "op-admit"],
      ["ledger_admit_failure_sse", "op-sse"]
    ]);
  });
});

describe("REQ-0219 Wf projection write gate", () => {
  it("fails the next N writes and delays writes for the backlog fault", async () => {
    configureAuditTestFaultsForTests({ projectionWriteFailures: 1, projectionWriteDelayMs: 30, projectionWriteDelayCount: 2 }, TEST_ENV);
    const started = Date.now();
    await expect(enterAuditTestProjectionWrite("op-1")).rejects.toThrow("projection_write_failure");
    const settle = await enterAuditTestProjectionWrite("op-2");
    settle();
    expect(Date.now() - started).toBeGreaterThanOrEqual(55);
    const kinds = readAuditTestFaultState().events.map((e) => e.kind);
    expect(kinds).toEqual(["projection_write_delay", "projection_write_failure", "projection_write_delay"]);
  });

  it("is a cheap no-op without faults", async () => {
    const settle = await enterAuditTestProjectionWrite("op-none");
    expect(typeof settle).toBe("function");
    settle();
  });
});

describe("REQ-0219 Wf order hooks", () => {
  it("projection waits for the terminal write when terminal goes first", async () => {
    configureAuditTestFaultsForTests({ order: "terminal_before_projection" }, TEST_ENV);
    const trail: string[] = [];
    const projection = enterAuditTestProjectionWrite("op-o1").then((settle) => {
      trail.push("projection");
      settle();
    });
    await awaitAuditOrderTurn("terminal", "op-o1");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(trail).toEqual([]);
    trail.push("terminal");
    noteAuditOrderDone("terminal", "op-o1");
    await projection;
    expect(trail).toEqual(["terminal", "projection"]);
  });

  it("terminal waits for the projection write when projection goes first", async () => {
    configureAuditTestFaultsForTests({ order: "projection_before_terminal" }, TEST_ENV);
    const trail: string[] = [];
    const terminal = awaitAuditOrderTurn("terminal", "op-o2").then(() => trail.push("terminal"));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(trail).toEqual([]);
    const settle = await enterAuditTestProjectionWrite("op-o2");
    trail.push("projection");
    settle();
    await terminal;
    expect(trail).toEqual(["projection", "terminal"]);
  });

  it("gives up after orderWaitMs instead of deadlocking", async () => {
    configureAuditTestFaultsForTests({ order: "terminal_before_projection", orderWaitMs: 20 }, TEST_ENV);
    await awaitAuditOrderTurn("projection", "op-o3");
    expect(readAuditTestFaultState().events.map((e) => e.kind)).toEqual(["order_wait"]);
  });
});

describe("REQ-0219 Wf stop points and scheduler pause", () => {
  it("stops before send and after handoff, suppressing the handed-off projection", async () => {
    configureAuditTestFaultsForTests(
      { stopAt: ["response_before_send", "response_handed_to_transport_before_projection"] },
      TEST_ENV
    );
    expect(() => hitAuditTestStopPoint("response_before_send", { operationId: "op-s1" })).toThrow("response_before_send");
    expect(() => hitAuditTestStopPoint("response_handed_to_transport_before_projection", { operationId: "op-s2" }))
      .toThrow("audit_test_stop_point");
    await expect(enterAuditTestProjectionWrite("op-s2")).rejects.toThrow("projection_suppressed");
  });

  it("does not run a scheduler pass while paused", async () => {
    let reads = 0;
    const scheduler = createProjectionScheduler({
      getStore: async () => {
        reads += 1;
        return { ok: false, code: "SECURITY_STORE_UNAVAILABLE", reason: "io_error", message: "x" };
      },
      getTarget: async () => { throw new Error("unused"); }
    });
    configureAuditTestFaultsForTests({ pauseProjectionScheduler: true }, TEST_ENV);
    await scheduler.runNow();
    expect(reads).toBe(0);
    resetAuditTestFaultsForTests();
    await scheduler.runNow();
    expect(reads).toBe(1);
  });
});

describe("REQ-0219 Wf response gate faults", () => {
  let server: Server;
  let calls: string[];
  let port: number;

  const fakeLedger = {
    admit: async () => { calls.push("admit"); return ok; },
    prepare: async () => { calls.push("prepare"); return ok; },
    delivered: async () => { calls.push("delivered"); return ok; },
    failed: async (_ctx: unknown, reason: string) => { calls.push(`failed:${reason}`); return ok; }
  } as unknown as ReleaseLedger;

  beforeEach(async () => {
    calls = [];
    server = createServer((req, res) => {
      void (async () => {
        const context: ReleaseOperationContext = { operationId: `op-${req.url}`, actor: "a", actorType: "agent", method: "POST" };
        const gated = await beginGatedResponse(res, {
          ledger: fakeLedger,
          context,
          isCurrent: () => true,
          config: resolveResponseCommitConfig({} as NodeJS.ProcessEnv)
        });
        if (gated) {
          res.writeHead(200, { "content-type": "text/plain" });
          res.end("hello-body");
        }
      })();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = (server.address() as AddressInfo).port;
  });
  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  function get(path: string): Promise<{ status: number; body: string } | "closed"> {
    return new Promise((resolve) => {
      const req = httpRequest({ host: "127.0.0.1", port, path, agent: false }, (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString() }));
        res.on("error", () => resolve("closed"));
      });
      req.on("error", () => resolve("closed"));
      req.end();
    });
  }
  const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

  it("baseline delivers", async () => {
    expect(await get("/ok")).toEqual({ status: 200, body: "hello-body" });
    await settle();
    expect(calls).toEqual(["admit", "prepare", "delivered"]);
  });

  it("response prepare failure -> sanitized 503, terminal failed", async () => {
    configureAuditTestFaultsForTests({ responsePrepareFailures: 1 }, TEST_ENV);
    const res = await get("/prep");
    expect(res).toMatchObject({ status: 503 });
    expect((res as { body: string }).body).toContain("AUDIT_UNAVAILABLE");
    expect((res as { body: string }).body).not.toContain("hello-body");
    await settle();
    expect(calls).toEqual(["admit", "failed:audit_prepare_failed"]);
  });

  it("response write failure -> connection dropped, terminal failed", async () => {
    configureAuditTestFaultsForTests({ responseWriteFailures: 1 }, TEST_ENV);
    expect(await get("/write")).toBe("closed");
    await settle();
    expect(calls).toEqual(["admit", "prepare", "failed:client_closed_before_finish"]);
  });

  it("commit-gate oversize -> error response, terminal failed with the real reason code", async () => {
    configureAuditTestFaultsForTests({ commitGateOversize: 1 }, TEST_ENV);
    const res = await get("/big");
    expect(res).toMatchObject({ status: 502 });
    expect((res as { body: string }).body).toContain("RESPONSE_TOO_LARGE");
    await settle();
    expect(calls).toEqual(["admit", "failed:response_too_large"]);
  });

  it("terminal write failure -> response delivered but no terminal event", async () => {
    configureAuditTestFaultsForTests({ terminalWriteFailures: 1 }, TEST_ENV);
    expect(await get("/term")).toEqual({ status: 200, body: "hello-body" });
    await settle();
    expect(calls).toEqual(["admit", "prepare"]);
  });

  it("stop before send leaves a prepared operation without terminal and no content", async () => {
    configureAuditTestFaultsForTests({ stopAt: ["response_before_send"] }, TEST_ENV);
    expect(await get("/stop1")).toBe("closed");
    await settle();
    expect(calls).toEqual(["admit", "prepare"]);
  });

  it("stop after handoff delivers content but writes no terminal", async () => {
    configureAuditTestFaultsForTests({ stopAt: ["response_handed_to_transport_before_projection"] }, TEST_ENV);
    expect(await get("/stop2")).toEqual({ status: 200, body: "hello-body" });
    await settle();
    expect(calls).toEqual(["admit", "prepare"]);
  });

  it("order hook: terminal write waits for the projection write", async () => {
    configureAuditTestFaultsForTests({ order: "projection_before_terminal", orderWaitMs: 2_000 }, TEST_ENV);
    expect(await get("/order")).toEqual({ status: 200, body: "hello-body" });
    await settle();
    expect(calls).toEqual(["admit", "prepare"]);
    const settleProjection = await enterAuditTestProjectionWrite("op-/order");
    settleProjection();
    await settle();
    expect(calls).toEqual(["admit", "prepare", "delivered"]);
  });
});
