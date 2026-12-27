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
import { invalidateAccessConfigCache } from "../proxy/identity.js";
import { resetEffectivePolicyForTests } from "../proxy/acl.js";
import { invokeOpsTool } from "../ops/ops-tools.js";
import { normalizeOpsGrant } from "../ops/ops-grants.js";
import * as preCommit from "../runtime/role-save-uat-hold.js";
import * as accessAudit from "../admin/config-audit-write.js";
import { isFirstControlPlaneWriteGrantTransition } from "../admin/req0161-first-grant.js";
import { createSnapshotOpsAuthority } from "../ops/ops-tools.js";
import { validateRoleShape } from "../admin/roles.js";

const toolName = "gov_role_apply";
const caller = randomBytes(32).toString("hex"), consumer = randomBytes(32).toString("hex");
const key = (value: string) => "sha256:" + createHash("sha256").update(value).digest("hex");
const tokenHash = key(caller), otherHash = key(consumer);
const rowTool = "gov_row_policy_apply";
const scope = { role_ids: ["sales", "copy", "wide"], object_keys: ["sales", "copy", "wide"], agent_ids: ["reader"],
  connection_ids: ["warehouse"], allowed_row_policy_templates: ["east"],
  allowed_sources: ["orders","managers","never","other"].map(table =>
    ({ connection_id: "warehouse", source: "main." + table, capability: "data_query_run" })) };
const ticket: McpDelegation = {
  delegate_agent_id: "delegate", delegation_id: "assist-1", issuer_account_uid: "owner-1",
  object_generation: "delegate-1", relationship: "unbound", status: "active", revision: 1,
  effective_at: new Date(Date.now() - 60_000).toISOString(), expires_at: new Date(Date.now() + 600_000).toISOString(),
  capabilities: ["create","update","bind","unbind"].map(action =>
    ({ capability_id: ["bind","unbind"].includes(action) ? rowTool : toolName, action, view: "change" })), scope
};
const grant = { tools: [toolName], asset_kinds: ["governance"], actions: ["create","update"] };
const makeRole = (names: string[]) => ({ permission_model_version: 2, allow: {
  connections: ["warehouse"], tableSelectors: [{ connection: "warehouse", schema: "main", names, row_access: "all" }],
  tools: ["lucy_query"]
}});
const access = {
  row_policy_templates: { east: { predicates: [{ field:"region", op:"eq", value:"East" }] } },
  roles: { helper: { permission_model_version: 2, allow: { tools: [], ops: [grant, { tools: [rowTool], asset_kinds: ["governance"], actions: ["bind","unbind"] }] } },
    sales: makeRole(["orders"]), wide: makeRole(["orders", "managers","other"]) },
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
    warehouse: { driver: "mysql", enabled_tables: ["main.orders", "main.managers", "main.other"] }
  }}));
  const schema = path.join(fixture.root, "semantic-layer", "warehouse", "_schema");
  await mkdir(schema, { recursive: true });
  await writeFile(path.join(schema, "main.yaml"), stringify({ tables: {
    orders: { table: "main.orders", columns: [{ name: "region" }] }, other: { table: "main.other" }, managers: { table: "main.managers" }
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
const args = { target_id: "sales", action: "update", role: makeRole(["orders","managers"]) };
const bind = { target_id: "sales", action: "bind", connection_id: "warehouse", source: "main.orders", template: "east" };
function call(input: Record<string, unknown>, hash = tokenHash, tool = toolName) {
  return invokeOpsTool({ userId: "delegate", toolName: tool, projectRoot: fixture.root, tokenHash: hash, args: input });
}
async function preview(input: Record<string, unknown> = args, tool = toolName) {
  const result = await call(input, tokenHash, tool);
  if (!result.ok) throw new Error(result.error.code);
  expect(result).toMatchObject({ ok: true, data: { mode: "preview" } });
  const { plan_id, confirm_digest } = result.data as Record<string, string>;
  return { ...input, dry_run: false, plan_id, confirm_digest, idempotency_key: randomUUID() };
}
async function read() { return parse(await readFile(accessPath, "utf8")); }
async function active() { return (await read()).roles.sales.allow.tableSelectors[0].names.length === 1; }

it("requires a supported explicit action, including for aliases and first grant", () => {
  expect(normalizeOpsGrant({ ...grant, tools: ["lucy_ops_role_apply"] })).toMatchObject({ ok: true, value: grant });
  expect(validateRoleShape({ allow: { ops: [grant] } }).ok).toBe(true);
  expect(isFirstControlPlaneWriteGrantTransition({
    previousConfig: { roles: { sales: {} } }, previousRoleIds: ["sales"],
    candidateConfig: { roles: { helper: access.roles.helper } }, candidateRoleIds: ["helper"]
  })).toBe(true);
  for (const actions of [undefined, [], ["read"], ["bind"], ["update", "delete"]]) {
    expect(normalizeOpsGrant({ ...grant, actions }).ok).toBe(false);
    expect(validateRoleShape({ allow: { ops: [{ ...grant, actions }] } }).ok).toBe(false);
  }
});
it("persists the scoped role, reports impact, idempotently replays and keeps credentials out of receipts", async () => {
  const pre = await call(args);
  expect(JSON.stringify(pre)).toContain("reader");
  const confirmed = await preview();
  expect(await call(confirmed)).toMatchObject({ ok: true, data: { runtimeAck: true, role_id: "sales", replayed: false } });
  expect(await active()).toBe(false);
  expect(await call(confirmed)).toMatchObject({ ok: true, data: { replayed: true } });
  expect((await call({ ...confirmed, role: makeRole(["managers"]) })).ok).toBe(false);
  const rows = (await getAuditDb()).prepare("SELECT actor, write_status, new_summary FROM config_change_log WHERE actor_type = 'mcp_control_plane' AND request_id LIKE 'role-write:%'").all() as {new_summary: string}[];
  expect(rows).toMatchObject([{ actor: "delegate", write_status: "committed" }]);
  expect(JSON.parse(rows[0].new_summary)).toMatchObject({ delegation_id: ticket.delegation_id,
    issuer_account_uid: ticket.issuer_account_uid, subject_account_uid: null });
  const projections = JSON.stringify((await getAuditDb()).prepare("SELECT plan,result FROM ops_operations WHERE tool_name = ?").all(toolName));
  for (const value of [otherHash, tokenHash, caller, consumer]) expect(projections.includes(value)).toBe(false);
  await install([], 2);
  expect((await call(confirmed)).ok).toBe(false);
});
it("copies only an approved narrow data role to a fresh id", async () => {
  const confirmed = await preview({ target_id: "copy", action: "create", copy_from: "sales" });
  expect(await call(confirmed)).toMatchObject({ ok: true });
  expect(await call(confirmed)).toMatchObject({ ok: true, data: { replayed: true } });
  expect((await read()).roles.copy).toMatchObject(access.roles.sales);
});
it("binds and unbinds a static template on just one source", async () => {
  expect((await call(await preview())).ok).toBe(true);
  const confirmed = await preview(bind, rowTool);
  expect(await call(confirmed, tokenHash, rowTool)).toMatchObject({ ok: true });
  expect(await call(confirmed, tokenHash, rowTool)).toMatchObject({ ok: true, data: { replayed: true } });
  expect((await read()).roles.sales.allow.tableSelectors).toMatchObject([
    { names: ["managers"], row_access: "all" }, { names: ["orders"], row_access: "scoped", row_policy: { template: "east" } }]);
  expect((await call(args)).ok).toBe(false);
  const unbind = await preview({ ...bind, action: "unbind" }, rowTool);
  expect(await call(unbind, tokenHash, rowTool)).toMatchObject({ ok: true });
  expect((await read()).roles.sales.allow.tableSelectors[1].row_access).toBe("all");
});
it("serves the authorized role change through public MCP including the legacy alias", async () => {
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
    const pre = await rpc(caller, "lucy_ops_role_apply", args);
    expect(pre.result.data.mode).toBe("preview");
    const { plan_id, confirm_digest } = pre.result.data;
    const body = { ...args, dry_run: false, plan_id, confirm_digest, idempotency_key: randomUUID() };
    const committed = await rpc(caller, toolName, body);
    expect(committed).toMatchObject({ result: { data: { role_id: "sales", runtimeAck: true } } });
    expect((await rpc(consumer)).result.tools).toBeDefined();
    expect(await rpc(caller, toolName, body)).toMatchObject({ result: { data: { replayed: true } } });
    const bindPlan = await rpc(caller, "lucy_ops_row_policy_apply", bind);
    expect(bindPlan).toMatchObject({ result: { data: { mode: "preview" } } });
    const approval = bindPlan.result.data;
    expect(await rpc(caller, rowTool, { ...bind, dry_run: false, plan_id: approval.plan_id,
      confirm_digest: approval.confirm_digest, idempotency_key: randomUUID() }))
      .toMatchObject({ result: { data: { action: "bind", runtimeAck: true } } });
  } finally {
    await Promise.all([upstream, proxy].map(server => new Promise<void>(resolve => server.close(() => resolve()))));
  }
}, 20000);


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
  expect(await call(await preview())).toMatchObject({ ok: true, data: { runtimeAck: true, role_id: "sales" } });
  expect(await active()).toBe(false);
}, 15000);

it("serializes simultaneous commits, with a single durable effect for the same key", async () => {
  const db = await getAuditDb();
  const count = () => (db.prepare("SELECT count(*) AS n FROM config_change_log WHERE request_id LIKE 'role-write:%' AND write_status='committed'").get() as {n:number}).n;
  const initial = count();
  const confirmed = await preview();
  const pair = await Promise.all([call(confirmed), call(confirmed)]);
  expect(pair.filter(r => r.ok && !r.data.replayed)).toHaveLength(1);
  expect(await call(confirmed)).toMatchObject({ ok: true, data: { replayed: true } });
  expect(count()).toBe(initial + 1);
});

it("refuses broad, protected, self, incomplete and cross-grant scope with no ACL effect", async () => {
  const originalBytes = await readFile(accessPath, "utf8");
  const partial = makeRole(["orders","never"]);
  for (const patch of [
    { role: partial }, { role: access.roles.wide }, { role: access.roles.helper },
    { target_id: "helper" }, { delegated_from: "owner" }, { target_id: "lucy_admin" },
    { action: "delete" }, { role: { allow: { ...args.role.allow, ops: [grant] } } },
    { role: { allow: { ...args.role.allow, tools: ["data_schema_get"] } } }
  ]) expect((await call({ ...args, ...patch })).ok).toBe(false);
  for (const patch of [{ template: "west" }, { predicates: [] }, { action: "create" }, { source: "main.*" }])
    expect((await call({ ...bind, ...patch }, tokenHash, rowTool)).ok).toBe(false);
  await install(["main.orders","main.managers"].map((source, i) => ({ ...ticket, delegation_id: "ticket-" + i,
    scope: { ...scope, allowed_sources: scope.allowed_sources.filter(s => s.source === source) } })));
  expect((await call(args)).ok).toBe(false);
  expect((await readFile(accessPath, "utf8")) === originalBytes).toBe(true);
});

it("fails closed on expired delegation, role revision, out-of-scope reference or token substitution", async () => {
  const confirm = await preview();
  expect((await call(confirm, otherHash)).ok).toBe(false);
  await install([{ ...ticket, expires_at: new Date(Date.now() - 1000).toISOString() }], 2);
  expect((await call(confirm)).ok).toBe(false);
  await install();
  const updated = structuredClone(access);
  Object.assign(updated.roles.sales, { description: "changed" });
  await writeFile(accessPath, stringify(updated));
  expect((await call(confirm)).ok).toBe(false);
  const another = { ...updated.users[1], id: "outsider", tokens: [] };
  updated.users.push(another);
  await writeFile(accessPath, stringify(updated));
  expect((await call(args)).ok).toBe(false);
  expect(await active()).toBe(true);
});

it("repairs a lost receipt only from a matching native audit and runtime acknowledgement", async () => {
  const { operationKey } = await import("../ops/ops-idempotency.js");
  const confirmed = await preview();
  expect((await call(confirmed)).ok).toBe(true);
  const db = await getAuditDb();
  const op = operationKey(confirmed.idempotency_key, toolName);
  const nativeAudit = db.prepare(
    "SELECT id, request_id FROM config_change_log WHERE source='mcp:gov_role_apply' AND request_id LIKE 'role-write:%' ORDER BY id DESC LIMIT 1"
  ).get() as {id: number; request_id: string};
  db.prepare("UPDATE ops_operations SET status='pending', result=NULL WHERE operation_key=?").run(op);
  db.prepare("UPDATE ops_targets SET status='pending', result=NULL WHERE operation_key=?").run(op);
  db.prepare("UPDATE config_change_log SET write_status='pending' WHERE request_id=?").run(op);
  db.prepare("UPDATE config_change_log SET request_id=NULL WHERE id=?").run(nativeAudit.id);
  expect((await call(confirmed)).ok).toBe(false);
  expect(await call(bind, tokenHash, rowTool)).toMatchObject({ ok: false, error: { code: "ops_operation_recovery_required" } });
  db.prepare("UPDATE config_change_log SET request_id=? WHERE id=?").run(nativeAudit.request_id, nativeAudit.id);
  expect(await call(confirmed)).toMatchObject({ ok: true, data: { replayed: true, runtimeAck: true } });
  expect(await call(confirmed)).toMatchObject({ ok: true, data: { replayed: true } });
  expect(db.prepare("SELECT write_status FROM config_change_log WHERE request_id=?").all(op))
    .toEqual([{write_status:"committed"}, {write_status:"committed"}]);
});
