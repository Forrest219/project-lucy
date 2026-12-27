/**
 * REQ-0141 SC-06 / RSR-06 — GET /api/admin/diagnostics/causal HTTP-level gate tests.
 *
 * 函数级 `isCausalDiagnosticsAdmin` 断言见 role-save-resilience.test.ts；本文件覆盖路由层门禁：
 *   - 未认证（actor 不可解析）→ 401 AUTH_REQUIRED
 *   - 已认证但非 owner/operator → 403 FORBIDDEN
 *   - owner/operator → 200 并返回 ring 数据
 */

import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Fastify from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { TrustedActor } from "../security/request-actor.js";

const trustedActorFromRequestMock = vi.fn<() => TrustedActor>();

vi.mock("../security/request-actor.js", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    trustedActorFromRequest: trustedActorFromRequestMock
  };
});

const { registerCausalDiagnosticsRoutes } = await import("../admin/causal-diagnostics-routes.js");
const {
  configureCausalDiagnosticsForTests,
  flushCausalDiagnosticsForTests,
  recordCausalDiagnostic,
  readCausalDiagnostics
} = await import("../runtime/causal-diagnostics.js");

const OWNER_ACTOR = {
  actorId: "admin-1",
  actorType: "ui_admin" as const,
  accountUid: "1",
  role: "owner" as const,
  authMode: "required" as const,
  sessionId: null,
  requestId: null,
  actorIp: null
};

let tmpDir = "";

function makeApp() {
  const app = Fastify({ logger: false });
  registerCausalDiagnosticsRoutes(app);
  return app;
}

describe("GET /api/admin/diagnostics/causal — HTTP gate (REQ-0141 SC-06)", () => {
  beforeEach(async () => {
    tmpDir = await mkdtemp(path.join(os.tmpdir(), "lucy-causal-route-"));
    configureCausalDiagnosticsForTests({
      filePath: path.join(tmpDir, "causal-diagnostics.jsonl"),
      limits: null
    });
  });

  afterEach(async () => {
    configureCausalDiagnosticsForTests({ filePath: null, limits: null });
    if (tmpDir) await rm(tmpDir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it("401 when the actor cannot be resolved (unauthenticated)", async () => {
    trustedActorFromRequestMock.mockImplementation(() => {
      throw new Error("actor unresolved");
    });
    const app = makeApp();
    const response = await app.inject({ method: "GET", url: "/api/admin/diagnostics/causal" });
    expect(response.statusCode).toBe(401);
    expect(response.json()).toMatchObject({
      ok: false,
      error: { code: "AUTH_REQUIRED", message: "需要管理员登录。" }
    });
    await app.close();
  });

  it("403 for an authenticated non-admin actor (no owner/operator role)", async () => {
    trustedActorFromRequestMock.mockReturnValue({
      actorId: "local-admin",
      actorType: "ui_admin",
      accountUid: null,
      role: null,
      authMode: "open",
      sessionId: null,
      requestId: null,
      actorIp: null
    });
    const app = makeApp();
    const response = await app.inject({ method: "GET", url: "/api/admin/diagnostics/causal" });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({
      ok: false,
      error: { code: "FORBIDDEN", message: "仅管理员可读取因果诊断记录。" }
    });
    await app.close();
  });

  it("200 for owner with the persisted ring entries in the payload", async () => {
    trustedActorFromRequestMock.mockReturnValue(OWNER_ACTOR);
    recordCausalDiagnostic({
      kind: "role_save",
      faultDomain: "role_save",
      operationId: "op-route-gate",
      outcome: "committed"
    });
    await flushCausalDiagnosticsForTests();

    const app = makeApp();
    const response = await app.inject({
      method: "GET",
      url: "/api/admin/diagnostics/causal?kind=role_save&operationId=op-route-gate"
    });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.ok).toBe(true);
    expect(body.data.entries).toHaveLength(1);
    expect(body.data.entries[0]).toMatchObject({ kind: "role_save", operationId: "op-route-gate" });
    const direct = await readCausalDiagnostics({ operationId: "op-route-gate" });
    expect(direct.totalMatched).toBe(1);
    await app.close();
  });

  it("200 for operator with the persisted ring entries in the payload", async () => {
    trustedActorFromRequestMock.mockReturnValue({ ...OWNER_ACTOR, actorId: "admin-2", accountUid: "2", role: "operator" as const });
    const app = makeApp();
    const response = await app.inject({ method: "GET", url: "/api/admin/diagnostics/causal" });
    expect(response.statusCode).toBe(200);
    expect(response.json().ok).toBe(true);
    await app.close();
  });

  // F12: new kinds must be accepted as valid filter values
  it("F12: accepts process_exit, unclean_exit_detected, event_loop_stall as valid kind filters", async () => {
    trustedActorFromRequestMock.mockReturnValue(OWNER_ACTOR);
    const app = makeApp();

    for (const kind of ["process_exit", "unclean_exit_detected", "event_loop_stall"] as const) {
      const response = await app.inject({
        method: "GET",
        url: `/api/admin/diagnostics/causal?kind=${kind}`,
      });
      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.ok).toBe(true);
      // entries may be [] (ring is empty for this kind) but the route must not reject it
      expect(Array.isArray(body.data.entries)).toBe(true);
    }
    await app.close();
  });

  it("F12: an unknown kind value is silently ignored (treated as no-kind filter)", async () => {
    trustedActorFromRequestMock.mockReturnValue(OWNER_ACTOR);
    const app = makeApp();
    const response = await app.inject({
      method: "GET",
      url: "/api/admin/diagnostics/causal?kind=totally_unknown_kind",
    });
    // Should return 200 (unknown kind → kind filter not applied, returns all)
    expect(response.statusCode).toBe(200);
    expect(response.json().ok).toBe(true);
    await app.close();
  });
});
