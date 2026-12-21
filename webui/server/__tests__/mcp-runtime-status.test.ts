import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import Fastify from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let projectRoot: string;
let previousRoot: string | undefined;
  let previousContentRoot: string | undefined;

beforeEach(async () => {
  vi.resetModules();
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-mcp-runtime-status-"));
  await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
  await writeFile(
    path.join(projectRoot, "ktx.yaml"),
    `connections:
  zijin:
    host: db.example.test
    password: super-secret-value
    schemas: [finance]
`,
    "utf8"
  );
  await writeFile(
    path.join(projectRoot, "webui", "config", "access.yaml"),
    "roles: {}\nusers: []\ndefaults:\n  deny_tools: []\n",
    "utf8"
  );
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
});

afterEach(async () => {
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
    if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
    else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  await rm(projectRoot, { recursive: true, force: true });
});

async function buildApp(probeStatus: "reachable" | "unavailable") {
  const { registerMcpRuntimeRoutes } = await import("../admin/mcp-runtime");
  const app = Fastify();
  registerMcpRuntimeRoutes(app, {
    probeExecutionRuntime: async () => ({
      status: probeStatus,
      checkedAt: "2026-09-08T00:00:00.000Z",
      ...(probeStatus === "unavailable" ? { error: "connection refused" } : {})
    })
  });
  await app.ready();
  return app;
}

describe("GET /api/admin/mcp-runtime/status", () => {
  it("reports disk, Catalog, Policy Runtime, and conservative execution state without secrets", async () => {
    const app = await buildApp("reachable");
    const response = await app.inject({ method: "GET", url: "/api/admin/mcp-runtime/status" });
    expect(response.statusCode).toBe(200);
    const body = response.json() as Record<string, any>;
    expect(body.ok).toBe(true);
    expect(body.data.config.connectionIds).toEqual(["zijin"]);
    expect(body.data.config.ktxYamlDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(body.data.policy).toHaveProperty("policyVersion");
    expect(body.data.policy).toHaveProperty("healthy");
    expect(body.data.execution).toMatchObject({
      status: "unknown",
      unknownConnections: ["zijin"]
    });
    expect(JSON.stringify(body)).not.toContain("super-secret-value");
    await app.close();
  });

  it("does not let an unevidenced internal lucy-ops connection drag the business execution status to unknown", async () => {
    await writeFile(
      path.join(projectRoot, "ktx.yaml"),
      `connections:
  zijin:
    schemas: [finance]
  lucy-ops:
    driver: sqlite
    path: .ktx-ui/audit.sqlite
`,
      "utf8"
    );
    const state = await import("../mcp-runtime-state");
    const digest = await state.readKtxYamlDigest(projectRoot);
    state.recordExecutionRuntimeObservation({
      connectionId: "zijin",
      configDigest: digest,
      status: "ok",
      checkedAt: "2026-12-19T00:00:00.000Z"
    });
    const app = await buildApp("reachable");
    const response = await app.inject({ method: "GET", url: "/api/admin/mcp-runtime/status" });
    expect(response.statusCode).toBe(200);
    const execution = response.json().data.execution as Record<string, any>;
    expect(execution.status).toBe("ok");
    expect(execution.loadedConnectionIds).toEqual(["zijin"]);
    expect(execution.unknownConnections ?? []).toEqual([]);
    expect(execution.missingConnections ?? []).toEqual([]);
    await app.close();
  });

  it("does not let a stale internal lucy-ops connection mark business execution stale", async () => {
    await writeFile(
      path.join(projectRoot, "ktx.yaml"),
      `connections:
  zijin:
    schemas: [finance]
  lucy-ops:
    driver: sqlite
    path: .ktx-ui/audit.sqlite
`,
      "utf8"
    );
    const state = await import("../mcp-runtime-state");
    const digest = await state.readKtxYamlDigest(projectRoot);
    state.recordExecutionRuntimeObservation({
      connectionId: "zijin",
      configDigest: digest,
      status: "ok",
      checkedAt: "2026-12-19T00:00:00.000Z"
    });
    state.recordExecutionRuntimeObservation({
      connectionId: "lucy-ops",
      configDigest: digest,
      status: "stale",
      checkedAt: "2026-12-19T00:00:00.000Z",
      detail: "internal connection missing"
    });
    const app = await buildApp("reachable");
    const response = await app.inject({ method: "GET", url: "/api/admin/mcp-runtime/status" });
    const execution = response.json().data.execution as Record<string, any>;
    expect(execution.status).toBe("ok");
    expect(execution.loadedConnectionIds).toEqual(["zijin"]);
    expect(execution.missingConnections ?? []).toEqual([]);
    expect(execution.lastError).toBeUndefined();
    await app.close();
  });

  it("keeps partial business evidence as unknown with explicit per-connection details", async () => {
    await writeFile(
      path.join(projectRoot, "ktx.yaml"),
      `connections:
  zijin:
    schemas: [finance]
  aliyun:
    schemas: [sales]
  lucy-ops:
    driver: sqlite
    path: .ktx-ui/audit.sqlite
`,
      "utf8"
    );
    const state = await import("../mcp-runtime-state");
    const digest = await state.readKtxYamlDigest(projectRoot);
    state.recordExecutionRuntimeObservation({
      connectionId: "zijin",
      configDigest: digest,
      status: "ok",
      checkedAt: "2026-12-19T00:00:00.000Z"
    });
    const app = await buildApp("reachable");
    const response = await app.inject({ method: "GET", url: "/api/admin/mcp-runtime/status" });
    const execution = response.json().data.execution as Record<string, any>;
    expect(execution.status).toBe("unknown");
    expect(execution.loadedConnectionIds).toEqual(["zijin"]);
    expect(execution.unknownConnections).toEqual(["aliyun"]);
    expect(execution.unknownConnections).not.toContain("lucy-ops");
    expect(execution.missingConnections ?? []).toEqual([]);
    await app.close();
  });

  it("stays stale whenever a business connection is missing from the execution runtime", async () => {
    await writeFile(
      path.join(projectRoot, "ktx.yaml"),
      `connections:
  zijin:
    schemas: [finance]
  aliyun:
    schemas: [sales]
  lucy-ops:
    driver: sqlite
    path: .ktx-ui/audit.sqlite
`,
      "utf8"
    );
    const state = await import("../mcp-runtime-state");
    const digest = await state.readKtxYamlDigest(projectRoot);
    state.recordExecutionRuntimeObservation({
      connectionId: "zijin",
      configDigest: digest,
      status: "ok",
      checkedAt: "2026-12-19T00:00:00.000Z"
    });
    state.recordExecutionRuntimeObservation({
      connectionId: "aliyun",
      configDigest: digest,
      status: "stale",
      checkedAt: "2026-12-19T00:00:00.000Z",
      detail: "Connection is present on disk but missing from runtime"
    });
    const app = await buildApp("reachable");
    const response = await app.inject({ method: "GET", url: "/api/admin/mcp-runtime/status" });
    const execution = response.json().data.execution as Record<string, any>;
    expect(execution.status).toBe("stale");
    expect(execution.loadedConnectionIds).toEqual(["zijin"]);
    expect(execution.missingConnections).toEqual(["aliyun"]);
    expect(execution.unknownConnections ?? []).toEqual([]);
    expect(execution.lastError).toContain("missing from runtime");
    await app.close();
  });

  it("reports unavailable when the resident KTX MCP process cannot be reached", async () => {
    const app = await buildApp("unavailable");
    const response = await app.inject({ method: "GET", url: "/api/admin/mcp-runtime/status" });
    expect(response.json().data.execution).toMatchObject({
      status: "unavailable",
      lastError: "connection refused"
    });
    await app.close();
  });

  it("surfaces probe timing on the status read surface (REQ-0141 F-R3-1 residual)", async () => {
    const { registerMcpRuntimeRoutes } = await import("../admin/mcp-runtime");
    const app = Fastify();
    registerMcpRuntimeRoutes(app, {
      probeExecutionRuntime: async () => ({
        status: "unavailable" as const,
        checkedAt: "2026-12-01T00:00:00.000Z",
        error: "KTX MCP probe timed out after 5000ms",
        timing: {
          startedAtMs: 1_000,
          scheduleLagMs: 2_500,
          phase: "initialize" as const,
          elapsedMs: 4_506,
          localCongestion: true
        }
      })
    });
    await app.ready();
    const response = await app.inject({ method: "GET", url: "/api/admin/mcp-runtime/status" });
    expect(response.statusCode).toBe(200);
    expect(response.json().data.execution.timing).toEqual({
      localCongestion: true,
      scheduleLagMs: 2500,
      phase: "initialize",
      elapsedMs: 4506
    });
    await app.close();
  });

  it("probes the resident KTX MCP endpoint with the internal token", async () => {
    let authorization = "";
    let toolsSession = "";
    const upstream = createServer((request, response) => {
      authorization = request.headers.authorization ?? "";
      const chunks: Buffer[] = [];
      request.on("data", (chunk) => chunks.push(chunk));
      request.on("end", () => {
        const body = JSON.parse(Buffer.concat(chunks).toString() || "{}") as { method?: string };
        if (body.method === "initialize") {
          response.writeHead(200, { "content-type": "application/json", "mcp-session-id": "probe-session" });
          response.end(JSON.stringify({
            jsonrpc: "2.0",
            id: "lucy-runtime-probe-initialize",
            result: { protocolVersion: "2024-11-05", capabilities: {}, serverInfo: { name: "ktx", version: "0" } }
          }));
          return;
        }
        if (body.method === "notifications/initialized") {
          response.writeHead(202);
          response.end();
          return;
        }
        toolsSession = String(request.headers["mcp-session-id"] ?? "");
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ jsonrpc: "2.0", id: "lucy-runtime-probe", result: { tools: [] } }));
      });
    });
    await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
    const previousHost = process.env.LUCY_PROXY_UPSTREAM_HOST;
    const previousPort = process.env.LUCY_PROXY_UPSTREAM_PORT;
    const previousToken = process.env.KTX_INTERNAL_TOKEN;
    process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
    process.env.LUCY_PROXY_UPSTREAM_PORT = String((upstream.address() as AddressInfo).port);
    process.env.KTX_INTERNAL_TOKEN = "runtime-probe-token";
    try {
      const runtime = await import("../admin/mcp-runtime");
      runtime.resetExecutionRuntimeProbeForTests();
      await expect(runtime.probeExecutionRuntime({ force: true })).resolves.toMatchObject({ status: "reachable" });
      expect(authorization).toBe("Bearer runtime-probe-token");
      expect(toolsSession).toBe("probe-session");
    } finally {
      if (previousHost === undefined) delete process.env.LUCY_PROXY_UPSTREAM_HOST;
      else process.env.LUCY_PROXY_UPSTREAM_HOST = previousHost;
      if (previousPort === undefined) delete process.env.LUCY_PROXY_UPSTREAM_PORT;
      else process.env.LUCY_PROXY_UPSTREAM_PORT = previousPort;
      if (previousToken === undefined) delete process.env.KTX_INTERNAL_TOKEN;
      else process.env.KTX_INTERNAL_TOKEN = previousToken;
      await new Promise<void>((resolve, reject) => upstream.close((error) => error ? reject(error) : resolve()));
    }
  });

  it("distinguishes a reachable JSON-RPC error from transport unavailability", async () => {
    const upstream = createServer((request, response) => {
      request.resume();
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({
        jsonrpc: "2.0",
        id: "lucy-runtime-probe",
        error: { code: -32000, message: "probe rejected" }
      }));
    });
    await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
    const previousHost = process.env.LUCY_PROXY_UPSTREAM_HOST;
    const previousPort = process.env.LUCY_PROXY_UPSTREAM_PORT;
    process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
    process.env.LUCY_PROXY_UPSTREAM_PORT = String((upstream.address() as AddressInfo).port);
    try {
      const runtime = await import("../admin/mcp-runtime");
      runtime.resetExecutionRuntimeProbeForTests();
      await expect(runtime.probeExecutionRuntime({ force: true })).resolves.toMatchObject({ status: "error" });
    } finally {
      if (previousHost === undefined) delete process.env.LUCY_PROXY_UPSTREAM_HOST;
      else process.env.LUCY_PROXY_UPSTREAM_HOST = previousHost;
      if (previousPort === undefined) delete process.env.LUCY_PROXY_UPSTREAM_PORT;
      else process.env.LUCY_PROXY_UPSTREAM_PORT = previousPort;
      await new Promise<void>((resolve, reject) => upstream.close((error) => error ? reject(error) : resolve()));
    }
  });
});
