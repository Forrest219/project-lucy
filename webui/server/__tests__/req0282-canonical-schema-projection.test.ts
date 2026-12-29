import { describe, expect, it } from "vitest";
import {
  projectToolsListForProfile,
  translateIncomingToolCall
} from "../mcp/tool-profile.js";
import { filterAndAddAllowedTools } from "../proxy/mcp-proxy.js";
import { validateAndNormalizeReadSourceInput } from "../proxy/read-source-resolution.js";

type RawTool = {
  name: string;
  description?: string;
  inputSchema?: {
    type?: string;
    properties?: Record<string, unknown>;
    required?: string[];
    additionalProperties?: boolean;
    [key: string]: unknown;
  };
  [key: string]: unknown;
};

function upstreamPayload(tools: RawTool[]) {
  return {
    jsonrpc: "2.0",
    id: 1,
    result: { tools }
  };
}

function filteredTools(
  upstreamTools: RawTool[],
  visibleTools: readonly string[]
): RawTool[] {
  const visible = new Set(visibleTools);
  const response = filterAndAddAllowedTools(
    upstreamPayload(upstreamTools),
    visible,
    1,
    "interactive"
  ) as { result: { tools: RawTool[] } };
  return response.result.tools;
}

function canonicalDataSchemaTool(tools: RawTool[]): RawTool {
  const canonical = projectToolsListForProfile(tools, "canonical") as RawTool[];
  expect(canonical.filter((tool) => tool.name === "data_schema_get")).toHaveLength(1);
  return canonical.find((tool) => tool.name === "data_schema_get")!;
}

const entityDetailsTool: RawTool = {
  name: "entity_details",
  description: "Query physical entity details by entities[].table.",
  inputSchema: {
    type: "object",
    properties: {
      entities: {
        type: "array",
        items: {
          type: "object",
          properties: { table: { type: "string" } },
          required: ["table"]
        }
      }
    },
    required: ["entities"],
    additionalProperties: false
  }
};

describe("REQ-0282 LUCY-044 canonical data_schema_get schema projection", () => {
  it("prefers visible local lucy_read_source over upstream entity_details regardless of input order", () => {
    const entityFirst = filteredTools([entityDetailsTool], ["entity_details", "lucy_read_source"]);
    const readerFirst = filteredTools(
      [
        { name: "lucy_read_source", description: "upstream placeholder" },
        entityDetailsTool
      ],
      ["entity_details", "lucy_read_source"]
    );

    expect(entityFirst.map((tool) => tool.name)).toEqual(["entity_details", "lucy_read_source"]);
    expect(readerFirst.map((tool) => tool.name)).toEqual(["lucy_read_source", "entity_details"]);

    const canonicalA = projectToolsListForProfile(entityFirst, "canonical") as RawTool[];
    const canonicalB = projectToolsListForProfile(readerFirst, "canonical") as RawTool[];
    expect(canonicalA).toEqual(canonicalB);
    expect(canonicalA.map((tool) => tool.name)).toEqual(["data_schema_get"]);

    const schema = canonicalDataSchemaTool(entityFirst);
    expect(schema.inputSchema?.required).toEqual(["connectionId", "sourceName"]);
    expect(schema.inputSchema?.properties).toHaveProperty("connectionId");
    expect(schema.inputSchema?.properties).toHaveProperty("sourceName");
    expect(schema.inputSchema?.properties).not.toHaveProperty("entities");
    expect(schema.inputSchema?.properties).not.toHaveProperty("sources");
    expect(schema.description ?? "").not.toMatch(/entities|批量|1–4|sources/i);

    const translated = translateIncomingToolCall("data_schema_get", {
      connectionId: "demo-mysql",
      sourceName: "orders"
    });
    expect(translated.ok).toBe(true);
    if (translated.ok) {
      expect(translated.executionToolName).toBe("lucy_read_source");
      expect(validateAndNormalizeReadSourceInput(translated.executionArgs)).toEqual({
        ok: true,
        input: { connectionId: "demo-mysql", sourceName: "orders" }
      });
    }

    const reparsed = projectToolsListForProfile(canonicalA, "canonical") as RawTool[];
    expect(reparsed).toEqual(canonicalA);
    expect(projectToolsListForProfile(entityFirst, "legacy")).toEqual(entityFirst);
  });

  it("requires view=freshness_only when only lucy_freshness is visible and keeps original dispatch", () => {
    const raw = filteredTools([], ["lucy_freshness"]);
    expect(raw.map((tool) => tool.name)).toEqual(["lucy_freshness"]);

    const canonical = projectToolsListForProfile(raw, "canonical") as RawTool[];
    expect(canonical.map((tool) => tool.name)).toEqual(["data_schema_get"]);
    const schema = canonicalDataSchemaTool(raw);
    expect(schema.inputSchema?.required).toEqual(
      expect.arrayContaining(["connectionId", "sourceName", "view"])
    );
    expect(schema.inputSchema?.properties?.view).toEqual({
      type: "string",
      enum: ["freshness_only"]
    });
    expect(schema.inputSchema?.properties).not.toHaveProperty("nameKind");
    expect(schema.inputSchema?.properties).not.toHaveProperty("sources");
    expect(schema.description ?? "").not.toMatch(/批量|1–4/i);

    const translated = translateIncomingToolCall("data_schema_get", {
      connectionId: "demo-mysql",
      sourceName: "orders",
      view: "freshness_only"
    });
    expect(translated.ok).toBe(true);
    if (translated.ok) {
      expect(translated.executionToolName).toBe("lucy_freshness");
      expect(translated.executionArgs.view).toBe("freshness_only");
    }

    const legacyAlias = translateIncomingToolCall("lucy_freshness", {
      connectionId: "demo-mysql",
      sourceName: "orders"
    });
    expect(legacyAlias.ok).toBe(true);
    if (legacyAlias.ok) {
      expect(legacyAlias.executionToolName).toBe("lucy_freshness");
      expect(legacyAlias.executionArgs).toMatchObject({
        connectionId: "demo-mysql",
        sourceName: "orders"
      });
    }

    expect(projectToolsListForProfile(canonical, "canonical")).toEqual(canonical);
    expect(projectToolsListForProfile(raw, "legacy")).toEqual(raw);
  });

  it("allows optional freshness selection when both reader and freshness are visible", () => {
    const raw = filteredTools([], ["lucy_read_source", "lucy_freshness"]);
    const canonical = projectToolsListForProfile(raw, "canonical") as RawTool[];
    expect(canonical.map((tool) => tool.name)).toEqual(["data_schema_get"]);
    const schema = canonicalDataSchemaTool(raw);
    expect(schema.inputSchema?.required).toEqual(["connectionId", "sourceName"]);
    expect(schema.inputSchema?.properties?.view).toEqual({
      type: "string",
      enum: ["freshness_only"]
    });
    expect(schema.inputSchema?.properties).not.toHaveProperty("entities");
    expect(schema.inputSchema?.properties).not.toHaveProperty("sources");

    const readCall = translateIncomingToolCall("data_schema_get", {
      connectionId: "demo-mysql",
      sourceName: "orders"
    });
    expect(readCall.ok).toBe(true);
    if (readCall.ok) {
      expect(readCall.executionToolName).toBe("lucy_read_source");
      expect(validateAndNormalizeReadSourceInput(readCall.executionArgs).ok).toBe(true);
    }

    const freshnessCall = translateIncomingToolCall("data_schema_get", {
      connectionId: "demo-mysql",
      sourceName: "orders",
      view: "freshness_only"
    });
    expect(freshnessCall.ok).toBe(true);
    if (freshnessCall.ok) {
      expect(freshnessCall.executionToolName).toBe("lucy_freshness");
    }

    expect(projectToolsListForProfile(canonical, "canonical")).toEqual(canonical);
  });

  it("does not fabricate reader schema from entity_details-only visibility", () => {
    const raw = filteredTools([entityDetailsTool], ["entity_details"]);
    expect(raw.map((tool) => tool.name)).toEqual(["entity_details"]);

    const canonical = projectToolsListForProfile(raw, "canonical") as RawTool[];
    expect(canonical).toEqual([]);
    expect(translateIncomingToolCall("entity_details", { entities: [] })).toMatchObject({
      ok: true, executionToolName: "entity_details"
    });
    expect(projectToolsListForProfile(canonical, "canonical")).toEqual(canonical);
    expect(projectToolsListForProfile(raw, "legacy")).toEqual(raw);
  });
});

describe("REQ-0282 single-source dispatch contract", () => {
  const args = { connectionId: "sample", sourceName: "orders" };
  it.each([
    { view: "wrong" }, { view: null }, { entities: ["orders"] },
    { sources: ["orders"] }, { view: "freshness_only", nameKind: "table" },
    { view: "freshness_only", schema: "public" }, { view: "freshness_only", sourceName: "" }
  ])("rejects a conflicting form before dispatch %o", extra => {
    expect(translateIncomingToolCall("data_schema_get", { ...args, ...extra })).toMatchObject({
      ok: false, reason: "invalid_arguments"
    });
  });
});
