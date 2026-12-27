import { performance } from "node:perf_hooks";
import { openSecurityStore, type SecurityStore } from "../security/store.js";
import { recoverPage, type RecoveryPage } from "../security/recovery-page.js";
import type { SecurityEvent, SecurityEventInput, SecurityResult } from "../security/types.js";

// Module state belongs to one serial worker generation, never to the HTTP process.
let cached: { root: string; store: SecurityStore } | undefined;

export async function close(): Promise<void> {
  const current = cached;
  cached = undefined;
  current?.store.close();
}

const timeLeft = (until: number) => Math.max(0, Math.min(2000, Math.floor(until - performance.now())));
const unavailable = {
  ok: false, code: "SECURITY_STORE_UNAVAILABLE", reason: "io_error", message: "security commit unavailable"
} as const;

function budget(store: SecurityStore, until: number) {
  const left = timeLeft(until);
  if (!left) return false;
  store.database.pragma("busy_timeout = " + left);
  return true;
}

function acquire(root: string, until: number): SecurityResult<SecurityStore> {
  if (cached?.root !== root || !cached.store.database.open) {
    cached?.store.close();
    cached = undefined;
    const opened = openSecurityStore(root, { busyTimeoutMs: timeLeft(until) });
    if (!opened.ok) return opened;
    cached = { root, store: opened.value };
  }
  if (!budget(cached.store, until)) return unavailable;
  return { ok: true, value: cached.store };
}

function readBack(store: SecurityStore, input: SecurityEventInput, committed: SecurityEvent): SecurityResult<SecurityEvent> {
  const proof = store.confirmEvent(input);
  if (!proof.ok || !proof.value || proof.value.seq !== committed.seq) {
    // The transaction did commit. Fence and re-read its keys through recovery
    // capacity, even when a bad trigger has rewritten one row.
    throw Object.assign(new Error("security readback failed"), { writeUnconfirmed: true });
  }
  return { ok: true, value: proof.value };
}

export async function executeBatch(payloads: unknown[], root: string, remainingMs: number): Promise<unknown[]> {
  const until = performance.now() + remainingMs;
  const inputs = payloads as SecurityEventInput[];
  const opened = acquire(root, until);
  if (!opened.ok) return inputs.map(() => opened);
  const store = opened.value;
  const result = store.appendEventsBatch(inputs);
  if (!result.ok && result.code === "SECURITY_STORE_UNAVAILABLE" && result.reason === "io_error") {
    throw Object.assign(new Error("security commit uncertain"), { writeUnconfirmed: true });
  }
  if (result.ok) return inputs.map((input, i) => readBack(store, input, result.value[i]!));
  // Only split a constraint error raised *inside* the transaction. Never retry
  // a busy/IO failure or any ambiguous commit, nor grant a fresh deadline.
  if (inputs.length === 1 || result.code !== "SECURITY_CONFLICT" || result.reason !== "duplicate_event" ||
      store.database.inTransaction) return inputs.map(() => result);
  return inputs.map(input => {
    if (!budget(store, until)) return unavailable;
    const single = store.appendEvent(input);
    if (!single.ok && single.code === "SECURITY_STORE_UNAVAILABLE" && single.reason === "io_error") {
      throw Object.assign(new Error("security commit uncertain"), { writeUnconfirmed: true });
    }
    return single.ok ? readBack(store, input, single.value) : single;
  });
}

export async function execute(kind: string, payload: unknown, root: string, remainingMs: number): Promise<unknown> {
  if (kind === "append") return (await executeBatch([payload], root, remainingMs))[0];
  const opened = acquire(root, performance.now() + remainingMs);
  if (!opened.ok) return opened;
  const store = opened.value;
  switch (kind) {
    case "confirm":
      return store.confirmEvent(payload as SecurityEventInput);
    case "advanceProjectionCursor": {
      const { projector, seq } = payload as { projector: string; seq: number };
      return store.advanceProjectionCursor(projector, seq);
    }
    case "highWatermark":
      return store.maxEventSeq();
    case "recover": {
      const result = recoverPage(store, payload as RecoveryPage);
      if (!result.ok) return result;
      const { closed, prepared, skipped, next, done } = result.value;
      return { ok: true, value: { closed: closed.length, prepared: prepared.length, skipped: skipped.length, next, done } };
    }
    default:
      throw new Error("unknown security command");
  }
}
