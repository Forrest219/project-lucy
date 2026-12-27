import { guardRecoveryJob } from "../recovery/guard-job.js";
/**
 * W1 — WAL role-commit worker.
 *
 * Owns a `better-sqlite3` control-writer connection and executes the exact
 * `WalAccessWriteService` used by the in-process path. Only the DB-heavy
 * `submit` runs here; `analyzeNarrowing` and data-plane guard/activation are
 * callback RPCs handled by the control plane, so the main event loop never
 * executes the SQLite transaction.
 */
import { parentPort } from "node:worker_threads";
import { appendFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { openPrivateAccessWriter } from "../access-store/wal-location.js";
import { resolveWalWorkerLogPath, WAL_WORKER_LOG_PATH_ENV } from "./wal-worker-log-path.js";
import {
  createWalAccessWriteService,
  type WalAccessWriteServicePort,
  type WalOperationLookup,
  type WalWriteAuthorization,
  type WalWriteOperation,
  type WalWriteOutcome,
  type WalWriteReplayOutcome
} from "../access-store/wal-write-service.js";

type CallbackName = "analyzeNarrowing" | "installGuard" | "activatePolicy" | "confirmCutoff" | "reconcileGuard" | "confirmCurrent";
type CallbackRequest = { type: "callback"; id: number; name: CallbackName; payload: unknown };
type CallbackResult = { type: "callbackResult"; id: number; value?: unknown; error?: string };
type InitMessage = { type: "init"; projectRoot: string };
type SubmitMessage = { type: "submit"; id: number; authorization: WalWriteAuthorization; operation: WalWriteOperation };
type ReplayMessage = { type: "replay"; id: number; input: { operationId: string; actor: string; requestDigest: string } };
type LookupMessage = { type: "lookup"; id: number; operationId: string };
type CloseMessage = { type: "close" };
type Incoming = CallbackResult | InitMessage | SubmitMessage | ReplayMessage | LookupMessage | CloseMessage;

type WorkerPort = {
  postMessage(message: unknown): void;
  on(event: "message", handler: (message: Incoming) => void): void;
};
const port: WorkerPort = parentPort ?? {
  postMessage: (message) => {
    process.send?.(message);
  },
  on: (_event, handler) => {
    process.on("message", handler as (message: unknown) => void);
  }
};
let logPath = resolveWalWorkerLogPath();
function log(message: string): void {
  // Best-effort diagnostics only; never blocks the worker.
  const target = logPath;
  void mkdir(path.dirname(target), { recursive: true })
    .then(() => appendFile(target, `${new Date().toISOString()} ${message}\n`))
    .catch(() => undefined);
}
log("boot");

let service: WalAccessWriteServicePort | undefined;
let closeWriter: (() => void) | undefined;
let nextCallbackId = 1;
const pendingCallbacks = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }>();

function callback(name: CallbackName, payload: unknown, timeoutMs = 30_000): Promise<unknown> {
  const id = nextCallbackId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingCallbacks.delete(id);
      reject(new Error(`worker callback timeout: ${name}`));
    }, timeoutMs);
    pendingCallbacks.set(id, { resolve, reject, timer });
    port.postMessage({ type: "callback", id, name, payload } satisfies CallbackRequest);
  });
}

function reply(type: "result" | "error", id: number, value?: unknown, error?: string): void {
  port.postMessage({ type, id, value, error });
}

async function init(message: InitMessage): Promise<void> {
  // When neither an explicit path nor KTX_PROJECT_ROOT was inherited, bind the
  // worker log to the project root carried by the init message.
  if (!process.env[WAL_WORKER_LOG_PATH_ENV]?.trim() && !process.env.KTX_PROJECT_ROOT?.trim() && message.projectRoot) {
    logPath = path.join(path.resolve(message.projectRoot), ".ktx-ui", "wal-worker.log");
  }
  log(`init projectRoot=${message.projectRoot}`);
  const writer = await openPrivateAccessWriter(message.projectRoot);
  closeWriter = () => writer.close();
  const dataPlane = {
    installGuard: (guard: unknown) => callback("installGuard", { guard }),
    activatePolicy: (notice: unknown) => callback("activatePolicy", { notice }),
    confirmCutoff: (guard: unknown, policyRev: number) => callback("confirmCutoff", { guard, policyRev }),
    reconcileGuard: (guard: unknown) => callback("reconcileGuard", { guard }),
  } as never;
  service = createWalAccessWriteService(writer, {
    dataPlane,
    async analyzeNarrowing(input) {
      return await callback("analyzeNarrowing", input) as never;
    }
  });
  log("ready");
  port.postMessage({ type: "ready" });
}

port.on("message", (message: Incoming) => {
  if (message.type === "callbackResult") {
    const pending = pendingCallbacks.get(message.id);
    if (!pending) return;
    pendingCallbacks.delete(message.id);
    clearTimeout(pending.timer);
    if (message.error) pending.reject(new Error(message.error));
    else pending.resolve(message.value);
    return;
  }
  if (message.type === "init") {
    guardRecoveryJob("wal-role-commit", () => init(message), undefined, message.projectRoot).catch((error) => {
      log(`init failed ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
      reply("error", 0, undefined, String(error));
    });
    return;
  }
  if (message.type === "close") {
    closeWriter?.();
    process.exit(0);
  }
  if (!service) {
    reply("error", message.id, undefined, "worker_not_initialized");
    return;
  }
  if (message.type === "submit") {
    log(`submit start op=${message.operation.operationId}`);
    const writer = service;
    guardRecoveryJob("wal-role-commit", () => writer.submit(message.authorization, message.operation))
      .then((outcome: WalWriteOutcome) => {
        log(`submit done op=${message.operation.operationId}`);
        reply("result", message.id, outcome);
      })
      .catch((error) => {
        log(`submit failed ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
        reply("error", message.id, undefined, String(error));
      });
    return;
  }
  if (message.type === "replay") {
    const writer = service;
    guardRecoveryJob("wal-role-commit", async () => writer.replay(message.input))
      .then((outcome: WalWriteReplayOutcome) => reply("result", message.id, outcome))
      .catch(error => reply("error", message.id, undefined, String(error)));
    return;
  }
  if (message.type === "lookup") {
    try {
      const outcome: WalOperationLookup = service.lookup(message.operationId);
      reply("result", message.id, outcome);
    } catch (error) {
      reply("error", message.id, undefined, String(error));
    }
  }
});
