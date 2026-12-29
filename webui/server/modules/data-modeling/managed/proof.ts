import {
  type SpiCallOptions,
  type SpiErrorCode,
  type SpiResult
} from "./staging-types.js";
import {
  MANAGED_BATCH_CLOCK_SKEW_SECONDS,
  MANAGED_BATCH_MONOTONIC_REQUEST_LIMIT_SECONDS,
  MANAGED_BATCH_PROOF_EARLY_EXPIRY_SECONDS,
  MANAGED_BATCH_PROOF_MAX_SECONDS,
  MANAGED_BATCH_SPI_REQUEST_TIMEOUT_MS,
  MANAGED_BATCH_SPI_TOTAL_BUDGET_MS,
  type ManagedBatchProof,
  type ManagedBatchSession,
  type ManagedFailure
} from "./contracts.js";
import { fail } from "./authority.js";
import { utcSeconds } from "../managed-batch";

export function defaultNowMs(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

function isSpiRetryable(result: { retryable?: boolean; code: SpiErrorCode; httpStatus?: number }): boolean {
  return (
    result.code === "timeout" ||
    result.code === "rate_limited" ||
    result.code === "server_error" ||
    result.code === "unknown" ||
    result.httpStatus === 429 || (result.httpStatus !== undefined && result.httpStatus >= 500)
  );
}

export async function callTrustedSpiWithBudget<T>(
  call: (options: SpiCallOptions) => Promise<SpiResult<T>>,
  options: {
    requestTimeoutMs?: number;
    totalBudgetMs?: number;
    maxAttempts?: number;
    nowMs?: () => number;
  } = {}
): Promise<SpiResult<T>> {
  const requestTimeoutMs = Math.max(
    1,
    Math.min(options.requestTimeoutMs ?? Infinity, MANAGED_BATCH_SPI_REQUEST_TIMEOUT_MS)
  );
  const totalBudgetMs = Math.max(1, Math.min(options.totalBudgetMs ?? Infinity, MANAGED_BATCH_SPI_TOTAL_BUDGET_MS));
  const maxAttempts = Math.min(2, Math.max(1, options.maxAttempts ?? 2));
  const nowMs = options.nowMs ?? defaultNowMs;
  const startedAt = nowMs();
  const deadlineMs = startedAt + totalBudgetMs;
  let last: SpiResult<T> | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const remainingMs = deadlineMs - nowMs();
    if (remainingMs <= 0) {
      return last ?? { ok: false, code: "timeout", httpStatus: undefined, retryable: false };
    }
    const timeoutMs = Math.min(requestTimeoutMs, remainingMs);
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise<SpiResult<T>>((resolve) => {
      timer = setTimeout(() => {
        controller.abort();
        resolve({ ok: false, code: "timeout", retryable: true });
      }, timeoutMs);
    });

    let result: SpiResult<T>;
    try {
      result = await Promise.race([
        call({ timeoutMs, deadlineMs, signal: controller.signal }).catch((error): SpiResult<T> => {
          const aborted =
            error instanceof Error &&
            (error.name === "AbortError" || error.message.toLowerCase().includes("abort"));
          return { ok: false, code: aborted ? "timeout" : "unknown", retryable: true };
        }),
        timeoutPromise,
      ]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }

    if (result.ok) return result;
    last = result;
    if (!isSpiRetryable(result) || attempt >= maxAttempts) return result;
  }

  return last ?? { ok: false, code: "timeout", retryable: false };
}

export function mapSpiFailure(result: {
  code: SpiErrorCode;
  httpStatus?: number;
}): ManagedFailure {
  switch (result.code) {
    case "not_found":
    case "unauthorized":
      return fail("denied", `spi_${result.code}`);
    case "invalid":
      return fail("invalid", "spi_invalid");
    case "conflict":
      return fail("conflict", "spi_conflict");
    case "stale":
      return fail("stale", "spi_stale");
    case "timeout":
    case "rate_limited":
    case "server_error":
    case "unknown":
    case "unavailable":
      return fail("unavailable", `spi_${result.code}`);
  }
}

export class ManagedBatchReceiptGuard {
  private readonly revoked = new Set<string>();
  private readonly lastIssuedAt = new Map<string, number>();
  private readonly lastExpiresAt = new Map<string, number>();

  markRevoked(receiptId: string): void {
    this.revoked.add(receiptId);
  }

  isRevoked(receiptId: string): boolean {
    return this.revoked.has(receiptId);
  }

  accept(
    proof: ManagedBatchProof,
    serverNowSeconds: number,
    monotonicNowSeconds?: number,
    monotonicRequestStartedSeconds?: number,
    fresh = true
  ): { ok: true } | ManagedFailure {
    if (this.revoked.has(proof.receipt_id) || proof.revoked) {
      this.revoked.add(proof.receipt_id);
      return fail("stale", "receipt_revoked");
    }

    let issued: number;
    let expires: number;
    try {
      issued = utcSeconds(proof.issued_at);
      expires = utcSeconds(proof.expires_at);
    } catch {
      return fail("invalid", "proof_timestamp_invalid");
    }

    if (
      !Number.isFinite(serverNowSeconds) ||
      expires <= issued ||
      expires - issued > MANAGED_BATCH_PROOF_MAX_SECONDS ||
      issued > serverNowSeconds + MANAGED_BATCH_CLOCK_SKEW_SECONDS ||
      serverNowSeconds >= expires - MANAGED_BATCH_PROOF_EARLY_EXPIRY_SECONDS
    ) {
      return fail("stale", "proof_expired");
    }

    if (monotonicNowSeconds === undefined || monotonicRequestStartedSeconds === undefined) {
      return fail("stale", "missing_monotonic_clock");
    }
    if (
      !Number.isFinite(monotonicNowSeconds) ||
      !Number.isFinite(monotonicRequestStartedSeconds) ||
      monotonicNowSeconds < monotonicRequestStartedSeconds ||
      monotonicNowSeconds - monotonicRequestStartedSeconds >=
        MANAGED_BATCH_MONOTONIC_REQUEST_LIMIT_SECONDS
    ) {
      return fail("stale", "monotonic_lease_expired");
    }

    if (!Number.isSafeInteger(proof.activation) || !Number.isSafeInteger(proof.current_activation)) {
      return fail("invalid", "proof_activation_invalid");
    }
    if (!proof.servable) return fail("denied", "proof_not_servable");
    if (fresh && (!proof.publishable || proof.activation !== proof.current_activation)) {
      return fail("stale", "proof_not_publishable");
    }

    const previousIssued = this.lastIssuedAt.get(proof.receipt_id);
    const previousExpires = this.lastExpiresAt.get(proof.receipt_id);
    if (
      (previousIssued !== undefined && issued < previousIssued) ||
      (previousExpires !== undefined && expires < previousExpires)
    ) {
      return fail("stale", "proof_order_regression");
    }
    this.lastIssuedAt.set(proof.receipt_id, Math.max(previousIssued ?? 0, issued));
    this.lastExpiresAt.set(proof.receipt_id, Math.max(previousExpires ?? 0, expires));
    return { ok: true };
  }
}

// Include elapsed time spent waiting for persistence and remote reads.
export function checkAtReturn(
  input: { session: ManagedBatchSession; guard?: ManagedBatchReceiptGuard },
  proof: ManagedBatchProof,
  started: number,
  fresh = true
) {
  const { session } = input;
  const elapsed = Math.max(0, defaultNowMs() - started) / 1000;
  return (input.guard ?? session.receiptGuard).accept(
    proof,
    session.serverNowSeconds + elapsed,
    (session.monotonicNowSeconds ?? NaN) + elapsed,
    session.monotonicRequestStartedSeconds,
    fresh
  );
}
