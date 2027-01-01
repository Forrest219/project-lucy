// Claude Code CLI adapter (Spec R4 v4: automated required product; transport=cli).
// Binary: `claude`. Native config: mcp.json passed via `--mcp-config` (Authorization interpolates env var name).
// Auth: ANTHROPIC_API_KEY or ANTHROPIC_AUTH_TOKEN, or a successful `claude auth status` after `claude login`.
// Both credential names are supported because Claude Code itself accepts either one, and a
// deployment that authenticates with `ANTHROPIC_AUTH_TOKEN` (a custom / gateway endpoint)
// must not be reported as "credential missing" by the E2E probe.
// ANTHROPIC_BASE_URL (optional) points the CLI at an Anthropic-compatible gateway endpoint.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { TOKEN_ENV, assertNoSecretInArgv, locateBinary, probeCli } from "./_contract.mjs";

export const product = "claude-code";
export const transport = "cli";
export const credentialEnv = ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"];

/** The credential the client will actually authenticate with, if the operator provided one. */
function credentialOf(env = {}) {
  if (env.ANTHROPIC_API_KEY) return { name: "ANTHROPIC_API_KEY", value: env.ANTHROPIC_API_KEY };
  if (env.ANTHROPIC_AUTH_TOKEN) return { name: "ANTHROPIC_AUTH_TOKEN", value: env.ANTHROPIC_AUTH_TOKEN };
  return null;
}

export function probe({ env, spawnSync, locate = locateBinary }) {
  const base = probeCli({
    names: ["claude"],
    credentialEnv: [],
    env,
    spawnSync,
    locate,
    accept: /claude|anthropic/i
  });
  const reasons = [...base.reasons];
  if (!credentialOf(env) && base.binaryPath) {
    const auth = spawnSync(base.binaryPath, ["auth", "status"], { encoding: "utf8", env, timeout: 20_000 });
    const text = `${auth.stdout ?? ""}${auth.stderr ?? ""}`;
    if (auth.status !== 0 || !/logged.?in|apiProvider|anthropic|ok/i.test(text)) {
      reasons.push("credential_missing: ANTHROPIC_API_KEY | ANTHROPIC_AUTH_TOKEN | claude login");
    }
  }
  return {
    status: reasons.length === 0 ? "ready" : "blocked",
    reasons,
    binaryPath: base.binaryPath,
    version: base.version,
    model: env.LUCY_E2E_CLAUDE_MODEL || "default"
  };
}

export function prepare({ workDir, mcpUrl }) {
  const dir = path.join(workDir, "claude-mcp");
  mkdirSync(dir, { recursive: true });
  const config = {
    mcpServers: {
      lucy: {
        type: "http",
        url: mcpUrl,
        headers: { Authorization: `Bearer \${${TOKEN_ENV}}` }
      }
    }
  };
  const file = path.join(dir, "mcp.json");
  writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`);
  return { env: {}, files: [file], mcpConfigPath: file };
}

export const supportsContinuation = true;

export function buildInvocation({
  binaryPath,
  question,
  workDir,
  prepared,
  env,
  secrets = [],
  sessionId = null,
  continueSession = false
}) {
  const args = [
    "-p",
    question,
    "--output-format",
    "stream-json",
    "--verbose",
    "--mcp-config",
    prepared.mcpConfigPath,
    "--strict-mcp-config",
    "--disable-slash-commands",
    "--permission-mode",
    "bypassPermissions"
  ];
  // Same-session follow-up: native continue (-c). Session id is recorded from parseResult;
  // Claude Code continues the latest session in this workDir when -c is set.
  if (continueSession || sessionId) {
    args.push("-c");
  }
  // The model this run talks to. It is a model NAME, not a credential, so it belongs
  // in argv where it stays visible in the transcript (the env allowlist would strip
  // it, and a stripped model means the client silently falls back to its own default
  // — a default a non-Anthropic gateway usually does not serve).
  const model = env.LUCY_E2E_CLAUDE_MODEL || env.ANTHROPIC_MODEL || "";
  if (model) args.push("--model", model);
  assertNoSecretInArgv(args, secrets);
  // The credential travels in the ENV, never in argv. Both credential names Claude Code
  // accepts are forwarded (whichever the operator provided); an empty value is passed
  // through so the client's own `claude auth status` path stays usable when the run
  // relies on a pre-authenticated home.
  // A gateway endpoint (e.g. MiniMax's Anthropic-compatible API) needs ANTHROPIC_BASE_URL
  // next to the credential. Omit it when unset/blank so the CLI keeps its own default.
  const baseUrl = env.ANTHROPIC_BASE_URL?.trim();
  const credential = credentialOf(env);
  return {
    command: binaryPath,
    args,
    cwd: workDir,
    env: {
      ANTHROPIC_API_KEY: env.ANTHROPIC_API_KEY ?? "",
      ANTHROPIC_AUTH_TOKEN: env.ANTHROPIC_AUTH_TOKEN ?? "",
      ...(baseUrl ? { ANTHROPIC_BASE_URL: baseUrl } : {}),
      ...(credential ? { [credential.name]: credential.value } : {})
    }
  };
}

export function parseResult({ stdout, exitCode }) {
  let finalAnswer = "";
  let sessionId = null;
  let model = "";
  let resultEvent = null;
  for (const line of String(stdout ?? "").split("\n")) {
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    if (event.session_id) sessionId = event.session_id;
    if (event.model) model = String(event.model);
    if (event.type === "result") resultEvent = event;
    if (event.type === "result" && event.result) finalAnswer = String(event.result);
    if (event.type === "assistant" && event.message?.content) {
      const text = event.message.content.map((c) => c.text ?? "").join("");
      if (text) finalAnswer = text;
    }
  }
  if (!finalAnswer) finalAnswer = String(stdout ?? "").trim();
  // D21 供应商回执：结果事件带 api_error_status/timestamp 时如实上报，
  // 不得因 exitCode=0 而把宿主报错（如 403 模型限制）当成成功轮。
  const apiErrorStatus = resultEvent?.api_error_status ?? null;
  const providerReceipt = apiErrorStatus != null || resultEvent?.error
    ? {
        statusCode: typeof apiErrorStatus === "number" ? apiErrorStatus : null,
        timestamp: resultEvent?.timestamp ?? null,
        errorKind: resultEvent?.error ?? null,
        raw: String(resultEvent?.result ?? "").slice(0, 200) || null
      }
    : null;
  const hostFailed = resultEvent?.is_error === true || exitCode !== 0;
  return {
    finalAnswer,
    model,
    sessionId,
    ok: exitCode === 0 && finalAnswer !== "" && !hostFailed,
    providerReceipt
  };
}

/**
 * Plan Task 4 的缺失件（2026-12-08 补齐）：把 stream-json 行解析为测程观测
 * 事件。没有它，agent lane 的 events 恒为空 → toolResults 恒空 → oracle 全部
 * unknown（"no real MCP tool result"）→ 正式判定无法成立。事件形状：
 *   - system/init            → { type: "session", sessionId, model }
 *   - assistant 文本块        → { type: "text", text }
 *   - assistant tool_use 块   → { type: "tool", name, rpcRequestId }
 *   - user tool_result 块     → { type: "tool_result", result, rpcRequestId }
 *   - result                  → { type: "final", result, providerReceipt? }
 */
export function parseStreamEvent(line) {
  let event;
  try {
    event = JSON.parse(line);
  } catch {
    return null;
  }
  const type = String(event.type ?? "");
  if (type === "system" && event.subtype === "init") {
    return {
      type: "session",
      sessionId: event.session_id ?? null,
      model: event.model ?? null,
      mcpServers: (event.mcp_servers ?? []).map((s) => `${s.name}:${s.status}`)
    };
  }
  if (type === "assistant" && Array.isArray(event.message?.content)) {
    const out = [];
    for (const block of event.message.content) {
      if (block?.type === "text" && block.text) {
        out.push({ type: "text", text: String(block.text) });
      } else if (block?.type === "tool_use") {
        out.push({
          type: "tool",
          name: block.name ?? null,
          rpcRequestId: block.id ?? null
        });
      }
    }
    return out.length === 1 ? out[0] : out.length > 1 ? out : null;
  }
  if (type === "user" && Array.isArray(event.message?.content)) {
    const out = [];
    for (const block of event.message.content) {
      if (block?.type === "tool_result") {
        out.push({
          type: "tool_result",
          result: block.content ?? null,
          rpcRequestId: block.tool_use_id ?? null
        });
      }
    }
    return out.length === 1 ? out[0] : out.length > 1 ? out : null;
  }
  if (type === "result") {
    const apiErrorStatus = event.api_error_status ?? null;
    return {
      type: "final",
      result: event.result ?? null,
      isError: event.is_error === true,
      providerReceipt: apiErrorStatus != null || event.error
        ? {
            statusCode: typeof apiErrorStatus === "number" ? apiErrorStatus : null,
            timestamp: event.timestamp ?? null,
            errorKind: event.error ?? null,
            raw: String(event.result ?? "").slice(0, 200) || null
          }
        : null
    };
  }
  return null;
}
