#!/usr/bin/env node
import assert from "node:assert/strict";
import test from "node:test";
import { preflightAgentFixtures } from "../lib/mip-agent-preflight.mjs";

const BUSINESS_TOKEN = "business-secret-token-xyz";
const READONLY_TOKEN = "readonly-secret-token-xyz";
const COMPAT = Object.freeze({
  COMPAT_TOKEN_BUSINESS: BUSINESS_TOKEN,
  COMPAT_TOKEN_READONLY: READONLY_TOKEN
});

function jsonResponse(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers }
  });
}

function textResult(text, isError = false) {
  return { jsonrpc: "2.0", id: 0, result: { content: [{ type: "text", text }], ...(isError ? { isError: true } : {}) } };
}

/**
 * Minimal deterministic fake MCP endpoint (initialize/initialized/tools/list/tools/call).
 * `overrides` lets each test change a single behavior while keeping the wire protocol real.
 */
function makeFakeMcp(overrides = {}) {
  const tokens = {
    business: overrides.businessToken ?? BUSINESS_TOKEN,
    readonly: overrides.readonlyToken ?? READONLY_TOKEN
  };
  const sessions = new Map();
  let seq = 0;
  const calls = [];
  const state = {
    businessTools: overrides.businessTools ?? ["data_catalog_list", "data_schema_get", "data_query_run"],
    readonlyTools: overrides.readonlyTools ?? ["data_catalog_list", "data_query_run"],
    businessCatalog: overrides.businessCatalog ?? {
      connections: ["demo-mysql"],
      sources: [{ connectionId: "demo-mysql", sourceName: "superstore_orders" }],
      examples: ["For questions about superstore_orders, call data_query_run."]
    },
    readonlyCatalog: overrides.readonlyCatalog ?? {
      connections: ["demo-mysql"],
      sources: [{ connectionId: "demo-mysql", sourceName: "superstore_orders" }],
      examples: ["For questions about superstore_orders, call data_query_run."]
    },
    readonlyAllowsRead: overrides.readonlyAllowsRead === true,
    readonlyDenial: overrides.readonlyDenial ?? "tool_forbidden",
    businessSchemaAlwaysError: overrides.businessSchemaAlwaysError === true,
    businessRequiresCamelArgs: overrides.businessRequiresCamelArgs === true,
    hang: overrides.hang === true,
    hangBody: overrides.hangBody === true
  };

  function readonlyDenialResponse(id) {
    if (state.readonlyDenial === "rpc_internal") {
      return jsonResponse({ jsonrpc: "2.0", id, error: { code: -32603, message: "internal error" } });
    }
    if (state.readonlyDenial === "rpc_tool_missing") {
      return jsonResponse({ jsonrpc: "2.0", id, error: { code: -32601, message: "Method not found" } });
    }
    if (state.readonlyDenial === "upstream") {
      return jsonResponse({ ...textResult(JSON.stringify({ error: "upstream_unavailable" }), true), id });
    }
    if (state.readonlyDenial === "structured_chinese") {
      return jsonResponse({
        jsonrpc: "2.0",
        id,
        result: {
          isError: true,
          content: [{ type: "text", text: "当前身份无权读取该语义定义或数据源" }],
          data: { reason: "tool_forbidden" }
        }
      });
    }
    if (state.readonlyDenial === "structured_upstream_with_forbidden_text") {
      return jsonResponse({
        jsonrpc: "2.0",
        id,
        result: {
          isError: true,
          content: [{ type: "text", text: "forbidden: permission_denied tool_forbidden (upstream failure)" }],
          data: { reason: "upstream_error" }
        }
      });
    }
    if (state.readonlyDenial === "structured_invalid_arguments_with_forbidden_text") {
      return jsonResponse({
        jsonrpc: "2.0",
        id,
        result: {
          isError: true,
          content: [{ type: "text", text: "tool_forbidden; forbidden" }],
          data: { reason: "invalid_arguments" }
        }
      });
    }
    return jsonResponse({
      ...textResult(JSON.stringify({ error: "tool_forbidden", tokenLeak: tokens.readonly }), true),
      id
    });
  }

  async function fetchImpl(url, init = {}) {
    if (state.hang) return new Promise(() => {});
    assert.equal(url, "http://127.0.0.1:55717/mcp");
    assert.equal(init.redirect, "error");
    const auth = String(init.headers?.authorization ?? "");
    const role = auth === `Bearer ${tokens.business}` ? "business" : auth === `Bearer ${tokens.readonly}` ? "readonly" : null;
    const body = JSON.parse(init.body);
    calls.push({ role, method: body.method, name: body.params?.name, args: body.params?.arguments });

    if (body.method === "notifications/initialized") {
      return new Response("", { status: 202 });
    }
    if (!role) {
      return jsonResponse({ jsonrpc: "2.0", id: body.id, error: { code: -32001, message: "unauthorized" } }, 401);
    }
    if (body.method === "initialize") {
      if (state.hangBody) {
        return {
          ok: true,
          headers: new Headers(),
          text: () => new Promise(() => {})
        };
      }
      const sessionId = `sess-${role}-${++seq}`;
      sessions.set(sessionId, role);
      return jsonResponse(
        {
          jsonrpc: "2.0",
          id: body.id,
          result: { protocolVersion: "2024-11-05", capabilities: {}, serverInfo: { name: "fake" } }
        },
        200,
        { "mcp-session-id": sessionId }
      );
    }
    const sessionRole = sessions.get(init.headers?.["mcp-session-id"]);
    assert.equal(sessionRole, role, "session must be bound to the calling identity");
    if (body.method === "tools/list") {
      const names = role === "business" ? state.businessTools : state.readonlyTools;
      return jsonResponse({
        jsonrpc: "2.0",
        id: body.id,
        result: { tools: names.map((name) => ({ name, inputSchema: { type: "object", properties: {} } })) }
      });
    }
    if (body.method === "tools/call") {
      const name = body.params?.name;
      const args = body.params?.arguments ?? {};
      if (name === "data_catalog_list") {
        const catalog = role === "business" ? state.businessCatalog : state.readonlyCatalog;
        return jsonResponse({ ...textResult(JSON.stringify(catalog)), id: body.id });
      }
      if (name === "data_schema_get") {
        if (role === "readonly" && !state.readonlyAllowsRead) {
          return readonlyDenialResponse(body.id);
        }
        if (role === "business") {
          if (state.businessSchemaAlwaysError) {
            return jsonResponse({
              ...textResult(`SECRET_UPSTREAM_BODY ${tokens.business}`, true),
              id: body.id
            });
          }
          if (state.businessRequiresCamelArgs && !("connectionId" in args && "sourceName" in args)) {
            return jsonResponse({
              ...textResult(JSON.stringify({ error: "invalid_arguments" }), true),
              id: body.id
            });
          }
          return jsonResponse({
            ...textResult(JSON.stringify({ sourceName: "superstore_orders", connectionId: "demo-mysql", measures: ["order_count"] })),
            id: body.id
          });
        }
      }
      if (name === "lucy_read_source") {
        if (role === "readonly" && !state.readonlyAllowsRead) {
          return readonlyDenialResponse(body.id);
        }
      }
      return jsonResponse({ ...textResult(JSON.stringify({ ok: true })), id: body.id });
    }
    return jsonResponse({ jsonrpc: "2.0", id: body.id, error: { code: -32601, message: "method not found" } });
  }

  return { fetchImpl, calls, state };
}

const LOOPBACK_MCP = "http://127.0.0.1:55717/mcp";

test("happy path: real MCP sequence, distinct identities, definitions, catalog and restricted denial", async () => {
  const fake = makeFakeMcp();
  const result = await preflightAgentFixtures({ mcpUrl: LOOPBACK_MCP, compat: COMPAT, fetchImpl: fake.fetchImpl });
  assert.equal(result.ok, true);
  assert.ok(result.checks.includes("business-schema-read"));
  assert.ok(result.checks.includes("restricted-direct-read-denied"));
  assert.ok(result.checks.includes("catalog-no-unavailable-definition"));

  const businessMethods = fake.calls.filter((c) => c.role === "business").map((c) => c.method);
  assert.deepEqual(businessMethods.slice(0, 4), ["initialize", "notifications/initialized", "tools/list", "tools/call"]);
  assert.ok(businessMethods.includes("tools/call"));
  const readonlyMethods = fake.calls.filter((c) => c.role === "readonly").map((c) => c.method);
  assert.deepEqual(readonlyMethods.slice(0, 3), ["initialize", "notifications/initialized", "tools/list"]);
  assert.equal(readonlyMethods.filter((m) => m === "tools/call").length, 3);
  assert.ok(
    fake.calls.some((c) => c.role === "readonly" && c.method === "tools/call" && c.name === "data_schema_get")
  );
  // restricted must never successfully read; the only successful calls are catalog (catalog has no definition)
  const businessSchema = fake.calls.find((c) => c.role === "business" && c.name === "data_schema_get");
  assert.deepEqual(businessSchema.args, { connection_id: "demo-mysql", source: "superstore_orders" });
  assert.ok(JSON.stringify(result).indexOf(BUSINESS_TOKEN) === -1);
  assert.ok(JSON.stringify(result).indexOf(READONLY_TOKEN) === -1);
});

test("compatible with camelCase connectionId/sourceName when snake_case is rejected", async () => {
  const fake = makeFakeMcp({ businessRequiresCamelArgs: true });
  const result = await preflightAgentFixtures({ mcpUrl: LOOPBACK_MCP, compat: COMPAT, fetchImpl: fake.fetchImpl });
  assert.equal(result.ok, true);
  const schemaCalls = fake.calls.filter((c) => c.role === "business" && c.name === "data_schema_get");
  assert.equal(schemaCalls.length, 2);
  assert.deepEqual(schemaCalls[0].args, { connection_id: "demo-mysql", source: "superstore_orders" });
  assert.deepEqual(schemaCalls[1].args, { connectionId: "demo-mysql", sourceName: "superstore_orders" });
});

test("fail closed: non-test endpoint rejected before any credential is sent", async () => {
  let called = false;
  await assert.rejects(
    () =>
      preflightAgentFixtures({
        mcpUrl: "https://prod.example.com/mcp",
        compat: COMPAT,
        fetchImpl: async () => {
          called = true;
          return new Response("{}");
        }
      }),
    (err) => {
      assert.equal(err.code, "ENDPOINT_NOT_LOOPBACK");
      assert.ok(!err.message.includes(BUSINESS_TOKEN));
      return true;
    }
  );
  assert.equal(called, false);
});

test("fail closed: missing or identical identity tokens", async () => {
  const fake = makeFakeMcp();
  await assert.rejects(
    () => preflightAgentFixtures({ mcpUrl: LOOPBACK_MCP, compat: { COMPAT_TOKEN_BUSINESS: BUSINESS_TOKEN }, fetchImpl: fake.fetchImpl }),
    (err) => err.code === "COMPAT_TOKEN_MISSING"
  );
  await assert.rejects(
    () =>
      preflightAgentFixtures({
        mcpUrl: LOOPBACK_MCP,
        compat: { COMPAT_TOKEN_BUSINESS: BUSINESS_TOKEN, COMPAT_TOKEN_READONLY: BUSINESS_TOKEN },
        fetchImpl: fake.fetchImpl
      }),
    (err) => err.code === "IDENTITIES_NOT_DISTINCT"
  );
  assert.equal(fake.calls.length, 0);
});

test("fail closed: business identity missing data_schema_get", async () => {
  const fake = makeFakeMcp({ businessTools: ["data_catalog_list", "data_query_run"] });
  await assert.rejects(
    () => preflightAgentFixtures({ mcpUrl: LOOPBACK_MCP, compat: COMPAT, fetchImpl: fake.fetchImpl }),
    (err) => err.code === "BUSINESS_SCHEMA_TOOL_MISSING"
  );
});

test("fail closed: restricted identity exposes a read-definition tool", async () => {
  const fake = makeFakeMcp({ readonlyTools: ["data_catalog_list", "data_query_run", "data_schema_get"] });
  await assert.rejects(
    () => preflightAgentFixtures({ mcpUrl: LOOPBACK_MCP, compat: COMPAT, fetchImpl: fake.fetchImpl }),
    (err) => err.code === "RESTRICTED_READ_DEFINITION_VISIBLE"
  );
});

test("fail closed: restricted catalog recommends an unavailable read-definition tool", async () => {
  const fake = makeFakeMcp({
    readonlyCatalog: {
      connections: ["demo-mysql"],
      sources: [{ connectionId: "demo-mysql", sourceName: "superstore_orders" }],
      examples: ["Call lucy_read_source with {\"connectionId\":\"demo-mysql\",\"sourceName\":\"superstore_orders\"} before choosing fields."]
    }
  });
  await assert.rejects(
    () => preflightAgentFixtures({ mcpUrl: LOOPBACK_MCP, compat: COMPAT, fetchImpl: fake.fetchImpl }),
    (err) => {
      assert.equal(err.code, "CATALOG_RECOMMENDS_UNAVAILABLE_READ_DEFINITION_READONLY");
      assert.ok(!err.message.includes(READONLY_TOKEN));
      return true;
    }
  );
});

test("fail closed: business catalog may recommend a read-definition tool it actually has", async () => {
  const fake = makeFakeMcp({
    businessCatalog: {
      connections: ["demo-mysql"],
      sources: [{ connectionId: "demo-mysql", sourceName: "superstore_orders" }],
      examples: ["Call data_schema_get with {\"connection_id\":\"demo-mysql\",\"source\":\"superstore_orders\"}."]
    }
  });
  const result = await preflightAgentFixtures({ mcpUrl: LOOPBACK_MCP, compat: COMPAT, fetchImpl: fake.fetchImpl });
  assert.equal(result.ok, true);
});

test("fail closed: business schema read error leaks neither token nor upstream body", async () => {
  const fake = makeFakeMcp({ businessSchemaAlwaysError: true });
  await assert.rejects(
    () => preflightAgentFixtures({ mcpUrl: LOOPBACK_MCP, compat: COMPAT, fetchImpl: fake.fetchImpl }),
    (err) => {
      assert.equal(err.code, "BUSINESS_SCHEMA_READ_FAILED");
      assert.equal(err.message, "BUSINESS_SCHEMA_READ_FAILED");
      assert.ok(!err.message.includes(BUSINESS_TOKEN));
      assert.ok(!err.message.includes("SECRET_UPSTREAM_BODY"));
      return true;
    }
  );
});

test("fail closed: restricted direct read unexpectedly allowed", async () => {
  const fake = makeFakeMcp({ readonlyAllowsRead: true });
  await assert.rejects(
    () => preflightAgentFixtures({ mcpUrl: LOOPBACK_MCP, compat: COMPAT, fetchImpl: fake.fetchImpl }),
    (err) => err.code === "RESTRICTED_READ_NOT_DENIED"
  );
});

test("fail closed: request timeout", async () => {
  const fake = makeFakeMcp({ hang: true });
  await assert.rejects(
    () => preflightAgentFixtures({ mcpUrl: LOOPBACK_MCP, compat: COMPAT, fetchImpl: fake.fetchImpl, timeoutMs: 20 }),
    (err) => err.code === "MCP_TIMEOUT"
  );
});

test("fail closed: timeout also covers reading the response body", async () => {
  const fake = makeFakeMcp({ hangBody: true });
  await assert.rejects(
    () => preflightAgentFixtures({ mcpUrl: LOOPBACK_MCP, compat: COMPAT, fetchImpl: fake.fetchImpl, timeoutMs: 20 }),
    (err) => err.code === "MCP_TIMEOUT"
  );
});

test("fail closed: restricted read upstream error is not accepted as denial", async () => {
  const fake = makeFakeMcp({ readonlyDenial: "upstream" });
  await assert.rejects(
    () => preflightAgentFixtures({ mcpUrl: LOOPBACK_MCP, compat: COMPAT, fetchImpl: fake.fetchImpl }),
    (err) => err.code === "RESTRICTED_READ_DENIAL_UNPROVEN"
  );
});

test("fail closed: restricted read internal RPC error is not accepted as denial", async () => {
  const fake = makeFakeMcp({ readonlyDenial: "rpc_internal" });
  await assert.rejects(
    () => preflightAgentFixtures({ mcpUrl: LOOPBACK_MCP, compat: COMPAT, fetchImpl: fake.fetchImpl }),
    (err) => err.code === "RESTRICTED_READ_DENIAL_UNPROVEN"
  );
});

test("restricted direct read accepts explicit tool-unavailable RPC error", async () => {
  const fake = makeFakeMcp({ readonlyDenial: "rpc_tool_missing" });
  const result = await preflightAgentFixtures({ mcpUrl: LOOPBACK_MCP, compat: COMPAT, fetchImpl: fake.fetchImpl });
  assert.equal(result.ok, true);
});

test("restricted direct read accepts structured permission reason with Chinese content", async () => {
  const fake = makeFakeMcp({ readonlyDenial: "structured_chinese" });
  const result = await preflightAgentFixtures({ mcpUrl: LOOPBACK_MCP, compat: COMPAT, fetchImpl: fake.fetchImpl });
  assert.equal(result.ok, true);
  assert.ok(result.checks.includes("restricted-direct-read-denied"));
});

test("fail closed: structured upstream_error reason rejects even when text says forbidden", async () => {
  const fake = makeFakeMcp({ readonlyDenial: "structured_upstream_with_forbidden_text" });
  await assert.rejects(
    () => preflightAgentFixtures({ mcpUrl: LOOPBACK_MCP, compat: COMPAT, fetchImpl: fake.fetchImpl }),
    (err) => err.code === "RESTRICTED_READ_DENIAL_UNPROVEN"
  );
});

test("fail closed: structured non-permission reason rejects even when text says forbidden", async () => {
  const fake = makeFakeMcp({ readonlyDenial: "structured_invalid_arguments_with_forbidden_text" });
  await assert.rejects(
    () => preflightAgentFixtures({ mcpUrl: LOOPBACK_MCP, compat: COMPAT, fetchImpl: fake.fetchImpl }),
    (err) => err.code === "RESTRICTED_READ_DENIAL_UNPROVEN"
  );
});
