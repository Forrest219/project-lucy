import { createHash } from "node:crypto";
import { mkdtemp, readFile, writeFile, mkdir, rm } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { stringify } from "yaml";
import { afterEach, expect, it, vi } from "vitest";
import type { Identity } from "../proxy/identity";

const tools = ["lucy_catalog", "lucy_query", "lucy_read_source", "lucy_begin_question", "lucy_continue_question"];
const entries: Record<string, string[]>[] = [
  { a: ["orders"] },
  { a: ["orders", "refunds"] },
  { a: ["orders", "refunds"], b: [] },
  { a: ["orders", "refunds"], b: ["orders"] },
  { a: ["orders", "refunds"], b: ["orders"], c: ["invoices"] },
  { a: ["orders"], b: ["orders"], c: ["invoices"] },
  { a: ["orders"], c: ["invoices"] }
];
const ord = { connection: "a", schema: "sales", names: ["orders"], row_access: "all" };
const region = (value: string) => ({ field: "region", op: "eq", value });
const scoped = (value: string) => ({ ...ord, row_access: "scoped", row_policy: { predicates: [region(value)] } });
const fixed = (tableSelectors: unknown[], connections = ["a"], grants = tools) => ({
  permission_model_version: 2, allow: { tools: grants, connections, tableSelectors }
});
let root: string;
afterEach(async () => {
  vi.unstubAllEnvs();
  if (root) await rm(root, { recursive: true, force: true });
});
it.each([
  ["lucy_admin", "lucy-ops", "fixed"],
  ["lucy_admin", "lucy-ops", "wildcard"],
  ["system_catalog_explorer", "platform-telemetry", "fixed"],
  ["system_catalog_explorer", "platform-telemetry", "wildcard"]
])("retains %s / %s (%s) and all legacy subjects through T0–T6", async (builtin, telemetry, variant) => {
  root = await mkdtemp(path.join(os.tmpdir(), "rts-inventory-"));
  vi.stubEnv("KTX_PROJECT_ROOT", root);
  vi.stubEnv("LUCY_CONTENT_ROOT", ".");
  const auditDb = path.join(root, ".ktx-ui/audit.sqlite");
  vi.stubEnv("LUCY_AUDIT_DB", auditDb);
  vi.resetModules();
  const { writeOpsEvidenceDigestStamp } = await import("../ops-evidence/readiness");
  const acl = await import("../proxy/acl");
  acl.resetEffectivePolicyForTests();
  const usage = { connection: telemetry, names: ["ops_calls"], schema: "main", row_access: "all" };
  const roles = {
    [builtin]: variant === "fixed" ? fixed([ord, usage], ["a", telemetry]) :
      { permission_model_version: 2, allow: { tools, connections: ["*"], source_scope: "catalog_bound" } },
    fixed: fixed([ord]),
    wide: fixed([{ ...ord, names: ["orders", "refunds"] }]),
    follow: { permission_model_version: 2, allow: { tools, connections: ["a"], source_scope: "catalog_bound" } },
    prefix: { allow: { tools, connections: ["a"], tableSelectors: [{ connection: "a", schema: "sales", prefix: "ord" }] } },
    east: fixed([scoped("East")]),
    west: fixed([scoped("West")]),
    def: fixed([ord], ["a"], ["lucy_read_source"]),
    ops: { allow: { ops: [{ tools: ["lucy_ops_connection_tables"], asset_kinds: ["governance"], connections: ["a"] }] } },
    usage: fixed([usage], [telemetry])
  };
  const users = [
    ...Object.keys(roles).filter(id => id !== builtin).map(id => ({ id, roles: [id] })),
    ...Array.from({ length: 9 }, (_, i) => ({ id: "custom" + i, role: builtin })),
    { id: "personal", roles: ["wide"], constraints: { sources: [{ connection: "a", names: ["orders"], predicates: [region("East")] }] } },
    { id: "both", roles: ["east", "west"] },
    { id: "mixed", roles: ["def", "east"] },
    { id: "disabled", role: "wide", enabled: false },
    { id: "direct", allow: { tools, connections: ["a"], tables: ["sales.orders"] } }
  ].map(u => ({ enabled: true, tokens: [], name: u.id, ...u }));
  await mkdir(path.join(root, "webui/config"), { recursive: true });
  // Replay exactly the same fixture on the last version that predates G.
  const withGlobal = process.env.RTS_INVENTORY_LEGACY_ONLY !== "1";
  const executives = ["ceo", "cfo"].map(id => ({ id, name: id, enabled: true, tokens: [], role: "executive" }));
  const access = stringify({
    roles: withGlobal ? { ...roles, executive: { permission_model_version: 2, allow: { source_scope: "all_business_catalog", tools } } } : roles,
    users: withGlobal ? [...users, ...executives] : users,
    defaults: { deny_tools: [] }
  });
  const accessFile = path.join(root, "webui/config/access.yaml");
  await writeFile(accessFile, access);
  const files: Record<string, string> = {};
  const { writePublishBlob, advancePublishBaseline } = await import("../publish-workbench-state");
  for (const [id, names] of Object.entries({ a: ["orders", "refunds", "hidden"], b: ["orders"], c: ["invoices"], [telemetry]: ["ops_calls"] })) {
    const schema = id === telemetry ? "main" : "sales";
    const dir = path.join(root, "semantic-layer", id, "_schema");
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, schema + ".yaml"), stringify({ tables: Object.fromEntries(names.map(name => [name, {
      table: id === telemetry ? name : schema + "." + name, columns: [{ name: "region", type: "string" }]
    }])) }));
    const file = "semantic-layer/" + id + "/_schema/" + schema + ".yaml";
    const bytes = await readFile(path.join(root, file));
    const digest = createHash("sha256").update(bytes).digest("hex");
    await writePublishBlob(root, digest, bytes);
    files[file] = digest;
  }
  await advancePublishBaseline(root, { files, expectedGeneration: 0 });
  const records = [];
  const decisions = [];
  for (const [step, stage] of entries.entries()) {
    const connections = Object.fromEntries(Object.entries(stage).map(([id, names]) =>
      [id, { driver: "mysql", schemas: ["sales"], enabled_tables: names.map(t => "sales." + t) }]));
    Object.assign(connections, { [telemetry]: { driver: "sqlite", schemas: ["main"], enabled_tables: ["ops_calls"],
      path: auditDb, database: auditDb, readonly: true } });
    await writeFile(path.join(root, "ktx.yaml"), stringify({ connections }));
    await writeOpsEvidenceDigestStamp(root);
    await acl.commitEffectivePolicy();
    expect(await readFile(accessFile, "utf8")).toEqual(access);
    if (withGlobal) {
      for (const { id } of executives) {
        const result = await acl.effectivePermissions({ userId: id, tokenLabel: "fixture", tokenHashPrefix: "fixture" });
        if (!result.ok) throw new Error(result.reason);
        expect(result.permissions.opsTools).toHaveLength(0);
        const expected = Object.entries(stage).flatMap(([conn, tables]) => tables.map(name => conn + "." + name));
        expect(result.permissions.sources.map(s => s.connectionId + "." + s.sourceName).sort()).toEqual(expected.sort());
      }
    }
    for (const { id } of users) {
      const who: Identity = { userId: id, tokenLabel: "fixture", tokenHashPrefix: "fixture" };
      const result = await acl.effectivePermissions(who);
      const probes = [];
      for (const [connectionId, sourceName] of [["a", "orders"], ["a", "refunds"], ["a", "hidden"],
        ["b", "orders"], ["c", "invoices"], [telemetry, "ops_calls"]]) {
        const check = await acl.check(who, "lucy_read_source", { connectionId, sourceName });
        decisions.push([step, id, connectionId, sourceName, check.allowed, check.reason]);
        probes.push(check.allowed);
      }
      if (!result.ok) {
        expect(id, result.reason).toBe("disabled");
        expect(probes.some(Boolean)).toBe(false);
        records.push({ step, id, reason: result.reason, probes });
        continue;
      }
      expect(id).not.toBe("disabled");
      const p = result.permissions;
      const business = !["ops", "usage"].includes(id);
      const wildcard = variant === "wildcard" && id.startsWith("custom");
      expect(probes, id).toEqual([business, (wildcard || ["wide", "follow", "personal"].includes(id)) && step >= 1 && step <= 4,
        false, wildcard && step >= 3 && step <= 5, wildcard && step >= 4,
        id === "usage" || (variant === "fixed" && id.startsWith("custom"))]);
      if (id === "ops") expect(p.opsTools.length).toBeGreaterThan(0);
      if (["personal", "east", "west", "both"].includes(id)) expect(JSON.stringify(p.finalRowsBySource)).toContain(id === "west" ? "West" : "East");
      records.push({ step, id, probes, tools: p.tools, ops: p.opsTools, rows: p.finalRowsBySource,
        sources: p.sources, capabilities: p.capabilities, connections: p.connections, roleIds: p.roleIds });
    }
  }
  expect(records.length).toBe(7 * 23);
  if (process.env.RTS_INVENTORY_OUT) await writeFile(path.join(process.env.RTS_INVENTORY_OUT, builtin + (variant === "fixed" ? "" : "-wildcard") + ".json"), JSON.stringify({ records, decisions }));
  acl.resetEffectivePolicyForTests();
}, 30000);
