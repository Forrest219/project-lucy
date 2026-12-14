import { describe, expect, it, beforeEach } from "vitest";
import {
  applyDialectRecovery,
  buildStarRocksDialectHint,
  classifyUpstreamDialectError,
  consumeDialectHint,
  dialectConvergenceKey,
  dialectTurnScope,
  enrichPayloadWithStarRocksDialect,
  extractUpstreamSqlServerErrorNumber,
  hasSqlServerDialectSignal,
  resetDialectHintConvergenceForTests,
  starRocksFailClosedDialectHint,
  SQLSERVER_MISSING_SCHEMA_HINT
} from "../proxy/upstream-dialect.js";

const traceId = "trace-req0246";

function errorEnvelope(data: unknown, message = "upstream failed"): unknown {
  return {
    jsonrpc: "2.0",
    id: "req-1",
    error: { code: -32000, message, data }
  };
}

describe("REQ-0246 D2 extractUpstreamSqlServerErrorNumber", () => {
  it("reads envelope error.data.errorNumber / number / sqlState", () => {
    expect(extractUpstreamSqlServerErrorNumber(errorEnvelope({ errorNumber: 208 }))).toBe(208);
    expect(extractUpstreamSqlServerErrorNumber(errorEnvelope({ number: "208" }))).toBe(208);
    expect(extractUpstreamSqlServerErrorNumber(errorEnvelope({ sqlState: "208" }))).toBe(208);
  });

  it("reads result.structuredContent without assuming result.error exists", () => {
    expect(extractUpstreamSqlServerErrorNumber({
      jsonrpc: "2.0",
      id: "req-1",
      result: { isError: true, structuredContent: { errorNumber: 208 } }
    })).toBe(208);
  });

  it("reads result.content[].text JSON blobs", () => {
    expect(extractUpstreamSqlServerErrorNumber({
      jsonrpc: "2.0",
      id: "req-1",
      result: {
        isError: true,
        content: [{ type: "text", text: JSON.stringify({ error: { data: { errorNumber: 208 } } }) }]
      }
    })).toBe(208);
  });

  it("keeps nested result error codes inside failed MCP text", () => {
    expect(extractUpstreamSqlServerErrorNumber({
      result: {
        isError: true,
        content: [{ type: "text", text: JSON.stringify({ result: { structuredContent: { errorNumber: 208 } } }) }]
      }
    })).toBe(208);
  });
});

describe("R2 — dialect diagnostics stay within failed error carriers", () => {
  const messages = ["Unexpected input '(' near aggregate", "Invalid object name 'BIODS.orders'."];

  it.each(["sqlserver", "starrocks"])("preserves successful %s query data containing error text", (engine) => {
    for (const isError of [undefined, false]) {
      const data = { columns: ["message", "errorNumber"], rows: messages.map((message) => [message, 208]) };
      const payload = {
        jsonrpc: "2.0", id: "success", result: {
          ...(isError === undefined ? {} : { isError }),
          structuredContent: data,
          content: [{ type: "text", text: JSON.stringify(data) }]
        }
      };
      expect(classifyUpstreamDialectError({ engine, payload })).toBeNull();
      expect(hasSqlServerDialectSignal(payload)).toBe(false);
      expect(extractUpstreamSqlServerErrorNumber(payload)).toBeUndefined();
    }
  });

  it.each(["sqlserver", "starrocks"])("ignores %s data rows even when the response failed", (engine) => {
    const data = { columns: ["message"], rows: messages.map((message) => ({ message, errorNumber: 208 })) };
    const payload = {
      result: {
        isError: true,
        structuredContent: data,
        data,
        content: [{ type: "text", text: JSON.stringify(data) }]
      }
    };
    expect(classifyUpstreamDialectError({ engine, payload })).toBeNull();
    expect(hasSqlServerDialectSignal(payload)).toBe(false);
    expect(extractUpstreamSqlServerErrorNumber(payload)).toBeUndefined();
  });

  it("does not inspect arbitrary failure properties or generated SQL", () => {
    const payload = {
      result: {
        isError: true,
        structuredContent: {
          message: "connection reset",
          sql: "SELECT 'Unexpected input' AS message",
          extra: { message: messages[1], errorNumber: 208 }
        }
      }
    };
    expect(classifyUpstreamDialectError({ engine: "starrocks", payload })).toBeNull();
    expect(classifyUpstreamDialectError({ engine: "sqlserver", payload })).toBeNull();
    expect(extractUpstreamSqlServerErrorNumber(payload)).toBeUndefined();
  });

  it.each([
    { engine: "sqlserver", failure: { error: { data: { errorNumber: 208 }, message: messages[1] } }, subtype: "sqlserver_missing_schema" },
    { engine: "starrocks", failure: { ok: false, message: messages[0] }, subtype: "starrocks_unexpected_paren" }
  ])("recognizes an explicit $engine failure in MCP JSON text without an outer error flag", ({ engine, failure, subtype }) => {
    const payload = { result: { content: [{ type: "text", text: JSON.stringify(failure) }] } };
    expect(classifyUpstreamDialectError({ engine, payload })?.subtype).toBe(subtype);
  });

  it.each([
    { engine: "sqlserver", payload: { message: messages[1], errorNumber: 208 }, subtype: "sqlserver_missing_schema" },
    { engine: "starrocks", payload: new Error(messages[0]), subtype: "starrocks_unexpected_paren" }
  ])("keeps bare $engine driver errors supported", ({ engine, payload, subtype }) => {
    expect(classifyUpstreamDialectError({ engine, payload })?.subtype).toBe(subtype);
  });

  it("does not let partial rows contradict a real SQL Server diagnostic", () => {
    const payload = {
      result: {
        isError: true,
        structuredContent: {
          errorNumber: 208,
          message: messages[1],
          rows: [{ message: "Invalid object name 'BIODS.dbo.orders'." }]
        }
      }
    };
    expect(classifyUpstreamDialectError({ engine: "sqlserver", payload })?.subtype)
      .toBe("sqlserver_missing_schema");
  });
});

describe("REQ-0246 D2 SQL Server 208 attribution", () => {
  it("attributes a two-part unknown schema to sqlserver_missing_schema", () => {
    const payload = errorEnvelope(
      { errorNumber: 208 },
      "Invalid object name 'BIODS.uss_instance_info'."
    );
    expect(hasSqlServerDialectSignal(payload)).toBe(true);
    expect(classifyUpstreamDialectError({ engine: "sqlserver", payload })).toMatchObject({
      tag: "upstream_dialect_error:sqlserver_missing_schema",
      engine: "sqlserver",
      subtype: "sqlserver_missing_schema",
      owner: "governance",
      action: "handoff",
      retryable: false
    });
  });

  it("does not attribute a three-part object name even with 208", () => {
    const payload = errorEnvelope(
      { errorNumber: 208 },
      "Invalid object name 'BIDM.dbo.dm_app_test_voucher_sum'."
    );
    expect(classifyUpstreamDialectError({ engine: "sqlserver", payload })).toBeNull();
  });

  it("does not attribute a known two-part schema even with 208", () => {
    const payload = errorEnvelope({ errorNumber: 208 }, "Invalid object name 'dbo.orders'.");
    expect(classifyUpstreamDialectError({ engine: "sqlserver", payload })).toBeNull();
    expect(classifyUpstreamDialectError({
      engine: "sqlserver",
      payload,
      knownSchemas: new Set(["bidm"])
    })).toBeNull();
  });

  it("falls back to controlled text only when no structured code exists", () => {
    const payload = errorEnvelope(undefined, "Invalid object name 'BIDM.dm_app_test_voucher_sum'.");
    expect(classifyUpstreamDialectError({ engine: "sqlserver", payload })).toMatchObject({
      tag: "upstream_dialect_error:sqlserver_missing_schema"
    });
    expect(classifyUpstreamDialectError({
      engine: "sqlserver",
      payload: errorEnvelope(undefined, "connection reset by peer")
    })).toBeNull();
    expect(classifyUpstreamDialectError({
      engine: "sqlserver",
      payload: errorEnvelope({ number: 23000 }, "Invalid object name 'BIDM.dm_app_test_voucher_sum'.")
    })).toBeNull();
  });

  it("accepts the controlled Chinese 208 text shape", () => {
    const payload = errorEnvelope(undefined, "对象名 'BIODS.uss_instance_info' 无效。");
    expect(classifyUpstreamDialectError({ engine: "sqlserver", payload })).toMatchObject({
      tag: "upstream_dialect_error:sqlserver_missing_schema"
    });
  });

  it("writes handoff recovery, retryable=false, _meta mirrors and a fixed hint", () => {
    const payload = errorEnvelope(
      { errorNumber: 208 },
      "Invalid object name 'BIODS.uss_instance_info'."
    );
    const classification = classifyUpstreamDialectError({ engine: "sqlserver", payload })!;
    const body = JSON.stringify({
      jsonrpc: "2.0",
      id: "req-1",
      result: {
        isError: true,
        content: [{ type: "text", text: "Invalid object name 'BIODS.uss_instance_info'." }],
        data: { detail_reason: "upstream_error" }
      }
    });
    const applied = applyDialectRecovery(body, classification, {
      traceId,
      retryable: false
    });
    const parsed = JSON.parse(applied.body) as {
      result: {
        isError: boolean;
        content: Array<{ text: string }>;
        data: {
          ok: boolean;
          retryable: boolean;
          recovery: Record<string, unknown>;
        };
      };
      _meta: { lucy: { retryable: boolean; recovery: { hint: string } } };
    };
    expect(parsed.result.isError).toBe(true);
    expect(parsed.result.data.ok).toBe(false);
    expect(parsed.result.data.retryable).toBe(false);
    expect(parsed.result.data.recovery).toMatchObject({
      owner: "governance",
      action: "handoff",
      phase: "executing",
      executionStatus: "failed",
      traceId,
      hint: SQLSERVER_MISSING_SCHEMA_HINT
    });
    expect(parsed._meta.lucy.retryable).toBe(false);
    expect(parsed._meta.lucy.recovery.hint).toBe(SQLSERVER_MISSING_SCHEMA_HINT);
    expect(parsed.result.content[0].text).toBe(SQLSERVER_MISSING_SCHEMA_HINT);
    expect(parsed.result.content[0].text).not.toContain("BIODS.uss_instance_info");
  });
});

describe("REQ-0246 D4 StarRocks runtime classification", () => {
  function resultError(text: string): unknown {
    return {
      jsonrpc: "2.0",
      id: "req-1",
      result: { isError: true, content: [{ type: "text", text }] }
    };
  }

  it("classifies Unexpected input '(' as starrocks_unexpected_paren", () => {
    const payload = resultError("Unexpected input '(' near aggregate");
    expect(classifyUpstreamDialectError({ engine: "starrocks", payload })).toMatchObject({
      tag: "upstream_dialect_error:starrocks_unexpected_paren",
      subtype: "starrocks_unexpected_paren",
      action: "fix_input",
      retryable: true
    });
  });

  it("classifies identifier lexical errors as starrocks_identifier_quote", () => {
    const payload = resultError("mismatched input '`' expecting identifier");
    expect(classifyUpstreamDialectError({ engine: "starrocks", payload })).toMatchObject({
      tag: "upstream_dialect_error:starrocks_identifier_quote",
      subtype: "starrocks_identifier_quote",
      action: "fix_input"
    });
  });

  it("keeps dialect attribution when the text also looks like filter pushdown", () => {
    const payload = resultError("Unexpected input '(' while parsing AS field STRUCT(");
    expect(classifyUpstreamDialectError({ engine: "starrocks", payload })?.subtype)
      .toBe("starrocks_unexpected_paren");
  });

  it("does not classify pure MySQL", () => {
    expect(classifyUpstreamDialectError({
      engine: "mysql",
      payload: resultError("Unexpected input '('")
    })).toBeNull();
  });
});

describe("REQ-0246 D4 per-turn convergence", () => {
  beforeEach(() => {
    resetDialectHintConvergenceForTests();
  });

  it("returns two full hints then a non-retryable governance hint", async () => {
    const key = dialectConvergenceKey({
      identityId: "u1",
      turnScope: dialectTurnScope({ turnId: "turn-1" }),
      connectionId: "sr",
      sourceName: "orders",
      subtype: "starrocks_unexpected_paren"
    });
    const first = await consumeDialectHint(key, "full-hint");
    const second = await consumeDialectHint(key, "full-hint");
    const third = await consumeDialectHint(key, "full-hint");
    expect([first.retryable, second.retryable, third.retryable]).toEqual([true, true, false]);
    expect(third.hint).toContain("治理方");
  });

  it("isolates identities and turns", async () => {
    const base = {
      turnScope: dialectTurnScope({ turnId: "turn-1" }),
      connectionId: "sr",
      sourceName: "orders",
      subtype: "starrocks_unexpected_paren" as const
    };
    const keyA = dialectConvergenceKey({ ...base, identityId: "u1" });
    const keyB = dialectConvergenceKey({ ...base, identityId: "u2" });
    await consumeDialectHint(keyA, "full");
    await consumeDialectHint(keyA, "full");
    expect((await consumeDialectHint(keyA, "full")).retryable).toBe(false);
    expect((await consumeDialectHint(keyB, "full")).retryable).toBe(true);
  });

  it("falls back to scope:<credential/session> when turnId is absent", () => {
    expect(dialectTurnScope({ credential: "tok-1", sessionId: "s1" })).toBe("scope:tok-1:s1");
  });
});

describe("REQ-0246 D3 StarRocks dialect hints", () => {
  it("derives nonAsciiColumns only from the supplied (trimmed) columns", () => {
    const hint = buildStarRocksDialectHint([
      { name: "中文列名" },
      { name: "含 空格列" },
      { name: "plain_ascii" },
      { name: "身份证号" }
    ]);
    expect(hint.nonAsciiColumns).toEqual(["中文列名", "含 空格列", "身份证号"]);
    expect(hint.engine).toBe("starrocks");
    expect(hint.quoteChar).toBe("`");
    expect(Buffer.byteLength(hint.guidance, "utf8")).toBeLessThanOrEqual(512);
  });

  it("caps at 50 columns and 4 KiB", () => {
    const columns = Array.from({ length: 80 }, (_, index) => ({ name: `列${index}-${"x".repeat(120)}` }));
    const hint = buildStarRocksDialectHint(columns);
    expect(hint.nonAsciiColumns!.length).toBeLessThanOrEqual(50);
    expect(Buffer.byteLength(JSON.stringify(hint.nonAsciiColumns), "utf8")).toBeLessThanOrEqual(4 * 1024);
    expect(hint.truncated).toBe(true);
  });

  it("writes dialect at the same node as columns for result.structuredContent", () => {
    const payload = {
      jsonrpc: "2.0",
      id: "req-1",
      result: {
        structuredContent: {
          columns: [{ name: "中文列名" }, { name: "plain" }],
          rows: []
        }
      }
    };
    const enriched = enrichPayloadWithStarRocksDialect(payload, "starrocks");
    const node = (enriched.payload as typeof payload).result.structuredContent as Record<string, unknown>;
    expect(node.dialect).toBe("starrocks");
    expect((node.dialectHint as { nonAsciiColumns: string[] }).nonAsciiColumns).toEqual(["中文列名"]);
  });

  it("derives dialectHint from the lucy_read_source YAML payload", () => {
    const payload = {
      jsonrpc: "2.0",
      id: "req-1",
      result: {
        structuredContent: {
          sourceName: "orders",
          yaml: "name: orders\ntable: lucy_demo.orders\ncolumns:\n  - name: 中文列名\n  - name: 含 空格列\n  - name: plain\nmeasures: []\n"
        }
      }
    };
    const enriched = enrichPayloadWithStarRocksDialect(payload, "starrocks");
    const node = (enriched.payload as typeof payload).result.structuredContent as Record<string, unknown>;
    expect(node.dialect).toBe("starrocks");
    expect((node.dialectHint as { nonAsciiColumns: string[] }).nonAsciiColumns).toEqual(["中文列名", "含 空格列"]);
  });

  it("writes dialect inside result.content[].text JSON without a second copy", () => {
    const inner = { columns: [{ name: "中文列名" }], rows: [] };
    const payload = {
      jsonrpc: "2.0",
      id: "req-1",
      result: { content: [{ type: "text", text: JSON.stringify(inner) }] }
    };
    const enriched = enrichPayloadWithStarRocksDialect(payload, "starrocks");
    const text = (enriched.payload as typeof payload).result.content[0].text;
    const parsed = JSON.parse(text) as { dialect: string; dialectHint: { nonAsciiColumns: string[] } };
    expect(parsed.dialect).toBe("starrocks");
    expect(parsed.dialectHint.nonAsciiColumns).toEqual(["中文列名"]);
  });

  it("does not add any dialect key for pure MySQL", () => {
    const payload = { columns: [{ name: "中文列名" }] };
    const enriched = enrichPayloadWithStarRocksDialect(payload, "mysql");
    expect(enriched.payload).toEqual(payload);
    expect((enriched.payload as Record<string, unknown>).dialect).toBeUndefined();
  });

  it("fail-closed hint has no column names", () => {
    const hint = starRocksFailClosedDialectHint();
    expect(hint.guidance).toContain("字段暴露裁剪失败");
    expect(Object.prototype.hasOwnProperty.call(hint, "nonAsciiColumns")).toBe(false);
  });
});
