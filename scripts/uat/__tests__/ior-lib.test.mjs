import assert from "node:assert/strict";
import test from "node:test";
import { classifyHits } from "../ior-cases-paths.mjs";
import { ior12 } from "../ior-cases-core.mjs";
import {
  EXEC_ARGS_MAX_BYTES, IOR12_SKIP_REASON, PREVIEW_MAX_BYTES, SQL_MAX_BYTES, STATUS, blocked, canonicalJson, caseResult, cond, deriveDelivery,
  expectedExecArgs, expectedSql, fail, info, iorEnv, killAuthorization, maskCredentials, parseMcpBody, pass, reconcileIndependent, renderRunMarkdown, resolveOutBase,
  sameSet, sha256Hex, sqliteRun,   DEFERRED_UNTIL_045, NARROW_REQUIRED, narrowCheckpointVerdict, outputColumnRecordMatches, suiteVerdict, toolPayload, truncateUtf8, verdictOf
} from "../ior-lib.mjs";
import { parseFlags, selectCases } from "../ior-suite-runner.mjs";
import { envLines, isolationError, s2RouteConfig } from "../ior-s2-route.mjs";

test("canonicalJson 键排序且稳定，掩码只动凭据形态的键", () => {
  const args = { b: 1, a: { token: "t", z: [{ password: "p", ok: "v" }] }, filters: ["x'y", "中文"] };
  assert.equal(canonicalJson({ a: 1, b: 2 }), canonicalJson({ b: 2, a: 1 }));
  const masked = maskCredentials(args);
  assert.equal(masked.a.token, "[REDACTED]");
  assert.equal(masked.a.z[0].password, "[REDACTED]");
  assert.equal(masked.a.z[0].ok, "v");
  assert.deepEqual(masked.filters, ["x'y", "中文"]);
});

test("expectedExecArgs 未超限原样存规范 JSON；超限给合法包装并按 D7 顺序算字节与 SHA", () => {
  const small = expectedExecArgs({ q: "a", password: "secret" });
  assert.equal(small.truncated, false);
  assert.equal(small.stored, '{"password":"[REDACTED]","q":"a"}');
  const big = expectedExecArgs({ v: "中".repeat(40_000) });
  assert.equal(big.truncated, true);
  assert.ok(big.bytes > EXEC_ARGS_MAX_BYTES);
  assert.equal(big.sha256, sha256Hex(big.canonical));
  const wrapper = JSON.parse(big.stored);
  assert.equal(wrapper._lucy_truncated, true);
  assert.equal(wrapper.original_bytes, big.bytes);
  assert.equal(wrapper.sha256, big.sha256);
  assert.ok(Buffer.byteLength(wrapper.preview) <= PREVIEW_MAX_BYTES);
  assert.ok(big.canonical.startsWith(wrapper.preview), "preview 须是规范 JSON 的 UTF-8 字符边界前缀");
});

test("truncateUtf8 不切半个码点；expectedSql 超 256 KiB 截断并保留原始字节与哈希", () => {
  assert.equal(truncateUtf8("中中中", 4), "中");
  const sql = `SELECT '${"中".repeat(100_000)}'`;
  const exp = expectedSql(sql);
  assert.equal(exp.truncated, true);
  assert.equal(exp.bytes, Buffer.byteLength(sql));
  assert.equal(exp.sha256, sha256Hex(sql));
  assert.ok(Buffer.byteLength(exp.stored) <= SQL_MAX_BYTES);
  assert.equal(expectedSql("SELECT 1").stored, "SELECT 1");
});

test("verdictOf：FAIL 优先于 BLOCKED，BLOCKED 优先于 PASS，空检查不得 PASS，INFO 不参与", () => {
  assert.equal(verdictOf([pass("a"), info("b")]), STATUS.PASS);
  assert.equal(verdictOf([pass("a"), blocked("b", "r")]), STATUS.BLOCKED);
  assert.equal(verdictOf([blocked("b", "r"), fail("c", "x")]), STATUS.FAIL);
  assert.equal(verdictOf([info("only")]), STATUS.BLOCKED);
  assert.equal(verdictOf([]), STATUS.BLOCKED);
  assert.equal(cond("x", false, "why").status, "FAIL");
});

test("IOR-12 恒 SKIPPED 并带委托人指示原因", async () => {
  const r = await ior12();
  assert.equal(r.status, STATUS.SKIPPED);
  assert.equal(r.skippedReason, "委托人指示 optimization-ab 不做");
  assert.equal(IOR12_SKIP_REASON, r.skippedReason);
});

test("缩小范围判定不把 6 项通过写成整套 PASS", () => {
  const ok = Object.fromEntries(NARROW_REQUIRED.map((id) => [id, { status: "PASS" }]));
  assert.match(narrowCheckpointVerdict(ok), /^NARROW_PASS/);
  assert.match(narrowCheckpointVerdict(ok), /≠ 整套 PASS/);
  assert.equal(narrowCheckpointVerdict({ ...ok, "IOR-04": { status: "FAIL" } }), "NARROW_FAIL（≠ 整套结论）");
  assert.match(narrowCheckpointVerdict({ "IOR-R0": { status: "PASS" } }), /^NARROW_INCOMPLETE_/);
  assert.deepEqual([...DEFERRED_UNTIL_045], ["IOR-02", "IOR-03", "IOR-05", "IOR-06", "IOR-07", "IOR-09", "IOR-12"]);
});

test("outputColumnRecordMatches 按顺序核对列名，缺类型必须带 type_not_provided", () => {
  const headers = ["region", "order_count"];
  assert.equal(outputColumnRecordMatches(headers, JSON.stringify([
    { name: "region", type: null, reason: "type_not_provided" },
    { name: "order_count", type: "BIGINT" }
  ])).ok, true);
  assert.equal(outputColumnRecordMatches(headers, JSON.stringify([
    { name: "region", type: null }
  ])).ok, false);
  assert.equal(outputColumnRecordMatches(headers, "response_column_count").reason, "json_unparseable");
});

test("suiteVerdict：缺跑为 SUBSET，SKIPPED 不得变整套 PASS", () => {
  const ok = { id: "A", status: "PASS" };
  assert.match(suiteVerdict({ A: ok }, ["A", "B"]), /^SUBSET_RUN_PASS/);
  assert.equal(suiteVerdict({ A: ok, B: { status: "SKIPPED" } }, ["A", "B"]), "SUITE_PASS_EXCEPT_SKIPPED（≠ 整套 PASS）");
  assert.equal(suiteVerdict({ A: ok, B: { status: "BLOCKED" } }, ["A", "B"]), "SUITE_BLOCKED");
  assert.equal(suiteVerdict({ A: ok, B: { status: "FAIL" } }, ["A", "B"]), "SUITE_FAIL");
  assert.equal(suiteVerdict({ A: ok, B: ok }, ["A", "B"]), "SUITE_ALL_REQUIRED_PASS");
});

test("deriveDelivery 严格按 §2.3 顺序取第一条成立行", () => {
  const ev = [{ seq: 5, phase: "received" }];
  assert.deepEqual(deriveDelivery({ ledgerEvents: [] }), { state: "unknown", reason: "legacy" });
  assert.deepEqual(deriveDelivery({ ledgerEvents: ev, sop: { state: "delivered" }, accessRows: [{ direct_write: 1 }] }), { state: "delivered" });
  assert.deepEqual(deriveDelivery({ ledgerEvents: ev, sop: { state: "failed", detail: "client_closed" } }), { state: "failed", reason: "client_closed" });
  assert.deepEqual(deriveDelivery({ ledgerEvents: ev, sop: { state: "interrupted" }, accessRows: [{ direct_write: 1 }] }), { state: "unknown", reason: "admission_direct_write" });
  assert.deepEqual(deriveDelivery({ ledgerEvents: ev, sop: { state: "interrupted" } }), { state: "interrupted" });
  assert.deepEqual(deriveDelivery({ ledgerEvents: ev, live: true }), { state: "pending", reason: "in_flight" });
  assert.deepEqual(deriveDelivery({ ledgerEvents: ev, sopCursor: 4 }), { state: "pending", reason: "cursor_lag" });
  assert.deepEqual(deriveDelivery({ ledgerEvents: ev, sopCursor: 9, windowSettled: false }), { state: "pending", reason: "window_not_settled" });
  assert.deepEqual(deriveDelivery({ ledgerEvents: ev, sopCursor: 9 }), { state: "unknown", reason: "no_terminal" });
});

test("reconcileIndependent：漏记／重复／缺终态逐键", () => {
  const rec = reconcileIndependent(["a", "b", "c"], { a: 1, b: 0, c: 2 }, new Set(["a", "c"]));
  assert.deepEqual(rec, { missing: ["b"], duplicate: ["c"], noTerminal: ["b"] });
  assert.ok(sameSet(["x", "y", "x"], ["y", "x"]));
  assert.ok(!sameSet(["x"], ["y"]));
});

test("parseMcpBody 与 toolPayload 同时支持 JSON 与 SSE；错误结果可识别", () => {
  const json = { jsonrpc: "2.0", id: 1, result: { isError: true, content: [{ type: "text", text: "boom" }] } };
  assert.deepEqual(parseMcpBody(JSON.stringify(json)), json);
  assert.deepEqual(parseMcpBody(`event: message\ndata: ${JSON.stringify(json)}\n\n`), json);
  const payload = toolPayload(json);
  assert.equal(payload.isError, true);
  assert.equal(payload.text, "boom");
  const ok = toolPayload({ result: { content: [{ type: "text", text: '{"rows":[[1]]}' }] } });
  assert.deepEqual(ok.parsed, { rows: [[1]] });
});

test("sqliteRun 经 docker exec 只读执行，按库分组传参", () => {
  const calls = [];
  const run = (cmd, args, opts) => { calls.push({ cmd, args, opts }); return `${JSON.stringify({ q1: { rows: [{ n: 1 }] }, q2: { error: "no such table" } })}\n`; };
  const out = sqliteRun("c1", [{ name: "q1", db: "audit", sql: "SELECT 1 n" }, { name: "q2", db: "security", sql: "SELECT * FROM x", params: [1] }], { run });
  assert.deepEqual(out.q1.rows, [{ n: 1 }]);
  assert.equal(out.q2.error, "no such table");
  const queries = JSON.parse(calls[0].args.find((a) => a.startsWith("IOR_QUERIES=")).slice("IOR_QUERIES=".length));
  assert.deepEqual(Object.keys(queries).sort(), ["/data/lucy/.ktx-ui/audit.sqlite", "/data/lucy/.ktx-ui/security.sqlite"]);
  assert.match(calls[0].opts.input, /readonly:true/);
});

test("哨兵分类：absent 模式任何命中即违例；input_only 模式输入类列允许、其余违例", () => {
  const hits = [{ table: "access_log", column: "args_exec", count: 1 }, { table: "access_log", column: "error_detail", count: 1 }, { table: "trace_events", column: "metadata_json", count: 2 }];
  assert.equal(classifyHits(hits, "absent").violations.length, 3);
  const c = classifyHits(hits, "input_only");
  assert.deepEqual(c.violations.map((h) => h.column), ["error_detail"]);
  assert.equal(c.allowed.length, 2);
});

test("runner 参数：case 选择、未知用例报错、--out 解析", () => {
  assert.equal(selectCases("all").length, 13);
  assert.deepEqual(selectCases("IOR-05,IOR-01"), ["IOR-01", "IOR-05"]);
  assert.throws(() => selectCases("IOR-99"), /未知用例/);
  assert.deepEqual(parseFlags(["--case", "IOR-01", "--dbl", "--out=x/y"]), { case: "IOR-01", dbl: true, out: "x/y" });
  const day = new Date("2026-12-10T00:00:00Z");
  assert.equal(resolveOutBase("runs", day, "all"), "runs/2026-12-10-ior-suite");
  assert.equal(resolveOutBase("a/b.json", day, "all"), "a/b");
  assert.equal(resolveOutBase(undefined, day, "IOR-01"), "docs/qa/uat/suites/lucy-io-full-record/runs/2026-12-10-ior-suite-ior-01");
});

test("md 跑次含元数据表、IOR-12 SKIPPED 与非结论声明", () => {
  const report = {
    at: "2026-12-10T00:00:00Z", caseSelector: "all", outBase: "x/run", suiteVerdict: "SUITE_BLOCKED", environment: { mcp: "http://m" },
    cases: { "IOR-01": caseResult("IOR-01", [pass("a")]), "IOR-12": { id: "IOR-12", status: "SKIPPED", checks: [], reasons: [], skippedReason: IOR12_SKIP_REASON } }
  };
  const md = renderRunMarkdown(report, "run.json");
  assert.match(md, /\| 文档名称 \| IOR 全量探针矩阵跑次 \|/);
  assert.match(md, /SKIPPED：委托人指示 optimization-ab 不做/);
  assert.match(md, /不主张整套 PASS/);
});

test("杀进程授权：须 IOR_ALLOW_KILL=1 且目标是隔离栈容器", () => {
  const cfg = (env) => iorEnv(env);
  assert.deepEqual(killAuthorization(cfg({ UAT_LUCY_CONTAINER: "lucy-ior-uat-lucy-1" })).reason, "kill_not_authorized");
  assert.equal(killAuthorization(cfg({ IOR_ALLOW_KILL: "1", UAT_LUCY_CONTAINER: "lucy-ior-uat-lucy-1" })).ok, true);
  assert.equal(killAuthorization(cfg({ IOR_ALLOW_KILL: "1", UAT_LUCY_CONTAINER: "lucy-demo-lucy-1" })).reason, "kill_target_not_isolated");
  assert.equal(killAuthorization(cfg({ IOR_ALLOW_KILL: "1", UAT_LUCY_CONTAINER: "some-stack-lucy-1" })).reason, "kill_target_not_isolated");
  assert.equal(killAuthorization(cfg({ IOR_ALLOW_KILL: "1", UAT_LUCY_CONTAINER: "lucy-demo-ior-lucy-1" })).reason, "kill_target_not_isolated");
});

test("S2 路由：默认值、隔离栈守卫与环境变量输出", () => {
  assert.equal(iorEnv({}).s2RouteHost, "host.docker.internal");
  assert.equal(iorEnv({ IOR_S2_ROUTE_HOST: "192.168.5.2" }).s2RouteHost, "192.168.5.2");
  const cfg = s2RouteConfig({});
  assert.equal(cfg.container, "lucy-ior-uat-lucy-1");
  assert.equal(cfg.mockPort, 18991);
  assert.equal(isolationError("lucy-ior-uat-lucy-1"), null);
  assert.match(isolationError("lucy-demo-lucy-1"), /ior|demo/);
  assert.match(isolationError("lucy-brr-a-lucy-1"), /ior/);
  assert.deepEqual(envLines(cfg), ["export IOR_S2_ROUTED=1", "export IOR_S2_ROUTE_HOST=host.docker.internal", "export IOR_MOCK_PORT=18991"]);
});

test("Day-0 delivery requires client receipt, unique projection and matching ledger, including cursor provenance", async () => {
  const { checkNormalQueryDelivery } = await import("../ior-lib.mjs");
  const sample = {
    initialized: true, clientResult: true, rows: 1, accessRows: 1, tool: "lucy_query", outcome: "ok",
    argsMatch: true, sqlHash: true, attempt: "sent", missing: [], projection: "delivered",
    phases: ["received","request_admitted","response_prepared","response_delivered"],
    terminal: "response_delivered", lastSeq: 10, projectionSeq: 10, cursor: 11, maxSeq: 12
  };
  assert.equal(checkNormalQueryDelivery(sample), true);
  for (const change of [{clientResult:false}, {accessRows:2}, {projection:null}, {cursor:13},
    {phases:[]}, {terminal:"response_failed"}, {projectionSeq:9}, {cursor:9}, {sqlHash:false}, {missing:["attempts"]}]) {
    assert.equal(checkNormalQueryDelivery({...sample, ...change}), false);
  }
});
