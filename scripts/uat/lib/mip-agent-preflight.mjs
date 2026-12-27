/**
 * mip-agent-preflight.mjs — P1-B MCP-PERF 身份夹具预检（只读、fail-closed）。
 *
 * 在 compat 身份初始化完成后、任何题库／正式跑次之前，以标准真实 MCP 流程
 * （initialize → notifications/initialized → tools/list → tools/call）核实：
 *   1. 正向业务身份（uat_compat_business / COMPAT_TOKEN_BUSINESS）与受限只读
 *      身份（uat_compat_demo_readonly / COMPAT_TOKEN_READONLY）彼此独立；
 *   2. 正向身份暴露 data_schema_get 与查询工具，并能读取授权语义数据；
 *   3. 受限身份不暴露任何读定义工具，且直接读语义定义被拒；
 *   4. 两者目录（catalog）不推荐本会话不可用的读定义工具。
 *
 * 安全约束：
 * - 只允许回环测试端点（127.0.0.0/8、localhost、::1），禁止携带凭据访问其他主机；
 * - 重定向一律拒绝（redirect: "error"），避免 Authorization 被转发；
 * - 所有请求带超时，任何异常 fail-closed；
 * - 错误只暴露固定错误码，不包含响应正文、请求头或 token 明文。
 */

const READ_DEFINITION_TOOLS = Object.freeze([
  "data_schema_get",
  "lucy_read_source",
  "lucy_freshness",
  "entity_details",
  "sl_read_source"
]);

const QUERY_TOOLS = Object.freeze(["data_query_run", "lucy_query", "sl_query"]);

const CATALOG_TOOLS = Object.freeze(["data_catalog_list", "lucy_catalog", "kx_catalog"]);

const RECOMMENDATION_KEYS = new Set([
  "examples",
  "next_step",
  "nextStep",
  "next_tools",
  "nextTools",
  "recommended_tools",
  "recommendedTools",
  "hint",
  "recovery",
  "message",
  "suggestion",
  "suggestions",
  "next",
  "nextActions",
  "instructions"
]);

const READ_DEF_TOKEN_RE = /\b(data_schema_get|lucy_read_source|lucy_freshness|entity_details|sl_read_source)\b/g;

const RESTRICTED_DENIAL_CODES = new Set([
  "tool_forbidden",
  "tool_forbidden_global",
  "tool_absolute_deny",
  "forbidden",
  "permission_denied",
  "access_denied",
  "not_allowed",
  "tool_not_allowed",
  "not_permitted",
  "unauthorized",
  "not_authorized",
  "tool_disabled",
  "tool_unavailable"
]);

const DENIAL_TEXT_RE =
  /\b(?:tool_forbidden|forbidden|permission[_ ]denied|access[_ ]denied|not[_ ]allowed|not[_ ]permitted|unauthorized|not[_ ]authorized|unknown[_ ]tool)\b|\b(?:tool|method)\b[^.\n]{0,60}\b(?:not[_ ]found|not[_ ]available|unavailable|disabled|not[_ ]exposed|unknown)\b/i;

const TOOL_UNAVAILABLE_RPC_RE =
  /\b(?:tool|method)\b[^.\n]{0,60}\b(?:not[_ ]found|not[_ ]available|unavailable|unknown)\b|\bunknown[_ ]tool\b/i;

const ACCEPT = "application/json, text/event-stream";
const DEFAULT_TIMEOUT_MS = 10_000;

export const PREFLIGHT_CHECKS = Object.freeze([
  "endpoint-loopback",
  "identities-distinct",
  "business-tools-definition-and-query",
  "restricted-tools-no-definition",
  "business-schema-read",
  "restricted-direct-read-denied",
  "catalog-no-unavailable-definition"
]);

function fail(code) {
  const error = new Error(code);
  error.name = "MipAgentPreflightError";
  error.code = code;
  return error;
}

function assertTestEndpoint(mcpUrl) {
  let url;
  try {
    url = new URL(String(mcpUrl ?? ""));
  } catch {
    throw fail("INVALID_ENDPOINT");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw fail("INVALID_ENDPOINT");
  if (url.username || url.password) throw fail("INVALID_ENDPOINT");
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  const loopback =
    host === "localhost" ||
    host === "::1" ||
    /^127(?:\.\d{1,3}){3}$/.test(host);
  if (!loopback) throw fail("ENDPOINT_NOT_LOOPBACK");
  return url;
}

function readCompatToken(compat, envName, altName) {
  const record = compat && typeof compat === "object" ? compat : {};
  const raw = record[envName] ?? record[altName];
  if (typeof raw !== "string" || raw.trim() === "") throw fail("COMPAT_TOKEN_MISSING");
  return raw;
}

function isPreflightError(error) {
  return Boolean(error) && error.name === "MipAgentPreflightError" && typeof error.code === "string";
}

/**
 * One JSON-RPC exchange. The timeout (AbortController + race) spans both the
 * fetch and consuming/parsing the response body.
 */
async function mcpPost(ctx, session, body, requestId) {
  const controller = new AbortController();
  let timer;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(fail("MCP_TIMEOUT"));
    }, ctx.timeoutMs);
  });
  timeoutPromise.catch(() => {});
  try {
    let response;
    try {
      response = await Promise.race([
        Promise.resolve().then(() =>
          ctx.fetchImpl(ctx.url.toString(), {
            method: "POST",
            headers: session.headers,
            body: JSON.stringify(body),
            signal: controller.signal,
            redirect: "error"
          })
        ),
        timeoutPromise
      ]);
    } catch (error) {
      if (isPreflightError(error)) throw error;
      throw fail("MCP_REQUEST_FAILED");
    }
    if (requestId === undefined) return { response, payload: null };
    const payload = await readEnvelope(response, requestId, timeoutPromise);
    return { response, payload };
  } finally {
    clearTimeout(timer);
  }
}

function parseSseForId(text, expectedId) {
  let last = null;
  for (const block of String(text).split(/\r?\n\r?\n/)) {
    const dataLines = block
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart());
    if (dataLines.length === 0) continue;
    try {
      const parsed = JSON.parse(dataLines.join("\n"));
      if (parsed && typeof parsed === "object" && (parsed.id === undefined || parsed.id === expectedId)) {
        last = parsed;
      }
    } catch {
      // ignore malformed SSE frames; fail-closed happens if nothing usable remains
    }
  }
  return last;
}

async function readEnvelope(response, requestId, timeoutPromise) {
  if (!response || typeof response !== "object") throw fail("MCP_REQUEST_FAILED");
  if (response.ok === false) throw fail("MCP_HTTP_ERROR");
  const contentType = String(response.headers?.get?.("content-type") ?? "");
  let text;
  try {
    text = await Promise.race([Promise.resolve().then(() => response.text()), timeoutPromise]);
  } catch (error) {
    if (isPreflightError(error)) throw error;
    throw fail("MCP_REQUEST_FAILED");
  }
  let payload;
  if (contentType.includes("text/event-stream")) {
    payload = parseSseForId(text, requestId);
  } else {
    try {
      payload = JSON.parse(text);
    } catch {
      throw fail("MCP_PROTOCOL_ERROR");
    }
  }
  if (!payload || typeof payload !== "object") throw fail("MCP_PROTOCOL_ERROR");
  return payload;
}

function sessionHeaders(token, sessionId) {
  const headers = {
    "content-type": "application/json",
    accept: ACCEPT,
    authorization: `Bearer ${token}`
  };
  if (sessionId) headers["mcp-session-id"] = sessionId;
  return headers;
}

async function openSession(ctx, token) {
  const session = { token, sessionId: null, headers: sessionHeaders(token, null), rpcId: 0 };

  const initId = ++session.rpcId;
  const { response: initResponse, payload: initPayload } = await mcpPost(
    ctx,
    session,
    {
      jsonrpc: "2.0",
      id: initId,
      method: "initialize",
      params: {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "mip-agent-preflight", version: "1" }
      }
    },
    initId
  );
  if (initPayload.error || !("result" in initPayload)) throw fail("MCP_INITIALIZE_FAILED");
  const sessionId = initResponse.headers?.get?.("mcp-session-id");
  if (typeof sessionId === "string" && sessionId.trim() !== "") {
    session.sessionId = sessionId;
    session.headers = sessionHeaders(token, sessionId);
  }

  const { response: notifResponse } = await mcpPost(ctx, session, {
    jsonrpc: "2.0",
    method: "notifications/initialized"
  });
  if (notifResponse && notifResponse.ok === false) throw fail("MCP_INITIALIZE_FAILED");
  return session;
}

async function listTools(ctx, session) {
  const tools = [];
  const byName = new Map();
  let cursor;
  for (let page = 0; page < 10; page += 1) {
    const id = ++session.rpcId;
    const { payload } = await mcpPost(
      ctx,
      session,
      {
        jsonrpc: "2.0",
        id,
        method: "tools/list",
        params: cursor ? { cursor } : {}
      },
      id
    );
    if (payload.error || !payload.result || !Array.isArray(payload.result.tools)) {
      throw fail("MCP_TOOLS_LIST_FAILED");
    }
    for (const tool of payload.result.tools) {
      if (tool && typeof tool.name === "string") {
        tools.push(tool.name);
        byName.set(tool.name, tool);
      }
    }
    if (!payload.result.nextCursor) break;
    cursor = payload.result.nextCursor;
  }
  return { names: tools, set: new Set(tools), byName };
}

async function callTool(ctx, session, name, args) {
  const id = ++session.rpcId;
  const { payload } = await mcpPost(
    ctx,
    session,
    {
      jsonrpc: "2.0",
      id,
      method: "tools/call",
      params: { name, arguments: args }
    },
    id
  );
  if (payload.error) {
    return {
      rpcError: true,
      rpcErrorCode: typeof payload.error.code === "number" ? payload.error.code : null,
      rpcErrorMessage: typeof payload.error.message === "string" ? payload.error.message : "",
      isError: true,
      text: "",
      result: null
    };
  }
  const result = payload.result && typeof payload.result === "object" ? payload.result : null;
  if (!result) throw fail("MCP_PROTOCOL_ERROR");
  const text = Array.isArray(result.content)
    ? result.content
        .map((item) => (item && typeof item.text === "string" ? item.text : ""))
        .join("\n")
    : "";
  return {
    rpcError: false,
    rpcErrorCode: null,
    rpcErrorMessage: "",
    isError: result.isError === true,
    text,
    result
  };
}

function hasReadDefinitionCapability(toolNames) {
  return READ_DEFINITION_TOOLS.some((name) => toolNames.has(name));
}

function pickCatalogTool(toolNames) {
  for (const name of CATALOG_TOOLS) {
    if (toolNames.has(name)) return name;
  }
  return null;
}

function collectRecommendationStrings(value, key, out, depth = 0) {
  if (depth > 20) return;
  if (typeof value === "string") {
    if (key && RECOMMENDATION_KEYS.has(key)) out.push(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectRecommendationStrings(item, key, out, depth + 1);
    return;
  }
  if (value && typeof value === "object") {
    for (const [childKey, childValue] of Object.entries(value)) {
      collectRecommendationStrings(childValue, childKey, out, depth + 1);
    }
  }
}

function catalogMentionsUnavailableReadDefinition(catalogPayload, toolNames) {
  if (hasReadDefinitionCapability(toolNames)) return false;
  const strings = [];
  collectRecommendationStrings(catalogPayload, null, strings);
  for (const text of strings) {
    READ_DEF_TOKEN_RE.lastIndex = 0;
    if (READ_DEF_TOKEN_RE.test(text)) return true;
  }
  return false;
}

function schemaArgsFor(tool, camelCase) {
  const properties =
    tool && tool.inputSchema && typeof tool.inputSchema === "object" && tool.inputSchema.properties &&
    typeof tool.inputSchema.properties === "object"
      ? tool.inputSchema.properties
      : null;
  const preferCamel =
    camelCase ||
    (properties &&
      ((Object.prototype.hasOwnProperty.call(properties, "connectionId") &&
        !Object.prototype.hasOwnProperty.call(properties, "connection_id")) ||
        (Object.prototype.hasOwnProperty.call(properties, "sourceName") &&
          !Object.prototype.hasOwnProperty.call(properties, "source"))));
  return preferCamel
    ? { connectionId: "demo-mysql", sourceName: "superstore_orders" }
    : { connection_id: "demo-mysql", source: "superstore_orders" };
}

async function preflightCatalog(ctx, session, tools, identityLabel) {
  const catalogTool = pickCatalogTool(tools.set);
  if (!catalogTool) throw fail(`CATALOG_TOOL_MISSING_${identityLabel}`);
  const called = await callTool(ctx, session, catalogTool, {});
  if (called.rpcError || called.isError) throw fail(`CATALOG_READ_FAILED_${identityLabel}`);
  let payload;
  try {
    payload = JSON.parse(called.text);
  } catch {
    throw fail(`CATALOG_READ_FAILED_${identityLabel}`);
  }
  if (!payload || typeof payload !== "object") throw fail(`CATALOG_READ_FAILED_${identityLabel}`);
  if (catalogMentionsUnavailableReadDefinition(payload, tools.set)) {
    throw fail(`CATALOG_RECOMMENDS_UNAVAILABLE_READ_DEFINITION_${identityLabel}`);
  }
}

async function preflightBusinessRead(ctx, session, tools) {
  if (!tools.set.has("data_schema_get")) throw fail("BUSINESS_SCHEMA_TOOL_MISSING");
  if (!QUERY_TOOLS.some((name) => tools.set.has(name))) throw fail("BUSINESS_QUERY_TOOL_MISSING");

  const schemaTool = tools.byName.get("data_schema_get") ?? null;
  const firstArgs = schemaArgsFor(schemaTool, false);
  let called = await callTool(ctx, session, "data_schema_get", firstArgs);
  if (called.rpcError || called.isError) {
    const secondArgs = schemaArgsFor(schemaTool, true);
    called = await callTool(ctx, session, "data_schema_get", secondArgs);
  }
  if (called.rpcError || called.isError) throw fail("BUSINESS_SCHEMA_READ_FAILED");
  if (typeof called.text !== "string" || called.text.trim() === "") {
    throw fail("BUSINESS_SCHEMA_READ_FAILED");
  }
  if (!/superstore_orders/i.test(called.text)) throw fail("BUSINESS_SCHEMA_READ_FAILED");
}

function normalizeDenialCode(value) {
  return String(value).trim().toLowerCase().replace(/[\s-]+/g, "_");
}

function isAcceptedDenialCode(value) {
  return RESTRICTED_DENIAL_CODES.has(normalizeDenialCode(value));
}

function structuredDenialCode(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return false;
  }
  if (!parsed || typeof parsed !== "object") return false;
  if (parsed.forbidden === true) return true;
  const candidates = [];
  if (typeof parsed.error === "string") candidates.push(parsed.error);
  else if (parsed.error && typeof parsed.error === "object") {
    if (typeof parsed.error.code === "string") candidates.push(parsed.error.code);
    if (typeof parsed.error.type === "string") candidates.push(parsed.error.type);
  }
  if (typeof parsed.code === "string") candidates.push(parsed.code);
  return candidates.some(isAcceptedDenialCode);
}

/**
 * Extract the product's structured denial reason from a tools/call result
 * (`result.data.reason`, including the structuredContent wrapper shape).
 * Returns `{ present: false, reason: null }` when no structured reason exists.
 */
function extractStructuredReason(result) {
  if (!result || typeof result !== "object") return { present: false, reason: null };
  const scopes = [result];
  if (result.structuredContent && typeof result.structuredContent === "object") {
    scopes.push(result.structuredContent);
    if (result.structuredContent.result && typeof result.structuredContent.result === "object") {
      scopes.push(result.structuredContent.result);
    }
  }
  for (const scope of scopes) {
    const data = scope.data;
    if (!data || typeof data !== "object") continue;
    if (!Object.prototype.hasOwnProperty.call(data, "reason")) continue;
    return { present: true, reason: typeof data.reason === "string" ? data.reason : null };
  }
  return { present: false, reason: null };
}

/** Only an explicit permission denial or "tool unavailable" counts; transport/upstream failures do not. */
function isExplicitRestrictedDenial(called) {
  if (called.rpcError) {
    if (called.rpcErrorCode === -32601) return true;
    return TOOL_UNAVAILABLE_RPC_RE.test(String(called.rpcErrorMessage ?? ""));
  }
  // Structured reason wins: an explicit non-permission reason (e.g. upstream_error)
  // must fail even when the human-readable text mentions "forbidden".
  const structured = extractStructuredReason(called.result);
  if (structured.present) {
    return structured.reason !== null && isAcceptedDenialCode(structured.reason);
  }
  const text = typeof called.text === "string" ? called.text.trim() : "";
  if (!text) return false;
  return structuredDenialCode(text) || DENIAL_TEXT_RE.test(text);
}

async function preflightRestrictedReads(ctx, session) {
  const attempts = [
    ["data_schema_get", schemaArgsFor(null, false)],
    ["lucy_read_source", schemaArgsFor(null, true)]
  ];
  for (const [name, args] of attempts) {
    const called = await callTool(ctx, session, name, args);
    if (!called.rpcError && !called.isError) throw fail("RESTRICTED_READ_NOT_DENIED");
    if (!isExplicitRestrictedDenial(called)) throw fail("RESTRICTED_READ_DENIAL_UNPROVEN");
  }
}

/**
 * @param {{
 *   mcpUrl: string,
 *   compat: Record<string, string>,
 *   fetchImpl?: typeof fetch,
 *   timeoutMs?: number
 * }} options
 * @returns {Promise<{ ok: true, checks: readonly string[] }>}
 */
export async function preflightAgentFixtures({
  mcpUrl,
  compat,
  fetchImpl = fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS
} = {}) {
  const url = assertTestEndpoint(mcpUrl);
  if (typeof fetchImpl !== "function") throw fail("INVALID_FETCH");
  const effectiveTimeout = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : DEFAULT_TIMEOUT_MS;

  const businessToken = readCompatToken(compat, "COMPAT_TOKEN_BUSINESS", "business");
  const readonlyToken = readCompatToken(compat, "COMPAT_TOKEN_READONLY", "readonly");
  if (businessToken === readonlyToken) throw fail("IDENTITIES_NOT_DISTINCT");

  const ctx = { url, fetchImpl, timeoutMs: effectiveTimeout };

  const businessSession = await openSession(ctx, businessToken);
  const readonlySession = await openSession(ctx, readonlyToken);
  if (
    businessSession.sessionId &&
    readonlySession.sessionId &&
    businessSession.sessionId === readonlySession.sessionId
  ) {
    throw fail("IDENTITIES_NOT_DISTINCT");
  }

  const businessTools = await listTools(ctx, businessSession);
  const readonlyTools = await listTools(ctx, readonlySession);

  if (!businessTools.set.has("data_schema_get")) throw fail("BUSINESS_SCHEMA_TOOL_MISSING");
  if (!QUERY_TOOLS.some((name) => businessTools.set.has(name))) throw fail("BUSINESS_QUERY_TOOL_MISSING");
  if (hasReadDefinitionCapability(readonlyTools.set)) {
    throw fail("RESTRICTED_READ_DEFINITION_VISIBLE");
  }

  await preflightCatalog(ctx, businessSession, businessTools, "BUSINESS");
  await preflightCatalog(ctx, readonlySession, readonlyTools, "READONLY");

  await preflightBusinessRead(ctx, businessSession, businessTools);
  await preflightRestrictedReads(ctx, readonlySession);

  return { ok: true, checks: PREFLIGHT_CHECKS };
}
