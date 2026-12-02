import assert from "node:assert/strict";
import { test } from "node:test";
import { checkLedger } from "./check-e2e-ledger.mjs";

const ID = "REQ-0999";
const SUITE = "UAT-SUITE-EXAMPLE";
const DIR = "example";
const SPEC = "lucy-20261202-example-spec.md";
const PLAN = "lucy-20261202-example-plan.md";
const RUN = "2026-12-02-example/report.md";
const OTHER = "UAT-SUITE-OTHER";
const OLD = "REQ-030-090";

function inventory(...rows) {
  return [
    "| 稳定 ID | 历史别名 | 漏斗阶段 | 关联文档 |",
    "|---|---|---|---|",
    ...rows,
  ].join("\n");
}

function indexRow(id = ID, name = SUITE, dir = DIR) {
  return `| \`${name}\` | ${id} | [套件](suites/${dir}/suite.md) | Docker | — | **NOT RUN** |`;
}

function ledgerRow({
  id = ID,
  alias = id,
  doc = `[Spec](../specs/${SPEC}) · [Plan](../plans/${PLAN})`,
  suite = `[${SUITE}](../qa/uat/suites/${DIR}/suite.md)`,
  recent = `[报告](../qa/uat/suites/${DIR}/runs/${RUN})`,
} = {}) {
  return `| ${alias} | ${id} | ${doc} | ${suite} | ${recent} | — |`;
}

function evaluate({
  rows = [ledgerRow()],
  indexText = indexRow(),
  archived = [],
  demand = [`| ${ID} | — | S3｜ | [Spec](../specs/${SPEC}) |`],
  missing = [],
  section = "## 2. 勾连表",
} = {}) {
  return checkLedger({
    ledgerText: [
      section,
      "",
      "| 清单 ID | REQ | 开发台 Spec | 测试台 Suite | 最近 UAT | 备注 |",
      "|---|---|---|---|---|---|",
      ...rows,
      "",
      "## 3. 文字旁证",
      ledgerRow(),
    ].join("\n"),
    inventories: [inventory(...demand), ...(archived.length ? [inventory(...archived)] : [])],
    registry: { [SUITE]: { tier: "strict" } },
    indexText,
    exists: (rel) => !missing.includes(rel),
  });
}

test("checks live rows and same-suite reports, including nested report paths", () => {
  assert.deepEqual(evaluate(), { issues: [], rowCount: 1 });
  assert.throws(() => evaluate({ section: "## 2. 另一个章节" }), /缺少.*六列主表/);
  assert.throws(() => evaluate({ rows: [`| ${ID} | ${ID} |`] }), /主行格式错误/);
});

test("requires the matching demand and the registered Spec and checks Plan existence", () => {
  const { issues } = evaluate({
    rows: [ledgerRow({ doc: `[Spec](../specs/lucy-other-spec.md) · [Plan](../plans/${PLAN})` })],
    missing: [`docs/plans/${PLAN}`],
  });
  assert.deepEqual(issues, [
    `${ID} 开发台链接不存在：docs/plans/${PLAN}`,
    `${ID} 开发台未链接需求台登记的主 Spec`,
  ]);
  assert.ok(evaluate({ demand: ["| REQ-0001 | — | S3｜ | — |"] }).issues.some((issue) => issue.includes("需求台缺少")));
  assert.ok(evaluate({ archived: [`| ${ID} | — | X_DEF｜ | [Spec](../specs/${SPEC}) |`] }).issues.some((issue) => issue.includes("需求台重复")));
});

test("matches suitename, path and owner on the very same index row", () => {
  const otherOwner = "REQ-0998";
  const wrong = evaluate({ indexText: [
    indexRow(otherOwner),
    indexRow(ID, OTHER, "other"),
  ].join("\n") });
  assert.ok(wrong.issues.some((issue) => issue.includes(`INDEX 的 ${SUITE} 主行未勾连`)));
  assert.ok(evaluate({ indexText: indexRow(ID, SUITE, "other") }).issues.some((issue) => issue.includes("名称与 INDEX 路径不对应")));
  assert.ok(evaluate({ indexText: `${indexRow()}\n${indexRow()}` }).issues.some((issue) => issue.includes("INDEX 重复登记")));
});

test("allows documented aliases for shared archived suites, but a wrong stable ID cannot override one", () => {
  const archived = [`| ${OLD} | P1-69 | X_DEF｜ | [Spec](../specs/${SPEC}) |`];
  const rows = [ledgerRow({ id: OLD, alias: "P1-69" })];
  assert.deepEqual(evaluate({ rows, archived, indexText: indexRow("P1-69") }).issues, []);
  assert.deepEqual(evaluate({ rows, archived, indexText: indexRow(`P1-69／${OLD}`) }).issues, []);
  assert.ok(evaluate({ rows, archived, indexText: indexRow("P1-69／REQ-030-091") }).issues.some((issue) => issue.includes("主行未勾连")));
});

test("rejects missing reports, cross-suite reports and path traversal in the evidence field", () => {
  assert.ok(evaluate({ missing: [`docs/qa/uat/suites/${DIR}/runs/${RUN}`] }).issues.some((issue) => issue.includes("测试台链接不存在")));
  for (const target of [
    "../qa/uat/suites/other/runs/other.md",
    `../qa/uat/suites/${DIR}/runs/README.md`,
    `../qa/uat/suites/${DIR}/runs/../../other/runs/other.md`,
  ]) assert.ok(evaluate({ rows: [ledgerRow({ recent: `[报告](${target})` })] }).issues.some((issue) => issue.includes("跑次不属于")));
});

test("a strict stable-ID suite needs a reverse join even if the ledger mentions it in prose", () => {
  const rows = [ledgerRow({ suite: "`not_registered`", recent: "**NOT RUN**" })];
  assert.deepEqual(evaluate({ rows }).issues, [`${ID} 缺少与 ${SUITE} 对应的勾连表主行`]);
  assert.deepEqual(evaluate({ rows, indexText: "" }).issues, []);
});

test("a claimed recent verdict needs a report or the matched INDEX entry", () => {
  for (const recent of [
    "**PASS**",
    "PASS WITH GAP（部分覆盖）",
    "**PASS** [别处](https://example.invalid/runs/pass.md)",
  ]) assert.ok(evaluate({ rows: [ledgerRow({ recent })] }).issues.some((issue) => issue.includes("总判定缺少")));
  const rows = [ledgerRow({ recent: "**PASS**（[INDEX](../qa/uat/INDEX.md)）" })];
  assert.deepEqual(evaluate({ rows }).issues, []);
  assert.ok(evaluate({ rows: [ledgerRow({ suite: "`not_registered`", recent: "**PASS** [INDEX](../qa/uat/INDEX.md)" })] }).issues.some((issue) => issue.includes("总判定缺少")));
});
