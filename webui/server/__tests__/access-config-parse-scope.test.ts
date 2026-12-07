import { describe, expect, it } from "vitest";
import { stringify } from "yaml";
import { parseAccessConfigText } from "../proxy/identity.js";
import { computeAccessConfigDigest } from "../proxy/acl.js";
import {
  accessConfigParseScopeStats,
  runInAccessConfigParseScope
} from "../proxy/access-config-parse-scope.js";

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
      expect(accessConfigParseScopeStats()).toEqual({ parses: 0, hits: 0, entries: 0 });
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
