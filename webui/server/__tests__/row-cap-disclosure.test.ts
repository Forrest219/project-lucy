/**
 * REQ-0221 Task 1 — `answer_verifiability.rowCap` 纯函数（SC-01／SC-02／SC-03／SC-07 单测部分）。
 *
 * `buildRowCap` 为全函数：任何异常降级为最小载荷 `{ mayHaveMore: null }`。
 * 行数组提取只认真实 `rows` 数组（D2），不用 `totalRows` 替代。
 */
import { describe, expect, it } from "vitest";
import { buildRowCap, type RowCapDisclosure, type RowCapFullDisclosure, type RowCapLimitContext } from "../proxy/row-cap-disclosure.js";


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

  it("Task 2 预留：rowCap 载荷不含 batchHint／batchHintUnavailable", () => {
    const rowCap = buildRowCap({
      limitContext: limitContext(),
      originalEnvelopeWire: wireWithRows(rowsOf(10))
    });
    expect("batchHint" in rowCap).toBe(false);
    expect("batchHintUnavailable" in rowCap).toBe(false);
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
