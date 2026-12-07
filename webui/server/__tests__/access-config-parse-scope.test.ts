import { describe, expect, it } from "vitest";
import { stringify } from "yaml";
import { parseAccessConfigText } from "../proxy/identity.js";
import { computeAccessConfigDigest } from "../proxy/acl.js";
import {
  accessConfigParseScopeStats,
  memoizeYamlParseInScope,
  runInAccessConfigParseScope
} from "../proxy/access-config-parse-scope.js";
import { accessConfigDigestOfYaml, renderAccessYaml } from "../proxy/access-config-canonical.js";
import { stringifySafe } from "../yaml-safe.js";

const text = (extra: Record<string, unknown> = {}) => stringify({
  users: [{ id: "u1", name: "U1", roles: ["r1"] }],
  roles: { r1: { tables: ["a", "b"] } },
  ...extra
}, { lineWidth: 0 });

describe("access config parse scope", () => {
  it("outside a scope behaves exactly like a plain parse and never memoizes", () => {
    const raw = text();
    const a = parseAccessConfigText(raw);
    const b = parseAccessConfigText(raw);
    expect(a).toEqual(b);
    expect(a).not.toBe(b);
    expect(accessConfigParseScopeStats()).toBeUndefined();
  });

  it("parses one raw text once per scope and hands every caller an independent deep copy", () => {
    const raw = text({ deep: { list: [{ k: 1 }, { k: 2 }] } });
    runInAccessConfigParseScope(() => {
      const first = parseAccessConfigText(raw);
      first.users.push({ id: "mutated" } as never);
      (first as unknown as { deep: { list: unknown[] } }).deep.list.length = 0;
      const second = parseAccessConfigText(raw);
      expect(accessConfigParseScopeStats()).toEqual({ parses: 1, hits: 1, entries: 1 });
      expect(second.users).toHaveLength(1);
      expect((second as unknown as { deep: { list: unknown[] } }).deep.list).toHaveLength(2);
      expect(computeAccessConfigDigest(second)).toBe(computeAccessConfigDigest(parseAccessConfigText(text({ deep: { list: [{ k: 1 }, { k: 2 }] } }))));
    });
  });

  it("a different raw text is a different key, so a changed row can never reuse a stale parse", () => {
    runInAccessConfigParseScope(() => {
      const base = parseAccessConfigText(text());
      const changed = parseAccessConfigText(text({ roles: { r1: { tables: ["a", "b", "c"] } } }));
      expect(computeAccessConfigDigest(base)).not.toBe(computeAccessConfigDigest(changed));
      expect(accessConfigParseScopeStats()).toEqual({ parses: 2, hits: 0, entries: 2 });
    });
  });

  it("never caches a failure: invalid text throws on every call with the same error", () => {
    runInAccessConfigParseScope(() => {
      expect(() => parseAccessConfigText("users: not-a-list")).toThrow("invalid_access_config_shape");
      expect(() => parseAccessConfigText("users: not-a-list")).toThrow("invalid_access_config_shape");
      expect(() => parseAccessConfigText("users: [")).toThrow();
      expect(() => parseAccessConfigText("users: [")).toThrow();
      expect(() => parseAccessConfigText("users: []\nadmin_principal_id: x\n")).toThrow();
      expect(() => parseAccessConfigText("users: []\nadmin_principal_id: x\n")).toThrow();
      expect(accessConfigParseScopeStats()?.parses).toBe(2);
    });
  });

  it("keeps at most three raw texts so one operation cannot pin unbounded configs", () => {
    runInAccessConfigParseScope(() => {
      for (let i = 0; i < 6; i += 1) parseAccessConfigText(text({ marker: i }));
      expect(accessConfigParseScopeStats()?.entries).toBe(3);
    });
  });

  it("each scope is isolated and ends with the operation", async () => {
    const raw = text();
    await Promise.all([
      runInAccessConfigParseScope(async () => { parseAccessConfigText(raw); await Promise.resolve(); parseAccessConfigText(raw); return accessConfigParseScopeStats(); }),
      runInAccessConfigParseScope(async () => { await Promise.resolve(); parseAccessConfigText(raw); return accessConfigParseScopeStats(); })
    ]).then(([a, b]) => {
      expect(a).toEqual({ parses: 1, hits: 1, entries: 1 });
      expect(b).toEqual({ parses: 1, hits: 0, entries: 1 });
    });
    expect(accessConfigParseScopeStats()).toBeUndefined();
  });

  it("a nested scope joins the outer one instead of starting a second cache", () => {
    const raw = text();
    runInAccessConfigParseScope(() => {
      parseAccessConfigText(raw);
      runInAccessConfigParseScope(() => { parseAccessConfigText(raw); });
      expect(accessConfigParseScopeStats()).toEqual({ parses: 1, hits: 1, entries: 1 });
    });
  });

  it("copies equal a fresh parse for YAML types a plain clone could lose", () => {
    const raw = "users: []\nwhen: 2026-01-01T00:00:00Z\nanchor: &a {x: 1}\nref: *a\nweird: !!set {a, b}\n";
    const plain = parseAccessConfigText(raw);
    runInAccessConfigParseScope(() => {
      parseAccessConfigText(raw);
      expect(parseAccessConfigText(raw)).toEqual(plain);
    });
  });
});

describe("split control-plane admin write scope", () => {
  it("opens a parse scope for admin writes, in the handler chain, and never for reads", async () => {
    const { buildServer } = await import("../index.js");
    const app = buildServer({ splitReadOnlyTest: true });
    const seen: Array<[string, boolean]> = [];
    app.addHook("preHandler", async (request) => { seen.push([`pre:${request.method}`, accessConfigParseScopeStats() !== undefined]); });
    app.addHook("onSend", async (request) => { seen.push([`send:${request.method}`, accessConfigParseScopeStats() !== undefined]); });
    await app.ready();
    try {
      await app.inject({ method: "PATCH", url: "/api/admin/agents/uat_agent_001", payload: {} });
      await app.inject({ method: "GET", url: "/api/admin/agents" });
      expect(seen.filter(([k]) => k.endsWith(":PATCH")).map(([, v]) => v)).not.toContain(false);
      expect(seen.filter(([k]) => k.endsWith(":GET")).map(([, v]) => v)).not.toContain(true);
      expect(seen.some(([k]) => k === "send:PATCH")).toBe(true);
    } finally {
      await app.close();
    }
  });
});

describe("canonical render and digest reuse inside the scope", () => {
  const document = () => ({ users: [{ id: "u1", roles: ["r1"], note: "long ".repeat(40) }], roles: { r1: { tables: ["a"] } } });

  it("renders exactly what stringifySafe(lineWidth 0) renders, in and out of a scope", () => {
    const expected = stringifySafe(document(), { lineWidth: 0 });
    expect(renderAccessYaml(document())).toBe(expected);
    runInAccessConfigParseScope(() => {
      expect(renderAccessYaml(document())).toBe(expected);
      expect(renderAccessYaml(document())).toBe(expected);
      expect(accessConfigParseScopeStats("render")).toEqual({ parses: 1, hits: 1, entries: 1 });
    });
  });

  it("does not memoize values whose JSON form could collide with a different YAML rendering", () => {
    runInAccessConfigParseScope(() => {
      const dated = { users: [], at: new Date("2026-01-01T00:00:00.000Z") };
      const plain = { users: [], at: "2026-01-01T00:00:00.000Z" };
      expect(renderAccessYaml(dated)).toBe(stringifySafe(dated, { lineWidth: 0 }));
      expect(renderAccessYaml(plain)).toBe(stringifySafe(plain, { lineWidth: 0 }));
      expect(renderAccessYaml({ users: [], n: -0 })).toBe(stringifySafe({ users: [], n: -0 }, { lineWidth: 0 }));
      expect(renderAccessYaml({ users: [undefined] })).toBe(stringifySafe({ users: [undefined] }, { lineWidth: 0 }));
      expect(accessConfigParseScopeStats("render")).toEqual({ parses: 1, hits: 0, entries: 1 });
    });
  });

  it("digest of a text equals digest(parse(text)) and is recomputed for every different text", () => {
    const raw = renderAccessYaml(document());
    const expected = computeAccessConfigDigest(parseAccessConfigText(raw));
    expect(accessConfigDigestOfYaml(raw)).toBe(expected);
    runInAccessConfigParseScope(() => {
      expect(accessConfigDigestOfYaml(raw)).toBe(expected);
      expect(accessConfigDigestOfYaml(raw)).toBe(expected);
      const other = renderAccessYaml({ ...document(), roles: { r1: { tables: ["a", "b"] } } });
      expect(accessConfigDigestOfYaml(other)).not.toBe(expected);
      expect(accessConfigParseScopeStats("digest")).toEqual({ parses: 2, hits: 1, entries: 2 });
    });
  });

  it("generic YAML parse memo hands out independent copies and never caches a throw", () => {
    let calls = 0;
    const parseOnce = (text: string) => { calls += 1; return JSON.parse(text) as { list: number[] }; };
    runInAccessConfigParseScope(() => {
      const a = memoizeYamlParseInScope("access-yaml", '{"list":[1,2]}', parseOnce);
      a.list.push(3);
      const b = memoizeYamlParseInScope("access-yaml", '{"list":[1,2]}', parseOnce);
      expect(b.list).toEqual([1, 2]);
      expect(calls).toBe(1);
      expect(() => memoizeYamlParseInScope("access-yaml", "{", parseOnce)).toThrow();
      expect(() => memoizeYamlParseInScope("access-yaml", "{", parseOnce)).toThrow();
      expect(calls).toBe(3);
    });
    memoizeYamlParseInScope("access-yaml", '{"list":[1,2]}', parseOnce);
    expect(calls).toBe(4);
  });
});
