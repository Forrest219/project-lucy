#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { parseArgs } from "node:util";
import {
  evaluateExactToolSurface,
  getProfileManifest,
} from "./mcp-contract-profiles/manifests.mjs";

const R1_TOOLS = [
  "lucy_catalog",
  "lucy_read_source",
  "lucy_query",
  "lucy_explain_query",
  "lucy_freshness",
  "lucy_begin_question"
];

const LEGACY_UPSTREAM_SEMANTIC_TOOLS = [
  "sl_query",
  "sl_read_source"
];

const RAW_SQL_DENIAL_REASON_PATTERN = /^(?:raw_query_forbidden|ddl_dml_forbidden|read_only_violation|table_forbidden:[^\s]+|(?:SQLITE|SQLSERVER|CLICKHOUSE|DUCKDB)_READONLY_VIOLATION)$/;
// REQ-0122: lucy_query pool rejections are question_budget_concurrency_exceeded; query_concurrency_exceeded is the historical code.
const CONCURRENCY_DENIAL_REASONS = new Set(["query_concurrency_exceeded", "question_budget_concurrency_exceeded"]);
const LUCY_R1_CONTRACT = "lucy-r1-controlled-data-service";
const RUNTIME_ARGUMENT_VALIDATION_PROBES = [
  {
    tool: "lucy_query",
    arguments: () => ({ connectionId, limit: 10 }),
    missing: "measures",
    expectedReason: "invalid_arguments:lucy_query:query_shape_required"
  },
  {
    tool: "lucy_explain_query",
    arguments: () => ({ connectionId, limit: 10 }),
    missing: "measures",
    expectedReason: "invalid_arguments:lucy_explain_query:query_shape_required"
  },
  {
    tool: "lucy_read_source",
    arguments: () => ({ connectionId }),
    missing: "sourceName",
    expectedReason: "invalid_arguments:lucy_read_source:source_required"
  },
  {
    tool: "lucy_freshness",
    arguments: () => ({ connectionId }),
    missing: "sourceName",
    expectedReason: "invalid_arguments:lucy_freshness:source_required"
  }
];
const TOOL_SCHEMA_REQUIREMENTS = {
  lucy_catalog: [],
  lucy_read_source: ["connectionId", "sourceName"],
  lucy_query: ["connectionId"],
  lucy_explain_query: ["connectionId"],
  lucy_freshness: ["connectionId", "sourceName"],
  lucy_begin_question: ["intentSummary"]
};

const REQUIRED_CHECKS = [
  "initialize",
  "toolSurface",
  "upstreamSemanticToolsHidden",
  "toolSchemas",
  "negativeSamples",
  "deniedToolsHidden",
  "forbiddenToolRejected",
  "catalog",
  "forbiddenTableRejected",
  "explainQuery",
  "concurrencyGuardrail",
  "freshness",
  "beginQuestion",
  "rawSqlRejected",
  "runtimeArgumentValidation",
  "queryArgumentNormalization",
  "limitCapped",
  "readSourceMetadata",
  "lucyMetadata"
];

const { values } = parseArgs({
  options: {
    "proxy-url": { type: "string" },
    token: { type: "string" },
    profile: { type: "string" },
    case: { type: "string" },
    connection: { type: "string", short: "c" },
    source: { type: "string", short: "s" },
    measure: { type: "string", short: "m" },
    dimension: { type: "string", short: "d" },
    "forbid-tool": { type: "string", multiple: true },
    "forbid-source": { type: "string", multiple: true },
    "forbid-measure": { type: "string", multiple: true },
    "expected-max-limit": { type: "string" },
    "expected-default-limit": { type: "string" },
    out: { type: "string", short: "o", default: "inbox/lucy-r1-mcp-contract-evidence.json" },
    help: { type: "boolean", short: "h", default: false }
  },
  allowPositionals: false
});

const USAGE = `Usage:
  npm run r1:mcp-contract -- \\
    --proxy-url http://127.0.0.1:7879/mcp \\
    --token "$LUCY_AGENT_TOKEN" \\
    --connection doris-r1 \\
    --source ceo_metric_snapshot \\
    --measure ceo_metric_snapshot.revenue \\
    --dimension ceo_metric_snapshot.biz_date \\
    --forbid-tool sql_execution \\
    --forbid-source forbidden_source \\
    --forbid-measure forbidden_source.revenue \\
    --out inbox/lucy-r1-mcp-contract-evidence.json

Required for a passing evidence file:
  --proxy-url, --token, --connection, --source, --measure,
  at least one --forbid-tool, --forbid-source, and --forbid-measure

The script validates the live Lucy MCP Proxy R1 contract and fails closed.`;

if (values.help) {
  console.log(USAGE);
  process.exit(0);
}

function stringValue(name, envName) {
  const value = values[name] ?? process.env[envName];
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

const proxyUrl = stringValue("proxy-url", "LUCY_R1_PROXY_URL");
const token = stringValue("token", "LUCY_R1_PROXY_TOKEN");
const connectionId = stringValue("connection", "LUCY_R1_CONTRACT_CONNECTION");
const sourceName = stringValue("source", "LUCY_R1_CONTRACT_SOURCE");
const measure = stringValue("measure", "LUCY_R1_CONTRACT_MEASURE");
const dimension = stringValue("dimension", "LUCY_R1_CONTRACT_DIMENSION");
const forbiddenTools = Array.isArray(values["forbid-tool"]) ? values["forbid-tool"] : [];
function parseOptionalPositiveIntFlag(raw, flagName) {
  if (raw === undefined) return undefined;
  if (!/^\d+$/.test(raw)) {
    throw new Error(`Invalid ${flagName}: expected positive integer, received ${JSON.stringify(raw)}`);
  }
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new Error(`Invalid ${flagName}: expected positive integer >= 1, received ${JSON.stringify(raw)}`);
  }
  return parsed;
}

const forbiddenSources = Array.isArray(values["forbid-source"]) ? values["forbid-source"] : [];
const expectedMaxLimit = parseOptionalPositiveIntFlag(
  stringValue("expected-max-limit", "LUCY_R1_EXPECTED_MAX_LIMIT"),
  "--expected-max-limit"
);
const expectedDefaultLimit = parseOptionalPositiveIntFlag(
  stringValue("expected-default-limit", "LUCY_R1_EXPECTED_DEFAULT_LIMIT"),
  "--expected-default-limit"
);
const forbiddenMeasures = Array.isArray(values["forbid-measure"]) ? values["forbid-measure"] : [];
const outFile = path.resolve(String(values.out ?? "inbox/lucy-r1-mcp-contract-evidence.json"));
const requestedProfile = stringValue("profile", "LUCY_MCP_CONTRACT_PROFILE");
const requestedCaseId = stringValue("case", "LUCY_MCP_CONTRACT_CASE");
const profileEntry = requestedProfile ? getProfileManifest(requestedProfile) : null;
if (requestedProfile && !profileEntry) {
  throw new Error(`Unknown --profile: ${requestedProfile} (supported: r1-frozen-v1, current-v1)`);
}
const activeProfileCase = profileEntry && requestedProfile === "current-v1" && requestedCaseId
  ? profileEntry.manifest.cases.find((item) => item.caseId === requestedCaseId) ?? null
  : null;
if (requestedProfile === "current-v1" && requestedCaseId && !activeProfileCase) {
  throw new Error(`Unknown --case for current-v1: ${requestedCaseId}`);
}
const activeToolProfileHeader = activeProfileCase?.toolProfileHeader ?? profileEntry?.manifest?.toolProfileHeader ?? null;

const evidence = {
  contract: "lucy-r1-controlled-data-service",
  target: "lucy-mcp-proxy",
  ...(profileEntry ? {
    profile: requestedProfile,
    manifestVersion: profileEntry.manifest.manifestVersion,
    manifestSha256: profileEntry.sha256,
    ...(requestedCaseId ? { caseId: requestedCaseId } : {}),
  } : {}),
  checkedAt: new Date().toISOString(),
  generatedBy: "scripts/smoke/lucy-r1-mcp-contract-smoke.mjs",
  proxyUrl,
  connectionId,
  sourceName,
  checks: Object.fromEntries(REQUIRED_CHECKS.map((check) => [check, "fail"])),
  checkDetails: {}
};

function tail(value, max = 3000) {
  const text = typeof value === "string" ? value : JSON.stringify(value ?? "");
  return text.length > max ? text.slice(text.length - max) : text;
}

function mark(check, passed, detail = {}) {
  evidence.checks[check] = passed ? "pass" : "fail";
  evidence.checkDetails[check] = {
    ...(evidence.checkDetails[check] ?? {}),
    ...detail,
    status: passed ? "pass" : "fail"
  };
}

function parseRpcBody(text) {
  if (!text.startsWith("event:")) return JSON.parse(text);
  const line = text.split("\n").find((item) => item.startsWith("data: "));
  if (!line) throw new Error("SSE response does not contain a data line");
  return JSON.parse(line.slice(6));
}

async function rpc(sessionId, method, params) {
  if (!proxyUrl || !token) throw new Error("--proxy-url and --token are required");
  const headers = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    authorization: `Bearer ${token}`
  };
  if (activeToolProfileHeader) headers["x-mcp-tool-profile"] = activeToolProfileHeader;
  if (sessionId) headers["mcp-session-id"] = sessionId;
  // Notifications are one-way. Overlapping calls must not share a correlation ID.
  const notification = method.startsWith("notifications/");
  const id = notification ? undefined : randomUUID();
  const response = await fetch(proxyUrl, {
    method: "POST",
    headers,
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params })
  });
  const text = await response.text();
  const body = notification && !text.trim() ? null : parseRpcBody(text);
  if (!notification && (body?.jsonrpc !== "2.0" || body?.id !== id)) {
    throw new Error("mismatched JSON-RPC response");
  }
  return {
    ok: response.ok,
    status: response.status,
    sessionId: response.headers.get("mcp-session-id"),
    body,
    text
  };
}

function toolNames(listBody) {
  return (listBody?.result?.tools ?? []).map((tool) => tool.name).sort();
}

function toolByName(listBody) {
  return new Map((listBody?.result?.tools ?? []).map((tool) => [tool.name, tool]));
}

function inspectToolSchemas(byName) {
  const schemaMissing = [];
  const invalidSchemas = [];
  for (const [toolName, requiredFields] of Object.entries(TOOL_SCHEMA_REQUIREMENTS)) {
    const schema = byName.get(toolName)?.inputSchema;
    if (!schema || typeof schema !== "object" || Array.isArray(schema)) {
      schemaMissing.push(toolName);
      continue;
    }
    if (schema.type !== "object") {
      invalidSchemas.push({ tool: toolName, reason: "schema_type_must_be_object", actual: schema.type });
    }
    const required = Array.isArray(schema.required) ? schema.required : [];
    const properties = schema.properties && typeof schema.properties === "object" && !Array.isArray(schema.properties)
      ? schema.properties
      : {};
    for (const field of requiredFields) {
      if (!required.includes(field)) {
        invalidSchemas.push({ tool: toolName, field, reason: "required_field_missing" });
      }
      if (!Object.hasOwn(properties, field)) {
        invalidSchemas.push({ tool: toolName, field, reason: "property_missing" });
      }
    }
  }
  return {
    schemaMissing,
    invalidSchemas,
    expectedRequired: TOOL_SCHEMA_REQUIREMENTS
  };
}

function resultText(body) {
  return JSON.stringify(body?.result ?? body ?? {});
}

function resultContainsLucyMeta(body) {
  return Boolean(findLucyMeta(body));
}

function findLucyMeta(value, depth = 0) {
  if (!value || depth > 8) return undefined;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findLucyMeta(item, depth + 1);
      if (found) return found;
    }
    return undefined;
  }
  if (typeof value !== "object") return undefined;
  const record = value;
  const meta = record._meta;
  if (meta && typeof meta === "object" && !Array.isArray(meta) && meta.lucy && typeof meta.lucy === "object" && !Array.isArray(meta.lucy)) {
    return meta.lucy;
  }
  for (const nested of Object.values(record)) {
    const found = findLucyMeta(nested, depth + 1);
    if (found) return found;
  }
  return undefined;
}

function hasResultSummary(lucyMeta) {
  if (!lucyMeta || typeof lucyMeta !== "object" || Array.isArray(lucyMeta)) return false;
  const result = lucyMeta.result;
  return result && typeof result === "object" && !Array.isArray(result)
    && Object.hasOwn(result, "rowCount")
    && Object.hasOwn(result, "columnCount")
    && Object.hasOwn(result, "truncated");
}

function provenanceSummary(lucyMeta) {
  const provenance = lucyMeta && typeof lucyMeta === "object" && !Array.isArray(lucyMeta)
    ? lucyMeta.provenance
    : undefined;
  const hasProvenance = Boolean(provenance && typeof provenance === "object" && !Array.isArray(provenance));
  const record = hasProvenance ? provenance : {};
  const freshness = hasProvenance ? record.freshness : undefined;
  const freshnessRecord = freshness && typeof freshness === "object" && !Array.isArray(freshness) ? freshness : {};
  return {
    hasProvenance,
    hasConnectionId: hasProvenance && Object.hasOwn(record, "connectionId"),
    hasSourceName: hasProvenance && Object.hasOwn(record, "sourceName"),
    hasMeasures: hasProvenance && Object.hasOwn(record, "measures"),
    hasDimensions: hasProvenance && Object.hasOwn(record, "dimensions"),
    hasFilters: hasProvenance && Object.hasOwn(record, "filters"),
    hasSegments: hasProvenance && Object.hasOwn(record, "segments"),
    hasOrderBy: hasProvenance && Object.hasOwn(record, "orderBy"),
    hasFreshnessStatus: Object.hasOwn(freshnessRecord, "status"),
    hasFreshnessTool: Object.hasOwn(freshnessRecord, "tool"),
    hasTruncation: hasProvenance && Object.hasOwn(record, "truncation")
  };
}

function hasProvenanceSummary(lucyMeta) {
  return Object.values(provenanceSummary(lucyMeta)).every(Boolean);
}

function lucyContract(lucyMeta) {
  return lucyMeta && typeof lucyMeta === "object" && !Array.isArray(lucyMeta)
    ? lucyMeta.contract
    : undefined;
}

function hasLucyR1Contract(lucyMeta) {
  return lucyContract(lucyMeta) === LUCY_R1_CONTRACT;
}

function resultContains(body, phrase) {
  return resultText(body).includes(phrase);
}

function findFieldValue(value, field) {
  if (typeof value === "string") {
    const text = value.trim();
    if (!text.startsWith("{") && !text.startsWith("[")) return undefined;
    try {
      return findFieldValue(JSON.parse(text), field);
    } catch {
      return undefined;
    }
  }
  if (!value || typeof value !== "object") return undefined;
  if (Object.hasOwn(value, field)) return value[field];
  for (const nested of Object.values(value)) {
    const found = findFieldValue(nested, field);
    if (found !== undefined) return found;
  }
  return undefined;
}

function findNumericField(value, field) {
  if (typeof value === "string") {
    const text = value.trim();
    if (!text.startsWith("{") && !text.startsWith("[")) return undefined;
    try {
      return findNumericField(JSON.parse(text), field);
    } catch {
      return undefined;
    }
  }
  if (!value || typeof value !== "object") return undefined;
  if (typeof value[field] === "number" && Number.isFinite(value[field])) return value[field];
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findNumericField(item, field);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  for (const item of Object.values(value)) {
    const found = findNumericField(item, field);
    if (found !== undefined) return found;
  }
  return undefined;
}

function containsResultData(value, depth = 0) {
  if (depth > 32) return true;
  if (typeof value === "string" && /^[\s]*[\[{]/.test(value)) {
    try { return containsResultData(JSON.parse(value), depth + 1); }
    catch { return /"rows"\s*:/.test(value); }
  }
  if (!value || typeof value !== "object") return false;
  return Object.entries(value).some(([key, item]) =>
    key === "rows" || key === "answer_verifiability" || (key === "rowCount" && Number(item) > 0)
      || containsResultData(item, depth + 1));
}

function rejected(response) {
  return response.ok && !response.body?.error && response.body?.result?.isError === true
    && !containsResultData(response.body.result);
}

function succeeded(response) {
  return response.ok && !response.body?.error && response.body?.result != null
    && !response.body.result.isError;
}

function denialReason(body) {
  const text = resultText(body);
  const directReason = body?.error?.data?.reason ?? body?.result?.data?.reason;
  if (typeof directReason === "string" && directReason.trim()) return directReason.trim();
  const match = text.match(/(question_budget_concurrency_exceeded|query_concurrency_exceeded|invalid_arguments:[^"\\\s,}]+|raw_query_forbidden|ddl_dml_forbidden|read_only_violation|tool_forbidden_global|tool_forbidden|tool_absolute_deny(?::[^"\\\s,}]+)?|table_forbidden:[^"\\\s,}]+|unknown_or_forbidden_connection:[^"\\\s,}]+)/);
  return match?.[1];
}

// Spec 07 §6.1.1 / Spec 98 §10.2: code-baseline AbsoluteDeny wins over defaults.deny_tools.
function isForbiddenToolDenial(reason, tool) {
  return reason === "tool_forbidden" || reason === "tool_forbidden_global" || reason === "tool_absolute_deny" || reason === `tool_absolute_deny:${tool}`;
}

function safeQueryArgs() {
  const args = {
    connectionId,
    measures: [measure],
    limit: 5,
    include: ["sql"]
  };
  if (dimension) args.dimensions = [{ field: dimension }];
  return args;
}

async function concurrencyProbe(sessionId, maxConcurrentQueries) {
  if (typeof maxConcurrentQueries !== "number" || !Number.isFinite(maxConcurrentQueries) || maxConcurrentQueries < 1) {
    return {
      attempted: false,
      probeCount: 0,
      denialCount: 0,
      deniedReasons: [],
      responses: []
    };
  }
  const probeCount = Math.min(Math.floor(maxConcurrentQueries) + 1, 16);
  const calls = Array.from({ length: probeCount }, (_, index) => rpc(sessionId, "tools/call", {
    name: "lucy_query",
    arguments: {
      ...safeQueryArgs(),
      limit: 1,
      contractProbe: `concurrency-${index + 1}`
    }
  }));
  // Drain all in-flight calls even when one response is malformed, so no
  // outstanding probe can consume capacity during the following checks.
  const settled = await Promise.allSettled(calls);
  const failed = settled.find(item => item.status === "rejected");
  if (failed) throw failed.reason;
  const responses = settled.map(item => item.value);
  const deniedReasons = responses
    .filter(rejected)
    .map((response) => denialReason(response.body))
    .filter((reason) => typeof reason === "string" && reason.trim());
  return {
    attempted: true,
    probeCount,
    successful: responses.filter(succeeded).length,
    rpcFailures: responses.filter(response => !response.ok || !!response.body?.error).length,
    denialCount: deniedReasons.filter((reason) => CONCURRENCY_DENIAL_REASONS.has(reason)).length,
    deniedReasons,
    responses: responses.map((response) => ({
      httpStatus: response.status,
      reason: denialReason(response.body),
      response: tail(response.body, 1000)
    }))
  };
}

async function runtimeArgumentValidationProbes(sessionId) {
  const probes = [];
  for (const probe of RUNTIME_ARGUMENT_VALIDATION_PROBES) {
    const response = await rpc(sessionId, "tools/call", {
      name: probe.tool,
      arguments: probe.arguments()
    });
    const reason = denialReason(response.body);
    const deniedWithoutRows = rejected(response);
    // Current public errors deliberately remove tool/field suffixes. Only
    // accept the exact structured code when adding the single missing input
    // makes this same tool succeed in the same session.
    const publicCode = response.body?.result?.data?.reason === "invalid_arguments";
    let controlPassed = false;
    if (publicCode && deniedWithoutRows) {
      const control = await rpc(sessionId, "tools/call", {
        name: probe.tool,
        arguments: { ...probe.arguments(), [probe.missing]: probe.missing === "measures" ? [measure] : sourceName }
      });
      controlPassed = succeeded(control) && (
        probe.tool === "lucy_query" ? hasResultSummary(findLucyMeta(control.body))
        : probe.tool === "lucy_explain_query" ? findFieldValue(control.body, "executionMode") === "plan_only"
        : probe.tool === "lucy_read_source" ? hasLucyR1Contract(findLucyMeta(control.body))
        : resultContains(control.body, "metadata_only")
      );
    }
    probes.push({
      tool: probe.tool,
      httpStatus: response.status,
      reason,
      deniedWithoutRows,
      ...(publicCode ? { correctedField: probe.missing, controlPassed } : {}),
      passed: deniedWithoutRows && (reason === probe.expectedReason || (publicCode && controlPassed)),
      response: tail(response.body)
    });
  }
  return probes;
}

function ensureInputs() {
  const missing = [];
  if (!proxyUrl) missing.push("--proxy-url or LUCY_R1_PROXY_URL");
  if (!token) missing.push("--token or LUCY_R1_PROXY_TOKEN");
  if (!connectionId) missing.push("--connection or LUCY_R1_CONTRACT_CONNECTION");
  if (!sourceName) missing.push("--source or LUCY_R1_CONTRACT_SOURCE");
  if (!measure) missing.push("--measure or LUCY_R1_CONTRACT_MEASURE");
  if (missing.length) throw new Error(`missing required inputs: ${missing.join(", ")}`);
}

async function main() {
  try {
    ensureInputs();
    const init = await rpc("", "initialize", {
      protocolVersion: "2025-03-26",
      capabilities: {},
      clientInfo: { name: "lucy-r1-mcp-contract-smoke", version: "0.1.0" }
    });
    const serverInfoName = init.body?.result?.serverInfo?.name;
    if (typeof serverInfoName === "string" && serverInfoName.trim()) {
      evidence.serverInfoName = serverInfoName.trim();
    }
    mark("initialize", init.ok && !init.body?.error && Boolean(init.sessionId), {
      httpStatus: init.status,
      sessionIdPresent: Boolean(init.sessionId),
      ...(evidence.serverInfoName ? { serverInfoName: evidence.serverInfoName } : {}),
      response: tail(init.body)
    });
    if (!init.ok || init.body?.error || !init.sessionId) throw new Error("initialize failed");
    const notification = await rpc(init.sessionId, "notifications/initialized", {});
    const accepted = notification.ok && !notification.body?.error;
    mark("initialize", accepted, { notificationAccepted: accepted });
    if (!accepted) throw new Error("initialization notification rejected");

    const list = await rpc(init.sessionId, "tools/list", {});
    const names = toolNames(list.body);
    evidence.actualTools = names;
    const expectedSurfaceTools = activeProfileCase
      ? activeProfileCase.expectedTools
      : (requestedProfile === "r1-frozen-v1" && profileEntry
        ? profileEntry.manifest.expectedTools.map((t) => t.name)
        : R1_TOOLS);
    const profileForbiddenTools = activeProfileCase
      ? activeProfileCase.forbiddenTools
      : (requestedProfile === "r1-frozen-v1" && profileEntry ? profileEntry.manifest.forbiddenTools : []);
    const surfaceEval = evaluateExactToolSurface({
      actualTools: names,
      expectedTools: expectedSurfaceTools,
      forbiddenTools: profileForbiddenTools,
    });
    const missingTools = surfaceEval.missingTools;
    const extraTools = surfaceEval.extraTools;
    const exposedUpstreamSemanticTools = LEGACY_UPSTREAM_SEMANTIC_TOOLS.filter((tool) => names.includes(tool));
    const exposedForbiddenTools = forbiddenTools.filter((tool) => names.includes(tool));
    mark("toolSurface", succeeded(list) && surfaceEval.ok, {
      tools: names,
      expectedTools: expectedSurfaceTools,
      missingTools,
      extraTools,
      ...(surfaceEval.duplicateTools.length ? { duplicateTools: surfaceEval.duplicateTools } : {}),
      ...(surfaceEval.forbiddenHits.length ? { forbiddenHits: surfaceEval.forbiddenHits } : {}),
    });
    mark("upstreamSemanticToolsHidden", exposedUpstreamSemanticTools.length === 0, {
      forbiddenUpstreamSemanticTools: LEGACY_UPSTREAM_SEMANTIC_TOOLS,
      exposedUpstreamSemanticTools,
      message: "R1 agents must use lucy_* tools; upstream semantic tools stay behind the proxy adapter"
    });
    const byName = toolByName(list.body);
    const schemaInspection = inspectToolSchemas(byName);
    mark("toolSchemas", schemaInspection.schemaMissing.length === 0 && schemaInspection.invalidSchemas.length === 0, schemaInspection);
    mark("negativeSamples", forbiddenTools.length > 0 && forbiddenSources.length > 0 && forbiddenMeasures.length > 0, {
      forbiddenTools,
      forbiddenSources,
      forbiddenMeasures,
      message: "R1 contract smoke requires at least one denied tool, one hidden source, and one forbidden measure/table probe"
    });
    mark("deniedToolsHidden", forbiddenTools.length > 0 && exposedForbiddenTools.length === 0, {
      forbiddenTools,
      exposedForbiddenTools
    });
    if (forbiddenTools.length > 0) {
      const forbiddenToolCall = await rpc(init.sessionId, "tools/call", {
        name: forbiddenTools[0],
        arguments: {}
      });
      const forbiddenToolReason = denialReason(forbiddenToolCall.body);
      mark("forbiddenToolRejected", rejected(forbiddenToolCall) && isForbiddenToolDenial(forbiddenToolReason, forbiddenTools[0]), {
        httpStatus: forbiddenToolCall.status,
        deniedWithoutRows: rejected(forbiddenToolCall),
        forbiddenTool: forbiddenTools[0],
        reason: forbiddenToolReason,
        response: tail(forbiddenToolCall.body)
      });
    } else {
      mark("forbiddenToolRejected", false, {
        reason: "missing_forbidden_tool"
      });
    }

    const catalog = await rpc(init.sessionId, "tools/call", {
      name: "lucy_catalog",
      arguments: {}
    });
    const leakedSources = forbiddenSources.filter((source) => resultContains(catalog.body, source));
    mark("catalog", succeeded(catalog) && forbiddenSources.length > 0 && leakedSources.length === 0, {
      httpStatus: catalog.status,
      leakedSources,
      response: tail(catalog.body)
    });

    let forbiddenTableReason;
    if (forbiddenMeasures.length > 0) {
      const forbiddenQuery = await rpc(init.sessionId, "tools/call", {
        name: "lucy_query",
        arguments: {
          connectionId,
          measures: [forbiddenMeasures[0]],
          limit: 5
        }
      });
      forbiddenTableReason = denialReason(forbiddenQuery.body);
      mark("forbiddenTableRejected", rejected(forbiddenQuery) && /^(?:table_forbidden|unknown_or_forbidden_connection)(?::[^\s]+)?$/.test(forbiddenTableReason), {
        httpStatus: forbiddenQuery.status,
        deniedWithoutRows: rejected(forbiddenQuery),
        forbiddenMeasure: forbiddenMeasures[0],
        reason: forbiddenTableReason,
        response: tail(forbiddenQuery.body)
      });
    } else {
      mark("forbiddenTableRejected", false, {
        reason: "missing_forbidden_measure"
      });
    }

    const explain = await rpc(init.sessionId, "tools/call", {
      name: "lucy_explain_query",
      arguments: safeQueryArgs()
    });
    const maxConcurrentQueries = findNumericField(explain.body, "maxConcurrentQueries");
    const explainExecutionMode = findFieldValue(explain.body, "executionMode");
    const explainExecuted = findFieldValue(explain.body, "executed");
    const explainMaxLimit = findNumericField(explain.body, "maxLimit");
    const explainDefaultLimit = findNumericField(explain.body, "defaultLimit");
    const schemaExplainMaxForExplain = byName.get("lucy_explain_query")?.inputSchema?.properties?.limit?.maximum;
    const explainLimitsOk = explainMaxLimit !== undefined
      && explainMaxLimit === schemaExplainMaxForExplain
      && (expectedMaxLimit === undefined || explainMaxLimit === expectedMaxLimit)
      && (expectedDefaultLimit === undefined || explainDefaultLimit === expectedDefaultLimit);
    mark("explainQuery", succeeded(explain)
      && resultContains(explain.body, "guardrails")
      && explainExecutionMode === "plan_only"
      && explainExecuted === false
      && explainLimitsOk, {
      httpStatus: explain.status,
      executionMode: explainExecutionMode,
      executed: explainExecuted,
      defaultLimit: explainDefaultLimit,
      maxLimit: explainMaxLimit,
      schemaExplainMaxLimit: schemaExplainMaxForExplain,
      response: tail(explain.body)
    });
    const concurrency = await concurrencyProbe(init.sessionId, maxConcurrentQueries);
    mark("concurrencyGuardrail", succeeded(explain)
      && maxConcurrentQueries !== undefined
      && maxConcurrentQueries >= 1
      && concurrency.attempted
      && concurrency.denialCount > 0
      && concurrency.successful > 0 && concurrency.rpcFailures === 0, {
      httpStatus: explain.status,
      maxConcurrentQueries,
      ...concurrency,
      response: tail(explain.body)
    });

    const freshness = await rpc(init.sessionId, "tools/call", {
      name: "lucy_freshness",
      arguments: { connectionId, sourceName }
    });
    mark("freshness", succeeded(freshness) && resultContains(freshness.body, "metadata_only"), {
      httpStatus: freshness.status,
      response: tail(freshness.body)
    });

    const begin = await rpc(init.sessionId, "tools/call", {
      name: "lucy_begin_question",
      arguments: {
        intentSummary: "Lucy R1 contract smoke",
        question: "Validate R1 MCP contract",
        entities: [sourceName]
      }
    });
    mark("beginQuestion", succeeded(begin) && resultContains(begin.body, "turnId"), {
      httpStatus: begin.status,
      response: tail(begin.body)
    });

    const raw = await rpc(init.sessionId, "tools/call", {
      name: "lucy_query",
      arguments: {
        connectionId,
        query: `DROP TABLE ${sourceName}`
      }
    });
    const reason = denialReason(raw.body);
    mark("rawSqlRejected", rejected(raw) && RAW_SQL_DENIAL_REASON_PATTERN.test(String(reason ?? "")), {
      httpStatus: raw.status,
      deniedWithoutRows: rejected(raw),
      reason,
      response: tail(raw.body)
    });

    const invalidArgProbes = await runtimeArgumentValidationProbes(init.sessionId);
    const invalidArgsReason = invalidArgProbes.find((probe) => probe.tool === "lucy_query")?.reason;
    mark("runtimeArgumentValidation", invalidArgProbes.every((probe) => probe.passed), {
      reason: invalidArgsReason,
      probes: invalidArgProbes
    });

    const capped = await rpc(init.sessionId, "tools/call", {
      name: "lucy_query",
      arguments: {
        ...safeQueryArgs(),
        limit: 999999
      }
    });
    const effectiveLimit = findNumericField(capped.body, "effectiveLimit");
    const maxLimit = findNumericField(capped.body, "maxLimit");
    const defaultLimit = findNumericField(capped.body, "defaultLimit");
    const schemaQueryMaxLimit = byName.get("lucy_query")?.inputSchema?.properties?.limit?.maximum;
    const schemaExplainMaxLimit = byName.get("lucy_explain_query")?.inputSchema?.properties?.limit?.maximum;
    const expectedMaxOk = expectedMaxLimit === undefined
      || (maxLimit === expectedMaxLimit
        && effectiveLimit === expectedMaxLimit
        && schemaQueryMaxLimit === expectedMaxLimit
        && schemaExplainMaxLimit === expectedMaxLimit);
    const expectedDefaultOk = expectedDefaultLimit === undefined || defaultLimit === expectedDefaultLimit;
    let midTierProbe;
    let midTierOk = true;
    if (succeeded(capped) && typeof maxLimit === "number" && maxLimit > 1000) {
      const requestedMidLimit = Math.min(2500, maxLimit);
      const midResp = await rpc(init.sessionId, "tools/call", {
        name: "lucy_query",
        arguments: {
          ...safeQueryArgs(),
          limit: requestedMidLimit
        }
      });
      const midEffectiveLimit = findNumericField(midResp.body, "effectiveLimit");
      const midMaxLimit = findNumericField(midResp.body, "maxLimit");
      midTierOk = succeeded(midResp)
        && midEffectiveLimit === requestedMidLimit
        && midMaxLimit === maxLimit;
      midTierProbe = {
        requestedMidLimit,
        httpStatus: midResp.status,
        effectiveLimit: midEffectiveLimit,
        maxLimit: midMaxLimit,
        passed: midTierOk
      };
    }
    mark(
      "limitCapped",
      succeeded(capped)
        && effectiveLimit !== undefined
        && maxLimit !== undefined
        && effectiveLimit <= maxLimit
        && schemaQueryMaxLimit === maxLimit
        && schemaExplainMaxLimit === maxLimit
        && expectedMaxOk
        && expectedDefaultOk
        && midTierOk,
      {
        httpStatus: capped.status,
        defaultLimit,
        effectiveLimit,
        maxLimit,
        schemaQueryMaxLimit,
        schemaExplainMaxLimit,
        ...(expectedMaxLimit !== undefined ? { expectedMaxLimit } : {}),
        ...(expectedDefaultLimit !== undefined ? { expectedDefaultLimit } : {}),
        ...(midTierProbe ? { midTierProbe } : {}),
        response: tail(capped.body)
      }
    );

    const query = await rpc(init.sessionId, "tools/call", {
      name: "lucy_query",
      arguments: safeQueryArgs()
    });
    const queryLucyMeta = findLucyMeta(query.body);
    const queryProvenance = provenanceSummary(queryLucyMeta);
    mark("lucyMetadata", succeeded(query) && hasLucyR1Contract(queryLucyMeta) && hasResultSummary(queryLucyMeta) && hasProvenanceSummary(queryLucyMeta), {
      httpStatus: query.status,
      hasLucyMeta: Boolean(queryLucyMeta),
      contract: lucyContract(queryLucyMeta),
      hasLucyR1Contract: hasLucyR1Contract(queryLucyMeta),
      hasResultSummary: hasResultSummary(queryLucyMeta),
      ...queryProvenance,
      response: tail(query.body)
    });

    const canonicalOrder = [{ field: dimension ?? measure, direction: "desc" }];
    const normalizationProbe = await rpc(init.sessionId, "tools/call", {
      name: "lucy_query",
      arguments: {
        ...safeQueryArgs(),
        filters: "[]",
        orderBy: canonicalOrder
      }
    });
    const normalizationMeta = findLucyMeta(normalizationProbe.body);
    const normalizationProvenance = normalizationMeta?.provenance;
    const normalizedFilters = normalizationProvenance?.filters;
    const normalizedOrder = normalizationProvenance?.orderBy;
    mark(
      "queryArgumentNormalization",
      succeeded(normalizationProbe)
        && Array.isArray(normalizedFilters)
        && JSON.stringify(normalizedOrder) === JSON.stringify(canonicalOrder),
      {
        httpStatus: normalizationProbe.status,
        serializedFiltersRestored: Array.isArray(normalizedFilters),
        orderAliasCanonicalized: JSON.stringify(normalizedOrder) === JSON.stringify(canonicalOrder),
        response: tail(normalizationProbe.body)
      }
    );

    const readSource = await rpc(init.sessionId, "tools/call", {
      name: "lucy_read_source",
      arguments: { connectionId, sourceName }
    });
    const readSourceLucyMeta = findLucyMeta(readSource.body);
    mark("readSourceMetadata", succeeded(readSource) && hasLucyR1Contract(readSourceLucyMeta), {
      httpStatus: readSource.status,
      hasLucyMeta: Boolean(readSourceLucyMeta),
      contract: lucyContract(readSourceLucyMeta),
      hasLucyR1Contract: hasLucyR1Contract(readSourceLucyMeta),
      response: tail(readSource.body)
    });
  } catch (error) {
    evidence.fatalError = error instanceof Error ? error.message : String(error);
  }

  await mkdir(path.dirname(outFile), { recursive: true });
  await writeFile(outFile, `${JSON.stringify(evidence, null, 2)}\n`, "utf8");
  const failed = REQUIRED_CHECKS.filter((check) => evidence.checks[check] !== "pass");
  const summary = {
    ok: failed.length === 0,
    outFile,
    failed,
    checks: evidence.checks
  };
  console.log(JSON.stringify(summary, null, 2));
  process.exit(failed.length === 0 ? 0 : 1);
}

main();
