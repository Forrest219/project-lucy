/**
 * REQ-0378 S5 — contract for MCP tool filter request validation, list echo
 * verification and filtered CSV export header checks.
 *
 * Kept separate from `mcpToolNames.ts` because this module checks *response
 * evidence* for one specific request round; it never holds an alias dictionary.
 */
import { isToolSearchMode } from "./mcpToolNames";
import type { ToolQueryMeta, ToolSearchMode } from "./types";

export const TOOL_CHANNEL_VALUES = ["mcp", "all"] as const;
export type ToolChannelScope = (typeof TOOL_CHANNEL_VALUES)[number];

export type ToolFilterIssueCode =
  | "duplicate_tool"
  | "duplicate_tool_mode"
  | "duplicate_channel"
  | "tool_mode_without_tool"
  | "invalid_tool_mode"
  | "invalid_channel"
  | "channel_conflict";

export type ToolFilterIssue = {
  code: ToolFilterIssueCode;
  message: string;
};

function issue(code: ToolFilterIssueCode, message: string): ToolFilterIssue {
  return { code, message };
}

export function isToolChannelScope(value: unknown): value is ToolChannelScope {
  return typeof value === "string" && (TOOL_CHANNEL_VALUES as readonly string[]).includes(value);
}

/**
 * Expected `channelScope` for a tool search mode.
 * `capability` / `request` are MCP-only; `record` defaults to `all` and only
 * narrows when an explicit valid channel is supplied. `null` means invalid or
 * conflicting (e.g. capability + channel=all).
 */
export function expectedToolChannelScope(
  mode: ToolSearchMode,
  channel?: string | null
): ToolChannelScope | null {
  const raw = (channel ?? "").trim();
  if (!raw) return mode === "record" ? "all" : "mcp";
  if (!isToolChannelScope(raw)) return null;
  if (mode !== "record" && raw === "all") return null;
  return raw;
}

/**
 * Validate the tool filter query params carried by a URL before any list read.
 * Rejects duplicates, missing tool, illegal mode and channel conflicts instead
 * of silently widening the query.
 */
export function inspectToolFilterSearchParams(sp: URLSearchParams): ToolFilterIssue | null {
  if (sp.getAll("tool").length > 1) {
    return issue("duplicate_tool", "工具筛选参数重复，请只保留一个工具输入。");
  }
  if (sp.getAll("toolMode").length > 1) {
    return issue("duplicate_tool_mode", "工具匹配方式重复，请只保留一种模式。");
  }
  if (sp.getAll("channel").length > 1) {
    return issue("duplicate_channel", "通道范围重复，请只保留一个通道。");
  }

  const rawTool = sp.get("tool") ?? "";
  const rawToolMode = sp.get("toolMode") ?? "";
  const rawChannel = (sp.get("channel") ?? "").trim();
  const trimmedTool = rawTool.trim();

  if (!trimmedTool) {
    if (rawToolMode) {
      return issue("tool_mode_without_tool", "指定工具匹配方式时必须同时提供工具输入。");
    }
  } else if (rawToolMode) {
    if (!isToolSearchMode(rawToolMode)) {
      return issue("invalid_tool_mode", "工具匹配方式无效，仅支持按能力、按实际请求名或按记录值。");
    }
    if (rawChannel) {
      if (!isToolChannelScope(rawChannel)) {
        return issue("invalid_channel", "通道范围无效，仅支持 mcp 或 all。");
      }
      if (rawToolMode !== "record" && rawChannel === "all") {
        return issue("channel_conflict", "当前工具匹配方式只支持 MCP 通道，不能同时指定 all 通道。");
      }
    }
  } else if (rawChannel && !isToolChannelScope(rawChannel)) {
    return issue("invalid_channel", "通道范围无效，仅支持 mcp 或 all。");
  }
  return null;
}

export type ToolEchoRequest = {
  /** Explicit `toolMode` value sent with the request; empty = legacy semantics. */
  toolMode: string;
  /** Raw tool input sent with the request. */
  tool: string;
  /** Explicit channel parameter sent with the request, if any. */
  channel?: string;
};

export type ToolEchoMismatch = {
  code:
    | "invalid_tool_mode"
    | "tool_mode_without_tool"
    | "invalid_channel"
    | "channel_conflict"
    | "missing_echo"
    | "mode_mismatch"
    | "input_mismatch"
    | "channel_mismatch"
    | "mapping_mismatch";
  message: string;
};

export type ToolEchoData = {
  toolQueryMeta?: ToolQueryMeta;
  supportedToolModes?: readonly string[];
  mappingVersion?: string;
};

function mismatch(code: ToolEchoMismatch["code"], message: string): ToolEchoMismatch {
  return { code, message };
}

/**
 * Verify that a list response echoes the exact tool mode / input / channel /
 * mapping version requested. Only explicit-mode requests require this echo;
 * legacy `?tool=` bookmarks keep their original semantics.
 */
export function validateToolModeEcho(
  data: ToolEchoData | undefined,
  request: ToolEchoRequest
): ToolEchoMismatch | null {
  const requestedMode = request.toolMode;
  if (!requestedMode) return null;
  if (!isToolSearchMode(requestedMode)) {
    return mismatch("invalid_tool_mode", "工具匹配方式无效。");
  }
  const input = request.tool.trim();
  if (!input) {
    return mismatch("tool_mode_without_tool", "指定工具匹配方式时缺少工具输入。");
  }
  const rawChannel = (request.channel ?? "").trim();
  if (rawChannel && !isToolChannelScope(rawChannel)) {
    return mismatch("invalid_channel", "通道范围无效。");
  }
  if (requestedMode !== "record" && rawChannel === "all") {
    return mismatch("channel_conflict", "工具匹配方式与显式通道冲突。");
  }
  const expectedChannel = expectedToolChannelScope(requestedMode, rawChannel);
  if (!expectedChannel) {
    return mismatch("channel_conflict", "工具匹配方式与显式通道冲突。");
  }
  if (!data) {
    return mismatch("missing_echo", "服务端未返回工具筛选回显。");
  }
  const meta = data.toolQueryMeta;
  if (!meta) {
    return mismatch("missing_echo", "服务端未返回工具筛选回显。");
  }
  if (meta.mode !== requestedMode || meta.explicitMode !== true) {
    return mismatch("mode_mismatch", "服务端回显的工具匹配方式与请求不一致。");
  }
  if ((meta.input ?? "").trim() !== input) {
    return mismatch("input_mismatch", "服务端回显的工具输入与请求不一致。");
  }
  if (meta.channelScope !== expectedChannel) {
    return mismatch("channel_mismatch", "服务端回显的通道范围与请求不一致。");
  }
  const metaVersion =
    typeof meta.mappingVersion === "string" && meta.mappingVersion.trim()
      ? meta.mappingVersion.trim()
      : "";
  if (!metaVersion) {
    return mismatch("mapping_mismatch", "服务端未回显工具映射版本。");
  }
  const responseVersion =
    typeof data.mappingVersion === "string" && data.mappingVersion.trim()
      ? data.mappingVersion.trim()
      : "";
  if (!responseVersion) {
    return mismatch("mapping_mismatch", "服务端未声明工具映射版本。");
  }
  if (responseVersion !== metaVersion) {
    return mismatch("mapping_mismatch", "工具映射版本回显不一致。");
  }
  if (meta.mapped && (!meta.capabilityId || !meta.canonicalName)) {
    return mismatch("mapping_mismatch", "工具映射结果缺少稳定能力身份。");
  }
  const supported = data.supportedToolModes ?? meta.supportedToolModes;
  if (!Array.isArray(supported) || !supported.includes(requestedMode)) {
    return mismatch("mode_mismatch", "服务端未声明支持当前工具匹配方式。");
  }
  return null;
}

export type ToolEchoAnnotated = {
  __toolEchoMismatch?: ToolEchoMismatch | null;
};

/** Attach validation result to the response it belongs to (never to live URL). */
export function annotateToolEcho<T extends object>(
  data: T,
  request: ToolEchoRequest
): T & ToolEchoAnnotated {
  return { ...data, __toolEchoMismatch: validateToolModeEcho(data as ToolEchoData, request) };
}

export type ExpectedToolExportContract = {
  mode: ToolSearchMode;
  input: string;
  channel: ToolChannelScope;
  mappingVersion: string;
};

export type ToolExportHeaders = {
  toolMode: string | null;
  toolMappingVersion: string | null;
  toolChannel: string | null;
  toolInput: string | null;
};

/**
 * Validate filtered CSV response headers against the list snapshot contract.
 * Returns null when the response is safe to hand to the browser, otherwise a
 * human-readable refusal message (the download must not happen).
 */
export function validateToolExportHeaders(
  headers: ToolExportHeaders | null | undefined,
  expected: ExpectedToolExportContract
): string | null {
  if (!headers) {
    return "导出响应缺少 X-MCP-Tool-* 校验头，已拒绝下载";
  }
  if (headers.toolMode !== expected.mode) {
    return "导出响应工具模式与当前筛选不一致，已拒绝下载";
  }
  if (
    !headers.toolMappingVersion
    || headers.toolMappingVersion !== expected.mappingVersion
  ) {
    return "导出响应映射版本与列表快照不一致，已拒绝下载";
  }
  if (!headers.toolChannel || headers.toolChannel !== expected.channel) {
    return "导出响应通道范围与当前筛选不一致，已拒绝下载";
  }
  if (headers.toolInput === null || headers.toolInput !== encodeURIComponent(expected.input)) {
    return "导出响应工具输入与当前筛选不一致，已拒绝下载";
  }
  return null;
}
