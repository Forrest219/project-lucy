import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createServer, type Server, type ServerResponse } from "node:http";
import { EventEmitter } from "node:events";
import type { AddressInfo } from "node:net";
import Database from "better-sqlite3";
import Fastify from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Spec 191 — the execution runtime reload controller and its route.
 *
 * The controller talks to the supervisor through a file channel, so the tests
 * play the supervisor: they publish the capability file, consume the request
 * file and write the receipt. The connection level evidence comes from a stub
 * KTX MCP upstream that answers `connection_list`.
 */

let projectRoot: string;
let previousRoot: string | undefined;
let previousContentRoot: string | undefined;
let previousUpstreamHost: string | undefined;
let previousUpstreamPort: string | undefined;
let previousToken: string | undefined;
let previousTimeout: string | undefined;
let previousAdminsPath: string | undefined;
let previousAuthFlag: string | undefined;
let previousDeploymentMode: string | undefined;
let previousAuditDb: string | undefined;
let auditDbPath: string;
let upstream: Server | undefined;

const KTX_YAML = `connections:
  zijin:
    host: db.example.test
    schemas: [finance]
`;

function channelDir(): string {
  return path.join(projectRoot, ".ktx-ui");
}

function capabilityPath(): string {
  return path.join(channelDir(), "ktx-reload.capability");
}

function requestPath(): string {
  return path.join(channelDir(), "ktx-reload.request");
}

function resultPath(): string {
  return path.join(channelDir(), "ktx-reload.result");
}

async function writeCapability(overrides: Record<string, unknown> = {}): Promise<void> {
  await mkdir(channelDir(), { recursive: true });
  await writeFile(
    capabilityPath(),
    JSON.stringify({
      protocol: "lucy-ktx-reload/1",
      supervisorPid: process.pid,
      startedAt: new Date().toISOString(),
      heartbeatAt: new Date().toISOString(),
      state: "idle",
      currentRequestId: "",
      ...overrides
    }),
    "utf8"
  );
}

/** Play the supervisor: take the request, then write the receipt. */
async function consumeRequest(timeoutMs = 5_000): Promise<{ requestId: string; requestedDigest: string }> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const parsed = JSON.parse(await readFile(requestPath(), "utf8")) as {
        requestId: string;
        requestedDigest: string;
      };
      await rm(requestPath(), { force: true });
      return parsed;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }
  throw new Error("the reload request file never appeared");
}

async function writeReceipt(
  requestId: string,
  status: "succeeded" | "failed",
  options: { actualDigest?: string; detail?: string } = {}
): Promise<void> {
  await writeFile(
    resultPath(),
    JSON.stringify({
      requestId,
      actualDigest: options.actualDigest ?? await digestOfKtxYaml(),
      status,
      ...(options.detail ? { detail: options.detail } : {}),
      finishedAt: new Date().toISOString()
    }),
    "utf8"
  );
}

async function digestOfKtxYaml(): Promise<string> {
  const { createHash } = await import("node:crypto");
  return createHash("sha256").update(await readFile(path.join(projectRoot, "ktx.yaml"))).digest("hex");
}

/** A stub KTX MCP upstream that answers `connection_list`. */
async function startUpstream(connections: string[]): Promise<void> {
  upstream = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString() || "{}") as { method?: string };
      if (body.method === "initialize") {
        response.writeHead(200, { "content-type": "application/json", "mcp-session-id": "reload-session" });
        response.end(JSON.stringify({
          jsonrpc: "2.0",
          id: "lucy-reload-verify-initialize",
          result: { protocolVersion: "2024-11-05", capabilities: {}, serverInfo: { name: "ktx", version: "0" } }
        }));
        return;
      }
      if (body.method === "notifications/initialized") {
        response.writeHead(202);
        response.end();
        return;
      }
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({
        jsonrpc: "2.0",
        id: "lucy-reload-verify-call",
        result: {
          content: [{ type: "text", text: JSON.stringify({ connections }) }]
        }
      }));
    });
  });
  await new Promise<void>((resolve) => upstream!.listen(0, "127.0.0.1", resolve));
  process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
  process.env.LUCY_PROXY_UPSTREAM_PORT = String((upstream!.address() as AddressInfo).port);
}

beforeEach(async () => {
  vi.resetModules();
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-mcp-runtime-reload-"));
  await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
  await mkdir(channelDir(), { recursive: true });
  await writeFile(path.join(projectRoot, "ktx.yaml"), KTX_YAML, "utf8");
  await writeFile(
    path.join(projectRoot, "webui", "config", "access.yaml"),
    "roles: {}\nusers: []\ndefaults:\n  deny_tools: []\n",
    "utf8"
  );
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  previousUpstreamHost = process.env.LUCY_PROXY_UPSTREAM_HOST;
  previousUpstreamPort = process.env.LUCY_PROXY_UPSTREAM_PORT;
  previousToken = process.env.KTX_INTERNAL_TOKEN;
  previousTimeout = process.env.LUCY_KTX_RELOAD_TIMEOUT_MS;
  previousAdminsPath = process.env.LUCY_ADMINS_CONFIG_PATH;
  previousAuthFlag = process.env.LUCY_WEBUI_AUTH;
  previousDeploymentMode = process.env.LUCY_DEPLOYMENT_MODE;
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  process.env.KTX_INTERNAL_TOKEN = "reload-token";
  process.env.LUCY_KTX_RELOAD_TIMEOUT_MS = "1500";
  process.env.LUCY_ADMINS_CONFIG_PATH = path.join(projectRoot, "webui", "config", "admins.yaml");
  auditDbPath = path.join(projectRoot, ".ktx-ui", "audit.sqlite");
  previousAuditDb = process.env.LUCY_AUDIT_DB;
  process.env.LUCY_AUDIT_DB = auditDbPath;
});

/** The audit rows written for the reload, newest last. */
function readReloadAuditRows(): Array<Record<string, unknown>> {
  const db = new Database(auditDbPath, { readonly: true });
  try {
    return db
      .prepare("SELECT actor, actor_type, operation, write_status, new_summary FROM config_change_log WHERE change_type = ?")
      .all("execution_runtime_reload") as Array<Record<string, unknown>>;
  } finally {
    db.close();
  }
}

/**
 * Put the auth mode into a concrete state. The route checks the mode BEFORE
 * the owner check, so the test has to know which mode it is really in.
 */
async function setAuthMode(mode: "open" | "bootstrap" | "required"): Promise<void> {
  const { resetAdminsCache, resolveAuthMode } = await import("../auth/admins-store");
  if (mode === "open") {
    process.env.LUCY_DEPLOYMENT_MODE = "development";
    process.env.LUCY_WEBUI_AUTH = "off";
    await writeFile(
      path.join(projectRoot, "webui", "config", "admins.yaml"),
      'version: "1"\nadmins: []\n',
      "utf8"
    );
  } else if (mode === "bootstrap") {
    process.env.LUCY_DEPLOYMENT_MODE = "customer";
    delete process.env.LUCY_WEBUI_AUTH;
    await writeFile(
      path.join(projectRoot, "webui", "config", "admins.yaml"),
      'version: "1"\nadmins: []\n',
      "utf8"
    );
  } else {
    process.env.LUCY_DEPLOYMENT_MODE = "customer";
    delete process.env.LUCY_WEBUI_AUTH;
    await writeFile(
      path.join(projectRoot, "webui", "config", "admins.yaml"),
      [
        'version: "1"',
        "admins:",
        "  - id: owner-one",
        "    display_name: owner-one",
        '    password_hash: "not-used-here"',
        "    role: owner",
        "    enabled: true",
        '    created_at: "2026-10-27T00:00:00.000Z"'
      ].join("\n") + "\n",
      "utf8"
    );
  }
  resetAdminsCache();
  expect(await resolveAuthMode()).toBe(mode);
}

afterEach(async () => {
  const { resetReloadControllerForTests } = await import("../admin/mcp-runtime-reload");
  resetReloadControllerForTests();
  const { resetExecutionRuntimeObservationsForTests } = await import("../mcp-runtime-state");
  resetExecutionRuntimeObservationsForTests();
  const { resetAuditDbForTests } = await import("../admin/audit");
  resetAuditDbForTests();
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
  if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  if (previousUpstreamHost === undefined) delete process.env.LUCY_PROXY_UPSTREAM_HOST;
  else process.env.LUCY_PROXY_UPSTREAM_HOST = previousUpstreamHost;
  if (previousUpstreamPort === undefined) delete process.env.LUCY_PROXY_UPSTREAM_PORT;
  else process.env.LUCY_PROXY_UPSTREAM_PORT = previousUpstreamPort;
  if (previousToken === undefined) delete process.env.KTX_INTERNAL_TOKEN;
  else process.env.KTX_INTERNAL_TOKEN = previousToken;
  if (previousTimeout === undefined) delete process.env.LUCY_KTX_RELOAD_TIMEOUT_MS;
  else process.env.LUCY_KTX_RELOAD_TIMEOUT_MS = previousTimeout;
  if (previousAdminsPath === undefined) delete process.env.LUCY_ADMINS_CONFIG_PATH;
  else process.env.LUCY_ADMINS_CONFIG_PATH = previousAdminsPath;
  if (previousAuthFlag === undefined) delete process.env.LUCY_WEBUI_AUTH;
  else process.env.LUCY_WEBUI_AUTH = previousAuthFlag;
  if (previousDeploymentMode === undefined) delete process.env.LUCY_DEPLOYMENT_MODE;
  else process.env.LUCY_DEPLOYMENT_MODE = previousDeploymentMode;
  if (previousAuditDb === undefined) delete process.env.LUCY_AUDIT_DB;
  else process.env.LUCY_AUDIT_DB = previousAuditDb;
  if (upstream) {
    await new Promise<void>((resolve, reject) => upstream!.close((error) => (error ? reject(error) : resolve())));
    upstream = undefined;
  }
  await rm(projectRoot, { recursive: true, force: true });
});

describe("Spec 191 — execution runtime reload controller", () => {
  it("reports unsupported and leaves NO file side effect when there is no supervisor capability", async () => {
    const { reloadExecutionRuntime } = await import("../admin/mcp-runtime-reload");
    const result = await reloadExecutionRuntime({ projectRoot });

    expect(result.reloadStatus).toBe("unsupported");
    expect(result.configVerification).toBe("unverified");
    await expect(readFile(requestPath(), "utf8")).rejects.toThrow();
    await expect(readFile(path.join(channelDir(), "ktx-reload.state.json"), "utf8")).rejects.toThrow();
  });

  it("reports unsupported when the capability heartbeat is stale", async () => {
    await writeCapability({ heartbeatAt: new Date(Date.now() - 120_000).toISOString() });
    const { reloadExecutionRuntime } = await import("../admin/mcp-runtime-reload");
    const result = await reloadExecutionRuntime({ projectRoot });

    expect(result.reloadStatus).toBe("unsupported");
    await expect(readFile(requestPath(), "utf8")).rejects.toThrow();
  });

  it("reports unsupported when the capability protocol version does not match", async () => {
    await writeCapability({ protocol: "lucy-ktx-reload/99" });
    const { reloadExecutionRuntime } = await import("../admin/mcp-runtime-reload");
    const result = await reloadExecutionRuntime({ projectRoot });

    expect(result.reloadStatus).toBe("unsupported");
    await expect(readFile(requestPath(), "utf8")).rejects.toThrow();
  });

  it("reloads the daemon, verifies the configuration with connection level evidence and reports both facts", async () => {
    await writeCapability();
    await startUpstream(["zijin"]);
    const { reloadExecutionRuntime } = await import("../admin/mcp-runtime-reload");

    const pending = reloadExecutionRuntime({ projectRoot, connectionId: "zijin" });
    const request = await consumeRequest();
    expect(request.requestId).toBeTruthy();
    expect(request.requestedDigest).toBe(await digestOfKtxYaml());
    await writeReceipt(request.requestId, "succeeded");

    const result = await pending;
    expect(result.reloadStatus).toBe("succeeded");
    expect(result.configVerification).toBe("verified");
    expect(result.requestId).toBe(request.requestId);
    expect(result.actualDigest).toBe(request.requestedDigest);
    expect(result.mcpReachable).toBe("reachable");
  });

  it("reports a failed reload honestly and never rolls the configuration back", async () => {
    await writeCapability();
    await startUpstream(["zijin"]);
    const { reloadExecutionRuntime } = await import("../admin/mcp-runtime-reload");
    const digestBefore = await digestOfKtxYaml();

    const pending = reloadExecutionRuntime({ projectRoot });
    const request = await consumeRequest();
    await writeReceipt(request.requestId, "failed", { detail: "KTX MCP upstream did not become ready" });

    const result = await pending;
    expect(result.reloadStatus).toBe("failed");
    expect(result.configVerification).toBe("unverified");
    expect(result.detail).toContain("did not become ready");
    // The configuration on disk is untouched — the decision is "never roll back".
    expect(await digestOfKtxYaml()).toBe(digestBefore);
  });

  it("does not claim success when the daemon restarted but the connection evidence is missing", async () => {
    await writeCapability();
    // The daemon knows only the OLD connection: the new configuration is not loaded.
    await startUpstream(["legacy-db"]);
    const { reloadExecutionRuntime } = await import("../admin/mcp-runtime-reload");

    const pending = reloadExecutionRuntime({ projectRoot, connectionId: "zijin" });
    const request = await consumeRequest();
    await writeReceipt(request.requestId, "succeeded");

    const result = await pending;
    expect(result.reloadStatus).toBe("succeeded");
    expect(result.configVerification).toBe("failed");
    expect(result.detail).toContain("zijin");
  });

  it("returns already_running while the supervisor is executing another reload", async () => {
    await writeCapability({ state: "reloading", currentRequestId: "other-request" });
    const { reloadExecutionRuntime } = await import("../admin/mcp-runtime-reload");
    const result = await reloadExecutionRuntime({ projectRoot });

    expect(result.reloadStatus).toBe("already_running");
    await expect(readFile(requestPath(), "utf8")).rejects.toThrow();
  });

  it("does not start a second reload after a timeout and ignores the late receipt", async () => {
    process.env.LUCY_KTX_RELOAD_TIMEOUT_MS = "300";
    await writeCapability();
    await startUpstream(["zijin"]);
    const { reloadExecutionRuntime } = await import("../admin/mcp-runtime-reload");

    const first = await reloadExecutionRuntime({ projectRoot });
    expect(first.reloadStatus).toBe("failed");
    expect(first.detail).toContain("超时");

    // A late receipt for the timed-out request must not complete a later one.
    await writeReceipt(first.requestId, "succeeded");
    const second = await reloadExecutionRuntime({ projectRoot });
    expect(second.requestId).not.toBe(first.requestId);
    // The second request is still waiting for ITS receipt: the late one was discarded.
    expect(second.reloadStatus).toBe("failed");
    expect(second.detail).toContain("超时");
  });

  it("waits for the accepted MCP response before publishing any destructive request", async () => {
    await writeCapability(); await startUpstream(["zijin"]);
    const work = await import("../runtime/mcp-process-work.js");
    const drain = await import("../runtime/process-drain.js");
    drain.markProcessServing();
    const response = new EventEmitter() as ServerResponse;
    const admitted = work.admitMcpProcessWork(response);
    if (!admitted.ok) throw admitted.error;
    let finish!: () => void;
    const running = admitted.run(() => new Promise<void>((resolve) => { finish = resolve; }));
    const { reloadExecutionRuntime } = await import("../admin/mcp-runtime-reload");
    const pending = reloadExecutionRuntime({ projectRoot });
    await vi.waitFor(() => expect(work.currentMcpReloadWindow()).not.toBeNull());
    await expect(readFile(requestPath())).rejects.toThrow();
    finish(); response.emit("finish"); await running;
    const request = await consumeRequest(); await writeReceipt(request.requestId, "succeeded");
    expect((await pending).reloadStatus).toBe("succeeded");
    expect(work.currentMcpReloadWindow()).toBeNull(); drain.resetProcessDrainForTests();
  });

  it("fails drain before stop and never publishes a delayed restart", async () => {
    await writeCapability(); await startUpstream(["zijin"]);
    const work = await import("../runtime/mcp-process-work.js");
    const drain = await import("../runtime/process-drain.js");
    drain.markProcessServing();
    const response = new EventEmitter() as ServerResponse;
    const admitted = work.admitMcpProcessWork(response);
    if (!admitted.ok) throw admitted.error;
    let finish!: () => void;
    const running = admitted.run(() => new Promise<void>((resolve) => { finish = resolve; }));
    const old = process.env.LUCY_KTX_RELOAD_DRAIN_TIMEOUT_MS;
    process.env.LUCY_KTX_RELOAD_DRAIN_TIMEOUT_MS = "25";
    try {
      const { reloadExecutionRuntime } = await import("../admin/mcp-runtime-reload");
      const result = await reloadExecutionRuntime({ projectRoot });
      expect(result.reloadStatus).toBe("failed");
      expect(result.detail).toContain("未停止执行层");
      await expect(readFile(requestPath())).rejects.toThrow();
      expect(work.currentMcpReloadWindow()).toBeNull();
      expect(work.mcpRpcInFlightCount()).toBe(1);
    } finally {
      if (old === undefined) delete process.env.LUCY_KTX_RELOAD_DRAIN_TIMEOUT_MS;
      else process.env.LUCY_KTX_RELOAD_DRAIN_TIMEOUT_MS = old;
      finish(); response.emit("finish"); await running; drain.resetProcessDrainForTests();
    }
  });

  it("keeps a consumed owner after caller timeout and automatically reopens only after real terminal receipt", async () => {
    process.env.LUCY_KTX_RELOAD_TIMEOUT_MS = "250";
    await writeCapability(); await startUpstream(["zijin"]);
    const work = await import("../runtime/mcp-process-work.js");
    const { reloadExecutionRuntime } = await import("../admin/mcp-runtime-reload");
    const pending = reloadExecutionRuntime({ projectRoot });
    const request = await consumeRequest();
    await writeCapability({ state: "reloading", currentRequestId: request.requestId });
    const result = await pending;
    expect(result.reloadStatus).toBe("failed");
    expect(work.currentMcpReloadWindow()?.requestId).toBe(request.requestId);
    const denied = work.admitMcpProcessWork(new EventEmitter() as ServerResponse);
    expect(denied.ok).toBe(false);
    if (!denied.ok) expect(denied.error.code).toBe("EXECUTION_RUNTIME_RELOADING");
    await writeReceipt(request.requestId, "succeeded"); await writeCapability();
    await vi.waitFor(() => expect(work.currentMcpReloadWindow()).toBeNull());
  });

  it("never infers terminal from consumption/idle heartbeat and requires its exact completed owner", async () => {
    process.env.LUCY_KTX_RELOAD_TIMEOUT_MS = "250";
    await writeCapability(); await startUpstream(["zijin"]);
    const work = await import("../runtime/mcp-process-work.js");
    const { reloadExecutionRuntime } = await import("../admin/mcp-runtime-reload");
    const pending = reloadExecutionRuntime({ projectRoot });
    const request = await consumeRequest();
    // Deterministic consume -> heartbeat update -> not-yet-reloading interleaving.
    await writeCapability({ state: "idle", heartbeatAt: new Date(Date.now() + 1000).toISOString() });
    expect((await pending).reloadStatus).toBe("failed");
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(work.currentMcpReloadWindow()?.requestId).toBe(request.requestId);
    expect((await reloadExecutionRuntime({ projectRoot })).reloadStatus).toBe("already_running");
    await writeCapability({ state: "idle", completedRequestId: "different-owner" });
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(work.currentMcpReloadWindow()?.requestId).toBe(request.requestId);
    await writeCapability({ state: "reloading", currentRequestId: request.requestId, completedRequestId: request.requestId });
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(work.currentMcpReloadWindow()?.requestId).toBe(request.requestId);
    // Receipt write failed, but this atomic idle snapshot carries the EXACT real terminal identity.
    await writeCapability({ state: "idle", completedRequestId: request.requestId });
    await vi.waitFor(() => expect(work.currentMcpReloadWindow()).toBeNull());
  });

  it("does not publish across TERM while the private request write is deferred", async () => {
    await writeCapability(); await startUpstream(["zijin"]);
    const drain = await import("../runtime/process-drain.js"); drain.markProcessServing();
    let resume!: () => void, entered!: () => void;
    const reached = new Promise<void>((resolve) => { entered = resolve; });
    const paused = new Promise<void>((resolve) => { resume = resolve; });
    let published = 0;
    vi.doMock("node:fs/promises", async () => {
      const original = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
      return { ...original,
        writeFile: async (...args: Parameters<typeof original.writeFile>) => {
          const value = await original.writeFile(...args);
          if (String(args[0]).includes("ktx-reload.request.tmp")) { entered(); await paused; }
          return value;
        },
        rename: async (...args: Parameters<typeof original.rename>) => {
          if (String(args[1]).endsWith("ktx-reload.request")) published += 1;
          return original.rename(...args);
        }
      };
    });
    try {
      const { reloadExecutionRuntime } = await import("../admin/mcp-runtime-reload");
      const pending = reloadExecutionRuntime({ projectRoot });
      await reached; await drain.beginInstanceShutdown({ drainBudgetMs: 1 }); resume();
      const result = await pending;
      expect(result.reloadStatus).toBe("failed"); expect(published).toBe(0);
      expect(result.detail).toContain("停止");
      await expect(readFile(requestPath())).rejects.toThrow();
    } finally { resume(); vi.doUnmock("node:fs/promises"); drain.resetProcessDrainForTests(); }
  });

  it("cancels its already-published unconsumed request when TERM arrives", async () => {
    await writeCapability(); await startUpstream(["zijin"]);
    const drain = await import("../runtime/process-drain.js"); drain.markProcessServing();
    const { reloadExecutionRuntime } = await import("../admin/mcp-runtime-reload");
    const pending = reloadExecutionRuntime({ projectRoot });
    await vi.waitFor(async () => expect(JSON.parse(await readFile(requestPath(), "utf8")).requestId).toBeTruthy());
    await drain.beginInstanceShutdown({ drainBudgetMs: 1 });
    try {
      const result = await pending;
      expect(result.reloadStatus).toBe("failed"); expect(result.detail).toContain("停止");
      await expect(readFile(requestPath())).rejects.toThrow();
      expect(drain.getProcessLifecyclePhase()).not.toBe("SERVING");
    } finally { drain.resetProcessDrainForTests(); }
  });

  it("refuses a target connection that is not in the configuration on disk", async () => {
    await writeCapability();
    await startUpstream(["zijin"]);
    const { reloadExecutionRuntime } = await import("../admin/mcp-runtime-reload");

    const result = await reloadExecutionRuntime({ projectRoot, connectionId: "not-in-ktx-yaml" });
    expect(result.reloadStatus).toBe("failed");
    expect(result.detail).toContain("not-in-ktx-yaml");
    // No request was issued: the daemon was not restarted for a target that
    // could never be confirmed.
    await expect(readFile(requestPath(), "utf8")).rejects.toThrow();
  });

  it("refuses a second reload while one is in flight, for ANY digest", async () => {
    await writeCapability();
    await startUpstream(["zijin"]);
    const { reloadExecutionRuntime } = await import("../admin/mcp-runtime-reload");

    // Two concurrent callers: the second must not issue a second request.
    const first = reloadExecutionRuntime({ projectRoot });
    const second = await reloadExecutionRuntime({ projectRoot });
    expect(second.reloadStatus).toBe("already_running");
    expect(second.requestId).not.toBe("");

    // Exactly one request reached the channel.
    const request = await consumeRequest();
    await writeReceipt(request.requestId, "succeeded");
    const firstResult = await first;
    expect(firstResult.reloadStatus).toBe("succeeded");
    expect(firstResult.requestId).toBe(request.requestId);
  });

  it("keeps the activation statement digest-bound", async () => {
    await writeCapability();
    await startUpstream(["zijin"]);
    const { markExecutionRuntimePending, readReloadState } = await import("../admin/mcp-runtime-reload");

    expect(await markExecutionRuntimePending(projectRoot)).toBe(true);
    const pendingState = await readReloadState(projectRoot);
    expect(pendingState.activation).toBe("reload_required");

    // A write that does not change the configuration leaves the state alone.
    expect(await markExecutionRuntimePending(projectRoot, await digestOfKtxYaml())).toBe(false);
    expect((await readReloadState(projectRoot)).activation).toBe("reload_required");
  });

  it("clears the old execution evidence when a reload succeeds", async () => {
    await writeCapability();
    await startUpstream(["zijin"]);
    const { reloadExecutionRuntime } = await import("../admin/mcp-runtime-reload");
    const state = await import("../mcp-runtime-state");

    const digest = await digestOfKtxYaml();
    state.recordExecutionRuntimeObservation({
      connectionId: "zijin",
      configDigest: digest,
      status: "ok",
      checkedAt: new Date().toISOString()
    });
    expect(state.listExecutionRuntimeObservations(digest)).toHaveLength(1);

    const pending = reloadExecutionRuntime({ projectRoot });
    const request = await consumeRequest();
    await writeReceipt(request.requestId, "succeeded");
    await pending;

    // Fresh evidence, written for the digest the daemon actually loaded.
    const observations = state.listExecutionRuntimeObservations(digest);
    expect(observations).toHaveLength(1);
    expect(observations[0]?.status).toBe("ok");
  });

  it("REQ-0148: leaseOverride keeps the caller window open after reload returns", async () => {
    await writeCapability();
    await startUpstream(["zijin"]);
    const work = await import("../runtime/mcp-process-work.js");
    const drain = await import("../runtime/process-drain.js");
    drain.markProcessServing();
    const { reloadExecutionRuntime } = await import("../admin/mcp-runtime-reload");

    const reloadRequestId = "ser-unit-lease-override";
    const lease = work.acquireMcpReloadWindow(reloadRequestId, Date.now() + 60_000);
    const pending = reloadExecutionRuntime({ projectRoot, leaseOverride: lease });
    const request = await consumeRequest();
    await writeReceipt(request.requestId, "succeeded");
    const result = await pending;

    expect(result.reloadStatus).toBe("succeeded");
    // Caller (semantic settle) must still own the window through readback.
    expect(work.currentMcpReloadWindow()?.requestId).toBe(reloadRequestId);
    const denied = work.admitMcpProcessWork(new EventEmitter() as ServerResponse);
    expect(denied.ok).toBe(false);
    if (!denied.ok) {
      expect(denied.error).toBeInstanceOf(work.McpReloadInProgressError);
      expect(denied.error.code).toBe("EXECUTION_RUNTIME_RELOADING");
      expect((denied.error as InstanceType<typeof work.McpReloadInProgressError>).requestId).toBe(reloadRequestId);
    }

    lease.release();
    expect(work.currentMcpReloadWindow()).toBeNull();
    const admitted = work.admitMcpProcessWork(new EventEmitter() as ServerResponse);
    expect(admitted.ok).toBe(true);
  });

  it("REQ-0235 D1: 校验通过且回执带 actualDigest 时同步 ops-evidence 摘要戳并清除内存标记；写戳失败不阻断", async () => {
    await writeCapability();
    await startUpstream(["zijin"]);
    const readiness = await import("../ops-evidence/readiness.js");
    const { reloadExecutionRuntime } = await import("../admin/mcp-runtime-reload");

    readiness.recordOpsEvidenceEnsureState({ connectionWrite: "inserted", readiness: "reload_required" });
    const pending = reloadExecutionRuntime({ projectRoot, connectionId: "zijin" });
    const request = await consumeRequest();
    const digest = await digestOfKtxYaml();
    await writeReceipt(request.requestId, "succeeded", { actualDigest: digest });

    const result = await pending;
    expect(result.reloadStatus).toBe("succeeded");
    expect(result.configVerification).toBe("verified");
    expect(await readiness.readOpsEvidenceDigestStamp(projectRoot)).toBe(digest);

    // 写戳路径不可写（EISDIR）时，重载仍成功且仅记告警
    await rm(readiness.opsEvidenceDigestStampPath(projectRoot), { force: true });
    await mkdir(readiness.opsEvidenceDigestStampPath(projectRoot), { recursive: true });
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const pending2 = reloadExecutionRuntime({ projectRoot, connectionId: "zijin" });
      const request2 = await consumeRequest();
      await writeReceipt(request2.requestId, "succeeded", { actualDigest: digest });
      const result2 = await pending2;
      expect(result2.reloadStatus).toBe("succeeded");
      expect(result2.configVerification).toBe("verified");
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining("[mcp-runtime-reload] failed to acknowledge ops-evidence reload:"),
        expect.any(String)
      );
    } finally {
      warnSpy.mockRestore();
      readiness.resetOpsEvidenceEnsureState();
    }
  });

  it("REQ-0235 D1: 校验未通过或回执缺少 actualDigest 时绝不写 ops-evidence 摘要戳", async () => {
    await writeCapability();
    await startUpstream(["legacy-db"]);
    const readiness = await import("../ops-evidence/readiness.js");
    const { reloadExecutionRuntime } = await import("../admin/mcp-runtime-reload");

    // 1) verification.state === "failed" → 不写戳
    const pendingFailed = reloadExecutionRuntime({ projectRoot, connectionId: "zijin" });
    const req1 = await consumeRequest();
    await writeReceipt(req1.requestId, "succeeded");
    const res1 = await pendingFailed;
    expect(res1.reloadStatus).toBe("succeeded");
    expect(res1.configVerification).toBe("failed");
    expect(await readiness.readOpsEvidenceDigestStamp(projectRoot)).toBeNull();

    // 2) verification.state === "verified" 但 receipt.actualDigest 为空字符串（严禁退回 requestedDigest）→ 不写戳
    await new Promise<void>((resolve, reject) => upstream!.close((err) => (err ? reject(err) : resolve())));
    upstream = undefined;
    await startUpstream(["zijin"]);
    const pendingEmpty = reloadExecutionRuntime({ projectRoot, connectionId: "zijin" });
    const req2 = await consumeRequest();
    await writeReceipt(req2.requestId, "succeeded", { actualDigest: "" });
    const res2 = await pendingEmpty;
    expect(res2.reloadStatus).toBe("succeeded");
    expect(res2.configVerification).toBe("verified");
    expect(await readiness.readOpsEvidenceDigestStamp(projectRoot)).toBeNull();
  });
});

describe("Spec 191 — POST /api/admin/mcp-runtime/reload", () => {
  async function buildApp(options: {
    admin?: { id: string; role: "owner" | "operator" } | null;
    authMode: "open" | "bootstrap" | "required";
    reload?: unknown;
    reloadKtxMcpExecutionRuntime?: unknown;
    refreshDetailReadinessAfterReload?: (
      projectRoot: string,
      input?: { checkedAt?: string }
    ) => Promise<unknown>;
  }) {
    const { registerMcpRuntimeRoutes } = await import("../admin/mcp-runtime");
    const app = Fastify();
    app.addHook("onRequest", async (request) => {
      request.lucyAdmin = {
        session: null,
        admin: options.admin
          ? {
              id: options.admin.id,
              display_name: options.admin.id,
              role: options.admin.role,
              enabled: true,
              created_at: "2026-10-27T00:00:00.000Z"
            }
          : null,
        stateUnavailable: false,
        authMode: options.authMode
      };
    });
    registerMcpRuntimeRoutes(app, {
      probeExecutionRuntime: async () => ({
        status: "reachable",
        checkedAt: new Date().toISOString()
      }),
      ...(options.reload ? { reloadExecutionRuntime: options.reload as never } : {}),
      ...(options.reloadKtxMcpExecutionRuntime
        ? { reloadKtxMcpExecutionRuntime: options.reloadKtxMcpExecutionRuntime as never }
        : {}),
      refreshDetailReadinessAfterReload: options.refreshDetailReadinessAfterReload
        ? options.refreshDetailReadinessAfterReload as never
        : async () => ({} as never)
    });
    await app.ready();
    return app;
  }

  it("refuses the request in open mode and writes NO request file", async () => {
    await setAuthMode("open");
    const app = await buildApp({ admin: null, authMode: "open" });

    const response = await app.inject({ method: "POST", url: "/api/admin/mcp-runtime/reload" });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe("AUTH_NOT_CONFIGURED");
    await expect(readFile(requestPath(), "utf8")).rejects.toThrow();
    await app.close();
  });

  it("refuses the request in bootstrap mode", async () => {
    await setAuthMode("bootstrap");
    const app = await buildApp({ admin: null, authMode: "bootstrap" });

    const response = await app.inject({ method: "POST", url: "/api/admin/mcp-runtime/reload" });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe("AUTH_NOT_CONFIGURED");
    await app.close();
  });

  it("answers 401 for a request without an administrator", async () => {
    await setAuthMode("required");
    const app = await buildApp({ admin: null, authMode: "required" });

    const response = await app.inject({ method: "POST", url: "/api/admin/mcp-runtime/reload" });
    expect(response.statusCode).toBe(401);
    expect(response.json().error.code).toBe("AUTH_REQUIRED");
    // The refusal is audited even though no administrator could be resolved.
    const rows = readReloadAuditRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.operation).toBe("denied");
    expect(rows[0]?.actor).toBe("anonymous");
    await app.close();
  });

  it("answers 403 for an authenticated non-owner and writes NO request file", async () => {
    await setAuthMode("required");
    const app = await buildApp({ admin: { id: "op-one", role: "operator" }, authMode: "required" });

    const response = await app.inject({ method: "POST", url: "/api/admin/mcp-runtime/reload" });
    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe("OWNER_REQUIRED");
    await expect(readFile(requestPath(), "utf8")).rejects.toThrow();
    const rows = readReloadAuditRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.operation).toBe("denied");
    expect(rows[0]?.actor).toBe("op-one");
    await app.close();
  });

  it("lets the owner trigger the reload and reports the three facts separately", async () => {
    await setAuthMode("required");
    const app = await buildApp({
      admin: { id: "owner-one", role: "owner" },
      authMode: "required",
      reload: async () => ({
        requestId: "req-1",
        reloadStatus: "succeeded" as const,
        configVerification: "verified" as const,
        mcpReachable: "reachable" as const,
        requestedDigest: "digest-a",
        actualDigest: "digest-a",
        startedAt: new Date().toISOString(),
        finishedAt: new Date().toISOString(),
        durationMs: 12
      })
    });

    const response = await app.inject({
      method: "POST",
      url: "/api/admin/mcp-runtime/reload",
      payload: { reason: "user_confirmed" }
    });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.ok).toBe(true);
    expect(body.data.reloadStatus).toBe("succeeded");
    expect(body.data.configVerification).toBe("verified");
    const rows = readReloadAuditRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.operation).toBe("succeeded");
    expect(rows[0]?.actor).toBe("owner-one");
    await app.close();
  });

  it("maps Lucy wrapper tool names to KTX upstream tools on direct calls", async () => {
    let seenTool = "";
    upstream = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on("data", (chunk) => chunks.push(chunk));
      request.on("end", () => {
        const body = JSON.parse(Buffer.concat(chunks).toString() || "{}") as {
          method?: string;
          params?: { name?: string };
        };
        if (body.method === "initialize") {
          response.writeHead(200, { "content-type": "application/json", "mcp-session-id": "reload-session" });
          response.end(JSON.stringify({
            jsonrpc: "2.0",
            id: "lucy-reload-verify-initialize",
            result: { protocolVersion: "2024-11-05", capabilities: {}, serverInfo: { name: "ktx", version: "0" } }
          }));
          return;
        }
        if (body.method === "notifications/initialized") {
          response.writeHead(202);
          response.end();
          return;
        }
        if (body.method === "tools/call") {
          seenTool = body.params?.name ?? "";
          response.writeHead(200, { "content-type": "application/json" });
          response.end(JSON.stringify({
            jsonrpc: "2.0",
            id: "lucy-reload-verify-call",
            result: {
              structuredContent: {
                sourceName: "t_00021",
                yaml: "measures:\n  - name: m1\n    expr: count(*)\n"
              }
            }
          }));
          return;
        }
        response.writeHead(404);
        response.end();
      });
    });
    await new Promise<void>((resolve) => upstream!.listen(0, "127.0.0.1", resolve));
    process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
    process.env.LUCY_PROXY_UPSTREAM_PORT = String((upstream!.address() as AddressInfo).port);
    const { callUpstreamTool, resolveDirectUpstreamToolName } = await import("../admin/mcp-runtime-reload");
    expect(resolveDirectUpstreamToolName("lucy_read_source")).toBe("sl_read_source");
    const result = await callUpstreamTool("lucy_read_source", {
      connectionId: "conn1",
      sourceName: "t_00021"
    });
    expect(seenTool).toBe("sl_read_source");
    expect(result.ok).toBe(true);
  });

  it("exposes the three dimensional execution state on the status surface", async () => {
    const { registerMcpRuntimeRoutes } = await import("../admin/mcp-runtime");
    const app = Fastify();
    registerMcpRuntimeRoutes(app, {
      probeExecutionRuntime: async () => ({
        status: "reachable",
        checkedAt: new Date().toISOString()
      })
    });
    await app.ready();

    const response = await app.inject({ method: "GET", url: "/api/admin/mcp-runtime/status" });
    expect(response.statusCode).toBe(200);
    const execution = response.json().data.execution;
    expect(execution).toHaveProperty("activation");
    expect(execution).toHaveProperty("reload");
    expect(execution).toHaveProperty("verification");
    expect(execution.activation).toBe("unknown");
    expect(execution.reload.state).toBe("idle");
    expect(execution.verification.state).toBe("unverified");
    await app.close();
  });

  it("REQ-0295 P-03: falls back to reloadKtxMcpExecutionRuntime when supervisor channel is unsupported, persists state, and fills digest/requestId", async () => {
    await setAuthMode("required");
    const app = await buildApp({
      admin: { id: "owner-one", role: "owner" },
      authMode: "required",
      reload: async () => ({
        requestId: "",
        reloadStatus: "unsupported" as const,
        configVerification: "unverified" as const,
        mcpReachable: "unknown" as const,
        requestedDigest: "",
        actualDigest: "",
        startedAt: new Date().toISOString(),
        finishedAt: new Date().toISOString(),
        durationMs: 5,
        detail: "no supervisor channel"
      }),
      reloadKtxMcpExecutionRuntime: async () => ({
        status: "reloaded" as const,
        detail: "reloaded via in-process ktx manager"
      })
    });

    const response = await app.inject({
      method: "POST",
      url: "/api/admin/mcp-runtime/reload",
      payload: { reason: "user_confirmed" }
    });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.ok).toBe(true);
    expect(body.data.requestId).toMatch(/^cli-/);
    expect(body.data.reloadStatus).toBe("succeeded");
    expect(body.data.configVerification).toBe("verified");
    expect(body.data.mcpReachable).toBe("reachable");
    expect(body.data.requestedDigest).toBeTruthy();
    expect(body.data.actualDigest).toBe(body.data.requestedDigest);
    expect(body.data.detail).toBe("reloaded via in-process ktx manager");
    const rows = readReloadAuditRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.operation).toBe("succeeded");

    const statusResp = await app.inject({ method: "GET", url: "/api/admin/mcp-runtime/status" });
    expect(statusResp.statusCode).toBe(200);
    const execution = statusResp.json().data.execution;
    expect(execution.activation).toBe("current");
    expect(execution.reload.state).toBe("succeeded");
    expect(execution.reload.requestId).toBe(body.data.requestId);
    expect(execution.verification.state).toBe("verified");
    await app.close();
  });

  it("REQ-0295 P-03: reports failed and persists failure state when supervisor channel is unsupported and fallback reload fails", async () => {
    await setAuthMode("required");
    const app = await buildApp({
      admin: { id: "owner-one", role: "owner" },
      authMode: "required",
      reload: async () => ({
        requestId: "",
        reloadStatus: "unsupported" as const,
        configVerification: "unverified" as const,
        mcpReachable: "unknown" as const,
        requestedDigest: "",
        actualDigest: "",
        startedAt: new Date().toISOString(),
        finishedAt: new Date().toISOString(),
        durationMs: 5,
        detail: "no supervisor channel"
      }),
      reloadKtxMcpExecutionRuntime: async () => ({
        status: "failed" as const,
        detail: "ktx child exited"
      })
    });

    const response = await app.inject({
      method: "POST",
      url: "/api/admin/mcp-runtime/reload",
      payload: { reason: "user_confirmed" }
    });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.ok).toBe(true);
    expect(body.data.requestId).toMatch(/^cli-/);
    expect(body.data.reloadStatus).toBe("failed");
    expect(body.data.configVerification).toBe("unverified");
    expect(body.data.detail).toBe("ktx child exited");
    const rows = readReloadAuditRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.operation).toBe("failed");

    const statusResp = await app.inject({ method: "GET", url: "/api/admin/mcp-runtime/status" });
    expect(statusResp.statusCode).toBe(200);
    const execution = statusResp.json().data.execution;
    expect(execution.activation).toBe("reload_required");
    expect(execution.reload.state).toBe("failed");
    expect(execution.verification.state).toBe("unverified");
    await app.close();
  });

  it("REQ-0295 P-03: keeps unsupported when fallback reload is skipped (e.g. LUCY_KTX_MCP_RELOAD=0)", async () => {
    await setAuthMode("required");
    const app = await buildApp({
      admin: { id: "owner-one", role: "owner" },
      authMode: "required",
      reload: async () => ({
        requestId: "",
        reloadStatus: "unsupported" as const,
        configVerification: "unverified" as const,
        mcpReachable: "unknown" as const,
        requestedDigest: "",
        actualDigest: "",
        startedAt: new Date().toISOString(),
        finishedAt: new Date().toISOString(),
        durationMs: 5,
        detail: "no supervisor channel"
      }),
      reloadKtxMcpExecutionRuntime: async () => ({
        status: "skipped" as const,
        detail: "LUCY_KTX_MCP_RELOAD=0"
      })
    });

    const response = await app.inject({
      method: "POST",
      url: "/api/admin/mcp-runtime/reload",
      payload: { reason: "user_confirmed" }
    });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.ok).toBe(true);
    expect(body.data.reloadStatus).toBe("unsupported");
    expect(body.data.detail).toBe("LUCY_KTX_MCP_RELOAD=0");
    const rows = readReloadAuditRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.operation).toBe("unsupported");
    await app.close();
  });

  it("REQ-0295 P-03: converts thrown fallback reload error into audited failed response", async () => {
    await setAuthMode("required");
    const app = await buildApp({
      admin: { id: "owner-one", role: "owner" },
      authMode: "required",
      reload: async () => ({
        requestId: "",
        reloadStatus: "unsupported" as const,
        configVerification: "unverified" as const,
        mcpReachable: "unknown" as const,
        requestedDigest: "",
        actualDigest: "",
        startedAt: new Date().toISOString(),
        finishedAt: new Date().toISOString(),
        durationMs: 5,
        detail: "no supervisor channel"
      }),
      reloadKtxMcpExecutionRuntime: async () => {
        throw new Error("ktx CLI was not found in PATH");
      }
    });

    const response = await app.inject({
      method: "POST",
      url: "/api/admin/mcp-runtime/reload",
      payload: { reason: "user_confirmed" }
    });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.ok).toBe(true);
    expect(body.data.reloadStatus).toBe("failed");
    expect(body.data.configVerification).toBe("unverified");
    expect(body.data.detail).toContain("ktx CLI was not found in PATH");
    const rows = readReloadAuditRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.operation).toBe("failed");
    await app.close();
  });

  it("REQ-0309 SC-01: awaits detail readiness refresh before responding on succeeded reload", async () => {
    await setAuthMode("required");
    const finishedAt = "2026-12-23T12:00:00.000Z";
    const calls: Array<{ projectRoot: string; checkedAt?: string }> = [];
    let refreshedBeforeResponse = false;
    const app = await buildApp({
      admin: { id: "owner-one", role: "owner" },
      authMode: "required",
      reload: async () => ({
        requestId: "req-refresh-1",
        reloadStatus: "succeeded" as const,
        configVerification: "verified" as const,
        mcpReachable: "reachable" as const,
        requestedDigest: "digest-a",
        actualDigest: "digest-a",
        startedAt: new Date().toISOString(),
        finishedAt,
        durationMs: 12
      }),
      refreshDetailReadinessAfterReload: async (root, input) => {
        calls.push({ projectRoot: root, ...(input?.checkedAt ? { checkedAt: input.checkedAt } : {}) });
        await Promise.resolve();
        refreshedBeforeResponse = true;
        return {} as never;
      }
    });

    const response = await app.inject({
      method: "POST",
      url: "/api/admin/mcp-runtime/reload",
      payload: { reason: "user_confirmed" }
    });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.data.reloadStatus).toBe("succeeded");
    expect(body.data.configVerification).toBe("verified");
    expect(body.data.mcpReachable).toBe("reachable");
    expect(body.data).not.toHaveProperty("detailReadiness");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.projectRoot).toBe(projectRoot);
    expect(calls[0]?.checkedAt).toBe(finishedAt);
    expect(refreshedBeforeResponse).toBe(true);
    await app.close();
  });

  it("REQ-0309 SC-01: does not refresh detail readiness for failed, already_running, unsupported, or denied paths", async () => {
    await setAuthMode("required");
    let refreshCount = 0;
    const refresh = async () => {
      refreshCount += 1;
      return {} as never;
    };

    for (const reloadStatus of ["failed", "already_running", "unsupported"] as const) {
      const app = await buildApp({
        admin: { id: "owner-one", role: "owner" },
        authMode: "required",
        reload: async () => ({
          requestId: "req-no-refresh",
          reloadStatus,
          configVerification: "unverified" as const,
          requestedDigest: "digest-a",
          startedAt: new Date().toISOString(),
          finishedAt: new Date().toISOString(),
          durationMs: 5
        }),
        refreshDetailReadinessAfterReload: refresh,
        reloadKtxMcpExecutionRuntime: async () => ({ status: "skipped" as const, detail: "test" })
      });
      const response = await app.inject({
        method: "POST",
        url: "/api/admin/mcp-runtime/reload"
      });
      expect(response.statusCode).toBe(200);
      expect(response.json().data.reloadStatus).toBe(reloadStatus);
      await app.close();
    }

    const unauthorized = await buildApp({
      admin: { id: "op-one", role: "operator" },
      authMode: "required",
      refreshDetailReadinessAfterReload: refresh
    });
    const forbidden = await unauthorized.inject({
      method: "POST",
      url: "/api/admin/mcp-runtime/reload"
    });
    expect(forbidden.statusCode).toBe(403);
    await unauthorized.close();

    const unauthenticated = await buildApp({
      admin: null,
      authMode: "required",
      refreshDetailReadinessAfterReload: refresh
    });
    const unauthorizedResp = await unauthenticated.inject({
      method: "POST",
      url: "/api/admin/mcp-runtime/reload"
    });
    expect(unauthorizedResp.statusCode).toBe(401);
    await unauthenticated.close();

    await setAuthMode("open");
    const openMode = await buildApp({
      admin: null,
      authMode: "open",
      refreshDetailReadinessAfterReload: refresh
    });
    const notConfigured = await openMode.inject({
      method: "POST",
      url: "/api/admin/mcp-runtime/reload"
    });
    expect(notConfigured.statusCode).toBe(400);
    await openMode.close();
    expect(refreshCount).toBe(0);
  });

  it("REQ-0309 SC-01: refresh failure keeps reload success and writes a fail-closed cache", async () => {
    await setAuthMode("required");
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const app = await buildApp({
        admin: { id: "owner-one", role: "owner" },
        authMode: "required",
        reload: async () => ({
          requestId: "req-refresh-fail",
          reloadStatus: "succeeded" as const,
          configVerification: "verified" as const,
          mcpReachable: "reachable" as const,
          requestedDigest: "digest-a",
          actualDigest: "digest-a",
          startedAt: new Date().toISOString(),
          finishedAt: "2026-12-23T12:10:00.000Z",
          durationMs: 12
        }),
        refreshDetailReadinessAfterReload: async () => {
          throw new Error("refresh shell failed");
        }
      });

      const response = await app.inject({
        method: "POST",
        url: "/api/admin/mcp-runtime/reload"
      });
      expect(response.statusCode).toBe(200);
      expect(response.json().data.reloadStatus).toBe("succeeded");
      expect(warnSpy).toHaveBeenCalled();

      const { getCachedDetailReadinessReport } = await import("../detail-readiness-runtime.js");
      const cached = getCachedDetailReadinessReport();
      expect(cached).not.toBeNull();
      expect(cached?.detailReadiness).toBe("degraded_unverified");
      expect(cached?.recommendedAction).toBe("inspect_integrity_error");
      expect(cached?.executionReloadSummary.reloadReasonCode).toBe("reload_readiness_refresh_failed");
      await app.close();
    } finally {
      warnSpy.mockRestore();
    }
  });
});
