import type { IncomingMessage, ServerResponse } from "node:http";
import { formatIdentityCompilerReason, resolveAdmissionSubject, type AdmissionSubject } from "./acl.js";
import { writeAuthFailureLog, type IngressRefusalReason, type writeLog } from "./audit.js";
import { identifyRequestDetailed, type IdentifyBearer, type Identity } from "./identity.js";
import { protocolsInclude } from "../access-store/token-protocols.js";
import { extractRequestClientMeta } from "./request-client-meta.js";
import {
  stringifyInquiryResponse,
  type InquiryFailureCategory,
  type InquiryFeedbackContext
} from "./inquiry-feedback.js";
/**
 * T04-1 / Spec §3.3 — the single MCP admission gate.
 *
 * Every request that reaches the proxy is shaped, origin-checked and
 * authenticated here before any handler reads content or forwards upstream:
 * path/method allowlist → Origin → Bearer (revoked / expired) → Agent enabled →
 * role resolution → single JSON-RPC envelope.
 * Spec 175 removes the deployment-license step.
 * A request that fails any step is answered here and is never forwarded, so
 * the internal upstream Token cannot be attached to an unvetted request.
 *
 * Session ownership (T04-2) and the revocation send barrier (T04-3) are out of
 * scope; `sessionId` is only used for client-name attribution, never as auth.
 */

export const MCP_UPSTREAM_PATH = "/mcp";
const MCP_PATH = "/mcp";
const SKILLS_PATH = "/mcp/skills";
const MCP_METHODS: ReadonlySet<string> = new Set(["POST", "GET", "DELETE"]);
const ALLOW_HEADER = "POST, GET, DELETE";

/**
 * JSON-RPC methods the gateway knows how to authorize or hand to the upstream.
 *
 * Spec 189 — exported read-only so the usage-classification coverage test can
 * prove that every admitted method has exactly one usage classification.
 * The admission set is **not** the protocol set: `tools/call`, `resources/read`
 * and `prompts/get` are admitted *and* business.
 */
export const ALLOWED_RPC_METHODS: ReadonlySet<string> = new Set([
  "initialize",
  "ping",
  "notifications/initialized",
  "notifications/cancelled",
  "tools/list",
  "tools/call",
  "resources/list",
  "resources/templates/list",
  "resources/read",
  "prompts/list",
  "prompts/get"
]);

export type McpRoute = "mcp" | "skills";

export type AdmissionAuditEntry = Parameters<typeof writeLog>[0];

/** Audit hooks owned by the proxy; injected so admission does not import it. */
export interface AdmissionAudit {
  record(entry: AdmissionAuditEntry): void;
  meta(
    identity: Identity,
    decisionReason: string,
    extra?: { compilerReason?: string }
  ): Promise<Partial<AdmissionAuditEntry>>;
  correlation(headers: IncomingMessage["headers"]): Partial<AdmissionAuditEntry>;
}

export type AdmittedRequest = {
  ok: true;
  route: McpRoute;
  identity: Identity;
  /** Role Set and legacy direct-allow facts for T05's context gate. */
  subject: AdmissionSubject;
  /** Raw request body (empty for GET/DELETE). */
  body: Buffer;
  /** REQ-0219 D1 — allocated ingress identity carried into the projection row. */
  ingress?: AdmissionIngress;
};

export type AdmissionOutcome = AdmittedRequest | { ok: false; disconnected?: { identity: Identity; body?: Buffer } };

export type AdmissionIngress = {
  operationId: string;
  ingressEventId?: string;
  endpointId?: string;
  attemptId?: string;
};

export type AdmissionOptions = {
  skillsPassthroughEnabled: boolean;
  identifyBearer?: IdentifyBearer;
  readBody: (req: IncomingMessage) => Promise<Buffer>;
  /** REQ-0219 D1 — operation ID allocated before admission; never invented here. */
  ingress?: AdmissionIngress;
  /**
   * Lucy v0.25 / L25-09 S02 / B6 / B22 —— **入口持久化屏障**回调。
   *
   * 在 Bearer 认证通过之后、角色解析（授权）与信封校验**之前**调用一次。
   * 回调负责把 `received` 事件写入 canonical ledger：
   *   - 成功 → 继续后续流程（信封校验 → 授权 / 预算 → `request_admitted` → 分派）；
   *   - 失败 → 准入整体失败，回答 503 `AUDIT_UNAVAILABLE`，**不分派、不缓冲**（U3）。
   *
   * 未提供该回调时行为与历史一致（无 `received` 事件）；生产代理必须提供。
   */
  onReceived?: (input: {
    identity: Identity;
    sessionId?: string;
  }) => Promise<{ ok: true } | { ok: false; reason: string }>;
};

function headerValue(value: string | string[] | undefined): string | undefined {
  if (!value) return undefined;
  return Array.isArray(value) ? value[0] : value;
}

function classifyRoute(req: IncomingMessage): { route: McpRoute | null; pathKnown: boolean } {
  const pathname = (req.url ?? "").split("?")[0];
  if (pathname === MCP_PATH || pathname === `${MCP_PATH}/`) return { route: "mcp", pathKnown: true };
  if (pathname === SKILLS_PATH || pathname === `${SKILLS_PATH}/`) return { route: "skills", pathKnown: true };
  return { route: null, pathKnown: false };
}

/**
 * REQ-0259 —— 失败信封序列化。
 *
 * 失败体统一经 `stringifyInquiryResponse` 投影：固定中文原因／影响／下一步进 `feedback`，
 * 人类可见文本（`error` / `error.message`）换成同一份中文。
 * **只投影失败体**：成功路径不经过这里（本文件只写失败体）。
 *
 * 非 RPC 失败体的 `detail` 是既有**机器码槽位**（客户端据此判定失败类型），
 * 反馈模块只改写人类可见文本，因此投影后把机器码原样补回，既有契约不变。
 */
function stringifyFailure(payload: unknown, feedback: InquiryFeedbackContext): string {
  const text = stringifyInquiryResponse(payload, feedback);
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return text;
  const detail = (payload as { detail?: unknown }).detail;
  if (typeof detail !== "string") return text;
  try {
    const projected = JSON.parse(text) as Record<string, unknown>;
    projected.detail = detail;
    return JSON.stringify(projected);
  } catch {
    return text;
  }
}

function writeJson(
  res: ServerResponse,
  status: number,
  payload: unknown,
  extra: Record<string, string> = {},
  feedback?: InquiryFeedbackContext
): number {
  const body = feedback ? stringifyFailure(payload, feedback) : JSON.stringify(payload);
  const bytes = Buffer.byteLength(body, "utf8");
  res.writeHead(status, { "content-type": "application/json", "content-length": bytes, ...extra });
  res.end(body);
  return bytes;
}

/**
 * JSON-RPC 错误信封。`reason` 是**生产者自产的安全机器码**（已知公开码），
 * 放进 `error.data.reason` 后由反馈模块白名单保留；表外码自动丢弃，
 * 因此不会把角色 ID／诊断后缀带进公开回包。
 */
function rpcError(
  id: string | number | null,
  code: number,
  message: string,
  reason?: string
) {
  const error: { code: number; message: string; data?: { reason: string } } = { code, message };
  if (reason) error.data = { reason };
  return { jsonrpc: "2.0", id, error };
}

function originAllowed(req: IncomingMessage): boolean {
  const raw = req.headers.origin;
  if (raw === undefined) return true; // native MCP clients send no Origin; they still authenticate
  if (Array.isArray(raw)) return false;
  const origin = raw.trim();
  if (!origin || origin === "null") return false;
  const configured = (process.env.LUCY_MCP_ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
  if (configured.includes(origin.toLowerCase())) return true;
  const host = headerValue(req.headers.host)?.trim().toLowerCase();
  if (!host) return false;
  try {
    return new URL(origin).host.toLowerCase() === host;
  } catch {
    return false;
  }
}

function recordAuthFailure(req: IncomingMessage, result: Awaited<ReturnType<typeof identifyRequestDetailed>>): void {
  if (result.ok) return;
  const network = extractRequestClientMeta(req);
  void writeAuthFailureLog({
    ts: new Date().toISOString(),
    reason: result.reason,
    clientIp: network.clientIp,
    userAgent: network.userAgent,
    tokenHashPrefix: result.tokenHashPrefix,
    userId: result.userId,
    tokenLabel: result.tokenLabel
  }).catch((error) => {
    console.error("[lucy-proxy] failed to write auth_failure_log", error);
  });
}

/**
 * Lucy v0.25 / L25-09 B22 (D2) — record a request that was refused BEFORE the
 * identity could be established (unknown route, unsupported HTTP method,
 * disallowed Origin).
 *
 * These refusals never reach the canonical ledger, so without this record they
 * would be invisible to the ingress-coverage denominator: the view would claim
 * the ingress recorded every request while these were dropped. They are
 * evidence of an ingress attempt, not of an execution.
 */
function recordIngressRefusal(req: IncomingMessage, reason: IngressRefusalReason): void {
  const network = extractRequestClientMeta(req);
  void writeAuthFailureLog({
    ts: new Date().toISOString(),
    reason,
    clientIp: network.clientIp,
    userAgent: network.userAgent
  }).catch((error) => {
    console.error("[lucy-proxy] failed to write ingress refusal record", error);
  });
}

/**
 * REQ-0219 D1 — a refusal answered before the response gate still gets exactly
 * one call-log projection row carrying the allocated operation ID.
 */
function recordDirectWrite(
  audit: AdmissionAudit,
  req: IncomingMessage,
  responseBytes: number,
  input: {
    ingress?: AdmissionIngress;
    userId: string;
    client?: string;
    tool: string;
    outcome: "denied" | "error";
    errorDetail: string;
    requestId?: string | number;
  }
): void {
  if (!input.ingress) return;
  const network = extractRequestClientMeta(req);
  audit.record({
    ts: new Date().toISOString(),
    userId: input.userId,
    client: input.client,
    tool: input.tool,
    outcome: input.outcome,
    errorDetail: input.errorDetail,
    durationMs: 0,
    responseBytes,
    requestId: input.requestId ?? "",
    operationId: input.ingress.operationId,
    ingressEventId: input.ingress.ingressEventId,
    endpointId: input.ingress.endpointId,
    attemptId: input.ingress.attemptId,
    ingressKind: "admission_reject",
    directWrite: true,
    clientIp: network.clientIp,
    clientForwardedFor: network.clientForwardedFor,
    userAgent: network.userAgent,
    ...(network.deviceName ? { deviceName: network.deviceName } : {})
  });
}

type Peeked = { rpcId: string | number | null; method?: string; toolName?: string };

/** Best-effort id/method for denial responses and audit; never used for authorization. */
function peekEnvelope(body: Buffer): Peeked {
  const peeked: Peeked = { rpcId: null };
  if (body.byteLength === 0) return peeked;
  try {
    const parsed = JSON.parse(body.toString()) as { id?: unknown; method?: unknown; params?: { name?: unknown } };
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return peeked;
    if (typeof parsed.id === "string" || typeof parsed.id === "number") peeked.rpcId = parsed.id;
    if (typeof parsed.method === "string") {
      peeked.method = parsed.method;
      if (parsed.method === "tools/call" && typeof parsed.params?.name === "string") peeked.toolName = parsed.params.name;
    }
  } catch {
    // malformed JSON is reported by validateEnvelope after the identity checks
  }
  return peeked;
}

type EnvelopeCheck =
  | { ok: true; method: string }
  | { ok: false; status: number; code: number; message: string; detail: string; category?: InquiryFailureCategory };

/** Exactly one JSON-RPC object carrying an allowlisted method; no batch, no bare scalars. */
function validateEnvelope(body: Buffer): EnvelopeCheck {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body.toString());
  } catch {
    return { ok: false, status: 400, code: -32700, message: "Parse error", detail: "envelope_parse_error", category: "input" };
  }
  if (Array.isArray(parsed)) {
    return { ok: false, status: 400, code: -32600, message: "Invalid Request: batch is not supported", detail: "envelope_batch_rejected", category: "input" };
  }
  if (!parsed || typeof parsed !== "object") {
    return { ok: false, status: 400, code: -32600, message: "Invalid Request", detail: "envelope_not_object", category: "input" };
  }
  const envelope = parsed as { jsonrpc?: unknown; id?: unknown; method?: unknown };
  const idOk = envelope.id === undefined || envelope.id === null
    || typeof envelope.id === "string" || typeof envelope.id === "number";
  if (envelope.jsonrpc !== "2.0" || typeof envelope.method !== "string" || !idOk) {
    return { ok: false, status: 400, code: -32600, message: "Invalid Request", detail: "envelope_invalid", category: "input" };
  }
  if (!ALLOWED_RPC_METHODS.has(envelope.method)) {
    return { ok: false, status: 404, code: -32601, message: "Method not found", detail: "envelope_method_unknown", category: "input" };
  }
  return { ok: true, method: envelope.method };
}

/**
 * 已通过身份校验、但被授权／信封门禁拒绝的请求。
 * `denial.reason` 是**对外安全码**（无角色 ID、无诊断后缀）；`denial.detail` 仍按原样进审计行。
 */
type AdmissionDenial = {
  status: number;
  code: number;
  message: string;
  detail: string;
  /** 对外安全理由码；缺省时用 `detail`（反馈模块只做精确表查找，不会回显原文）。 */
  reason?: string;
  /** 生产者已判定的可信类别（不从事务文本猜测）。 */
  category?: InquiryFailureCategory;
};

async function denyAdmitted(
  audit: AdmissionAudit,
  req: IncomingMessage,
  res: ServerResponse,
  identity: Identity,
  denial: AdmissionDenial,
  peeked: Peeked,
  extra?: { compilerReason?: string },
  ingress?: AdmissionIngress
): Promise<void> {
  const responseBytes = writeJson(
    res,
    denial.status,
    rpcError(peeked.rpcId, denial.code, denial.message, denial.reason),
    {},
    { origin: "local", reason: denial.reason ?? denial.detail, category: denial.category }
  );
  const network = extractRequestClientMeta(req);
  audit.record({
    ts: new Date().toISOString(),
    userId: identity.userId,
    client: identity.client,
    tool: peeked.toolName ?? peeked.method ?? req.method ?? "unknown",
    outcome: "denied",
    errorDetail: denial.detail,
    durationMs: 0,
    responseBytes,
    requestId: peeked.rpcId ?? "",
    ...(ingress ? {
      operationId: ingress.operationId,
      ingressEventId: ingress.ingressEventId,
      endpointId: ingress.endpointId,
      attemptId: ingress.attemptId,
      ingressKind: "admission_reject" as const,
      directWrite: true
    } : {}),
    ...audit.correlation(req.headers),
    clientIp: network.clientIp,
    clientForwardedFor: network.clientForwardedFor,
    userAgent: network.userAgent,
    ...(network.deviceName ? { deviceName: network.deviceName } : {}),
    ...(await audit.meta(identity, denial.detail, extra))
  });
}

function accessDenied(
  detail: string,
  message = detail,
  options?: { reason?: string; category?: InquiryFailureCategory }
) {
  return { status: 403, code: -32003, message: `Access denied: ${message}`, detail, ...options };
}

export async function admitMcpRequest(
  req: IncomingMessage,
  res: ServerResponse,
  audit: AdmissionAudit,
  options: AdmissionOptions
): Promise<AdmissionOutcome> {
  const { route } = classifyRoute(req);
  if (!route || (route === "skills" && !options.skillsPassthroughEnabled)) {
    recordIngressRefusal(req, "route_not_found");
    const responseBytes = writeJson(
      res,
      404,
      { error: "Not found" },
      {},
      { origin: "local", reason: "route_not_found" }
    );
    recordDirectWrite(audit, req, responseBytes, {
      ingress: options.ingress,
      userId: "",
      tool: req.method ?? "unknown",
      outcome: "denied",
      errorDetail: "route_not_found"
    });
    return { ok: false };
  }
  const httpMethod = (req.method ?? "").toUpperCase();
  if (!MCP_METHODS.has(httpMethod)) {
    recordIngressRefusal(req, "method_not_allowed");
    const responseBytes = writeJson(
      res,
      405,
      { error: "Method not allowed" },
      { allow: ALLOW_HEADER },
      { origin: "local", reason: "method_not_allowed" }
    );
    recordDirectWrite(audit, req, responseBytes, {
      ingress: options.ingress,
      userId: "",
      tool: req.method ?? "unknown",
      outcome: "denied",
      errorDetail: "method_not_allowed"
    });
    return { ok: false };
  }
  if (!originAllowed(req)) {
    recordIngressRefusal(req, "origin_not_allowed");
    const responseBytes = writeJson(
      res,
      403,
      rpcError(null, -32003, "Access denied: origin_not_allowed", "origin_not_allowed"),
      {},
      { origin: "local", reason: "origin_not_allowed" }
    );
    recordDirectWrite(audit, req, responseBytes, {
      ingress: options.ingress,
      userId: "",
      tool: req.method ?? "unknown",
      outcome: "denied",
      errorDetail: "origin_not_allowed"
    });
    return { ok: false };
  }

  const sessionId = headerValue(req.headers["mcp-session-id"]);
  const identify = await (options.identifyBearer ?? identifyRequestDetailed)(req.headers.authorization, sessionId);
  if (!identify.ok) {
    recordAuthFailure(req, identify);
    const responseBytes = writeJson(
      res,
      401,
      rpcError(null, -32001, "Unauthorized", "unauthorized"),
      {},
      { origin: "local", reason: "unauthorized" }
    );
    recordDirectWrite(audit, req, responseBytes, {
      ingress: options.ingress,
      userId: identify.userId ?? "",
      tool: req.method ?? "unknown",
      outcome: "denied",
      errorDetail: identify.reason
    });
    return { ok: false };
  }
  const identity = identify.identity;
  if (!protocolsInclude(identity.protocols, "mcp")) {
    recordIngressRefusal(req, "protocol_forbidden");
    const responseBytes = writeJson(
      res,
      403,
      rpcError(null, -32003, "Access denied: protocol_forbidden", "protocol_forbidden"),
      {},
      { origin: "local", reason: "protocol_forbidden" }
    );
    recordDirectWrite(audit, req, responseBytes, {
      ingress: options.ingress,
      userId: identity.userId,
      client: identity.client,
      tool: req.method ?? "unknown",
      outcome: "denied",
      errorDetail: "protocol_forbidden"
    });
    return { ok: false };
  }

  // ─── Lucy v0.25 / L25-09 S02 / B6 / B22：入口持久化屏障 ──────────────────
  //
  // `received` 是 canonical ledger 的**第一条**事件：写入成功才允许后续的
  // 信封校验 / 授权 / 预算 / 分派。失败 → 503 AUDIT_UNAVAILABLE，**不分派**
  // （U3：本期仅阻断、无缓冲）。
  //
  // 位置说明：本回调在 **Bearer 认证通过之后**、角色解析与信封校验之前。
  // HTTP 层认证失败（路径 / Origin / Bearer）按 D2 **不进** canonical ledger，
  // 仍走 `auth_failure_log`，并作为独立入口证据参与覆盖分母。
  if (options.onReceived) {
    let received: { ok: true } | { ok: false; reason: string };
    try {
      received = await options.onReceived({ identity, sessionId });
    } catch (error) {
      received = { ok: false, reason: error instanceof Error ? error.message : "received_failed" };
    }
    if (!received.ok) {
      console.error(`[lucy-proxy] ingress received append failed reason=${received.reason}`);
      const responseBytes = writeJson(
        res,
        503,
        {
          error: "Audit unavailable; no content was released",
          detail: "AUDIT_UNAVAILABLE"
        },
        { "cache-control": "no-store", "retry-after": "1" },
        { origin: "local", reason: "audit_unavailable" }
      );
      recordDirectWrite(audit, req, responseBytes, {
        ingress: options.ingress,
        userId: identity.userId,
        client: identity.client,
        tool: req.method ?? "unknown",
        outcome: "denied",
        errorDetail: `AUDIT_UNAVAILABLE:${received.reason}`
      });
      return { ok: false };
    }
  }

  // Authentication and durable receipt can outlive the socket. A body reader
  // installed after an abort will never see the already emitted error/end.
  const disconnected = () => req.aborted || res.destroyed;
  if (disconnected()) return { ok: false, disconnected: { identity } };
  let body: Buffer;
  try {
    body = httpMethod === "POST" ? await options.readBody(req) : Buffer.alloc(0);
  } catch (error) {
    if (disconnected()) return { ok: false, disconnected: { identity } };
    throw error;
  }
  const peeked = peekEnvelope(body);

  const resolved = await resolveAdmissionSubject(identity.userId);
  if (disconnected()) return { ok: false, disconnected: { identity, body } };
  if (!resolved.ok) {
    const outward = resolved.reason.startsWith("role_resolution_failed") ? "role_resolution_failed" : resolved.reason;
    // 角色/Agent 解析失败是**配置未就绪**（治理类），不是“用户无权”；其余解析拒绝按授权类。
    const category: InquiryFailureCategory = outward === "role_resolution_failed" ? "governance" : "authorization";
    const compilerReason = formatIdentityCompilerReason(resolved.diagnostic);
    await denyAdmitted(
      audit,
      req,
      res,
      identity,
      { ...accessDenied(resolved.reason, outward), reason: outward, category },
      peeked,
      compilerReason ? { compilerReason } : undefined,
      options.ingress
    );
    return { ok: false };
  }

  if (httpMethod === "POST") {
    const envelope = validateEnvelope(body);
    if (!envelope.ok) {
      await denyAdmitted(audit, req, res, identity, envelope, peeked, undefined, options.ingress);
      return { ok: false };
    }
  }

  return { ok: true, route, identity, subject: resolved.subject, body, ingress: options.ingress };
}
