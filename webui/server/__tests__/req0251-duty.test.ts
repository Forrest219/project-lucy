import { writeFile, readFile } from "node:fs/promises";
import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parse, stringify } from "yaml";
import { createAuthFixture, type AuthFixture } from "./webui-auth-fixture.js";
import { createEmptyAuditDbStub } from "./helpers/audit-db-stub.js";
import { recordConfigChange } from "../admin/audit.js";
import { loadAdminsConfig, withAdminsWrite } from "../auth/admins-store.js";
import {
  dutyState, matchesDuty, resolveDelegations, sealPolicy, storeDutyState, withdrawAccountDuty, type DutyGrant
} from "../auth/duty-policy.js";
import { taskCheck } from "../../shared/duty-migration.js";
import { registerDutyRoutes } from "../auth/duty-routes.js";
import { registerDutyHooks, visibleWiki } from "../auth/duty-endpoints.js";
import type { SessionClaims } from "../auth/session.js";

vi.mock("../admin/audit.js", () => ({
  getAuditDb: vi.fn(() => createEmptyAuditDbStub()),
  recordConfigChange: vi.fn(async () => 1),
  updateConfigChangeStatus: vi.fn(async () => undefined),
  registerAgentAuditRoutes: vi.fn(),
  registerAuditRoutes: vi.fn()
}));

const system = { capability_id: "system.runtime", action: "status", view: "summary" };
const wiki = { capability_id: "wiki.content", action: "read", view: "document" };
const agentRead = { capability_id: "gov_agent_read", action: "read", view: "metadata" };
const ops: DutyGrant = { grant_id: "ops", subject_account_uid: "ops-1", revision: 1,
  capabilities: [system], scope: { instance_read: true } };
const writer: DutyGrant = { grant_id: "docs", subject_account_uid: "writer-1", revision: 1,
  capabilities: [wiki], scope: { object_keys: ["wiki/finance/"] } };
const assistant: DutyGrant = { grant_id: "agents", subject_account_uid: "writer-1", revision: 1,
  capabilities: [agentRead], scope: { object_keys: ["target"], agent_ids: ["target"] } };
const candidate = { expected_generation: 0, mode: "enforced", duty_grants: [ops, writer, assistant], stopped_account_uids: ["owner-1"] };
const base = "/api/admin/admins/duty-policy";
const links = "/api/admin/admins/mcp-delegations";
const status = "/api/admin/mcp-runtime/status";
const roster = [
  { id: "owner", uid: "owner-1", role: "owner" as const },
  { id: "ops", uid: "ops-1", role: "operator" as const },
  { id: "writer", uid: "writer-1", role: "operator" as const }
];

it("requires a single scoped grant without tuple, directory or source escalation", () => {
  const grants = [writer, { ...ops, subject_account_uid: "writer-1", scope: { object_keys: ["wiki/other/"] } }];
  const allowed = (object_key: string) => matchesDuty(grants, "writer-1", { ...wiki, object_key });
  expect(allowed("wiki/finance/a.md")).toBe(true);
  for (const key of ["wiki/finance-old/a.md", "wiki/finance/../a.md", "wiki/finance/%2e%2e/a.md", "wiki/other/a.md"])
    expect(allowed(key)).toBe(false);
  expect(matchesDuty(grants, "writer-2", { ...wiki, object_key: "wiki/finance/a.md" })).toBe(false);
  expect(matchesDuty(grants, "writer-1", { ...wiki, action: "update", object_key: "wiki/finance/a.md" })).toBe(false);
  const meta = { capability_id: "source.metadata", action: "read", view: "metric_binding" };
  const m = [{ ...writer, capabilities: [meta], scope: { object_keys: ["sales/"], connection_ids: ["c"] } }];
  expect(matchesDuty(m, "writer-1", { ...meta, connection_id: "c", object_key: "sales/t1" })).toBe(true);
  expect(matchesDuty(m, "writer-1", { ...meta, object_key: "sales/t1" })).toBe(false);
  expect(matchesDuty(m, "writer-1", { ...meta, connection_id: "b", object_key: "sales/t1" })).toBe(false);
});

describe("REQ-0251 standalone policy authority", () => {
  let fixture: AuthFixture;
  let app: FastifyInstance;
  let actor: string;
  let afterIdentity: (() => void) | undefined;
  let beforeOutput: (() => Promise<void>) | undefined;
  beforeEach(async () => {
    fixture = await createAuthFixture({ secret: "env" });
    await fixture.writeAdmins(roster);
    actor = "owner";
    beforeOutput = undefined;
    afterIdentity = undefined;
    app = Fastify();
    app.addHook("onRequest", async req => {
      const admin = (await loadAdminsConfig({ fresh: true })).admins.find(a => a.id === actor)!;
      req.lucyAdmin = { admin, session: { uid: admin.account_uid } as SessionClaims, stateUnavailable: false, authMode: "required" };
      afterIdentity?.();
    });
    registerDutyHooks(app);
    registerDutyRoutes(app);
    app.get(status, async () => { await beforeOutput?.(); return { allowed: true }; });
    app.get("/api/wiki", async req => visibleWiki(req, [{key:"finance/a.md"}, {key:"other/a.md"}],
      [{path:"finance"}, {path:"other"}]));
    app.get("/api/wiki/:key", async () => ({ allowed:true }));
    app.get("/api/metrics", async () => ({ secret:true }));
    app.get("/api/admin/data-modeling/staging", async () => ({ batches: [] }));
    app.get("/api/admin/data-modeling/staging/:batchId", async () => ({ preview: true }));
    app.get("/api/admin/data-modeling/status", async () => ({ items: [] }));
    app.post("/api/admin/data-modeling/staging/:batchId/approve", async () => ({ approved: true }));
    app.get("/api/unknown", async () => ({ secret:true }));
    app.get("/api/health", async () => ({ ok:true }));
  });
  afterEach(async () => { await app.close(); await fixture.restore(); vi.clearAllMocks(); });
  const get = (url: string) => app.inject({ method:"GET", url });
  const post = (url: string, payload: object) => app.inject({ method:"POST", url, payload });
  async function preview(body: object = candidate, url = base) {
    if (url === base) {
      const policy = (await get(base)).json().data;
      const grants = (body as typeof candidate).duty_grants;
      body = { ...body, acknowledged_unavailable_digest: policy.mode === "legacy" ? policy.unavailable_digest : undefined,
        task_checks:policy.migration_tasks.filter((t:{prior_grant_id?:string})=>
          !t.prior_grant_id || !grants.some(g=>g.grant_id===t.prior_grant_id))
          .map((t:Parameters<typeof taskCheck>[0])=>taskCheck(t,grants)) };
    }
    const result = await post(url + "/preview", body);
    expect(result.statusCode, result.body).toBe(200);
    const { plan_id, confirm_digest } = result.json().data;
    return { ...body, plan_id, confirm_digest, idempotency_key: "key-" + plan_id };
  }
  it("blocks first activation until unavailable workflows are explicitly acknowledged", async () => {
    const impact = (await get(base)).json().data;
    expect(impact.unavailable_routes).toContain("POST /api/wiki/upload/commit");
    for (const acknowledged_unavailable_digest of [undefined, "old"]) {
      const denied = await post(base + "/preview", { ...candidate, acknowledged_unavailable_digest });
      expect(denied.json().error.code).toBe("DUTY_CUTOVER_IMPACT");
    }
    expect((await get(base)).json().data.mode).toBe("legacy");
  });
  it("requires each handoff and rechecks the real agent inventory on activation",async ()=>{
    const policy = (await get(base)).json().data;
    const checks = policy.migration_tasks.map((task:Parameters<typeof taskCheck>[0])=>taskCheck(task,candidate.duty_grants));
    const retained = checks.find((item:ReturnType<typeof taskCheck>)=>item.grant_ids.includes("ops"));
    expect(retained).toBeDefined();
    const body = { ...candidate,acknowledged_unavailable_digest:policy.unavailable_digest };
    for (const task_checks of [[],checks.slice(1),[...checks,retained],checks.map((c:unknown)=>c===retained?{...retained,grant_ids:[]}:c)]) {
      const result = await post(base+"/preview",{...body,task_checks});
      expect(result.json().error.code).toBe("DUTY_TASK_UNCOVERED");
    }
    const prepared = await preview();
    await writeFile(fixture.root+"/webui/config/access.yaml",stringify({users:[{id:"new",role:"sales",tokens:[]}]}));
    expect((await post(base+"/commit",prepared)).json().error.code).toBe("DUTY_CUTOVER_IMPACT");
    expect((await get(base)).json().data.mode).toBe("legacy");
    await activate();
    const changed = { ...candidate,expected_generation:1, duty_grants:[ops,writer] };
    expect((await post(base+"/preview",changed)).json().error.code).toBe("DUTY_TASK_UNCOVERED");
    expect((await post(base+"/commit",await preview(changed))).json().data.phase).toBe("active");
  });
  it("keeps independent owner and operator work available during a failed ACK and binds resume after restart",async ()=>{
    await activate();
    const prior = (await get(base)).json().data;
    const body = {...candidate,expected_generation:1,duty_grants:[writer,assistant],stopped_account_uids:["owner-1","ops-1"]};
    const payload = await preview(body);
    vi.mocked(recordConfigChange).mockRejectedValueOnce(new Error("intent failure"));
    expect((await post(base+"/commit",payload)).statusCode).toBe(503);
    expect((await get(base)).json().data.digest).toBe(prior.digest);
    vi.mocked(recordConfigChange).mockResolvedValueOnce(1).mockRejectedValueOnce(new Error("simulate lost ACK"));
    const pending = (await post(base+"/commit",payload)).json().data;
    actor="ops"; expect((await get(status)).statusCode).toBe(403);
    actor="writer"; expect((await get("/api/wiki")).statusCode).toBe(200);
    actor="owner"; expect((await get(base)).json().data.activation.phase).toBe("pending_runtime");
    const restarted=Fastify();
    restarted.addHook("onRequest",async req=>{
      const admin=(await loadAdminsConfig({fresh:true})).admins[0];
      req.lucyAdmin={admin,session:{uid:admin.account_uid} as SessionClaims,stateUnavailable:false,authMode:"required"};
    });
    registerDutyHooks(restarted);
    registerDutyRoutes(restarted);
    const {operation_id,target_generation,digest}=pending;
    const resume=(payload:object)=>restarted.inject({method:"POST",url:base+"/resume",payload});
    expect((await resume({operation_id,target_generation:1,digest})).statusCode).toBe(409);
    expect((await resume({operation_id,target_generation,digest})).json().data.phase).toBe("active");
    await restarted.close();
    expect((await get(base)).json().data.generation).toBe(2);
  });
  it("refuses unassigned runtime prerequisites, invalid connections and operator-only reload",async ()=>{
    const active = {...ops,grant_id:"canary",scope:{object_keys:["mcp-runtime"],connection_ids:["sqlite-demo"]},
      capabilities:[{...system,action:"canary",view:"change"}]};
    const p = (await get(base)).json().data;
    const test = (duty_grants:DutyGrant[])=>post(base+"/preview",{...candidate,duty_grants,
      acknowledged_unavailable_digest:p.unavailable_digest,task_checks:p.migration_tasks.map(
        (t:Parameters<typeof taskCheck>[0])=>taskCheck(t,duty_grants))});
    expect((await test([active,writer])).json().error.code).toBe("DUTY_RUNTIME_UNREACHABLE");
    expect((await test([ops,active,writer])).json().error.code).toBe("DUTY_RUNTIME_UNREACHABLE");
    expect((await test([ops,{...active,capabilities:[{...system,action:"reload",view:"change"}]},writer])).json().error.code).toBe("DUTY_RELOAD_OWNER");
    await writeFile(fixture.root+"/ktx.yaml",stringify({connections:{"sqlite-demo":{driver:"sqlite"}}}));
    expect((await test([ops,active,writer])).statusCode).toBe(200);
  });
  async function activate() {
    const payload = await preview();
    const result = await post(base + "/commit", payload);
    expect(result.statusCode, result.body).toBe(200);
    expect(result.json().data.phase).toBe("active");
    return payload;
  }
  it("discloses modeling restrictions before activation and never grants implicit batch access", async () => {
    const staging = "/api/admin/data-modeling/staging";
    const lifecycle = "/api/admin/data-modeling/status";
    expect((await get(base)).json().data.unavailable_routes).toEqual(expect.arrayContaining([
      "GET " + staging, "GET " + staging + "/:batchId", "GET " + lifecycle,
      "POST " + staging + "/:batchId/approve"
    ]));
    async function assertAccess(code: number) {
      for (const path of [staging, staging + "/batch", lifecycle]) {
        expect((await get(path)).statusCode).toBe(code);
      }
      expect((await post(staging + "/batch/approve", {})).statusCode).toBe(code);
    }
    await assertAccess(200);
    await activate();
    await assertAccess(403);
    actor = "ops";
    await assertAccess(403);
    expect((await get(status)).statusCode).toBe(200);
  });
  it("keeps legacy until ACK, preserves owner governance, denies unknown endpoints and scopes Wiki output", async () => {
    expect((await get("/api/unknown")).statusCode).toBe(200);
    const first = await activate();
    expect((await post(base + "/commit", first)).json().data.replayed).toBe(true);
    expect((await post(base + "/commit", { ...first, mode: "legacy" })).statusCode).toBe(409);
    expect((await get(base)).json().data.generation).toBe(1);
    expect((await get(status)).statusCode).toBe(403);
    expect((await get("/api/health")).statusCode).toBe(200);
    actor = "ops";
    expect((await get(status)).statusCode).toBe(200);
    expect((await get(base)).statusCode).toBe(403);
    expect((await get("/api/wiki")).statusCode).toBe(403);
    actor = "writer";
    expect((await get("/api/wiki")).json().pages).toEqual([{ key: "finance/a.md" }]);
    expect((await get("/api/wiki/finance%2Fa.md")).statusCode).toBe(200);
    expect((await get("/api/wiki/finance-old%2Fa.md")).statusCode).toBe(403);
    expect((await get("/api/unknown")).statusCode).toBe(403);
    expect((await get("/api/metrics")).statusCode).toBe(403);
    expect((await get(status)).statusCode).toBe(403);
  });
  it("rejects non-atomic tuples, stopped-account gaps, stale plans and an altered policy", async () => {
    for (const invalid of [{ ...writer, scope: { object_keys: ["*"] } }, { ...writer, capabilities: [{ ...wiki, view:"raw" }] }])
      expect((await post(base + "/preview", { ...candidate, duty_grants:[invalid] })).statusCode).toBe(400);
    const missing = await preview({ ...candidate, stopped_account_uids: [] });
    expect((await post(base + "/commit", missing)).statusCode).toBe(409);
    const prior = await preview();
    await activate();
    expect((await post(base + "/commit", prior)).statusCode).toBe(409);
    const doc = parse(await readFile(fixture.adminsPath, "utf8"));
    doc.duty_policy.mode = "legacy";
    await writeFile(fixture.adminsPath, stringify(doc));
    actor = "ops";
    expect((await get(status)).statusCode).toBe(503);
    expect((await get("/api/health")).statusCode).toBe(200);
  });
  it("freezes a durable pending activation, authenticates acknowledgement and rejects stale ACK", async () => {
    const payload = await preview();
    vi.mocked(recordConfigChange).mockResolvedValueOnce(1).mockRejectedValueOnce(new Error("ack unavailable"));
    const pending = (await post(base + "/commit", payload)).json().data;
    expect(pending.phase).toBe("pending_runtime");
    actor = "ops";
    expect((await get(status)).statusCode).toBe(403);
    actor = "owner";
    const { operation_id, target_generation, digest } = pending;
    const ack = { operation_id, target_generation, digest };
    expect((await post(base + "/resume", { ...ack, digest:"stale" })).statusCode).toBe(409);
    expect((await post(base + "/resume", ack)).json().data.phase).toBe("active");
    expect((await post(base + "/resume", ack)).statusCode).toBe(409);
    actor = "ops";
    expect((await get(status)).statusCode).toBe(200);
  });
  it("allows an explicit audited abort, never reuses an earlier target generation", async () => {
    const payload = await preview();
    vi.mocked(recordConfigChange).mockResolvedValueOnce(1).mockRejectedValueOnce(new Error("ack unavailable"));
    const { operation_id, target_generation, digest } = (await post(base + "/commit", payload)).json().data;
    expect((await post(base + "/abort", { operation_id, target_generation, digest })).json().data.phase).toBe("aborted");
    expect((await get(base)).json().data).toMatchObject({ mode:"legacy", generation:2 });
    expect((await post(base + "/commit", payload)).json().data.phase).toBe("aborted");
  });
  it("does not start probes or expose inventory for a runtime summary grant", async () => {
    await activate();
    const { registerMcpRuntimeRoutes } = await import("../admin/mcp-runtime.js");
    const probe = vi.fn();
    const server = Fastify();
    server.addHook("onRequest", async req => {
      const admin = (await loadAdminsConfig({ fresh:true })).admins.find(a => a.id === "ops")!;
      req.lucyAdmin = { admin, session: { uid: admin.account_uid } as SessionClaims, stateUnavailable:false };
    });
    registerDutyHooks(server);
    registerMcpRuntimeRoutes(server, { probeExecutionRuntime: probe });
    const result = await server.inject({ method:"GET", url:status });
    expect(result.json().data).toMatchObject({ summaryOnly:true, config:{ connectionIds:[], projectRoot:"" } });
    expect(probe).not.toHaveBeenCalled();
    await server.close();
  });
  it("denies an expired plan without writing and accepts a new preview", async () => {
    const body = await preview();
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 300_001);
    try {
      expect((await post(base + "/commit", body)).json().error.code).toBe("DUTY_PLAN_STALE");
      expect(recordConfigChange).not.toHaveBeenCalled();
    } finally {
      clock.mockRestore();
    }
    expect((await get(base)).json().data.mode).toBe("legacy");
    await activate();
  });
  it("checks the Owner again inside the write queue after a competing demotion", async () => {
    const body = await preview();
    let signal!: () => void;
    const identityRead = new Promise<void>(resolve => { signal = resolve; });
    afterIdentity = signal;
    const competing = withAdminsWrite(async () => {
      await identityRead;
      await fixture.writeAdmins(roster.map(row => {
        if (row.id === "owner") return { ...row, role: "operator" as const };
        if (row.id === "ops") return { ...row, role: "owner" as const };
        return row;
      }));
    });
    const [response] = await Promise.all([post(base + "/commit", body), competing]);
    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe("OWNER_REQUIRED");
    expect(recordConfigChange).not.toHaveBeenCalled();
    actor = "ops";
    expect((await get(base)).json().data.mode).toBe("legacy");
  });
  it("coalesces concurrent retries to one policy publication and one acknowledgement", async () => {
    const body = await preview();
    const replies = await Promise.all([post(base + "/commit", body), post(base + "/commit", body)]);
    expect(replies.map(r => r.statusCode)).toEqual([200, 200]);
    const receipts = replies.map(r => r.json().data);
    expect(receipts.filter(r => r.replayed)).toHaveLength(1);
    expect(receipts[0].operation_id).toBe(receipts[1].operation_id);
    expect(recordConfigChange).toHaveBeenCalledTimes(2);
    expect((await get(base)).json().data.generation).toBe(1);
  });
  it("rechecks before sensitive output after concurrent revocation", async () => {
    await activate();
    const payload = await preview({ ...candidate, expected_generation: 1, duty_grants: [writer],
      stopped_account_uids: ["ops-1", "owner-1"] });
    actor = "ops";
    beforeOutput = async () => {
      actor = "owner";
      expect((await post(base + "/commit", payload)).statusCode).toBe(200);
    };
    const result = await get(status);
    expect(result.statusCode).toBe(403);
    expect(result.body).not.toContain("allowed");
  });
  it("validates delegation against tool, lifetime, immutable UID, current duty and revoke revision", async () => {
    await activate();
    const request = { expected_policy_generation:1, delegate_agent_id:"helper", relationship:"bound", subject_account_uid:"writer-1",
      capabilities:[agentRead], scope: assistant.scope, expires_at: new Date(Date.now()+600_000).toISOString() };
    const access = { users:[{ id:"helper", role:"administer", object_generation:"agent-1", tokens:[] }, {id:"target", tokens:[]}],
      roles:{ administer: {allow:{ ops:[{ tools:["gov_agent_read"], asset_kinds:["governance"] }] }} } };
    expect((await post(links + "/create/preview", request)).statusCode).toBe(409);
    await writeFile(fixture.root + "/webui/config/access.yaml", stringify(access));
    const payload = await preview(request, links + "/create");
    const res = await post(links + "/create/commit", payload);
    expect(res.statusCode, res.body).toBe(200);
    const { delegation_id } = res.json().data;
    const target = { ...agentRead, object_key:"target" };
    expect(await resolveDelegations(fixture.root, "helper", target)).toHaveLength(1);
    expect(await resolveDelegations(fixture.root, "helper", target, { id:"helper", object_generation:"agent-2" })).toHaveLength(0);
    const config = await loadAdminsConfig({fresh:true});
    const removed = withdrawAccountDuty(config, config, "writer-1");
    expect(dutyState(removed).policy.mcp_delegations[0].status).toBe("revoked");
    const stripped = await preview({ ...candidate, expected_generation:2, duty_grants:[writer,ops] });
    expect((await post(base + "/commit", stripped)).statusCode).toBe(200);
    expect(await resolveDelegations(fixture.root, "helper", target)).toHaveLength(0);
    const rev = await preview({ expected_policy_generation:3, delegation_id, expected_revision:1 }, links + "/revoke");
    expect((await post(links + "/revoke/commit", rev)).statusCode).toBe(200);
    const stored = dutyState(await loadAdminsConfig({ fresh:true }));
    expect(stored.policy.mcp_delegations[0]).toMatchObject({ status:"revoked", revision:2, issuer_account_uid:"owner-1" });
    expect(stored.policy.digest).toBe(sealPolicy(stored.policy).digest);
    expect(storeDutyState(config, stored).preservedRoot?.duty_policy).toBeDefined();
  });
});
