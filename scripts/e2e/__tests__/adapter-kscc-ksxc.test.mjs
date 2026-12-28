import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validateAdapter } from "../adapters/_contract.mjs";
import * as kscc from "../adapters/kscc.mjs";
import * as ksxc from "../adapters/ksxc.mjs";

function fakeSpawn(version, authOk = true) {
  return (_cmd, args) => {
    if (args.includes("--version")) return { status: 0, stdout: version, stderr: "" };
    if (args.includes("auth")) return { status: authOk ? 0 : 1, stdout: authOk ? "logged in" : "", stderr: "" };
    return { status: 0, stdout: "", stderr: "" };
  };
}

test("kscc adapter satisfies contract and probes", () => {
  assert.deepEqual(validateAdapter(kscc), []);
  const result = kscc.probe({
    env: { ANTHROPIC_API_KEY: "x" },
    spawnSync: fakeSpawn("1.3.8"),
    locate: () => "/usr/local/bin/kscc"
  });
  assert.equal(result.status, "ready");
  assert.equal(result.version, "1.3.8");
});

test("ksxc adapter satisfies contract and probes", () => {
  assert.deepEqual(validateAdapter(ksxc), []);
  const result = ksxc.probe({
    env: { OPENAI_API_KEY: "x" },
    spawnSync: fakeSpawn("1.9.1"),
    locate: () => "/usr/local/bin/ksxc"
  });
  assert.equal(result.status, "ready");
  assert.equal(result.version, "1.9.1");
});

test("kscc prepare/buildInvocation keep token out of argv and files", () => {
  const prepared = kscc.prepare({ workDir: "/tmp/kscc-test", mcpUrl: "http://127.0.0.1:57881/mcp" });
  const text = readFileSync(prepared.mcpConfigPath, "utf8");
  assert.ok(text.includes("LUCY_E2E_TOKEN"));
  assert.ok(!text.includes("secret-token"));
  const invocation = kscc.buildInvocation({
    binaryPath: "/bin/kscc",
    question: "q",
    workDir: "/tmp/kscc-test",
    prepared,
    env: { ANTHROPIC_API_KEY: "secret-token" },
    secrets: ["secret-token"]
  });
  assert.ok(!invocation.args.some((arg) => arg.includes("secret-token")));
});

test("ksxc prepare/buildInvocation keep token out of argv and files", () => {
  const prepared = ksxc.prepare({ workDir: "/tmp/ksxc-test", mcpUrl: "http://127.0.0.1:57881/mcp" });
  const text = readFileSync(prepared.files[0], "utf8");
  assert.ok(text.includes("LUCY_E2E_TOKEN"));
  assert.ok(!text.includes("secret-token"));
  const invocation = ksxc.buildInvocation({
    binaryPath: "/bin/ksxc",
    question: "q",
    workDir: "/tmp/ksxc-test",
    prepared,
    env: { OPENAI_API_KEY: "secret-token" },
    secrets: ["secret-token"]
  });
  assert.ok(!invocation.args.some((arg) => arg.includes("secret-token")));
  // ksxc 1.10.1: isolate the operator's global MCP config, bind the per-run
  // endpoint explicitly, and allow the non-interactive MCP tool call to run.
  assert.ok(invocation.args.includes("--ignore-user-config"));
  assert.ok(invocation.args.includes("--dangerously-bypass-approvals-and-sandbox"));
  assert.ok(invocation.args.includes("--cd"));
  assert.ok(invocation.args.includes('mcp_servers.lucy.url="http://127.0.0.1:57881/mcp"'));
  assert.ok(invocation.args.includes('mcp_servers.lucy.bearer_token_env_var="LUCY_E2E_TOKEN"'));

  // ksxc 1.11.1: `exec resume <sessionId>` rejects `--cd`, so omit it when resuming.
  const resumed = ksxc.buildInvocation({
    binaryPath: "/bin/ksxc",
    question: "follow-up",
    workDir: "/tmp/ksxc-test",
    prepared,
    env: { OPENAI_API_KEY: "secret-token" },
    secrets: ["secret-token"],
    sessionId: "sess-123",
    continueSession: true
  });
  assert.deepEqual(resumed.args.slice(0, 3), ["exec", "resume", "sess-123"]);
  assert.ok(!resumed.args.includes("--cd"));
  assert.equal(resumed.cwd, "/tmp/ksxc-test");
});

test("kscc/ksxc parseResult extract the final answer", () => {
  const claudeStyle = kscc.parseResult({ stdout: '{"type":"result","result":"7 笔"}\n', exitCode: 0 });
  assert.equal(claudeStyle.finalAnswer, "7 笔");
  assert.equal(claudeStyle.ok, true);

  const codexStyle = ksxc.parseResult({
    stdout: '{"type":"item.completed","item":{"type":"agent_message","text":"2 笔"}}\n',
    exitCode: 0
  });
  assert.equal(codexStyle.finalAnswer, "2 笔");
  assert.equal(codexStyle.ok, true);
});
