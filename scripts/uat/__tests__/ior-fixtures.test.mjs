import assert from "node:assert/strict";
import test from "node:test";
import { buildResponse, buildSentinel, createMockUpstream } from "../ior-mock-upstream.mjs";
import { decodeRows, sha256Hex } from "../ior-dbl-collect.mjs";
import { extractStatements, filterLines } from "../ior-hive-log-tail.mjs";

test("error-body 非 JSON-RPC 且含 S2", () => {
  const s = buildSentinel("abc12345");
  const r = buildResponse("error-body", s);
  assert.equal(r.status, 502);
  const j = JSON.parse(r.body);
  assert.equal(j.jsonrpc, undefined);
  assert.ok(r.body.includes("UAT_IOR_UPSTREAM_abc12345"));
});

test("next-step 模式带 S2 的 next_step 与 answer_verifiability", () => {
  const r = buildResponse("next-step", "UAT_IOR_UPSTREAM_x", 7);
  const j = JSON.parse(r.body);
  assert.equal(j.id, 7);
  assert.ok(JSON.stringify(j.result.next_step).includes("UAT_IOR_UPSTREAM_x"));
  assert.ok(JSON.stringify(j.result._meta.answer_verifiability).includes("UAT_IOR_UPSTREAM_x"));
});

test("mock server 按请求级 mode 返回并记录哈希", async () => {
  const { server, sentinel, requests } = createMockUpstream({ suffix: "t1" });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();
  try {
    const res = await fetch(`http://127.0.0.1:${port}/x?mode=next-step`, { method: "POST", body: "{\"id\":1}" });
    assert.equal(res.status, 200);
    assert.ok((await res.text()).includes(sentinel));
    const res2 = await fetch(`http://127.0.0.1:${port}/x`, { method: "POST", body: "z" });
    assert.equal(res2.status, 502);
    await res2.text();
    assert.equal(requests.length, 2);
    assert.equal(requests[1].requestSha256, sha256Hex("z"));
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test("decodeRows 解 HEX、算字节与 SHA-256、排除自身与 grep", () => {
  const sql = "SELECT '中文' FROM t";
  const hex = Buffer.from(sql).toString("hex");
  const self = Buffer.from("/*ior-dbl-self*/ SELECT 1").toString("hex");
  const tsv = `2026-12-10 02:00:00\tu@h\tQuery\t${hex}\n2026-12-10 02:00:01\tu@h\tQuery\t${self}\n`;
  const rows = decodeRows(tsv, { grep: "FROM t" });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].bytes, Buffer.byteLength(sql));
  assert.equal(rows[0].sha256, sha256Hex(sql));
});

test("hive 日志语句提取与过滤", () => {
  const lines = [
    "x INFO ql.Driver: Executing command(queryId=hive_1): SELECT 1 FROM t",
    "x INFO other noise"
  ];
  assert.deepEqual(extractStatements(lines), [{ queryId: "hive_1", sql: "SELECT 1 FROM t", phase: "execute" }]);
  assert.equal(filterLines(lines, "noise").length, 1);
});
