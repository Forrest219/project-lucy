#!/usr/bin/env node
/**
 * REQ-0218 — IQC-v043 live driver primitives.
 *
 * Host-side helpers shared by iqc-fixtures.mjs (seed) and iqc-suite-runner.mjs
 * (live cases). Tokens are only ever read from a private file referenced by
 * env (`IQC_SECRETS_DIR` / `IQC_IDENTITY_TOKENS_FILE`) and never written to
 * run evidence or manifests.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";

export const IQC_DRIVER_VERSION = "iqc-live-driver-v1";
export const IQC_ACCESS_YAML_PATH = "/data/lucy/webui/config/access.yaml";
export const IQC_AUDIT_DB_PATH = "/data/lucy/.ktx-ui/audit.sqlite";
export const IQC_SECURITY_DB_PATH = "/data/lucy/.ktx-ui/security.sqlite";
export const IQC_SQLITE_MODULE = "/app/node_modules/better-sqlite3";

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function sha256Hex(value) {
  return createHash("sha256").update(value).digest("hex");
}

export function canonicalJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(",")}}`;
}

export function parseMcpBody(text) {
  try { return JSON.parse(text); } catch { /* SSE or plain */ }
  const frames = [...String(text ?? "").matchAll(/^data:\s*(.*)$/gm)].map((m) => m[1]);
  for (let i = frames.length - 1; i >= 0; i -= 1) {
    try { return JSON.parse(frames[i]); } catch { /* keep looking */ }
  }
  return null;
}

export function toolPayload(json) {
  const result = json?.result;
  const text = (result?.content ?? [])
    .filter((c) => c?.type === "text")
    .map((c) => c.text)
    .join("\n");
  let parsed = null;
  try { parsed = JSON.parse(result?.content?.[0]?.text ?? ""); } catch { /* non-JSON text */ }
  return {
    isError: result?.isError === true || Boolean(json?.error),
    text,
    parsed,
    structured: result?.structuredContent ?? null,
    error: json?.error ?? null
  };
}

export class IqcMcpClient {
  constructor({ mcpUrl, token, label }) {
    this.mcpUrl = mcpUrl;
    this.token = token;
    this.label = label;
    this.sessionId = null;
    this.transportSessionId = null;
  }

  headers(extra = {}) {
    const h = {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...extra
    };
    if (this.token) h.authorization = `Bearer ${this.token}`;
    if (this.sessionId) h["x-lucy-session-id"] = this.sessionId;
    if (this.transportSessionId && !("mcp-session-id" in extra)) {
      h["mcp-session-id"] = this.transportSessionId;
    }
    return h;
  }

  async post(body, { headers = {}, signal, rawBody } = {}) {
    try {
      const res = await fetch(this.mcpUrl, {
        method: "POST",
        headers: this.headers(headers),
        body: rawBody ?? JSON.stringify(body),
        signal: signal ?? AbortSignal.timeout(30_000)
      });
      const text = await res.text();
      const transportSid = res.headers.get("mcp-session-id");
      if (transportSid) this.transportSessionId = transportSid;
      return { status: res.status, text, json: parseMcpBody(text), transportSid };
    } catch (error) {
      return {
        status: 0,
        text: "",
        json: null,
        transportSid: null,
        error: error instanceof Error ? error.message : String(error)
      };
    }
  }

  async init({ sessionHeader = null, clientName = null } = {}) {
    this.sessionId = sessionHeader;
    const r = await this.post({
      jsonrpc: "2.0",
      id: `${this.label}-init`,
      method: "initialize",
      params: {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: clientName ?? this.label, version: "0.1" }
      }
    });
    if (r.status === 200) {
      await this.post({ jsonrpc: "2.0", method: "notifications/initialized" });
    }
    return r;
  }

  async rpc(method, params, { id, headers } = {}) {
    const rpcId = id ?? `${this.label}-${Math.random().toString(36).slice(2, 8)}`;
    const r = await this.post({ jsonrpc: "2.0", id: rpcId, method, params }, { headers });
    return { ...r, rpcId };
  }

  async listTools({ headers } = {}) {
    const r = await this.rpc("tools/list", {}, { headers });
    const tools = Array.isArray(r.json?.result?.tools) ? r.json.result.tools : [];
    return {
      ...r,
      names: tools.map((t) => t?.name).filter((n) => typeof n === "string")
    };
  }

  async call(tool, args, { id, headers } = {}) {
    const rpcId = id ?? `${this.label}-${Math.random().toString(36).slice(2, 8)}`;
    const r = await this.post(
      { jsonrpc: "2.0", id: rpcId, method: "tools/call", params: { name: tool, arguments: args } },
      { headers }
    );
    return { ...r, rpcId, payload: toolPayload(r.json) };
  }

  close() {
    this.sessionId = null;
    this.transportSessionId = null;
  }
}

// ─── docker helpers ────────────────────────────────────────────────────────

export function dockerExec(container, args, { input, maxBuffer = 64 * 1024 * 1024 } = {}) {
  return execFileSync("docker", ["exec", "-i", container, ...args], {
    input,
    encoding: "utf8",
    maxBuffer
  });
}

export function dockerInspect(container) {
  const raw = execFileSync("docker", ["inspect", container], { encoding: "utf8" });
  const parsed = JSON.parse(raw);
  return Array.isArray(parsed) ? parsed[0] : parsed;
}

export function dockerExists(container) {
  try {
    execFileSync("docker", ["inspect", container], { stdio: ["ignore", "ignore", "ignore"] });
    return true;
  } catch {
    return false;
  }
}

export function readAccessYaml(container) {
  return dockerExec(container, ["cat", IQC_ACCESS_YAML_PATH]);
}

export function writeAccessYaml(container, yamlText) {
  const b64 = Buffer.from(yamlText, "utf8").toString("base64");
  dockerExec(container, ["sh", "-c", `base64 -d > ${IQC_ACCESS_YAML_PATH}`], { input: b64 });
}

export function lucyContainerName(manifest) {
  return process.env.IQC_LUCY_CONTAINER
    || `${manifest?.environment?.projectName ?? ""}-lucy-1`;
}

export function demoDbContainerName(manifest) {
  return process.env.IQC_DEMO_DB_CONTAINER
    || `${manifest?.environment?.projectName ?? ""}-demo-db-1`;
}

const SQLITE_RUNNER = `
const D = require(process.env.IQC_SQLITE_MODULE);
const spec = JSON.parse(process.env.IQC_SQLITE_SPEC);
const out = { results: [] };
for (const item of spec.queries) {
  const file = item.db === "security" ? "/data/lucy/.ktx-ui/security.sqlite" : "/data/lucy/.ktx-ui/audit.sqlite";
  let db;
  try {
    db = new D(file, { fileMustExist: true, readonly: item.readonly !== false });
  } catch (e) {
    out.results.push({ name: item.name, error: String(e && e.message || e) });
    continue;
  }
  try {
    db.pragma("busy_timeout = 5000");
    const stmt = db.prepare(item.sql);
    const params = item.params || [];
    if (item.readonly === false) {
      const info = stmt.run(...params);
      out.results.push({ name: item.name, changes: info.changes, lastInsertRowid: String(info.lastInsertRowid) });
    } else {
      out.results.push({ name: item.name, rows: stmt.all(...params) });
    }
  } catch (e) {
    out.results.push({ name: item.name, error: String(e && e.message || e) });
  } finally {
    try { db.close(); } catch {}
  }
}
console.log(JSON.stringify(out));
`;

/**
 * Run a list of SQLite statements inside the isolated container.
 * queries: [{ name, db: "audit"|"security", sql, params?, readonly? }]
 */
export function sqliteBatch(container, queries) {
  const raw = execFileSync(
    "docker",
    ["exec", "-i", "-e", `IQC_SQLITE_MODULE=${IQC_SQLITE_MODULE}`, "-e", `IQC_SQLITE_SPEC=${JSON.stringify({ queries })}`, container, "node", "-"],
    { input: SQLITE_RUNNER, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 }
  );
  const line = raw.trim().split("\n").filter(Boolean).pop();
  const parsed = JSON.parse(line);
  const byName = {};
  for (const r of parsed.results ?? []) byName[r.name] = r;
  return byName;
}

export function sqliteQuery(container, db, sql, params = []) {
  const res = sqliteBatch(container, [{ name: "q", db, sql, params, readonly: true }]).q;
  if (res.error) throw new Error(`sqlite(${db}) ${res.error}`);
  return res.rows;
}

export function sqliteWrite(container, db, sql, params = []) {
  const res = sqliteBatch(container, [{ name: "w", db, sql, params, readonly: false }]).w;
  if (res.error) throw new Error(`sqlite(${db}) ${res.error}`);
  return res;
}

export async function healthJson(webuiUrl, timeoutMs = 5_000) {
  const res = await fetch(`${String(webuiUrl).replace(/\/$/, "")}/api/health`, {
    signal: AbortSignal.timeout(timeoutMs)
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}

export async function waitHealthReady(webuiUrl, { timeoutMs = 180_000, pollMs = 2_000, requireKtxReady = true } = {}) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    try {
      const { status, json } = await healthJson(webuiUrl);
      last = { status, json };
      const data = json?.data;
      if (
        status === 200
        && data?.status === "ok"
        && (!requireKtxReady || data?.ktxRuntime?.ready === true)
        && data?.policy?.healthy === true
      ) {
        return { ok: true, health: last };
      }
    } catch {
      // retry until deadline
    }
    await sleep(pollMs);
  }
  return { ok: false, health: last };
}

export async function restartLucy(container, webuiUrl, { timeoutMs = 180_000 } = {}) {
  const labels = dockerInspect(container).Config.Labels;
  const project = labels["com.docker.compose.project"];
  const files = labels["com.docker.compose.project.config_files"]?.split(",");
  if (!project || !files?.length || labels["com.docker.compose.service"] !== "lucy") {
    throw new Error("iqc_requires_compose_lucy_service");
  }
  execFileSync("docker", ["compose", ...files.flatMap(file => ["-f", file]), "-p", project, "restart", "lucy"], { encoding: "utf8" });
  return waitHealthReady(webuiUrl, { timeoutMs });
}

export function resolveSecretsDir() {
  return process.env.IQC_SECRETS_DIR || null;
}

export function resolveTokenFile() {
  if (process.env.IQC_IDENTITY_TOKENS_FILE) return process.env.IQC_IDENTITY_TOKENS_FILE;
  const dir = resolveSecretsDir();
  return dir ? path.join(dir, "identity-tokens.json") : null;
}

export function loadIdentityTokens() {
  const file = resolveTokenFile();
  if (!file) return { file: null, tokens: null, error: "identity_tokens_file_missing" };
  try {
    const raw = readFileSync(file, "utf8");
    const parsed = JSON.parse(raw);
    return { file, tokens: parsed.tokens ?? parsed, error: null };
  } catch (error) {
    return { file, tokens: null, error: `identity_tokens_unreadable: ${error instanceof Error ? error.message : String(error)}` };
  }
}

export function tokenHash(token) {
  return `sha256:${createHash("sha256").update(token).digest("hex")}`;
}
