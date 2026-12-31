import { guardRecoveryJob } from "../recovery/guard-job.js";
import { getOpsToolSpec } from "../ops/control-plane.js";
import { opsDeny, type OpsEnvelope } from "../ops/ops-envelope.js";
import type { OpsToolAuthority, OpsToolInvocation } from "../ops/ops-tools.js";
import type { IpcMethodHandler, UdsIpcCallOptions } from "../ipc/uds-provider.js";

import { AUTHORING_PREPARE_TOTAL_BUDGET_MS, AUTHORING_PREVIEW_TIMEOUT_MS, shouldRunDirectPreviewAuthoring } from "../ops/authoring-routing.js";

// The control socket carries up to 1 MiB of MCP input plus the IPC envelope.
export const CONTROL_REQUEST_BYTES = 1024 * 1024 + 4096;
export const INVOKE_CONTROL_TOOL = "controlTool.invoke";

export type ControlToolInvocation = OpsToolInvocation & { tokenHash?: string };

/**
 * 控制面侧一次性权威解析（REQ-0171 T08 / REQ-0161 写前置）。
 *
 * 身份（`userId`）与授权载体（`authority`）必须来自**同一份已验证快照**；
 * `authority` 只在控制面进程内流转——IPC 载荷仍只有
 * `toolName / userId / tokenHash / args / profile`，不新增外部权威字段，不传原始 Token。
 *
 * `writeActiveProof`：写所需的**精确活跃证明**是否在场（复读快照与权威基线
 * 逐字节一致，见 runtime/ops-authority-seam）。缺失时**只阻断写工具**
 * （`unavailable`，可带原幂等键重试）；授权的常规查询与读路径不受影响。
 */
export type ControlToolAuthorityResolution =
  | { ok: true; userId: string; authority: OpsToolAuthority; writeActiveProof: boolean }
  | { ok: false; reason: "unconfirmed" | "unavailable" };

function record(input: unknown): input is Record<string, unknown> {
  return Boolean(input && typeof input === "object" && !Array.isArray(input));
}

/**
 * 控制面不可用信封。只读探针与派生只读准备入口（`gov_config_prepare`）使用
 * 独立稳定码 `control_plane_unavailable`（可重试、不含写幂等键提示）；写类与
 * 既有只读工具保持原写者码，便于以原幂等键重试。
 */
export function controlToolUnavailableEnvelope(
  args: Record<string, unknown>,
  toolName?: string
): OpsEnvelope {
  // REQ-0228 A1.2 L3：只读探针的控制面不可用用独立稳定码（可重试），不复用写者码，
  // 客户端据此呈现「暂不可用，可重试」，不得当作 forbidden 或空数据。
  const spec = toolName === undefined ? undefined : getOpsToolSpec(toolName);
  if (spec?.probe === true || spec?.derived === true) {
    return opsDeny("control_plane_unavailable", { retryable: true }, "控制面暂不可用，请稍后重试。");
  }
  const key = typeof args.idempotency_key === "string" && args.idempotency_key.length <= 256
    ? args.idempotency_key : undefined;
  return opsDeny("ACCESS_CONTROL_WRITER_UNAVAILABLE", {
    retryable: true, ...(key === undefined ? {} : { idempotency_key: key })
  }, "配置服务暂不可用，请在恢复后用原幂等键重试。");
}

export function forwardControlTool(client: {
  call(method: string, payload: unknown, options?: UdsIpcCallOptions): Promise<unknown>;
}) {
  return async ({
    toolName,
    userId,
    tokenHash,
    args,
    profile,
    signal
  }: ControlToolInvocation): Promise<OpsEnvelope> => {
    if (!tokenHash) return opsDeny("ops_actor_unconfirmed");
    // 取消后不得再建立计划或排队作者执行；仅返回可重试不可用（派生准备为只读稳定码）。
    if (signal?.aborted) return controlToolUnavailableEnvelope(args, toolName);
    try {
      // profile 走 IPC 顶层白名单字段（不是工具参数，控制面侧校验并仅服务端使用）；
      // AbortSignal 不可序列化，作为 IPC 调用取消选项随连接断开传递到控制面。
      const payload = {
        toolName,
        userId,
        tokenHash,
        args,
        ...(profile === undefined ? {} : { profile })
      };
      // Allow the author stage its own budget in addition to the usual IPC
      // deadline. Leave unrelated reads and all commits on the original timeout.
      const extra = toolName === "gov_config_prepare" ? AUTHORING_PREPARE_TOTAL_BUDGET_MS
        : shouldRunDirectPreviewAuthoring(toolName, args) ? AUTHORING_PREVIEW_TIMEOUT_MS : 0;
      const result = extra || signal
        ? await client.call(INVOKE_CONTROL_TOOL, payload, { signal, ...(extra ? { timeoutMs: 3000 + extra } : {}) })
        : await client.call(INVOKE_CONTROL_TOOL, payload);
      if (record(result) && (result.ok === true && record(result.data) ||
          result.ok === false && record(result.error) && typeof result.error.code === "string")) {
        return result as OpsEnvelope;
      }
    } catch {
      // Losing the response is ambiguous. The original key is the replay handle.
    }
    return controlToolUnavailableEnvelope(args, toolName);
  };
}

/** Control-side receiver. Resolve token ownership from durable authority and recheck grants via the original dispatcher. */
export function createControlToolHandlers(input: {
  projectRoot: string;
  excludeWrites: boolean;
  writeTools?: ReadonlySet<string>;
  authenticate: (tokenHash: string) => Promise<string | null>;
  /**
   * 可选：快照权威解析。提供后走同一快照的身份＋授权链路（dispatch 收到带
   * `authority` 的调用）；`unavailable` → fail closed（可重试）。
   * 缺省时保持旧路径：`authenticate`＋运行时 YAML 解析授权。
   */
  authority?: (tokenHash: string) => Promise<ControlToolAuthorityResolution>;
  dispatch: (invocation: OpsToolInvocation) => Promise<OpsEnvelope>;
}): Record<string, IpcMethodHandler> {
  return {
    [INVOKE_CONTROL_TOOL]: async (payload, { signal }) => {
      if (!record(payload) || Object.keys(payload).some((key) =>
        !["toolName", "userId", "tokenHash", "args", "profile"].includes(key)) ||
        typeof payload.toolName !== "string" || typeof payload.userId !== "string" ||
        payload.userId.length === 0 || payload.userId.length > 256 || typeof payload.tokenHash !== "string" ||
        !/^sha256:[0-9a-f]{64}$/.test(payload.tokenHash) || !record(payload.args) ||
        (payload.profile !== undefined && payload.profile !== "canonical" && payload.profile !== "legacy")) {
        return opsDeny("ops_actor_unconfirmed");
      }
      const { toolName, userId, tokenHash, args } = payload;
      const profile = payload.profile as OpsToolInvocation["profile"];
      const dispatch = (invocation: OpsToolInvocation) => guardRecoveryJob(
        "control-tool",
        () => signal.aborted
          ? Promise.resolve(controlToolUnavailableEnvelope(args, toolName))
          : input.dispatch(invocation),
        () => controlToolUnavailableEnvelope(args, toolName), input.projectRoot
      );
      const spec = getOpsToolSpec(toolName);
      if (!spec) return opsDeny("ops_tool_unregistered");
      if (signal.aborted) return controlToolUnavailableEnvelope(args, toolName);
      const writeExcluded = spec.write && (input.excludeWrites ||
        (input.writeTools !== undefined && !input.writeTools.has(toolName)));
      if (input.authority) {
        let resolved: ControlToolAuthorityResolution;
        try {
          resolved = await input.authority(tokenHash);
        } catch {
          return controlToolUnavailableEnvelope(args, toolName);
        }
        if (signal.aborted) return controlToolUnavailableEnvelope(args, toolName);
        if (!resolved.ok) {
          return resolved.reason === "unavailable"
            ? controlToolUnavailableEnvelope(args, toolName)
            : opsDeny("ops_actor_unconfirmed");
        }
        if (resolved.userId !== userId) return opsDeny("ops_actor_unconfirmed");
        if (writeExcluded) return controlToolUnavailableEnvelope(args, toolName);
        // 精确活跃证明缺失 → 只阻断写；授权读路径照常 dispatch。
        if (spec.write && !resolved.writeActiveProof) return controlToolUnavailableEnvelope(args, toolName);
        return dispatch({
          toolName,
          userId: resolved.userId,
          projectRoot: input.projectRoot,
          args,
          signal,
          ...(profile === undefined ? {} : { profile }),
          ...(["gov_agent_apply", "gov_token_apply"].includes(toolName) ? { tokenHash } : {}),
          authority: resolved.authority
        });
      }
      const verifiedUserId = await input.authenticate(tokenHash);
      if (signal.aborted) return controlToolUnavailableEnvelope(args, toolName);
      if (verifiedUserId !== userId) return opsDeny("ops_actor_unconfirmed");
      if (writeExcluded) return controlToolUnavailableEnvelope(args, toolName);
      return dispatch({
        toolName,
        userId: verifiedUserId,
        projectRoot: input.projectRoot,
        args,
        signal,
        ...(profile === undefined ? {} : { profile })
      });
    }
  };
}
