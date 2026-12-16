import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { classifyVerdict, evaluateSuiteRows, parseIndexRows } from "./uat-verdict-gate.mjs";

const ID = "UAT-SUITE-ALPHA";
const SUITE = "suites/sample/suite.md";
const REPORT = "suites/sample/runs/report.md";
const MIP = "suites/mcp-inquiry-performance/cases.md";
const validEvidence = `| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| WebUI 证据 | 前台 | 320 ms | 110 ms |
`;

function row({ dir = "sample", runs = "[跑次](runs/report.md)", verdict = "**PASS**" } = {}) {
  return `| \`${ID}\` | **REQ-0999** | [套件](suites/${dir}/suite.md) | 环境 | ${runs} | ${verdict} |`;
}

function evaluate(t, { text = row(), files = {}, entry = {}, registry, symlink } = {}) {
  const uatDir = mkdtempSync(path.join(tmpdir(), "uat-verdict-gate-"));
  t.after(() => rmSync(uatDir, { recursive: true, force: true }));
  for (const [rel, content] of Object.entries({ [SUITE]: "# Suite", ...files })) {
    if (content === null) continue;
    const abs = path.join(uatDir, rel);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, content);
  }
  if (symlink) {
    const link = path.join(uatDir, REPORT);
    mkdirSync(path.dirname(link), { recursive: true });
    symlinkSync(path.resolve(uatDir, symlink), link);
  }
  const { violations, warnings } = evaluateSuiteRows({
    rows: parseIndexRows(text),
    registry: registry ?? { [ID]: { dir: "sample", faces: ["api"], tier: "strict", ...entry } },
    uatDir,
  });
  return { errors: violations.map(({ rule }) => rule), warnings: warnings.map(({ rule }) => rule) };
}

test("only the leading aggregate verdict counts, with exact tokens and qualifiers", () => {
  for (const [value, expected] of [
    ["**PASS**（R0 **FAIL** during warmup）", "PASS"],
    ["**FAIL**（first run） **PASS**（one subcase）", "FAIL"],
    ["**NOT PASS**（one case **PASS**）", "NOT PASS"],
    ["**PASS WITH FINDINGS**", "PASS WITH FINDINGS"],
    ["**PASS WITH GAPS**", "PASS WITH GAP"],
    ["**SEED_ONLY（冻结）**", "SEED_ONLY"],
    ["**FAIL（原完整范围）**：单臂 PASS", "FAIL"],
    ["case **PASS**", null],
    ["**PASSING**", null],
    ["**PASS WITH TYPO**", null],
  ]) assert.equal(classifyVerdict(value), expected, value);
});

test("only register actual suite rows and preserve escaped pipes in a cell", (t) => {
  const primary = row({ verdict: "**PASS**（a\\|b）" });
  const aux = `| \`${ID}\` | — | [子场景](suites/sample/cases.md#one) | notes | **NOT RUN** |`;
  const text = [primary, aux, "<!--", primary, "-->", '~~~md', primary, '~~~'].join("\n");
  const rows = parseIndexRows(text);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].columns, 6);
  assert.equal(rows[0].dir, "sample");
  assert.equal(rows[1].dir, null);
  assert.deepEqual(evaluate(t, { text, files: { [REPORT]: "# run" } }).errors, []);
});

test("detect missing, duplicate, and only-auxiliary registration", (t) => {
  assert.deepEqual(evaluate(t, { registry: {} }).errors, ["missing-faces-declaration"]);
  const text = row({ verdict: "**NOT RUN**", runs: "—" });
  assert.deepEqual(evaluate(t, { text: `${text}\n${text}` }).errors, ["duplicate-suite-row"]);
  assert.deepEqual(evaluate(t, { text: text.replace(SUITE, "suites/sample/cases.md") }).errors, ["orphan-registry-entry"]);
  assert.deepEqual(evaluate(t, {
    text: row().replace(SUITE, "suites/sample/cases.md"),
    registry: {},
  }).errors, ["aux-row-no-pass"]);
});

test("nonpassing registered rows still need a real suite, a matching registry, and a verdict", (t) => {
  const text = row({ verdict: "**NOT RUN**", runs: "—" });
  assert.deepEqual(evaluate(t, { text, files: { [SUITE]: null } }).errors, ["suite-file-missing"]);
  assert.deepEqual(evaluate(t, { text, entry: { dir: "other" } }).errors, ["suite-directory-mismatch"]);
  assert.deepEqual(evaluate(t, { text, entry: { faces: ["browser"] } }).errors, ["invalid-faces"]);
  assert.deepEqual(evaluate(t, { text: text.replace("— | ", "") }).errors, ["unparseable-verdict"]);
  assert.deepEqual(evaluate(t, { text: text.replace("**NOT RUN**", "未执行") }).errors, ["unparseable-verdict"]);
});

test("requires a real report for completed verdicts; a run directory README is insufficient", (t) => {
  assert.deepEqual(evaluate(t, { text: row({
    runs: "[汇总](runs/README.md)",
  }), files: { "suites/sample/runs/README.md": "# run index" } }).errors, ["verdict-requires-run-link"]);
  assert.deepEqual(evaluate(t, { text: row({ verdict: "**FAIL**", runs: "—" }) }).errors, ["verdict-requires-run-link"]);
  assert.deepEqual(evaluate(t).errors, ["run-file-missing"]);
  assert.deepEqual(evaluate(t, { files: { [REPORT]: "# run" } }).errors, []);
  assert.deepEqual(evaluate(t, {
    text: row({ runs: "[报告](suites/sample/runs/candidate/report.md#result)" }),
    files: { "suites/sample/runs/candidate/report.md": "# run" },
  }).errors, []);
});

test("never borrows evidence from a different suite or via path traversal or symlink", (t) => {
  const foreign = "suites/other/runs/report.md";
  const files = { [REPORT]: "# own report", [foreign]: validEvidence };
  for (const target of [foreign, "runs/../../other/runs/report.md", "https://example.invalid/runs/report.md"]) {
    assert.deepEqual(evaluate(t, {
      text: row({ runs: `[own](runs/report.md) · [other](${target})` }),
      files, entry: { faces: ["webui"] },
    }).errors, ["run-suite-mismatch", "webui-pass-requires-browser-evidence"]);
  }
  assert.deepEqual(evaluate(t, {
    files: { ...files, [REPORT]: null },
    symlink: foreign,
    entry: { faces: ["webui"] },
  }).errors, ["run-file-missing"]);
});

test("WebUI pass needs foreground and separate timings in a real evidence table", (t) => {
  const entry = { faces: ["webui"] };
  for (const content of [
    "前台浏览器未执行。Playwright 用例等下跑；primaryReady 320ms 预算。",
    validEvidence.replace("前台", "headless"),
    validEvidence.replace("110 ms", "未计时"),
    validEvidence.replace("320 ms", "0 ms"),
    validEvidence.replace("320 ms", "400–300 ms"),
    validEvidence.split("\n")[2],
    '~~~md\n' + validEvidence + '~~~',
    '<!--\n' + validEvidence + '-->',
  ]) assert.deepEqual(evaluate(t, { files: { [REPORT]: content }, entry }).errors, ["webui-pass-requires-browser-evidence"]);
  for (const content of [validEvidence, validEvidence.replace("110 ms", "未发请求")]) {
    assert.deepEqual(evaluate(t, { files: { [REPORT]: content }, entry }).errors, []);
  }
  assert.deepEqual(evaluate(t, {
    files: { [REPORT]: "# browser not measured" }, entry: { ...entry, tier: "legacy" },
  }), { errors: [], warnings: ["webui-pass-requires-browser-evidence"] });
});

test("PASS WITH FINDINGS remains a recorded partial result without implying WebUI or MCP passage", (t) => {
  const entry = { faces: ["webui", "mcp"] };
  assert.deepEqual(evaluate(t, { text: row({ verdict: "**PASS WITH FINDINGS**" }),
    files: { [REPORT]: "# Some cases remain NOT RUN" }, entry }).errors, []);
  assert.deepEqual(evaluate(t, { text: row({ verdict: "**PASS WITH GAP**" }),
    files: { [REPORT]: "# Some cases remain NOT RUN" }, entry,
  }).errors, ["webui-pass-requires-browser-evidence", "mcp-pass-requires-mip-linkage"]);
});

test("MCP linked means a labeled Markdown link to a real MIP document", (t) => {
  const mcp = { faces: ["mcp"] };
  const files = { [REPORT]: "# run" };
  assert.deepEqual(evaluate(t, { files, entry: mcp }).errors, ["mcp-pass-requires-mip-linkage"]);
  assert.deepEqual(evaluate(t, { files, entry: { ...mcp, mip: { status: "exempt", reason: " " } } }).errors, ["mip-exempt-requires-reason"]);
  assert.deepEqual(evaluate(t, { files, entry: { ...mcp, mip: { status: "exempt", reason: "No query path changed" } } }).errors, []);
  const entry = { ...mcp, mip: { status: "linked" } };
  const link = "[UAT-MIP-04](../mcp-inquiry-performance/cases.md#uat-mip-04)";
  for (const suite of ["UAT-MIP to follow", "<!--" + link + "-->", "[unrelated](../mcp-inquiry-performance/cases.md)"]) {
    assert.deepEqual(evaluate(t, { files: { ...files, [SUITE]: suite, [MIP]: "# MIP" }, entry }).errors, ["mip-linked-requires-reference"]);
  }
  assert.deepEqual(evaluate(t, { files: { ...files, [SUITE]: link }, entry }).errors, ["mip-linked-requires-reference"]);
  assert.deepEqual(evaluate(t, { files: { ...files, [SUITE]: link, [MIP]: "# MIP" }, entry }).errors, []);
});

test("local MCP acceptance needs measured control and candidate in a real run, without a MIP report", (t) => {
  const entry = { faces: ["mcp"], mip: { status: "local", reason: "单源参数修复" } };
  const timing = "| MCP 计时 | 合法请求 | 0.48 s | 421–510 ms |";
  const check = (report, overrides = {}) => evaluate(t, {
    entry, files: { [REPORT]: report, [SUITE]: timing }, ...overrides,
  }).errors;
  assert.deepEqual(check(timing), []);
  assert.deepEqual(check(timing, { text: row({ verdict: "**PASS WITH GAP**" }) }), []);
  assert.deepEqual(check(timing, { entry: { ...entry, mip: { status: "local" } } }), ["mip-local-requires-reason"]);
  for (const report of ["", "<!--" + timing + "-->", "~~~\n" + timing + "\n~~~",
    timing.replace("0.48 s", "—"), timing.replace("421–510 ms", "NOT RUN"), timing.replace("合法请求", "")]) {
    assert.deepEqual(check(report), ["mip-local-requires-timing"]);
  }
  assert.deepEqual(check(timing, { entry: { ...entry, mip: { status: "linked" } } }), ["mip-linked-requires-reference"]);
  assert.deepEqual(check(timing, { entry: { ...entry, faces: ["mcp", "webui"] } }), ["webui-pass-requires-browser-evidence"]);
  assert.deepEqual(check("", { text: row({ verdict: "**BLOCKED**" }) }), []);
});
