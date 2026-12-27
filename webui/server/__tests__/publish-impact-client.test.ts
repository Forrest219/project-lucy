import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { fork, type ForkOptions } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveContentPaths } from "../paths.js";
import { advancePublishBaseline, readPublishPendingSnapshot, writePublishBlob } from "../publish-workbench-state.js";
import type { PublishPendingSnapshot } from "../publish-workbench-state.js";

let projectRoot = "";
async function project() {
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-impact-"));
  const configDir = path.join(projectRoot, "authoring");
  const schemaDir = path.join(configDir, "semantic-layer", "demo", "_schema");
  await mkdir(schemaDir, { recursive: true });
  const manifest = path.join(schemaDir, "sales.yaml");
  await writeFile(manifest, "tables:\n  orders:\n    table: sales.orders\n");
  await writeFile(path.join(schemaDir, "..", "orders.yaml"), "grain: [id]\n");
  vi.stubEnv("LUCY_CONTENT_ROOT", configDir);
  const paths = await resolveContentPaths(projectRoot);
  const snapshot = await readPublishPendingSnapshot(projectRoot, paths);
  return { job: { projectRoot, configDir, snapshot }, paths, manifest };
}

afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.doUnmock("node:child_process");
  vi.doUnmock("../runtime/process-drain.js");
  vi.resetModules();
  if (projectRoot) await rm(projectRoot, { recursive: true, force: true });
  projectRoot = "";
});

describe("REQ-0330 impact snapshot", () => {
  it("refuses anonymous access before admission, and lets the owner recover after a capacity failure", async () => {
    const { job, manifest } = await project();
    const dir = path.join(projectRoot, "webui", "config");
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(projectRoot, "ktx.yaml"), "connections: {}\n");
    await writeFile(path.join(dir, "admins.yaml"), 'version: "1"\nadmins: []\n');
    await writeFile(path.join(dir, "access.yaml"), "users: []\n");
    vi.stubEnv("KTX_PROJECT_ROOT", projectRoot);
    vi.stubEnv("LUCY_AUDIT_DB", path.join(projectRoot, "audit.sqlite"));
    vi.stubEnv("LUCY_ADMINS_CONFIG_PATH", path.join(dir, "admins.yaml"));
    vi.stubEnv("LUCY_WEBUI_AUTH", "required");
    vi.stubEnv("LUCY_WEBUI_SESSION_SECRET", randomUUID());
    const client = await import("../publish-impact-client.js");
    const admission = vi.spyOn(client, "runPublishDiff");
    const { buildServer } = await import("../index.js");
    const app = buildServer();
    try {
      const boot = await app.inject({
        method: "POST", url: "/api/auth/bootstrap",
        payload: { adminId: "wbowner", displayName: "工作台测试", password: randomUUID() }
      });
      expect(boot.statusCode).toBe(200);
      const cookie = String(boot.headers["set-cookie"]).split(";")[0];
      expect((await app.inject({ method: "GET", url: "/api/diff" })).statusCode).toBe(401);
      expect(admission).not.toHaveBeenCalled();
      const read = () => app.inject({ method: "GET", url: "/api/diff", headers: { cookie } });
      const extra = path.join(path.dirname(manifest), "large.yaml");
      await writeFile(extra, Buffer.alloc(8 * 1024 * 1024 + 1));
      const tooLarge = await read();
      expect(tooLarge.statusCode).toBe(422);
      expect(tooLarge.json()).toMatchObject({ ok: false, error: { code: "PUBLISH_DIFF_LIMIT" } });
      await rm(extra);
      const ok = await read();
      expect(ok.statusCode).toBe(200);
      expect(ok.json().data.impact).toMatchObject({ complete: true, pendingDigest: job.snapshot.pendingDigest });
    } finally {
      admission.mockRestore();
      await app.close();
      (await import("../proxy/audit.js")).closeAuditDb();
    }
  }, 20_000);

  it("pins the project and content root, retains table identity, and blocks invalid manifests even without changes", async () => {
    const { runPublishDiff } = await import("../publish-impact-client.js");
    const { job, paths, manifest } = await project();
    const read = () => runPublishDiff(async analyze => JSON.stringify(await analyze(job)), new AbortController().signal);
    vi.stubEnv("LUCY_CONTENT_ROOT", "wrong-root");
    const impact = JSON.parse(await read());
    expect(impact.complete).toBe(true);
    expect(impact.tables[0].identity).toEqual({ connectionId: "demo", schema: "sales", table: "orders" });
    expect(impact.tables[0].reasons[0].evidenceRef).toContain("semantic-layer/demo/orders.yaml");

    // Even a previously acknowledged file can become unreadable after a parser upgrade.
    vi.stubEnv("LUCY_CONTENT_ROOT", job.configDir);
    await writeFile(manifest, "tables: [");
    const invalid = await readPublishPendingSnapshot(projectRoot, paths);
    const files: Record<string, string> = {};
    for (const file of invalid.currentFiles) {
      await writePublishBlob(projectRoot, file.digest, await readFile(path.join(job.configDir, file.logicalPath)));
      files[file.logicalPath] = file.digest;
    }
    await advancePublishBaseline(projectRoot, { expectedGeneration: 0, files });
    job.snapshot = await readPublishPendingSnapshot(projectRoot, paths);
    expect(job.snapshot.changes).toHaveLength(0);
    const broken = JSON.parse(await read());
    expect(broken).toMatchObject({ complete: false, unresolved: [{ blocking: true }] });
    expect(JSON.stringify(broken)).not.toContain(projectRoot);
  });

  it("rejects file edits, additions and a baseline advance, then accepts a fresh snapshot", async () => {
    const { runPublishDiff } = await import("../publish-impact-client.js");
    const { job, paths, manifest } = await project();
    const read = () => runPublishDiff(async analyze => JSON.stringify(await analyze(job)), new AbortController().signal);
    const conflict = { code: "PUBLISH_DIFF_CHANGED", statusCode: 409 };
    await writeFile(manifest, "tables: {}\n");
    await expect(read()).rejects.toMatchObject(conflict);
    job.snapshot = await readPublishPendingSnapshot(projectRoot, paths);
    await writeFile(path.join(path.dirname(manifest), "added.yaml"), "tables: {}\n");
    await expect(read()).rejects.toMatchObject(conflict);
    job.snapshot = await readPublishPendingSnapshot(projectRoot, paths);
    await advancePublishBaseline(projectRoot, { expectedGeneration: 0, files: {} });
    await expect(read()).rejects.toMatchObject(conflict);
    job.snapshot = await readPublishPendingSnapshot(projectRoot, paths);
    expect(JSON.parse(await read()).pendingDigest).toBe(job.snapshot.pendingDigest);
  }, 15_000);
});

class FakeChild extends EventEmitter {
  pid = 42;
  exitCode = null;
  signalCode = null;
  send = vi.fn();
  kill = vi.fn();
}

const job = {
  projectRoot: "/isolated",
  configDir: "/isolated/content",
  snapshot: { pendingDigest: "digest", changes: [] } as unknown as PublishPendingSnapshot
};

describe("REQ-0330 read admission", () => {
  it.each(["timeout", "drain", "disconnect"])("stops on %s but keeps the slot and drain ticket until close", async mode => {
    let draining = false;
    const child = new FakeChild();
    vi.doMock("node:child_process", () => ({ fork: () => child }));
    vi.doMock("../runtime/process-drain.js", () => ({ isProcessShuttingDown: () => draining }));
    const { runPublishDiff } = await import("../publish-impact-client.js");
    vi.useFakeTimers();
    const ticket = { id: 1, registerSettle: vi.fn<(fn: () => Promise<void>) => void>(), retireWhenSettled: async () => {} };
    const controller = new AbortController();
    const result = runPublishDiff(async analyze => JSON.stringify(await analyze(job)), controller.signal, ticket).catch(e => e);
    const closed = vi.fn();
    const settled = ticket.registerSettle.mock.calls[0][0]().then(closed);
    await vi.advanceTimersByTimeAsync(0);
    expect(child.send).toHaveBeenCalledOnce();
    if (mode === "disconnect") controller.abort();
    if (mode === "drain") draining = true;
    await vi.advanceTimersByTimeAsync(mode === "timeout" ? 55_000 : 100);
    expect(await result).toMatchObject({ statusCode: mode === "timeout" ? 504 : 503 });
    expect(child.kill).toHaveBeenCalledWith("SIGKILL");
    expect(closed).not.toHaveBeenCalled();
    draining = false;
    const next = vi.fn(async () => "next");
    const fresh = () => runPublishDiff(next, new AbortController().signal);
    child.emit("message", { status: "ok", impact: { pendingDigest: "digest" } });
    await expect(fresh()).rejects.toMatchObject({ statusCode: 429, code: "PUBLISH_DIFF_BUSY" });
    expect(next).not.toHaveBeenCalled();
    child.emit("close", null);
    await settled;
    expect(closed).toHaveBeenCalledOnce();
    await expect(fresh()).resolves.toBe("next");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("includes pre-worker preparation in the deadline and rejects late dispatch", async () => {
    const launch = vi.fn();
    vi.doMock("node:child_process", () => ({ fork: launch }));
    const { runPublishDiff } = await import("../publish-impact-client.js");
    vi.useFakeTimers();
    let resume!: () => void;
    const pending = new Promise<void>(done => { resume = done; });
    const read = runPublishDiff(async analyze => {
      await pending;
      return JSON.stringify(await analyze(job));
    }, new AbortController().signal).catch(e => e);
    await vi.advanceTimersByTimeAsync(55_000);
    expect(await read).toMatchObject({ statusCode: 504 });
    const next = () => runPublishDiff(async () => "next", new AbortController().signal);
    await expect(next()).rejects.toMatchObject({ statusCode: 429 });
    resume();
    await vi.advanceTimersByTimeAsync(1);
    expect(launch).not.toHaveBeenCalled();
    await expect(next()).resolves.toBe("next");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("bounds both payloads and hides startup failures", async () => {
    const launch = vi.fn(() => { throw Error("private-path"); });
    vi.doMock("node:child_process", () => ({ fork: launch }));
    const { runPublishDiff, checkDiffSize } = await import("../publish-impact-client.js");
    const read = (snapshot = job.snapshot) => runPublishDiff(
      async analyze => JSON.stringify(await analyze({ ...job, snapshot })), new AbortController().signal);
    expect(() => checkDiffSize(32 * 1024 * 1024 + 1)).toThrow(/拆分/);
    await expect(read({ ...job.snapshot, baselineIssue: "x".repeat(8 * 1024 * 1024) })).rejects.toMatchObject({ statusCode: 422 });
    expect(launch).not.toHaveBeenCalled();
    await expect(read()).rejects.toMatchObject({ code: "PUBLISH_DIFF_UNAVAILABLE", statusCode: 503 });
    await expect(read()).rejects.not.toThrow(/private-path/);
    expect(launch).toHaveBeenCalledTimes(2);
  });

  it("uses minimal environment, constrains V8 and rejects a crashed child even after a reply", async () => {
    vi.stubEnv("NODE_OPTIONS", "--max-old-space-size=4096");
    vi.stubEnv("SECRET_TEST", "private");
    vi.stubEnv("LC_COLLATE", "zh_CN.UTF-8");
    const seen = vi.fn();
    vi.doMock("node:child_process", () => ({
      fork: (_: URL, args: string[], options: ForkOptions) => {
        const proc = fork("probe", args, { ...options, execArgv: [...options.execArgv!, "-e", `
          process.on("message", () => {
            process.send({ status: "LIMIT", heap: require("node:v8").getHeapStatistics().heap_size_limit,
              locale: process.env.LC_COLLATE, secret: process.env.SECRET_TEST, dir: process.env.LUCY_CONTENT_ROOT }, () => process.exit(1));
          })
        `] });
        proc.once("message", seen);
        return proc;
      }
    }));
    const { runPublishDiff } = await import("../publish-impact-client.js");
    await expect(runPublishDiff(async analyze => JSON.stringify(await analyze(job)), new AbortController().signal))
      .rejects.toMatchObject({ statusCode: 503 });
    expect(seen.mock.calls[0][0].secret).toBeUndefined();
    expect(seen.mock.calls[0][0].locale).toBe("zh_CN.UTF-8");
    expect(seen.mock.calls[0][0].dir).toBe(job.configDir);
    expect(seen.mock.calls[0][0].heap).toBeLessThanOrEqual((1024 + 24) * 1024 * 1024);
  });
});
