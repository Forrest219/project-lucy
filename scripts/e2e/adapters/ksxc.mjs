// KSXC CLI adapter (Codex-compatible CLI; transport=cli).
// Native config: <workDir>/codex-home/config.toml with an MCP server that reads its Bearer token from an
// environment variable (bearer_token_env_var). Non-interactive run: `ksxc exec`.
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import os from "node:os";
import { TOKEN_ENV, assertNoSecretInArgv, probeCli } from "./_contract.mjs";

export const product = "ksxc";
export const transport = "cli";
export const credentialEnv = ["OPENAI_API_KEY"];

export function probe({ env, spawnSync, locate }) {
  // ksxc 的 `--version` 输出纯版本号（如 `1.9.1`），不带产品名。
  const result = probeCli({ names: ["ksxc"], credentialEnv: [], env, spawnSync, locate, accept: /^\d+\.\d+\.\d+/ });
  const reasons = [...result.reasons];
  const authFile = path.join(env.HOME ?? "", ".codex", "auth.json");
  const ksxcAuthFile = path.join(env.HOME ?? "", ".ksxc", "auth.json");
  if (!env.OPENAI_API_KEY && !existsSync(authFile) && !existsSync(ksxcAuthFile)) {
    reasons.push("credential_missing: OPENAI_API_KEY | ksxc login");
  }
  return { ...result, status: reasons.length === 0 ? "ready" : "blocked", reasons, model: env.LUCY_E2E_KSXC_MODEL || "default" };
}

export function prepare({ workDir, mcpUrl }) {
  const home = path.join(workDir, "ksxc-home");
  mkdirSync(home, { recursive: true });
  // 产品原生登录态隔离：ksxc 从 CODEX_HOME/auth.json 读取登录凭据；隔离 home 时
  // 复制本机既有登录态（非 UAT Token），不写入任何 Lucy 凭据。
  try {
    copyFileSync(path.join(os.homedir(), ".ksxc", "auth.json"), path.join(home, "auth.json"));
  } catch {
    // 无登录态时保持隔离 home；由真实调用暴露认证失败。
  }
  const toml = [
    "# Generated for one E2E run. The Token is read from the environment, never stored here.",
    "[mcp_servers.lucy]",
    `url = ${JSON.stringify(mcpUrl)}`,
    `bearer_token_env_var = ${JSON.stringify(TOKEN_ENV)}`,
    "startup_timeout_sec = 30",
    "tool_timeout_sec = 120",
    ""
  ].join("\n");
  writeFileSync(path.join(home, "config.toml"), toml);
  return {
    env: { CODEX_HOME: home },
    files: [path.join(home, "config.toml")],
    lastMessageFile: path.join(workDir, "ksxc-last-message.txt")
  };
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
  const args =
    (continueSession || sessionId) && sessionId
      ? [
          "exec",
          "resume",
          String(sessionId),
          "--skip-git-repo-check",
          "--json",
          "--sandbox",
          "read-only",
          "--cd",
          workDir,
          "--output-last-message",
          prepared.lastMessageFile,
          question
        ]
      : [
          "exec",
          "--skip-git-repo-check",
          "--json",
          "--sandbox",
          "read-only",
          "--cd",
          workDir,
          "--output-last-message",
          prepared.lastMessageFile,
          question
        ];
  assertNoSecretInArgv(args, secrets);
  const model = env.LUCY_E2E_KSXC_MODEL ?? "";
  if (model) args.push("-m", model);
  return {
    command: binaryPath,
    args,
    cwd: workDir,
    env: { ...prepared.env, KSXC_API_KEY: env.OPENAI_API_KEY ?? "", OPENAI_API_KEY: env.OPENAI_API_KEY ?? "" }
  };
}

export function parseResult({ stdout, exitCode, lastMessage }) {
  let sessionId = null;
  let model = "";
  let finalAnswer = (lastMessage ?? "").trim();
  for (const line of String(stdout ?? "").split("\n")) {
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    if (event.type === "thread.started") sessionId = event.thread_id ?? sessionId;
    if (event.model) model = String(event.model);
    if (!finalAnswer && event.type === "item.completed" && event.item?.type === "agent_message") {
      finalAnswer = String(event.item.text ?? "");
    }
  }
  return { finalAnswer, model, sessionId, ok: exitCode === 0 && finalAnswer !== "" };
}
