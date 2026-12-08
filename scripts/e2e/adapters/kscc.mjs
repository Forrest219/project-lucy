// KSCC CLI adapter (Anthropic-compatible CLI; transport=cli).
// Binary: `kscc`. Native config: mcp.json passed via `--mcp-config` (Authorization interpolates env var name).
// Auth: ANTHROPIC_API_KEY or ANTHROPIC_AUTH_TOKEN, or a successful `kscc auth status`.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { TOKEN_ENV, assertNoSecretInArgv, locateBinary, probeCli } from "./_contract.mjs";

export const product = "kscc";
export const transport = "cli";
export const credentialEnv = ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"];

function credentialOf(env = {}) {
  if (env.ANTHROPIC_API_KEY) return { name: "ANTHROPIC_API_KEY", value: env.ANTHROPIC_API_KEY };
  if (env.ANTHROPIC_AUTH_TOKEN) return { name: "ANTHROPIC_AUTH_TOKEN", value: env.ANTHROPIC_AUTH_TOKEN };
  return null;
}

export function probe({ env, spawnSync, locate = locateBinary }) {
  // kscc 的 `--version` 输出纯版本号（如 `1.3.8`），不带产品名。
  const base = probeCli({ names: ["kscc"], credentialEnv: [], env, spawnSync, locate, accept: /^\d+\.\d+\.\d+/ });
  const reasons = [...base.reasons];
  // kscc 没有 `auth status` 子命令（会被当成 prompt）。凭据只按环境变量或本地登录态判断：
  // 两者都不可见时仍允许 binary 存在，由真实调用暴露认证失败。
  const authFile = path.join(env.HOME ?? "", ".kscc", "auth.json");
  const claudeFile = path.join(env.HOME ?? "", ".claude.json");
  if (!credentialOf(env) && !existsSync(authFile) && !existsSync(claudeFile)) reasons.push("credential_missing: ANTHROPIC_API_KEY | ANTHROPIC_AUTH_TOKEN | kscc login");
  return {
    status: reasons.length === 0 ? "ready" : "blocked",
    reasons,
    binaryPath: base.binaryPath,
    version: base.version,
    model: env.LUCY_E2E_KSCC_MODEL || env.ANTHROPIC_MODEL || "default"
  };
}

export function prepare({ workDir, mcpUrl }) {
  const dir = path.join(workDir, "kscc-mcp");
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
    "--permission-mode",
    "bypassPermissions"
  ];
  if (continueSession || sessionId) args.push("-c");
  const model = env.LUCY_E2E_KSCC_MODEL || env.ANTHROPIC_MODEL || "";
  if (model) args.push("--model", model);
  assertNoSecretInArgv(args, secrets);
  const credential = credentialOf(env);
  return {
    command: binaryPath,
    args,
    cwd: workDir,
    env: {
      ANTHROPIC_API_KEY: env.ANTHROPIC_API_KEY ?? "",
      ANTHROPIC_AUTH_TOKEN: env.ANTHROPIC_AUTH_TOKEN ?? "",
      // 本机 kscc 网关（Chat Completions 路由）不支持 `tool_stream` 参数时，
      // 关闭产品自身的 fine-grained tool streaming（kscc 1.3.8 内置开关）。
      KSCC_CODE_ENABLE_FINE_GRAINED_TOOL_STREAMING: env.KSCC_CODE_ENABLE_FINE_GRAINED_TOOL_STREAMING ?? "false",
      ...(credential ? { [credential.name]: credential.value } : {})
    }
  };
}

export function parseResult({ stdout, exitCode }) {
  let finalAnswer = "";
  let sessionId = null;
  let model = "";
  for (const line of String(stdout ?? "").split("\n")) {
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    if (event.session_id) sessionId = event.session_id;
    if (event.model) model = String(event.model);
    if (event.type === "result" && event.result) finalAnswer = String(event.result);
    if (event.type === "assistant" && event.message?.content) {
      const text = event.message.content.map((c) => c.text ?? "").join("");
      if (text) finalAnswer = text;
    }
  }
  if (!finalAnswer) finalAnswer = String(stdout ?? "").trim();
  return { finalAnswer, model, sessionId, ok: exitCode === 0 && finalAnswer !== "" };
}
