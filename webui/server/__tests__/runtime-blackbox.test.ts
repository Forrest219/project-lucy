/**
 * REQ-0297 T1 — SC-01 (process_exit testament) and SC-02 (startup autopsy + cgroup).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, readFile, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import os from "node:os";
import { registerInFlight, unregisterInFlight } from "../runtime/in-flight-requests";

// --- cgroup-memory tests (H1) ---
import {
  configureCgroupPathsForTests,
  readCgroupMemoryLimitBytes,
  readCgroupMemoryLimitMb,
} from "../runtime/cgroup-memory";

// --- process-drain testament callback ---
import {
  resetProcessDrainForTests,
  getProcessDrain,
  markProcessServing,
  setProcessExitTestament,
  getProcessDrainSigtermHandlerForTests,
} from "../runtime/process-drain";

// --- runtime-blackbox ---
import {
  initRuntimeBlackbox,
  recordProcessExitTestament,
  stopRuntimeBlackboxForTests,
  getHeartbeatFilePath,
} from "../runtime/runtime-blackbox";

// --- causal-diagnostics ---
import {
  flushCausalDiagnosticsForTests,
  configureCausalDiagnosticsForTests,
  readCausalDiagnostics,
  PROCESS_RUN_ID,
  type CausalDiagnosticKind,
} from "../runtime/causal-diagnostics";

let tmpDir: string;

beforeEach(async () => {
  tmpDir = await mkdtemp(path.join(tmpdir(), "runtime-blackbox-test-"));
  // Redirect causal diagnostics ring to temp dir
  configureCausalDiagnosticsForTests({
    filePath: path.join(tmpDir, ".ktx-ui", "causal-diagnostics.jsonl"),
  });
  resetProcessDrainForTests();
});

afterEach(async () => {
  stopRuntimeBlackboxForTests();
  configureCgroupPathsForTests({ v2: null, v1: null });
  configureCausalDiagnosticsForTests({ filePath: null });
  resetProcessDrainForTests();
  await rm(tmpDir, { recursive: true, force: true });
});

// ─── cgroup v2 ──────────────────────────────────────────────────────────────

it("bounds correlated heartbeat samples and records process memory separately", async () => {
  const ids = ["unsafe?query=secret", ...Array.from({ length: 65 }, (_, n) => "req-" + n)];
  try {
    for (const requestId of ids) registerInFlight({ requestId, method: "POST", route: "/mcp", startMs: Date.now() });
    await initRuntimeBlackbox(tmpDir);
    const text = await readFile(getHeartbeatFilePath()!, "utf8");
    const hb = JSON.parse(text);
    expect(text).not.toContain("secret");
    expect(hb.inFlightRequests).toHaveLength(64);
    expect(hb.inFlightRequests[1].requestId).toBe("req-0");
    expect(hb.inFlightOverflow).toBe(2);
    expect(hb.heapLimitMb).toBeGreaterThan(0);
    expect(hb.externalMb).toBeGreaterThanOrEqual(hb.arrayBuffersMb);
  } finally {
    for (const id of ids) unregisterInFlight(id);
  }
});

describe("cgroup v2 reader", () => {
  it("reads a numeric byte limit", async () => {
    const f = path.join(tmpDir, "cgroup-v2-limit");
    await writeFile(f, "2147483648\n"); // 2 GiB
    configureCgroupPathsForTests({ v2: f, v1: "/dev/null/nonexistent" });
    expect(await readCgroupMemoryLimitBytes()).toBe(2147483648);
    expect(await readCgroupMemoryLimitMb()).toBe(2048);
  });

  it("returns null when value is 'max'", async () => {
    const f = path.join(tmpDir, "cgroup-v2-max");
    await writeFile(f, "max\n");
    configureCgroupPathsForTests({ v2: f, v1: "/dev/null/nonexistent" });
    expect(await readCgroupMemoryLimitBytes()).toBeNull();
  });

  it("returns null for huge sentinel value (≥ 2^60)", async () => {
    const f = path.join(tmpDir, "cgroup-v2-sentinel");
    await writeFile(f, String(2 ** 62)); // well above real DRAM
    configureCgroupPathsForTests({ v2: f, v1: "/dev/null/nonexistent" });
    expect(await readCgroupMemoryLimitBytes()).toBeNull();
  });
});

// ─── cgroup v1 fallback ──────────────────────────────────────────────────────

describe("cgroup v1 fallback", () => {
  it("falls back to v1 when v2 is missing", async () => {
    const f = path.join(tmpDir, "cgroup-v1-limit");
    await writeFile(f, "1073741824\n"); // 1 GiB
    configureCgroupPathsForTests({ v2: "/dev/null/nonexistent-v2", v1: f });
    expect(await readCgroupMemoryLimitBytes()).toBe(1073741824);
  });

  it("returns null when both paths are missing", async () => {
    configureCgroupPathsForTests({
      v2: "/dev/null/no-cgroup-v2",
      v1: "/dev/null/no-cgroup-v1",
    });
    expect(await readCgroupMemoryLimitBytes()).toBeNull();
  });
});

// ─── SC-01: process_exit testament ──────────────────────────────────────────

describe("SC-01: process_exit testament via drain signal handler", () => {
  it("writes process_exit and sets cleanExit:true when SIGTERM handler is called", async () => {
    const projectRoot = tmpDir;
    await mkdir(path.join(projectRoot, ".ktx-ui"), { recursive: true });

    await initRuntimeBlackbox(projectRoot);
    setProcessExitTestament(recordProcessExitTestament);

    // Simulate signal handler: call beginInstanceShutdown directly (do NOT kill test runner)
    markProcessServing();
    const drain = getProcessDrain();
    await drain.beginInstanceShutdown({ reason: "SIGTERM" });

    // Wait for async causal write to settle
    await flushCausalDiagnosticsForTests();

    // Verify process_exit in causal ring
    const result = await readCausalDiagnostics({ projectRoot });
    const exits = result.entries.filter((e) => e.kind === "process_exit");
    expect(exits.length).toBeGreaterThanOrEqual(1);
    const exitEntry = exits[0]!;
    expect(exitEntry.evidence?.signal).toMatch(/SIGTERM/i);
    expect(typeof exitEntry.evidence?.uptimeS).toBe("number");
    expect(typeof exitEntry.evidence?.rssMb).toBe("number");
    expect("inFlightCount" in (exitEntry.evidence ?? {})).toBe(true);

    // Verify heartbeat cleanExit:true
    const hbPath = path.join(projectRoot, ".ktx-ui", "runtime-heartbeat.json");
    const hbContent = await readFile(hbPath, "utf8");
    const hb = JSON.parse(hbContent);
    expect(hb.cleanExit).toBe(true);
    expect(hb.processRunId).toBe(PROCESS_RUN_ID);
  });

  it("heartbeat ticks after the testament do not overwrite cleanExit:true", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      await mkdir(path.join(tmpDir, ".ktx-ui"), { recursive: true });
      await initRuntimeBlackbox(tmpDir);
      await recordProcessExitTestament("SIGTERM");
      vi.advanceTimersByTime(20_000);
      const hb = JSON.parse(await readFile(path.join(tmpDir, ".ktx-ui", "runtime-heartbeat.json"), "utf8"));
      expect(hb.cleanExit).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

// ─── SC-02: startup autopsy ──────────────────────────────────────────────────

describe("SC-02: unclean_exit_detected autopsy on startup", () => {
  it("writes unclean_exit_detected when previous heartbeat has cleanExit:false", async () => {
    const projectRoot = tmpDir;
    const ktxDir = path.join(projectRoot, ".ktx-ui");
    await mkdir(ktxDir, { recursive: true });

    // Write a fake previous heartbeat with cleanExit:false
    const fakeHeartbeat = {
      processRunId: "prev-run-id-123",
      pid: 99999,
      startedAt: "2026-12-21T18:38:00.000Z",
      updatedAt: "2026-12-21T18:46:00.000Z",
      uptimeS: 480,
      rssMb: 850,
      heapUsedMb: 400,
      cgroupMemoryLimitMb: 1024,
      eventLoopP99Ms: 5,
      eventLoopMaxMs: 1250,
      inFlightRequests: [
        { route: "/api/admin/audit", method: "GET", elapsedMs: 29000 },
        { route: "/api/livez", method: "GET", elapsedMs: 1 },
      ],
      cleanExit: false,
    };
    await writeFile(
      path.join(ktxDir, "runtime-heartbeat.json"),
      JSON.stringify(fakeHeartbeat, null, 2),
      "utf8"
    );

    // Run init (should detect unclean exit)
    await initRuntimeBlackbox(projectRoot);

    // Flush async causal write
    await flushCausalDiagnosticsForTests();

    // Verify unclean_exit_detected
    const result = await readCausalDiagnostics({ projectRoot });
    const autopsies = result.entries.filter((e) => e.kind === "unclean_exit_detected");
    expect(autopsies.length).toBeGreaterThanOrEqual(1);
    const a = autopsies[0]!;
    expect(a.evidence?.prevRunId).toBe("prev-run-id-123");
    expect(a.evidence?.lastHeartbeatAt).toBe("2026-12-21T18:46:00.000Z");
    expect(a.evidence?.lastRssMb).toBe(850);
    expect(a.evidence?.cgroupMemoryLimitMb).toBe(1024);
    expect(a.evidence?.lastEventLoopMaxMs).toBe(1250);
    expect(a.evidence?.inFlightCount).toBe(2);
    expect(a.evidence?.topInFlightRoute).toBe("/api/admin/audit");
    expect(a.evidence?.topInFlightMethod).toBe("GET");
    expect(typeof a.evidence?.topInFlightElapsedMs).toBe("number");
    expect(typeof a.evidence?.memoryUtilizationRatio).toBe("number");
    // inFlightSummary must be a string ≤256 chars
    const summary = a.evidence?.inFlightSummary;
    if (summary !== null && summary !== undefined) {
      expect(typeof summary).toBe("string");
      expect((summary as string).length).toBeLessThanOrEqual(256);
    }

    // Previous heartbeat should be renamed to .prev.json
    const prevPath = path.join(ktxDir, "runtime-heartbeat.prev.json");
    const prevContent = await readFile(prevPath, "utf8");
    const prev = JSON.parse(prevContent);
    expect(prev.processRunId).toBe("prev-run-id-123");
  });

  it("does NOT write unclean_exit_detected when previous heartbeat has cleanExit:true", async () => {
    const projectRoot = tmpDir;
    const ktxDir = path.join(projectRoot, ".ktx-ui");
    await mkdir(ktxDir, { recursive: true });

    const cleanHeartbeat = {
      processRunId: "clean-run-id",
      pid: 12345,
      startedAt: "2026-12-21T18:00:00.000Z",
      updatedAt: "2026-12-21T18:30:00.000Z",
      uptimeS: 1800,
      rssMb: 400,
      heapUsedMb: 200,
      cgroupMemoryLimitMb: 1024,
      eventLoopP99Ms: 1,
      eventLoopMaxMs: 5,
      inFlightRequests: [],
      cleanExit: true,
    };
    await writeFile(
      path.join(ktxDir, "runtime-heartbeat.json"),
      JSON.stringify(cleanHeartbeat, null, 2),
      "utf8"
    );

    await initRuntimeBlackbox(projectRoot);
    await flushCausalDiagnosticsForTests();

    const result = await readCausalDiagnostics({ projectRoot });
    const autopsies = result.entries.filter((e) => e.kind === "unclean_exit_detected");
    expect(autopsies.length).toBe(0);
  });

  it("does NOT crash when previous heartbeat is corrupt JSON", async () => {
    const projectRoot = tmpDir;
    const ktxDir = path.join(projectRoot, ".ktx-ui");
    await mkdir(ktxDir, { recursive: true });

    await writeFile(path.join(ktxDir, "runtime-heartbeat.json"), "{ invalid json !!!!", "utf8");

    // Should not throw
    await expect(initRuntimeBlackbox(projectRoot)).resolves.toBeUndefined();
  });

  it("does NOT crash when no previous heartbeat exists (first boot)", async () => {
    await expect(initRuntimeBlackbox(tmpDir)).resolves.toBeUndefined();
  });
});

// ─── Heartbeat shape ─────────────────────────────────────────────────────────

describe("heartbeat shape", () => {
  it("written heartbeat contains required fields", async () => {
    await initRuntimeBlackbox(tmpDir);
    const hbPath = path.join(tmpDir, ".ktx-ui", "runtime-heartbeat.json");
    const raw = await readFile(hbPath, "utf8");
    const hb = JSON.parse(raw);
    expect(hb.processRunId).toBe(PROCESS_RUN_ID);
    expect(hb.pid).toBe(process.pid);
    expect(typeof hb.startedAt).toBe("string");
    expect(typeof hb.updatedAt).toBe("string");
    expect(typeof hb.uptimeS).toBe("number");
    expect(typeof hb.rssMb).toBe("number");
    expect(typeof hb.heapUsedMb).toBe("number");
    expect("cgroupMemoryLimitMb" in hb).toBe(true); // null or number
    expect(typeof hb.eventLoopP99Ms).toBe("number");
    expect(typeof hb.eventLoopMaxMs).toBe("number");
    expect(Array.isArray(hb.inFlightRequests)).toBe(true);
    expect(hb.cleanExit).toBe(false);
  });
});

// ─── F9: SIGTERM signal name ──────────────────────────────────────────────────

describe("F9: SIGTERM handler writes signal:SIGTERM (not 'signal')", () => {
  it("process_exit evidence.signal is 'SIGTERM' when SIGTERM handler is invoked", async () => {
    const projectRoot = tmpDir;
    await mkdir(path.join(projectRoot, ".ktx-ui"), { recursive: true });

    await initRuntimeBlackbox(projectRoot);
    setProcessExitTestament(recordProcessExitTestament);
    markProcessServing();

    // Call the actual bound SIGTERM handler (LUCY_PROCESS_DRAIN_NO_EXIT=1 prevents process.exit)
    const sigtermHandler = getProcessDrainSigtermHandlerForTests();
    sigtermHandler();

    // Wait for async drain (awaits the async testament) + causal write
    await getProcessDrain().beginInstanceShutdown();
    await flushCausalDiagnosticsForTests();

    const result = await readCausalDiagnostics({ projectRoot });
    const exits = result.entries.filter((e) => e.kind === "process_exit");
    expect(exits.length).toBeGreaterThanOrEqual(1);
    // F9: must be the actual signal name, not the generic "signal"
    expect(exits[0]!.evidence?.signal).toBe("SIGTERM");
  });
});

// ─── CausalDiagnosticKind type coverage ──────────────────────────────────────

describe("CausalDiagnosticKind includes new kinds", () => {
  it("process_exit, unclean_exit_detected, event_loop_stall are valid kinds", () => {
    // Type-level check: these should be assignable to CausalDiagnosticKind
    const kinds: CausalDiagnosticKind[] = [
      "process_exit",
      "unclean_exit_detected",
      "event_loop_stall",
      "role_save",
    ];
    expect(kinds).toHaveLength(4);
  });
});
