import { serialize, deserialize } from "node:v8";
import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { createHash } from "node:crypto";
import { globalRoleError, globalBindingError, EnabledCatalog } from "../proxy/business-catalog";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { stringify } from "yaml";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Identity } from "../proxy/identity";

const tools = ["lucy_catalog", "lucy_read_source", "lucy_query", "lucy_continue_question", "lucy_begin_question"];
const globalRole = { permission_model_version: 2, allow: { source_scope: "all_business_catalog", tools } };
const legacy = {
  fixed: { permission_model_version: 2, allow: { tools, connections: ["a"],
    tableSelectors: [{ connection: "a", schema: "sales", names: ["orders"], row_access: "all" }] } },
  selected: { permission_model_version: 2, allow: { tools, connections: ["a"], source_scope: "catalog_bound" } },
  system_catalog_explorer: { permission_model_version: 2, allow: { tools, connections: ["*"], source_scope: "catalog_bound" } }
};
const identity = (userId: string): Identity => ({ userId, tokenHashPrefix: "fixture", tokenLabel: "fixture" });
let root: string;
let acl: typeof import("../proxy/acl");
const stages = [
  { a: ["orders"] },
  { a: ["orders", "refunds"] },
  { a: ["orders", "refunds"], b: [] },
  { a: ["orders", "refunds"], b: ["orders"] },
  { a: ["orders", "refunds"], b: ["orders"], c: ["invoices"] },
  { a: ["orders"], b: ["orders"], c: ["invoices"] },
  { a: ["orders"], c: ["invoices"] }
];
const expected = ["a.orders", "a.orders a.refunds", "a.orders a.refunds", "a.orders a.refunds b.orders",
  "a.orders a.refunds b.orders c.invoices", "a.orders b.orders c.invoices", "a.orders c.invoices"];
async function commit(connections: Record<string, string[] | undefined>) {
  const entries = Object.entries(connections).map(([id, names]) => [id, { driver: "mysql",
    enabled_tables: (names ?? []).map(name => "sales." + name) }]);
  await writeFile(path.join(root, "ktx.yaml"), stringify({ connections: Object.fromEntries(entries) }));
  await acl.commitEffectivePolicy();
}
async function access(withGlobal: boolean, revoked = false) {
  const roles = withGlobal ? { ...legacy, executive: globalRole } : legacy;
  const users = Object.keys(legacy).map(role => ({ id: role, role }));
  if (withGlobal) users.push({ id: "ceo", role: revoked ? "fixed" : "executive" }, { id: "cfo", role: "executive" });
  await writeFile(path.join(root, "webui/config/access.yaml"), stringify({ roles, users: users.map(u => ({
    ...u, enabled: true, name: u.id, tokens: []
  })), defaults: { deny_tools: [] } }));
}
async function schema(id: string, tables: string[]) {
  const dir = path.join(root, "semantic-layer", id, "_schema");
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "sales.yaml"), stringify({ tables: Object.fromEntries(
    tables.map(t => [t, { table: "sales." + t, columns: [{ name: "region" }] }])) }));
}
async function publish(ids: string[]) {
  const { readPublishBaseline, writePublishBlob, advancePublishBaseline } = await import("../publish-workbench-state");
  const files: Record<string, string> = {};
  for (const id of ids) {
    const file = "semantic-layer/" + id + "/_schema/sales.yaml";
    const bytes = await readFile(path.join(root, file));
    const digest = createHash("sha256").update(bytes).digest("hex");
    await writePublishBlob(root, digest, bytes);
    files[file] = digest;
  }
  await advancePublishBaseline(root, { files, expectedGeneration: (await readPublishBaseline(root))?.generation ?? 0 });
}
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "rts-"));
  vi.stubEnv("KTX_PROJECT_ROOT", root);
  vi.stubEnv("LUCY_CONTENT_ROOT", ".");
  await mkdir(path.join(root, "webui/config"), { recursive: true });
  await schema("a", ["orders", "refunds", "hidden"]);
  await schema("b", ["orders"]);
  await schema("c", ["invoices"]);
  vi.resetModules();
  acl = await import("../proxy/acl");
  await publish(["a", "b", "c"]);
  acl.resetEffectivePolicyForTests();
});
afterEach(async () => {
  acl.resetEffectivePolicyForTests();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});
async function inspect(id: string, names: string[]) {
  const subject = identity(id);
  const result = await acl.effectivePermissions(subject);
  if (!result.ok) throw new Error(id + " " + result.reason);
  const perms = result.permissions;
  const actual = perms.sources.map(s => s.connectionId + "." + s.sourceName).sort();
  expect(actual, id).toEqual(names);
  for (const name of ["a.orders", "a.refunds", "a.hidden", "b.orders", "c.invoices"]) {
    const [connectionId, sourceName] = name.split(".");
    const check = await acl.check(subject, "lucy_read_source", { connectionId, sourceName });
    expect(check.allowed, id + " " + name).toBe(names.includes(name));
  }
  return { id, tools: perms.tools, ops: perms.opsTools, connections: perms.connections,
    rows: perms.finalRowsBySource, capabilities: perms.capabilities, sources: perms.sources };
}
describe("REQ-0361 catalog transitions", () => {
  it("keeps every legacy grant at T0–T6, including after an independent role is added", async () => {
    const snapshots = [];
    for (const withGlobal of [false, true]) {
      await access(withGlobal);
      const cuts = [];
      for (const [i, stage] of stages.entries()) {
        await commit(stage);
        const names = expected[i].split(" ");
        cuts.push(await Promise.all([
          inspect("fixed", ["a.orders"]), inspect("selected", names.filter(n => n.startsWith("a."))),
          inspect("system_catalog_explorer", names)
        ]));
      }
      snapshots.push(cuts);
    }
    expect(snapshots[1]).toEqual(snapshots[0]);
  });
  it("waits for publication, rejects ambiguous mappings and accepts an empty ready set", async () => {
    await access(true);
    await schema("d", ["sales_total"]);
    await commit({ a: ["orders"], d: ["sales_total"] });
    await inspect("ceo", ["a.orders"]);
    await publish(["a", "b", "c", "d"]);
    await acl.refreshBusinessCatalogPolicy();
    await inspect("ceo", ["a.orders", "d.sales_total"]);
    await writeFile(path.join(root, "semantic-layer/d/_schema/sales.yaml"),
      stringify({ tables: { sales_total: { table: "sales.sales_total" }, alias: { table: "sales.sales_total" } } }));
    await commit({ a: ["orders"], d: ["sales_total"] });
    await inspect("cfo", ["a.orders"]);
    await commit({ a: [], d: [] });
    await inspect("ceo", []);
  });
  it("rejects unsafe role shapes, aliases, tool sets and combined grants", () => {
    expect(globalRoleError(globalRole)).toBeUndefined();
    for (const id of ["lucy_admin", "system_catalog_explorer"]) expect(globalRoleError(globalRole, id)).toBeTruthy();
    for (const mixed of [{ connections: [] }, { tableSelectors: [] }, { ops: [] }, { tables: [] },
      { tools: [] }, { tools: tools.slice(0, 3) }, { tools: [...tools, "*"] }, { tools: [...tools, "data_detail_fetch"] }]) {
      expect(globalRoleError({ ...globalRole, allow: { ...globalRole.allow, ...mixed } })).toBeTruthy();
    }
    const roles = { g: globalRole, ...legacy };
    expect(globalBindingError(roles, ["g"], { delegated_from: "admin" })).toBeTruthy();
    expect(globalBindingError(roles, ["g", "system_catalog_explorer"], {})).toBeTruthy();
    expect(globalBindingError(roles, ["g", "fixed"], {})).toBeUndefined();
  });
  it("requires unambiguous business registration", () => {
    const enabled = new EnabledCatalog();
    for (const id of ["lucy-ops", "sandbox", "internal", "unknown", "duplicate", "duplicate"]) {
      enabled.register(id, { driver: id === "unknown" ? "other" : "mysql", excludedFromBusinessCatalog: id === "internal" } as Parameters<EnabledCatalog["register"]>[1], new Set());
    }
    expect([...enabled.business]).toEqual(["sandbox"]);
  });
  it("transfers the published catalog to the WAL proxy and rejects incomplete or altered evidence", async () => {
    await access(true);
    await commit({ a: ["orders", "refunds"], b: ["orders"] });
    const { parseAccessConfigText } = await import("../proxy/identity");
    const config = parseAccessConfigText(await readFile(path.join(root, "webui/config/access.yaml"), "utf8"));
    const bytes = serialize(acl.captureCommittedAclPreparation()!);
    const copy = () => deserialize(bytes) as import("../proxy/acl").CapturedPreparation;
    const stripped = copy();
    expect(stripped.enabledTables).toBeInstanceOf(Map);
    expect(acl.installConfirmedAclPreparation(config, { ...stripped, businessCatalog: undefined }).ok).toBe(false);
    const changed = copy();
    changed.businessCatalog!.business.add("internal");
    expect(acl.installConfirmedAclPreparation(config, changed).ok).toBe(false);
    const altered = copy();
    expect(acl.installConfirmedAclPreparation(config, { ...altered,
      businessCatalog: { ...altered.businessCatalog!, published: new Set() } }).ok).toBe(false);
    acl.resetEffectivePolicyForTests();
    expect(acl.installConfirmedAclPreparation(config, copy(), { rev: 1 }).ok).toBe(true);
    await inspect("ceo", ["a.orders", "a.refunds", "b.orders"]);
    await inspect("selected", ["a.orders", "a.refunds"]);
  });
  it("cuts off old admissions, keeps unrelated tuples and fences delayed responses after install", async () => {
    await access(true);
    await commit({ a: ["orders", "refunds"] });
    const { beginBusinessCatalogCutoff } = await import("../proxy/business-catalog-cutoff");
    const { beginAuthorizationAdmission, beginGuardedRequest } = await import("../proxy/authorization-barrier");
    const before = beginAuthorizationAdmission();
    const request = (table: string, stamp = beginAuthorizationAdmission()) => {
      const response = new ServerResponse(new IncomingMessage(new Socket()));
      const handle = beginGuardedRequest(identity("ceo"), response, stamp);
      handle.setAuthorizationRefs([{ subjectId: "ceo", tool: "lucy_query",
        sourceKey: "a|sales|" + table + "|sales." + table, rowGrantRef: "all" }]);
      return handle;
    };
    const affected = request("refunds");
    const other = request("orders");
    const finish = await beginBusinessCatalogCutoff("a", ["sales.orders", "sales.refunds"], ["sales.orders"], async () => true);
    expect(finish).toBeDefined();
    expect(affected.sendAdmission()).toBe("revoke");
    expect(other.sendAdmission()).toBe("allow");
    await commit({ a: ["orders"] });
    finish!(acl.captureCommittedAclPreparation()!.policyVersion, true);
    const delayed = request("refunds", before);
    expect(delayed.sendAdmission()).toBe("revoke");
    expect(other.sendAdmission()).toBe("allow");
    affected.release();
    other.release();
    delayed.release();
    await inspect("ceo", ["a.orders"]);
  });
  it("follows ready sources without rewriting bindings and removes access at commit", async () => {
    await access(true);
    const config = path.join(root, "webui/config/access.yaml");
    const before = await readFile(config, "utf8");
    for (const [i, stage] of stages.entries()) {
      await commit(stage);
      for (const id of ["ceo", "cfo"]) await inspect(id, expected[i].split(" "));
    }
    expect(await readFile(config, "utf8")).toBe(before);
    await access(true, true);
    await acl.commitEffectivePolicy();
    await inspect("ceo", ["a.orders"]);
    await inspect("cfo", ["a.orders", "c.invoices"]);
  });
});
