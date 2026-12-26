import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  applyOpsStepReadFaultForUat,
  registerOpsStepUatRoutes,
  resetOpsStepUatStateForTests,
  type OpsStepUatDependencies
} from "../admin/ops-step-uat.js";
import { resetOpsStepJournalForTests } from "../runtime/ops-step-journal.js";

const savedUat = process.env.LUCY_OPS_STEP_UAT;
const routes = [
  "/api/admin/ops-step-uat/reset",
  "/api/admin/ops-step-uat/diagnostic",
  "/api/admin/ops-step-uat/sync-section",
  "/api/admin/ops-step-uat/background",
  "/api/admin/ops-step-uat/stdout-failure",
  "/api/admin/ops-step-uat/read-failure",
  "/api/admin/ops-step-uat/console-probe",
  "/api/admin/ops-step-uat/display-hold",
  "/api/admin/ops-step-uat/role-save-hold"
];

afterEach(() => {
  if (savedUat === undefined) delete process.env.LUCY_OPS_STEP_UAT;
  else process.env.LUCY_OPS_STEP_UAT = savedUat;
  resetOpsStepUatStateForTests();
  resetOpsStepJournalForTests();
});

function dependencies(): OpsStepUatDependencies {
  return {
    startDiagnostic: vi.fn(() => ({ opId: "ops_0123456789abcdef0123456789abcdef" })),
    setBackgroundEnabled: vi.fn()
  };
}

async function build(enabled: boolean, deps = dependencies()): Promise<FastifyInstance> {
  process.env.LUCY_OPS_STEP_UAT = enabled ? "1" : "0";
  const app = Fastify();
  registerOpsStepUatRoutes(app, deps);
  await app.ready();
  return app;
}

describe("ops step UAT guard", () => {
  it("does not register any guarded route when disabled", async () => {
    const deps = dependencies();
    const app = await build(false, deps);
    for (const url of routes) {
      const response = await app.inject({ method: "POST", url, payload: {} });
      expect(response.statusCode).toBe(404);
    }
    expect(deps.startDiagnostic).not.toHaveBeenCalled();
    await app.close();
  });

  it("starts the selected real diagnostic lifecycle and rejects invalid steps", async () => {
    const deps = dependencies();
    const app = await build(true, deps);
    const accepted = await app.inject({
      method: "POST",
      url: "/api/admin/ops-step-uat/diagnostic",
      payload: { steps: ["read_project", "read_ktx_yaml"], holdMs: 2000, lifecycle: "production" }
    });
    expect(accepted.statusCode).toBe(202);
    expect(deps.startDiagnostic).toHaveBeenCalledWith({
      steps: ["read_project", "read_ktx_yaml"], holdMs: 2000, lifecycle: "production"
    });
    const rejected = await app.inject({
      method: "POST",
      url: "/api/admin/ops-step-uat/diagnostic",
      payload: { steps: ["uat_sync_section"], holdMs: 2000 }
    });
    expect(rejected.statusCode).toBe(400);
    await app.close();
  });

  it("exposes the live diagnostic gate state for deterministic UAT timing", async () => {
    const deps = {
      ...dependencies(),
      readDiagnosticState: vi.fn(() => ({ inFlight: false, cooldownRemainingMs: 0, skippedInFlight: 3 }))
    };
    const app = await build(true, deps);
    const state = await app.inject({ method: "GET", url: "/api/admin/ops-step-uat/diagnostic-state" });
    expect(state.statusCode).toBe(200);
    expect(state.json()).toEqual({
      ok: true,
      data: { inFlight: false, cooldownRemainingMs: 0, skippedInFlight: 3 }
    });
    await app.close();
  });

  it("keeps background and stdout controls behind the enabled registration", async () => {
    const deps = dependencies();
    const app = await build(true, deps);
    const background = await app.inject({
      method: "POST", url: "/api/admin/ops-step-uat/background", payload: { enabled: false }
    });
    expect(background.statusCode).toBe(200);
    expect(deps.setBackgroundEnabled).toHaveBeenCalledWith(false);
    for (const mode of ["error", "short"] as const) {
      const response = await app.inject({
        method: "POST", url: "/api/admin/ops-step-uat/stdout-failure", payload: { mode }
      });
      expect(response.statusCode).toBe(200);
    }
    await app.close();
  });

  it("answers the sync-section request before the event loop is blocked", async () => {
    const deps = dependencies();
    const app = await build(true, deps);
    const started = Date.now();
    const response = await app.inject({
      method: "POST",
      url: "/api/admin/ops-step-uat/sync-section",
      payload: { holdMs: 2000 }
    });
    expect(response.statusCode).toBe(202);
    expect(Date.now() - started).toBeLessThan(1500);
    await app.close();
  });

  it("applies delay and error once without affecting the default read", async () => {
    process.env.LUCY_OPS_STEP_UAT = "1";
    const deps = dependencies();
    const app = await build(true, deps);
    const delayed = await app.inject({
      method: "POST",
      url: "/api/admin/ops-step-uat/read-failure",
      payload: { mode: "delay", delayMs: 1 }
    });
    expect(delayed.statusCode).toBe(200);
    const delayToken = delayed.json().data.token as string;
    await applyOpsStepReadFaultForUat(delayToken);
    await applyOpsStepReadFaultForUat(delayToken);
    await applyOpsStepReadFaultForUat("wrong-token");

    const failed = await app.inject({
      method: "POST",
      url: "/api/admin/ops-step-uat/read-failure",
      payload: { mode: "error" }
    });
    const errorToken = failed.json().data.token as string;
    await expect(applyOpsStepReadFaultForUat(errorToken)).rejects.toMatchObject({ code: "OPS_STEP_READ_FAILED" });
    await expect(applyOpsStepReadFaultForUat(errorToken)).resolves.toBeUndefined();
    await app.close();
  });

  it("arms and clears process-internal display holds for 08-B／09-B", async () => {
    const app = await build(true);
    const armed = await app.inject({
      method: "POST",
      url: "/api/admin/ops-step-uat/display-hold",
      payload: { holds: [{ kind: "build", holdMs: 12_000 }, { kind: "metadata", holdMs: 3_000 }] }
    });
    expect(armed.statusCode).toBe(200);
    expect(armed.json().data.holds).toEqual([
      { kind: "build", holdMs: 12_000 },
      { kind: "metadata", holdMs: 3_000 }
    ]);
    const got = await app.inject({ method: "GET", url: "/api/admin/ops-step-uat/display-hold" });
    expect(got.json().data.holds).toHaveLength(2);
    const cleared = await app.inject({ method: "DELETE", url: "/api/admin/ops-step-uat/display-hold" });
    expect(cleared.json().data.holds).toEqual([]);
    const bad = await app.inject({
      method: "POST",
      url: "/api/admin/ops-step-uat/display-hold",
      payload: { holds: [{ kind: "nope", holdMs: 1 }] }
    });
    expect(bad.statusCode).toBe(400);
    await app.close();
  });

  it("accepts cross-window display holds up to the REQ-0141 extended cap and rejects beyond it", async () => {
    const app = await build(true);
    // 810s 宽限窗之上的扣留：注入器必须能令水印跨 630s 新鲜窗（F-R3-1 残余扩展）。
    const armed = await app.inject({
      method: "POST",
      url: "/api/admin/ops-step-uat/display-hold",
      payload: { holds: [{ kind: "digest", holdMs: 850_000 }] }
    });
    expect(armed.statusCode).toBe(200);
    expect(armed.json().data.holds).toEqual([{ kind: "digest", holdMs: 850_000 }]);
    const beyond = await app.inject({
      method: "POST",
      url: "/api/admin/ops-step-uat/display-hold",
      payload: { holds: [{ kind: "digest", holdMs: 900_001 }] }
    });
    expect(beyond.statusCode).toBe(400);
    const nonInteger = await app.inject({
      method: "POST",
      url: "/api/admin/ops-step-uat/display-hold",
      payload: { holds: [{ kind: "digest", holdMs: 850.5 }] }
    });
    expect(nonInteger.statusCode).toBe(400);
    await app.close();
  });

  it("arms a one-shot role-save pre-commit hold for RSR-02", async () => {
    const app = await build(true);
    const armed = await app.inject({
      method: "POST",
      url: "/api/admin/ops-step-uat/role-save-hold",
      payload: { holdMs: 4_000 }
    });
    expect(armed.statusCode).toBe(200);
    expect(armed.json().data).toEqual({ holdMs: 4_000, oneShot: true });
    const cleared = await app.inject({ method: "DELETE", url: "/api/admin/ops-step-uat/role-save-hold" });
    expect(cleared.json().data).toEqual({ holdMs: 0 });
    await app.close();
  });
});
