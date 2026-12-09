#!/usr/bin/env node
// node mcp-probe.mjs <token-file> <tool> '<args-json>' [id]  — one MCP tools/call, prints status, ms, isError, head of text.
import { readFileSync } from "node:fs";
const [tokenFile, tool, args = "{}", id = `probe-${Date.now()}`] = process.argv.slice(2);
const token = readFileSync(tokenFile, "utf8").trim();
const MCP = `http://127.0.0.1:${process.env.LUCY_DEMO_PROXY_HOST_PORT}/mcp`;
const t = Date.now();
const res = await fetch(MCP, {
  method: "POST",
  headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token}` },
  body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name: tool, arguments: JSON.parse(args) } })
});
const text = await res.text();
let body; try { body = JSON.parse(text); } catch { body = { raw: text.slice(0, 300) }; }
const content = body.result?.content?.[0]?.text ?? JSON.stringify(body.error ?? body.raw ?? "");
console.log(JSON.stringify({ id, tool, http: res.status, ms: Date.now() - t, isError: Boolean(body.result?.isError || body.error), head: content.replace(/\s+/g, " ").slice(0, 220) }));
