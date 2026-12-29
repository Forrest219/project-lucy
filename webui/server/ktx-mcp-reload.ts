import { execFile, type ExecFileException } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createConnection } from "node:net";
import { KtxCliError } from "./ktx.js";
import { resetExecutionRuntimeProbeForTests } from "./admin/mcp-runtime.js";
import { acknowledgeOpsEvidenceReload } from "./ops-evidence/readiness.js";
import { acquireMcpReloadWindow, awaitReloadDeadline, McpReloadDeadlineError, reloadInflightGraceMs, remainingReloadMs, type McpReloadLease } from "./runtime/mcp-process-work.js";
import { scheduleConfigReload, type ConfigReloadResult } from "./runtime/config-reload-coalescer.js";

type ExecFileImpl = typeof execFile;

export type KtxMcpReloadResult = {
  status: "reloaded" | "started" | "skipped" | "failed";
  detail: string;
  reloadScheduled?: boolean;
  targetGeneration?: number;
};

export type ConfigReloadContext = {
  actor?: string;
  changeType?: string;
  targetScope?: string;
  catalogReload?: (run: () => Promise<KtxMcpReloadResult>) => Promise<KtxMcpReloadResult>;
};

export type ReloadKtxMcpOptions = {
  execFileImpl?: ExecFileImpl;
  waitForReady?: (host: string, port: number, timeoutMs: number) => Promise<boolean>;
  timeoutMs?: number;
  deadlineAt?: number;
  connectionId?: string;
  enabledTables?: boolean;
  verifyLoaded?: (deadlineAt: number) => Promise<boolean>;
  /**
   * REQ-0148 — 由调用方（语义装载结算）预先持有的重载窗租约。提供时本函数
   * 不再自行 acquire／drain／release：重载窗从调用方停止前一直握到内部读回结束。
   */
  leaseOverride?: McpReloadLease;
};

let reloadChain: Promise<unknown> = Promise.resolve();

/** Test-only: drop any queued / in-flight reload chain so suites cannot leak into each other. */
export function resetKtxMcpReloadChainForTests(): void {
  reloadChain = Promise.resolve();
}

function scrubSecrets(text: string): string {
  let out = text;
  for (const key of ["KTX_INTERNAL_TOKEN", "KTX_MCP_TOKEN"]) {
    const value = process.env[key]?.trim();
    if (value) out = out.split(value).join("[redacted]");
  }
  return out;
}

function mcpBind() {
  const host = process.env.LUCY_PROXY_UPSTREAM_HOST?.trim() || process.env.KTX_MCP_HOST?.trim() || "127.0.0.1";
  const port = Number(process.env.LUCY_PROXY_UPSTREAM_PORT || process.env.KTX_MCP_PORT || 7878);
  return { host, port: Number.isInteger(port) && port > 0 ? port : 7878 };
}

function runKtx(
  execFileImpl: ExecFileImpl,
  args: string[],
  projectRoot: string,
  timeoutMs: number,
  extraEnv: Record<string, string> = {}
): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFileImpl(
      "ktx",
      args,
      {
        cwd: projectRoot,
        timeout: timeoutMs,
        killSignal: "SIGKILL",
        env: { ...process.env, POSTHOG_DISABLED: process.env.POSTHOG_DISABLED ?? "1", ...extraEnv }
      },
      (error: ExecFileException | null, stdout: string | Buffer, stderr: string | Buffer) => {
        const out = stdout.toString();
        const err = stderr.toString();
        if (error?.code === "ENOENT") {
          reject(new KtxCliError("ktx CLI was not found in PATH"));
          return;
        }
        const exitCode = !error ? 0 : typeof error.code === "number" ? error.code : 1;
        resolve({ exitCode, stdout: out, stderr: err });
      }
    );
  });
}

export function waitForTcpPort(host: string, port: number, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve) => {
    const attempt = () => {
      const socket = createConnection({ host, port });
      let settled = false;
      const fail = () => {
        if (settled) return;
        settled = true;
        socket.destroy();
        if (Date.now() >= deadline) {
          resolve(false);
          return;
        }
        setTimeout(attempt, Math.min(150, Math.max(1, deadline - Date.now())));
      };
      socket.once("connect", () => {
        if (settled) return;
        settled = true;
        socket.end();
        resolve(true);
      });
      socket.once("error", fail);
      socket.setTimeout(Math.min(400, Math.max(1, deadline - Date.now())), fail);
    };
    attempt();
  });
}

async function reloadKtxMcpExecutionRuntimeUnqueued(
  projectRoot: string,
  options: ReloadKtxMcpOptions,
  caller: { readonly timedOut: boolean }
): Promise<KtxMcpReloadResult> {
  if (process.env.LUCY_KTX_MCP_RELOAD === "0") {
    return { status: "skipped", detail: "LUCY_KTX_MCP_RELOAD=0" };
  }
  const execFileImpl = options.execFileImpl ?? execFile;
  const deadlineAt = options.deadlineAt ?? Date.now() + Math.min(options.timeoutMs ?? 60_000, 60_000);
  let lease: ReturnType<typeof acquireMcpReloadWindow> | undefined;
  const { host, port } = mcpBind();
  const token = process.env.KTX_INTERNAL_TOKEN?.trim() || process.env.KTX_MCP_TOKEN?.trim();
  let settledOk = false;
  try {
    remainingReloadMs(deadlineAt);
    const leaseOverride = options.leaseOverride;
    if (leaseOverride) {
      // 结算函数已持有重载窗并完成排空；只借用其断言，不重复 acquire。
      lease = leaseOverride;
    } else {
      lease = acquireMcpReloadWindow(`cli-${randomUUID()}`, deadlineAt, options.enabledTables);
      const drainMs = Math.min(20_000, Number(process.env.LUCY_KTX_RELOAD_DRAIN_TIMEOUT_MS) || reloadInflightGraceMs());
      if (!await lease.waitForIdle(Math.min(drainMs, remainingReloadMs(deadlineAt)))) {
        return { status: "failed", detail: "执行层重载等待在途查询结束超时；未停止执行层，请待原查询结束后重试" };
      }
      lease.assertCanProceed();
    }
    const configuration = options.verifyLoaded ? null : await (async () => {
      const { readProject } = await import("./project.js");
      const evidence = await import("./mcp-runtime-state.js");
      const project = await readProject(projectRoot);
      const digest = await evidence.readKtxYamlDigest(projectRoot);
      return { expected: project.connections.map((c) => c.id), digest, evidence };
    })();
    lease.assertCanProceed();
    // Drain/config reads can outlive the caller. Once stop has started the
    // owner must still finish the transition and release its own lease.
    if (caller.timedOut) throw new McpReloadDeadlineError();
    configuration?.evidence.clearExecutionRuntimeObservations();
    const stopped = await runKtx(execFileImpl, ["--project-dir", projectRoot, "mcp", "stop"], projectRoot, remainingReloadMs(deadlineAt, 10_000));
    if (stopped.exitCode !== 0) return { status: "failed", detail: scrubSecrets(stopped.stderr || "KTX MCP stop failed") };
    lease.assertCanProceed();
    const startArgs = [
      "--project-dir",
      projectRoot,
      "mcp",
      "start",
      "--host",
      host,
      "--port",
      String(port)
    ];
    if (token) startArgs.push("--token", token);
    const startDeadline = Math.min(deadlineAt, Date.now() + 20_000);
    const started = await runKtx(execFileImpl, startArgs, projectRoot, remainingReloadMs(startDeadline), token ? { KTX_MCP_TOKEN: token } : {});
    const startedText = `${started.stdout}\n${started.stderr}`;
    // An old daemon that is still listening did not load the new ktx.yaml.
    // Port readiness alone is not a successful reload. "already in use" is the
    // supervised-port collision (Spec 191 / connection-create plan UT-RELOAD-02).
    const portBusy = /already running|already in use/i.test(startedText);
    if (started.exitCode !== 0 || portBusy || !/daemon started/i.test(started.stdout)) {
      return {
        status: "failed",
        detail: scrubSecrets(
          portBusy
            ? `KTX MCP was not restarted, so the new ktx.yaml is not loaded. ${startedText}`
            : startedText || `KTX MCP did not start a new daemon (exit ${started.exitCode})`
        ).trim()
      };
    }
    lease.assertCanProceed();
    const ready = await (options.waitForReady ?? waitForTcpPort)(host, port, remainingReloadMs(startDeadline));
    remainingReloadMs(startDeadline); // A readiness callback cannot extend the start phase.
    resetExecutionRuntimeProbeForTests();
    if (!ready) {
      return {
        status: "failed",
        detail: `KTX MCP did not listen on ${host}:${port} after reload`
      };
    }
    lease.assertCanProceed();
    const verified = options.verifyLoaded
      ? await options.verifyLoaded(deadlineAt)
      : await (async () => {
        const { verifyConfigLoaded } = await import("./admin/mcp-runtime-reload.js");
        if (!configuration) return false;
        const outcome = await verifyConfigLoaded(configuration.expected, options.connectionId, deadlineAt);
        const current = await configuration.evidence.readKtxYamlDigest(projectRoot);
        if (outcome.state !== "verified" || current !== configuration.digest) return false;
        for (const connectionId of configuration.expected) configuration.evidence.recordExecutionRuntimeObservation({
          connectionId, configDigest: configuration.digest, status: "ok", checkedAt: new Date().toISOString(), detail: "直接重载后通过连接级证据确认已加载"
        });
        return true;
      })();
    if (!verified) return { status: "failed", detail: "执行层已重启，但没有取得连接级配置加载证据" };
    lease.assertCanProceed();
    // REQ-0235 D1：仅在默认校验路径取得确切消化摘要（configuration !== null）且校验通过时更新摘要戳；
    // 传入自定义 verifyLoaded 钩子时无法确定已加载摘要，不写戳（已知边界）。
    if (configuration) {
      try {
        await acknowledgeOpsEvidenceReload(projectRoot, configuration.digest);
      } catch (error) {
        console.warn(
          "[ktx-mcp-reload] failed to acknowledge ops-evidence reload:",
          error instanceof Error ? error.message : String(error)
        );
      }
    }
    settledOk = true;
    return {
      status: "reloaded",
      detail: scrubSecrets(started.stdout).trim() || `KTX MCP listening on ${host}:${port}`
    };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return { status: "failed", detail: scrubSecrets(detail) };
  } finally {
    if (!options.leaseOverride) {
      lease?.release(settledOk ? "ok" : "failed"); // Runs on ACTUAL settlement, never on caller Promise.race timeout.
    }
  }
}

export function reloadKtxMcpExecutionRuntime(
  projectRoot: string,
  options: ReloadKtxMcpOptions = {}
): Promise<KtxMcpReloadResult> {
  const deadlineAt = Math.min(options.deadlineAt ?? Infinity, Date.now() + Math.min(options.timeoutMs ?? 60_000, 60_000));
  // Timer delivery and Date.now() may disagree. A timeout already returned
  // to this caller is final even if the wall clock still shows time left.
  const caller = { timedOut: false };
  const runIfStillWithinDeadline = async (): Promise<KtxMcpReloadResult> => {
    if (caller.timedOut || Date.now() >= deadlineAt) {
      return { status: "failed", detail: new McpReloadDeadlineError().message };
    }
    return reloadKtxMcpExecutionRuntimeUnqueued(projectRoot, { ...options, deadlineAt }, caller);
  };
  const actual = reloadChain.then(runIfStillWithinDeadline, runIfStillWithinDeadline);
  reloadChain = actual.catch(() => undefined);
  return awaitReloadDeadline(actual, deadlineAt).catch((error: unknown) => {
    if (error instanceof McpReloadDeadlineError) caller.timedOut = true;
    return { status: "failed" as const, detail: error instanceof Error ? error.message : String(error) };
  });
}

/**
 * Make the running execution layer re-read ktx.yaml.
 *
 * The customer container owns KTX with `mcp start --foreground`. `ktx mcp stop`
 * cannot replace that process, and "already running" means the new file was
 * not loaded. Ask the supervisor to restart its own child first. The CLI
 * stop/start path remains for a process that is not supervised.
 */
async function reloadKtxMcpAfterConfigWriteUncoalesced(
  projectRoot: string,
  connectionId?: string,
  enabledTables = false
): Promise<KtxMcpReloadResult> {
  const deadlineAt = Date.now() + Math.min(60_000, Number(process.env.LUCY_KTX_RELOAD_TIMEOUT_MS) || 60_000);
  const channel = await reloadThroughSupervisor(projectRoot, connectionId, deadlineAt, enabledTables);
  const result = channel ?? await reloadKtxMcpExecutionRuntime(projectRoot, { deadlineAt, connectionId, enabledTables });
  if (result.status === "failed") {
    console.error("[ktx-mcp-reload] failed to reload KTX MCP after ktx.yaml write:", result.detail);
  }
  return result;
}

export async function reloadKtxMcpAfterConfigWrite(
  projectRoot: string,
  connectionId?: string,
  enabledTables = false,
  options: ConfigReloadContext = {}
): Promise<KtxMcpReloadResult> {
  const changeType = options.changeType ?? (enabledTables ? "enabled_tables_update" : "config_write");
  return scheduleConfigReload(
    projectRoot,
    {
      changeType,
      ...(options.actor ? { actor: options.actor } : {}),
      targetScope: options.targetScope ?? connectionId ?? projectRoot
    },
    async (): Promise<ConfigReloadResult> => {
      const run = () => reloadKtxMcpAfterConfigWriteUncoalesced(projectRoot, connectionId, enabledTables);
      const result = options.catalogReload ? await options.catalogReload(run) : await run();
      return {
        status: result.status,
        detail: result.detail,
        ...(result.reloadScheduled !== undefined ? { reloadScheduled: result.reloadScheduled } : {}),
        ...(result.targetGeneration !== undefined ? { targetGeneration: result.targetGeneration } : {})
      };
    }
  );
}

async function reloadThroughSupervisor(
  projectRoot: string,
  connectionId?: string,
  deadlineAt?: number,
  enabledTables = false
): Promise<KtxMcpReloadResult | null> {
  try {
    const { reloadExecutionRuntime } = await import("./admin/mcp-runtime-reload.js");
    const channel = await reloadExecutionRuntime({
      projectRoot,
      deadlineAt,
      ...(connectionId ? { connectionId } : {}),
      ...(enabledTables ? { enabledTables: true } : {}),
      reason: "ktx.yaml write"
    });
    if (channel.reloadStatus === "unsupported") return null;
    if (
      channel.reloadStatus === "succeeded" &&
      channel.configVerification === "verified" &&
      (channel.activation ?? "current") === "current"
    ) {
      return {
        status: "reloaded",
        detail: channel.detail?.trim() || "执行层已重读 ktx.yaml"
      };
    }
    if (channel.reloadStatus === "succeeded") {
      return {
        status: "failed",
        detail: channel.detail?.trim() || "执行层已重启，但没有确认新连接已加载"
      };
    }
    return {
      status: "failed",
      detail: channel.detail?.trim() || `执行层重载未完成（${channel.reloadStatus}）`
    };
  } catch (error) {
    // Missing supervisor module means this process is not a customer/supervised
    // runtime — keep the CLI stop/start fallback. Other failures stay hard fails.
    const code = (error as NodeJS.ErrnoException | undefined)?.code;
    if (code === "MODULE_NOT_FOUND" || code === "ERR_MODULE_NOT_FOUND") {
      return null;
    }
    const detail = error instanceof Error ? error.message : String(error);
    return { status: "failed", detail };
  }
}
