import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { trimDiscoveryPayload } from "../proxy/field-exposure-discovery.js";
import { resetFieldExposureRuntimeForTests } from "../proxy/field-exposure.js";

describe("REQ-0246 D3 lucy_read_source dialect hint", () => {
  afterEach(() => {
    resetFieldExposureRuntimeForTests();
  });

  it("adds dialect/dialectHint after trim at the columns node", async () => {
    const result = await trimDiscoveryPayload({
      toolName: "lucy_read_source",
      payload: {
        jsonrpc: "2.0",
        id: "req-1",
        result: {
          columns: [{ name: "中文列名" }, { name: "plain" }],
          rows: []
        }
      },
      connectionId: "sr",
      schema: "dataforai",
      sourceName: "orders",
      carrierKind: "read_source_columns",
      engine: "starrocks"
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const node = (result.payload as {
      result: { dialect: string; dialectHint: { nonAsciiColumns: string[] } };
    }).result;
    expect(node.dialect).toBe("starrocks");
    expect(node.dialectHint.nonAsciiColumns).toEqual(["中文列名"]);
  });

  it("adds no dialect keys for pure MySQL", async () => {
    const payload = {
      jsonrpc: "2.0",
      id: "req-1",
      result: {
        columns: [{ name: "中文列名" }]
      }
    };
    const result = await trimDiscoveryPayload({
      toolName: "lucy_read_source",
      payload,
      connectionId: "mysql",
      schema: "dataforai",
      sourceName: "orders",
      carrierKind: "read_source_columns",
      engine: "mysql"
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const node = (result.payload as typeof payload).result as Record<string, unknown>;
    expect(node.dialect).toBeUndefined();
    expect(node.dialectHint).toBeUndefined();
  });

  it("fail-closed keeps a fixed dialectHint without column names", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "req0246-d3-"));
    const previousRoot = process.env.KTX_PROJECT_ROOT;
    try {
      process.env.KTX_PROJECT_ROOT = root;
      await writeFile(path.join(root, "ktx.yaml"), "connections: {}\n", "utf8");
      const uiDir = path.join(root, ".ktx-ui", "field-exposure");
      await mkdir(uiDir, { recursive: true });
      await writeFile(
        path.join(uiDir, "serving-generation.json"),
        JSON.stringify({
          generationId: "gen-d3",
          upstreamExecutionGenerationId: "gen-d3",
          activatedAt: new Date(0).toISOString(),
          admissionMode: "OPEN",
          expectedSetRequired: true,
          semanticDefinitionDigest: "def",
          indexConsumptionDigest: "idx",
          ledgers: {}
        }),
        "utf8"
      );
      resetFieldExposureRuntimeForTests();

      const result = await trimDiscoveryPayload({
        toolName: "lucy_read_source",
        payload: { result: { columns: [{ name: "中文列名" }] } },
        connectionId: "sr",
        schema: "dataforai",
        sourceName: "orders",
        carrierKind: "read_source_columns",
        engine: "starrocks"
      });
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.dialectHint?.guidance).toContain("字段暴露裁剪失败");
      expect(Object.prototype.hasOwnProperty.call(result.dialectHint ?? {}, "nonAsciiColumns")).toBe(false);
    } finally {
      if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
      else process.env.KTX_PROJECT_ROOT = previousRoot;
      resetFieldExposureRuntimeForTests();
      await rm(root, { recursive: true, force: true });
    }
  });
});
