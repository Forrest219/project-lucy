/**
 * REQ-0378 F05 / S5 — export snapshot binding helpers.
 *
 * Filtered CSV exports must reuse the original list snapshot (canonical
 * filters, frozen time window and watermark bounds) and every continuation
 * page must stay bound to the viewer identity + permission version + tool
 * mode / input / mapping version / other filters. Misuse is rejected instead
 * of silently widening the export.
 */
import { createHash } from "node:crypto";
import { TRACE_ERROR_CODES } from "../../src/lib/audit-inquiry-trace-contract.js";
import { MCP_TOOL_MAPPING_VERSION, type ToolSearchMode } from "../mcp/tool-name-projection.js";
import {
  buildToolQueryMeta,
  parseToolModeQuery,
  type ParsedToolModeQuery
} from "./audit-tool-filter-sql.js";
import {
  signTraceExportEnvelope,
  verifyTraceExportEnvelope
} from "./audit-inquiry-trace-read.js";

export type ToolEchoBinding = {
  /** Null when only `channel` was requested without a tool filter. */
  mode: ToolSearchMode | null;
  input: string;
  mappingVersion: string;
  channelScope: "mcp" | "all" | null;
};

export function toolEchoBinding(parsed: ParsedToolModeQuery): ToolEchoBinding | null {
  if (!parsed.ok) return null;
  const meta = buildToolQueryMeta(
    parsed.active ? parsed.resolved : null,
    parsed.active ? parsed.explicitMode : false,
    parsed.channel
  );
  if (parsed.active) {
    if (!meta.mode) return null;
    return {
      mode: meta.mode,
      input: meta.input ?? parsed.input,
      mappingVersion: meta.mappingVersion,
      channelScope: meta.channelScope
    };
  }
  // No tool filter: only an explicit channel narrowing needs an echo.
  if (parsed.channel === null) return null;
  return {
    mode: null,
    input: "",
    mappingVersion: meta.mappingVersion,
    channelScope: meta.channelScope
  };
}

export function toolEchoBindingFromFilters(filters: Record<string, unknown>): ToolEchoBinding | null {
  const parsed = parseToolModeQuery(
    filters.tool,
    filters.toolMode,
    filters.includeAuthFailures,
    filters.channel
  );
  return toolEchoBinding(parsed);
}

function encodeHeaderInput(input: string): string {
  try {
    return encodeURIComponent(input);
  } catch {
    return "";
  }
}

/**
 * Neutral `X-MCP-Tool-*` echo headers. Frontends verify these before treating a
 * download as the current filtered result (R2-04).
 */
export function toolEchoHeaders(binding: ToolEchoBinding | null): Record<string, string> {
  if (!binding) return {};
  const headers: Record<string, string> = {
    "X-MCP-Tool-Mapping-Version": binding.mappingVersion,
    "X-MCP-Tool-Channel": binding.channelScope ?? "all"
  };
  if (binding.mode !== null) {
    headers["X-MCP-Tool-Mode"] = binding.mode;
    headers["X-MCP-Tool-Input"] = encodeHeaderInput(binding.input);
  }
  return headers;
}

export function applyToolEchoHeaders(
  reply: { header: (name: string, value: string) => unknown },
  parsed: ParsedToolModeQuery
): void {
  const headers = toolEchoHeaders(toolEchoBinding(parsed));
  for (const [key, value] of Object.entries(headers)) reply.header(key, value);
}

export function applyToolEchoHeadersFromBinding(
  reply: { header: (name: string, value: string) => unknown },
  binding: ToolEchoBinding | null
): void {
  const headers = toolEchoHeaders(binding);
  for (const [key, value] of Object.entries(headers)) reply.header(key, value);
}

export function stableExportStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableExportStringify(item)).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((key) => obj[key] !== undefined)
    .sort();
  return `{${keys
    .map((key) => `${JSON.stringify(key)}:${stableExportStringify(obj[key])}`)
    .join(",")}}`;
}

export function exportFilterHash(view: "calls" | "turns", filters: Record<string, unknown>): string {
  return createHash("sha256")
    .update(
      stableExportStringify({
        view,
        filters,
        toolMappingVersion: MCP_TOOL_MAPPING_VERSION
      })
    )
    .digest("hex");
}

export type BoundExportCursorPayload = {
  v: 1;
  view: "calls" | "turns";
  pos: { ts: string; id: number };
  subjectHash: string;
  filterHash: string;
  mappingVersion: string;
  tool: ToolEchoBinding | null;
  membershipGeneration: number;
  maxAccessLogId: number;
  asOf: string;
  filters: Record<string, unknown>;
};

const BOUND_CURSOR_PREFIX = "eur1.";

export function encodeBoundExportCursor(payload: BoundExportCursorPayload): string {
  return signTraceExportEnvelope(payload);
}

export function isBoundExportCursor(raw: string | undefined): boolean {
  return typeof raw === "string" && raw.startsWith(BOUND_CURSOR_PREFIX);
}

export function decodeBoundExportCursor(raw: string | undefined): BoundExportCursorPayload | null {
  if (!raw || !isBoundExportCursor(raw)) return null;
  const verified = verifyTraceExportEnvelope(raw);
  if (!verified.ok) return null;
  const p = verified.payload as Partial<BoundExportCursorPayload>;
  if (p.v !== 1) return null;
  if (p.view !== "calls" && p.view !== "turns") return null;
  if (!p.pos || typeof p.pos.ts !== "string" || !Number.isInteger(p.pos.id)) return null;
  if (typeof p.subjectHash !== "string" || typeof p.filterHash !== "string") return null;
  if (typeof p.mappingVersion !== "string") return null;
  if (!Number.isInteger(p.membershipGeneration) || !Number.isInteger(p.maxAccessLogId)) return null;
  if (typeof p.asOf !== "string") return null;
  if (!p.filters || typeof p.filters !== "object") return null;
  return p as BoundExportCursorPayload;
}

export type ExportBindingError = {
  status: number;
  code: string;
};

function toolBindingsEqual(a: ToolEchoBinding | null, b: ToolEchoBinding | null): boolean {
  if (a === null || b === null) return a === b;
  return (
    a.mode === b.mode &&
    a.input === b.input &&
    a.mappingVersion === b.mappingVersion &&
    a.channelScope === b.channelScope
  );
}

/**
 * Verify a bound continuation cursor against the current viewer and request.
 * Order matters: identity first (403), then permission version (409), then
 * mode/input/mapping/filter mismatch (400).
 */
export function verifyBoundExportCursor(args: {
  cursor: BoundExportCursorPayload;
  view: "calls" | "turns";
  subjectHash: string;
  currentMembershipGeneration: number;
  currentFilterHash: string | null;
  currentTool: ToolEchoBinding | null;
}): ExportBindingError | null {
  if (args.cursor.view !== args.view) {
    return { status: 400, code: TRACE_ERROR_CODES.TOKEN_INVALID };
  }
  if (args.cursor.subjectHash !== args.subjectHash) {
    return { status: 403, code: TRACE_ERROR_CODES.TOKEN_SUBJECT_MISMATCH };
  }
  if (args.cursor.membershipGeneration !== args.currentMembershipGeneration) {
    return { status: 409, code: TRACE_ERROR_CODES.VIEW_INVALIDATED };
  }
  if (args.cursor.mappingVersion !== MCP_TOOL_MAPPING_VERSION) {
    return { status: 400, code: TRACE_ERROR_CODES.TOKEN_INVALID };
  }
  if (!toolBindingsEqual(args.cursor.tool, args.currentTool)) {
    return { status: 400, code: TRACE_ERROR_CODES.TOKEN_INVALID };
  }
  if (args.currentFilterHash !== null && args.cursor.filterHash !== args.currentFilterHash) {
    return { status: 400, code: TRACE_ERROR_CODES.TOKEN_INVALID };
  }
  return null;
}
