import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  extractRawRowsFromJsonText,
  validateAndNormalizeExactDecimalString,
  validateAndNormalizeExactMonetaryRows
} from "./decimal-precision.js";
import {
  containsExplicitNull,
  DataApiQueryRequestSchema,
  generateDataApiOpenApi31,
  parseCatalogQueryParams,
  parseStrictJsonNoDuplicateKeys
} from "./schema.js";
import {
  DataApiConcurrencyPool,
  PerTokenRateLimiter,
  PreAuthCoarseLimiter,
  RestFixedWindowBudget
} from "./rate-limit.js";
import {
  CATALOG_CURSOR_OUTER_TTL_MS,
  computeCatalogCriteriaDigest,
  RestCatalogCursorCodec
} from "./catalog-cursor.js";

describe("REQ-0198 data-api core modules", () => {
  describe("B4 exact decimal precision", () => {
    it("accepts canonical and lossless zero-padded decimals, bounds, and exact zero", () => {
      expect(validateAndNormalizeExactDecimalString("0")).toEqual({ ok: true, formatted: "0.00", cents: 0n });
      expect(validateAndNormalizeExactDecimalString("0.0000")).toEqual({ ok: true, formatted: "0.00", cents: 0n });
      expect(validateAndNormalizeExactDecimalString("90071992547409.91")).toEqual({
        ok: true,
        formatted: "90071992547409.91",
        cents: 9007199254740991n
      });
      expect(validateAndNormalizeExactDecimalString("9999999999999999.99").ok).toBe(true);
      expect(validateAndNormalizeExactDecimalString("-9999999999999999.99").ok).toBe(true);
      expect(validateAndNormalizeExactDecimalString("-0.10")).toEqual({ ok: true, formatted: "-0.10", cents: -10n });
    });

    it("rejects floats, negative zero, sub-cent digits, out-of-range, scientific notation, and null", () => {
      expect(validateAndNormalizeExactDecimalString(12.34).ok).toBe(false);
      expect(validateAndNormalizeExactDecimalString("-0.00").ok).toBe(false);
      expect(validateAndNormalizeExactDecimalString("0.001").ok).toBe(false);
      expect(validateAndNormalizeExactDecimalString("10000000000000000.00").ok).toBe(false);
      expect(validateAndNormalizeExactDecimalString("1e2").ok).toBe(false);
      expect(validateAndNormalizeExactDecimalString(null).ok).toBe(false);
    });

    it("extracts raw row tokens prior to JSON.parse and rejects non-string monetary cells", () => {
      const rawJson = '{"columns":["ch","net"],"rows":[["online","90071992547409.91"],["store",12.34]]}';
      const tokens = extractRawRowsFromJsonText(rawJson);
      expect(tokens).toEqual([
        [{ kind: "string", raw: "online" }, { kind: "string", raw: "90071992547409.91" }],
        [{ kind: "string", raw: "store" }, { kind: "number", raw: "12.34" }]
      ]);
      const outcome = validateAndNormalizeExactMonetaryRows({
        columns: [
          { field: "s.ch", type: "string" },
          { field: "s.net", type: "decimal", unit: "CNY", precision: 18, scale: 2, exactMonetary: true }
        ],
        rows: [
          ["online", "90071992547409.91"],
          ["store", 12.34]
        ],
        rawRowTokens: tokens
      });
      expect(outcome.ok).toBe(false);
      if (!outcome.ok) expect(outcome.rowIndex).toBe(1);
    });
  });

  describe("Strict JSON, query schema, catalog params, and OpenAPI 3.1", () => {
    it("rejects duplicate JSON keys and explicit null", () => {
      expect(parseStrictJsonNoDuplicateKeys('{"a":1,"a":2}').ok).toBe(false);
      const valid = parseStrictJsonNoDuplicateKeys('{"connectionId":"c1","measures":["s.m1"]}');
      expect(valid.ok).toBe(true);
      expect(containsExplicitNull({ a: [1, null] })).toBe(true);
      expect(containsExplicitNull({ a: [1, "x"] })).toBe(false);
    });

    it("rejects detail mode, page, offset, cursor, ad-hoc measures, and extra keys", () => {
      expect(DataApiQueryRequestSchema.safeParse({ connectionId: "c1", measures: ["s.m1"] }).success).toBe(true);
      expect(DataApiQueryRequestSchema.safeParse({ connectionId: "c1", mode: "detail", measures: ["s.m1"] }).success).toBe(false);
      expect(DataApiQueryRequestSchema.safeParse({ connectionId: "c1", measures: ["s.m1"], page: 1 }).success).toBe(false);
      expect(DataApiQueryRequestSchema.safeParse({ connectionId: "c1", measures: ["s.m1"], offset: 10 }).success).toBe(false);
      expect(DataApiQueryRequestSchema.safeParse({ connectionId: "c1", measures: ["s.m1"], cursor: "abc" }).success).toBe(false);
      expect(DataApiQueryRequestSchema.safeParse({ connectionId: "c1", measures: [] }).success).toBe(false);
      expect(DataApiQueryRequestSchema.safeParse({ connectionId: "c1", measures: [{ expr: "sum(x)", name: "y" }] }).success).toBe(false);
      expect(DataApiQueryRequestSchema.safeParse({ connectionId: "c1", measures: ["s.m1"], sql: "SELECT 1" }).success).toBe(false);
    });

    it("enforces mutual exclusion between list and targeted catalog params", () => {
      expect(parseCatalogQueryParams(new URLSearchParams("connectionId=c1&source=orders")).ok).toBe(true);
      expect(parseCatalogQueryParams(new URLSearchParams("connectionId=c1&source=orders&limit=10")).ok).toBe(false);
      expect(parseCatalogQueryParams(new URLSearchParams("source=orders")).ok).toBe(false);
      expect(parseCatalogQueryParams(new URLSearchParams("scope=sources&connectionId=c1&limit=1")).ok).toBe(true);
      expect(parseCatalogQueryParams(new URLSearchParams("scope=connections&connectionId=c1")).ok).toBe(false);
      expect(parseCatalogQueryParams(new URLSearchParams("foo=bar")).ok).toBe(false);
    });

    it("generates a valid OpenAPI 3.1.0 document with all 3 paths and zero drift from committed contract", () => {
      const doc = generateDataApiOpenApi31();
      expect(doc.openapi).toBe("3.1.0");
      const paths = doc.paths as Record<string, unknown>;
      expect(Object.keys(paths).sort()).toEqual([
        "/api/v1/data/catalog",
        "/api/v1/data/openapi.json",
        "/api/v1/data/query"
      ]);
      const contractPath = path.resolve(process.cwd(), "../docs/contracts/data-api-openapi-3.1.json");
      const committed = JSON.parse(readFileSync(contractPath, "utf8"));
      expect(committed).toEqual(doc);
    });
  });

  describe("Rate limiting, concurrency pool, and 300s fixed window budget", () => {
    it("enforces coarse IP/global limits, per-token burst, concurrency cap, and 300s budget", () => {
      const t0 = 1_700_000_000_000;
      const coarse = new PreAuthCoarseLimiter({ globalPerMin: 5, perIpPerMin: 2, nowMs: t0, enablePeriodicLog: false });
      expect(coarse.check("10.0.0.1", t0).ok).toBe(true);
      expect(coarse.check("10.0.0.1", t0).ok).toBe(true);
      expect(coarse.check("10.0.0.1", t0).ok).toBe(false);
      expect(coarse.getSnapshot().totalRejected).toBe(1);
      coarse.close();

      const perToken = new PerTokenRateLimiter({ burst: 2, refillPerSec: 1 });
      expect(perToken.tryTake("tok1", t0).ok).toBe(true);
      expect(perToken.tryTake("tok1", t0).ok).toBe(true);
      expect(perToken.tryTake("tok1", t0).ok).toBe(false);
      expect(perToken.tryTake("tok1", t0 + 1000).ok).toBe(true);

      const pool = new DataApiConcurrencyPool(4, 6);
      expect(pool.maxConcurrency).toBe(3);
      const r1 = pool.tryAcquire();
      const r2 = pool.tryAcquire();
      const r3 = pool.tryAcquire();
      expect(pool.tryAcquire()).toBeNull();
      r1?.();
      expect(pool.tryAcquire()).not.toBeNull();
      r2?.();
      r3?.();

      const budget = new RestFixedWindowBudget({ windowMs: 300_000, queryLimit: 2, metadataLimit: 3 });
      const b1 = budget.reserve({ agentId: "a1", tokenHash: "h1", pool: "query", workloadClass: "interactive", integrationExempt: true, nowMs: t0 });
      const b2 = budget.reserve({ agentId: "a1", tokenHash: "h1", pool: "query", workloadClass: "interactive", integrationExempt: true, nowMs: t0 });
      expect(b1.ok && b2.ok).toBe(true);
      const b3 = budget.reserve({ agentId: "a1", tokenHash: "h1", pool: "query", workloadClass: "interactive", integrationExempt: true, nowMs: t0 });
      expect(b3.ok).toBe(false);
      if (b2.ok) b2.refund();
      expect(budget.reserve({ agentId: "a1", tokenHash: "h1", pool: "query", workloadClass: "interactive", integrationExempt: true, nowMs: t0 }).ok).toBe(true);

      // Integration with exemption never blocks
      for (let i = 0; i < 10; i++) {
        expect(budget.reserve({ agentId: "a2", tokenHash: "h2", pool: "query", workloadClass: "integration", integrationExempt: true, nowMs: t0 }).ok).toBe(true);
      }
    });
  });

  describe("B2 authenticated catalog cursor & TTL", () => {
    it("computes min(inner, outer) TTL and classifies 400/409/410 accurately", () => {
      const codec = new RestCatalogCursorCodec();
      const t0 = 1_700_000_000_000;
      const criteriaDigest = computeCatalogCriteriaDigest({ scope: "sources", connectionId: "c1", limit: 1 });
      const sealed = codec.seal(
        {
          agentId: "a1",
          tokenHash: "h1",
          criteriaDigest,
          permissionSnapshotHash: "perm1",
          policyVersion: "wal-1",
          semanticVersion: "rel-1:dig-1",
          sourceMapVersion: "sm-1",
          innerCursorId: "inner-1",
          innerExpiresAtMs: t0 + 300_000,
          outerExpiresAtMs: t0 + CATALOG_CURSOR_OUTER_TTL_MS
        },
        t0 + 20_000
      );
      expect(sealed).not.toBeNull();
      expect(sealed!.catalogCursorTtlMs).toBe(280_000);

      // Valid open
      const ok = codec.openAndValidate(sealed!.cursor, {
        agentId: "a1",
        tokenHash: "h1",
        criteriaDigest,
        permissionSnapshotHash: "perm1",
        policyVersion: "wal-1",
        semanticVersion: "rel-1:dig-1",
        sourceMapVersion: "sm-1",
        nowMs: t0 + 50_000
      });
      expect(ok.ok).toBe(true);

      // Wrong token -> 400 INVALID_CURSOR
      const wrongTok = codec.openAndValidate(sealed!.cursor, {
        agentId: "a1",
        tokenHash: "h2",
        criteriaDigest,
        permissionSnapshotHash: "perm1",
        policyVersion: "wal-1",
        semanticVersion: "rel-1:dig-1",
        sourceMapVersion: "sm-1",
        nowMs: t0 + 50_000
      });
      expect(wrongTok.ok).toBe(false);
      if (!wrongTok.ok) expect(wrongTok.httpStatus).toBe(400);

      // Permission widened -> 409 CURSOR_STALE
      const stale = codec.openAndValidate(sealed!.cursor, {
        agentId: "a1",
        tokenHash: "h1",
        criteriaDigest,
        permissionSnapshotHash: "perm2",
        policyVersion: "wal-2",
        semanticVersion: "rel-1:dig-1",
        sourceMapVersion: "sm-1",
        nowMs: t0 + 50_000
      });
      expect(stale.ok).toBe(false);
      if (!stale.ok) expect(stale.httpStatus).toBe(409);

      // Expired -> 410 CURSOR_EXPIRED
      const expired = codec.openAndValidate(sealed!.cursor, {
        agentId: "a1",
        tokenHash: "h1",
        criteriaDigest,
        permissionSnapshotHash: "perm1",
        policyVersion: "wal-1",
        semanticVersion: "rel-1:dig-1",
        sourceMapVersion: "sm-1",
        nowMs: t0 + 300_000
      });
      expect(expired.ok).toBe(false);
      if (!expired.ok) expect(expired.httpStatus).toBe(410);

      // Key rotation on disable/restart -> 400 INVALID_CURSOR
      codec.rotateKey();
      const rotated = codec.openAndValidate(sealed!.cursor, {
        agentId: "a1",
        tokenHash: "h1",
        criteriaDigest,
        permissionSnapshotHash: "perm1",
        policyVersion: "wal-1",
        semanticVersion: "rel-1:dig-1",
        sourceMapVersion: "sm-1",
        nowMs: t0 + 50_000
      });
      expect(rotated.ok).toBe(false);
      if (!rotated.ok) expect(rotated.httpStatus).toBe(400);
    });
  });
});
