import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Fastify from "fastify";
import { PRUNING_TOOLS } from "../pruning-tools.js";
import { GovernanceError } from "../pruning-contract.js";
import { dispatchPruning } from "../pruning-dispatch.js";
import { registerPruningRoutes, permitsTableDuty } from "../pruning-routes.js";
import { summarizeArgsForAudit } from "../../proxy/audit-privacy.js";
import { getOpsToolSpec } from "../../ops/control-plane.js";
import { CANONICAL_CONTROL_PLANE_TOOLS } from "../../mcp/tool-registry.js";
import { invokeOpsTool, opsToolDescriptors, type OpsToolAuthority } from "../../ops/ops-tools.js";

const mocks = vi.hoisted(() => ({
  read: vi.fn(), write: vi.fn(), preview: vi.fn(), profile: vi.fn(), cache: vi.fn(),
  load: vi.fn(), begin: vi.fn(), end: vi.fn()
}));
vi.mock("../field-exposure-service.js", () => ({ getFieldExposure: mocks.read, setFieldExposureDraft: mocks.write }));
vi.mock("../table-profiling-service.js", () => ({
  previewTableRows: mocks.preview, profileTableColumns: mocks.profile, cachedExposedColumns: mocks.cache
}));
vi.mock("../../auth/admins-store.js", async importOriginal => ({
  ...await importOriginal<typeof import("../../auth/admins-store.js")>(), loadAdminsConfig: mocks.load
}));
vi.mock("../../admin/audit.js", async importOriginal => ({
  ...await importOriginal<typeof import("../../admin/audit.js")>(),
  recordConfigChange: mocks.begin, updateConfigChangeStatus: mocks.end
}));

const scope = { connectionId: "mysql", schema: "analytics", sourceName: "orders" };
const grant = {
  grant_id: "gov", revision: 1, subject_account_uid: "uid",
  capabilities: PRUNING_TOOLS.map(t => ({ capability_id: "cap." + t.capability,
    action: t.capability.split(".").at(-1), view: "table" })),
  scope: { connection_id: ["mysql"] }
};
const target = { ...scope, mode: "replace", excludedColumns: ["memo"] };
const secret = "MUST_NEVER_APPEAR_IN_AUDIT";
const admin = { enabled: true, role: "owner", id: "admin", account_uid: "uid" };
const account = { ...admin, preserved: { duty_grants: [grant] } };
const base = "/api/sources/mysql/analytics/orders/";
function app() {
  const server = Fastify();
  server.addHook("onRequest", async req => {
    Object.assign(req, { lucyAdmin: { admin, session: { uid: "uid" } } });
  });
  registerPruningRoutes(server, async () => "/site");
  return server;
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.begin.mockResolvedValue(42);
  mocks.end.mockResolvedValue(undefined);
  mocks.load.mockResolvedValue({ admins: [account] });
  mocks.preview.mockResolvedValue({ rows: [[secret]] });
  mocks.read.mockResolvedValue({ exposedColumns: [{ name: "id" }] });
  mocks.write.mockImplementation(async (ctx, input) => {
    await ctx.authorize(input.targets.map((t: typeof scope) => t.connectionId));
    return { ...input, activated: false };
  });
});
afterEach(() => vi.restoreAllMocks());

describe("REQ-0199 · transport and authority", () => {
  it.each(PRUNING_TOOLS)("registers $name once, denies a mismatched scope before parsing", async tool => {
    expect(CANONICAL_CONTROL_PLANE_TOOLS).toContain(tool.name);
    expect(opsToolDescriptors().filter(t => t.name === tool.name)).toHaveLength(1);
    expect(getOpsToolSpec(tool.name)).toMatchObject({ connectionScoped: true, write: tool.write });
    const args = { ...scope, value: secret, sql: secret, targets: [{ ...target, bad: secret }] };
    expect(JSON.stringify(summarizeArgsForAudit(tool.name, args))).not.toContain(secret);
    const authority: OpsToolAuthority = {
      authenticateToken: async () => "agent",
      resolveActor: async () => ({ ok: true, context: { actor: "agent", delegatedFrom: null, grants: [
        { tools: [tool.name], asset_kinds: ["semantic"], connections: ["other"] },
        { tools: [], asset_kinds: ["semantic"], connections: ["mysql"] }
      ] } })
    };
    expect(await invokeOpsTool({ toolName: tool.name, args, authority, userId: "agent", projectRoot: "/" }))
      .toMatchObject({ ok: false, error: { code: "ops_grant_unmatched" } });
    expect(mocks.preview).not.toHaveBeenCalled();
    expect(mocks.write).not.toHaveBeenCalled();
  });

  it.each(["gov_field_exposure_set", "gov_table_preview"])("checks live split authority again for %s", async toolName => {
    const confirm = vi.fn().mockResolvedValueOnce({ ok: true })
      .mockResolvedValue({ ok: false, code: "ops_actor_unconfirmed", retryable: false });
    const authority: OpsToolAuthority = {
      authenticateToken: async () => "agent", confirmWrite: confirm,
      resolveActor: async () => ({ ok: true, context: { actor: "agent", delegatedFrom: null, grants: [
        { tools: [toolName], asset_kinds: ["semantic"], connections: ["mysql"] }
      ] } })
    };
    const args = toolName.endsWith("_set") ? { targets: [target] } : scope;
    const result = await invokeOpsTool({ toolName, args, authority, userId: "agent", projectRoot: "/" });
    expect(result).toMatchObject({ ok: false, error: { code: "ops_grant_unmatched" } });
    expect(JSON.stringify(result)).not.toContain(secret);
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it("checks the complete batch before validation and rejects contradictory patches", async () => {
    const authorize = vi.fn().mockRejectedValueOnce(new GovernanceError(403, "denied", "拒绝"))
      .mockResolvedValue(undefined);
    const ctx = { projectRoot: "/", actor: "user", authorize };
    await expect(dispatchPruning(ctx, "gov_field_exposure_set", {
      targets: [target, { connectionId: "hidden", mode: "invalid" }]
    })).rejects.toMatchObject({ statusCode: 403 });
    expect(authorize).toHaveBeenCalledWith(["mysql", "hidden"]);
    await expect(dispatchPruning(ctx, "gov_field_exposure_set", {
      targets: [{ ...scope, mode: "patch", exclude: ["memo"], include: ["memo"] }]
    })).rejects.toMatchObject({ statusCode: 400 });
    expect(mocks.write).not.toHaveBeenCalled();
  });

  it("restricts cached statistics to the exposed snapshot and never starts a scan", async () => {
    mocks.cache.mockResolvedValue([{ name: "memo", topValues: [secret] }, { name: "id", approxDistinct: 20 }]);
    const server = app();
    const response = await server.inject({ method: "GET", url: base + "field-exposure" });
    expect(response.json().data.exposedColumns).toEqual([{ name: "id", approxDistinct: 20 }]);
    expect(response.body).not.toContain(secret);
    expect(mocks.profile).not.toHaveBeenCalled();
    await server.close();
  });

  it("never joins grants across subjects, actions, views, scopes or revisions", () => {
    const permits = (rows: unknown[]) => permitsTableDuty(rows, "uid", "gov_table_profile", "mysql");
    const miss = { ...grant, grant_id: "miss", scope: { connection_id: ["*"] } };
    for (const bad of [{ revision: 0 }, { subject_account_uid: "other" }, { enabled: false }, { enabled: "false" },
      { scope: { connection_id: ["*", "mysql"] } },
      { capabilities: grant.capabilities.map(c => ({ ...c, view: "all" })) },
      { capabilities: grant.capabilities.map(c => ({ ...c, action: "get" })) },
      { scope: { connection_id: ["mysql"], schema_id: ["other"] } }]) {
      expect(permits([miss, { ...grant, ...bad }])).toBe(false);
    }
    expect(permits([grant, grant])).toBe(false);
    expect(permits([grant])).toBe(true);
  });

  it("refuses path overrides, rechecks UID grants, and redacts samples and native errors", async () => {
    const server = app();
    const preview = (payload: Record<string, unknown>) => server.inject({ method: "POST", url: base + "preview", payload });
    mocks.load.mockResolvedValueOnce({ admins: [admin] });
    expect((await preview({ sql: secret })).statusCode).toBe(403);
    expect((await preview({ connectionId: "other" })).statusCode).toBe(400);
    expect(mocks.preview).not.toHaveBeenCalled();
    const res = await preview({ limit: 20 });
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.json().data.rows).toEqual([[secret]]);
    mocks.preview.mockRejectedValueOnce(new Error(secret));
    const error = await preview({});
    expect(error.statusCode).toBe(503);
    expect(error.body).not.toContain(secret);
    expect(JSON.stringify([mocks.begin.mock.calls, mocks.end.mock.calls])).not.toContain(secret);
    mocks.begin.mockRejectedValueOnce(new Error(secret));
    expect((await preview({})).statusCode).toBe(503);
    expect(mocks.preview).toHaveBeenCalledTimes(2);
    await server.close();
  });

  it("forwards one draft with the physical path and preserves B1 conflicts", async () => {
    const server = app();
    const put = () => server.inject({ method: "PUT", url: base + "field-exposure",
      payload: { mode: "replace", excludedColumns: ["memo"], dryRun: true } });
    expect((await put()).json().data).toMatchObject({ activated: false, targets: [target], dryRun: true });
    expect(mocks.write.mock.calls[0][0].actor).toBe("webui:uid");
    const conflicts = [{ column: "memo", kind: "dimension" }];
    mocks.write.mockRejectedValueOnce(new GovernanceError(409, "b1", "引用冲突", conflicts));
    const response = await put();
    expect(response.statusCode).toBe(409);
    expect(response.json().error.detail.conflicts).toEqual(conflicts);
    await server.close();
  });
});
