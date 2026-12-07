import { describe, expect, it } from "vitest";
import { stringify } from "yaml";
import { parseAccessConfigText } from "../proxy/identity.js";
import { computeAccessConfigDigest } from "../proxy/acl.js";
import {
  accessConfigFullProcessStats,
  accessConfigParseScopeStats,
  parseAccessConfigTextInScope,
  runInAccessConfigParseScope
} from "../proxy/access-config-parse-scope.js";
import {
  accessConfigDigestOfDocument,
  accessConfigOfDocument,
  accessConfigDigestOfYaml,
  canonicalizeAccessDocument,
  renderAccessYaml
} from "../proxy/access-config-canonical.js";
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

// ── REQ-0213 B2 / D171-07: canonical helper ≡ the exact YAML round trip ────────

const roundTrip = (document: unknown) => parseAccessConfigText(stringifySafe(document, { lineWidth: 0 }));
const outcomeOf = (run: () => unknown): { value: unknown } | { error: string } => {
  try {
    return { value: run() };
  } catch (error) {
    return { error: `${(error as Error).name}:${(error as { code?: string }).code ?? (error as Error).message}` };
  }
};

function prng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

const TRICKY_STRINGS = [
  "", " ", " lead", "trail ", " \n", "line1 \nline2", "a: b", "- x", "#c", "yes", "null", "~", "1", "1e3", "0x1f", "2026-01-01", "true",
  "multi\nline", "multi\nline\n", "tab\there", "unicode 中文 😀", "quote\"s", "it's", "&anchor", "*alias", "!tag", "<<",
  "{a}", "[b]", "a".repeat(300), "x\n  y\n\n", "key: |\n  v", "\u00a0nbsp", "%d", "@at", "`tick"
];

function randomValue(next: () => number, depth: number): unknown {
  const pick = next();
  if (depth > 3 || pick < 0.35) {
    const kind = Math.floor(next() * 6);
    if (kind === 0) return TRICKY_STRINGS[Math.floor(next() * TRICKY_STRINGS.length)];
    if (kind === 1) return Math.floor(next() * 1000) - 500;
    if (kind === 2) return Number((next() * 1e6).toFixed(Math.floor(next() * 6)));
    if (kind === 3) return next() > 0.5;
    if (kind === 4) return null;
    return [1e21, 1e-7, 0.1 + 0.2, Number.MAX_SAFE_INTEGER, 2 ** 53 + 2][Math.floor(next() * 5)];
  }
  if (pick < 0.65) return Array.from({ length: Math.floor(next() * 4) }, () => randomValue(next, depth + 1));
  const record: Record<string, unknown> = {};
  for (let index = 0, count = Math.floor(next() * 4); index < count; index += 1) {
    const key = next() < 0.5 ? TRICKY_STRINGS[Math.floor(next() * TRICKY_STRINGS.length)]! : `k${Math.floor(next() * 5)}`;
    record[key] = next() < 0.1 ? undefined : randomValue(next, depth + 1);
  }
  return record;
}

describe("canonical access document helpers (D171-07)", () => {
  it("equal the exact YAML round trip (value, digest and errors) over a differential fuzz", () => {
    const next = prng(171_07);
    for (let round = 0; round < 400; round += 1) {
      const document = {
        users: Array.from({ length: Math.floor(next() * 4) }, (_, index) => ({ id: `u${index}`, extra: randomValue(next, 1) })),
        roles: randomValue(next, 1),
        defaults: randomValue(next, 1)
      };
      const expected = outcomeOf(() => roundTrip(document));
      expect(outcomeOf(() => accessConfigOfDocument(document)), `config #${round}`).toEqual(expected);
      expect(outcomeOf(() => accessConfigDigestOfDocument(document)), `digest #${round}`)
        .toEqual("value" in expected ? { value: computeAccessConfigDigest(expected.value as never) } : expected);
    }
  });

  it("falls back to the exact round trip for non-plain values and keeps its errors", () => {
    const unsafe: unknown[] = [
      { users: [], when: new Date("2026-01-01T00:00:00.000Z") },
      { users: [], zero: -0 },
      { users: [], nan: Number.NaN },
      { users: [undefined, { id: "a" }] },
      { users: [], lone: "\ud800" },
      { users: [], control: "a\u0007b" },
      { users: [], ctrl: "a\rb" },
      { users: "not-an-array" },
      { users: [{ id: "a", admin_principal_id: "root" }] },
      { users: [], nested: { admin_principal_id: "root" } },
      Object.assign(Object.create({ inherited: true }), { users: [] })
    ];
    for (const document of unsafe) {
      expect(outcomeOf(() => accessConfigOfDocument(document))).toEqual(outcomeOf(() => roundTrip(document)));
      expect(outcomeOf(() => accessConfigDigestOfDocument(document)))
        .toEqual(outcomeOf(() => computeAccessConfigDigest(roundTrip(document))));
    }
    expect(outcomeOf(() => accessConfigOfDocument({ users: [{ id: "a", admin_principal_id: "root" }] })))
      .toMatchObject({ error: expect.stringContaining("ForbiddenAdminPrincipalError") });
  });

  it("drops undefined object keys exactly like the round trip and never mutates the input", () => {
    const document = Object.freeze({ users: Object.freeze([Object.freeze({ id: "a", gone: undefined, keep: Object.freeze([1, "x"]) })]) });
    const config = accessConfigOfDocument(document);
    expect(config).toEqual(roundTrip(document));
    expect(Object.keys((config.users as unknown as Array<Record<string, unknown>>)[0]!)).toEqual(["id", "keep"]);
    expect(document.users[0]).toHaveProperty("gone", undefined);
  });

  it("canonicalizeAccessDocument returns the reviewed raw, config and digest together", () => {
    const document = { users: [{ id: "a", name: "A" }], roles: { r: { description: "d\ne" } } };
    const canonical = canonicalizeAccessDocument(document);
    expect(canonical.raw).toBe(stringifySafe(document, { lineWidth: 0 }));
    expect(canonical.config).toEqual(roundTrip(document));
    expect(canonical.digest).toBe(computeAccessConfigDigest(roundTrip(document)));
    expect(accessConfigDigestOfYaml(canonical.raw)).toBe(canonical.digest);
  });

  it("falls back to the exact round trip for multiline whitespace-normalized strings like ' \\n'", () => {
    for (const tricky of [" \n", "  \n", "line1 \nline2", "trailing \n\n"]) {
      const doc = { users: [{ id: "a", note: tricky }], roles: { r: { description: tricky } } };
      expect(accessConfigOfDocument(doc)).toEqual(roundTrip(doc));
      expect(accessConfigDigestOfDocument(doc)).toBe(computeAccessConfigDigest(roundTrip(doc)));
    }
  });

  it("isolates permissive YAML parse memo from strict parseAccessConfigText validation", () => {
    const forbidden = "users:\n  - id: u1\n    admin_principal_id: root\n";
    runInAccessConfigParseScope(() => {
      const permissive = parseAccessConfigTextInScope(forbidden, () => ({ users: [{ id: "u1", admin_principal_id: "root" } as never] }), "permissive");
      expect(permissive.users).toHaveLength(1);
      expect(() => parseAccessConfigText(forbidden)).toThrow(/admin_principal_id/i);
    });
  });

  it("memoizes render and digest by object identity inside a scope, and never across objects or scopes", () => {
    const document = { users: [{ id: "a" }], roles: {} };
    runInAccessConfigParseScope(() => {
      const before = accessConfigFullProcessStats();
      expect(before).toEqual({ parses: 0, renders: 0, digests: 0, reconstructions: 0 });
      const first = renderAccessYaml(document);
      expect(renderAccessYaml(document)).toBe(first);
      expect(accessConfigFullProcessStats()).toEqual({ parses: 0, renders: 1, digests: 0, reconstructions: 0 });
      // Equal content, different object: a distinct entry (no content-keyed full-config key).
      renderAccessYaml({ users: [{ id: "a" }], roles: {} });
      expect(accessConfigFullProcessStats()).toEqual({ parses: 0, renders: 2, digests: 0, reconstructions: 0 });
      expect(accessConfigDigestOfDocument(document)).toBe(accessConfigDigestOfDocument(document));
      expect(accessConfigFullProcessStats()).toEqual({ parses: 0, renders: 2, digests: 1, reconstructions: 0 });
    });
    runInAccessConfigParseScope(() => {
      renderAccessYaml(document);
      expect(accessConfigFullProcessStats()).toEqual({ parses: 0, renders: 1, digests: 0, reconstructions: 0 });
    });
    expect(accessConfigFullProcessStats()).toBeUndefined();
  });

  it("keeps at most 3 raw-text entries per scope", () => {
    runInAccessConfigParseScope(() => {
      for (let index = 0; index < 6; index += 1) {
        accessConfigDigestOfYaml(text({ index }));
        parseAccessConfigText(text({ index }));
      }
      expect(accessConfigParseScopeStats()!.entries).toBeLessThanOrEqual(3);
    });
  });
});
