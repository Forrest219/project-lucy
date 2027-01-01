/**
 * REQ-0198 v1.7 — Token access protocol model & deployment gate.
 *
 * Canonical ordering: ["mcp"], ["data_api"], or ["mcp", "data_api"].
 * - Absent on legacy rows / omitted on issue defaults to ["mcp"] (never silently widens).
 * - Explicit arrays must be non-empty, duplicate-free, and contain only known protocols.
 * - Corrupted stored values fail closed (isolated & flagged, never defaulted to grant).
 * - Data API deployment requires explicit split + full WAL authority AND not explicitly disabled
 *   via `LUCY_DATA_API_ENABLED=0` (P3 operational kill-switch / disablement compensation).
 */

import { isLucySplitRuntimeEnabled } from "../runtime/split-runtime-gate.js";

export const TOKEN_PROTOCOLS = ["mcp", "data_api"] as const;
export type TokenProtocol = (typeof TOKEN_PROTOCOLS)[number];

export const DEFAULT_TOKEN_PROTOCOLS: readonly TokenProtocol[] = Object.freeze(["mcp"]);
export const DEFAULT_TOKEN_PROTOCOLS_JSON = '["mcp"]';

const KNOWN_PROTOCOLS = new Set<string>(TOKEN_PROTOCOLS);

export class TokenProtocolError extends Error {
  readonly code: "invalid_protocols" | "corrupted_protocols";

  constructor(code: "invalid_protocols" | "corrupted_protocols", message: string) {
    super(message);
    this.name = "TokenProtocolError";
    this.code = code;
  }
}

/**
 * Validate and canonicalize caller-supplied `protocols`.
 * Order is always normalized to `mcp` before `data_api`.
 */
export function normalizeTokenProtocols(
  input: unknown,
  options: { allowUndefined?: boolean } = {}
): readonly TokenProtocol[] {
  if (input === undefined) {
    if (options.allowUndefined) return DEFAULT_TOKEN_PROTOCOLS;
    throw new TokenProtocolError("invalid_protocols", "protocols must be a non-empty array");
  }
  if (!Array.isArray(input) || input.length === 0) {
    throw new TokenProtocolError("invalid_protocols", "protocols must be a non-empty array of 'mcp' | 'data_api'");
  }
  const seen = new Set<TokenProtocol>();
  for (const item of input) {
    if (typeof item !== "string" || !KNOWN_PROTOCOLS.has(item)) {
      throw new TokenProtocolError("invalid_protocols", `unknown token protocol: ${String(item)}`);
    }
    const proto = item as TokenProtocol;
    if (seen.has(proto)) {
      throw new TokenProtocolError("invalid_protocols", `duplicate token protocol: ${proto}`);
    }
    seen.add(proto);
  }
  const canonical: TokenProtocol[] = [];
  if (seen.has("mcp")) canonical.push("mcp");
  if (seen.has("data_api")) canonical.push("data_api");
  return canonical;
}

export function serializeTokenProtocols(protocols: readonly TokenProtocol[]): string {
  const canonical = normalizeTokenProtocols([...protocols]);
  return JSON.stringify(canonical);
}

export type ParsedStoredProtocols =
  | { readonly ok: true; readonly protocols: readonly TokenProtocol[] }
  | { readonly ok: false; readonly reason: string };

/**
 * Parse the WAL `tokens.protocols` column strictly.
 * Any missing, non-JSON, empty, duplicate, unknown, or misordered value fails closed
 * so corrupted rows are isolated rather than silently granted default access.
 */
export function parseStoredTokenProtocols(raw: unknown): ParsedStoredProtocols {
  if (typeof raw !== "string" || raw.trim().length === 0) {
    return { ok: false, reason: "protocols_missing_or_empty" };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, reason: "protocols_invalid_json" };
  }
  try {
    const canonical = normalizeTokenProtocols(parsed, { allowUndefined: false });
    return { ok: true, protocols: canonical };
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : "protocols_corrupted" };
  }
}

export function protocolsInclude(protocols: readonly TokenProtocol[] | undefined, target: TokenProtocol): boolean {
  const list = protocols ?? DEFAULT_TOKEN_PROTOCOLS;
  return list.includes(target);
}

export type DataApiDeploymentStatus =
  | { readonly enabled: true; readonly reason: "enabled" }
  | {
      readonly enabled: false;
      readonly reason:
        | "disabled_by_operator"
        | "split_runtime_disabled"
        | "wal_read_disabled"
        | "wal_write_disabled";
      readonly message: string;
    };

/**
 * Spec §5 Deployment Boundary:
 * Phase 1 Data API is ONLY enabled when explicit `split + full WAL` is active
 * (`LUCY_SPLIT_READONLY_TEST=1` + split runtime + `LUCY_SPLIT_WAL_READONLY_TEST=1`
 * + `LUCY_SPLIT_WAL_WRITE_TEST=1`) AND not explicitly disabled by operator kill-switch
 * (`LUCY_DATA_API_ENABLED=0`).
 */
export function evaluateDataApiDeploymentStatus(
  env: NodeJS.ProcessEnv = process.env
): DataApiDeploymentStatus {
  const explicitToggle = env.LUCY_DATA_API_ENABLED?.trim();
  if (explicitToggle === "0" || explicitToggle?.toLowerCase() === "false") {
    return {
      enabled: false,
      reason: "disabled_by_operator",
      message: "语义数据 API 已由运维显式停用（LUCY_DATA_API_ENABLED=0），原 MCP 凭据与问数不受影响。"
    };
  }
  if (!isLucySplitRuntimeEnabled(env)) {
    return {
      enabled: false,
      reason: "split_runtime_disabled",
      message: "当前部署未启用独立数据面（split）与完整 WAL 权威模式，语义数据 API 未开放。"
    };
  }
  if (env.LUCY_SPLIT_WAL_READONLY_TEST?.trim() !== "1") {
    return {
      enabled: false,
      reason: "wal_read_disabled",
      message: "当前部署未启用 WAL 权威读模式，语义数据 API 未开放。"
    };
  }
  if (env.LUCY_SPLIT_WAL_WRITE_TEST?.trim() !== "1") {
    return {
      enabled: false,
      reason: "wal_write_disabled",
      message: "当前部署未启用完整 WAL 权威写模式，语义数据 API 未开放。"
    };
  }
  return { enabled: true, reason: "enabled" };
}

export function isDataApiDeploymentEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return evaluateDataApiDeploymentStatus(env).enabled;
}
