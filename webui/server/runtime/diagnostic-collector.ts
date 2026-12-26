import { fork } from "node:child_process";
import { stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { boundedNodeChildEnv } from "./bounded-child-env.js";
import type { ContentLayoutStatus } from "../content-layout.js";
import type { KtxRuntimeStatus } from "../ktx-runtime.js";
import type { ExecutionProbeResult, readMcpRuntimeStatus } from "../admin/mcp-runtime.js";
import type { ExecutionRuntimeObservation } from "../mcp-runtime-state.js";
import {
  createOpsStepId,
  getOpsStepJournal,
  type OpsOperation,
  type OpsReasonCode,
  type OpsStepName
} from "./ops-step-journal.js";

export type DiagnosticStepHold = {
  steps: OpsStepName[];
  holdMs: number;
};

export type DiagnosticCollectorInput = {
  opId?: string;
  probe?: ExecutionProbeResult;
  observations: ExecutionRuntimeObservation[];
  ktxRuntime: KtxRuntimeStatus;
  contentLayout?: ContentLayoutStatus;
  uatHold?: DiagnosticStepHold;
};

export type DiagnosticCollectorResult = {
  contentLayout?: ContentLayoutStatus;
  ktxRuntime: KtxRuntimeStatus;
  execution: Awaited<ReturnType<typeof readMcpRuntimeStatus>>["execution"];
};

export type DiagnosticStepEvent = {
  type: "diagnostic-ops-step";
  op: OpsOperation;
  opId: string;
  step: OpsStepName;
  phase: "enter" | "leave" | "fail";
  reasonCode?: OpsReasonCode;
};

export type DiagnosticStepAck = {
  type: "diagnostic-ops-step-ack";
  opId: string;
  step: OpsStepName;
  phase: "enter";
};

export type DiagnosticCollectorDependencies = {
  fork?: typeof fork;
  journal?: ReturnType<typeof getOpsStepJournal>;
  createOpId?: typeof createOpsStepId;
  /** Test seam: wall clock used by the cooldown state machine. */
  now?: () => number;
  /** Test seam: minimum interval between collector starts (default 30s). */
  cooldownMs?: number;
  /** Test seam: force the production single-flight + cooldown gate with injected dependencies. */
  productionGate?: boolean;
};

export type DiagnosticWorkerLaunch = {
  path: string;
  execArgv: string[];
};

const DIAGNOSTIC_STEPS = new Set<OpsStepName>([
  "read_project",
  "read_ktx_yaml",
  "read_catalog_reloads",
  "read_reload_state",
  "probe_execution"
]);
const OPS_REASON_CODES = new Set<OpsReasonCode>([
  "timeout",
  "io_error",
  "aborted",
  "missing",
  "unreadable",
  "too_large",
  "permission",
  "ambiguous"
]);

function asStepEvent(message: unknown): DiagnosticStepEvent | undefined {
  if (!message || typeof message !== "object" || Array.isArray(message)) return undefined;
  const record = message as Partial<DiagnosticStepEvent>;
  if (record.type !== "diagnostic-ops-step") return undefined;
  if (record.op !== "diagnostic_collect" || typeof record.opId !== "string") return undefined;
  if (!record.step || !DIAGNOSTIC_STEPS.has(record.step)) return undefined;
  if (record.phase !== "enter" && record.phase !== "leave" && record.phase !== "fail") return undefined;
  return record as DiagnosticStepEvent;
}

export const DIAGNOSTIC_COLLECT_COOLDOWN_MS = 30_000;
const COMPILED_WORKER_RELATIVE_PATH = "../../dist/runtime-js/diagnostic-collector-worker.mjs";
let diagnosticCollectInFlight: Promise<DiagnosticCollectorResult> | null = null;
let diagnosticCollectLastResult: DiagnosticCollectorResult | undefined;
let diagnosticCollectLastFinishedAt = 0;
let diagnosticCollectSkippedInFlight = 0;

/** Error returned when a collect is refused because the cooldown window is active. */
export class DiagnosticCollectorCooldownError extends Error {
  readonly code = "DIAGNOSTIC_COLLECT_COOLDOWN";
  constructor(cooldownRemainingMs: number) {
    super(`diagnostic collection skipped during cooldown (${cooldownRemainingMs}ms remaining)`);
    this.name = "DiagnosticCollectorCooldownError";
  }
}

/** Remaining minimum cooldown after the last attempt (success OR failure). */
export function diagnosticCollectCooldownRemainingMs(nowMs = Date.now()): number {
  if (diagnosticCollectLastFinishedAt <= 0) return 0;
  return Math.max(0, DIAGNOSTIC_COLLECT_COOLDOWN_MS - (nowMs - diagnosticCollectLastFinishedAt));
}

export function readDiagnosticCollectorGate(): {
  inFlight: boolean;
  skippedInFlight: number;
  lastFinishedAt: number;
  cooldownRemainingMs: number;
} {
  return {
    inFlight: diagnosticCollectInFlight !== null,
    skippedInFlight: diagnosticCollectSkippedInFlight,
    lastFinishedAt: diagnosticCollectLastFinishedAt,
    cooldownRemainingMs: diagnosticCollectCooldownRemainingMs()
  };
}

/** Count a trigger refused by the service-level single-flight / cooldown gate. */
export function noteDiagnosticCollectorSkip(): void {
  diagnosticCollectSkippedInFlight += 1;
}

export function resetDiagnosticCollectorGateForTests(): void {
  diagnosticCollectInFlight = null;
  diagnosticCollectLastResult = undefined;
  diagnosticCollectLastFinishedAt = 0;
  diagnosticCollectSkippedInFlight = 0;
}

/**
 * Resolve which worker entry a diagnostic child runs. The webui build ships a
 * precompiled bundle at `dist/runtime-js/diagnostic-collector-worker.mjs`; it
 * starts with plain `node` (no tsx transform of the server module graph), which
 * keeps cold child startup well under the 5s collect deadline on 2C throttled
 * containers. Dev / Vitest fall back to the TypeScript entry through tsx.
 */
async function pathExists(filePath: string): Promise<boolean> {
  try {
    await stat(filePath);
    return true;
  } catch {
    return false;
  }
}

export function resolveDiagnosticWorkerLaunch(
  options: { compiledPath?: string; sourcePath?: string; preferCompiled?: boolean; compiledExists?: boolean } = {}
): DiagnosticWorkerLaunch {
  const compiledPath = options.compiledPath
    ?? fileURLToPath(new URL(COMPILED_WORKER_RELATIVE_PATH, import.meta.url));
  const sourcePath = options.sourcePath
    ?? fileURLToPath(new URL("./diagnostic-collector-worker.ts", import.meta.url));
  const preferCompiled = options.preferCompiled ?? process.env.VITEST !== "true";
  const compiledExists = options.compiledExists ?? false;
  if (preferCompiled && compiledExists) {
    return { path: compiledPath, execArgv: [] };
  }
  return { path: sourcePath, execArgv: ["--import", import.meta.resolve("tsx")] };
}

/**
 * Production entry: probe the precompiled worker bundle asynchronously (the
 * server-side sync-I/O ratchet forbids existsSync on the hot path).
 */
export async function resolveDiagnosticWorkerLaunchAsync(
  options: { compiledPath?: string; sourcePath?: string; preferCompiled?: boolean; compiledExists?: boolean } = {}
): Promise<DiagnosticWorkerLaunch> {
  if (options.compiledExists !== undefined) return resolveDiagnosticWorkerLaunch(options);
  const preferCompiled = options.preferCompiled ?? process.env.VITEST !== "true";
  if (!preferCompiled) return resolveDiagnosticWorkerLaunch({ ...options, compiledExists: false });
  const compiledPath = options.compiledPath
    ?? fileURLToPath(new URL(COMPILED_WORKER_RELATIVE_PATH, import.meta.url));
  const compiledExists = await pathExists(compiledPath);
  return resolveDiagnosticWorkerLaunch({ ...options, preferCompiled, compiledExists });
}

/** The permit's Promise settles on child close, never merely on abort/message. */
export function collectDiagnosticIo(
  signal: AbortSignal,
  input: DiagnosticCollectorInput,
  dependencies: DiagnosticCollectorDependencies = {}
): Promise<DiagnosticCollectorResult> {
  const productionGate = dependencies.productionGate ?? (!dependencies.fork && !dependencies.journal);
  const now = dependencies.now ?? Date.now;
  const cooldownMs = dependencies.cooldownMs ?? DIAGNOSTIC_COLLECT_COOLDOWN_MS;
  if (productionGate) {
    if (diagnosticCollectInFlight) {
      diagnosticCollectSkippedInFlight += 1;
      return diagnosticCollectInFlight;
    }
    // The cooldown applies after BOTH success and failure/timeout: a child that
    // was aborted at the deadline must not be re-forked on the next 10s tick.
    if (diagnosticCollectLastFinishedAt > 0 && now() - diagnosticCollectLastFinishedAt < cooldownMs) {
      diagnosticCollectSkippedInFlight += 1;
      if (diagnosticCollectLastResult) return Promise.resolve(diagnosticCollectLastResult);
      const remaining = Math.max(0, cooldownMs - (now() - diagnosticCollectLastFinishedAt));
      return Promise.reject(new DiagnosticCollectorCooldownError(remaining));
    }
  }
  const run = collectDiagnosticIoUncoalesced(signal, input, dependencies);
  if (!productionGate) return run;
  diagnosticCollectInFlight = run.then(
    (result) => {
      diagnosticCollectLastResult = result;
      diagnosticCollectLastFinishedAt = now();
      diagnosticCollectInFlight = null;
      return result;
    },
    (error) => {
      // Failure / timeout still closes the cooldown window.
      diagnosticCollectLastFinishedAt = now();
      diagnosticCollectInFlight = null;
      throw error;
    }
  );
  return diagnosticCollectInFlight;
}

async function collectDiagnosticIoUncoalesced(
  signal: AbortSignal,
  input: DiagnosticCollectorInput,
  dependencies: DiagnosticCollectorDependencies = {}
): Promise<DiagnosticCollectorResult> {
  signal.throwIfAborted();
  const opId = input.opId ?? (dependencies.createOpId ?? createOpsStepId)();
  const journal = dependencies.journal ?? getOpsStepJournal();
  const forkProcess = dependencies.fork ?? fork;
  // Tests inject a fake `fork`; keep their synchronous spawn semantics. The
  // production path probes the compiled bundle asynchronously.
  const testInjectedFork = dependencies.fork !== undefined || process.env.VITEST === "true";
  const launch = testInjectedFork
    ? resolveDiagnosticWorkerLaunch({ preferCompiled: false })
    : await resolveDiagnosticWorkerLaunchAsync();
  return new Promise((resolve, reject) => {
    const child = forkProcess(launch.path, [], {
      execArgv: launch.execArgv,
      env: boundedNodeChildEnv(),
      detached: process.platform !== "win32",
      stdio: ["ignore", "ignore", "ignore", "ipc"]
    });
    const steps = new Map<OpsStepName, "entered" | "terminal">();
    let result: DiagnosticCollectorResult | undefined;
    let failed = false;
    let aborted = false;
    let closed = false;

    const writeStep = (
      step: OpsStepName,
      phase: "enter" | "leave" | "fail",
      reasonCode?: OpsReasonCode
    ) => {
      try {
        journal.writeStep({
          op: "diagnostic_collect",
          opId,
          step,
          phase,
          ...(reasonCode ? { reasonCode } : {})
        });
      } catch {
        // Journal failures must not change diagnostic collection.
      }
    };

    const abortOpenSteps = (): boolean => {
      let abortedAny = false;
      for (const [step, state] of steps) {
        if (state !== "entered") continue;
        steps.set(step, "terminal");
        abortedAny = true;
        writeStep(step, "fail", "aborted");
      }
      return abortedAny;
    };

    let killEscalation: ReturnType<typeof setTimeout> | undefined;
    const signalChild = (signal: NodeJS.Signals) => {
      if (child.pid && process.platform !== "win32") {
        try { process.kill(-child.pid, signal); } catch { child.kill(signal); }
      } else child.kill(signal);
    };
    const stop = () => {
      // IPC failure may follow abort. Keep the first TERM deadline and never signal a closed child.
      if (aborted || closed) return;
      aborted = true;
      // REQ-0316 G-04: SIGTERM, wait 3s, then SIGKILL.
      signalChild("SIGTERM");
      killEscalation = setTimeout(() => {
        if (closed) return;
        console.warn(`[diagnostic-collector] escalate pid=${child.pid} signal=SIGKILL`);
        signalChild("SIGKILL");
      }, 3_000);
      killEscalation.unref?.();
    };
    const failAndStop = () => {
      failed = true;
      abortOpenSteps();
      stop();
    };
    const sendEnterAck = (step: OpsStepName) => {
      const ack: DiagnosticStepAck = { type: "diagnostic-ops-step-ack", opId, step, phase: "enter" };
      try {
        child.send(ack, (error) => { if (error) failAndStop(); });
      } catch {
        failAndStop();
      }
    };

    const onAbort = () => {
      abortOpenSteps();
      stop();
    };
    signal.addEventListener("abort", onAbort, { once: true });
    child.on("error", failAndStop);
    child.on("disconnect", () => {
      const hasOpenSteps = [...steps.values()].some((state) => state === "entered");
      if (!result || hasOpenSteps) failAndStop();
    });
    child.on("message", (message: unknown) => {
      if (closed) return;
      const event = asStepEvent(message);
      if (event) {
        if (event.opId !== opId) return;
        const state = steps.get(event.step);
        if (event.phase === "enter") {
          if (state || aborted || signal.aborted) return;
          steps.set(event.step, "entered");
          writeStep(event.step, "enter");
          sendEnterAck(event.step);
          return;
        }
        if (state !== "entered") return;
        steps.set(event.step, "terminal");
        const reasonCode = event.phase === "fail"
          ? event.reasonCode && OPS_REASON_CODES.has(event.reasonCode) ? event.reasonCode : "unreadable"
          : undefined;
        writeStep(event.step, event.phase, reasonCode);
        return;
      }

      const record = message as { ok?: boolean; data?: DiagnosticCollectorResult; stage?: string };
      if (record.stage) console.info(`[diagnostic-collector] stage=${record.stage} pid=${child.pid}`);
      else if (record.ok && record.data) result = record.data;
      else failed = true;
    });
    child.once("close", (code, terminationSignal) => {
      closed = true;
      if (killEscalation) clearTimeout(killEscalation);
      if (abortOpenSteps()) failed = true;
      signal.removeEventListener("abort", onAbort);
      console.info(`[diagnostic-collector] closed pid=${child.pid} aborted=${aborted} code=${code} signal=${terminationSignal}`);
      if (aborted || signal.aborted) reject(new Error("diagnostic collection aborted after process exit"));
      else if (failed || code !== 0 || !result) reject(new Error("diagnostic collection failed"));
      else resolve(result);
    });
    // A parent crash/disconnect is also terminal for this detached reader.
    child.send({ ...input, opId }, (error) => { if (error) failAndStop(); });
    if (signal.aborted) {
      abortOpenSteps();
      stop();
    }
  });
}
