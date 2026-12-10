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
});
