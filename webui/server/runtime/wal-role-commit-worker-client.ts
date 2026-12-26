/**
 * W1 — main-thread proxy for the WAL role-commit worker.
 *
 * The worker owns the writer DB; main handles `analyzeNarrowing` and the
 * data-plane activation callbacks. A worker crash/timeout is surfaced as a
 * retryable failure; the durable idempotency key re-drives replay.
 */
import { fork } from "node:child_process";
import type { WalDataPlaneActivation } from "../access-store/guarded-wal-commit.js";
import type {
  WalOperationLookup,
  WalWriteAuthorization,
  WalWriteOperation,
  WalWriteOutcome,
  WalWriteReplayOutcome
} from "../access-store/wal-write-service.js";

type Pending = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
};

export type WalRoleCommitWorkerClient = {
  submit(authorization: WalWriteAuthorization, operation: WalWriteOperation): Promise<WalWriteOutcome>;
  replay(input: { operationId: string; actor: string; requestDigest: string }): Promise<WalWriteReplayOutcome>;
  lookup(operationId: string): Promise<WalOperationLookup>;
  close(): void;
};

export function createWalRoleCommitWorkerClient(input: {
  projectRoot: string;
  dataPlane: WalDataPlaneActivation;
  analyzeNarrowing: (input: { before: unknown; after: unknown }) => Promise<unknown>;
}): WalRoleCommitWorkerClient {
  // A dedicated child process, not a worker thread: native better-sqlite3
  // addons are safest in their own process, and a crash cannot take the
  // control plane down with it.
  const worker = fork(new URL("./wal-role-commit-worker.ts", import.meta.url).pathname, [], {
    execArgv: ["--import", "tsx"],
    env: { ...process.env, KTX_PROJECT_ROOT: input.projectRoot },
    stdio: ["ignore", "inherit", "inherit", "ipc"]
  });
  let nextId = 1;
  let closed = false;
  const pending = new Map<number, Pending>();
  let readyResolve: (() => void) | undefined;
  let readyReject: ((error: Error) => void) | undefined;
  const ready = new Promise<void>((resolve, reject) => {
    readyResolve = resolve;
    readyReject = reject;
  });
  void ready.catch(() => undefined);

  worker.on("message", (message: {
    type: "result" | "error" | "callback";
    id: number;
    value?: unknown;
    error?: string;
    name?: string;
    payload?: unknown;
  }) => {
    if ((message as { type: string }).type === "ready") {
      readyResolve?.();
      return;
    }
    // `init` failures are reported with id 0 (see worker.ts). Fail the ready
    // handshake fast instead of leaving every request to hit the 60s timeout.
    if (message.type === "error" && message.id === 0) {
      readyReject?.(new Error(message.error ?? "wal_role_commit_worker_init_failed"));
      return;
    }
    if (message.type === "callback") {
      console.error(`[wal-worker-client] callback ${message.name}`);
      void handleCallback(message.name, message.payload)
        .then((value) => worker.send({ type: "callbackResult", id: message.id, value }))
        .catch((error) => worker.send({ type: "callbackResult", id: message.id, error: String(error) }));
      return;
    }
    const entry = pending.get(message.id);
    if (!entry) return;
    pending.delete(message.id);
    clearTimeout(entry.timer);
    if (message.type === "error") entry.reject(new Error(message.error ?? "worker_error"));
    else entry.resolve(message.value);
  });
  worker.on("error", (error) => failAll(error instanceof Error ? error : new Error(String(error))));
  worker.on("exit", (code) => {
    if (!closed) failAll(new Error(`wal_role_commit_worker_exited:${code}`));
  });

  function failAll(error: Error): void {
    readyReject?.(error);
    for (const entry of pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(error);
    }
    pending.clear();
  }

  async function handleCallback(name: string | undefined, payload: unknown): Promise<unknown> {
    const body = (payload ?? {}) as Record<string, unknown>;
    switch (name) {
      case "analyzeNarrowing":
        return await input.analyzeNarrowing(body as { before: unknown; after: unknown });
      case "installGuard":
        return await input.dataPlane.installGuard(body.guard as never);
      case "activatePolicy":
        return await input.dataPlane.activatePolicy(body.notice as never);
      case "confirmCutoff":
        return await input.dataPlane.confirmCutoff(body.guard as never, Number(body.policyRev));
      case "reconcileGuard":
        await input.dataPlane.reconcileGuard(body.guard as never);
        return true;
      case "confirmCurrent":
        return input.dataPlane.confirmCurrent ? await input.dataPlane.confirmCurrent(body.expected as never) : false;
      default:
        throw new Error(`unknown_worker_callback:${name}`);
    }
  }

  async function request<T>(message: Record<string, unknown>, timeoutMs = 60_000): Promise<T> {
    await ready;
    if (closed) return Promise.reject(new Error("wal_role_commit_worker_closed"));
    const id = nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error("wal_role_commit_worker_timeout"));
      }, timeoutMs);
      pending.set(id, { resolve: resolve as (value: unknown) => void, reject, timer });
      worker.send({ ...message, id });
    });
  }

  worker.send({ type: "init", projectRoot: input.projectRoot });

  return {
    submit: (authorization, operation) => request<WalWriteOutcome>({ type: "submit", authorization, operation }),
    replay: (replayInput) => request<WalWriteReplayOutcome>({ type: "replay", input: replayInput }),
    lookup: (operationId) => request<WalOperationLookup>({ type: "lookup", operationId }),
    close() {
      if (closed) return;
      closed = true;
      failAll(new Error("wal_role_commit_worker_closed"));
      worker.send({ type: "close" });
      worker.kill();
    }
  };
}
