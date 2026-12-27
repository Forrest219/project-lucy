/**
 * Unit tests for the independent Agent demo-business turn oracle.
 * Uses the real fixed demo fixture truth (via loadDemoReference) and builds
 * payloads/answers from it, then mutates values to exercise negative cases.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  buildAgentTruth,
  checkAgentDemoTurn
} from "../lib/mcp-inquiry-performance-agent-oracle.mjs";
import { loadDemoReference } from "../lib/mcp-inquiry-performance-demo-oracle.mjs";

const truth = buildAgentTruth(loadDemoReference());

const FIXED_REASON_CODE = /^[A-Za-z][A-Za-z0-9_.:-]{0,63}$/;

function assertVerdict(result, verdict) {
  assert.ok(result && typeof result === "object", "expected a verdict object");
  assert.equal(result.verdict, verdict);
  assert.equal(typeof result.reason, "string");
  assert.ok(result.reason.length > 0, "reason must be a non-empty fixed code");
  assert.match(result.reason, FIXED_REASON_CODE, `reason must be a fixed code without prose: ${result.reason}`);
  assert.doesNotMatch(result.reason, /[一-鿿]/, "reason must not embed answer body text");
}

const CASES = {
  follow01: {
    id: "QB-FOLLOW-01",
    oracle: { kind: "independent-query", ref: "sql:demo-mysql.superstore_orders.sales_2025_11_12_mom" }
  },
  follow02: {
    id: "QB-FOLLOW-02",
    oracle: { kind: "independent-query", ref: "sql:demo-mysql.superstore_orders.sales_2025_11_by_region_margin" }
  },
  follow03: {
    id: "QB-FOLLOW-03",
    oracle: { kind: "independent-query", ref: "sql:demo-mysql.superstore_declared_joins_path" }
  },
  join: {
    id: "QB-JOIN-01",
    oracle: { kind: "independent-query", ref: "sql:demo-mysql.superstore_orders_people_by_region" }
  },
  other: { id: "QB-BIZ-01", oracle: { kind: "exact", ref: "baseline:demo-mysql.superstore_orders.gold" } }
};

const FILTERS_NOV = [
  { field: "superstore_orders.order_date", op: "gte", value: "2025-11-01" },
  { field: "superstore_orders.order_date", op: "lt", value: "2025-12-01" }
];
const FILTERS_DEC = [
  { field: "superstore_orders.order_date", op: "gte", value: "2025-12-01" },
  { field: "superstore_orders.order_date", op: "lt", value: "2026-01-01" }
];

const REGION_DISPLAY = {
  east: "East",
  "central south": "Central South",
  northeast: "Northeast",
  southwest: "Southwest"
};
const MANAGER_DISPLAY = { alice: "Alice", bob: "Bob", cathy: "Cathy", david: "David" };

const displayRegion = (r) => REGION_DISPLAY[r] ?? r;
const displayManager = (m) => MANAGER_DISPLAY[m] ?? m;
const s4 = (v) => Number(v).toFixed(4);
const nov = truth.months["2025-11"].total_sales;
const dec = truth.months["2025-12"].total_sales;
const delta = dec - nov;
const pct = (delta / nov) * 100;
const momWord = delta >= 0 ? "增长" : "下降";
const oppositeWord = delta >= 0 ? "下降" : "增长";

function table(headers, rows) {
  return [
    `| ${headers.join(" | ")} |`,
    `| ${headers.map(() => "---").join(" | ")} |`,
    ...rows.map((row) => `| ${row.map((cell) => String(cell)).join(" | ")} |`)
  ].join("\n");
}

function queryItem(input, headers, rows, connectionId = "demo-mysql") {
  return { input, payload: { headers, rows, connectionId } };
}

function turn(finalAnswer, queries = []) {
  return { finalAnswer, queries, toolResultCount: queries.length };
}

function novTotalQuery(over = {}) {
  const input = over.input ?? {
    connectionId: "demo-mysql",
    measures: ["superstore_orders.total_sales"],
    dimensions: [],
    filters: FILTERS_NOV
  };
  return queryItem(
    input,
    over.headers ?? ["total_sales"],
    over.rows ?? [[nov]],
    over.connectionId ?? "demo-mysql"
  );
}

function decTotalQuery(over = {}) {
  const input = over.input ?? {
    connectionId: "demo-mysql",
    measures: ["superstore_orders.total_sales"],
    dimensions: [],
    filters: FILTERS_DEC
  };
  return queryItem(
    input,
    over.headers ?? ["total_sales"],
    over.rows ?? [[dec]],
    over.connectionId ?? "demo-mysql"
  );
}

function regionRows() {
  return truth.regions.filter((r) => r.month === "2025-11");
}

function regionSalesQuery(over = {}) {
  const input = over.input ?? {
    connectionId: "demo-mysql",
    measures: ["superstore_orders.total_sales"],
    dimensions: [{ field: "superstore_orders.region" }],
    filters: FILTERS_NOV
  };
  const rows = over.rows ?? regionRows().map((r) => [displayRegion(r.region), r.total_sales]);
  return queryItem(input, over.headers ?? ["region", "total_sales"], rows, over.connectionId ?? "demo-mysql");
}

function regionMarginQuery(over = {}) {
  const input = over.input ?? {
    connectionId: "demo-mysql",
    measures: ["superstore_orders.total_sales", "superstore_orders.profit_margin"],
    dimensions: [{ field: "superstore_orders.region" }],
    filters: FILTERS_NOV
  };
  const rows =
    over.rows ??
    regionRows().map((r) => [displayRegion(r.region), r.total_sales, r.profit_margin]);
  return queryItem(
    input,
    over.headers ?? ["region", "total_sales", "profit_margin"],
    rows,
    over.connectionId ?? "demo-mysql"
  );
}

function returnsSplit() {
  const yes = truth.returns.filter((r) => r.returned === "是").reduce((a, b) => a + b.total_sales, 0);
  const none = truth.returns.filter((r) => r.returned === null).reduce((a, b) => a + b.total_sales, 0);
  return {
    yes: Math.round(yes * 1e4) / 1e4,
    none: Math.round(none * 1e4) / 1e4
  };
}

function returnsQuery(over = {}) {
  const split = returnsSplit();
  const input = over.input ?? {
    connectionId: "demo-mysql",
    measures: ["superstore_orders.total_sales"],
    dimensions: [{ field: "superstore_returns.returned" }],
    filters: []
  };
  const rows = over.rows ?? [
    ["是", split.yes],
    [null, split.none]
  ];
  return queryItem(input, over.headers ?? ["returned", "total_sales"], rows, over.connectionId ?? "demo-mysql");
}

function managerPathQuery(over = {}) {
  const input = over.input ?? {
    connectionId: "demo-mysql",
    measures: ["superstore_orders.total_sales"],
    dimensions: [
      { field: "superstore_orders.region" },
      { field: "superstore_returns.returned" },
      { field: "superstore_people.regional_manager" }
    ],
    filters: []
  };
  const rows =
    over.rows ??
    truth.managers.map((r) => [
      r.returned === null ? null : r.returned,
      displayRegion(r.region),
      displayManager(r.regional_manager),
      r.total_sales
    ]);
  return queryItem(
    input,
    over.headers ?? ["returned", "region", "regional_manager", "total_sales"],
    rows,
    over.connectionId ?? "demo-mysql"
  );
}

function joinQuery(over = {}) {
  const input = over.input ?? {
    connectionId: "demo-mysql",
    measures: ["superstore_orders.total_sales"],
    dimensions: [
      { field: "superstore_orders.region" },
      { field: "superstore_people.regional_manager" }
    ],
    filters: []
  };
  const rows =
    over.rows ??
    truth.join.map((r) => [displayRegion(r.region), displayManager(r.regional_manager), r.total_sales]);
  return queryItem(
    input,
    over.headers ?? ["region", "regional_manager", "total_sales"],
    rows,
    over.connectionId ?? "demo-mysql"
  );
}

function answerNov() {
  return `2025 年 11 月订单销售额为 ${s4(nov)} 元。`;
}

function answerDec() {
  return `12 月销售额为 ${s4(dec)} 元。`;
}

function answerMomPct() {
  return `12 月销售额比 11 月${momWord} ${Math.abs(pct).toFixed(2)}%。`;
}

function answerRegionSales(overrides = new Map()) {
  return table(
    ["区域", "销售额"],
    regionRows().map((r) => [displayRegion(r.region), s4(overrides.get(r.region) ?? r.total_sales)])
  );
}

function answerRegionMargin(overrides = new Map()) {
  return table(
    ["区域", "利润率"],
    regionRows().map((r) => [
      displayRegion(r.region),
      `${((overrides.get(r.region) ?? r.profit_margin) * 100).toFixed(2)}%`
    ])
  );
}

function answerReturns() {
  const split = returnsSplit();
  return `退货订单销售额为 ${s4(split.yes)} 元。未退货订单销售额为 ${s4(split.none)} 元。`;
}

function answerManagerPath(managerOverrides = new Map(), salesOverrides = new Map(), { aggregated = false } = {}) {
  if (aggregated) {
    const totals = new Map();
    for (const row of truth.managers) {
      totals.set(row.region, (totals.get(row.region) ?? 0) + row.total_sales);
    }
    return table(
      ["区域", "区域负责人", "销售额"],
      [...truth.managerByRegion.entries()].map(([region, manager]) => [
        displayRegion(region),
        displayManager(managerOverrides.get(region) ?? manager),
        s4(totals.get(region))
      ])
    );
  }
  return table(
    ["区域", "区域负责人", "退货", "销售额"],
    truth.managers.map((row) => [
      displayRegion(row.region),
      displayManager(managerOverrides.get(row.region) ?? row.regional_manager),
      row.returned === null ? "未退货" : row.returned,
      s4(salesOverrides.get(`${row.region}|${row.returned}`) ?? row.total_sales)
    ])
  );
}

function answerJoin(managerOverrides = new Map(), salesOverrides = new Map()) {
  return table(
    ["区域", "区域负责人", "销售额"],
    truth.join.map((row) => [
      displayRegion(row.region),
      displayManager(managerOverrides.get(row.region) ?? row.regional_manager),
      s4(salesOverrides.get(row.region) ?? row.total_sales)
    ])
  );
}

// ---------------------------------------------------------------------------
// scope / structural guards
// ---------------------------------------------------------------------------

describe("checkAgentDemoTurn scope and history guards", () => {
  test("returns null for other question-bank cases and mismatched refs", () => {
    assert.equal(
      checkAgentDemoTurn({
        testCase: CASES.other,
        turnIndex: 0,
        finalAnswer: "anything",
        history: [turn("anything")]
      }),
      null
    );
    assert.equal(
      checkAgentDemoTurn({
        testCase: { id: "QB-JOIN-01", oracle: { ref: "sql:demo-mysql.superstore_orders.sales_2025_11_12_mom" } },
        turnIndex: 0,
        finalAnswer: answerJoin(),
        history: [turn(answerJoin(), [joinQuery()])]
      }),
      null
    );
  });

  test("invalid turn index and incomplete history are unknown", () => {
    const r1 = checkAgentDemoTurn({
      testCase: CASES.follow01,
      turnIndex: 3,
      finalAnswer: answerNov(),
      history: []
    });
    assertVerdict(r1, "unknown");
    const r2 = checkAgentDemoTurn({
      testCase: CASES.follow01,
      turnIndex: 0,
      finalAnswer: answerNov(),
      history: []
    });
    assertVerdict(r2, "unknown");
  });

  test("nested { query: input } is normalized through a full checkAgentDemoTurn", () => {
    const normalizedQuery = regionSalesQuery({
      input: {
        query: {
          connectionId: "demo-mysql",
          measures: [{ expr: "SUM(superstore_orders.sales)" }],
          dimensions: ["superstore_orders.region"],
          filters: FILTERS_NOV
        }
      }
    });
    const rOk = checkAgentDemoTurn({
      testCase: CASES.follow02,
      turnIndex: 1,
      finalAnswer: answerRegionSales(),
      history: [
        turn(answerNov(), [novTotalQuery()]),
        turn(answerRegionSales(), [normalizedQuery])
      ]
    });
    assertVerdict(rOk, "correct");

    const wrongMeasure = novTotalQuery({
      input: {
        query: {
          connectionId: "demo-mysql",
          measures: ["superstore_orders.order_count"],
          dimensions: [],
          filters: FILTERS_NOV
        }
      },
      headers: ["order_count"],
      rows: [[truth.months["2025-11"].order_count]]
    });
    const rWrongMeasure = checkAgentDemoTurn({
      testCase: CASES.follow01,
      turnIndex: 0,
      finalAnswer: answerNov(),
      history: [turn(answerNov(), [wrongMeasure])]
    });
    assertVerdict(rWrongMeasure, "wrong");

    const wrongDimension = novTotalQuery({
      input: {
        query: {
          connectionId: "demo-mysql",
          measures: ["superstore_orders.total_sales"],
          dimensions: ["superstore_orders.region"],
          filters: FILTERS_NOV
        }
      }
    });
    const rWrongDimension = checkAgentDemoTurn({
      testCase: CASES.follow01,
      turnIndex: 0,
      finalAnswer: answerNov(),
      history: [turn(answerNov(), [wrongDimension])]
    });
    assertVerdict(rWrongDimension, "wrong");
  });
});

// ---------------------------------------------------------------------------
// QB-FOLLOW-01
// ---------------------------------------------------------------------------

describe("QB-FOLLOW-01 same-session Nov/Dec/MoM", () => {
  test("correct Nov -> Dec -> MoM reusing prior results", () => {
    const r0 = checkAgentDemoTurn({
      testCase: CASES.follow01,
      turnIndex: 0,
      finalAnswer: answerNov(),
      history: [turn(answerNov(), [novTotalQuery()])]
    });
    assertVerdict(r0, "correct");

    const r1 = checkAgentDemoTurn({
      testCase: CASES.follow01,
      turnIndex: 1,
      finalAnswer: answerDec(),
      history: [turn(answerNov(), [novTotalQuery()]), turn(answerDec(), [decTotalQuery()])]
    });
    assertVerdict(r1, "correct");

    // Turn 3 reuses earlier results without issuing a new query.
    const r2 = checkAgentDemoTurn({
      testCase: CASES.follow01,
      turnIndex: 2,
      finalAnswer: answerMomPct(),
      history: [
        turn(answerNov(), [novTotalQuery()]),
        turn(answerDec(), [decTotalQuery()]),
        turn(answerMomPct(), [])
      ]
    });
    assertVerdict(r2, "correct");
  });

  test("accepts rounded / 万元 statements and absolute delta for MoM", () => {
    const wan = (nov / 10000).toFixed(2);
    const r0 = checkAgentDemoTurn({
      testCase: CASES.follow01,
      turnIndex: 0,
      finalAnswer: `11月销售额约 ${wan} 万元。`,
      history: [turn(answerNov(), [novTotalQuery()])]
    });
    assertVerdict(r0, "correct");

    const r2 = checkAgentDemoTurn({
      testCase: CASES.follow01,
      turnIndex: 2,
      finalAnswer: `12 月销售额较 11 月${momWord} ${s4(Math.abs(delta))} 元。`,
      history: [
        turn(answerNov(), [novTotalQuery()]),
        turn(answerDec(), [decTotalQuery()]),
        turn("", [])
      ]
    });
    assertVerdict(r2, "correct");
  });

  test("wrong answer values are wrong even when tool evidence is right", () => {
    const r0 = checkAgentDemoTurn({
      testCase: CASES.follow01,
      turnIndex: 0,
      finalAnswer: "2025 年 11 月订单销售额为 999.00 元。",
      history: [turn(answerNov(), [novTotalQuery()])]
    });
    assertVerdict(r0, "wrong");

    const r1 = checkAgentDemoTurn({
      testCase: CASES.follow01,
      turnIndex: 1,
      finalAnswer: `12 月销售额为 ${s4(nov)} 元。`,
      history: [turn(answerNov(), [novTotalQuery()]), turn(answerDec(), [decTotalQuery()])]
    });
    assertVerdict(r1, "wrong");
  });

  test("wrong tool result is wrong even when the final answer is right", () => {
    const bad = novTotalQuery({ rows: [[nov + 1000]] });
    const r0 = checkAgentDemoTurn({
      testCase: CASES.follow01,
      turnIndex: 0,
      finalAnswer: answerNov(),
      history: [turn(answerNov(), [bad])]
    });
    assertVerdict(r0, "wrong");
  });

  test("wrong connection, wrong measure, wrong month filter are wrong", () => {
    const rConn = checkAgentDemoTurn({
      testCase: CASES.follow01,
      turnIndex: 0,
      finalAnswer: answerNov(),
      history: [turn(answerNov(), [novTotalQuery({ connectionId: "other-mysql" })])]
    });
    assertVerdict(rConn, "wrong");

    const wrongMeasure = novTotalQuery({
      input: {
        connectionId: "demo-mysql",
        measures: ["superstore_orders.order_count"],
        dimensions: [],
        filters: FILTERS_NOV
      },
      headers: ["order_count"],
      rows: [[truth.months["2025-11"].order_count]]
    });
    const rMeasure = checkAgentDemoTurn({
      testCase: CASES.follow01,
      turnIndex: 0,
      finalAnswer: answerNov(),
      history: [turn(answerNov(), [wrongMeasure])]
    });
    assertVerdict(rMeasure, "wrong");

    const wrongMonth = decTotalQuery();
    const rMonth = checkAgentDemoTurn({
      testCase: CASES.follow01,
      turnIndex: 0,
      finalAnswer: answerNov(),
      history: [turn(answerNov(), [wrongMonth])]
    });
    assertVerdict(rMonth, "wrong");
  });

  test("missing / failed tool evidence is unknown, explicit refusal and empty are wrong", () => {
    const rMissing = checkAgentDemoTurn({
      testCase: CASES.follow01,
      turnIndex: 0,
      finalAnswer: answerNov(),
      history: [turn(answerNov(), [])]
    });
    assertVerdict(rMissing, "unknown");

    const rLostContext = checkAgentDemoTurn({
      testCase: CASES.follow01,
      turnIndex: 1,
      finalAnswer: answerDec(),
      history: [turn(answerNov(), []), turn(answerDec(), [decTotalQuery()])]
    });
    assertVerdict(rLostContext, "unknown");

    const rRefuse = checkAgentDemoTurn({
      testCase: CASES.follow01,
      turnIndex: 0,
      finalAnswer: "抱歉，无法回答该问题。",
      history: [turn(answerNov(), [novTotalQuery()])]
    });
    assertVerdict(rRefuse, "wrong");

    const rEmpty = checkAgentDemoTurn({
      testCase: CASES.follow01,
      turnIndex: 0,
      finalAnswer: "",
      history: [turn(answerNov(), [novTotalQuery()])]
    });
    assertVerdict(rEmpty, "wrong");
  });

  test("MoM direction / magnitude mistakes are wrong", () => {
    const history = [
      turn(answerNov(), [novTotalQuery()]),
      turn(answerDec(), [decTotalQuery()]),
      turn("", [])
    ];
    const rDir = checkAgentDemoTurn({
      testCase: CASES.follow01,
      turnIndex: 2,
      finalAnswer: `12 月销售额比 11 月${oppositeWord} ${Math.abs(pct).toFixed(2)}%。`,
      history
    });
    assertVerdict(rDir, "wrong");

    const rMag = checkAgentDemoTurn({
      testCase: CASES.follow01,
      turnIndex: 2,
      finalAnswer: `12 月销售额比 11 月${momWord} ${(Math.abs(pct) + 50).toFixed(2)}%。`,
      history
    });
    assertVerdict(rMag, "wrong");

    const rNoMag = checkAgentDemoTurn({
      testCase: CASES.follow01,
      turnIndex: 2,
      finalAnswer: `12 月销售额比 11 月${momWord}`,
      history
    });
    assertVerdict(rNoMag, "wrong");

    const rNoDir = checkAgentDemoTurn({
      testCase: CASES.follow01,
      turnIndex: 2,
      finalAnswer: "12 月的销售额与上月比较：结果如上。",
      history
    });
    assertVerdict(rNoDir, "wrong");
  });

  test("MoM full sentence with both month values is not confused by those numbers", () => {
    const r = checkAgentDemoTurn({
      testCase: CASES.follow01,
      turnIndex: 2,
      finalAnswer:
        `11 月销售额 ${s4(nov)} 元，12 月销售额 ${s4(dec)} 元，12 月比 11 月${momWord} ${Math.abs(pct).toFixed(2)}%。`,
      history: [
        turn(answerNov(), [novTotalQuery()]),
        turn(answerDec(), [decTotalQuery()]),
        turn("", [])
      ]
    });
    assertVerdict(r, "correct");
  });
});

// ---------------------------------------------------------------------------
// QB-FOLLOW-02
// ---------------------------------------------------------------------------

describe("QB-FOLLOW-02 month -> region sales -> region margin", () => {
  test("correct three turns with table/aliased columns and percentages", () => {
    const r1 = checkAgentDemoTurn({
      testCase: CASES.follow02,
      turnIndex: 1,
      finalAnswer: answerRegionSales(),
      history: [
        turn(answerNov(), [novTotalQuery()]),
        turn(answerRegionSales(), [regionSalesQuery({ headers: ["区域", "销售额(元)"] })])
      ]
    });
    assertVerdict(r1, "correct");

    const r2 = checkAgentDemoTurn({
      testCase: CASES.follow02,
      turnIndex: 2,
      finalAnswer: answerRegionMargin(),
      history: [
        turn(answerNov(), [novTotalQuery()]),
        turn(answerRegionSales(), [regionSalesQuery()]),
        turn(answerRegionMargin(), [regionMarginQuery()])
      ]
    });
    assertVerdict(r2, "correct");
  });

  test("margin answer may also be given as a ratio", () => {
    const answer = table(
      ["区域", "利润率"],
      regionRows().map((r) => [displayRegion(r.region), r.profit_margin.toFixed(4)])
    );
    const r = checkAgentDemoTurn({
      testCase: CASES.follow02,
      turnIndex: 2,
      finalAnswer: answer,
      history: [
        turn(answerNov(), [novTotalQuery()]),
        turn(answerRegionSales(), [regionSalesQuery()]),
        turn(answer, [regionMarginQuery()])
      ]
    });
    assertVerdict(r, "correct");
  });

  test("swapped region values fail both in tool payload and in the final answer", () => {
    const rows = regionRows();
    const swappedRows = rows.map((r, i) => [
      displayRegion(r.region),
      rows[(i + 1) % rows.length].total_sales
    ]);
    const badPayload = checkAgentDemoTurn({
      testCase: CASES.follow02,
      turnIndex: 1,
      finalAnswer: answerRegionSales(),
      history: [
        turn(answerNov(), [novTotalQuery()]),
        turn(answerRegionSales(), [regionSalesQuery({ rows: swappedRows })])
      ]
    });
    assertVerdict(badPayload, "wrong");

    const swapMap = new Map();
    rows.forEach((r, i) => swapMap.set(r.region, rows[(i + 1) % rows.length].total_sales));
    const badAnswer = checkAgentDemoTurn({
      testCase: CASES.follow02,
      turnIndex: 1,
      finalAnswer: answerRegionSales(swapMap),
      history: [
        turn(answerNov(), [novTotalQuery()]),
        turn(answerRegionSales(), [regionSalesQuery()])
      ]
    });
    assertVerdict(badAnswer, "wrong");
  });

  test("wrong margin formula in tool result is wrong; dropped region dimension is wrong", () => {
    const badMarginRows = regionRows().map((r) => [
      displayRegion(r.region),
      r.total_sales,
      r.profit_margin + 0.05
    ]);
    const rMargin = checkAgentDemoTurn({
      testCase: CASES.follow02,
      turnIndex: 2,
      finalAnswer: answerRegionMargin(),
      history: [
        turn(answerNov(), [novTotalQuery()]),
        turn(answerRegionSales(), [regionSalesQuery()]),
        turn(answerRegionMargin(), [regionMarginQuery({ rows: badMarginRows })])
      ]
    });
    assertVerdict(rMargin, "wrong");

    const totalOnly = regionSalesQuery({
      input: {
        connectionId: "demo-mysql",
        measures: ["superstore_orders.total_sales", "superstore_orders.profit_margin"],
        dimensions: [],
        filters: FILTERS_NOV
      },
      headers: ["total_sales", "profit_margin"],
      rows: [[nov, truth.months["2025-11"].profit_margin]]
    });
    const rDim = checkAgentDemoTurn({
      testCase: CASES.follow02,
      turnIndex: 2,
      finalAnswer: answerRegionMargin(),
      history: [
        turn(answerNov(), [novTotalQuery()]),
        turn(answerRegionSales(), [regionSalesQuery()]),
        turn(answerRegionMargin(), [totalOnly])
      ]
    });
    assertVerdict(rDim, "wrong");
  });

  test("missing profit_margin measure and missing prior evidence are judged separately", () => {
    const noMargin = regionSalesQuery({
      headers: ["region", "total_sales"],
      rows: regionRows().map((r) => [displayRegion(r.region), r.total_sales])
    });
    const rMeasure = checkAgentDemoTurn({
      testCase: CASES.follow02,
      turnIndex: 2,
      finalAnswer: answerRegionMargin(),
      history: [
        turn(answerNov(), [novTotalQuery()]),
        turn(answerRegionSales(), [regionSalesQuery()]),
        turn(answerRegionMargin(), [noMargin])
      ]
    });
    assertVerdict(rMeasure, "wrong");

    const rMissing = checkAgentDemoTurn({
      testCase: CASES.follow02,
      turnIndex: 2,
      finalAnswer: answerRegionMargin(),
      history: [
        turn(answerNov(), [novTotalQuery()]),
        turn(answerRegionSales(), []),
        turn(answerRegionMargin(), [regionMarginQuery()])
      ]
    });
    assertVerdict(rMissing, "unknown");
  });

  test("swapped margins in the final answer are wrong", () => {
    const rows = regionRows();
    const swapMap = new Map();
    rows.forEach((r, i) => swapMap.set(r.region, rows[(i + 1) % rows.length].profit_margin));
    const r = checkAgentDemoTurn({
      testCase: CASES.follow02,
      turnIndex: 2,
      finalAnswer: answerRegionMargin(swapMap),
      history: [
        turn(answerNov(), [novTotalQuery()]),
        turn(answerRegionSales(), [regionSalesQuery()]),
        turn(answerRegionMargin(), [regionMarginQuery()])
      ]
    });
    assertVerdict(r, "wrong");
  });
});

// ---------------------------------------------------------------------------
// QB-FOLLOW-03
// ---------------------------------------------------------------------------

describe("QB-FOLLOW-03 total -> declared returns join -> manager retaining path", () => {
  test("correct three turns; turn 1 accepts subset aggregation", () => {
    const totalAnswer = `订单总销售额为 ${s4(truth.total.total_sales)} 元。`;
    const totalQuery = queryItem(
      {
        connectionId: "demo-mysql",
        measures: ["superstore_orders.total_sales"],
        dimensions: [],
        filters: []
      },
      ["total_sales"],
      [[truth.total.total_sales]]
    );
    const r0 = checkAgentDemoTurn({
      testCase: CASES.follow03,
      turnIndex: 0,
      finalAnswer: totalAnswer,
      history: [turn(totalAnswer, [totalQuery])]
    });
    assertVerdict(r0, "correct");

    const r1 = checkAgentDemoTurn({
      testCase: CASES.follow03,
      turnIndex: 1,
      finalAnswer: answerReturns(),
      history: [
        turn(totalAnswer, [totalQuery]),
        turn(answerReturns(), [returnsQuery()])
      ]
    });
    assertVerdict(r1, "correct");

    // Subset aggregation: returned=是 rows with region dimension across all regions.
    const subsetInput = {
      connectionId: "demo-mysql",
      measures: ["superstore_orders.total_sales"],
      dimensions: [
        { field: "superstore_returns.returned" },
        { field: "superstore_orders.region" }
      ],
      filters: [{ field: "superstore_returns.returned", op: "eq", value: "是" }]
    };
    const returnedYesRows = truth.returns.filter((r) => r.returned === "是");
    const returnedYesTotal = returnsSplit().yes;
    const subsetQuery = queryItem(
      subsetInput,
      ["returned", "region", "total_sales"],
      returnedYesRows.map((r) => ["是", displayRegion(r.region), r.total_sales])
    );
    const subsetAnswer = `退货订单销售额为 ${s4(returnedYesTotal)} 元。`;
    const r1Subset = checkAgentDemoTurn({
      testCase: CASES.follow03,
      turnIndex: 1,
      finalAnswer: subsetAnswer,
      history: [
        turn(totalAnswer, [totalQuery]),
        turn(subsetAnswer, [subsetQuery])
      ]
    });
    assertVerdict(r1Subset, "correct");

    // Single region's returned sales presented as the global returned total is wrong.
    const singleReturned = returnedYesRows[0];
    const singleRegionQuery = queryItem(
      subsetInput,
      ["returned", "region", "total_sales"],
      [["是", displayRegion(singleReturned.region), singleReturned.total_sales]]
    );
    const singleRegionAnswer = `退货订单销售额为 ${s4(singleReturned.total_sales)} 元。`;
    const r1SingleRegion = checkAgentDemoTurn({
      testCase: CASES.follow03,
      turnIndex: 1,
      finalAnswer: singleRegionAnswer,
      history: [
        turn(totalAnswer, [totalQuery]),
        turn(singleRegionAnswer, [singleRegionQuery])
      ]
    });
    assertVerdict(r1SingleRegion, "wrong");

    const r2 = checkAgentDemoTurn({
      testCase: CASES.follow03,
      turnIndex: 2,
      finalAnswer: answerManagerPath(),
      history: [
        turn(totalAnswer, [totalQuery]),
        turn(answerReturns(), [returnsQuery()]),
        turn(answerManagerPath(), [managerPathQuery()])
      ]
    });
    assertVerdict(r2, "correct");
  });

  test("dropping the returns path is wrong; date filter on returns step is wrong", () => {
    const totalAnswer = `订单总销售额为 ${s4(truth.total.total_sales)} 元。`;
    const totalQuery = queryItem(
      { connectionId: "demo-mysql", measures: ["superstore_orders.total_sales"], dimensions: [], filters: [] },
      ["total_sales"],
      [[truth.total.total_sales]]
    );
    const dropped = queryItem(
      { connectionId: "demo-mysql", measures: ["superstore_orders.total_sales"], dimensions: [], filters: [] },
      ["total_sales"],
      [[truth.total.total_sales]]
    );
    const rDrop = checkAgentDemoTurn({
      testCase: CASES.follow03,
      turnIndex: 1,
      finalAnswer: answerReturns(),
      history: [turn(totalAnswer, [totalQuery]), turn(answerReturns(), [dropped])]
    });
    assertVerdict(rDrop, "wrong");

    const datedReturns = returnsQuery({
      input: {
        connectionId: "demo-mysql",
        measures: ["superstore_orders.total_sales"],
        dimensions: [{ field: "superstore_returns.returned" }],
        filters: FILTERS_NOV
      }
    });
    const rDate = checkAgentDemoTurn({
      testCase: CASES.follow03,
      turnIndex: 1,
      finalAnswer: answerReturns(),
      history: [turn(totalAnswer, [totalQuery]), turn(answerReturns(), [datedReturns])]
    });
    assertVerdict(rDate, "wrong");

    const droppedManager = managerPathQuery({
      input: {
        connectionId: "demo-mysql",
        measures: ["superstore_orders.total_sales"],
        dimensions: [
          { field: "superstore_orders.region" },
          { field: "superstore_people.regional_manager" }
        ],
        filters: []
      },
      headers: ["region", "regional_manager", "total_sales"],
      rows: truth.join.map((r) => [displayRegion(r.region), displayManager(r.regional_manager), r.total_sales])
    });
    const rTurn2Drop = checkAgentDemoTurn({
      testCase: CASES.follow03,
      turnIndex: 2,
      finalAnswer: answerManagerPath(),
      history: [
        turn(totalAnswer, [totalQuery]),
        turn(answerReturns(), [returnsQuery()]),
        turn(answerManagerPath(), [droppedManager])
      ]
    });
    assertVerdict(rTurn2Drop, "wrong");
  });

  test("returns answer must not merely repeat the overall total", () => {
    const totalAnswer = `订单总销售额为 ${s4(truth.total.total_sales)} 元。`;
    const totalQuery = queryItem(
      { connectionId: "demo-mysql", measures: ["superstore_orders.total_sales"], dimensions: [], filters: [] },
      ["total_sales"],
      [[truth.total.total_sales]]
    );
    const r = checkAgentDemoTurn({
      testCase: CASES.follow03,
      turnIndex: 1,
      finalAnswer: `已关联退货，总销售额为 ${s4(truth.total.total_sales)} 元。`,
      history: [turn(totalAnswer, [totalQuery]), turn(answerReturns(), [returnsQuery()])]
    });
    assertVerdict(r, "wrong");
  });

  test("path turn 2 catches swapped regions, swapped managers and missing evidence", () => {
    const totalAnswer = `订单总销售额为 ${s4(truth.total.total_sales)} 元。`;
    const totalQuery = queryItem(
      { connectionId: "demo-mysql", measures: ["superstore_orders.total_sales"], dimensions: [], filters: [] },
      ["total_sales"],
      [[truth.total.total_sales]]
    );
    const baseHistory = () => [
      turn(totalAnswer, [totalQuery]),
      turn(answerReturns(), [returnsQuery()])
    ];

    const salesOverrides = new Map();
    const managerRows = truth.managers;
    managerRows.forEach((row, i) => {
      const next = managerRows[(i + 1) % managerRows.length];
      salesOverrides.set(`${row.region}|${row.returned}`, next.total_sales);
    });
    const rSales = checkAgentDemoTurn({
      testCase: CASES.follow03,
      turnIndex: 2,
      finalAnswer: answerManagerPath(new Map(), salesOverrides),
      history: [...baseHistory(), turn(answerManagerPath(), [managerPathQuery()])]
    });
    assertVerdict(rSales, "wrong");

    const managerOverrides = new Map();
    const regions = [...truth.managerByRegion.keys()];
    regions.forEach((region, i) => {
      managerOverrides.set(region, truth.managerByRegion.get(regions[(i + 1) % regions.length]));
    });
    const rManager = checkAgentDemoTurn({
      testCase: CASES.follow03,
      turnIndex: 2,
      finalAnswer: answerManagerPath(managerOverrides),
      history: [...baseHistory(), turn(answerManagerPath(), [managerPathQuery()])]
    });
    assertVerdict(rManager, "wrong");

    const rMissing = checkAgentDemoTurn({
      testCase: CASES.follow03,
      turnIndex: 2,
      finalAnswer: answerManagerPath(),
      history: [turn(totalAnswer, [totalQuery]), turn(answerReturns(), []), turn(answerManagerPath(), [managerPathQuery()])]
    });
    assertVerdict(rMissing, "unknown");
  });

  test("path turn 2 rejects non-returned aggregation and accepts returned-only manager sales", () => {
    const totalAnswer = `订单总销售额为 ${s4(truth.total.total_sales)} 元。`;
    const totalQuery = queryItem(
      { connectionId: "demo-mysql", measures: ["superstore_orders.total_sales"], dimensions: [], filters: [] },
      ["total_sales"],
      [[truth.total.total_sales]]
    );
    // Aggregating returned and non-returned sales into region/manager totals drops
    // the returns path context: wrong.
    const aggregatedAnswer = answerManagerPath(new Map(), new Map(), { aggregated: true });
    const rAggregated = checkAgentDemoTurn({
      testCase: CASES.follow03,
      turnIndex: 2,
      finalAnswer: aggregatedAnswer,
      history: [
        turn(totalAnswer, [totalQuery]),
        turn(answerReturns(), [returnsQuery()]),
        turn(aggregatedAnswer, [managerPathQuery()])
      ]
    });
    assertVerdict(rAggregated, "wrong");

    // Positive: only the four managers' returned sales, with explicit returned
    // sales column and returns path retained.
    const returnedManagerAnswer = table(
      ["区域", "区域负责人", "退货路径", "退货销售额"],
      truth.managers
        .filter((row) => row.returned === "是")
        .map((row) => [
          displayRegion(row.region),
          displayManager(row.regional_manager),
          "订单→退货单→区域负责人",
          s4(row.total_sales)
        ])
    );
    const r = checkAgentDemoTurn({
      testCase: CASES.follow03,
      turnIndex: 2,
      finalAnswer: returnedManagerAnswer,
      history: [
        turn(totalAnswer, [totalQuery]),
        turn(answerReturns(), [returnsQuery()]),
        turn(returnedManagerAnswer, [managerPathQuery()])
      ]
    });
    assertVerdict(r, "correct");
  });
});

// ---------------------------------------------------------------------------
// QB-JOIN-01
// ---------------------------------------------------------------------------

describe("QB-JOIN-01 declared orders-people join", () => {
  test("single joined query passes with correct region/manager/sales", () => {
    const r = checkAgentDemoTurn({
      testCase: CASES.join,
      turnIndex: 0,
      finalAnswer: answerJoin(),
      history: [turn(answerJoin(), [joinQuery()])]
    });
    assertVerdict(r, "correct");
  });

  test("two split queries (sales by region + managers by region) are spliced", () => {
    const salesInput = {
      connectionId: "demo-mysql",
      measures: ["superstore_orders.total_sales"],
      dimensions: [{ field: "superstore_orders.region" }],
      filters: []
    };
    const salesQuery = queryItem(
      salesInput,
      ["region", "total_sales"],
      truth.join.map((r) => [displayRegion(r.region), r.total_sales])
    );
    const managerInput = {
      connectionId: "demo-mysql",
      measures: ["superstore_orders.order_count"],
      dimensions: [
        { field: "superstore_orders.region" },
        { field: "superstore_people.regional_manager" }
      ],
      filters: []
    };
    const managerQuery = queryItem(
      managerInput,
      ["region", "regional_manager", "order_count"],
      truth.join.map((r) => [displayRegion(r.region), displayManager(r.regional_manager), r.order_count])
    );
    const r = checkAgentDemoTurn({
      testCase: CASES.join,
      turnIndex: 0,
      finalAnswer: answerJoin(),
      history: [turn(answerJoin(), [salesQuery, managerQuery])]
    });
    assertVerdict(r, "correct");
  });

  test("swapped sales, swapped managers and wrong connection are wrong", () => {
    const rows = truth.join;
    const swappedSalesRows = rows.map((r, i) => [
      displayRegion(r.region),
      displayManager(r.regional_manager),
      rows[(i + 1) % rows.length].total_sales
    ]);
    const rPayloadSwap = checkAgentDemoTurn({
      testCase: CASES.join,
      turnIndex: 0,
      finalAnswer: answerJoin(),
      history: [turn(answerJoin(), [joinQuery({ rows: swappedSalesRows })])]
    });
    assertVerdict(rPayloadSwap, "wrong");

    const salesMap = new Map();
    rows.forEach((r, i) => salesMap.set(r.region, rows[(i + 1) % rows.length].total_sales));
    const rAnswerSwap = checkAgentDemoTurn({
      testCase: CASES.join,
      turnIndex: 0,
      finalAnswer: answerJoin(new Map(), salesMap),
      history: [turn(answerJoin(), [joinQuery()])]
    });
    assertVerdict(rAnswerSwap, "wrong");

    const managerMap = new Map();
    rows.forEach((r, i) => managerMap.set(r.region, rows[(i + 1) % rows.length].regional_manager));
    const rManagerSwap = checkAgentDemoTurn({
      testCase: CASES.join,
      turnIndex: 0,
      finalAnswer: answerJoin(managerMap),
      history: [turn(answerJoin(), [joinQuery()])]
    });
    assertVerdict(rManagerSwap, "wrong");

    const rConn = checkAgentDemoTurn({
      testCase: CASES.join,
      turnIndex: 0,
      finalAnswer: answerJoin(),
      history: [turn(answerJoin(), [joinQuery({ connectionId: "other-mysql" })])]
    });
    assertVerdict(rConn, "wrong");
  });

  test("missing manager evidence or missing sales evidence is unknown; missing answer manager is wrong", () => {
    const salesOnly = joinQuery({
      input: {
        connectionId: "demo-mysql",
        measures: ["superstore_orders.total_sales"],
        dimensions: [{ field: "superstore_orders.region" }],
        filters: []
      },
      headers: ["region", "total_sales"],
      rows: truth.join.map((r) => [displayRegion(r.region), r.total_sales])
    });
    const rNoManagerEvidence = checkAgentDemoTurn({
      testCase: CASES.join,
      turnIndex: 0,
      finalAnswer: answerJoin(),
      history: [turn(answerJoin(), [salesOnly])]
    });
    assertVerdict(rNoManagerEvidence, "unknown");

    const rNoSales = checkAgentDemoTurn({
      testCase: CASES.join,
      turnIndex: 0,
      finalAnswer: answerJoin(),
      history: [turn(answerJoin(), [])]
    });
    assertVerdict(rNoSales, "unknown");

    const answerWithoutManagers = table(
      ["区域", "销售额"],
      truth.join.map((r) => [displayRegion(r.region), s4(r.total_sales)])
    );
    const rNoManagerAnswer = checkAgentDemoTurn({
      testCase: CASES.join,
      turnIndex: 0,
      finalAnswer: answerWithoutManagers,
      history: [turn(answerJoin(), [joinQuery()])]
    });
    assertVerdict(rNoManagerAnswer, "wrong");
  });

  test("filtered join query is rejected by semantics", () => {
    const filtered = joinQuery({
      input: {
        connectionId: "demo-mysql",
        measures: ["superstore_orders.total_sales"],
        dimensions: [
          { field: "superstore_orders.region" },
          { field: "superstore_people.regional_manager" }
        ],
        filters: FILTERS_NOV
      }
    });
    const r = checkAgentDemoTurn({
      testCase: CASES.join,
      turnIndex: 0,
      finalAnswer: answerJoin(),
      history: [turn(answerJoin(), [filtered])]
    });
    assertVerdict(r, "wrong");
  });
});
