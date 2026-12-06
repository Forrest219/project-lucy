// REQ-0201 T5 — 受控取件脚本（skills/attachment-fetch）本地单测（不依赖 Docker）。
// 以真实 CLI 子进程 + 真实本地桩验证脚本合同；输出全程扫描凭证泄漏。
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createMockGateway } from "./attachment-ref-gateway.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "../..");
const FIXTURE_DIR = path.join(REPO, "examples/attachment-ref-demo/fixture");
const SCRIPT = path.join(REPO, "skills/attachment-fetch/scripts/fetch-attachment.mjs");
const TOKEN = "att-fetch-test-bearer";
const BASE_URL_LEAK_PROBE = "127.0.0.1"; // base_url 也不得上屏；端口动态拼入

let dataServer, probeServer, state, baseUrl, workDir;
const outputs = []; // 收集所有子进程 stdout+stderr，结尾统一做泄漏扫描

async function listen(server) {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${server.address().port}`;
}

function runFetch(args, envExtra = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [SCRIPT, ...args], {
      env: {
        ...process.env,
        ATT_PROVIDER_ATT_APPROVAL_BASE_URL: baseUrl,
        ATT_PROVIDER_ATT_APPROVAL_BEARER: TOKEN,
        ATT_FETCH_RETRY_CAP_MS: "10",
        ...envExtra
      },
      stdio: ["ignore", "pipe", "pipe"]
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (c) => { stdout += c.toString(); });
    child.stderr.on("data", (c) => { stderr += c.toString(); });
    child.on("close", (code) => {
      outputs.push({ args: args.join(" "), stdout, stderr, code });
      resolve({ code, stdout, stderr, json: parse(stdout) });
    });
  });
}

function parse(stdout) {
  try {
    return JSON.parse(stdout.trim().split("\n").at(-1));
  } catch {
    return null;
  }
}

const CONTRACT_URL = "/v1/workflows/maycur:WF-C-001/attachments/ATT-WF-C-001-CONTRACT";
let truth;

before(async () => {
  const gw = createMockGateway({ fixtureDir: FIXTURE_DIR, providerBearer: TOKEN });
  dataServer = gw.dataServer;
  probeServer = gw.probeServer;
  state = gw.state;
  baseUrl = await listen(dataServer);
  await listen(probeServer);
  truth = JSON.parse(readFileSync(path.join(FIXTURE_DIR, "truth-manifest.json"), "utf8"));
  workDir = mkdtempSync(path.join(tmpdir(), "att-fetch-test-"));
});

after(async () => {
  // 全量输出泄漏总检查：任何分支不得回显 bearer 或 base_url（含端口）
  for (const o of outputs) {
    assert.ok(!o.stdout.includes(TOKEN), `stdout 泄漏 bearer: ${o.args}`);
    assert.ok(!o.stderr.includes(TOKEN), `stderr 泄漏 bearer: ${o.args}`);
    assert.ok(!o.stdout.includes(baseUrl), `stdout 泄漏 base_url: ${o.args}`);
    assert.ok(!o.stderr.includes(baseUrl), `stderr 泄漏 base_url: ${o.args}`);
  }
  rmSync(workDir, { recursive: true, force: true });
  await new Promise((r) => dataServer.close(r));
  await new Promise((r) => probeServer.close(r));
});

test("正例 200：摘要一致、落盘 0600、输出仅白名单字段", async () => {
  const t = truth.attachments.find((a) => a.attachmentId === "ATT-WF-C-001-CONTRACT");
  const r = await runFetch([
    "--provider", "att-approval",
    "--fetch-url", CONTRACT_URL,
    "--digest-algo", "sha256", "--digest", t.sha256,
    "--out", workDir
  ]);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.equal(r.json.ok, true);
  assert.equal(r.json.mime_type, "application/pdf");
  assert.equal(r.json.size_bytes, t.sizeBytes);
  assert.deepEqual(Object.keys(r.json).sort(), ["digest", "fetch_url", "local_path", "mime_type", "ok", "provider", "size_bytes"]);
  const stat = (await import("node:fs")).statSync(r.json.local_path);
  assert.equal(stat.mode & 0o777, 0o600, "落盘文件必须 0600");
  const disk = readFileSync(r.json.local_path);
  assert.equal(createHash("sha256").update(disk).digest("hex"), t.sha256);
});

test("摘要失配：DIGEST_MISMATCH 且不写文件", async () => {
  const beforeDir = mkdtempSync(path.join(tmpdir(), "att-mismatch-"));
  const r = await runFetch([
    "--provider", "att-approval",
    "--fetch-url", CONTRACT_URL,
    "--digest-algo", "sha256", "--digest", "0".repeat(64),
    "--out", beforeDir
  ]);
  assert.equal(r.code, 1);
  assert.equal(r.json.error.code, "DIGEST_MISMATCH");
  assert.deepEqual((await import("node:fs")).readdirSync(beforeDir), [], "失配时目录必须为空");
});

test("网关篡改字节触发 DIGEST_MISMATCH", async () => {
  const t = truth.attachments.find((a) => a.attachmentId === "ATT-WF-C-001-CONTRACT");
  await fetch(`${baseUrl}/__control/arm-tamper`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify({ times: 1 })
  });
  const r = await runFetch([
    "--provider", "att-approval", "--fetch-url", CONTRACT_URL,
    "--digest-algo", "sha256", "--digest", t.sha256,
    "--out", workDir
  ]);
  assert.equal(r.code, 1);
  assert.equal(r.json.error.code, "DIGEST_MISMATCH");
});

test("绝对 URL 与协议头被拒绝（INVALID_FETCH_URL，未发起请求）", async () => {
  const statsBefore = state.stats.dataRequests;
  for (const bad of [
    "http://evil.example/x",
    "https://evil.example/v1/x",
    "//evil.example/x",
    "v1/workflows/x"
  ]) {
    const r = await runFetch(["--provider", "att-approval", "--fetch-url", bad]);
    assert.equal(r.json.error.code, "INVALID_FETCH_URL", bad);
  }
  assert.equal(state.stats.dataRequests, statsBefore, "拦截必须发生在发起请求之前");
});

test("路径穿越与查询参数被拒绝", async () => {
  for (const bad of [
    "/v1/../../etc/passwd",
    "/v1/a/../b",
    "/v1/workflows/maycur:WF-C-001/attachments/ATT-WF-C-001-CONTRACT?Signature=abc",
    "/v1/workflows#frag"
  ]) {
    const r = await runFetch(["--provider", "att-approval", "--fetch-url", bad]);
    assert.equal(r.json.error.code, "INVALID_FETCH_URL", bad);
  }
});

test("302 负控：REDIRECT_BLOCKED 且探针 0 个带凭证请求", async () => {
  const probeBefore = state.probe.length;
  await fetch(`${baseUrl}/__control/arm-redirect`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify({ location: `${probeServerBase()}/capture` })
  });
  const r = await runFetch(["--provider", "att-approval", "--fetch-url", CONTRACT_URL]);
  assert.equal(r.code, 1);
  assert.equal(r.json.error.code, "REDIRECT_BLOCKED");
  assert.equal(state.probe.length, probeBefore, "fail-closed：不得有跟随请求");
  assert.equal(state.probe.filter((p) => p.hadAuthorization).length, 0);
});

function probeServerBase() {
  return `http://127.0.0.1:${probeServer.address().port}`;
}

test("429：按 Retry-After 有界退避重试成功", async () => {
  await fetch(`${baseUrl}/__control/arm-429`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify({ times: 2, retryAfterSec: 1 })
  });
  const r = await runFetch(["--provider", "att-approval", "--fetch-url", CONTRACT_URL, "--out", workDir]);
  assert.equal(r.code, 0, r.stdout);
  assert.equal(r.json.ok, true);
});

test("429：超有界退避上限返回 RATE_LIMITED", async () => {
  await fetch(`${baseUrl}/__control/arm-429`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify({ times: 5, retryAfterSec: 1 })
  });
  const r = await runFetch(["--provider", "att-approval", "--fetch-url", CONTRACT_URL]);
  assert.equal(r.code, 1);
  assert.equal(r.json.error.code, "RATE_LIMITED");
});

test("401 / 404 / 413 / 502 结构化错误", async () => {
  // 401：错误凭证
  const r401 = await runFetch(["--provider", "att-approval", "--fetch-url", CONTRACT_URL], {
    ATT_PROVIDER_ATT_APPROVAL_BEARER: "wrong-token"
  });
  assert.equal(r401.json.error.code, "AUTH_FAILED");
  // 404：被排除类型（OFD）
  const r404 = await runFetch([
    "--provider", "att-approval",
    "--fetch-url", "/v1/workflows/maycur:WF-X-OTHER/attachments/ATT-WF-X-001-SECRET"
  ]);
  assert.equal(r404.json.error.code, "NOT_FOUND");
  // 413：超限
  const r413 = await runFetch([
    "--provider", "att-approval",
    "--fetch-url", "/v1/workflows/maycur:WF-C-002/attachments/ATT-WF-C-002-SUPP-01"
  ]);
  assert.equal(r413.json.error.code, "TOO_LARGE");
  // 502：armed 一次 → 脚本重试 1 次仍 502 → UPSTREAM_ERROR
  await fetch(`${baseUrl}/__control/arm-upstream-failure`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify({ times: 10 })
  });
  const r502 = await runFetch(["--provider", "att-approval", "--fetch-url", CONTRACT_URL]);
  assert.equal(r502.json.error.code, "UPSTREAM_ERROR");
  await fetch(`${baseUrl}/__control/reset`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
    body: "{}"
  });
});

test("配置：provider 未配置 / env 缺失 / 配置文件权限拒绝", async () => {
  const r1 = await runFetch(["--provider", "att-ghost", "--fetch-url", CONTRACT_URL], {
    ATT_FETCH_PROVIDERS_FILE: ""
  });
  assert.equal(r1.json.error.code, "CONFIG_MISSING");
  const badFile = path.join(workDir, "providers-insecure.json");
  writeFileSync(badFile, JSON.stringify({ providers: { "att-approval": { base_url: baseUrl, bearer: TOKEN } } }));
  chmodSync(badFile, 0o644);
  const r2 = await runFetch(["--provider", "att-approval", "--fetch-url", CONTRACT_URL], {
    ATT_PROVIDER_ATT_APPROVAL_BASE_URL: "",
    ATT_PROVIDER_ATT_APPROVAL_BEARER: "",
    ATT_FETCH_PROVIDERS_FILE: badFile
  });
  assert.equal(r2.json.error.code, "CONFIG_INSECURE");
  const goodFile = path.join(workDir, "providers.json");
  writeFileSync(goodFile, JSON.stringify({ providers: { "att-approval": { base_url: baseUrl, bearer: TOKEN } } }));
  chmodSync(goodFile, 0o600);
  const r3 = await runFetch(["--provider", "att-approval", "--fetch-url", CONTRACT_URL, "--out", workDir], {
    ATT_PROVIDER_ATT_APPROVAL_BASE_URL: "",
    ATT_PROVIDER_ATT_APPROVAL_BEARER: "",
    ATT_FETCH_PROVIDERS_FILE: goodFile
  });
  assert.equal(r3.code, 0);
});
