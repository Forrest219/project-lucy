import { AsyncResource } from "node:async_hooks";
import type { ServerResponse } from "node:http";
import {
  AuditTestFaultError,
  awaitAuditOrderTurn,
  consumeCommitGateOversize,
  consumeResponsePrepareFailure,
  consumeResponseWriteFailure,
  consumeTerminalWriteFailure,
  holdAtAuditTestStopPoint,
  hitAuditTestStopPoint,
  noteAuditOrderDone
} from "../proxy/audit-test-faults.js";
import {
  digestBody,
  type PreparedResponseSummary,
  type ReleaseLedger,
  type ReleaseOperationContext
} from "./ledger.js";
import {
  stringifyInquiryResponse,
  type InquiryFailureCategory
} from "../proxy/inquiry-feedback.js";

/**
 * T07 / Spec §5.1 — "durable first, release after".
 *
 * `beginGatedResponse` records `request_admitted`, then replaces the response's
 * send points (`writeHead` / `write` / `end`, which also covers `pipe` and every
 * SSE chunk) with a bounded buffer. Once the handler calls `end`:
 *
 *   authorization re-check → durable `response_prepared` → flush (one write)
 *
 * Nothing reaches the client before `response_prepared` is durable, so an audit
 * or ledger failure can only produce a sanitized 503 `AUDIT_UNAVAILABLE`, never
 * content. Streams are therefore delivered as a finite, fully-buffered body
 * (Spec: "采用有界缓冲后输出协议 SSE"); exceeding the byte or wall-clock limit is
 * an explicit error, never a silent truncation.
 *
 * Install order matters: this gate must wrap *after* the revocation barrier
 * (`beginGuardedRequest`), so the flush still passes through the barrier's own
 * send-time check.
 */

export const AUDIT_UNAVAILABLE_CODE = "AUDIT_UNAVAILABLE";
export const RESPONSE_TOO_LARGE_CODE = "RESPONSE_TOO_LARGE";
export const RESPONSE_TIMEOUT_CODE = "RESPONSE_TIMEOUT";

/** Spec §5.1 draft ceilings. Config may tighten; loosening needs a frozen release profile. */
export const DEFAULT_RESPONSE_BUFFER_MAX_BYTES = 8 * 1024 * 1024;
export const DEFAULT_RESPONSE_WALL_CLOCK_MS = 30_000;

export type ResponseCommitConfig = {
  maxBufferBytes: number;
  /** From the first byte the handler produces until `end`. */
  wallClockMs: number;
};

function tightenOnly(raw: string | undefined, ceiling: number): number {
  const parsed = Number(raw);
  if (!raw || !Number.isFinite(parsed) || parsed <= 0) return ceiling;
  return Math.min(Math.floor(parsed), ceiling);
}

/** Environment can only tighten the defaults; a larger value is ignored. */
export function resolveResponseCommitConfig(env: NodeJS.ProcessEnv = process.env): ResponseCommitConfig {
  return {
    maxBufferBytes: tightenOnly(env.LUCY_RESPONSE_BUFFER_MAX_BYTES, DEFAULT_RESPONSE_BUFFER_MAX_BYTES),
    wallClockMs: tightenOnly(env.LUCY_RESPONSE_WALL_CLOCK_MS, DEFAULT_RESPONSE_WALL_CLOCK_MS)
  };
}

type SendMethods = {
  writeHead: (...args: unknown[]) => unknown;
  write: (...args: unknown[]) => boolean;
  end: (...args: unknown[]) => unknown;
};

export type ReleasePolicy = { current(): boolean; refresh(): Promise<void> };

export type GatedResponseInput = {
  ledger: ReleaseLedger;
  context: ReleaseOperationContext;
  /** JSON-RPC id echoed in gate-generated errors; `null` when unknown. */
  requestId?: string | number | null;
  /** False once a narrowing committed after admission (T04-3 barrier). */
  isCurrent: () => boolean;
  releasePolicy?: ReleasePolicy;
  config?: ResponseCommitConfig;
  onAdmissionStopped?: (reason: "client_closed_before_dispatch" | "authorization_revoked") => void;
  /** Called once the operation reached a terminal state (e.g. to schedule projection). */
  onSettled?: () => void;
  /** Registers real gate work: includes pending prepare AND terminal writes after transport close. */
  onWorkRegistered?: (settled: Promise<void>) => void;
  /** REQ-0219 v1.2: read-only diagnostic hook for response_timeout / client_closed* without changing gate behavior. */
  onDiagnosticEvent?: (event: { kind: "response_timeout" | "client_closed" | "client_closed_before_send" | "client_closed_before_finish"; wallClockMs?: number }) => void;
  /** REQ-0257: sync handler_buffer byte snapshot at gate end-return; no extra await. */
  onHandlerEnd?: (handlerBufferBytes: number) => void;
};

type ReleaseFailure = { reason: string; bytes: number };
type ReleaseGuard = () => Promise<{ reason: string; status: number; body: Buffer } | undefined>;
type ReleaseObserver = {
  beforeFlush?: ReleaseGuard;
  onFailure: () => void;
  failure?: ReleaseFailure;
  finish: (failure?: ReleaseFailure) => void;
};

// Only handlers needing a post-prepare check opt in. Never expose buffered data.
const releaseObservers = new WeakMap<ServerResponse, ReleaseObserver>();
// The revocation barrier may answer directly, even before a reader registers.
const externalDenials = new WeakMap<ServerResponse, ReleaseFailure>();
export function noteResponseDenial(res: ServerResponse, reason: string, bytes: number): void {
  externalDenials.set(res, { reason, bytes });
  releaseObservers.get(res)?.onFailure();
}

export function responseDenied(res: ServerResponse): boolean {
  return externalDenials.has(res);
}

export function observeResponseRelease(
  res: ServerResponse, onFailure: () => void, beforeFlush?: ReleaseGuard
): Promise<ReleaseFailure | undefined> {
  return new Promise((finish) => {
    if (res.destroyed || res.writableEnded) {
      onFailure();
      finish(externalDenials.get(res) ?? { reason: "response_ended_externally", bytes: 0 });
      return;
    }
    releaseObservers.set(res, { beforeFlush, finish, onFailure });
  });
}

/**
 * REQ-0259 —— 固定错误码 → 可信理由码 + 类别（**精确表**，不从事务文本猜测）。
 */
const ERROR_CODE_FEEDBACK: Record<string, { reason: string; category: InquiryFailureCategory }> = {
  [AUDIT_UNAVAILABLE_CODE]: { reason: "audit_unavailable", category: "availability" },
  [RESPONSE_TIMEOUT_CODE]: { reason: "response_timeout", category: "availability" },
  [RESPONSE_TOO_LARGE_CODE]: { reason: "response_too_large", category: "unsupported" },
  authorization_revoked: { reason: "authorization_revoked", category: "authorization" }
};

/**
 * REQ-0259 —— 闸门固定失败体。
 *
 * 数字码、`id`、`data.code`（机器码）与 HTTP 状态**保持不变**；人类可见文本换成
 * 固定中文（原因／影响／下一步），反馈进 `error.data.feedback`。
 * 既有英文 `message` 只作为调用点的既有文案来源保留在调用点，不再进入公开回包。
 */
function errorBody(
  requestId: string | number | null | undefined,
  rpcCode: number,
  message: string,
  code: string
): Buffer {
  const mapping = ERROR_CODE_FEEDBACK[code];
  const body = stringifyInquiryResponse(
    { jsonrpc: "2.0", id: requestId ?? null, error: { code: rpcCode, message, data: { code } } },
    { origin: "local", reason: mapping?.reason ?? code, category: mapping?.category }
  );
  return Buffer.from(body, "utf8");
}

function sendError(
  send: SendMethods,
  res: ServerResponse,
  status: number,
  body: Buffer,
  extraHeaders: Record<string, string> = {}
): void {
  if (res.writableEnded || res.destroyed || res.headersSent) {
    if (!res.writableEnded && !res.destroyed) res.destroy();
    return;
  }
  send.writeHead(status, { "content-type": "application/json", "content-length": body.byteLength, ...extraHeaders });
  send.end(body);
}

function toBuffer(chunk: unknown, encoding: unknown): Buffer {
  if (Buffer.isBuffer(chunk)) return chunk;
  if (chunk instanceof Uint8Array) return Buffer.from(chunk);
  return Buffer.from(String(chunk), typeof encoding === "string" ? (encoding as BufferEncoding) : "utf8");
}

function trailingCallback(args: unknown[]): (() => void) | undefined {
  const last = args[args.length - 1];
  return typeof last === "function" ? (last as () => void) : undefined;
}

/** Sanitized 503 for a request that was never admitted into the ledger. */
export function writeAuditUnavailable(res: ServerResponse, requestId?: string | number | null): void {
  const body = errorBody(requestId, -32004, "Audit unavailable; no content was released", AUDIT_UNAVAILABLE_CODE);
  if (res.writableEnded || res.destroyed || res.headersSent) return;
  res.writeHead(503, {
    "content-type": "application/json",
    "content-length": body.byteLength,
    "cache-control": "no-store",
    "retry-after": "1"
  });
  res.end(body);
}

/**
 * Admit the request into the ledger and gate its response. A missing receipt,
 * client disconnect or revoked authorization stops dispatch.
 */
export async function beginGatedResponse(res: ServerResponse, input: GatedResponseInput): Promise<boolean> {
  const admitted = await input.ledger.admit(input.context);
  if (!admitted.ok) {
    console.error(`[lucy-proxy] audit admit failed op=${input.context.operationId} reason=${admitted.code}`);
    writeAuditUnavailable(res, input.requestId);
    return false;
  }
  // The close event may have already fired while waiting for the admission
  // ACK. Installing a fresh listener then would both leak the slot and dispatch.
  if (res.destroyed || res.writableEnded || !input.isCurrent()) {
    const closed = res.destroyed || res.writableEnded;
    const reason = closed ? "client_closed_before_dispatch" : "authorization_revoked";
    if (!closed && !res.headersSent) {
      const body = errorBody(input.requestId, -32003, "Access denied: authorization_revoked", "authorization_revoked");
      res.writeHead(403, { "content-type": "application/json", "content-length": body.byteLength });
      res.end(body);
    }
    input.onAdmissionStopped?.(reason);
    await input.ledger.failed(input.context, reason);
    input.onSettled?.();
    return false;
  }
  installGatedResponseForAdmittedRequest(res, input);
  return true;
}

/** Wrap a finite response after its caller already received a durable admission. */
export function installGatedResponseForAdmittedRequest(res: ServerResponse, input: GatedResponseInput): void {
  new ResponseGate(res, input);
}

class ResponseGate {
  private readonly send: SendMethods;
  private readonly config: ResponseCommitConfig;
  private head: unknown[] | undefined;
  private chunks: Buffer[] = [];
  private bytes = 0;
  private ended = false;
  /** True once a terminal path was taken; later handler writes are ignored. */
  private settled = false;
  private timer: NodeJS.Timeout | undefined;
  private commitsInFlight = 0;
  private terminalFinished = false;
  private resolveWorkSettled!: () => void;

  constructor(
    private readonly res: ServerResponse,
    private readonly input: GatedResponseInput
  ) {
    const workSettled = new Promise<void>((resolve) => { this.resolveWorkSettled = resolve; });
    input.onWorkRegistered?.(workSettled);
    this.config = input.config ?? resolveResponseCommitConfig();
    const target = res as unknown as SendMethods & { flushHeaders: () => void };
    this.send = {
      writeHead: target.writeHead.bind(res),
      write: target.write.bind(res),
      end: target.end.bind(res)
    };
    target.writeHead = (...args: unknown[]) => {
      if (this.settled || this.ended) return res;
      // A later writeHead (e.g. the server's error path) replaces what was buffered.
      this.head = args;
      this.chunks = [];
      this.bytes = 0;
      this.startClock();
      return res;
    };
    target.write = (...args: unknown[]) => {
      if (this.settled || this.ended) return true;
      this.startClock();
      this.append(toBuffer(args[0], args[1]));
      trailingCallback(args)?.();
      return true;
    };
    target.end = (...args: unknown[]) => {
      if (this.settled || this.ended) return res;
      if (typeof args[0] !== "function" && args[0] !== undefined && args[0] !== null) {
        this.append(toBuffer(args[0], args[1]));
      }
      if (this.settled) return res;
      this.ended = true;
      trailingCallback(args)?.();
      try {
        this.input.onHandlerEnd?.(this.bytes);
      } catch {
        // Cost capture must never affect response commit.
      }
      this.commitsInFlight += 1;
      void this.commit().catch((error: unknown) => {
        // A thrown prepare is still fail-closed; never retire while the real write is pending.
        console.error("[lucy-proxy] audit prepare threw", error instanceof Error ? error.message : "unknown");
        this.fail("audit_prepare_failed", 503, errorBody(
          this.input.requestId, -32004, "Audit unavailable; no content was released", AUDIT_UNAVAILABLE_CODE
        ));
      }).finally(() => {
        this.commitsInFlight -= 1;
        this.finishActualWork();
      });
      return res;
    };
    // Early header flushes would bypass the gate.
    target.flushHeaders = () => undefined;
    res.once("close", this.beforeDeliveryClose);
  }

  private readonly beforeDeliveryClose = AsyncResource.bind(() => this.onClose());

  private startClock(): void {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      try {
        this.input.onDiagnosticEvent?.({ kind: "response_timeout", wallClockMs: this.config.wallClockMs });
      } catch {
        // Diagnostic hooks must never affect response commit.
      }
      this.fail("response_timeout", 504, errorBody(
        this.input.requestId,
        -32006,
        "Response did not complete within the time limit; no content was released",
        RESPONSE_TIMEOUT_CODE
      ));
    }, this.config.wallClockMs);
    this.timer.unref();
  }

  private stopClock(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
  }

  private append(chunk: Buffer): void {
    // REQ-0219 Wf — forced commit-gate overflow takes the real error path.
    if (consumeCommitGateOversize(this.input.context.operationId) ||
        this.bytes + chunk.byteLength > this.config.maxBufferBytes) {
      this.fail("response_too_large", 502, errorBody(
        this.input.requestId,
        -32005,
        "Response exceeds the buffer limit; no content was released",
        RESPONSE_TOO_LARGE_CODE
      ));
      return;
    }
    this.chunks.push(chunk);
    this.bytes += chunk.byteLength;
  }

  /** Discard buffered content, answer with a content-free error, close the operation. */
  private fail(reason: string, status: number, body: Buffer, headers?: Record<string, string>): void {
    if (this.settled) return;
    this.settled = true;
    this.stopClock();
    this.discard();
    const observer = releaseObservers.get(this.res);
    if (observer) {
      observer.failure = { reason, bytes: body.byteLength };
      observer.onFailure();
    }
    sendError(this.send, this.res, status, body, headers);
    void this.terminal("failed", reason);
  }

  private discard(): void {
    this.chunks = [];
    this.bytes = 0;
    this.head = undefined;
  }

  private onClose(): void {
    if (this.settled) return;
    this.settled = true;
    this.stopClock();
    this.discard();
    // Someone else (the revocation barrier) may already have answered and finished the response.
    const reason = this.res.writableFinished
      ? this.input.isCurrent() ? "response_ended_externally" : "authorization_revoked"
      : this.ended ? "client_closed_before_send" : "client_closed";
    if (reason === "client_closed" || reason === "client_closed_before_send") {
      try {
        this.input.onDiagnosticEvent?.({ kind: reason });
      } catch {
        // Diagnostic hooks must never affect response commit.
      }
    }
    void this.terminal("failed", reason);
  }

  private async commit(): Promise<void> {
    this.stopClock();
    const body = Buffer.concat(this.chunks);
    const head = this.head;
    const status = typeof head?.[0] === "number" ? head[0] : 200;
    const summary: PreparedResponseSummary = { status, bytes: body.byteLength, sha256: digestBody(body) };

    if (!this.input.isCurrent()) {
      // The barrier already answered (or will, through the wrapped send). Never prepare for it.
      this.fail("authorization_revoked", 403,
        errorBody(this.input.requestId, -32003, "Access denied: authorization_revoked", "authorization_revoked"));
      return;
    }

    const prepared = consumeResponsePrepareFailure(this.input.context.operationId)
      ? { ok: false as const, code: "SECURITY_STORE_UNAVAILABLE" as const }
      : await this.input.ledger.prepare(this.input.context, summary);
    if (this.settled) return; // closed while the record was being written
    if (!prepared.ok) {
      console.error(`[lucy-proxy] audit prepare failed op=${this.input.context.operationId} reason=${prepared.code}`);
      this.fail("audit_prepare_failed", 503, errorBody(
        this.input.requestId, -32004, "Audit unavailable; no content was released", AUDIT_UNAVAILABLE_CODE
      ), { "cache-control": "no-store", "retry-after": "1" });
      return;
    }

    // Test-only pause after the durable `response_prepared` record. Production
    // never configures this point, so it returns immediately.
    await holdAtAuditTestStopPoint("response_prepared_hold", { operationId: this.input.context.operationId });
    if (this.settled) return;

    const guard = releaseObservers.get(this.res)?.beforeFlush;
    if (guard) {
      const rejection = await guard();
      if (this.settled) return; // disconnect while revalidating
      if (rejection) {
        this.fail(rejection.reason, rejection.status, rejection.body);
        return;
      }
    }
    const policy = this.input.releasePolicy;
    if (policy && !policy.current()) {
      await policy.refresh().catch(() => undefined);
      if (this.settled) return;
    }
    if (this.stopForTest("response_before_send")) return;
    // Synchronous from here: recheck, then flush, with nothing in between.
    if (this.res.destroyed || this.res.writableEnded) {
      this.settled = true;
      this.discard();
      try {
        this.input.onDiagnosticEvent?.({ kind: "client_closed_before_send" });
      } catch {
        // Diagnostic hooks must never affect response commit.
      }
      void this.terminal("failed", "client_closed_before_send");
      return;
    }
    if (!this.input.isCurrent() || (policy && !policy.current())) {
      this.fail("authorization_revoked_after_prepare", 403,
        errorBody(this.input.requestId, -32003, "Access denied: authorization_revoked", "authorization_revoked"));
      return;
    }
    this.settled = true;
    this.watchDelivery();
    if (consumeResponseWriteFailure(this.input.context.operationId)) {
      // REQ-0219 Wf — transport write failure: nothing is sent, the connection drops.
      this.discard();
      this.res.destroy();
      return;
    }
    if (head) this.send.writeHead(...head);
    this.send.end(body);
    this.discard();
    this.stopForTest("response_handed_to_transport_before_projection");
  }

  /**
   * REQ-0219 Wf — test-only stop point. In `throw` mode this simulates a crash:
   * the connection is dropped and no terminal is written, so the operation is
   * left open exactly like a killed process (`exit` mode really kills it).
   */
  private stopForTest(point: Parameters<typeof hitAuditTestStopPoint>[0]): boolean {
    try {
      hitAuditTestStopPoint(point, { operationId: this.input.context.operationId, res: this.res });
      return false;
    } catch (error) {
      if (!(error instanceof AuditTestFaultError)) throw error;
      this.discard();
      releaseObservers.get(this.res)?.finish({ reason: "interrupted", bytes: 0 });
      releaseObservers.delete(this.res);
      this.terminalWritten = true;
      this.terminalFinished = true;
      this.finishActualWork();
      if (!this.res.destroyed && point === "response_before_send") this.res.destroy();
      return true;
    }
  }

  /** `finish` = fully handed to the transport. Not a client acknowledgement. */
  private watchDelivery(): void {
    // Transfer close ownership synchronously. The pre-commit listener is inert
    // after settled=true and retaining both exhausts the response listener budget.
    this.res.off("close", this.beforeDeliveryClose);
    const onFinish = AsyncResource.bind(() => {
      this.res.off("close", onClose);
      void this.terminal("delivered");
    });
    const onClose = AsyncResource.bind(() => {
      if (!this.res.writableFinished) {
        this.res.off("finish", onFinish);
        try {
          this.input.onDiagnosticEvent?.({ kind: "client_closed_before_finish" });
        } catch {
          // Diagnostic hooks must never affect response commit.
        }
        void this.terminal("failed", "client_closed_before_finish");
      }
    });
    this.res.once("finish", onFinish);
    this.res.once("close", onClose);
  }

  private terminalWritten = false;

  private finishActualWork(): void {
    // A close can finish its terminal write before an earlier prepare settles;
    // conversely commit can return before finish starts the terminal write.
    if (this.terminalFinished && this.commitsInFlight === 0) this.resolveWorkSettled();
  }

  private async terminal(kind: "delivered" | "failed", reason?: string): Promise<void> {
    if (this.terminalWritten) return;
    this.res.off("close", this.beforeDeliveryClose);
    this.terminalWritten = true;
    const denial = externalDenials.get(this.res);
    if (denial) {
      kind = "failed";
      reason = denial.reason;
    }
    const observer = releaseObservers.get(this.res);
    if (observer) {
      releaseObservers.delete(this.res);
      const failure = externalDenials.get(this.res) ?? observer.failure
        ?? (kind === "failed" ? { reason: reason ?? "failed", bytes: 0 } : undefined);
      if (failure) observer.onFailure();
      observer.finish(failure);
    }
    const operationId = this.input.context.operationId;
    try {
      await awaitAuditOrderTurn("terminal", operationId);
      if (consumeTerminalWriteFailure(operationId)) {
        // REQ-0219 Wf — injected terminal write failure: the operation is left without a terminal.
        console.error(`[lucy-proxy] audit terminal not recorded op=${operationId} reason=test_fault`);
        return;
      }
      const result = kind === "delivered"
        ? await this.input.ledger.delivered(this.input.context)
        : await this.input.ledger.failed(this.input.context, reason ?? "failed");
      // A lost terminal event is closed as `interrupted` at the next boot.
      if (!result.ok) console.error(`[lucy-proxy] audit terminal not recorded op=${this.input.context.operationId} reason=${result.code}`);
    } catch (error) {
      console.error("[lucy-proxy] audit terminal threw", error instanceof Error ? error.message : "unknown");
    } finally {
      noteAuditOrderDone("terminal", operationId);
      this.terminalFinished = true;
      this.finishActualWork();
      this.input.onSettled?.();
    }
  }
}
