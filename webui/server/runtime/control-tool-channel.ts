import { isPruningTool } from "../governance/pruning-tools.js";
import { guardRecoveryJob } from "../recovery/guard-job.js";
import { getOpsToolSpec } from "../ops/control-plane.js";
import { opsDeny, type OpsEnvelope } from "../ops/ops-envelope.js";
import type { OpsToolAuthority, OpsToolInvocation } from "../ops/ops-tools.js";
import type { IpcMethodHandler, UdsIpcClient } from "../ipc/uds-provider.js";

export const INVOKE_CONTROL_TOOL = "controlTool.invoke";

export type ControlToolInvocation = OpsToolInvocation & { tokenHash?: string };

/**
 * 控制面侧一次性权威解析（REQ-0171 T08 / REQ-0161 写前置）。
 *
 * 身份（`userId`）与授权载体（`authority`）必须来自**同一份已验证快照**；
 * `authority` 只在控制面进程内流转——IPC 载荷仍只有
 * `toolName / userId / tokenHash / args`，不新增外部权威字段，不传原始 Token。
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

function unavailable(args: Record<string, unknown>, toolName?: string): OpsEnvelope {
  // REQ-0228 A1.2 L3：只读探针的控制面不可用用独立稳定码（可重试），不复用写者码，
  // 客户端据此呈现「暂不可用，可重试」，不得当作 forbidden 或空数据。
  if (toolName !== undefined && getOpsToolSpec(toolName)?.probe === true) {
    return opsDeny("control_plane_unavailable", { retryable: true }, "控制面暂不可用，请稍后重试。");
  }
  const key = typeof args.idempotency_key === "string" && args.idempotency_key.length <= 256
    ? args.idempotency_key : undefined;
  return opsDeny("ACCESS_CONTROL_WRITER_UNAVAILABLE", {
    retryable: true, ...(key === undefined ? {} : { idempotency_key: key })
  }, "配置服务暂不可用，请在恢复后用原幂等键重试。");
}

export function forwardControlTool(client: Pick<UdsIpcClient, "call">) {
  return async ({ toolName, userId, tokenHash, args }: ControlToolInvocation): Promise<OpsEnvelope> => {
    if (!tokenHash) return opsDeny("ops_actor_unconfirmed");
    try {
      const payload = { toolName, userId, tokenHash, args };
      // A bounded profile may take up to 8 seconds at the source.
      const result = isPruningTool(toolName)
        ? await client.call(INVOKE_CONTROL_TOOL, payload, { timeoutMs: 12000 })
        : await client.call(INVOKE_CONTROL_TOOL, payload);
      if (record(result) && (result.ok === true && record(result.data) ||
          result.ok === false && record(result.error) && typeof result.error.code === "string")) {
        return result as OpsEnvelope;
      }
    } catch {
      // Losing the response is ambiguous. The original key is the replay handle.
    }
    return unavailable(args, toolName);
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
        !["toolName", "userId", "tokenHash", "args"].includes(key)) ||
        typeof payload.toolName !== "string" || typeof payload.userId !== "string" ||
        payload.userId.length === 0 || payload.userId.length > 256 || typeof payload.tokenHash !== "string" ||
        !/^sha256:[0-9a-f]{64}$/.test(payload.tokenHash) || !record(payload.args)) {
        return opsDeny("ops_actor_unconfirmed");
      }
      const { toolName, userId, tokenHash, args } = payload;
      const dispatch = (invocation: OpsToolInvocation) => guardRecoveryJob(
        "control-tool", () => signal.aborted ? Promise.resolve(unavailable(args, toolName)) : input.dispatch(invocation),
        () => unavailable(args, toolName), input.projectRoot
      );
      const spec = getOpsToolSpec(toolName);
      if (!spec || signal.aborted) return opsDeny("ops_tool_unregistered");
      const writeExcluded = spec.write && (input.excludeWrites ||
        (input.writeTools !== undefined && !input.writeTools.has(toolName)));
      if (input.authority) {
        let resolved: ControlToolAuthorityResolution;
        try {
          resolved = await input.authority(tokenHash);
        } catch {
          return unavailable(args, toolName);
        }
        if (signal.aborted) return unavailable(args, toolName);
        if (!resolved.ok) {
          return resolved.reason === "unavailable" ? unavailable(args, toolName) : opsDeny("ops_actor_unconfirmed");
        }
        if (resolved.userId !== userId) return opsDeny("ops_actor_unconfirmed");
        if (writeExcluded) return unavailable(args, toolName);
        // 精确活跃证明缺失 → 只阻断写；授权读路径照常 dispatch。
        if (spec.write && !resolved.writeActiveProof) return unavailable(args, toolName);
        return dispatch({
          toolName,
          userId: resolved.userId,
          projectRoot: input.projectRoot,
          args,
          ...(["gov_agent_apply", "gov_token_apply"].includes(toolName) ? { tokenHash } : {}),
          authority: resolved.authority
        });
      }
      const verifiedUserId = await input.authenticate(tokenHash);
      if (signal.aborted) return unavailable(args, toolName);
      if (verifiedUserId !== userId) return opsDeny("ops_actor_unconfirmed");
      if (writeExcluded) return unavailable(args, toolName);
      return dispatch({ toolName, userId: verifiedUserId, projectRoot: input.projectRoot, args });
    }
  };
}
