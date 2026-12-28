import { EventEmitter } from "node:events";
import type { ServerResponse } from "node:http";
import { markProcessServing, resetProcessDrainForTests } from "../runtime/process-drain.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ExecFileException } from "node:child_process";
import { reloadKtxMcpAfterConfigWrite, reloadKtxMcpExecutionRuntime, resetKtxMcpReloadChainForTests } from "../ktx-mcp-reload";

import { admitMcpProcessWork, currentMcpReloadWindow, resetMcpReloadWorkForTests } from "../runtime/mcp-process-work.js";

afterEach(() => {
  resetMcpReloadWorkForTests();
  resetProcessDrainForTests();
  resetKtxMcpReloadChainForTests();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

const supervisor = vi.hoisted(() => ({
  reloadExecutionRuntime: vi.fn()
}));

vi.mock("../admin/mcp-runtime-reload.js", () => ({
  reloadExecutionRuntime: supervisor.reloadExecutionRuntime
}));

function execFileMock(script: (args: string[]) => { stdout: string; stderr?: string; error?: ExecFileException | null }) {
  return vi.fn((
    _cmd: string,
    args: readonly string[],
    _opts: unknown,
    cb: (error: ExecFileException | null, stdout: string, stderr: string) => void
  ) => {
    const result = script([...args]);
    cb(result.error ?? null, result.stdout, result.stderr ?? "");
  });
}

describe("reloadKtxMcpExecutionRuntime", () => {
  it("stops then starts the managed KTX MCP daemon and waits until it listens", async () => {
    const previous = process.env.LUCY_KTX_MCP_RELOAD;
    process.env.LUCY_KTX_MCP_RELOAD = "1";
    const calls: string[][] = [];
    const execFileImpl = execFileMock((args) => {
      calls.push(args);
      return { stdout: args.includes("stop") ? "ktx MCP daemon stopped.\n" : "ktx MCP daemon started: http://127.0.0.1:7878/mcp\n" };
    }) as never;

    try {
      const result = await reloadKtxMcpExecutionRuntime("/tmp/lucy-project", {
        execFileImpl,
        waitForReady: async () => true,
        verifyLoaded: async () => true
      });

      expect(result.status).toBe("reloaded");
      expect(calls[0]).toEqual(["--project-dir", "/tmp/lucy-project", "mcp", "stop"]);
      expect(calls[1]?.slice(0, 8)).toEqual([
        "--project-dir",
        "/tmp/lucy-project",
        "mcp",
        "start",
        "--host",
        "127.0.0.1",
        "--port",
        "7878"
      ]);
      expect(calls[1]).not.toContain("--foreground");
    } finally {
      if (previous === undefined) delete process.env.LUCY_KTX_MCP_RELOAD;
      else process.env.LUCY_KTX_MCP_RELOAD = previous;
    }
  });

  it("does not treat a still-running daemon as a successful reload", async () => {
    const previous = process.env.LUCY_KTX_MCP_RELOAD;
    process.env.LUCY_KTX_MCP_RELOAD = "1";
    const execFileImpl = execFileMock((args) => {
      if (args.includes("stop")) return { stdout: "ktx MCP daemon stopped.\n" };
      return { stdout: "ktx MCP daemon already running: http://127.0.0.1:7878/mcp\n", error: { code: 1 } as ExecFileException };
    }) as never;
    try {
      const result = await reloadKtxMcpExecutionRuntime("/tmp/lucy-project", {
        execFileImpl,
        waitForReady: async () => true,
        verifyLoaded: async () => true
      });
      expect(result.status).toBe("failed");
      expect(result.detail).toContain("not restarted");
    } finally {
      if (previous === undefined) delete process.env.LUCY_KTX_MCP_RELOAD;
      else process.env.LUCY_KTX_MCP_RELOAD = previous;
    }
  });

  it("UT-RELOAD-02: CLI fallback fails when start reports port already in use", async () => {
    const previous = process.env.LUCY_KTX_MCP_RELOAD;
    process.env.LUCY_KTX_MCP_RELOAD = "1";
    supervisor.reloadExecutionRuntime.mockResolvedValue({
      reloadStatus: "unsupported",
      configVerification: "unverified",
      detail: "当前部署不支持执行层重载"
    });
    const execFileImpl = execFileMock((args) => {
      if (args.includes("stop")) return { stdout: "ktx MCP daemon stopped.\n" };
      return {
        stdout: "",
        stderr: "Error: Port 7878 is already in use.",
        error: { code: 1 } as ExecFileException
      };
    }) as never;
    try {
      // Force the CLI path by calling the execution runtime helper directly
      // (write-path falls through here when capability is unsupported).
      const result = await reloadKtxMcpExecutionRuntime("/tmp/lucy-project", {
        execFileImpl,
        waitForReady: async () => true,
        verifyLoaded: async () => true
      });
      expect(result.status).toBe("failed");
      expect(result.detail).toMatch(/already in use|not restarted/i);
      expect(result.detail).toContain("7878");
    } finally {
      if (previous === undefined) delete process.env.LUCY_KTX_MCP_RELOAD;
      else process.env.LUCY_KTX_MCP_RELOAD = previous;
    }
  });

  it("UT-RELOAD-01: with supervisor capability, write path uses request/controller and not CLI start", async () => {
    const previous = process.env.LUCY_KTX_MCP_RELOAD;
    // If the write path wrongly fell through to CLI, LUCY_KTX_MCP_RELOAD=1 would
    // attempt a real `ktx mcp start`. Keeping reload enabled proves the supervisor
    // branch short-circuits before that.
    process.env.LUCY_KTX_MCP_RELOAD = "1";
    supervisor.reloadExecutionRuntime.mockClear();
    supervisor.reloadExecutionRuntime.mockResolvedValue({
      reloadStatus: "succeeded",
      configVerification: "verified",
      detail: "执行层已重读 ktx.yaml"
    });
    try {
      const result = await reloadKtxMcpAfterConfigWrite("/tmp/lucy-project", "hive-jd");
      expect(result).toMatchObject({ status: "reloaded", detail: "执行层已重读 ktx.yaml" });
      expect(supervisor.reloadExecutionRuntime).toHaveBeenCalledTimes(1);
      expect(supervisor.reloadExecutionRuntime).toHaveBeenCalledWith(expect.objectContaining({
        projectRoot: "/tmp/lucy-project",
        connectionId: "hive-jd",
        reason: "ktx.yaml write",
        deadlineAt: expect.any(Number)
      }));
    } finally {
      if (previous === undefined) delete process.env.LUCY_KTX_MCP_RELOAD;
      else process.env.LUCY_KTX_MCP_RELOAD = previous;
    }
  });

  it("asks the supervisor to re-read ktx.yaml before touching the CLI daemon", async () => {
    const previous = process.env.LUCY_KTX_MCP_RELOAD;
    process.env.LUCY_KTX_MCP_RELOAD = "0";
    supervisor.reloadExecutionRuntime.mockResolvedValue({
      reloadStatus: "succeeded",
      configVerification: "verified",
      detail: "执行层已重读 ktx.yaml"
    });
    try {
      const result = await reloadKtxMcpAfterConfigWrite("/tmp/lucy-project", "hive-jd");
      expect(result).toMatchObject({ status: "reloaded", detail: "执行层已重读 ktx.yaml" });
      expect(supervisor.reloadExecutionRuntime).toHaveBeenCalledWith(expect.objectContaining({
        projectRoot: "/tmp/lucy-project",
        connectionId: "hive-jd",
        reason: "ktx.yaml write",
        deadlineAt: expect.any(Number)
      }));
    } finally {
      if (previous === undefined) delete process.env.LUCY_KTX_MCP_RELOAD;
      else process.env.LUCY_KTX_MCP_RELOAD = previous;
    }
  });

  it("does not report reloaded when the supervisor restarted without loading the connection", async () => {
    const previous = process.env.LUCY_KTX_MCP_RELOAD;
    process.env.LUCY_KTX_MCP_RELOAD = "0";
    supervisor.reloadExecutionRuntime.mockResolvedValue({
      reloadStatus: "succeeded",
      configVerification: "failed",
      detail: "Connection \"hive-jd\" is not configured in ktx.yaml"
    });
    try {
      const result = await reloadKtxMcpAfterConfigWrite("/tmp/lucy-project", "hive-jd");
      expect(result.status).toBe("failed");
      expect(result.detail).toContain("hive-jd");
    } finally {
      if (previous === undefined) delete process.env.LUCY_KTX_MCP_RELOAD;
      else process.env.LUCY_KTX_MCP_RELOAD = previous;
    }
  });

  it("does not use ktx mcp stop when the supervisor reports the reload failed", async () => {
    const previous = process.env.LUCY_KTX_MCP_RELOAD;
    process.env.LUCY_KTX_MCP_RELOAD = "0";
    supervisor.reloadExecutionRuntime.mockResolvedValue({
      reloadStatus: "failed",
      detail: "执行层重载通道的 supervisor 进程已退出"
    });
    try {
      const result = await reloadKtxMcpAfterConfigWrite("/tmp/lucy-project");
      expect(result.status).toBe("failed");
      expect(result.detail).toContain("supervisor");
    } finally {
      if (previous === undefined) delete process.env.LUCY_KTX_MCP_RELOAD;
      else process.env.LUCY_KTX_MCP_RELOAD = previous;
    }
  });

  it("falls back to the CLI daemon when this process has no supervisor", async () => {
    const previous = process.env.LUCY_KTX_MCP_RELOAD;
    process.env.LUCY_KTX_MCP_RELOAD = "0";
    supervisor.reloadExecutionRuntime.mockResolvedValue({
      reloadStatus: "unsupported",
      detail: "当前部署不支持执行层重载"
    });
    try {
      const result = await reloadKtxMcpAfterConfigWrite("/tmp/lucy-project");
      expect(result).toMatchObject({ status: "skipped", detail: "LUCY_KTX_MCP_RELOAD=0" });
    } finally {
      if (previous === undefined) delete process.env.LUCY_KTX_MCP_RELOAD;
      else process.env.LUCY_KTX_MCP_RELOAD = previous;
    }
  });

  it("falls back to the CLI daemon when the supervisor module is missing", async () => {
    const previous = process.env.LUCY_KTX_MCP_RELOAD;
    process.env.LUCY_KTX_MCP_RELOAD = "0";
    supervisor.reloadExecutionRuntime.mockRejectedValue(
      Object.assign(new Error("Cannot find module './admin/mcp-runtime-reload.js'"), {
        code: "ERR_MODULE_NOT_FOUND"
      })
    );
    try {
      const result = await reloadKtxMcpAfterConfigWrite("/tmp/lucy-project");
      expect(result).toMatchObject({ status: "skipped", detail: "LUCY_KTX_MCP_RELOAD=0" });
    } finally {
      if (previous === undefined) delete process.env.LUCY_KTX_MCP_RELOAD;
      else process.env.LUCY_KTX_MCP_RELOAD = previous;
    }
  });

  it("does not release the direct owner when only the caller deadline expires", async () => {
    vi.stubEnv("LUCY_KTX_MCP_RELOAD", "1");
    let settle!: (value: boolean) => void;
    let entered!: () => void;
    const reached = new Promise<void>((resolve) => { entered = resolve; });
    const verification = new Promise<boolean>((resolve) => { settle = resolve; });
    const execFileImpl = execFileMock((args) => ({ stdout: args.includes("stop") ? "stopped" : "daemon started" })) as never;
    const pending = reloadKtxMcpExecutionRuntime("/tmp/direct-evidence", {
      execFileImpl, timeoutMs: 100, waitForReady: async () => true,
      verifyLoaded: async () => { entered(); return verification; }
    });
    await reached;
    expect((await pending).status).toBe("failed");
    expect(currentMcpReloadWindow()).not.toBeNull();
    settle(true);
    await vi.waitFor(() => expect(currentMcpReloadWindow()).toBeNull());
    expect(execFileImpl).toHaveBeenCalledTimes(2);
  });

  it("never starts an expired queue entry even when the wall clock moves back", async () => {
    vi.stubEnv("LUCY_KTX_MCP_RELOAD", "1");
    vi.useFakeTimers();
    const started = Date.now();
    const calls: string[] = [];
    const execFileImpl = execFileMock((args) => {
      calls.push(args[1]);
      return { stdout: args.includes("stop") ? "stopped" : "daemon started" };
    }) as never;
    const options = { execFileImpl, timeoutMs: 1000, waitForReady: async () => true, verifyLoaded: async () => true };
    let release!: (ok: boolean) => void;
    const verification = new Promise<boolean>(resolve => { release = resolve; });
    const first = reloadKtxMcpExecutionRuntime("/tmp/owner", { ...options, verifyLoaded: () => verification });
    await vi.advanceTimersByTimeAsync(0);
    const owner = currentMcpReloadWindow();
    expect(owner).not.toBeNull();
    const expired = reloadKtxMcpExecutionRuntime("/tmp/expired", { ...options, timeoutMs: 25 });
    await vi.advanceTimersByTimeAsync(25);
    expect((await expired).status).toBe("failed");
    expect(currentMcpReloadWindow()).toEqual(owner);
    vi.setSystemTime(started + 24);
    const next = reloadKtxMcpExecutionRuntime("/tmp/next", options);
    release(true);
    expect((await first).status).toBe("reloaded");
    expect((await next).status).toBe("reloaded");
    expect(calls).toEqual(["/tmp/owner", "/tmp/owner", "/tmp/next", "/tmp/next"]);
    expect(currentMcpReloadWindow()).toBeNull();
  });

  it("does not issue a late stop when caller timeout wins during drain", async () => {
    vi.stubEnv("LUCY_KTX_MCP_RELOAD", "1");
    vi.useFakeTimers();
    markProcessServing();
    const res = new EventEmitter() as ServerResponse;
    const admitted = admitMcpProcessWork(res);
    if (!admitted.ok) throw admitted.error;
    const running = admitted.run(async () => {});
    const execFileImpl = execFileMock(() => ({ stdout: "ok" }));
    const reload = reloadKtxMcpExecutionRuntime("/tmp/draining", {
      execFileImpl: execFileImpl as never, timeoutMs: 25, waitForReady: async () => true,
      verifyLoaded: async () => true
    });
    await vi.advanceTimersByTimeAsync(20);
    // Keep the wall clock behind the deadline as the caller timer fires.
    vi.setSystemTime(Date.now() - 10);
    await vi.advanceTimersByTimeAsync(5);
    expect((await reload).status).toBe("failed");
    expect(currentMcpReloadWindow()).not.toBeNull();
    res.emit("finish");
    await running;
    vi.setSystemTime(Date.now() - 11);
    await vi.advanceTimersByTimeAsync(20);
    expect(execFileImpl).not.toHaveBeenCalled();
    expect(currentMcpReloadWindow()).toBeNull();
  });

  it("includes queue wait in the direct deadline and never restarts a queued expired request", async () => {
    vi.stubEnv("LUCY_KTX_MCP_RELOAD", "1");
    let settle!: (value: boolean) => void;
    let entered!: () => void;
    const reached = new Promise<void>((resolve) => { entered = resolve; });
    const verification = new Promise<boolean>((resolve) => { settle = resolve; });
    const execFileImpl = execFileMock((args) => ({ stdout: args.includes("stop") ? "stopped" : "daemon started" })) as never;
    const first = reloadKtxMcpExecutionRuntime("/tmp/direct-first", {
      execFileImpl, timeoutMs: 1_000, waitForReady: async () => true,
      verifyLoaded: async () => { entered(); return verification; }
    });
    await reached;
    const second = reloadKtxMcpExecutionRuntime("/tmp/direct-expired", {
      execFileImpl, timeoutMs: 25, waitForReady: async () => true, verifyLoaded: async () => true
    });
    expect((await second).status).toBe("failed");
    settle(true); expect((await first).status).toBe("reloaded");
    await vi.waitFor(() => expect(currentMcpReloadWindow()).toBeNull());
    // Intent: the expired queued caller must not drive its own stop/start.
    const projectDirs = (execFileImpl as unknown as ReturnType<typeof vi.fn>).mock.calls.map(
      (call) => {
        const args = call[1] as string[];
        const idx = args.indexOf("--project-dir");
        return idx >= 0 ? args[idx + 1] : undefined;
      }
    );
    expect(projectDirs.some((dir) => dir === "/tmp/direct-first")).toBe(true);
    expect(projectDirs).not.toContain("/tmp/direct-expired");
  });

  it("does not equate TCP readiness to configuration verification", async () => {
    vi.stubEnv("LUCY_KTX_MCP_RELOAD", "1");
    const execFileImpl = execFileMock((args) => ({ stdout: args.includes("stop") ? "stopped" : "daemon started" })) as never;
    const result = await reloadKtxMcpExecutionRuntime("/tmp/direct-no-proof", {
      execFileImpl, waitForReady: async () => true, verifyLoaded: async () => false
    });
    expect(result.status).toBe("failed"); expect(result.detail).toContain("连接级");
  });

  it("shares the same 20-second startup stage between CLI start and readiness", async () => {
    vi.stubEnv("LUCY_KTX_MCP_RELOAD", "1");
    vi.useFakeTimers(); vi.setSystemTime(new Date("2026-11-20T00:00:00Z"));
    const execFileImpl = vi.fn((_cmd, args, _options, callback) => {
      if ((args as string[]).includes("start")) vi.setSystemTime(Date.now() + 19_000);
      callback(null, (args as string[]).includes("start") ? "daemon started" : "stopped", "");
    }) as never;
    try {
      const result = await reloadKtxMcpExecutionRuntime("/tmp/direct-shared-start", {
        execFileImpl,
        waitForReady: async () => { vi.setSystemTime(Date.now() + 19_000); return true; },
        verifyLoaded: async () => true
      });
      expect(result.status).toBe("failed");
    } finally { vi.useRealTimers(); }
  });

  it("can be skipped with LUCY_KTX_MCP_RELOAD=0", async () => {
    const previous = process.env.LUCY_KTX_MCP_RELOAD;
    process.env.LUCY_KTX_MCP_RELOAD = "0";
    try {
      const execFileImpl = execFileMock(() => ({ stdout: "" })) as never;
      const result = await reloadKtxMcpExecutionRuntime("/tmp/lucy-project", { execFileImpl });
      expect(result.status).toBe("skipped");
      expect(execFileImpl).not.toHaveBeenCalled();
    } finally {
      if (previous === undefined) delete process.env.LUCY_KTX_MCP_RELOAD;
      else process.env.LUCY_KTX_MCP_RELOAD = previous;
    }
  });
});
