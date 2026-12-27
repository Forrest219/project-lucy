/**
 * Process lifecycle blackbox.
 *
 * Writes a periodic heartbeat snapshot to .ktx-ui/runtime-heartbeat.json
 * (atomic .tmp + rename, every 5s), records a process_exit testament on
 * SIGTERM/SIGINT drain (awaited before exit), and performs an autopsy on startup if the
 * previous heartbeat has cleanExit !== true.
 *
 * All file I/O is async (node:fs/promises) to satisfy lint:server-sync-io;
 * none of these paths ever throw or block startup.
 */
import { appendFile, mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { getHeapStatistics } from "node:v8";
import { PROCESS_RUN_ID, recordCausalDiagnostic } from "./causal-diagnostics.js";
import { eventLoopDelaySnapshot } from "./event-loop-delay.js";
import { readCgroupMemoryLimitMb } from "./cgroup-memory.js";
import {
  flattenInFlightForCausalEvidence,
  inFlightCount,
  snapshotInFlightRequests,
  type InFlightSnapshot,
} from "./in-flight-requests.js";

// File names inside .ktx-ui/
const HEARTBEAT_FILE = "runtime-heartbeat.json";
const PREV_HEARTBEAT_FILE = "runtime-heartbeat.prev.json";

export type RuntimeHeartbeat = {
  processRunId: string;
  pid: number;
  startedAt: string;
  updatedAt: string;
  uptimeS: number;
  rssMb: number;
  heapUsedMb: number;
  heapLimitMb?: number;
  externalMb?: number;
  arrayBuffersMb?: number;
  batch?: string;
  generation?: number;
  inFlightOverflow?: number;
  cgroupMemoryLimitMb: number | null;
  eventLoopP99Ms: number;
  eventLoopMaxMs: number;
  inFlightRequests: InFlightSnapshot[];
  cleanExit: boolean;
};

const startedAtMs = Date.now();
const startedAt = new Date(startedAtMs).toISOString();

let ktxUiDir: string | null = null;
let heartbeatTimer: NodeJS.Timeout | null = null;
let timedHeartbeatWrite: Promise<void> | null = null;

function sampleRss() {
  const mem = process.memoryUsage();
  return {
    rssMb: Math.round((mem.rss / 1024 / 1024) * 10) / 10,
    heapUsedMb: Math.round((mem.heapUsed / 1024 / 1024) * 10) / 10,
    heapLimitMb: Math.round(getHeapStatistics().heap_size_limit / 1024 / 1024),
    externalMb: Math.round(mem.external / 1024 / 1024 * 10) / 10,
    arrayBuffersMb: Math.round(mem.arrayBuffers / 1024 / 1024 * 10) / 10,
  };
}

async function buildHeartbeat(cleanExit: boolean, nowMs?: number): Promise<RuntimeHeartbeat> {
  const now = nowMs ?? Date.now();
  const uptimeS = Math.round(((now - startedAtMs) / 1000) * 10) / 10;
  const { p99Ms, maxMs } = eventLoopDelaySnapshot();
  const memory = sampleRss();
  const batch = process.env.LUCY_WEBUI_BATCH;
  const generation = Number(process.env.LUCY_WEBUI_PROCESS_GENERATION);
  const cgroupMemoryLimitMb = await readCgroupMemoryLimitMb();
  const inFlight = snapshotInFlightRequests(now, 64, true);
  return {
    processRunId: PROCESS_RUN_ID,
    pid: process.pid,
    startedAt,
    updatedAt: new Date(now).toISOString(),
    uptimeS,
    ...memory,
    ...(batch && /^\d{10,13}-\d{1,10}-\d{1,10}$/.test(batch) ? { batch } : {}),
    ...(Number.isSafeInteger(generation) && generation > 0 ? { generation } : {}),
    inFlightOverflow: Math.max(0, inFlightCount() - inFlight.length),
    cgroupMemoryLimitMb,
    eventLoopP99Ms: p99Ms,
    eventLoopMaxMs: maxMs,
    inFlightRequests: inFlight,
    cleanExit,
  };
}

async function atomicWriteHeartbeat(dir: string, heartbeat: RuntimeHeartbeat): Promise<void> {
  const filePath = path.join(dir, HEARTBEAT_FILE);
  const tmpPath = `${filePath}.tmp.${process.pid}.${randomUUID().slice(0, 8)}`;
  const content = JSON.stringify(heartbeat, null, 2);
  try {
    await mkdir(dir, { recursive: true });
    await writeFile(tmpPath, content, { encoding: "utf8", mode: 0o600 });
    await rename(tmpPath, filePath);
  } catch {
    try { await unlink(tmpPath); } catch { /* ignore */ }
  }
}

/** Exported paths for the incident-bundle task (T4). */
export function getHeartbeatFilePath(): string | null {
  return ktxUiDir ? path.join(ktxUiDir, HEARTBEAT_FILE) : null;
}

export function getPrevHeartbeatFilePath(): string | null {
  return ktxUiDir ? path.join(ktxUiDir, PREV_HEARTBEAT_FILE) : null;
}

export function getRuntimeBlackboxKtxUiDir(): string | null {
  return ktxUiDir;
}

/**
 * T1 init: performs startup autopsy then starts the heartbeat timer.
 * Must be awaited once during server startup, after projectRoot is known.
 * Never throws.
 */
export async function initRuntimeBlackbox(projectRoot: string): Promise<void> {
  ktxUiDir = path.join(projectRoot, ".ktx-ui");
  const heartbeatPath = path.join(ktxUiDir, HEARTBEAT_FILE);
  const prevPath = path.join(ktxUiDir, PREV_HEARTBEAT_FILE);

  // --- Startup autopsy ---
  try {
    const raw = await readFile(heartbeatPath, "utf8");
    let prev: RuntimeHeartbeat | null = null;
    try {
      prev = JSON.parse(raw) as RuntimeHeartbeat;
    } catch {
      console.warn("[runtime-blackbox] previous heartbeat is corrupt; discarding");
      // Rename so it's reachable from an incident bundle even if corrupt
      try { await rename(heartbeatPath, prevPath); } catch { /* ignore */ }
    }

    if (prev !== null) {
      // Keep prev for incident bundle access regardless of cleanExit
      try { await rename(heartbeatPath, prevPath); } catch { /* ignore */ }

      if (prev.cleanExit !== true) {
        // Unclean exit — write causal diagnostic with flattened evidence
        const inFlight: InFlightSnapshot[] = Array.isArray(prev.inFlightRequests)
          ? (prev.inFlightRequests as InFlightSnapshot[])
          : [];
        const flat = flattenInFlightForCausalEvidence(inFlight);
        const rssMb = typeof prev.rssMb === "number" ? prev.rssMb : null;
        const cgroupMb = prev.cgroupMemoryLimitMb ?? null;
        let memRatio: number | null = null;
        if (rssMb !== null && cgroupMb !== null && cgroupMb > 0) {
          memRatio = Math.round((rssMb / cgroupMb) * 1000) / 1000;
        }
        recordCausalDiagnostic({
          kind: "unclean_exit_detected",
          evidence: {
            prevRunId: typeof prev.processRunId === "string"
              ? prev.processRunId.slice(0, 256)
              : "",
            lastHeartbeatAt: typeof prev.updatedAt === "string" ? prev.updatedAt : "",
            lastRssMb: rssMb,
            cgroupMemoryLimitMb: cgroupMb,
            memoryUtilizationRatio: memRatio,
            lastEventLoopMaxMs: typeof prev.eventLoopMaxMs === "number" ? prev.eventLoopMaxMs : null,
            ...flat,
          },
          projectRoot,
        });
      }
    }
  } catch (error) {
    // ENOENT is expected on first start; anything else we just warn
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      console.warn(
        "[runtime-blackbox] failed to read previous heartbeat:",
        error instanceof Error ? error.message : error
      );
    }
  }

  // Write initial heartbeat
  await atomicWriteHeartbeat(ktxUiDir, await buildHeartbeat(false));

  // Start periodic heartbeat timer (5s, unref so it never keeps process alive)
  if (heartbeatTimer) clearInterval(heartbeatTimer);
  heartbeatTimer = setInterval(() => {
    if (!ktxUiDir || timedHeartbeatWrite) return;
    const dir = ktxUiDir;
    timedHeartbeatWrite = buildHeartbeat(false)
      .then((hb) => atomicWriteHeartbeat(dir, hb))
      .catch(() => { /* heartbeat is best effort */ })
      .finally(() => { timedHeartbeatWrite = null; });
  }, 5_000);
  heartbeatTimer.unref();
}

/**
 * Writes process_exit to causal-diagnostics.jsonl and marks
 * runtime-heartbeat.json cleanExit:true using async I/O (node:fs/promises).
 * Called only from the SIGTERM/SIGINT drain handler (awaited before exit).
 */
export async function recordProcessExitTestament(signalOrReason: string): Promise<void> {
  if (!ktxUiDir) return;
  // The drain after SIGTERM can outlive a heartbeat tick, which would overwrite cleanExit:true.
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
  // Wait for an already in-flight periodic write so it cannot land after cleanExit:true.
  if (timedHeartbeatWrite) {
    try { await timedHeartbeatWrite; } catch { /* ignore */ }
    timedHeartbeatWrite = null;
  }

  const now = Date.now();
  const uptimeS = Math.round(((now - startedAtMs) / 1000) * 10) / 10;
  const { rssMb } = sampleRss();
  const cgroupMemoryLimitMb = await readCgroupMemoryLimitMb();
  const count = inFlightCount();

  const causalPath = path.join(ktxUiDir, "causal-diagnostics.jsonl");
  const entry = {
    ts: new Date(now).toISOString(),
    tsMs: now,
    processRunId: PROCESS_RUN_ID,
    kind: "process_exit",
    evidence: {
      signal: signalOrReason.slice(0, 256),
      uptimeS,
      rssMb,
      cgroupMemoryLimitMb,
      inFlightCount: count,
    },
  };
  try {
    await mkdir(ktxUiDir, { recursive: true });
    await appendFile(causalPath, `${JSON.stringify(entry)}\n`, "utf8");
  } catch {
    // Best effort on exit path
  }

  // Write heartbeat with cleanExit:true
  await atomicWriteHeartbeat(ktxUiDir, await buildHeartbeat(true, now));
}

/** Returns the ISO timestamp at which this process started (constant for process lifetime). */
export function getRuntimeStartedAt(): string {
  return startedAt;
}

/** Stop the heartbeat timer (for clean shutdown / test teardown). */
export function stopRuntimeBlackboxForTests(): void {
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
  timedHeartbeatWrite = null;
  ktxUiDir = null;
}
