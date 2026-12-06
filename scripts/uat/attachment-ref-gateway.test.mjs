// REQ-0201 T5 — 模拟网关桩本地单测（不依赖 Docker / Lucy）。
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createMockGateway, UNIFORM_404_BODY } from "./attachment-ref-gateway.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE_DIR = path.resolve(HERE, "../../examples/attachment-ref-demo/fixture");
const TOKEN = "att-gateway-test-token";

let dataServer;
let probeServer;
let state;
let base;
let baseProbe;

async function listen(server) {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${server.address().port}`;
}

before(async () => {
  const gw = createMockGateway({ fixtureDir: FIXTURE_DIR, providerBearer: TOKEN });
  dataServer = gw.dataServer;
  probeServer = gw.probeServer;
  state = gw.state;
  base = await listen(dataServer);
  baseProbe = await listen(probeServer);
});

after(async () => {
  await new Promise((resolve) => dataServer.close(resolve));
  await new Promise((resolve) => probeServer.close(resolve));
});

function control(pathname, body) {
  return fetch(`${base}${pathname}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify(body ?? {})
  });
}

function fetchRaw(pathname, headers = {}) {
  return fetch(`${base}${pathname}`, { redirect: "manual", headers });
}

const CONTRACT = "/v1/workflows/maycur:WF-C-001/attachments/ATT-WF-C-001-CONTRACT";
const SUPPLEMENT = "/v1/workflows/maycur:WF-C-002/attachments/ATT-WF-C-002-SUPP-01";

test("200 正例：流式字节 + 真实 MIME + nosniff + 审计", async () => {
  const res = await fetchRaw(CONTRACT, { authorization: `Bearer ${TOKEN}` });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "application/pdf");
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  const bytes = Buffer.from(await res.arrayBuffer());
  const manifest = JSON.parse(
    (await import("node:fs")).readFileSync(path.join(FIXTURE_DIR, "truth-manifest.json"), "utf8")
  );
  const truth = manifest.attachments.find((a) => a.attachmentId === "ATT-WF-C-001-CONTRACT");
  assert.equal(bytes.length, truth.sizeBytes);
  assert.ok(bytes.subarray(0, 8).toString("latin1").startsWith("%PDF-1.4"));
  const audit = state.audit.filter((e) => e.result === "OK").at(-1);
  assert.equal(audit.doc_id, "maycur:WF-C-001");
  assert.equal(audit.attachment_id, "ATT-WF-C-001-CONTRACT");
  assert.equal(audit.bytes, truth.sizeBytes);
  assert.ok(!JSON.stringify(audit).includes(TOKEN), "审计不得含凭证");
});

test("401：无凭证与错误凭证", async () => {
  assert.equal((await fetchRaw(CONTRACT)).status, 401);
  assert.equal((await fetchRaw(CONTRACT, { authorization: "Bearer wrong" })).status, 401);
  assert.equal((await fetchRaw(CONTRACT, { authorization: "Basic abc" })).status, 401);
});

test("404 四类拒绝响应体逐字节一致", async () => {
  await control("/__control/reset", {});
  await control("/__control/revoke", { doc_id: "maycur:WF-C-001" });
  const cases = [
    ["撤权他人单据", CONTRACT],
    ["不存在单据", "/v1/workflows/maycur:WF-NOPE/attachments/ATT-WF-C-001-CONTRACT"],
    ["不存在附件", "/v1/workflows/maycur:WF-C-001/attachments/ATT-NOPE"],
    ["跨单拼接", "/v1/workflows/maycur:WF-C-002/attachments/ATT-WF-C-001-CONTRACT"],
    ["被排除类型（HR 单据未注册）", "/v1/workflows/maycur:WF-HR-001/attachments/ATT-WF-HR-001-FORM"],
    ["被排除类型（OFD 未支持）", "/v1/treasury/nexbank:BS-002/attachments/RCP-BS-002-01"],
    ["错误路由域", "/v1/workflows/nexbank:BS-001/attachments/RCP-BS-001-01"]
  ];
  const bodies = [];
  for (const [label, p] of cases) {
    const res = await fetchRaw(p, { authorization: `Bearer ${TOKEN}` });
    const text = await res.text();
    assert.equal(res.status, 404, label);
    bodies.push(text);
  }
  for (const [i] of cases.entries()) {
    assert.equal(bodies[i], UNIFORM_404_BODY, `第 ${i} 例响应体不一致`);
  }
  await control("/__control/grant", { doc_id: "maycur:WF-C-001" });
});

test("413：超限附件（真实体积 > 网关上限）", async () => {
  const res = await fetchRaw(SUPPLEMENT, { authorization: `Bearer ${TOKEN}` });
  assert.equal(res.status, 413);
});

test("429：armed 后带 Retry-After，配额用尽后恢复 200", async () => {
  await control("/__control/arm-429", { times: 2, retryAfterSec: 7 });
  for (let i = 0; i < 2; i += 1) {
    const res = await fetchRaw(CONTRACT, { authorization: `Bearer ${TOKEN}` });
    assert.equal(res.status, 429);
    assert.equal(res.headers.get("retry-after"), "7");
  }
  const res = await fetchRaw(CONTRACT, { authorization: `Bearer ${TOKEN}` });
  assert.equal(res.status, 200);
});

test("502：armed 上游故障", async () => {
  await control("/__control/arm-upstream-failure", { times: 1 });
  assert.equal((await fetchRaw(CONTRACT, { authorization: `Bearer ${TOKEN}` })).status, 502);
  assert.equal((await fetchRaw(CONTRACT, { authorization: `Bearer ${TOKEN}` })).status, 200);
});

test("签名过期内部刷新：同一 fetch_url 仍 200 且 refreshes 计数 +1", async () => {
  const before = state.refreshes["ATT-WF-C-001-CONTRACT"] ?? 0;
  await control("/__control/expire-signature", { doc_id: "maycur:WF-C-001", attachment_id: "ATT-WF-C-001-CONTRACT" });
  const res = await fetchRaw(CONTRACT, { authorization: `Bearer ${TOKEN}` });
  assert.equal(res.status, 200);
  assert.equal(state.refreshes["ATT-WF-C-001-CONTRACT"], before + 1);
  const refreshAudit = state.audit.filter((e) => e.action === "UPSTREAM_SIGNATURE_REFRESH").at(-1);
  assert.equal(refreshAudit.attachment_id, "ATT-WF-C-001-CONTRACT");
});

test("302 负控：armed-redirect 返回 302 指向探针；探针收到 0 个带凭证请求", async () => {
  const probeBefore = state.probe.length;
  await control("/__control/arm-redirect", { location: `${baseProbe}/capture` });
  const res = await fetchRaw(CONTRACT, { authorization: `Bearer ${TOKEN}` });
  assert.equal(res.status, 302);
  assert.ok(String(res.headers.get("location")).startsWith(`${baseProbe}/`));
  assert.equal(state.probe.length, probeBefore, "redirect:manual 下不应有跟随请求");
  assert.equal(state.probe.filter((p) => p.hadAuthorization).length, 0);
});

test("篡改负控：armed-tamper 返回 200 但字节与真值不符", async () => {
  await control("/__control/arm-tamper", { times: 1 });
  const res = await fetchRaw(CONTRACT, { authorization: `Bearer ${TOKEN}` });
  assert.equal(res.status, 200);
  const bytes = Buffer.from(await res.arrayBuffer());
  assert.notEqual(bytes.subarray(0, 8).toString("latin1"), "%PDF-1.4");
  const audit = state.audit.at(-1);
  assert.equal(audit.result, "OK_TAMPERED");
});

test("统计：dataRequests 与 byRemote 计数（控制面不计入 dataRequests）", async () => {
  await control("/__control/reset", {});
  const statsRes = await fetch(`${base}/__stats`, { headers: { authorization: `Bearer ${TOKEN}` } });
  const stats = await statsRes.json();
  assert.ok(stats.dataRequests > 0);
  assert.ok(Object.keys(stats.byRemote).length > 0);
  const beforeCount = stats.dataRequests;
  await control("/__control/reset", {});
  const stats2 = await (await fetch(`${base}/__stats`, { headers: { authorization: `Bearer ${TOKEN}` } })).json();
  assert.equal(stats2.dataRequests, beforeCount, "控制面调用不得计入数据面请求计数");
});

test("控制面鉴权：无凭证被拒", async () => {
  assert.equal((await fetch(`${base}/__control/revoke`, { method: "POST", body: "{}" })).status, 401);
  assert.equal((await fetch(`${base}/__stats`)).status, 401);
});
