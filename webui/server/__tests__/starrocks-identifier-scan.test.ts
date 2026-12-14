import { describe, expect, it } from "vitest";
import {
  hasUnclosedIdentifierQuote,
  maskIdentifierExcerpt,
  scanIdentifierQuotes,
  scanStarRocksSourceIdentifiers,
  STARROCKS_IDENTIFIER_QUOTE_UNCLOSED,
  StarRocksIdentifierQuoteError
} from "../starrocks-identifier-scan";

describe("REQ-0246 D4 — StarRocks static identifier quote scan", () => {
  it("SC-05: unclosed backtick is detected; legal escaped backticks pass", () => {
    expect(hasUnclosedIdentifierQuote("`中文列名")).toBe(true);
    expect(hasUnclosedIdentifierQuote("sum(`金额`)")).toBe(false);
    // `` is an escaped backtick inside an identifier — stays open until the real close.
    expect(hasUnclosedIdentifierQuote("`a``b` + 1")).toBe(false);
    expect(hasUnclosedIdentifierQuote("`a``b + 1")).toBe(true);
  });

  it("SC-05: single-quoted string literals never open a backtick identifier", () => {
    expect(hasUnclosedIdentifierQuote("'`not an identifier`'")).toBe(false);
    expect(hasUnclosedIdentifierQuote("'it''s `ok`'")).toBe(false);
    expect(hasUnclosedIdentifierQuote("'back\\'tick `x`'")).toBe(false);
    expect(hasUnclosedIdentifierQuote("concat('a', `col`)")).toBe(false);
  });

  it("tracks paren depth independently of quote closure", () => {
    expect(scanIdentifierQuotes("sum(`金额`)").parenDepth).toBe(0);
    expect(scanIdentifierQuotes("sum(`金额`").parenDepth).toBe(1);
  });

  it("SC-05: scans all six carriers (manifest + overlay) and reports sourceName + field", () => {
    const issues = scanStarRocksSourceIdentifiers({
      sourceName: "orders",
      manifestTable: {
        columns: [{ name: "a", expr: "`中文" }],
        joins: [{ on: "`a = b", expr: "`c" }]
      },
      overlay: {
        columns: [{ name: "b", expr: "`bad" }],
        measures: [{ name: "m", expr: "sum(`金额)" }],
        segments: [{ name: "s", expr: "`x = 1" }],
        joins: [{ on: "`x", expr: "`y" }]
      }
    });
    expect(issues.map((issue) => issue.field)).toEqual([
      "manifest.columns[0].expr",
      "manifest.joins[0].on",
      "manifest.joins[0].expr",
      "overlay.columns[0].expr",
      "overlay.measures[0].expr",
      "overlay.segments[0].expr",
      "overlay.joins[0].on",
      "overlay.joins[0].expr"
    ]);
    for (const issue of issues) {
      expect(issue.code).toBe(STARROCKS_IDENTIFIER_QUOTE_UNCLOSED);
      expect(issue.sourceName).toBe("orders");
    }
  });

  it("SC-05: legal escaped backticks pass the carrier scan", () => {
    const issues = scanStarRocksSourceIdentifiers({
      sourceName: "orders",
      manifestTable: { columns: [{ name: "a", expr: "`a``b`" }] },
      overlay: { measures: [{ name: "m", expr: "sum(`金额``合计`)" }] }
    });
    expect(issues).toEqual([]);
  });

  it("SC-09: excerpt masks string literals and truncates", () => {
    expect(maskIdentifierExcerpt("concat('secret', `col`")).toBe("concat('***', `col`");
    const long = "a".repeat(200);
    const excerpt = maskIdentifierExcerpt(long);
    expect(excerpt.length).toBeLessThanOrEqual(121);
    expect(excerpt.endsWith("…")).toBe(true);
  });

  it("SC-05: error carries code/status/data with sourceName + field + excerpt", () => {
    const error = new StarRocksIdentifierQuoteError({
      code: STARROCKS_IDENTIFIER_QUOTE_UNCLOSED,
      sourceName: "orders",
      field: "overlay.measures[0].expr",
      excerpt: "sum(`金额"
    });
    expect(error).toBeInstanceOf(Error);
    expect(error.code).toBe(STARROCKS_IDENTIFIER_QUOTE_UNCLOSED);
    expect(error.statusCode).toBe(422);
    expect(error.data).toMatchObject({
      sourceName: "orders",
      field: "overlay.measures[0].expr",
      excerpt: "sum(`金额"
    });
    expect(error.message).toContain("orders");
    expect(error.message).toContain("overlay.measures[0].expr");
  });
});
