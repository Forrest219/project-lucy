import { describe, it, expect, vi } from "vitest";
import { parse, stringify } from "yaml";
import { trimDiscoveryPayload } from "../proxy/field-exposure-discovery.js";
import { loadServingGeneration } from "../proxy/field-exposure.js";

const returns = {
  to: "returns",
  on: "orders.id = returns.order_key",
  relationship: "many_to_one",
  source: "formal"
};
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
    payload,
    engine: "mysql",
    toolName: "lucy_read_source",
    connectionId: "c",
    schema: "shop",
    sourceName: "orders",
    snapshot: await loadServingGeneration(),
    relationScope: async () => rights
  };
  const result = await trimDiscoveryPayload(opts);
  if (!result.ok) throw Error(result.reason);
  return (result.payload as ReturnType<typeof envelope>).result;
}
describe("REQ-0339 read-source relationship visibility", () => {
  it.each([[], ["returns"], ["people"], ["returns", "people"]].map((allowed) => ({ allowed })))(
    "keeps precisely the authorized subset $allowed in both carriers",
    async ({ allowed }) => {
      const result = await project(envelope(), scope(allowed));
      for (const copy of [JSON.parse(result.content[0].text), result.structuredContent]) {
        expect(parse(copy.yaml).columns).toEqual([{ name: "id" }]);
        expect(parse(copy.yaml).joins ?? []).toEqual(joins.filter((edge) => allowed.includes(edge.to)));
      }
      for (const edge of joins)
        if (!allowed.includes(edge.to)) expect(JSON.stringify(result)).not.toContain(edge.to);
    }
  );
});

describe("REQ-0339 common representation and authority", () => {
  it("uses the intersection, including extra text copies and missing joins", async () => {
    const input = envelope(carrier(), carrier([returns]));
    input.result.content.push(text(carrier([people])));
    const out = await project(input, scope(["people", "returns"]));
    expect(JSON.stringify(out)).not.toMatch(/returns|people|joins/);
    const partial = envelope(carrier(), { sourceName: "orders", yaml: "name: orders\ncolumns: []" });
    expect(JSON.stringify(await project(partial, scope(["people", "returns"])))).not.toContain("joins");
  });

  it("removes untrusted copies, comments, aliases and expression variants as a unit", async () => {
    const extra = { ...returns, note: "hidden" };
    const dirty = [
      { ...returns, sql: "orders.id = hidden.id" },
      { ...returns, expr: "orders.id = returns.private" },
      { ...returns, to: "orders", on: "orders.id = orders.id" },
      { ...returns, on: "orders.id = returns.order_key OR true" },
      { ...returns, to: "other.returns" },
      { ...returns, to: "unknown" },
      { ...returns, on: "orders.private = returns.order_key" },
      extra,
      { ...extra }
    ];
    const value = carrier(dirty);
    value.yaml += "# hidden\n";
    const input = envelope(value, value);
    Object.assign(input.result, { extra: { joins: dirty, label: "hidden" } });
    const output = await project(input, scope(["returns"], dirty));
    expect(JSON.stringify(output)).not.toMatch(/hidden|private|unknown|other\.returns/);
    expect(parse(output.structuredContent.yaml).joins).toEqual([returns]);
  });

  it("supports quoted compound keys and mapped definitions, preserves legitimate neighbors", async () => {
    const edges = {
      public_edge: {
        to: "returns",
        sql: '"orders"."id" = "returns"."order_key" AND returns.order_key=orders.id'
      },
      hidden_edge: people
    };
    const value = carrier(edges);
    const r = await project(envelope(value, value), scope(["returns"], edges));
    expect(parse(r.structuredContent.yaml).joins).toEqual({ public_edge: edges.public_edge });
    expect(JSON.stringify(r)).not.toMatch(/people|hidden_edge/);
  });

  it("removes unmatched local definitions, including when no snapshot is available", async () => {
    const input = envelope();
    const r = await project(input, scope(["returns", "people"], [people]));
    expect(parse(r.structuredContent.yaml).joins).toEqual([people]);
    const p = await trimDiscoveryPayload({
      toolName: "lucy_read_source",
      engine: "mysql",
      payload: envelope(),
      connectionId: "c",
      schema: "shop",
      sourceName: "orders",
      snapshot: await loadServingGeneration()
    });
    expect(p.ok).toBe(true);
    expect(JSON.stringify(p)).not.toContain("returns");
  });

  it("binds once per response and does no permission work for no-join sources", async () => {
    const scopeWithBind = { ...scope(["people", "returns"]), bind: vi.fn() };
    const resolve = vi.fn(async () => scopeWithBind);
    const input = {
      toolName: "lucy_read_source",
      engine: "mysql",
      sourceName: "orders",
      connectionId: "c",
      schema: "shop",
      snapshot: await loadServingGeneration(),
      relationScope: resolve
    };
    const p = await trimDiscoveryPayload({ ...input, payload: { sourceName: "orders", columns: [] } });
    expect(p.ok).toBe(true);
    expect(resolve).not.toHaveBeenCalled();
    const q = await trimDiscoveryPayload({ ...input, payload: envelope() });
    expect(q.ok).toBe(true);
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(scopeWithBind.bind).toHaveBeenCalledTimes(1);
  });

  it.each(["name: people", "bad: [", "a: &ref [1]\nb: *ref", "x".repeat(4194305)])(
    "fails closed for conflicting, invalid or over-budget YAML",
    async (yaml) => {
      await expect(
        project(envelope(carrier(), { sourceName: "orders", yaml }), scope(["returns"]))
      ).rejects.toThrow("field_exposure_unavailable");
    }
  );
  it("fails closed for a malformed second text copy", async () => {
    const input = envelope();
    input.result.content.push({ type: "text", text: "malformed" });
    await expect(project(input)).rejects.toThrow("field_exposure_unavailable");
  });
});

describe("REQ-0339 response authorization fence", () => {
  it.each(["after projection", "after context delivery"])(
    "does not release pre-revocation bytes %s",
    async (phase) => {
      const barrier = await import("../proxy/authorization-barrier.js");
      const state = await import("../runtime/authorization-write-liveness.js");
      const wire: string[] = [];
      const response = {
        headersSent: false,
        destroyed: false,
        writableEnded: false,
        writeHead(status: number) {
          this.headersSent = true;
          wire.push(String(status));
          return this;
        },
        write(chunk: string) {
          wire.push(String(chunk));
          return true;
        },
        end(chunk: string) {
          this.writableEnded = true;
          if (chunk) wire.push(String(chunk));
          return this;
        },
        destroy() {
          this.destroyed = true;
          return this;
        },
        once() {
          return this;
        },
        on() {
          return this;
        }
      };
      const subjectId = "req0339";
      const handle = barrier.beginGuardedRequest(
        { userId: subjectId, tokenHashPrefix: "req0339" },
        response as unknown as import("node:http").ServerResponse,
        barrier.currentAuthorizationSequence()
      );
      const refs = ["orders", "returns"].map((name) => ({
        subjectId,
        tool: "lucy_read_source",
        sourceKey: `c|shop|${name}|shop.${name}`,
        rowGrantRef: "all"
      }));
      try {
        const permitted = { ...scope(["returns"]), bind: () => barrier.bindMcpAuthorizationRefs(refs) };
        const projected = await barrier.runWithBarrier(handle, () => project(envelope(), permitted));
        expect(JSON.stringify(projected)).toContain("returns");
        const revoke = () =>
          state.putNarrowingGuard({
            schemaVersion: "awl-guard-v1",
            operationId: "r339",
            writerGeneration: 1,
            versionRef: "v1",
            policyRef: "p1",
            effect: "revoke",
            affected: [refs[1]]
          });
        if (phase === "after projection") revoke();
        projected.content.push(text({ context: "supplement" }));
        if (phase === "after context delivery") revoke();
        response.writeHead(200);
        response.end(JSON.stringify(projected));
        expect(wire[0]).toBe("403");
        expect(wire.join("")).not.toMatch(/returns|order_key|supplement/);
      } finally {
        handle.release();
        state.resetAuthorizationWriteLivenessForTests();
      }
    }
  );
});

describe("REQ-0339 relation scope", () => {
  it("resolves only unique published targets with current authority, once per request", async () => {
    const acl = await import("../proxy/acl.js");
    const stale = await import("../semantic-execution-settle.js");
    const { buildCatalogFactIndex } = await import("../proxy/source-ambiguity.js");
    const { readRelationScope, snapshotKey } = await import("../proxy/read-source-resolution.js");
    type ScopeArgs = Parameters<typeof readRelationScope>;
    const source = (sourceName: string, schema = "shop", connectionId = "c") => ({
      sourceName, schema, connectionId, physicalTable: schema + ".t_" + sourceName
    });
    const local = ["orders", "returns", "ambiguous", "disabled", "foreign", "stale", "missing", "blocked"].map(n => source(n));
    const sources = [
      ...local.filter(s => s.sourceName !== "foreign" && s.sourceName !== "disabled"),
      source("ambiguous", "other"), source("foreign", "shop", "other")
    ];
    const resolution = {
      status: "resolved",
      target: { candidate: local[0], aclDecision: { allowed: true } },
      bundle: {
        catalogIndex: buildCatalogFactIndex({ sources, aliases: [], aggregatedMeasures: [] }),
        semanticYamlSnapshot: new Map(local.filter(s => s.sourceName !== "missing").map(s => [
          snapshotKey("c", s.sourceName), { ...s, joins: s.sourceName === "orders" ? joins : [] }
        ])),
        authoritativeSources: new Map(local.map(s => [
          snapshotKey("c", s.sourceName), { columns: new Map([["id", {}]]) }
        ])),
        fieldExposureSnapshot: await loadServingGeneration()
      }
    } as unknown as ScopeArgs[1];
    const grant = vi.fn((key: { sourceName: string }) => key.sourceName === "blocked" ? undefined : ({
      subjectId: "u", tool: "lucy_read_source", sourceKey: key.sourceName, rowGrantRef: "all"
    }));
    const prepare = vi.spyOn(acl, "ordinaryReadSourceGrants").mockResolvedValue(grant);
    const load = vi.spyOn(stale, "semanticStaleKeysForDiscovery").mockResolvedValue(new Set(["c/stale"]));
    try {
      const scope = await readRelationScope({ userId: "u" } as ScopeArgs[0], resolution);
      expect(scope).toBeDefined();
      for (let i = 0; i < 10; i++) {
        expect(scope!.columns("returns")).toEqual(new Set(["id"]));
        for (const target of ["ambiguous", "disabled", "foreign", "missing", "blocked", "stale"]) {
          expect(scope!.columns(target)).toBeUndefined();
        }
      }
      expect(load).toHaveBeenCalledTimes(1);
      expect(prepare).toHaveBeenCalledTimes(1);
      expect(grant.mock.calls.map(([k]) => k.sourceName)).toEqual(["returns", "blocked"]);
    } finally {
      prepare.mockRestore();
      load.mockRestore();
    }
  });

  it("rebuilds direct and nested carriers without following reverse edges or restoring hidden keys", async () => {
    const { projectReadSourceJoins } = await import("../proxy/read-source-joins.js");
    const nested = { sourceName: "orders", columns: [{ name: "id" }], joins };
    const input = { ...nested, structuredContent: { ...nested, extra: { joins } } };
    await projectReadSourceJoins(input, "orders", async () => scope(["returns"]));
    expect(input.joins).toEqual([returns]);
    expect(input.structuredContent.joins).toEqual([returns]);
    expect(JSON.stringify(input)).not.toMatch(/people|extra/);
    for (const hidden of ["orders", "returns"]) {
      const value = { ...nested, joins: [returns] };
      const rights = scope(["returns"]);
      await projectReadSourceJoins(value, "orders", async () => ({
        ...rights, columns: name => name === hidden ? new Set<string>() : rights.columns(name)
      }));
      expect(value).not.toHaveProperty("joins");
      expect(value.columns).toEqual(nested.columns);
    }
  });
});
