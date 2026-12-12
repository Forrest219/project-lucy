#!/usr/bin/env node
/**
 * REQ-0246 MEV-04 controlled MCP upstream.
 *
 * The production StarRocks / SQL Server error text is not always reproducible
 * on demand. This tiny JSON-RPC server lets the suite feed exact upstream
 * payloads to the Lucy proxy while keeping the assertion surface public
 * (`lucy_query` / `lucy_read_source`).
 *
 * Usage (host):
 *   node scripts/uat/req0246-multi-engine/mock-upstream.mjs
 *   MOCK_PORT=17878 node scripts/uat/req0246-multi-engine/mock-upstream.mjs
 *
 * Then recreate Lucy with:
 *   LUCY_REQ0246_UPSTREAM_HOST=host.docker.internal \
 *   LUCY_REQ0246_UPSTREAM_PORT=17878 \
 *   docker compose -f deploy/compose/docker-compose.req0246-multi-engine-uat.yml \
 *     -p lucy-req0246-uat up -d --no-deps lucy
 *
 * Restore with the real upstream afterwards.
 */
import { createServer } from "node:http";

const port = Number(process.env.MOCK_PORT ?? 17878);

const TOOLS = [
  {
    name: "lucy_query",
    description: "REQ-0246 controlled query payload",
    inputSchema: { type: "object", additionalProperties: true }
  },
  {
    name: "lucy_read_source",
    description: "REQ-0246 controlled read-source payload",
    inputSchema: { type: "object", additionalProperties: true }
  }
];

function textOf(args) {
  try {
    return JSON.stringify(args ?? {});
  } catch {
    return "";
  }
}

function send(res, status, payload, headers = {}) {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "mcp-session-id": "req0246-mock-session",
    ...headers
  });
  res.end(JSON.stringify(payload));
}

function errorResult(id, text, extra = {}) {
  return {
    jsonrpc: "2.0",
    id,
    result: {
      isError: true,
      content: [{ type: "text", text }],
      ...extra
    }
  };
}

const server = createServer(async (req, res) => {
  if (req.method === "GET") {
    res.writeHead(200, { "content-type": "text/plain" }).end("req0246-mock\n");
    return;
  }
  if (req.method !== "POST") {
    res.writeHead(405).end();
    return;
  }
  let body = "";
  for await (const chunk of req) body += chunk;
  let rpc;
  try {
    rpc = JSON.parse(body);
  } catch {
    send(res, 400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
    return;
  }

  if (rpc.method === "initialize") {
    send(res, 200, {
      jsonrpc: "2.0",
      id: rpc.id,
      result: {
        protocolVersion: "2025-03-26",
        capabilities: {},
        serverInfo: { name: "req0246-mock", version: "0.1.0" }
      }
    });
    return;
  }
  if (rpc.method === "notifications/initialized") {
    res.writeHead(202).end();
    return;
  }
  if (rpc.method === "tools/list") {
    send(res, 200, { jsonrpc: "2.0", id: rpc.id, result: { tools: TOOLS } });
    return;
  }
  if (rpc.method === "tools/call") {
    const name = rpc.params?.name;
    const args = rpc.params?.arguments ?? {};
    const text = textOf(args);

    if (text.includes("__unexpected_paren__")) {
      send(res, 200, errorResult(rpc.id, "Getting syntax error at line 1:10. Detail message: Unexpected input '('."));
      return;
    }
    if (text.includes("__identifier_quote__")) {
      send(res, 200, errorResult(rpc.id, "Getting syntax error at line 1:20. Detail message: mismatched input '`中文列名`'."));
      return;
    }
    if (text.includes("__as_field_struct__")) {
      send(
        res,
        200,
        errorResult(
          rpc.id,
          "Getting syntax error at line 1:8. Detail message: Unexpected input '(' near AS field and STRUCT(."
        )
      );
      return;
    }
    if (text.includes("__sqlserver_208_zh__")) {
      send(
        res,
        200,
        errorResult(rpc.id, "对象名 'BIODS.uss_instance_info' 无效。", {
          structuredContent: { errorNumber: 208, state: 1, class: 16 }
        })
      );
      return;
    }
    if (text.includes("__sqlserver_208_text_only__")) {
      send(res, 200, errorResult(rpc.id, "Invalid object name 'BIODS.uss_instance_info'."));
      return;
    }
    if (text.includes("__sqlserver_noncontrolled_zh__")) {
      send(res, 200, errorResult(rpc.id, "查询失败：上游返回了未采样的中文错误文本。"));
      return;
    }
    if (name === "lucy_read_source" || name === "lucy_query") {
      send(res, 200, {
        jsonrpc: "2.0",
        id: rpc.id,
        result: {
          isError: false,
          content: [{ type: "text", text: JSON.stringify({ rows: [] }) }],
          structuredContent: { rows: [] }
        }
      });
      return;
    }
  }

  send(res, 200, {
    jsonrpc: "2.0",
    id: rpc.id,
    error: { code: -32601, message: `Method not found: ${rpc.method}` }
  });
});

server.listen(port, "0.0.0.0", () => {
  console.log(`[req0246-mock] listening on 0.0.0.0:${port}`);
});
