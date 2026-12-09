/**
 * REQ-0221 Task 1 — `answer_verifiability.rowCap` 纯函数（SC-01／SC-02／SC-03／SC-07 单测部分）。
 *
 * `buildRowCap` 为全函数：任何异常降级为最小载荷 `{ mayHaveMore: null }`。
 * 行数组提取只认真实 `rows` 数组（D2），不用 `totalRows` 替代。
 */
import { describe, expect, it } from "vitest";
import {
  BATCH_HINT_NOTE,
  buildRowCap,
  type RowCapDisclosure,
  type RowCapFullDisclosure,
  type RowCapLimitContext
} from "../proxy/row-cap-disclosure.js";


function expectFull(rowCap: RowCapDisclosure): RowCapFullDisclosure {
  expect(rowCap).not.toEqual({ mayHaveMore: null });
  expect("requestedLimit" in rowCap).toBe(true);
  return rowCap as RowCapFullDisclosure;
}

function limitContext(overrides: Partial<RowCapLimitContext> = {}): RowCapLimitContext {
  return {
    requestedLimit: 1000,
    effectiveLimit: 1000,
    maxLimit: 1000,
    workloadClass: "interactive",
    ...overrides
  };
}

function wireWithRows(rows: unknown[], extra: Record<string, unknown> = {}): string {
  const data = { headers: ["id"], rows, ...extra };
  return JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    result: {
      content: [{ type: "text", text: JSON.stringify(data) }],
      structuredContent: { ...data }
    }
  });
}

function rowsOf(n: number): unknown[] {
  return Array.from({ length: n }, (_, i) => [i + 1]);
}

describe("rowCap SC-01：请求值披露与下调", () => {
  it("requestedLimit=5000 原样披露（不取整不钳制），effectiveLimit=1000，clamped=true", () => {
    const rowCap = buildRowCap({
      limitContext: limitContext({ requestedLimit: 5000, effectiveLimit: 1000 }),
      originalEnvelopeWire: wireWithRows(rowsOf(1000))
    });
    const disclosed = expectFull(rowCap);
    expect(disclosed.requestedLimit).toBe(5000);
    expect(disclosed.effectiveLimit).toBe(1000);
    expect(disclosed.maxLimit).toBe(1000);
    expect(disclosed.workloadClass).toBe("interactive");
    expect(disclosed.clamped).toBe(true);
    expect(disclosed.returnedRows).toBe(1000);
    expect(disclosed.mayHaveMore).toBe(true);
  });

  it("合规 limit=1000：clamped=false，满页 mayHaveMore=true", () => {
    const rowCap = buildRowCap({
      limitContext: limitContext({ requestedLimit: 1000, effectiveLimit: 1000 }),
      originalEnvelopeWire: wireWithRows(rowsOf(1000))
    });
    const disclosed = expectFull(rowCap);
    expect(disclosed.clamped).toBe(false);
    expect(disclosed.mayHaveMore).toBe(true);
  });

  it("requestedLimit 非数值（缺省／字符串／NaN）为 null，不取整", () => {
    for (const requested of [undefined, "5000", Number.NaN]) {
      const rowCap = buildRowCap({
        limitContext: limitContext({ requestedLimit: requested, effectiveLimit: 100 }),
        originalEnvelopeWire: wireWithRows(rowsOf(100))
      });
      expect(expectFull(rowCap).requestedLimit).toBeNull();
      expect(expectFull(rowCap).clamped).toBe(false);
    }
  });

  it("非整数数值请求（250.9）原样披露，effectiveLimit=250 时 clamped=true", () => {
    const rowCap = buildRowCap({
      limitContext: limitContext({ requestedLimit: 250.9, effectiveLimit: 250 }),
      originalEnvelopeWire: wireWithRows(rowsOf(250))
    });
    const disclosed = expectFull(rowCap);
    expect(disclosed.requestedLimit).toBe(250.9);
    expect(disclosed.clamped).toBe(true);
    expect(disclosed.mayHaveMore).toBe(true);
  });
});

describe("rowCap SC-02：integration 触顶与未触顶", () => {
  it("integration limit=2500 返回 2500：clamped=false、mayHaveMore=true", () => {
    const rowCap = buildRowCap({
      limitContext: limitContext({
        requestedLimit: 2500,
        effectiveLimit: 2500,
        maxLimit: 10000,
        workloadClass: "integration"
      }),
      originalEnvelopeWire: wireWithRows(rowsOf(2500))
    });
    const disclosed = expectFull(rowCap);
    expect(disclosed.clamped).toBe(false);
    expect(disclosed.returnedRows).toBe(2500);
    expect(disclosed.mayHaveMore).toBe(true);
  });

  it("integration limit=10000 但只有 5000 行：returnedRows=5000、mayHaveMore=false", () => {
    const rowCap = buildRowCap({
      limitContext: limitContext({
        requestedLimit: 10000,
        effectiveLimit: 10000,
        maxLimit: 10000,
        workloadClass: "integration"
      }),
      originalEnvelopeWire: wireWithRows(rowsOf(5000))
    });
    const disclosed = expectFull(rowCap);
    expect(disclosed.returnedRows).toBe(5000);
    expect(disclosed.mayHaveMore).toBe(false);
    expect(disclosed.clamped).toBe(false);
  });
});

describe("rowCap SC-03：未触顶、截断标志、行数未知与失败降级", () => {
  it("500 行请求 1000：returned=500、clamped=false、mayHaveMore=false", () => {
    const rowCap = buildRowCap({
      limitContext: limitContext({ requestedLimit: 1000, effectiveLimit: 1000 }),
      originalEnvelopeWire: wireWithRows(rowsOf(500))
    });
    const disclosed = expectFull(rowCap);
    expect(disclosed.returnedRows).toBe(500);
    expect(disclosed.clamped).toBe(false);
    expect(disclosed.mayHaveMore).toBe(false);
  });

  it("上游明确标记 truncated=true 且行数小于生效上限 → mayHaveMore=true", () => {
    const rowCap = buildRowCap({
      limitContext: limitContext({ requestedLimit: 1000, effectiveLimit: 1000 }),
      originalEnvelopeWire: wireWithRows(rowsOf(5), { truncated: true })
    });
    expect(expectFull(rowCap).mayHaveMore).toBe(true);
  });

  it("上游标记 truncated=true 且行数未知（无 rows）→ mayHaveMore=true", () => {
    const rowCap = buildRowCap({
      limitContext: limitContext({ requestedLimit: 1000, effectiveLimit: 1000 }),
      originalEnvelopeWire: wireWithRows([], { rows: undefined, truncated: true })
    });
    const disclosed = expectFull(rowCap);
    expect(disclosed.returnedRows).toBeNull();
    expect(disclosed.mayHaveMore).toBe(true);
  });

  it("无截断标志且无法得到返回行数 → returnedRows=null、mayHaveMore=null", () => {
    const rowCap = buildRowCap({
      limitContext: limitContext({ requestedLimit: 1000, effectiveLimit: 1000 }),
      originalEnvelopeWire: wireWithRows([], { rows: undefined })
    });
    const disclosed = expectFull(rowCap);
    expect(disclosed.returnedRows).toBeNull();
    expect(disclosed.mayHaveMore).toBeNull();
  });

  it("D2：不用 totalRows 替代真实数组——只有 totalRows 时 returnedRows=null", () => {
    const wire = JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      result: {
        content: [{ type: "text", text: JSON.stringify({ headers: ["id"], totalRows: 10000 }) }],
        structuredContent: { headers: ["id"], totalRows: 10000 }
      }
    });
    const rowCap = buildRowCap({
      limitContext: limitContext({ requestedLimit: 1000, effectiveLimit: 1000 }),
      originalEnvelopeWire: wire
    });
    const disclosed = expectFull(rowCap);
    expect(disclosed.returnedRows).toBeNull();
    expect(disclosed.mayHaveMore).toBeNull();
  });

  it("嵌套容器：一层嵌套内的 rows 数组可取到", () => {
    const wire = JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      result: {
        content: [{
          type: "text",
          text: JSON.stringify({ data: { headers: ["id"], rows: [[1], [2]] } })
        }],
        structuredContent: { data: { headers: ["id"], rows: [[1], [2]] } }
      }
    });
    const rowCap = buildRowCap({
      limitContext: limitContext({ requestedLimit: 1000, effectiveLimit: 1000 }),
      originalEnvelopeWire: wire
    });
    expect(expectFull(rowCap).returnedRows).toBe(2);
  });

  it("content[0].text 非 JSON 时回落 structuredContent", () => {
    const wire = JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      result: {
        content: [{ type: "text", text: "plain text" }],
        structuredContent: { headers: ["id"], rows: [[1]] }
      }
    });
    const rowCap = buildRowCap({
      limitContext: limitContext({ requestedLimit: 1000, effectiveLimit: 1000 }),
      originalEnvelopeWire: wire
    });
    expect(expectFull(rowCap).returnedRows).toBe(1);
  });

  it("注入失败：请求仍算出最小载荷 { mayHaveMore: null }（全函数降级）", () => {
    const rowCap = buildRowCap({
      limitContext: {
        get requestedLimit() {
          throw new Error("injected_failure");
        },
        effectiveLimit: 1000,
        maxLimit: 1000,
        workloadClass: "interactive"
      },
      originalEnvelopeWire: wireWithRows(rowsOf(10))
    });
    expect(rowCap).toEqual({ mayHaveMore: null });
  });

  it("wire 不可解析 → 行数未知：returnedRows=null、mayHaveMore=null，限额字段仍披露", () => {
    const rowCap = buildRowCap({
      limitContext: limitContext(),
      originalEnvelopeWire: "not-json-at-all"
    });
    const disclosed = expectFull(rowCap);
    expect(disclosed.returnedRows).toBeNull();
    expect(disclosed.mayHaveMore).toBeNull();
    expect(disclosed.effectiveLimit).toBe(1000);
    expect(disclosed.requestedLimit).toBe(1000);
  });

  it("无 batchContext 时载荷不含 batchHint／batchHintUnavailable", () => {
    const rowCap = buildRowCap({
      limitContext: limitContext(),
      originalEnvelopeWire: wireWithRows(rowsOf(10))
    });
    expect("batchHint" in rowCap).toBe(false);
    expect("batchHintUnavailable" in rowCap).toBe(false);
  });
});

describe("rowCap SC-04／SC-06：batchHint 资格（Task 2）", () => {
  const detailPk = {
    detailMode: "grain_row_projection" as const,
    grainOrigin: "manifest_pk" as const,
    grainFields: ["orders.id"],
    fieldFilterable: true
  };

  function wireObjectRows(rows: Array<Record<string, unknown>>, extra: Record<string, unknown> = {}): string {
    const data = { headers: Object.keys(rows[0] ?? { id: 1 }), rows, ...extra };
    return JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      result: {
        content: [{ type: "text", text: JSON.stringify(data) }],
        structuredContent: { ...data }
      }
    });
  }

  it("manifest_pk 单列且可过滤：给出 batchHint（无数据值；从首屏升序重启）", () => {
    const rows = Array.from({ length: 1000 }, (_, i) => ({ id: i + 1 }));
    const rowCap = buildRowCap({
      limitContext: limitContext({ requestedLimit: 1000, effectiveLimit: 1000, maxLimit: 1000 }),
      originalEnvelopeWire: wireObjectRows(rows),
      batchContext: detailPk
    });
    const disclosed = expectFull(rowCap);
    expect(disclosed.mayHaveMore).toBe(true);
    expect(disclosed.batchHintUnavailable).toBeUndefined();
    expect(disclosed.batchHint).toEqual({
      field: "orders.id",
      order_by: [{ field: "orders.id", direction: "asc" }],
      next_filter: { field: "orders.id", op: ">" },
      limit: 1000,
      restart: "from_first_page_asc",
      note: BATCH_HINT_NOTE
    });
    // 不含游标数据值（末行 id=1000 不得进入 hint 体）。
    expect(JSON.stringify(disclosed.batchHint)).not.toMatch(/"value"/);
  });

  it("数组行＋headers：末行取值可得才给 hint", () => {
    const data = {
      headers: ["id", "name"],
      rows: Array.from({ length: 1000 }, (_, i) => [i + 1, "a"])
    };
    const wire = JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      result: {
        content: [{ type: "text", text: JSON.stringify(data) }],
        structuredContent: data
      }
    });
    const rowCap = buildRowCap({
      limitContext: limitContext(),
      originalEnvelopeWire: wire,
      batchContext: detailPk
    });
    expect(expectFull(rowCap).batchHint?.field).toBe("orders.id");
  });

  it("治理 overlay grain 即使单列 → key_not_declared_primary", () => {
    const rows = Array.from({ length: 1000 }, (_, i) => ({ id: i + 1 }));
    const rowCap = buildRowCap({
      limitContext: limitContext(),
      originalEnvelopeWire: wireObjectRows(rows),
      batchContext: {
        ...detailPk,
        grainOrigin: "governed_overlay",
        grainFields: ["orders.id"]
      }
    });
    const disclosed = expectFull(rowCap);
    expect(disclosed.batchHint).toBeUndefined();
    expect(disclosed.batchHintUnavailable).toBe("key_not_declared_primary");
  });

  it("catalog_governed 单列 → key_not_declared_primary", () => {
    const rows = Array.from({ length: 1000 }, (_, i) => ({ id: i + 1 }));
    const rowCap = buildRowCap({
      limitContext: limitContext(),
      originalEnvelopeWire: wireObjectRows(rows),
      batchContext: {
        ...detailPk,
        grainOrigin: "catalog_governed",
        grainFields: ["orders.id"]
      }
    });
    expect(expectFull(rowCap).batchHintUnavailable).toBe("key_not_declared_primary");
  });

  it("manifest_pk 复合键 → composite_key", () => {
    const rows = Array.from({ length: 1000 }, (_, i) => ({ a: i + 1, b: i + 2 }));
    const rowCap = buildRowCap({
      limitContext: limitContext(),
      originalEnvelopeWire: wireObjectRows(rows),
      batchContext: {
        ...detailPk,
        grainFields: ["orders.a", "orders.b"]
      }
    });
    const disclosed = expectFull(rowCap);
    expect(disclosed.batchHint).toBeUndefined();
    expect(disclosed.batchHintUnavailable).toBe("composite_key");
  });

  it("标识符 UTF-8 >128 → identifier_too_long", () => {
    const longCol = `src.${"x".repeat(130)}`;
    const rows = Array.from({ length: 1000 }, (_, i) => ({ id: i + 1 }));
    const rowCap = buildRowCap({
      limitContext: limitContext(),
      originalEnvelopeWire: wireObjectRows(rows),
      batchContext: {
        ...detailPk,
        grainFields: [longCol]
      }
    });
    expect(expectFull(rowCap).batchHintUnavailable).toBe("identifier_too_long");
  });

  it("不可过滤／不可见：不给 hint、不回显字段名", () => {
    const rows = Array.from({ length: 1000 }, (_, i) => ({ secret: i + 1 }));
    const rowCap = buildRowCap({
      limitContext: limitContext(),
      originalEnvelopeWire: wireObjectRows(rows),
      batchContext: { ...detailPk, grainFields: ["orders.secret"], fieldFilterable: false }
    });
    const disclosed = expectFull(rowCap);
    expect(disclosed.batchHint).toBeUndefined();
    expect(disclosed.batchHintUnavailable).toBeUndefined();
    expect(JSON.stringify(disclosed)).not.toContain("secret");
  });

  it("聚合（非 grain_row_projection）触顶：有 rowCap、无分页指令", () => {
    const rowCap = buildRowCap({
      limitContext: limitContext(),
      originalEnvelopeWire: wireWithRows(rowsOf(1000)),
      batchContext: { detailMode: "aggregate" }
    });
    const disclosed = expectFull(rowCap);
    expect(disclosed.mayHaveMore).toBe(true);
    expect(disclosed.batchHint).toBeUndefined();
    expect(disclosed.batchHintUnavailable).toBeUndefined();
  });

  it("mayHaveMore=false：无 batchHint", () => {
    const rowCap = buildRowCap({
      limitContext: limitContext({ requestedLimit: 1000, effectiveLimit: 1000 }),
      originalEnvelopeWire: wireObjectRows([{ id: 1 }, { id: 2 }]),
      batchContext: detailPk
    });
    const disclosed = expectFull(rowCap);
    expect(disclosed.mayHaveMore).toBe(false);
    expect(disclosed.batchHint).toBeUndefined();
    expect(disclosed.batchHintUnavailable).toBeUndefined();
  });

  it("上游 truncated 且行数小于上限：mayHaveMore=true 但不给游标", () => {
    const rowCap = buildRowCap({
      limitContext: limitContext({ requestedLimit: 1000, effectiveLimit: 1000 }),
      originalEnvelopeWire: wireObjectRows([{ id: 1 }, { id: 2 }], { truncated: true }),
      batchContext: detailPk
    });
    const disclosed = expectFull(rowCap);
    expect(disclosed.mayHaveMore).toBe(true);
    expect(disclosed.batchHint).toBeUndefined();
    expect(disclosed.batchHintUnavailable).toBeUndefined();
  });

  it("末行键值为 null：不给游标", () => {
    const rows = Array.from({ length: 1000 }, (_, i) => ({ id: i === 999 ? null : i + 1 }));
    const rowCap = buildRowCap({
      limitContext: limitContext(),
      originalEnvelopeWire: wireObjectRows(rows),
      batchContext: detailPk
    });
    const disclosed = expectFull(rowCap);
    expect(disclosed.mayHaveMore).toBe(true);
    expect(disclosed.batchHint).toBeUndefined();
    expect(disclosed.batchHintUnavailable).toBeUndefined();
  });

  it("含 batchHint 时单载体仍 ≤600 UTF-8 字节", () => {
    const rows = Array.from({ length: 1000 }, (_, i) => ({ id: i + 1 }));
    const rowCap = buildRowCap({
      limitContext: limitContext({ requestedLimit: 5000, effectiveLimit: 1000, maxLimit: 1000 }),
      originalEnvelopeWire: wireObjectRows(rows),
      batchContext: detailPk
    });
    expect(Buffer.byteLength(JSON.stringify(rowCap), "utf8")).toBeLessThanOrEqual(600);
  });
});

describe("rowCap SC-07：体积上限", () => {
  it("单载体 rowCap 序列化 ≤600 UTF-8 字节（含奇异非数值请求降级）", () => {
    const cases: Array<RowCapLimitContext> = [
      limitContext({ requestedLimit: 5000, effectiveLimit: 1000 }),
      limitContext({ requestedLimit: 2500, effectiveLimit: 2500, maxLimit: 10000, workloadClass: "integration" }),
      limitContext({ requestedLimit: "9007199254740993-long-string", effectiveLimit: 100 }),
      limitContext({ requestedLimit: Number.POSITIVE_INFINITY, effectiveLimit: 100 })
    ];
    for (const context of cases) {
      const rowCap = buildRowCap({
        limitContext: context,
        originalEnvelopeWire: wireWithRows(rowsOf(100))
      });
      expect(Buffer.byteLength(JSON.stringify(rowCap), "utf8")).toBeLessThanOrEqual(600);
    }
  });
});

describe("rowCap SC-07：逻辑字段体积上限", () => {
  it("单载体 rowCap UTF-8 ≤600；三载体合计 ≤1800", () => {
    const rowCap = buildRowCap({
      limitContext: limitContext({ requestedLimit: 5000, effectiveLimit: 1000, maxLimit: 1000 }),
      originalEnvelopeWire: wireWithRows(rowsOf(1000))
    });
    const one = Buffer.byteLength(JSON.stringify(rowCap), "utf8");
    expect(one).toBeLessThanOrEqual(600);
    expect(one * 3).toBeLessThanOrEqual(1800);
  });

  it("requestedLimit 奇异非数值 → null，体积仍不超限", () => {
    const rowCap = buildRowCap({
      limitContext: limitContext({ requestedLimit: "not-a-number-★★★★★★★★★★", effectiveLimit: 100 }),
      originalEnvelopeWire: wireWithRows(rowsOf(10))
    });
    expect(rowCap).toMatchObject({ requestedLimit: null });
    expect(Buffer.byteLength(JSON.stringify(rowCap), "utf8")).toBeLessThanOrEqual(600);
  });
});
