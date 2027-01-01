/**
 * REQ-0198 v1.7 — Data Plane REST Semantic API router (`/api/v1/data/*`).
 *
 * Mounted ONLY on `:7879` data plane when `isDataApiDeploymentEnabled()` is true.
 * Implements the full Spec §3 execution pipeline:
 *   coarse rate limit -> ledger received -> Bearer auth + data_api protocol -> per-token rate limit
 *   -> strict JSON/param validation -> budget + concurrency + shared capacity -> ledger request_admitted
 *   -> authorization & semantic generation check -> execute (OpenAPI / Catalog / Query)
 *   -> B4 exact decimal check & B2 cursor TTL -> ledger response_prepared
 *   -> final send barrier (recheck auth/deployment/generation/cursor TTL) -> write whole JSON -> settle.
 */

import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  isDataApiDeploymentEnabled,
  protocolsInclude
} from "../access-store/token-protocols.js";
import type { IdentifyBearer, Identity } from "../proxy/identity.js";
import {
  CATALOG_CURSOR_OUTER_TTL_MS,
  computeCatalogCriteriaDigest,
  RestCatalogCursorCodec
} from "./catalog-cursor.js";
import {
  extractRawRowsFromJsonText,
  validateAndNormalizeExactMonetaryRows
} from "./decimal-precision.js";
import {
  DataApiConcurrencyPool,
  PerTokenRateLimiter,
  PreAuthCoarseLimiter,
  RestFixedWindowBudget,
  type PreAuthThrottleSnapshot
} from "./rate-limit.js";
import {
  containsExplicitNull,
  DataApiQueryRequestSchema,
  generateDataApiOpenApi31,
  parseCatalogQueryParams,
  parseStrictJsonNoDuplicateKeys,
  type DataApiErrorCode,
  type DataApiQueryRequest,
  type ParsedCatalogQuery
} from "./schema.js";

export type DataApiLedgerStage =
  | "received"
  | "request_admitted"
  | "response_prepared"
  | "delivered"
  | "aborted"
  | "denied"
  | "error";

export interface DataApiAuthorityContext {
  readonly policyVersion: string;
  readonly permissionSnapshotHash: string;
  readonly sourceMapVersion: string;
  readonly semanticVersion: string;
  readonly servingGenerationId: string;
}

export interface DataApiCatalogExecResult {
  readonly connections: readonly Record<string, unknown>[];
  readonly sources: readonly Record<string, unknown>[];
  readonly nextInnerCursorId?: string | null;
  readonly innerExpiresAtMs?: number | null;
  readonly caveats?: readonly string[];
}

export interface DataApiQueryExecResult {
  readonly columns: readonly {
    readonly field: string;
    readonly type: string;
    readonly unit?: string;
    readonly precision?: number;
    readonly scale?: number;
    readonly exactMonetary?: boolean;
  }[];
  readonly rows: unknown[][];
  /** Raw JSON string from KTX upstream before JS number parsing (for B4 lossless verification). */
  readonly rawUpstreamJsonText?: string;
  readonly truncated: boolean;
  readonly rowPolicyApplied: boolean;
  readonly rowPolicyRefs: readonly string[];
  readonly freshness: Record<string, unknown> | null;
  readonly caveats: readonly string[];
}

export interface DataApiRouterDeps {
  /** Override deployment check (defaults to `isDataApiDeploymentEnabled`). */
  readonly isEnabled?: () => boolean;
  readonly identifyBearer: IdentifyBearer;
  readonly hashBearer: (authHeader: string | undefined) => string | undefined;
  /** Re-verify authority & revocation status at admission, pre-dispatch, and final send barrier. */
  readonly checkAuthority: (input: {
    readonly identity: Identity;
    readonly tokenHash: string;
  }) => Promise<
    | { readonly ok: true; readonly authority: DataApiAuthorityContext }
    | { readonly ok: false; readonly reason: "revoked" | "unavailable" }
  >;
  /** Persist canonical security ledger stage; returning `{ ok: false }` aborts fail-closed. */
  readonly recordLedgerStage?: (event: {
    readonly requestId: string;
    readonly stage: DataApiLedgerStage;
    readonly route: string;
    readonly userId?: string;
    readonly detail?: string;
  }) => Promise<{ readonly ok: true } | { readonly ok: false; readonly reason?: string }>;
  /** Write D7 access_log entry (`channel: 'data_api'`, `endpointId: 'data-api-http'`). */
  readonly writeAccessAudit?: (entry: {
    readonly requestId: string;
    readonly userId: string;
    readonly tokenLabel: string;
    readonly tokenHashPrefix: string;
    readonly tool: string;
    readonly outcome: "ok" | "denied" | "error";
    readonly decisionReason?: string;
    readonly errorDetail?: string;
    readonly durationMs: number;
    readonly responseBytes: number;
    readonly responseRowCount?: number;
    readonly policyVersion?: string;
    readonly permissionSnapshotHash?: string;
    readonly clientIp?: string;
    readonly userAgent?: string;
  }) => Promise<void> | void;
  /** Write D7 auth_failure_log entry (`channel: 'data_api'`). */
  readonly writeAuthFailureAudit?: (entry: {
    readonly requestId: string;
    readonly reason: string;
    readonly clientIp?: string;
    readonly userAgent?: string;
    readonly tokenHashPrefix?: string;
    readonly userId?: string;
    readonly tokenLabel?: string;
  }) => Promise<void> | void;
  /** Execute authorized catalog list or targeted definition lookup. */
  readonly executeCatalog: (input: {
    readonly requestId: string;
    readonly identity: Identity;
    readonly authority: DataApiAuthorityContext;
    readonly parsed: ParsedCatalogQuery;
    readonly innerCursorId?: string;
    readonly signal: AbortSignal;
  }) => Promise<
    | { readonly ok: true; readonly result: DataApiCatalogExecResult }
    | {
        readonly ok: false;
        readonly httpStatus: number;
        readonly code: DataApiErrorCode;
        readonly message: string;
        readonly retryAfterMs?: number;
      }
  >;
  /** Execute authorized semantic metric query (with REQ-0208 guard, circuit breaker, shared slots). */
  readonly executeQuery: (input: {
    readonly requestId: string;
    readonly identity: Identity;
    readonly tokenHash: string;
    readonly authority: DataApiAuthorityContext;
    readonly query: DataApiQueryRequest;
    readonly effectiveMaxRows: number;
    readonly signal: AbortSignal;
  }) => Promise<
    | { readonly ok: true; readonly result: DataApiQueryExecResult }
    | {
        readonly ok: false;
        readonly httpStatus: number;
        readonly code: DataApiErrorCode;
        readonly message: string;
        readonly retryAfterMs?: number;
      }
  >;
  readonly queryTimeoutMs?: number;
  readonly maxRows?: number;
  readonly maxResponseBytes?: number;
  readonly maxConcurrency?: number;
  readonly ktxQueryCapacity?: number;
  readonly integrationBudgetExempt?: boolean;
  readonly coarseLimiter?: PreAuthCoarseLimiter;
  readonly perTokenLimiter?: PerTokenRateLimiter;
  readonly budget?: RestFixedWindowBudget;
  readonly cursorCodec?: RestCatalogCursorCodec;
}

export interface DataApiRouterHandle {
  handleRequest(req: IncomingMessage, res: ServerResponse): Promise<boolean>;
  getPreAuthThrottleSnapshot(): PreAuthThrottleSnapshot;
  rotateCursorKey(): void;
  close(): void;
}

const MAX_REQUEST_BODY_BYTES = 256 * 1024; // 256 KiB

async function readRequestBodyUtf8(req: IncomingMessage, maxBytes: number): Promise<{ ok: true; text: string } | { ok: false; reason: "too_large" | "aborted" }> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let done = false;
    const finish = (res: { ok: true; text: string } | { ok: false; reason: "too_large" | "aborted" }) => {
      if (done) return;
      done = true;
      resolve(res);
    };
    req.on("data", (chunk: Buffer | string) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.length;
      if (total > maxBytes) {
        finish({ ok: false, reason: "too_large" });
        return;
      }
      chunks.push(buf);
    });
    req.on("end", () => finish({ ok: true, text: Buffer.concat(chunks).toString("utf8") }));
    req.on("aborted", () => finish({ ok: false, reason: "aborted" }));
    req.on("error", () => finish({ ok: false, reason: "aborted" }));
  });
}

function sendJsonResponse(
  res: ServerResponse,
  status: number,
  body: unknown,
  extraHeaders: Record<string, string> = {}
): number {
  const payload = JSON.stringify(body);
  const bytes = Buffer.byteLength(payload, "utf8");
  if (!res.headersSent && !res.destroyed) {
    // Spec §2.2: No CORS allow headers; no-store caching.
    res.writeHead(status, {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "content-length": String(bytes),
      ...extraHeaders
    });
    res.end(payload);
  }
  return bytes;
}

function sendErrorResponse(
  res: ServerResponse,
  status: number,
  code: DataApiErrorCode,
  message: string,
  requestId: string,
  retryAfterMs?: number
): number {
  const extraHeaders: Record<string, string> = {};
  const errorObj: Record<string, unknown> = { code, message, requestId };
  if (
    retryAfterMs !== undefined &&
    (status === 429 || (status === 503 && code === "DATA_API_UNAVAILABLE"))
  ) {
    const clampedSec = Math.max(1, Math.ceil(retryAfterMs / 1000));
    const alignedMs = clampedSec * 1000;
    extraHeaders["retry-after"] = String(clampedSec);
    errorObj.retryAfterMs = alignedMs;
  }
  return sendJsonResponse(res, status, { error: errorObj }, extraHeaders);
}

export function createDataApiRouter(deps: DataApiRouterDeps): DataApiRouterHandle {
  const coarseLimiter = deps.coarseLimiter ?? new PreAuthCoarseLimiter();
  const perTokenLimiter = deps.perTokenLimiter ?? new PerTokenRateLimiter();
  const concurrencyPool = new DataApiConcurrencyPool(
    deps.maxConcurrency ?? Number(process.env.LUCY_DATA_API_MAX_CONCURRENCY ?? 4),
    deps.ktxQueryCapacity ?? Number(process.env.LUCY_KTX_MAX_CONCURRENCY ?? 8)
  );
  const budget = deps.budget ?? new RestFixedWindowBudget();
  const cursorCodec = deps.cursorCodec ?? new RestCatalogCursorCodec();
  const queryTimeoutMs = deps.queryTimeoutMs ?? Number(process.env.LUCY_DATA_API_QUERY_TIMEOUT_MS ?? 15_000);
  const maxRows = deps.maxRows ?? Number(process.env.LUCY_DATA_API_MAX_ROWS ?? 5000);
  const maxResponseBytes = deps.maxResponseBytes ?? 64 * 1024 * 1024; // 64 MiB
  const integrationBudgetExempt = deps.integrationBudgetExempt ?? true;
  const checkEnabled = deps.isEnabled ?? (() => isDataApiDeploymentEnabled());

  async function persistLedger(
    requestId: string,
    stage: DataApiLedgerStage,
    route: string,
    userId?: string,
    detail?: string
  ): Promise<boolean> {
    if (!deps.recordLedgerStage) return true;
    try {
      const r = await deps.recordLedgerStage({ requestId, stage, route, userId, detail });
      return r.ok;
    } catch {
      return false;
    }
  }

  async function handleRequest(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
    const rawUrl = req.url ?? "/";
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(rawUrl, "http://127.0.0.1");
    } catch {
      return false;
    }
    const pathname = parsedUrl.pathname;
    if (!pathname.startsWith("/api/v1/data/")) {
      return false;
    }

    // Spec §5: Mount ONLY when explicitly enabled (split + full WAL & not operator-disabled).
    if (!checkEnabled()) {
      sendJsonResponse(res, 404, { error: "Not found" });
      return true;
    }

    const requestId = `req_${randomUUID()}`;
    const startedMs = Date.now();
    const method = (req.method ?? "GET").toUpperCase();
    const clientIp = coarseLimiter.resolveClientIp(req);
    const userAgent = typeof req.headers["user-agent"] === "string" ? req.headers["user-agent"] : undefined;

    // 1. Pre-auth coarse rate limit (global + per-IP, never by client-supplied token prefix)
    const coarseRes = coarseLimiter.check(clientIp, startedMs);
    if (!coarseRes.ok) {
      sendErrorResponse(
        res,
        429,
        "DATA_API_RATE_LIMITED",
        "请求过于频繁，请按 Retry-After 退避后重试。",
        requestId,
        coarseRes.retryAfterMs
      );
      return true;
    }

    // Validate route + method
    const isOpenApi = pathname === "/api/v1/data/openapi.json";
    const isCatalog = pathname === "/api/v1/data/catalog";
    const isQuery = pathname === "/api/v1/data/query";
    if (!isOpenApi && !isCatalog && !isQuery) {
      sendJsonResponse(res, 404, { error: "Not found" });
      return true;
    }
    if ((isOpenApi || isCatalog) && method !== "GET") {
      sendJsonResponse(res, 405, { error: "Method not allowed" }, { allow: "GET" });
      return true;
    }
    if (isQuery && method !== "POST") {
      sendJsonResponse(res, 405, { error: "Method not allowed" }, { allow: "POST" });
      return true;
    }

    // Bind disconnect cancellation + overall timeout
    const abortController = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) abortController.abort(new Error("client_disconnected"));
    };
    req.once("aborted", onClose);
    res.once("close", onClose);
    const timer = setTimeout(() => abortController.abort(new Error("timeout")), queryTimeoutMs);
    timer.unref?.();

    const routeToolName = isOpenApi ? "data_api_openapi" : isCatalog ? "data_api_catalog" : "data_api_query";
    let releaseConcurrency: (() => void) | null = null;
    let refundBudget: (() => void) | null = null;
    let identity: Identity | null = null;
    let authority: DataApiAuthorityContext | null = null;
    let terminalRecorded = false;

    const finalizeTerminal = (stage: "delivered" | "aborted" | "denied" | "error", detail?: string) => {
      if (terminalRecorded) return;
      terminalRecorded = true;
      void persistLedger(requestId, stage, pathname, identity?.userId, detail);
    };

    try {
      // 2. Persist `received` BEFORE auth & any dispatch (Spec §2.6)
      if (!(await persistLedger(requestId, "received", pathname))) {
        sendErrorResponse(
          res,
          503,
          "DATA_API_UNAVAILABLE",
          "安全账本暂不可用，未执行任何受治理操作。",
          requestId,
          1000
        );
        return true;
      }

      // 3. Bearer authentication
      const authHeader = req.headers.authorization;
      const tokenHash = deps.hashBearer(authHeader);
      const identified = await deps.identifyBearer(authHeader);
      if (!identified.ok || !tokenHash) {
        const reason = identified.ok ? "missing_bearer" : identified.reason;
        await deps.writeAuthFailureAudit?.({
          requestId,
          reason,
          clientIp,
          userAgent,
          tokenHashPrefix: identified.ok ? undefined : identified.tokenHashPrefix,
          userId: identified.ok ? undefined : identified.userId,
          tokenLabel: identified.ok ? undefined : identified.tokenLabel
        });
        finalizeTerminal("denied", reason);
        sendErrorResponse(res, 401, "UNAUTHORIZED", "凭据缺失、无效、过期或已吊销。", requestId);
        return true;
      }
      identity = identified.identity;

      // 4. Protocol check (Spec D2: fail-closed 403 PROTOCOL_FORBIDDEN)
      if (!protocolsInclude(identity.protocols, "data_api")) {
        finalizeTerminal("denied", "protocol_forbidden");
        const bytes = sendErrorResponse(
          res,
          403,
          "PROTOCOL_FORBIDDEN",
          "当前凭据未开通语义数据 API 接入协议。",
          requestId
        );
        await deps.writeAccessAudit?.({
          requestId,
          userId: identity.userId,
          tokenLabel: identity.tokenLabel,
          tokenHashPrefix: identity.tokenHashPrefix,
          tool: routeToolName,
          outcome: "denied",
          decisionReason: "protocol_forbidden",
          durationMs: Date.now() - startedMs,
          responseBytes: bytes,
          clientIp,
          userAgent
        });
        return true;
      }

      // 5. Post-auth per-Token rate limit (Spec §2.7 / Q4)
      const tokenLimitRes = perTokenLimiter.tryTake(tokenHash, Date.now());
      if (!tokenLimitRes.ok) {
        finalizeTerminal("denied", "token_rate_limited");
        const bytes = sendErrorResponse(
          res,
          429,
          "DATA_API_RATE_LIMITED",
          "当前凭据请求速率超过上限，请按 Retry-After 退避后重试。",
          requestId,
          tokenLimitRes.retryAfterMs
        );
        await deps.writeAccessAudit?.({
          requestId,
          userId: identity.userId,
          tokenLabel: identity.tokenLabel,
          tokenHashPrefix: identity.tokenHashPrefix,
          tool: routeToolName,
          outcome: "denied",
          decisionReason: "rate_limited",
          durationMs: Date.now() - startedMs,
          responseBytes: bytes,
          clientIp,
          userAgent
        });
        return true;
      }

      // 6. Authority snapshot check at admission
      const authCheck1 = await deps.checkAuthority({ identity, tokenHash });
      if (!authCheck1.ok) {
        const isRevoked = authCheck1.reason === "revoked";
        finalizeTerminal(isRevoked ? "denied" : "error", authCheck1.reason);
        const bytes = sendErrorResponse(
          res,
          isRevoked ? 403 : 503,
          isRevoked ? "AUTHORIZATION_REVOKED" : "DATA_API_UNAVAILABLE",
          isRevoked ? "凭据权限已收窄或已撤销。" : "数据面权限权威暂不可用。",
          requestId,
          isRevoked ? undefined : 1000
        );
        await deps.writeAccessAudit?.({
          requestId,
          userId: identity.userId,
          tokenLabel: identity.tokenLabel,
          tokenHashPrefix: identity.tokenHashPrefix,
          tool: routeToolName,
          outcome: isRevoked ? "denied" : "error",
          decisionReason: authCheck1.reason,
          durationMs: Date.now() - startedMs,
          responseBytes: bytes,
          clientIp,
          userAgent
        });
        return true;
      }
      authority = authCheck1.authority;

      // ── Route 1: GET /api/v1/data/openapi.json ────────────────────────────
      if (isOpenApi) {
        if (!(await persistLedger(requestId, "request_admitted", pathname, identity.userId))) {
          sendErrorResponse(res, 503, "DATA_API_UNAVAILABLE", "安全账本写入失败，未执行请求。", requestId, 1000);
          return true;
        }
        const doc = generateDataApiOpenApi31();
        if (!(await persistLedger(requestId, "response_prepared", pathname, identity.userId))) {
          sendErrorResponse(res, 503, "DATA_API_UNAVAILABLE", "响应准备账本写入失败，未释放内容。", requestId, 1000);
          return true;
        }
        // Final send barrier recheck
        const finalAuth = checkEnabled() ? await deps.checkAuthority({ identity, tokenHash }) : { ok: false as const, reason: "unavailable" as const };
        if (!finalAuth.ok) {
          const isRevoked = finalAuth.reason === "revoked";
          finalizeTerminal(isRevoked ? "denied" : "error", `final_barrier_${finalAuth.reason}`);
          sendErrorResponse(
            res,
            isRevoked ? 403 : 503,
            isRevoked ? "AUTHORIZATION_REVOKED" : "DATA_API_UNAVAILABLE",
            isRevoked ? "发送前检测到权限已撤销。" : "数据面已停用或权威不可用。",
            requestId,
            isRevoked ? undefined : 1000
          );
          return true;
        }
        res.once("finish", () => finalizeTerminal("delivered"));
        const bytes = sendJsonResponse(res, 200, doc);
        await deps.writeAccessAudit?.({
          requestId,
          userId: identity.userId,
          tokenLabel: identity.tokenLabel,
          tokenHashPrefix: identity.tokenHashPrefix,
          tool: routeToolName,
          outcome: "ok",
          durationMs: Date.now() - startedMs,
          responseBytes: bytes,
          policyVersion: authority.policyVersion,
          permissionSnapshotHash: authority.permissionSnapshotHash,
          clientIp,
          userAgent
        });
        return true;
      }

      // ── Route 2: GET /api/v1/data/catalog ─────────────────────────────────
      if (isCatalog) {
        const parsedParams = parseCatalogQueryParams(parsedUrl.searchParams);
        if (!parsedParams.ok) {
          finalizeTerminal("denied", parsedParams.reason);
          const bytes = sendErrorResponse(
            res,
            400,
            "INVALID_QUERY_CONTRACT",
            `目录请求参数非法：${parsedParams.reason}`,
            requestId
          );
          await deps.writeAccessAudit?.({
            requestId,
            userId: identity.userId,
            tokenLabel: identity.tokenLabel,
            tokenHashPrefix: identity.tokenHashPrefix,
            tool: routeToolName,
            outcome: "denied",
            decisionReason: parsedParams.reason,
            durationMs: Date.now() - startedMs,
            responseBytes: bytes,
            policyVersion: authority.policyVersion,
            permissionSnapshotHash: authority.permissionSnapshotHash,
            clientIp,
            userAgent
          });
          return true;
        }

        // Validate optional Lucy-Catalog-Cursor header
        const cursorHeader = req.headers["lucy-catalog-cursor"];
        const rawCursor = Array.isArray(cursorHeader) ? cursorHeader[0] : cursorHeader;
        let innerCursorId: string | undefined;
        let outerExpiresAtMs = Date.now() + CATALOG_CURSOR_OUTER_TTL_MS;
        let criteriaDigest = "";

        if (parsedParams.parsed.mode === "targeted") {
          if (rawCursor) {
            finalizeTerminal("denied", "cursor_not_allowed_in_targeted_catalog");
            sendErrorResponse(res, 400, "INVALID_CURSOR", "定向目录查询不接受游标头。", requestId);
            return true;
          }
        } else {
          criteriaDigest = computeCatalogCriteriaDigest(parsedParams.parsed);
          if (rawCursor) {
            const validatedCursor = cursorCodec.openAndValidate(rawCursor, {
              agentId: identity.userId,
              tokenHash,
              criteriaDigest,
              permissionSnapshotHash: authority.permissionSnapshotHash,
              policyVersion: authority.policyVersion,
              semanticVersion: authority.semanticVersion,
              sourceMapVersion: authority.sourceMapVersion
            });
            if (!validatedCursor.ok) {
              finalizeTerminal("denied", validatedCursor.reason);
              const bytes = sendErrorResponse(
                res,
                validatedCursor.httpStatus,
                validatedCursor.code,
                validatedCursor.code === "CURSOR_EXPIRED"
                  ? "目录游标已过期，请从首批重新查询。"
                  : validatedCursor.code === "CURSOR_STALE"
                    ? "目录权限、策略或语义版本已变更，请从首批重新发现。"
                    : "目录游标无效或绑定不匹配，请从首批重新查询。",
                requestId
              );
              await deps.writeAccessAudit?.({
                requestId,
                userId: identity.userId,
                tokenLabel: identity.tokenLabel,
                tokenHashPrefix: identity.tokenHashPrefix,
                tool: routeToolName,
                outcome: "denied",
                decisionReason: validatedCursor.reason,
                durationMs: Date.now() - startedMs,
                responseBytes: bytes,
                policyVersion: authority.policyVersion,
                permissionSnapshotHash: authority.permissionSnapshotHash,
                clientIp,
                userAgent
              });
              return true;
            }
            innerCursorId = validatedCursor.payload.innerCursorId;
            outerExpiresAtMs = validatedCursor.payload.outerExpiresAtMs;
          }
        }

        // Metadata budget reservation (300s fixed window)
        const budgetRes = budget.reserve({
          agentId: identity.userId,
          tokenHash,
          pool: "metadata",
          workloadClass: identity.workloadClass ?? "interactive",
          integrationExempt: integrationBudgetExempt
        });
        if (!budgetRes.ok) {
          finalizeTerminal("denied", "metadata_budget_exhausted");
          const bytes = sendErrorResponse(
            res,
            429,
            "DATA_API_RATE_LIMITED",
            "元数据查询预算已耗尽，请等待下一窗口后重试。",
            requestId,
            budgetRes.retryAfterMs
          );
          await deps.writeAccessAudit?.({
            requestId,
            userId: identity.userId,
            tokenLabel: identity.tokenLabel,
            tokenHashPrefix: identity.tokenHashPrefix,
            tool: routeToolName,
            outcome: "denied",
            decisionReason: "metadata_budget_exhausted",
            durationMs: Date.now() - startedMs,
            responseBytes: bytes,
            policyVersion: authority.policyVersion,
            permissionSnapshotHash: authority.permissionSnapshotHash,
            clientIp,
            userAgent
          });
          return true;
        }
        refundBudget = budgetRes.refund;

        if (!(await persistLedger(requestId, "request_admitted", pathname, identity.userId))) {
          refundBudget();
          refundBudget = null;
          sendErrorResponse(res, 503, "DATA_API_UNAVAILABLE", "安全账本写入失败，未执行目录查询。", requestId, 1000);
          return true;
        }

        // Once governed read begins, budget is settled (no refund)
        refundBudget = null;
        const catalogOutcome = await deps.executeCatalog({
          requestId,
          identity,
          authority,
          parsed: parsedParams.parsed,
          innerCursorId,
          signal: abortController.signal
        });

        if (!catalogOutcome.ok) {
          finalizeTerminal(catalogOutcome.httpStatus >= 500 ? "error" : "denied", catalogOutcome.code);
          const bytes = sendErrorResponse(
            res,
            catalogOutcome.httpStatus,
            catalogOutcome.code,
            catalogOutcome.message,
            requestId,
            catalogOutcome.retryAfterMs
          );
          await deps.writeAccessAudit?.({
            requestId,
            userId: identity.userId,
            tokenLabel: identity.tokenLabel,
            tokenHashPrefix: identity.tokenHashPrefix,
            tool: routeToolName,
            outcome: catalogOutcome.httpStatus >= 500 ? "error" : "denied",
            decisionReason: catalogOutcome.code,
            durationMs: Date.now() - startedMs,
            responseBytes: bytes,
            policyVersion: authority.policyVersion,
            permissionSnapshotHash: authority.permissionSnapshotHash,
            clientIp,
            userAgent
          });
          return true;
        }

        // Seal nextCatalogCursor + B2 catalogCursorTtlMs
        const dataPayload: Record<string, unknown> = {
          connections: catalogOutcome.result.connections,
          sources: catalogOutcome.result.sources
        };
        if (parsedParams.parsed.mode === "list") {
          if (catalogOutcome.result.nextInnerCursorId) {
            const innerExp = catalogOutcome.result.innerExpiresAtMs;
            const sealed =
              typeof innerExp === "number"
                ? cursorCodec.seal(
                    {
                      agentId: identity.userId,
                      tokenHash,
                      criteriaDigest,
                      permissionSnapshotHash: authority.permissionSnapshotHash,
                      policyVersion: authority.policyVersion,
                      semanticVersion: authority.semanticVersion,
                      sourceMapVersion: authority.sourceMapVersion,
                      innerCursorId: catalogOutcome.result.nextInnerCursorId,
                      innerExpiresAtMs: innerExp,
                      outerExpiresAtMs
                    },
                    Date.now()
                  )
                : null;
            if (!sealed) {
              // Spec §2.4 B2: unprovable or non-positive TTL -> discard and 503
              finalizeTerminal("error", "catalog_cursor_ttl_unprovable");
              sendErrorResponse(
                res,
                503,
                "DATA_API_UNAVAILABLE",
                "目录续查位置有效期不可证明，拒绝返回不完整目录。",
                requestId,
                1000
              );
              return true;
            }
            dataPayload.nextCatalogCursor = sealed.cursor;
            dataPayload.catalogCursorTtlMs = sealed.catalogCursorTtlMs;
          } else {
            dataPayload.nextCatalogCursor = null;
          }
        }

        const responseBody = {
          data: dataPayload,
          meta: {
            requestId,
            policyVersion: authority.policyVersion,
            permissionSnapshotHash: authority.permissionSnapshotHash,
            sourceMapVersion: authority.sourceMapVersion,
            semanticVersion: authority.semanticVersion,
            caveats: [...(catalogOutcome.result.caveats ?? [])],
            executionMs: Math.max(0, Date.now() - startedMs)
          }
        };

        if (!(await persistLedger(requestId, "response_prepared", pathname, identity.userId))) {
          sendErrorResponse(res, 503, "DATA_API_UNAVAILABLE", "响应准备账本写入失败，未释放目录内容。", requestId, 1000);
          return true;
        }

        // Final send barrier recheck
        const finalAuth = checkEnabled() ? await deps.checkAuthority({ identity, tokenHash }) : { ok: false as const, reason: "unavailable" as const };
        if (!finalAuth.ok) {
          const isRevoked = finalAuth.reason === "revoked";
          finalizeTerminal(isRevoked ? "denied" : "error", `final_barrier_${finalAuth.reason}`);
          sendErrorResponse(
            res,
            isRevoked ? 403 : 503,
            isRevoked ? "AUTHORIZATION_REVOKED" : "DATA_API_UNAVAILABLE",
            isRevoked ? "发送前检测到权限已收窄或撤销。" : "数据面权威不可用。",
            requestId,
            isRevoked ? undefined : 1000
          );
          return true;
        }
        if (finalAuth.authority.semanticVersion !== authority.semanticVersion) {
          finalizeTerminal("error", "semantic_version_changed_before_send");
          sendErrorResponse(
            res,
            rawCursor ? 409 : 503,
            rawCursor ? "CURSOR_STALE" : "SEMANTIC_VERSION_CHANGED",
            "执行期间语义发布版本已切换，请重新发现目录。",
            requestId
          );
          return true;
        }

        res.once("finish", () => finalizeTerminal("delivered"));
        const bytes = sendJsonResponse(res, 200, responseBody);
        await deps.writeAccessAudit?.({
          requestId,
          userId: identity.userId,
          tokenLabel: identity.tokenLabel,
          tokenHashPrefix: identity.tokenHashPrefix,
          tool: routeToolName,
          outcome: "ok",
          durationMs: Date.now() - startedMs,
          responseBytes: bytes,
          policyVersion: authority.policyVersion,
          permissionSnapshotHash: authority.permissionSnapshotHash,
          clientIp,
          userAgent
        });
        return true;
      }

      // ── Route 3: POST /api/v1/data/query ──────────────────────────────────
      const rawBody = await readRequestBodyUtf8(req, MAX_REQUEST_BODY_BYTES);
      if (!rawBody.ok) {
        if (rawBody.reason === "aborted") {
          finalizeTerminal("aborted", "request_body_aborted");
          return true;
        }
        finalizeTerminal("denied", "request_body_too_large");
        sendErrorResponse(res, 413, "RESULT_TOO_LARGE", "请求体超过大小限制。", requestId);
        return true;
      }

      const parsedJson = parseStrictJsonNoDuplicateKeys(rawBody.text);
      if (!parsedJson.ok || containsExplicitNull(parsedJson.value)) {
        const reason = parsedJson.ok ? "explicit_null_forbidden" : parsedJson.reason;
        finalizeTerminal("denied", reason);
        const bytes = sendErrorResponse(
          res,
          400,
          "INVALID_QUERY_CONTRACT",
          `查询请求 JSON 格式不合规：${reason}`,
          requestId
        );
        await deps.writeAccessAudit?.({
          requestId,
          userId: identity.userId,
          tokenLabel: identity.tokenLabel,
          tokenHashPrefix: identity.tokenHashPrefix,
          tool: routeToolName,
          outcome: "denied",
          decisionReason: reason,
          durationMs: Date.now() - startedMs,
          responseBytes: bytes,
          policyVersion: authority.policyVersion,
          permissionSnapshotHash: authority.permissionSnapshotHash,
          clientIp,
          userAgent
        });
        return true;
      }

      const schemaParsed = DataApiQueryRequestSchema.safeParse(parsedJson.value);
      if (!schemaParsed.success) {
        const issueMsg = schemaParsed.error.issues[0]?.message ?? "schema validation failed";
        finalizeTerminal("denied", "invalid_query_contract");
        const bytes = sendErrorResponse(
          res,
          400,
          "INVALID_QUERY_CONTRACT",
          `查询请求不符合语义指标契约：${issueMsg}`,
          requestId
        );
        await deps.writeAccessAudit?.({
          requestId,
          userId: identity.userId,
          tokenLabel: identity.tokenLabel,
          tokenHashPrefix: identity.tokenHashPrefix,
          tool: routeToolName,
          outcome: "denied",
          decisionReason: "invalid_query_contract",
          durationMs: Date.now() - startedMs,
          responseBytes: bytes,
          policyVersion: authority.policyVersion,
          permissionSnapshotHash: authority.permissionSnapshotHash,
          clientIp,
          userAgent
        });
        return true;
      }

      const queryReq = schemaParsed.data;
      const roleRowCap = identity.workloadClass === "integration" ? 10_000 : 1_000;
      const effectiveCap = Math.min(maxRows, roleRowCap);
      const effectiveLimit = queryReq.limit !== undefined ? Math.min(queryReq.limit, effectiveCap) : Math.min(100, effectiveCap);

      // Query budget reservation (300s fixed window)
      const qBudget = budget.reserve({
        agentId: identity.userId,
        tokenHash,
        pool: "query",
        workloadClass: identity.workloadClass ?? "interactive",
        integrationExempt: integrationBudgetExempt
      });
      if (!qBudget.ok) {
        finalizeTerminal("denied", "query_budget_exhausted");
        const bytes = sendErrorResponse(
          res,
          429,
          "DATA_API_RATE_LIMITED",
          "指标查询预算已耗尽，请等待下一窗口后重试。",
          requestId,
          qBudget.retryAfterMs
        );
        await deps.writeAccessAudit?.({
          requestId,
          userId: identity.userId,
          tokenLabel: identity.tokenLabel,
          tokenHashPrefix: identity.tokenHashPrefix,
          tool: routeToolName,
          outcome: "denied",
          decisionReason: "query_budget_exhausted",
          durationMs: Date.now() - startedMs,
          responseBytes: bytes,
          policyVersion: authority.policyVersion,
          permissionSnapshotHash: authority.permissionSnapshotHash,
          clientIp,
          userAgent
        });
        return true;
      }
      refundBudget = qBudget.refund;

      // Independent Data API concurrency pool
      releaseConcurrency = concurrencyPool.tryAcquire();
      if (!releaseConcurrency) {
        refundBudget();
        refundBudget = null;
        finalizeTerminal("denied", "data_api_concurrency_full");
        const bytes = sendErrorResponse(
          res,
          429,
          "DATA_API_RATE_LIMITED",
          "语义数据 API 并发池已满，请按 Retry-After 退避后重试。",
          requestId,
          1000
        );
        await deps.writeAccessAudit?.({
          requestId,
          userId: identity.userId,
          tokenLabel: identity.tokenLabel,
          tokenHashPrefix: identity.tokenHashPrefix,
          tool: routeToolName,
          outcome: "denied",
          decisionReason: "data_api_concurrency_full",
          durationMs: Date.now() - startedMs,
          responseBytes: bytes,
          policyVersion: authority.policyVersion,
          permissionSnapshotHash: authority.permissionSnapshotHash,
          clientIp,
          userAgent
        });
        return true;
      }

      // Persist `request_admitted` BEFORE dispatch
      if (!(await persistLedger(requestId, "request_admitted", pathname, identity.userId))) {
        refundBudget();
        refundBudget = null;
        sendErrorResponse(res, 503, "DATA_API_UNAVAILABLE", "安全账本写入失败，未分派查询。", requestId, 1000);
        return true;
      }

      const queryOutcome = await deps.executeQuery({
        requestId,
        identity,
        tokenHash,
        authority,
        query: { ...queryReq, limit: effectiveLimit },
        effectiveMaxRows: effectiveLimit,
        signal: abortController.signal
      });

      if (!queryOutcome.ok) {
        // Spec §2.7: REQUIRED_FILTER_MISSING refunds query budget with zero upstream dispatch
        if (queryOutcome.code === "REQUIRED_FILTER_MISSING" && refundBudget) {
          refundBudget();
        }
        refundBudget = null;
        const outcomeStatus = queryOutcome.httpStatus >= 500 ? "error" : "denied";
        finalizeTerminal(outcomeStatus, queryOutcome.code);
        const bytes = sendErrorResponse(
          res,
          queryOutcome.httpStatus,
          queryOutcome.code,
          queryOutcome.message,
          requestId,
          queryOutcome.retryAfterMs
        );
        await deps.writeAccessAudit?.({
          requestId,
          userId: identity.userId,
          tokenLabel: identity.tokenLabel,
          tokenHashPrefix: identity.tokenHashPrefix,
          tool: routeToolName,
          outcome: outcomeStatus,
          decisionReason: queryOutcome.code === "REQUIRED_FILTER_MISSING" ? "missing_required_filter" : queryOutcome.code,
          durationMs: Date.now() - startedMs,
          responseBytes: bytes,
          policyVersion: authority.policyVersion,
          permissionSnapshotHash: authority.permissionSnapshotHash,
          clientIp,
          userAgent
        });
        return true;
      }
      // Execution completed -> settle budget
      refundBudget = null;

      if (abortController.signal.aborted) {
        const isTimeout = (abortController.signal.reason as Error | undefined)?.message === "timeout";
        finalizeTerminal(isTimeout ? "error" : "aborted", isTimeout ? "timeout" : "client_disconnected");
        if (isTimeout) {
          sendErrorResponse(res, 504, "DATA_API_TIMEOUT", "指标查询超时，请缩小查询范围后重试。", requestId);
        }
        return true;
      }

      // B4 exact decimal monetary validation BEFORE response preparation
      const rawRowTokens = queryOutcome.result.rawUpstreamJsonText
        ? extractRawRowsFromJsonText(queryOutcome.result.rawUpstreamJsonText)
        : null;
      const monetaryCheck = validateAndNormalizeExactMonetaryRows({
        columns: queryOutcome.result.columns,
        rows: queryOutcome.result.rows,
        rawRowTokens
      });
      if (!monetaryCheck.ok) {
        finalizeTerminal("error", `amount_precision:${monetaryCheck.reason}`);
        const bytes = sendErrorResponse(
          res,
          422,
          "AMOUNT_PRECISION_UNAVAILABLE",
          `精确金额校验失败（${monetaryCheck.field}）：无法证明无损十进制表示或超出范围，已拒绝释放任何行。`,
          requestId
        );
        await deps.writeAccessAudit?.({
          requestId,
          userId: identity.userId,
          tokenLabel: identity.tokenLabel,
          tokenHashPrefix: identity.tokenHashPrefix,
          tool: routeToolName,
          outcome: "error",
          decisionReason: "amount_precision_unavailable",
          errorDetail: monetaryCheck.reason,
          durationMs: Date.now() - startedMs,
          responseBytes: bytes,
          policyVersion: authority.policyVersion,
          permissionSnapshotHash: authority.permissionSnapshotHash,
          clientIp,
          userAgent
        });
        return true;
      }

      const publicColumns = queryOutcome.result.columns.map((c) => ({
        field: c.field,
        type: c.type,
        ...(c.unit !== undefined ? { unit: c.unit } : {}),
        ...(c.precision !== undefined ? { precision: c.precision } : {}),
        ...(c.scale !== undefined ? { scale: c.scale } : {})
      }));

      const responseBody = {
        data: {
          columns: publicColumns,
          rows: monetaryCheck.rows,
          rowCount: monetaryCheck.rows.length,
          truncated: queryOutcome.result.truncated
        },
        meta: {
          requestId,
          policyVersion: authority.policyVersion,
          permissionSnapshotHash: authority.permissionSnapshotHash,
          sourceMapVersion: authority.sourceMapVersion,
          semanticVersion: authority.semanticVersion,
          rowPolicyApplied: queryOutcome.result.rowPolicyApplied,
          rowPolicyRefs: [...queryOutcome.result.rowPolicyRefs],
          freshness: queryOutcome.result.freshness,
          caveats: [...queryOutcome.result.caveats],
          executionMs: Math.max(0, Date.now() - startedMs)
        }
      };

      const serializedBytes = Buffer.byteLength(JSON.stringify(responseBody), "utf8");
      if (serializedBytes > maxResponseBytes) {
        finalizeTerminal("error", "result_too_large");
        const bytes = sendErrorResponse(
          res,
          413,
          "RESULT_TOO_LARGE",
          "查询响应体积超过单次上限，请缩小查询范围后从头开始。",
          requestId
        );
        await deps.writeAccessAudit?.({
          requestId,
          userId: identity.userId,
          tokenLabel: identity.tokenLabel,
          tokenHashPrefix: identity.tokenHashPrefix,
          tool: routeToolName,
          outcome: "error",
          decisionReason: "result_too_large",
          durationMs: Date.now() - startedMs,
          responseBytes: bytes,
          policyVersion: authority.policyVersion,
          permissionSnapshotHash: authority.permissionSnapshotHash,
          clientIp,
          userAgent
        });
        return true;
      }

      // Persist `response_prepared` BEFORE final send barrier
      if (!(await persistLedger(requestId, "response_prepared", pathname, identity.userId))) {
        sendErrorResponse(
          res,
          503,
          "DATA_API_UNAVAILABLE",
          "响应准备账本写入失败，未释放任何查询结果。",
          requestId,
          1000
        );
        return true;
      }

      // Final send barrier: recheck deployment, revocation, and semantic generation
      const finalAuth = checkEnabled() ? await deps.checkAuthority({ identity, tokenHash }) : { ok: false as const, reason: "unavailable" as const };
      if (!finalAuth.ok) {
        const isRevoked = finalAuth.reason === "revoked";
        finalizeTerminal(isRevoked ? "denied" : "error", `final_barrier_${finalAuth.reason}`);
        const bytes = sendErrorResponse(
          res,
          isRevoked ? 403 : 503,
          isRevoked ? "AUTHORIZATION_REVOKED" : "DATA_API_UNAVAILABLE",
          isRevoked ? "发送前检测到权限已收窄或撤销，已丢弃响应。" : "数据面已停用或权威不可用。",
          requestId,
          isRevoked ? undefined : 1000
        );
        await deps.writeAccessAudit?.({
          requestId,
          userId: identity.userId,
          tokenLabel: identity.tokenLabel,
          tokenHashPrefix: identity.tokenHashPrefix,
          tool: routeToolName,
          outcome: isRevoked ? "denied" : "error",
          decisionReason: `final_barrier_${finalAuth.reason}`,
          durationMs: Date.now() - startedMs,
          responseBytes: bytes,
          policyVersion: authority.policyVersion,
          permissionSnapshotHash: authority.permissionSnapshotHash,
          clientIp,
          userAgent
        });
        return true;
      }
      if (finalAuth.authority.semanticVersion !== authority.semanticVersion) {
        finalizeTerminal("error", "semantic_version_changed");
        const bytes = sendErrorResponse(
          res,
          503,
          "SEMANTIC_VERSION_CHANGED",
          "查询执行期间语义发布版本已切换，已丢弃旧结果，请重新发现后新开查询。",
          requestId
        );
        await deps.writeAccessAudit?.({
          requestId,
          userId: identity.userId,
          tokenLabel: identity.tokenLabel,
          tokenHashPrefix: identity.tokenHashPrefix,
          tool: routeToolName,
          outcome: "error",
          decisionReason: "semantic_version_changed",
          durationMs: Date.now() - startedMs,
          responseBytes: bytes,
          policyVersion: authority.policyVersion,
          permissionSnapshotHash: authority.permissionSnapshotHash,
          clientIp,
          userAgent
        });
        return true;
      }

      res.once("finish", () => finalizeTerminal("delivered"));
      const bytes = sendJsonResponse(res, 200, responseBody);
      await deps.writeAccessAudit?.({
        requestId,
        userId: identity.userId,
        tokenLabel: identity.tokenLabel,
        tokenHashPrefix: identity.tokenHashPrefix,
        tool: routeToolName,
        outcome: "ok",
        durationMs: Date.now() - startedMs,
        responseBytes: bytes,
        responseRowCount: monetaryCheck.rows.length,
        policyVersion: authority.policyVersion,
        permissionSnapshotHash: authority.permissionSnapshotHash,
        clientIp,
        userAgent
      });
      return true;
    } catch (err) {
      const isTimeout = abortController.signal.aborted && (abortController.signal.reason as Error | undefined)?.message === "timeout";
      finalizeTerminal("error", err instanceof Error ? err.message : "internal_error");
      if (!res.headersSent && !res.destroyed) {
        sendErrorResponse(
          res,
          isTimeout ? 504 : 503,
          isTimeout ? "DATA_API_TIMEOUT" : "DATA_API_UNAVAILABLE",
          isTimeout ? "请求执行超时。" : "语义数据 API 执行异常，请稍后重试。",
          requestId,
          isTimeout ? undefined : 1000
        );
      }
      return true;
    } finally {
      clearTimeout(timer);
      req.off("aborted", onClose);
      res.off("close", onClose);
      if (releaseConcurrency) releaseConcurrency();
      if (refundBudget) refundBudget();
    }
  }

  return {
    handleRequest,
    getPreAuthThrottleSnapshot: () => coarseLimiter.getSnapshot(),
    rotateCursorKey: () => cursorCodec.rotateKey(),
    close: () => coarseLimiter.close()
  };
}
