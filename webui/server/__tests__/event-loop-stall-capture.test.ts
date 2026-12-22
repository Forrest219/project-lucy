/**
 * REQ-0297 T3 — SC-05: event loop stall detection, threshold, and cooldown.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import {
  initEventLoopStallDetection,
  triggerStallCheckForTests,
  resetEventLoopStallForTests,
  getStallDetectionStateForTests,
} from "../runtime/event-loop-delay";
import {
  flushCausalDiagnosticsForTests,
  configureCausalDiagnosticsForTests,
  readCausalDiagnostics,
} from "../runtime/causal-diagnostics";

let tmpDir: string;

beforeEach(async () => {
  tmpDir = await mkdtemp(path.join(tmpdir(), "stall-test-"));
  configureCausalDiagnosticsForTests({
    filePath: path.join(tmpDir, "causal-diagnostics.jsonl"),
  });
  resetEventLoopStallForTests({ thresholdMs: 1000 });
});

afterEach(async () => {
  resetEventLoopStallForTests();
  configureCausalDiagnosticsForTests({ filePath: null });
  await rm(tmpDir, { recursive: true, force: true });
});

// ─── SC-05: stall detection ───────────────────────────────────────────────────

describe("SC-05: event_loop_stall detection", () => {
  it("writes event_loop_stall when elapsed >= threshold", async () => {
    // Inject a stall of 1500ms (threshold = 1000ms)
    await triggerStallCheckForTests(250, 1750); // 1750 - 250 = 1500ms stall

    await flushCausalDiagnosticsForTests();

    const result = await readCausalDiagnostics({
      projectRoot: tmpDir,
      kind: "event_loop_stall",
    });
    expect(result.entries.length).toBeGreaterThanOrEqual(1);
    const stall = result.entries[0]!;
    expect(stall.kind).toBe("event_loop_stall");
    expect(typeof stall.evidence?.stallMs).toBe("number");
    expect((stall.evidence?.stallMs as number)).toBeGreaterThanOrEqual(1000);
    expect(typeof stall.evidence?.rssMb).toBe("number");
    expect("cgroupMemoryLimitMb" in (stall.evidence ?? {})).toBe(true);
    expect(typeof stall.evidence?.inFlightCount).toBe("number");
  });

  it("does NOT write stall when elapsed < threshold", async () => {
    // Only 300ms stall (threshold = 1000ms)
    await triggerStallCheckForTests(250, 550); // 550 - 250 = 300ms stall

    await flushCausalDiagnosticsForTests();

    const result = await readCausalDiagnostics({
      projectRoot: tmpDir,
      kind: "event_loop_stall",
    });
    expect(result.entries.length).toBe(0);
  });

  it("includes flat inFlight evidence in stall entry", async () => {
    await triggerStallCheckForTests(250, 1500); // 1250ms stall

    await flushCausalDiagnosticsForTests();

    const result = await readCausalDiagnostics({
      projectRoot: tmpDir,
      kind: "event_loop_stall",
    });
    expect(result.entries.length).toBeGreaterThanOrEqual(1);
    const ev = result.entries[0]!.evidence ?? {};
    // These fields must be present (may be null if no in-flight requests)
    expect("inFlightCount" in ev).toBe(true);
    expect("topInFlightRoute" in ev).toBe(true);
    expect("topInFlightMethod" in ev).toBe(true);
    expect("topInFlightElapsedMs" in ev).toBe(true);
    expect("inFlightSummary" in ev).toBe(true);
  });

  it("the real interval probe captures a genuine >1,200ms synchronous block", async () => {
    initEventLoopStallDetection();
    await new Promise((resolve) => setTimeout(resolve, 300));
    const blockUntil = Date.now() + 1_300;
    while (Date.now() < blockUntil) { /* intentional sync block */ }
    await new Promise((resolve) => setTimeout(resolve, 600));
    await flushCausalDiagnosticsForTests();
    const result = await readCausalDiagnostics({ projectRoot: tmpDir, kind: "event_loop_stall" });
    expect(result.entries.length).toBe(1);
    expect(result.entries[0]!.evidence?.stallMs as number).toBeGreaterThanOrEqual(1_000);
  });
});

// ─── Cooldown / suppressedCount ───────────────────────────────────────────────

describe("stall cooldown: 10s merge window", () => {
  it("suppresses repeated stalls within 10s cooldown", async () => {
    // First stall: should be written
    await triggerStallCheckForTests(250, 2000); // 1750ms stall → written
    await flushCausalDiagnosticsForTests();

    const after1 = await readCausalDiagnostics({ projectRoot: tmpDir, kind: "event_loop_stall" });
    expect(after1.entries.length).toBe(1);

    // Second stall immediately after (within 10s cooldown): should be suppressed
    await triggerStallCheckForTests(250, 2000);
    await triggerStallCheckForTests(250, 2000);
    await flushCausalDiagnosticsForTests();

    const after2 = await readCausalDiagnostics({ projectRoot: tmpDir, kind: "event_loop_stall" });
    // Still only 1 written entry (cooldown suppressed the extras)
    expect(after2.entries.length).toBe(1);

    // suppressedCount should reflect the suppressed events
    const state = getStallDetectionStateForTests();
    expect(state.suppressedCount).toBeGreaterThanOrEqual(2);
  });

  it("writes a new stall entry after cooldown period expires", async () => {
    // First stall
    await triggerStallCheckForTests(250, 2000);
    await flushCausalDiagnosticsForTests();

    // Manually reset lastStallLogAtMs by resetting and re-initializing
    // (simulate time passing beyond 10s cooldown)
    resetEventLoopStallForTests({ thresholdMs: 1000 });

    // Second stall after reset (cooldown cleared)
    await triggerStallCheckForTests(250, 2000);
    await flushCausalDiagnosticsForTests();

    const result = await readCausalDiagnostics({ projectRoot: tmpDir, kind: "event_loop_stall" });
    expect(result.entries.length).toBe(2);
  });
});

// ─── LUCY_EVENT_LOOP_STALL_THRESHOLD_MS env var ───────────────────────────────

describe("LUCY_EVENT_LOOP_STALL_THRESHOLD_MS env var", () => {
  it("respects custom threshold set via reset", async () => {
    // Set threshold to 500ms
    resetEventLoopStallForTests({ thresholdMs: 500 });

    // 400ms stall → below 500ms threshold → NOT written
    await triggerStallCheckForTests(250, 650);
    await flushCausalDiagnosticsForTests();
    const r1 = await readCausalDiagnostics({ projectRoot: tmpDir, kind: "event_loop_stall" });
    expect(r1.entries.length).toBe(0);

    // 600ms stall → above 500ms threshold → written
    await triggerStallCheckForTests(250, 850);
    await flushCausalDiagnosticsForTests();
    const r2 = await readCausalDiagnostics({ projectRoot: tmpDir, kind: "event_loop_stall" });
    expect(r2.entries.length).toBe(1);
  });
});
