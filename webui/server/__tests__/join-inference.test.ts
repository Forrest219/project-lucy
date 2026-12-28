import { describe, expect, it } from "vitest";
import { inferJoinSuggestions, parseAuditEdge, toJoinTable, type JoinScope } from "../join-inference.js";
import type { JoinCandidate } from "../joins-sidecar.js";

const scope: JoinScope = { conn: "retail", schema: "sales", table: "orders" };
const column = (name: string, pk = false) => ({ name, type: "number", pk });
const fk = { fromColumn: "customer_id", toTable: "customers", toColumn: "id", constraintName: "orders_customer" };
const orderRecord = { columns: [column("id", true), column("customer_id")], foreignKeys: [fk] };
const orders = toJoinTable(scope, orderRecord, new Set(), "v")!;
const customerScope = { ...scope, table: "customers" };
const customers = toJoinTable(customerScope, { columns: [column("id", true)] }, new Set(), "v")!;
const sql = "SELECT o.id FROM sales.orders AS o LEFT JOIN sales.customers c ON c.id = o.customer_id WHERE c.id = 3";
const edge = parseAuditEdge(sql)!;
const stored: JoinCandidate = {
  ...scope, fromTable: scope.table, confidence: "candidate",
  join: { to: "customers", on: "`customers`.`id` = orders.customer_id", relationship: "many_to_one" }
};

describe("governed relation evidence", () => {
  it("merges FK, successful repeated audit, name and prior decisions, and handles reversed FK direction", () => {
    const inventory = [orders, customers];
    expect(edge).toMatchObject({ key: "customer_id", other: "id", to: "customers" });
    const result = inferJoinSuggestions(scope, inventory, [edge, edge], [stored], new Set());
    expect(result).toEqual([expect.objectContaining({
      relationship: "many_to_one", evidence: ["foreign_key", "audit_sql", "naming", "stored"], fanOutRisk: false
    })]);
    expect(inferJoinSuggestions(customerScope, inventory, [], [], new Set())[0])
      .toMatchObject({ relationship: "one_to_many", fanOutRisk: true });
    expect(inferJoinSuggestions(scope, inventory, [], [], new Set([result[0].id]))).toEqual([]);
    expect(inferJoinSuggestions(scope, inventory, [], [{ ...stored, confidence: "rejected" }], new Set())).toEqual([]);
    expect(inferJoinSuggestions(scope, [{ ...orders, joins: [stored.join] }, customers], [], [], new Set())).toEqual([]);
  });

  it.each([
    sql + "; SELECT 1", sql + " -- invalid", sql.replace("WHERE", "AND c.id = o.id WHERE"),
    sql.replace("sales.orders", "(SELECT * FROM orders)"), sql.replace("o.customer_id", "unbound.customer_id"),
    sql.replace("= o.customer_id", "> o.customer_id"), sql + " UNION SELECT * FROM private"
  ])("skips ambiguity and complex SQL %#", (input) => { expect(parseAuditEdge(input)).toBeUndefined(); });

  it("requires two hits and never crosses connection, schema ambiguity or exposure boundaries", () => {
    const a = { ...orders, foreignKeys: [] };
    expect(inferJoinSuggestions(scope, [a, customers], [edge], [], new Set())[0].evidence).toEqual(["naming"]);
    expect(inferJoinSuggestions(scope, [a, customers], [edge, { ...edge, toSchema: "hr" }], [], new Set())[0].evidence).toEqual(["naming"]);
    const hidden = toJoinTable(scope, orderRecord, new Set(["customer_id"]), "v")!;
    const composite = toJoinTable(customerScope, { columns: [column("id", true), column("other", true)] }, new Set(), "v")!;
    for (const list of [
      [hidden, customers], [orders, { ...customers, conn: "other" }], [orders, composite],
      [orders, customers, { ...customers, schema: "hr" }],
      [orders, toJoinTable(customerScope, { columns: [{ ...column("id", true), type: "string" }] }, new Set(), "v")!]
    ]) expect(inferJoinSuggestions(scope, list, [edge, edge], [stored], new Set())).toEqual([]);
  });

  it("suppresses each part of a compound FK across evidence sources and in both directions", () => {
    for (const constraintName of ["compound", undefined]) {
      const source = { ...orders, foreignKeys: [
        { ...fk, constraintName }, { ...fk, constraintName, fromColumn: "tenant_id", toColumn: "tenant_id" }
      ] };
      for (const route of [scope, customerScope]) {
        expect(inferJoinSuggestions(route, [source, customers], [edge, edge], [stored], new Set())).toEqual([]);
      }
    }
  });

  it("does not group unrelated unnamed foreign keys together", () => {
    const source = { ...orders, foreignKeys: [
      { ...fk, constraintName: undefined }, { ...fk, constraintName: undefined, toTable: "accounts" }
    ] };
    const inventory = [source, customers, { ...customers, table: "accounts", physical: "accounts" }];
    const result = inferJoinSuggestions(scope, inventory, [], [], new Set());
    expect(result).toHaveLength(2);
    expect(result.every(s => s.evidence.includes("foreign_key"))).toBe(true);
  });

  it("does not claim uniqueness without fresh D6 evidence and never exposes sample values", () => {
    const sample = { name: "id", nullRate: 0, approxDistinct: 42, isUniqueCandidate: true, sampleTopValues: ["PRIVATE"] };
    const target = (version: string) => toJoinTable(customerScope, { columns: [column("id")] }, new Set(), "v", () =>
      ({ version, exposedColumns: [sample] }))!;
    const suggest = (version: string) => inferJoinSuggestions(scope, [{ ...orders, foreignKeys: [] }, target(version)], [edge, edge], [], new Set())[0];
    expect(suggest("old")).toMatchObject({ relationship: null, fanOutRisk: true });
    expect(suggest("v")).toMatchObject({ relationship: "many_to_one", sampleBased: true, fanOutRisk: true });
    expect(JSON.stringify(suggest("v"))).not.toContain("PRIVATE");
    const unique = toJoinTable(scope, { columns: [column("customer_id", true)] }, new Set(), "v")!;
    expect(inferJoinSuggestions(scope, [unique, customers], [], [], new Set())[0].relationship).toBe("one_to_one");
  });

  it("returns a deterministic maximum of 20 even when manifests arrive in reverse order", () => {
    const keys = Array.from({ length: 30 }, (_, i) => "dim" + i);
    const source = toJoinTable(scope, { columns: keys.map(k => column(k + "_id")) }, new Set(), "v")!;
    const inventory = [source, ...keys.map(key => ({ ...customers, table: key, physical: key }))];
    const first = inferJoinSuggestions(scope, inventory, [], [], new Set());
    expect(first).toHaveLength(20);
    expect(inferJoinSuggestions(scope, inventory.reverse(), [], [], new Set())).toEqual(first);
  });
});
