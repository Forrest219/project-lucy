// REQ-0201 T5 — 跑次共享环境常量与助手（仅测试用途）。
//
// Lucy 测试 token 明文在仓库中的唯一落点是本文件（对齐 p0-sqlite-demo-smoke 先例：
// 测试常量，非真实凭证；access.yaml 中仅 sha256 哈希）。provider_bearer：默认值亦为
// 测试常量，可用 ATT_PROVIDER_BEARER 环境变量覆盖；严禁打印/写日志。
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO = path.resolve(HERE, "../..");
export const FIXTURE_DIR = path.join(REPO, "examples/attachment-ref-demo/fixture");
export const OVERLAYS_DIR = path.join(REPO, "examples/attachment-ref-demo/project-template/semantic-overlays");
export const EXPOSURE_DIR = path.join(REPO, "examples/attachment-ref-demo/project-template/field-exposure");
export const FETCH_SCRIPT = path.join(REPO, "skills/attachment-fetch/scripts/fetch-attachment.mjs");
export const GATEWAY_SCRIPT = path.join(HERE, "attachment-ref-gateway.mjs");
export const CONTRACT_CHECK = path.join(HERE, "attachment-ref-contract-check.mjs");
export const COMPOSE_FILE = "deploy/compose/docker-compose.attachment-ref.yml";
export const COMPOSE_PROJECT = process.env.LUCY_ATTACHMENT_REF_COMPOSE_PROJECT ?? "lucy-attachment-ref";

export const WEB_PORT = process.env.LUCY_ATTACHMENT_REF_WEBUI_HOST_PORT ?? "55191";
export const PROXY_PORT = process.env.LUCY_ATTACHMENT_REF_PROXY_HOST_PORT ?? "57891";
export const GATEWAY_PORT = process.env.ATT_GATEWAY_HOST_PORT ?? "58791";
export const PROBE_PORT = process.env.ATT_PROBE_HOST_PORT ?? "58792";

export const TOKENS = {
  full: process.env.ATT_UAT_FULL_TOKEN ?? "att-uat-lucy-full-token-2026",
  restricted: process.env.ATT_UAT_RESTRICTED_TOKEN ?? "att-uat-lucy-restricted-token-2026",
  denied: process.env.ATT_UAT_DENIED_TOKEN ?? "att-uat-lucy-denied-token-2026",
  treasury: process.env.ATT_UAT_TREASURY_TOKEN ?? "att-uat-lucy-treasury-token-2026"
};
export const PROVIDER_BEARER = process.env.ATT_PROVIDER_BEARER ?? "att-uat-provider-bearer-2026";
export const PROVIDER_SUBJECT = "att-uat-ceo-bot";

export const CONN_APPROVAL = "att-approval";
export const CONN_TREASURY = "att-treasury";

export function run(command, commandArgs, options = {}) {
  return new Promise((resolve, reject) => {
    const label = [command, ...commandArgs].join(" ");
    if (!options.quiet) console.log(`[att-uat] $ ${label}`);
    const child = spawn(command, commandArgs, {
      cwd: options.cwd ?? REPO,
      env: { ...process.env, ...(options.env ?? {}) },
      stdio: options.capture ? ["ignore", "pipe", "pipe"] : "inherit"
    });
    let stdout = "";
    let stderr = "";
    if (child.stdout) child.stdout.on("data", (c) => { stdout += c.toString(); });
    if (child.stderr) child.stderr.on("data", (c) => { stderr += c.toString(); });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0 || options.allowFailure) {
        resolve({ code, stdout, stderr });
        return;
      }
      const error = new Error(`${label} failed with exit code ${code}`);
      error.stdout = stdout;
      error.stderr = stderr;
      reject(error);
    });
  });
}

export function composeArgs(args) {
  return ["compose", "-f", COMPOSE_FILE, "-p", COMPOSE_PROJECT, ...args];
}

export function assert(condition, message) {
  if (!condition) throw new Error(message);
}

export function parseRpcBody(text) {
  if (!text.startsWith("event:")) return JSON.parse(text);
  const data = text.split("\n").find((line) => line.startsWith("data: "))?.slice(6);
  return data ? JSON.parse(data) : null;
}

export async function api(pathName, init = {}, cookie) {
  const headers = { "content-type": "application/json", ...(init.headers ?? {}) };
  if (cookie) headers.cookie = cookie;
  const res = await fetch(`http://127.0.0.1:${WEB_PORT}${pathName}`, { ...init, headers });
  const text = await res.text();
  let body = null;
  try { body = JSON.parse(text); } catch { body = null; }
  return { res, body, text };
}

export async function mcp(token, sessionId, method, params) {
  const headers = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    authorization: `Bearer ${token}`
  };
  if (sessionId) headers["mcp-session-id"] = sessionId;
  const res = await fetch(`http://127.0.0.1:${PROXY_PORT}/mcp`, {
    method: "POST",
    headers,
    body: JSON.stringify({ jsonrpc: "2.0", id: method, method, params })
  });
  const text = await res.text();
  return { res, body: parseRpcBody(text), text };
}

export async function mcpSession(token, clientName) {
  const init = await mcp(token, "", "initialize", {
    protocolVersion: "2025-03-26",
    capabilities: {},
    clientInfo: { name: clientName, version: "0.1.0" }
  });
  assert(init.res.ok && !init.body?.error, `initialize failed: ${init.text.slice(0, 300)}`);
  const sessionId = init.res.headers.get("mcp-session-id");
  assert(sessionId, "initialize did not return mcp-session-id");
  await mcp(token, sessionId, "notifications/initialized", {});
  return sessionId;
}

export function toolText(body) {
  return (body?.result?.content ?? []).map((item) => item?.text ?? "").join("\n");
}

export function safeJson(text) {
  try { return JSON.parse(text); } catch { return null; }
}

export async function callTool(token, sessionId, name, args) {
  return mcp(token, sessionId, "tools/call", { name, arguments: args });
}

export async function gateway(pathname, { method = "GET", body } = {}) {
  const res = await fetch(`http://127.0.0.1:${GATEWAY_PORT}${pathname}`, {
    method,
    headers: {
      authorization: `Bearer ${PROVIDER_BEARER}`,
      ...(body !== undefined ? { "content-type": "application/json" } : {})
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    redirect: "manual"
  });
  const text = await res.text();
  return { res, text, json: safeJson(text) };
}

/** 以受控取件脚本做一次取件；返回 { code, stdout, stderr, json, leaked } */
export function fetchViaScript(args, envExtra = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [FETCH_SCRIPT, ...args], {
      cwd: REPO,
      env: {
        ...process.env,
        ATT_PROVIDER_ATT_APPROVAL_BASE_URL: `http://127.0.0.1:${GATEWAY_PORT}`,
        ATT_PROVIDER_ATT_APPROVAL_BEARER: PROVIDER_BEARER,
        ATT_PROVIDER_ATT_TREASURY_BASE_URL: `http://127.0.0.1:${GATEWAY_PORT}`,
        ATT_PROVIDER_ATT_TREASURY_BEARER: PROVIDER_BEARER,
        ATT_FETCH_RETRY_CAP_MS: "1500",
        ...envExtra
      },
      stdio: ["ignore", "pipe", "pipe"]
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (c) => { stdout += c.toString(); });
    child.stderr.on("data", (c) => { stderr += c.toString(); });
    child.on("error", reject);
    child.on("close", (code) => {
      const leaked =
        stdout.includes(PROVIDER_BEARER) || stderr.includes(PROVIDER_BEARER) ||
        Object.values(TOKENS).some((t) => stdout.includes(t) || stderr.includes(t));
      resolve({ code, stdout, stderr, json: safeJson(stdout.trim().split("\n").at(-1) ?? ""), leaked });
    });
  });
}
