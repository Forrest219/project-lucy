#!/usr/bin/env node
/** Minimal real Public-MCP client + independent SQL truth for the REQ-0267 suite. */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "../../..");

export const STACK = {
  project: process.env.REQ0267_PROJECT || "lucy-req0267-suite",
  webuiPort: Number(process.env.REQ0267_WEBUI_PORT || 55290),
  proxyPort: Number(process.env.REQ0267_PROXY_PORT || 57990)
};

export const containers = () => ({
  lucy: `${STACK.project}-lucy-1`,
  db: `${STACK.project}-demo-db-1`
});

export function tokenFile() {
  return process.env.REQ0267_TOKEN_FILE ||
    path.resolve(REPO_ROOT, "..", ".lucy-secrets", "req0267-tokens.json");
}

export function tokens() {
  return JSON.parse(readFileSync(tokenFile(), "utf8")).tokens;
}

function docker(args, input) {
  return execFileSync("docker", args, {
    input,
    stdio: [input ? "pipe" : "ignore", "pipe", "pipe"],
    maxBuffer: 64 * 1024 * 1024
  }).toString();
}

/** Parameterised read-only SQL against the fixture database; never the Lucy compiler. */
/** Only controlled literals are passed here; values still round-trip as exact text. */
export function sqlTruth(statement) {
  const out = execFileSync("docker", [
    "exec", containers().db, "mysql", "-uroot", "-plucy_demo_root",
    "--batch", "--raw", "-N", "--default-character-set=utf8mb4", "-e", statement
  ], { stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 }).toString();
  return out
    .split("\n")
    .filter((line) => line.length > 0 && !line.startsWith("mysql: [Warning]"))
    .map((line) => line.split("\t").map((cell) => (cell === "\\N" || cell === "NULL" ? null : cell)));
}

export async function auditRecord(traceId) {
  const script = `
const D = require('/app/node_modules/better-sqlite3');
const db = new D('/data/lucy/.ktx-ui/audit.sqlite', { readonly: true });
const rows = db.prepare('select * from access_log where trace_id = ? order by id desc limit 1').all(process.argv[2]);
process.stdout.write(JSON.stringify(rows[0] ?? null));
`;
  const out = execFileSync("docker", ["exec", containers().lucy, "node", "-e", script, traceId], {
    stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024
  }).toString();
  return JSON.parse(out || "null");
}

export async function auditLatest(userId) {
  const script = `
const D = require('/app/node_modules/better-sqlite3');
const db = new D('/data/lucy/.ktx-ui/audit.sqlite', { readonly: true });
const rows = db.prepare('select * from access_log where user_id = ? order by id desc limit 1').all(process.argv[2]);
process.stdout.write(JSON.stringify(rows[0] ?? null));
`;
  const out = execFileSync("docker", ["exec", containers().lucy, "node", "-e", script, userId], {
    stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024
  }).toString();
  return JSON.parse(out || "null");
}

export class McpClient {
  constructor(kind, { proxyPort = STACK.proxyPort } = {}) {
    this.kind = kind;
    this.url = `http://127.0.0.1:${proxyPort}/mcp`;
    this.token = tokens()[kind];
    this.sessionId = null;
  }

  headers() {
    return {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${this.token}`,
      ...(this.sessionId ? { "mcp-session-id": this.sessionId } : {})
    };
  }

  async open() {
    const res = await fetch(this.url, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({
        jsonrpc: "2.0", id: "init", method: "initialize",
        params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: `req0267-${this.kind}`, version: "1" } }
      })
    });
    this.sessionId = res.headers.get("mcp-session-id");
    await res.text();
    await fetch(this.url, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })
    });
    return this;
  }

  async call(tool, args, { timeoutMs = 60_000, signal: externalSignal = null } = {}) {
    const started = performance.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const signal = externalSignal ? AbortSignal.any([controller.signal, externalSignal]) : controller.signal;
    try {
      const res = await fetch(this.url, {
        method: "POST",
        headers: this.headers(),
        body: JSON.stringify({ jsonrpc: "2.0", id: `c-${Math.random().toString(36).slice(2)}`, method: "tools/call", params: { name: tool, arguments: args } }),
        signal
      });
      const raw = await res.text();
      let json = null;
      try { json = JSON.parse(raw); } catch { /* keep raw */ }
      const result = json?.result;
      const text = result?.content?.[0]?.text ?? "";
      let payload = null;
      try { payload = JSON.parse(text); } catch { /* text is not JSON */ }
      return { http: res.status, ms: performance.now() - started, result, text, payload, raw, timedOut: false };
    } catch (error) {
      return { http: null, ms: performance.now() - started, result: null, text: "", payload: null, raw: "", timedOut: error?.name === "AbortError", aborted: externalSignal?.aborted === true, error: String(error?.message ?? error) };
    } finally {
      clearTimeout(timer);
    }
  }

  async close() {
    if (!this.sessionId) return;
    try {
      await fetch(this.url, { method: "DELETE", headers: this.headers() });
    } catch { /* best effort */ }
    this.sessionId = null;
  }
}

export function canonical(rows) {
  return rows.map((row) => JSON.stringify(row)).sort();
}

export function multisetEqual(left, right) {
  const a = canonical(left);
  const b = canonical(right);
  return a.length === b.length && a.every((value, index) => value === b[index]);
}
