import { renameSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import path from "node:path";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { parse, stringify } from "yaml";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { createAuthFixture, type AuthFixture } from "./webui-auth-fixture.js";
import { sealPolicy, type McpDelegation } from "../auth/duty-policy.js";
import { getAuditDb, resetAuditDbForTests } from "../admin/audit.js";
import { closeAuditDb, openProxyAuditDb } from "../proxy/audit.js";
import { getAccessConfig, createConfirmedTokenHashResolver, invalidateAccessConfigCache } from "../proxy/identity.js";
import { resetEffectivePolicyForTests } from "../proxy/acl.js";
import { invokeOpsTool } from "../ops/ops-tools.js";
import { normalizeOpsGrant } from "../ops/ops-grants.js";
import * as preCommit from "../runtime/role-save-uat-hold.js";
import * as accessAudit from "../admin/config-audit-write.js";
import { isFirstControlPlaneWriteGrantTransition } from "../admin/req0161-first-grant.js";
import { createSnapshotOpsAuthority } from "../ops/ops-tools.js";
import { validateRoleShape } from "../admin/roles.js";

const toolName = "gov_agent_apply";
const caller = randomBytes(32).toString("hex"), consumer = randomBytes(32).toString("hex");
const key = (value: string) => "sha256:" + createHash("sha256").update(value).digest("hex");
const tokenHash = key(caller), otherHash = key(consumer);
const scope = { role_ids: ["sales", "wide"], object_keys: ["reader"], agent_ids: ["reader"] };
const ticket: McpDelegation = {
  delegate_agent_id: "delegate", delegation_id: "assist-1", issuer_account_uid: "owner-1",
  object_generation: "delegate-1", relationship: "unbound", status: "active", revision: 1,
  effective_at: new Date(Date.now() - 60_000).toISOString(), expires_at: new Date(Date.now() + 600_000).toISOString(),
  capabilities: [{ capability_id: toolName, action: "toggle", view: "change" }], scope
};
const grant = { tools: [toolName], asset_kinds: ["governance"], actions: ["toggle"] };
const makeRole = (names: string[]) => ({ permission_model_version: 2, allow: {
  connections: ["warehouse"], tableSelectors: [{ connection: "warehouse", schema: "main", names, row_access: "all" }],
  tools: ["lucy_query"]
}});
const access = {
  roles: { helper: { permission_model_version: 2, allow: { tools: [], ops: [grant] } },
    sales: makeRole(["orders"]), wide: makeRole(["orders", "managers"]) },
  users: [
    { id: "delegate", object_generation: "delegate-1", name: "helper", role: "helper", tokens: [{ label: "run", hash: tokenHash }] },
    { id: "reader", object_generation: "reader-1", name: "reader", roles: ["sales"], tokens: [{ label: "data", hash: otherHash }] }
  ]
};
let fixture: AuthFixture;
let accessPath: string;
let original: string;
async function install(tickets = [ticket], generation = 1) {
  const { duty_grants, ...duty_policy } = sealPolicy({ schema_version: 1, mode: "legacy",
    generation, duty_grants: [], mcp_delegations: tickets });
  await writeFile(fixture.adminsPath, stringify({ ...parse(original), duty_policy }));
}
beforeAll(async () => {
  fixture = await createAuthFixture({ secret: "env" });
  vi.stubEnv("LUCY_CONTENT_ROOT", ".");
  vi.stubEnv("LUCY_AUDIT_DB", path.join(fixture.root, ".ktx-ui", "audit.sqlite"));
  await fixture.writeAdmins([{ id: "owner", uid: "owner-1", role: "owner" }]);
  original = await readFile(fixture.adminsPath, "utf8");
  accessPath = path.join(fixture.root, "webui", "config", "access.yaml");
  await writeFile(path.join(fixture.root, "ktx.yaml"), stringify({ connections: {
    warehouse: { driver: "mysql", enabled_tables: ["main.orders", "main.managers"] }
  }}));
  const schema = path.join(fixture.root, "semantic-layer", "warehouse", "_schema");
  await mkdir(schema, { recursive: true });
  await writeFile(path.join(schema, "main.yaml"), stringify({ tables: {
    orders: { table: "main.orders" }, managers: { table: "main.managers" }
  }}));
  await openProxyAuditDb();
  await getAuditDb();
});
beforeEach(async () => {
  await install();
  await writeFile(accessPath, stringify(access));
  invalidateAccessConfigCache();
  resetEffectivePolicyForTests();
});
afterAll(async () => {
  closeAuditDb();
  resetAuditDbForTests();
  resetEffectivePolicyForTests();
  invalidateAccessConfigCache();
  vi.unstubAllEnvs();
  await fixture.restore();
});
const args = { target_id: "reader", action: "toggle", enabled: false };
function call(input: Record<string, unknown>, hash = tokenHash) {
  return invokeOpsTool({ userId: "delegate", toolName, projectRoot: fixture.root, tokenHash: hash, args: input });
}
async function preview(input = args) {
  const result = await call(input);
  if (!result.ok) throw new Error(result.error.code);
  expect(result).toMatchObject({ ok: true, data: { mode: "preview" } });
  const { plan_id, confirm_digest } = result.data as Record<string, string>;
  return { ...input, dry_run: false, plan_id, confirm_digest, idempotency_key: randomUUID() };
}
async function active() {
  const config = await getAccessConfig({ fresh: true });
  const result = createConfirmedTokenHashResolver(config, [])(otherHash);
  return result.ok && config.users.some(user => user.id === result.identity.userId && user.enabled !== false);
}

it("accepts only explicit lifecycle actions in one grant, including alias normalization", () => {
  expect(normalizeOpsGrant({ ...grant, tools: ["ops_agent_apply"] })).toMatchObject({ ok: true, value: grant });
  expect(validateRoleShape({ allow: { ops: [grant] } }).ok).toBe(true);
  expect(isFirstControlPlaneWriteGrantTransition({
    previousConfig: { roles: { sales: {} } }, previousRoleIds: ["sales"],
    candidateConfig: { roles: { helper: access.roles.helper } }, candidateRoleIds: ["helper"]
  })).toBe(true);
  for (const actions of [undefined, [], ["read"], ["delete"], ["toggle", "issue"]]) {
    expect(normalizeOpsGrant({ ...grant, actions }).ok).toBe(false);
    expect(validateRoleShape({ allow: { ops: [{ ...grant, actions }] } }).ok).toBe(false);
  }
});
it("persists a real disable with runtime acknowledgement, verifies withdrawal, replays, and enables again", async () => {
  const confirmed = await preview();
  expect(await active()).toBe(true);
  const first = await call(confirmed);
  expect(first).toMatchObject({ ok: true, data: { runtimeAck: true, enabled: false, replayed: false } });
  expect(await active()).toBe(false);
  expect(await call(confirmed)).toMatchObject({ ok: true, data: { replayed: true } });
  expect(await call({ ...confirmed, enabled: true })).toMatchObject({ ok: false });
  const rows = (await getAuditDb()).prepare("SELECT actor, write_status FROM config_change_log WHERE actor_type = 'mcp_control_plane' AND request_id LIKE 'agent-toggle:%'").all();
  expect(rows).toEqual([{ actor: "delegate", write_status: "committed" }]);
  const persisted = (await getAuditDb()).prepare(
    "SELECT new_summary FROM config_change_log WHERE request_id LIKE 'agent-toggle:%'"
  ).get() as { new_summary: string };
  expect(JSON.parse(persisted.new_summary)).toMatchObject({ delegation_id: ticket.delegation_id,
    issuer_account_uid: ticket.issuer_account_uid, subject_account_uid: null });
  const projections = JSON.stringify((await getAuditDb()).prepare(
    "SELECT plan, result FROM ops_operations WHERE tool_name = ?"
  ).all(toolName));
  for (const value of [otherHash, tokenHash, caller, consumer]) expect(projections.includes(value)).toBe(false);
  expect(await call(await preview({ ...args, enabled: true }))).toMatchObject({ ok: true, data: { enabled: true } });
  expect(await active()).toBe(true);
  await install([], 2);
  expect(await call(confirmed)).toMatchObject({ ok: false });
});
it("protects narrow targets against stale authorization, changed scope, stolen session and impersonation", async () => {
  const confirmed = await preview();
  for (const patch of [{ target_id: "delegate" }, { actor: "owner" }, { action: "bind" }, { enabled: "false" }])
    expect((await call({ ...args, ...patch })).ok).toBe(false);
  expect((await call(confirmed, otherHash)).ok).toBe(false);
  await install([{ ...ticket, status: "revoked", revision: 2 }], 2);
  expect((await call(confirmed)).ok).toBe(false);
  await install([{ ...ticket, delegation_id: "assist-2" }], 3);
  expect((await call(confirmed)).ok).toBe(false);
  expect(await active()).toBe(true);
  const mixed = structuredClone(access);
  mixed.users[1].roles!.push("wide");
  await writeFile(accessPath, stringify(mixed));
  expect((await call(args)).ok).toBe(false);
  expect(await active()).toBe(true);
});


it("serves the authorized lifecycle through public MCP and closes the original consumer immediately", async () => {
  const upstream = createServer((req, res) => {
    req.resume();
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { tools: [] } }));
  });
  const listen = async (server: ReturnType<typeof createServer>) => {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    return (server.address() as AddressInfo).port;
  };
  vi.stubEnv("LUCY_PROXY_UPSTREAM_PORT", String(await listen(upstream)));
  const proxy = (await import("../proxy/mcp-proxy.js")).buildProxy().server;
  try {
    const port = await listen(proxy);
    async function rpc(token: string, name?: string, parameters?: Record<string, unknown>) {
      const res = await fetch("http://127.0.0.1:" + port + "/mcp", {
        method: "POST", headers: { "Content-Type": "application/json", authorization: "Bearer " + token },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: name ? "tools/call" : "tools/list",
          params: name ? { name, arguments: parameters } : {} })
      });
      const raw = await res.text();
      for (const text of [caller, consumer, tokenHash, otherHash]) expect(raw.includes(text)).toBe(false);
      return JSON.parse(raw);
    }
    expect((await rpc(consumer)).result.tools.some((t: { name: string }) => t.name === toolName)).toBe(false);
    const listing = await rpc(caller);
    expect(listing.result.tools.map((t: { name: string }) => t.name)).toContain(toolName);
    const pre = await rpc(caller, toolName, args);
    expect(pre.result.data.mode).toBe("preview");
    const { plan_id, confirm_digest } = pre.result.data;
    const body = { ...args, dry_run: false, plan_id, confirm_digest, idempotency_key: randomUUID() };
    const committed = await rpc(caller, toolName, body);
    expect(committed).toMatchObject({ result: { data: { enabled: false, runtimeAck: true } } });
    expect(await rpc(consumer)).toMatchObject({ error: { data: { reason: "agent_disabled" } } });
    expect(await rpc(caller, toolName, body)).toMatchObject({ result: { data: { replayed: true } } });
  } finally {
    await Promise.all([upstream, proxy].map(server => new Promise<void>(resolve => server.close(() => resolve()))));
  }
});


it("refuses a split authority without a native access writer, even when the file would authorize", async () => {
  const authority = createSnapshotOpsAuthority({ raw: stringify(access), revokedTokenHashes: [] });
  expect(await invokeOpsTool({ toolName, userId: "delegate", projectRoot: fixture.root, args, tokenHash, authority }))
    .toMatchObject({ ok: false, error: { code: "ACCESS_CONTROL_WRITER_UNAVAILABLE" } });
  expect(await active()).toBe(true);
});

it("rechecks a bound human's role ceiling instead of relying on the delegation alone", async () => {
  const bound: McpDelegation = { ...ticket, relationship: "bound", subject_account_uid: "owner-1" };
  const authorize = async (roles: string[], generation: number) => {
    const { duty_grants, ...duty_policy } = sealPolicy({ schema_version: 1, mode: "enforced", generation,
      mcp_delegations: [bound], duty_grants: [{ subject_account_uid: "owner-1", grant_id: "duty-1",
        revision: generation, capabilities: bound.capabilities, scope: { ...scope, role_ids: roles } }] });
    const file = parse(original);
    file.admins[0].duty_grants = duty_grants;
    await writeFile(fixture.adminsPath, stringify({ ...file, duty_policy }));
  };
  await authorize(["sales"], 1);
  const confirmed = await preview();
  await authorize(["wide"], 2);
  expect((await call(confirmed)).ok).toBe(false);
  expect(await active()).toBe(true);
});

it("rejects a durable caller revocation after the audit intent and before file effects", async () => {
  const confirmed = await preview();
  const originalRaw = await readFile(accessPath, "utf8");
  const db = await getAuditDb();
  const hold = vi.spyOn(preCommit, "awaitRoleSaveUatPreCommitHold").mockImplementationOnce(async () => {
    db.prepare("INSERT INTO revoked_tokens(token_hash,revoked_at) VALUES(?,?)").run(tokenHash, new Date().toISOString());
  });
  try {
    const result = await call(confirmed);
    expect(hold).toHaveBeenCalledOnce();
    expect(result).toMatchObject({ ok: false, error: { code: "ops_write_rolled_back" } });
    expect((await readFile(accessPath, "utf8")) === originalRaw).toBe(true);
    expect(await active()).toBe(true);
    expect((await call(confirmed)).ok).toBe(false);
  } finally {
    hold.mockRestore();
    db.prepare("DELETE FROM revoked_tokens WHERE token_hash = ?").run(tokenHash);
  }
});

it("preserves the original consumer on file failure and completes a new preview after recovery", async () => {
  const confirmed = await preview();
  const failure = vi.spyOn(accessAudit, "auditedWriteFile").mockRejectedValueOnce(new Error("simulated disk failure"));
  try {
    expect(await call(confirmed)).toMatchObject({ ok: false, error: { code: "ops_write_rolled_back" } });
    expect(failure).toHaveBeenCalledOnce();
    expect(await active()).toBe(true);
  } finally {
    failure.mockRestore();
  }
  expect(await call(await preview())).toMatchObject({ ok: true, data: { runtimeAck: true, enabled: false } });
  expect(await active()).toBe(false);
});

it("serializes simultaneous commits, with a single durable effect for the same key", async () => {
  const db = await getAuditDb();
  const count = () => (db.prepare("SELECT count(*) AS n FROM config_change_log WHERE request_id LIKE 'agent-toggle:%' AND write_status='committed'").get() as {n:number}).n;
  const initial = count();
  const confirmed = await preview();
  const pair = await Promise.all([call(confirmed), call(confirmed)]);
  expect(pair.filter(r => r.ok && !r.data.replayed)).toHaveLength(1);
  expect(await call(confirmed)).toMatchObject({ ok: true, data: { replayed: true } });
  expect(count()).toBe(initial + 1);
});

it("repairs an interrupted operation and audit receipt only from a matching native terminal", async () => {
  const { operationKey } = await import("../ops/ops-idempotency.js");
  const confirmed = await preview();
  expect((await call(confirmed)).ok).toBe(true);
  const db = await getAuditDb();
  const op = operationKey(confirmed.idempotency_key, toolName);
  const nativeAudit = db.prepare(
    "SELECT id, request_id FROM config_change_log WHERE source='mcp:gov_agent_apply' AND request_id LIKE 'agent-toggle:%' ORDER BY id DESC LIMIT 1"
  ).get() as {id: number; request_id: string};
  db.prepare("UPDATE ops_operations SET status='pending', result=NULL WHERE operation_key=?").run(op);
  db.prepare("UPDATE ops_targets SET status='pending', result=NULL WHERE operation_key=?").run(op);
  db.prepare("UPDATE config_change_log SET write_status='pending' WHERE request_id=?").run(op);
  db.prepare("UPDATE config_change_log SET request_id=NULL WHERE id=?").run(nativeAudit.id);
  expect((await call(confirmed)).ok).toBe(false);
  const enable = await preview({ ...args, enabled: true });
  expect(await call(enable)).toMatchObject({ ok: false, error: { code: "ops_operation_recovery_required" } });
  expect(await active()).toBe(false);
  db.prepare("UPDATE config_change_log SET request_id=? WHERE id=?").run(nativeAudit.request_id, nativeAudit.id);
  expect(await call(confirmed)).toMatchObject({ ok: true, data: { replayed: true, runtimeAck: true } });
  expect(await call(confirmed)).toMatchObject({ ok: true, data: { replayed: true } });
  expect(db.prepare("SELECT write_status FROM config_change_log WHERE request_id=?").all(op))
    .toEqual([{write_status:"committed"}, {write_status:"committed"}]);
  expect(await call(enable)).toMatchObject({ ok: true, data: { enabled: true } });
});

const tokenTool = "gov_token_apply";
const expires = (days: number) => new Date(Date.now() + days*86400000).toISOString();
const issue = () => ({ target_id: "reader", action: "issue", label: "mobile", expires_at: expires(1),
  recipient_uid: "recipient", channel_id: "private" });
function credential(args: Record<string, unknown>) {
  return invokeOpsTool({ userId: "delegate", toolName: tokenTool, projectRoot: fixture.root, tokenHash, args });
}
async function credentialPlan(args: Record<string, unknown>) {
  const p = await credential(args);
  if (!p.ok) throw new Error(p.error.code);
  return { ...args, dry_run: false, plan_id: p.data.plan_id, confirm_digest: p.data.confirm_digest, idempotency_key: randomUUID() };
}
async function delegated(targetTool: string, actions: string[], grantActions = actions) {
  const next = structuredClone(access);
  next.roles.helper.allow.ops = [{ ...grant, tools: [targetTool], actions: grantActions }];
  await writeFile(accessPath, stringify(next));
  await install([{ ...ticket, capabilities: actions.map(action => ({ capability_id: targetTool, action, view: "change" })) }]);
  invalidateAccessConfigCache();
}
async function host(run: (state: { received: string[]; verify: number; disconnect: boolean; deny: number; swap: number }) => Promise<void>) {
  const { mkdtemp, chmod, rm, realpath } = await import("node:fs/promises");
  const dir = await realpath(await mkdtemp("/tmp/lucy-c3-"));
  const file = path.join(dir, "receiver.sock");
  const state = { received: [] as string[], verify: 0, disconnect: false, deny: 0, swap: 0 };
  const recipient = { target_id: "reader", target_generation: "reader-1", recipient_uid: "recipient", channel_id: "private" };
  const server = (await import("node:net")).createServer(socket => {
    let buffer = "";
    socket.on("data", chunk => {
      buffer += chunk;
      if (!buffer.includes("\n")) return;
      const msg = JSON.parse(buffer);
      buffer = "";
      if (msg.type === "verify") {
        state.verify++;
        if (state.verify === state.swap) renameSync(file, file + ".old");
        socket.write(JSON.stringify({ ...recipient, challenge: msg.challenge, verified: state.verify !== state.deny }) + "\n");
      } else if (msg.type === "deliver") {
        state.received.push(msg.token);
        if (state.disconnect) return socket.destroy();
        socket.write(JSON.stringify({ ...recipient, operation_id: msg.operation_id, received: true }) + "\n");
      }
    });
  });
  await new Promise<void>((resolve,reject) => server.once("error",reject).listen(file, resolve));
  await chmod(file, 0o600);
  vi.stubEnv("LUCY_PRIVATE_CREDENTIAL_DIR",dir);
  try { await run(state); }
  finally {
    vi.stubEnv("LUCY_PRIVATE_CREDENTIAL_DIR","");
    server.close();
    await rm(dir,{recursive:true,force:true});
  }
}

it("prevents private delivery without a verified receiver, isolated action or live delegation", async () => {
  await delegated(tokenTool,["issue"]);
  vi.stubEnv("LUCY_PRIVATE_CREDENTIAL_DIR","");
  expect(await credential(issue())).toMatchObject({ok:false,error:{code:"private_delivery_unavailable"}});
  await host(async state => {
    expect((await credential({...issue(),channel_id:"changed"})).ok).toBe(false);
    const plan = await credentialPlan(issue());
    await install([],2);
    expect((await credential(plan)).ok).toBe(false);
    expect(state.received).toHaveLength(0);
    await delegated(tokenTool,["issue","renew","revoke"],["renew"]);
    expect((await credential(issue())).ok).toBe(false);
    expect(parse(await readFile(accessPath,"utf8")).users[1].tokens).toHaveLength(1);
  });
});
it("privately delivers exactly once, extends without rotation and irreversibly revokes", async () => {
  await delegated(tokenTool,["issue","renew","revoke"]);
  await host(async state => {
    const plan = await credentialPlan(issue());
    const first = await credential(plan);
    expect(first).toMatchObject({ok:true,data:{delivery:"received",runtimeAck:true,replayed:false}});
    if (!first.ok) throw Error();
    expect(state.received).toHaveLength(1);
    const raw = state.received[0];
    const token_id = first.data.token_id;
    const replay = await credential(plan);
    expect(replay).toMatchObject({ok:true,data:{token_id,plaintext_already_delivered:true,replayed:true}});
    expect(await credential({...plan,recipient_uid:"other"})).toMatchObject({ok:false,error:{code:"IDEMPOTENCY_CONFLICT"}});
    const resolve = async () => createConfirmedTokenHashResolver(await getAccessConfig({fresh:true}),[])(key(raw)).ok;
    expect(await resolve()).toBe(true);
    const renew = { target_id:"reader", action:"renew", token_id, expires_at:expires(3) };
    const extended = await credential(await credentialPlan(renew));
    expect(extended).toMatchObject({ok:true,data:{token_id,expires_at:renew.expires_at}});
    expect((await credential(renew)).ok).toBe(false);
    expect(await resolve()).toBe(true);
    const revoke = await credentialPlan({target_id:"reader",action:"revoke",token_id});
    expect(await resolve()).toBe(true);
    expect(await credential(revoke)).toMatchObject({ok:true,data:{token_id,runtimeAck:true}});
    expect(await resolve()).toBe(false);
    expect(await active()).toBe(true);
    expect(state.received).toHaveLength(1);
    const db = await getAuditDb();
    const publicData = JSON.stringify([first,replay,extended,db.prepare("SELECT * FROM ops_operations").all(),
      db.prepare("SELECT * FROM ops_plans").all(),db.prepare("SELECT * FROM config_change_log").all()]);
    expect(publicData.includes(raw)).toBe(false);
    expect((await readFile(accessPath,"utf8")).includes(raw)).toBe(false);
  });
});
it.each(["withdraw_before_send","swap_before_send","lost_receipt"])("never delivers again after %s", async scenario => {
  await delegated(tokenTool,["issue"]);
  await host(async state => {
    const plan = await credentialPlan(issue());
    state.disconnect = scenario === "lost_receipt";
    state.deny = scenario === "withdraw_before_send" ? state.verify + 3 : 0;
    state.swap = scenario === "swap_before_send" ? state.verify + 3 : 0;
    const result = await credential(plan);
    expect(result).toMatchObject({ok:true,data:{delivery:state.disconnect?"unconfirmed":"not_sent"}});
    expect(await credential(plan)).toMatchObject({ok:true,data:{replayed:true,delivery:state.disconnect?"unconfirmed":"not_sent",plaintext_already_delivered:true}});
    expect(state.received).toHaveLength(state.disconnect?1:0);
  });
});
it("rejects broad mixed assignments and constraints outside the explicit allowlist",async()=>{
  await delegated(toolName, ["bind","constraints"]);
  for(const role_ids of [["sales","wide"],["helper"],["unknown"],[]])
    expect((await call({target_id:"reader",action:"bind",role_ids})).ok).toBe(false);
  expect((await call({target_id:"reader",action:"constraints",constraint:{
    connection_id:"warehouse",source:"orders",column:"region",values:["north"]
  }})).ok).toBe(false);
});

it.each(["durable","ack"])("withholds and never regenerates an issue on %s failure", async edge => {
  await delegated(tokenTool,["issue"]);
  await host(async state => {
    const confirmed = await credentialPlan(issue());
    const fault = edge === "durable"
      ? vi.spyOn(accessAudit,"auditedWriteFile").mockRejectedValueOnce(new Error("injected persistence failure"))
      : vi.spyOn(await import("../proxy/acl.js"),"evaluateRuntimeAck").mockReturnValueOnce(false);
    try {
      expect((await credential(confirmed)).ok).toBe(false);
      expect(fault).toHaveBeenCalled();
    } finally { fault.mockRestore(); }
    expect((await credential(confirmed)).ok).toBe(false);
    expect(state.received).toHaveLength(0);
    expect(parse(await readFile(accessPath,"utf8")).users[1].tokens).toHaveLength(1);
  });
});

it.each([
  "wide", "helper", "system_catalog_explorer", "lucy_admin", "template_config_operator", "lucy_config",
  "system_usage_analyst", "lucy_ops_reader", "template_ops_observer", "lucy_ops_probe_reader",
  "platform-telemetry", "lucy-ops"
])("blocks privileged candidate and mixed current bindings including %s", async risk => {
  const { isBuiltinRoleId, isTelemetryConnectionId } = await import("../../src/lib/builtinIds.js");
  const fixtureAccess = structuredClone(access);
  const agentActions = ["toggle", "bind", "constraints"];
  const credentialActions = ["issue", "renew", "revoke"];
  fixtureAccess.roles.helper.allow.ops = [
    { ...grant, actions: agentActions },
    { ...grant, tools: [tokenTool], actions: credentialActions }
  ];
  const roleId = isTelemetryConnectionId(risk) ? "observer" : risk;
  if (!(roleId in fixtureAccess.roles)) {
    const role = makeRole(["orders"]);
    if (isTelemetryConnectionId(risk)) role.allow.connections.push(risk);
    Object.assign(fixtureAccess.roles, { [roleId]: role });
  }
  await install([{ ...ticket,
    scope: { ...scope, role_ids: isBuiltinRoleId(roleId) ? ["sales"] : ["sales", roleId] },
    capabilities: [
      ...agentActions.map(action => ({ capability_id: toolName, action, view: "change" })),
      ...credentialActions.map(action => ({ capability_id: tokenTool, action, view: "change" }))
    ]
  }]);
  await writeFile(accessPath, stringify(fixtureAccess));
  invalidateAccessConfigCache();
  const bind = { target_id: "reader", action: "bind", role_ids: ["sales", roleId] };
  expect((await call(bind)).ok).toBe(false);
  const prior = await preview();
  await host(async state => {
    const issued = await credentialPlan(issue());
    fixtureAccess.users[1].roles!.push(roleId);
    const before = stringify(fixtureAccess);
    await writeFile(accessPath, before);
    invalidateAccessConfigCache();
    for (const input of [prior, args, { ...args, enabled: true }, { ...bind, role_ids: ["sales"] },
      { action: "delete", target_id: "reader" }]) {
      expect((await call(input)).ok).toBe(false);
    }
    const token_id = createHash("sha256").update("reader\0" + otherHash).digest("hex").slice(0, 24);
    for (const input of [issued, issue(), { target_id: "reader", action: "revoke", token_id },
      { target_id: "reader", action: "renew", token_id, expires_at: expires(5) }]) {
      expect((await credential(input)).ok).toBe(false);
    }
    expect(state.received).toHaveLength(0);
    expect((await readFile(accessPath, "utf8")) === before).toBe(true);
  });
});
