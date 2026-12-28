import { describe, expect, it } from "vitest";
import { addCanonicalReadSourceReferences } from "../proxy/read-source-references.js";

function envelope(data: unknown, isError = false) {
  return JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    result: isError
      ? { isError: true, content: [{ type: "text", text: "error" }] }
      : {
          content: [{ type: "text", text: JSON.stringify(data) }],
          structuredContent: data
        }
  });
}

describe("canonical read-source references", () => {
  it("adds copyable source-qualified measures and segments without changing the YAML", () => {
    const yaml = [
      "name: superstore_orders",
      "columns:",
      "  - name: order_date",
      "  - name: region",
      "measures:",
      "  - name: total_sales",
      "  - name: order_count",
      "segments:",
      "  - name: active_rows",
      "  - name: superstore_orders.high_discount"
    ].join("\n");
    const body = envelope({ sourceName: "superstore_orders", yaml });
    const augmented = JSON.parse(addCanonicalReadSourceReferences(body));
    const data = JSON.parse(augmented.result.content[0].text);
    expect(data).toMatchObject({
      sourceName: "superstore_orders",
      yaml,
      qualified_columns: ["superstore_orders.order_date", "superstore_orders.region"],
      qualified_measures: ["superstore_orders.total_sales", "superstore_orders.order_count"],
      qualified_segments: ["superstore_orders.active_rows"]
    });
    expect(augmented.result.structuredContent).toEqual(data);
  });

  it("adds qualified columns when a source declares columns but no measures or segments", () => {
    const yaml = ["name: superstore_people", "columns:", "  - name: person_id", "  - name: region"].join("\n");
    const augmented = JSON.parse(addCanonicalReadSourceReferences(envelope({ sourceName: "superstore_people", yaml })));
    const data = JSON.parse(augmented.result.content[0].text);
    expect(data).toMatchObject({
      qualified_columns: ["superstore_people.person_id", "superstore_people.region"],
      qualified_measures: [],
      qualified_segments: []
    });
  });

  it("leaves failed, malformed and empty payloads unchanged", () => {
    const body = envelope({ sourceName: "orders", yaml: "name: orders\n" });
    expect(addCanonicalReadSourceReferences(body)).toBe(body);
    const failed = envelope({}, true);
    expect(addCanonicalReadSourceReferences(failed)).toBe(failed);
    expect(addCanonicalReadSourceReferences("not json")).toBe("not json");
    const invalidYaml = envelope({ sourceName: "orders", yaml: "measures: [" });
    expect(addCanonicalReadSourceReferences(invalidYaml)).toBe(invalidYaml);
  });
});
