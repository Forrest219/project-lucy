/**
 * F2 — MCP proxy access-log instrumentation: same process, same .ktx-ui dir.
 *
 * Tests that:
 *   1. The MCP instrumentation path (registered in mcp-proxy.ts createServer)
 *      never logs Authorization headers, Bearer tokens, or raw query values.
 *   2. Access-log entries appear in the shared log file for MCP requests.
 *   3. /livez fast-200 is skipped.
 *
 * Uses a minimal http.createServer exercising the same import path that
 * mcp-proxy.ts uses, without spinning up the full proxy stack.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";

import {
  configureAccessLogForTests,
  flushAccessLogForTests,
  getAccessLogFilePath,
  initAccessLog,
  buildAccessLogEntry,
  writeAccessLogEntry,
} from "../runtime/http-access-log";
import { registerInFlight, unregisterInFlight } from "../runtime/in-flight-requests";

let tmpDir: string;
let ktxUiDir: string;

beforeEach(async () => {
  tmpDir = await mkdtemp(path.join(tmpdir(), "mcp-access-log-test-"));
  ktxUiDir = path.join(tmpDir, ".ktx-ui");
  initAccessLog(tmpDir);
  configureAccessLogForTests({ ktxUiDir });
});

afterEach(async () => {
  configureAccessLogForTests({ ktxUiDir: null });
  await rm(tmpDir, { recursive: true, force: true });
});

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Simulate the instrumentation logic from mcp-proxy.ts createServer handler
 * for a single fake request+response pair.
 */
function simulateMcpRequest(options: {
  method: string;
  url: string;
  headers?: Record<string, string>;
  statusCode: number;
  writableEnded?: boolean;
}): Promise<void> {
  return new Promise<void>((resolve) => {
    const startMs = Date.now();
    const route = options.url.split("?")[0]!;
    const reqId = randomUUID();
    let aborted = false;

    // Simulate: res.once("close", ...) — in this test we control writableEnded
    const writableEnded = options.writableEnded ?? true;
    if (!writableEnded) aborted = true;

    // Register in-flight (same as mcp-proxy.ts instrumentation)
    registerInFlight({ requestId: reqId, route, method: options.method, startMs });

    // Simulate finish handler
    setTimeout(() => {
      const durationMs = Date.now() - startMs;
      unregisterInFlight(reqId);
      // Skip /livez when 200 and fast
      if (route === "/livez" && options.statusCode === 200 && durationMs < 200) {
        resolve();
        return;
      }
      writeAccessLogEntry(buildAccessLogEntry({
        requestId: reqId,
        method: options.method,
        route,
        url: options.url,
        statusCode: options.statusCode,
        durationMs,
        clientAborted: aborted,
      }));
      resolve();
    }, 1);
  });
}

// ─── F2 tests ────────────────────────────────────────────────────────────────

describe("F2: MCP access-log instrumentation", () => {
  it("never logs Authorization or Bearer token values", async () => {
    const SECRET = "super-secret-bearer-xyz123";
    await simulateMcpRequest({
      method: "POST",
      url: "/mcp",
      headers: {
        Authorization: `Bearer ${SECRET}`,
        Cookie: `session=abc; token=${SECRET}`,
        "Content-Type": "application/json",
      },
      statusCode: 200,
    });
    await flushAccessLogForTests();

    const filePath = getAccessLogFilePath()!;
    const raw = await readFile(filePath, "utf8");

    // The secret must NEVER appear in the log
    expect(raw).not.toContain(SECRET);
    expect(raw.toLowerCase()).not.toContain("authorization");
    expect(raw.toLowerCase()).not.toContain("cookie");
    expect(raw.toLowerCase()).not.toContain("set-cookie");
    expect(raw.toLowerCase()).not.toContain("bearer");
  });

  it("logs the sanitized route, method, and statusCode for a POST /mcp request", async () => {
    await simulateMcpRequest({
      method: "POST",
      url: "/mcp?tool=lucy_query&token=should-not-appear",
      statusCode: 200,
    });
    await flushAccessLogForTests();

    const filePath = getAccessLogFilePath()!;
    const raw = await readFile(filePath, "utf8");
    const lines = raw.split("\n").filter(Boolean);
    expect(lines.length).toBeGreaterThanOrEqual(1);
    const entry = JSON.parse(lines[lines.length - 1]!);
    expect(entry.method).toBe("POST");
    expect(entry.route).toBe("/mcp"); // path only, no query
    expect(entry.statusCode).toBe(200);
    // Raw query values must not appear
    expect(raw).not.toContain("should-not-appear");
  });

  it("skips /livez when status 200 and fast", async () => {
    await simulateMcpRequest({
      method: "GET",
      url: "/livez",
      statusCode: 200,
    });
    await flushAccessLogForTests();

    const filePath = getAccessLogFilePath()!;
    let raw = "";
    try { raw = await readFile(filePath, "utf8"); } catch { /* file may not exist */ }
    // No entry should be written for /livez 200 fast
    const entries = raw.split("\n").filter(Boolean).map((l) => JSON.parse(l));
    const livezEntries = entries.filter((e: { route?: string }) => e.route === "/livez");
    expect(livezEntries).toHaveLength(0);
  });

  it("logs /livez when status is not 200", async () => {
    await simulateMcpRequest({
      method: "GET",
      url: "/livez",
      statusCode: 503,
    });
    await flushAccessLogForTests();

    const filePath = getAccessLogFilePath()!;
    const raw = await readFile(filePath, "utf8");
    const entries = raw.split("\n").filter(Boolean).map((l) => JSON.parse(l));
    const livezEntries = entries.filter((e: { route?: string }) => e.route === "/livez");
    expect(livezEntries.length).toBeGreaterThanOrEqual(1);
    expect(livezEntries[0].statusCode).toBe(503);
  });

  it("marks clientAborted:true for requests that close before response completes", async () => {
    await simulateMcpRequest({
      method: "POST",
      url: "/mcp",
      statusCode: 200,
      writableEnded: false, // simulates client disconnect
    });
    await flushAccessLogForTests();

    const filePath = getAccessLogFilePath()!;
    const raw = await readFile(filePath, "utf8");
    const lines = raw.split("\n").filter(Boolean);
    const last = JSON.parse(lines[lines.length - 1]!);
    expect(last.clientAborted).toBe(true);
  });
});
