import { describe, it, expect, vi } from "vitest";
import { parse, stringify } from "yaml";
import { trimDiscoveryPayload } from "../proxy/field-exposure-discovery.js";
import { loadServingGeneration } from "../proxy/field-exposure.js";

const returns = { to: "returns", on: "orders.id = returns.order_key", relationship: "many_to_one", source: "formal" };
const people = { to: "people", on: "orders.id = people.person_key", relationship: "many_to_one" };
const joins = [returns, people];
function carrier(edges: unknown = joins) {
  return { sourceName: "orders", yaml: stringify({ name: "orders", columns: [{ name: "id" }], joins: edges }) };
}
const text = (x: unknown) => ({ type: "text", text: JSON.stringify(x) });
function envelope(first = carrier(), second = carrier()) {
  return { result: { content: [text(first)], structuredContent: second } };
}
function scope(allowed: string[], definitions: unknown = joins) {
  return {
    definitions,
    columns: vi.fn((name: string) => {
      if (name === "orders") return new Set(["id"]);
      if (!allowed.includes(name)) return undefined;
      return new Set([name === "returns" ? "order_key" : "person_key"]);
    })
  };
}
async function project(payload: unknown, rights = scope([])) {
  const opts = {
    payload, engine: "mysql", toolName: "lucy_read_source", connectionId: "c", schema: "shop",
    sourceName: "orders", snapshot: await loadServingGeneration(),
    relationScope: async () => rights
  };
  const result = await trimDiscoveryPayload(opts);
  if (!result.ok) throw Error(result.reason);
  return (result.payload as ReturnType<typeof envelope>).result;
}
describe("REQ-0339 read-source relationship visibility", () => {
  it.each([[],["returns"],["people"],["returns","people"]].map(allowed => ({ allowed })))(
    "keeps precisely the authorized subset $allowed in both carriers", async ({ allowed }) => {
      const result = await project(envelope(), scope(allowed));
      for (const copy of [JSON.parse(result.content[0].text), result.structuredContent]) {
        expect(parse(copy.yaml).columns).toEqual([{ name: "id" }]);
        expect(parse(copy.yaml).joins ?? []).toEqual(joins.filter(edge => allowed.includes(edge.to)));
      }
      for (const edge of joins) if (!allowed.includes(edge.to)) expect(JSON.stringify(result)).not.toContain(edge.to);
    }
  );
});
