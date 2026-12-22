import { describe, expect, it } from "vitest";
import { projectDetailResult } from "./detail-result-projection.js";

describe("detail result projection", () => {
  it("returns requested fields in order and preserves numeric tokens across carriers", () => {
    const content = '{"headers":["id","city","amount","_lucy_detail_count"],"rows":[[9007199254740993,"A",123456789012345.12345,1],[9007199254740994,"A",null,1]],"answer_verifiability":{"rowCap":{"batchHint":{"field":"t.id"}}}}';
    const wire = '{"jsonrpc":"2.0","id":1,"result":{"content":[{"type":"text","text":' + JSON.stringify(content)
      + '}],"structuredContent":' + content + ',"_meta":{"lucy":{"result":{"columnCount":4},"answer_verifiability":{"rowCap":{"batchHint":{"field":"t.id"}}}}}}}';
    const projected = projectDetailResult(wire, [{ field: "t.city" }, { field: "t.amount" }])!;
    expect(projected).toContain("123456789012345.12345");
    expect(projected).not.toContain("9007199254740993");
    const result = JSON.parse(projected).result;
    expect(JSON.parse(result.content[0].text).headers).toEqual(["city", "amount"]);
    expect(result.structuredContent.rows[1]).toEqual(["A", null]);
    expect(result.structuredContent.answer_verifiability.rowCap.batchHintUnavailable).toBe("key_not_in_projection");
    expect(result._meta.lucy.result.columnCount).toBe(2);
  });

  it("keeps empty-result shape and fails closed on ambiguous headers", () => {
    const wire = JSON.stringify({ result: { content: [{ text: JSON.stringify({ headers: ["id", "name"], rows: [] }) }] } });
    const output = JSON.parse(projectDetailResult(wire, [{ field: "t.name" }])!);
    expect(JSON.parse(output.result.content[0].text)).toEqual({ headers: ["name"], rows: [] });
    expect(projectDetailResult(wire, [{ field: "t.id" }, { field: "t.id" }])).toBeNull();
    expect(projectDetailResult(wire, [{ field: "t.missing" }])).toBeNull();
  });

  it("preserves an upstream RPC error with scalar diagnostic data", () => {
    const wire = '{"jsonrpc":"2.0","id":1,"error":{"code":-32603,"message":"failed","data":"legacy diagnostic"}}';
    expect(projectDetailResult(wire, [{ field: "t.id" }])).toBe(wire);
  });

  it("REQ-0299 SC-06: drops technical count silently with zero disclosure when fallback rows are all uncollapsed (count=1)", () => {
    const content = '{"headers":["dt","uid","platform","_lucy_detail_count"],"rows":[["2026-12-01",1,"Android",1],["2026-12-01",2,"IOS",1]],"answer_verifiability":{"rowCap":{"truncated":false}}}';
    const wire = '{"jsonrpc":"2.0","id":1,"result":{"content":[{"type":"text","text":' + JSON.stringify(content)
      + '}],"structuredContent":' + content + ',"_meta":{"lucy":{"result":{"columnCount":4},"answer_verifiability":{"rowCap":{"truncated":false}}}}}}';
    const projected = projectDetailResult(
      wire,
      [{ field: "t.dt" }, { field: "t.uid" }, { field: "t.platform" }],
      { injectedCountColumn: "_lucy_detail_count", isDirectRawDetail: false }
    )!;
    const parsed = JSON.parse(projected);
    const text = JSON.parse(parsed.result.content[0].text);
    expect(text.headers).toEqual(["dt", "uid", "platform"]);
    expect(text.rows).toEqual([["2026-12-01", 1, "Android"], ["2026-12-01", 2, "IOS"]]);
    expect(text.answer_verifiability.detailRowCollapse).toBeUndefined();
    expect(parsed.result._meta.lucy.detailRowCollapse).toBeUndefined();
    expect(parsed.result._meta.lucy.result.columnCount).toBe(3);
  });

  it("REQ-0299 SC-07: discloses collapse metadata and preserves _row_count when upstream GROUP BY merges duplicate rows", () => {
    const content = '{"headers":["dt","uid","platform","_lucy_detail_count"],"rows":[["2026-12-01",9007199254740993,"Android",2],["2026-12-01",9007199254740994,"IOS",1]],"answer_verifiability":{"rowCap":{"truncated":false}}}';
    const wire = '{"jsonrpc":"2.0","id":1,"result":{"content":[{"type":"text","text":' + JSON.stringify(content)
      + '}],"structuredContent":' + content + ',"_meta":{"lucy":{"result":{"columnCount":4},"answer_verifiability":{"rowCap":{"truncated":false}}}}}}';
    const projected = projectDetailResult(
      wire,
      [{ field: "t.dt" }, { field: "t.uid" }, { field: "t.platform" }],
      { injectedCountColumn: "_lucy_detail_count", isDirectRawDetail: false }
    )!;
    // Large integer tokens remain intact.
    expect(projected).toContain("9007199254740993");
    expect(projected).toContain("9007199254740994");
    const parsed = JSON.parse(projected);
    const text = JSON.parse(parsed.result.content[0].text);
    expect(text.headers).toEqual(["dt", "uid", "platform", "_row_count"]);
    expect(text.rows.map((r: unknown[]) => r[3])).toEqual([2, 1]);
    expect(text.answer_verifiability.detailRowCollapse).toMatchObject({
      rowsCollapsed: true,
      returnedGroups: 2,
      collapsedGroupCount: 1,
      physicalRowsInReturnedGroups: 3,
      rowCountColumn: "_row_count",
      reason: "upstream_groupby_fallback"
    });
    expect(parsed.result.structuredContent.headers).toEqual(["dt", "uid", "platform", "_row_count"]);
    expect(parsed.result._meta.lucy.detailRowCollapse).toMatchObject({
      rowsCollapsed: true,
      physicalRowsInReturnedGroups: 3
    });
    expect(parsed.result._meta.lucy.result.columnCount).toBe(4);
  });

  it("REQ-0299 SC-07: avoids header collision by renaming count column to _lucy_row_count when _row_count is requested", () => {
    const content = '{"headers":["_row_count","platform","_lucy_detail_count"],"rows":[["x","Android",2]],"answer_verifiability":{}}';
    const wire = '{"jsonrpc":"2.0","id":1,"result":{"content":[{"type":"text","text":' + JSON.stringify(content) + '}]}}';
    const projected = projectDetailResult(
      wire,
      [{ field: "t._row_count" }, { field: "t.platform" }],
      { injectedCountColumn: "_lucy_detail_count", isDirectRawDetail: false }
    )!;
    const text = JSON.parse(JSON.parse(projected).result.content[0].text);
    expect(text.headers).toEqual(["_row_count", "platform", "_lucy_row_count"]);
    expect(text.rows).toEqual([["x", "Android", 2]]);
    expect(text.answer_verifiability.detailRowCollapse.rowCountColumn).toBe("_lucy_row_count");
  });

  it("REQ-0299 SC-01/SC-02: keeps duplicate rows and drops technical count for direct raw detail adapters", () => {
    const content = '{"execution_adapter":"lucy_doris_raw_detail","headers":["dt","uid","platform","_lucy_detail_count"],"rows":[["2026-12-01",1,"Android",1],["2026-12-01",1,"Android",1],["2026-12-01",2,"IOS",1]],"answer_verifiability":{"rowCap":{"truncated":false}}}';
    const wire = '{"jsonrpc":"2.0","id":1,"result":{"content":[{"type":"text","text":' + JSON.stringify(content) + '}]}}';
    const projected = projectDetailResult(
      wire,
      [{ field: "t.dt" }, { field: "t.uid" }, { field: "t.platform" }],
      { injectedCountColumn: "_lucy_detail_count", isDirectRawDetail: false }
    )!;
    const text = JSON.parse(JSON.parse(projected).result.content[0].text);
    expect(text.headers).toEqual(["dt", "uid", "platform"]);
    expect(text.rows).toEqual([
      ["2026-12-01", 1, "Android"],
      ["2026-12-01", 1, "Android"],
      ["2026-12-01", 2, "IOS"]
    ]);
    expect(text.answer_verifiability.detailRowCollapse).toBeUndefined();
  });
});
