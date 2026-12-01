import { EventEmitter } from "node:events";
import type { ServerResponse } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import {
  acquireMcpReloadWindow,
  admitMcpProcessWork,
  currentMcpReloadWindow,
  EXECUTION_RUNTIME_RELOADING,
  McpReloadInProgressError,
  resetMcpReloadWorkForTests
} from "../runtime/mcp-process-work.js";
import { markProcessServing, resetProcessDrainForTests } from "../runtime/process-drain.js";

/**
 * REQ-0148 / SC-02 — semantic-publish settlement owns a P1-69 reload window.
 * New MCP admits during the window must be denied with EXECUTION_RUNTIME_RELOADING
 * and the settle requestId; after release, new admits succeed again (untouched
 * sources resume through the normal proxy path).
 */
afterEach(() => {
  resetMcpReloadWorkForTests();
  resetProcessDrainForTests();
});

describe("REQ-0148 semantic-publish reload admission gate", () => {
  it("denies in-window new MCP admits with EXECUTION_RUNTIME_RELOADING + settle requestId", () => {
    markProcessServing();
    const reloadRequestId = "ser-unit-sc02-in-window";
    const lease = acquireMcpReloadWindow(reloadRequestId, Date.now() + 60_000);

    expect(currentMcpReloadWindow()?.requestId).toBe(reloadRequestId);

    const denied = admitMcpProcessWork(new EventEmitter() as ServerResponse);
    expect(denied.ok).toBe(false);
    if (!denied.ok) {
      expect(denied.error).toBeInstanceOf(McpReloadInProgressError);
      expect(denied.error.code).toBe(EXECUTION_RUNTIME_RELOADING);
      expect(denied.error.statusCode).toBe(503);
      expect((denied.error as McpReloadInProgressError).requestId).toBe(reloadRequestId);
    }

    lease.release();
    expect(currentMcpReloadWindow()).toBeNull();

    const admitted = admitMcpProcessWork(new EventEmitter() as ServerResponse);
    expect(admitted.ok).toBe(true);
  });

  it("keeps denying new admits while a pre-window RPC is still draining", async () => {
    markProcessServing();
    const response = new EventEmitter() as ServerResponse;
    const admitted = admitMcpProcessWork(response);
    if (!admitted.ok) throw admitted.error;

    let finish!: () => void;
    const running = admitted.run(() => new Promise<void>((resolve) => { finish = resolve; }));

    const reloadRequestId = "ser-unit-sc02-drain";
    const lease = acquireMcpReloadWindow(reloadRequestId, Date.now() + 60_000);

    const denied = admitMcpProcessWork(new EventEmitter() as ServerResponse);
    expect(denied.ok).toBe(false);
    if (!denied.ok) {
      expect(denied.error).toBeInstanceOf(McpReloadInProgressError);
      expect(denied.error.code).toBe(EXECUTION_RUNTIME_RELOADING);
      expect((denied.error as McpReloadInProgressError).requestId).toBe(reloadRequestId);
    }

    // Pre-admitted work may finish during the window (SC-02 allows old compile).
    finish();
    response.emit("finish");
    await running;
    expect(await lease.waitForIdle(50)).toBe(true);

    // Window still held through settlement / readback — new admits stay denied.
    const stillDenied = admitMcpProcessWork(new EventEmitter() as ServerResponse);
    expect(stillDenied.ok).toBe(false);
    if (!stillDenied.ok) {
      expect(stillDenied.error).toBeInstanceOf(McpReloadInProgressError);
      expect(stillDenied.error.code).toBe(EXECUTION_RUNTIME_RELOADING);
      expect((stillDenied.error as McpReloadInProgressError).requestId).toBe(reloadRequestId);
    }

    lease.release();
    const after = admitMcpProcessWork(new EventEmitter() as ServerResponse);
    expect(after.ok).toBe(true);
  });
});
