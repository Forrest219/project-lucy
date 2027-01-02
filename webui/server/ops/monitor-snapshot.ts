/**
 * REQ-0397 — HMAC-signed call-monitor snapshot references (main process only).
 *
 * The signing secret is per-process random; a restarted process rejects all
 * previously issued references. Do not import this module from read workers.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import {
  traceSubjectHashOf,
  type TraceObserverBinding
} from "../admin/audit-observer-binding.js";
import type { MonitorSnapshotSelection, MonitorToolMode } from "./monitor-snapshot-core.js";

export const MONITOR_SNAPSHOT_TTL_MS = 120_000;
export const MONITOR_SNAPSHOT_PREFIX = "ms1.";
const MONITOR_SNAPSHOT_MAX_BYTES = 4_096;
const SECRET = randomBytes(32);

export type MonitorSnapshotPayload = {
  v: 1;
  kind: "call-monitor-tool";
  since: string;
  until: string;
  maxAccessLogId: number;
  tool: string;
  toolMode: MonitorToolMode;
  capabilityId: string | null;
  channel: "mcp";
  usage: "default_usage";
  count: number;
  setDigest: string;
  sh: string;
  mg: number;
  iat: string;
  exp: number;
};

const OPEN_DEFAULT_OBSERVER: TraceObserverBinding = {
  accountUid: null,
  role: "owner",
  authMode: "open",
  actorId: "local-admin"
};

function signPayload(b64: string): string {
  return createHmac("sha256", SECRET).update(b64).digest("base64url");
}

export function signMonitorSnapshotRef(input: {
  selection: MonitorSnapshotSelection;
  observer?: TraceObserverBinding | null;
  membershipGeneration: number;
  nowMs?: number;
}): string {
  const nowMs = input.nowMs ?? Date.now();
  const payload: MonitorSnapshotPayload = {
    v: 1,
    kind: "call-monitor-tool",
    since: input.selection.since,
    until: input.selection.until,
    maxAccessLogId: input.selection.maxAccessLogId,
    tool: input.selection.tool,
    toolMode: input.selection.toolMode,
    capabilityId: input.selection.capabilityId,
    channel: "mcp",
    usage: "default_usage",
    count: input.selection.count,
    setDigest: input.selection.setDigest,
    sh: traceSubjectHashOf(input.observer ?? OPEN_DEFAULT_OBSERVER),
    mg: input.membershipGeneration,
    iat: new Date(nowMs).toISOString(),
    exp: nowMs + MONITOR_SNAPSHOT_TTL_MS
  };
  const b64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  return `${MONITOR_SNAPSHOT_PREFIX}${b64}.${signPayload(b64)}`;
}

export type VerifyMonitorSnapshotResult =
  | { ok: true; payload: MonitorSnapshotPayload }
  | { ok: false; reason: "invalid" | "expired" };

export function verifyMonitorSnapshotRef(raw: unknown): VerifyMonitorSnapshotResult {
  if (typeof raw !== "string" || raw.length === 0) return { ok: false, reason: "invalid" };
  if (Buffer.byteLength(raw, "utf8") > MONITOR_SNAPSHOT_MAX_BYTES || /[^\x20-\x7e]/.test(raw)) {
    return { ok: false, reason: "invalid" };
  }
  if (!raw.startsWith(MONITOR_SNAPSHOT_PREFIX)) return { ok: false, reason: "invalid" };
  const body = raw.slice(MONITOR_SNAPSHOT_PREFIX.length);
  const sep = body.lastIndexOf(".");
  if (sep <= 0 || sep === body.length - 1) return { ok: false, reason: "invalid" };
  const b64 = body.slice(0, sep);
  const signature = body.slice(sep + 1);
  const expected = signPayload(b64);
  if (signature.length !== expected.length) return { ok: false, reason: "invalid" };
  try {
    const a = Buffer.from(signature, "utf8");
    const b = Buffer.from(expected, "utf8");
    if (a.length !== b.length || !timingSafeEqual(a, b)) return { ok: false, reason: "invalid" };
  } catch {
    return { ok: false, reason: "invalid" };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(b64, "base64url").toString("utf8"));
  } catch {
    return { ok: false, reason: "invalid" };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, reason: "invalid" };
  }
  const p = parsed as Partial<MonitorSnapshotPayload>;
  const valid =
    p.v === 1 &&
    p.kind === "call-monitor-tool" &&
    typeof p.since === "string" &&
    typeof p.until === "string" &&
    Number.isSafeInteger(p.maxAccessLogId) &&
    (p.maxAccessLogId as number) >= 0 &&
    typeof p.tool === "string" &&
    p.tool.length > 0 &&
    (p.toolMode === "capability" || p.toolMode === "record") &&
    (p.capabilityId === null || typeof p.capabilityId === "string") &&
    p.channel === "mcp" &&
    p.usage === "default_usage" &&
    Number.isSafeInteger(p.count) &&
    (p.count as number) >= 0 &&
    typeof p.setDigest === "string" &&
    /^[0-9a-f]{64}$/.test(p.setDigest) &&
    typeof p.sh === "string" &&
    Number.isSafeInteger(p.mg) &&
    typeof p.iat === "string" &&
    typeof p.exp === "number";
  if (!valid) return { ok: false, reason: "invalid" };
  if (Date.now() > (p.exp as number)) return { ok: false, reason: "expired" };
  return { ok: true, payload: p as MonitorSnapshotPayload };
}

export function monitorSnapshotSelectionOf(payload: MonitorSnapshotPayload): MonitorSnapshotSelection {
  return {
    tool: payload.tool,
    toolMode: payload.toolMode,
    capabilityId: payload.capabilityId,
    since: payload.since,
    until: payload.until,
    maxAccessLogId: payload.maxAccessLogId,
    membershipGeneration: payload.mg,
    count: payload.count,
    setDigest: payload.setDigest
  };
}
