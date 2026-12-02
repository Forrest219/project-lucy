import { getOpsToolSpec } from "../ops/control-plane.js";
import { opsDeny, type OpsEnvelope } from "../ops/ops-envelope.js";
import type { OpsToolInvocation } from "../ops/ops-tools.js";
import type { IpcMethodHandler, UdsIpcClient } from "../ipc/uds-provider.js";

export const INVOKE_CONTROL_TOOL = "controlTool.invoke";

export type ControlToolInvocation = OpsToolInvocation & { tokenHash?: string };

function record(input: unknown): input is Record<string, unknown> {
  return Boolean(input && typeof input === "object" && !Array.isArray(input));
}

function unavailable(args: Record<string, unknown>): OpsEnvelope {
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
      const result = await client.call(INVOKE_CONTROL_TOOL, { toolName, userId, tokenHash, args });
      if (record(result) && (result.ok === true && record(result.data) ||
          result.ok === false && record(result.error) && typeof result.error.code === "string")) {
        return result as OpsEnvelope;
      }
    } catch {
      // Losing the response is ambiguous. The original key is the replay handle.
    }
    return unavailable(args);
  };
}

/** Control-side receiver. Resolve token ownership from durable authority and recheck grants via the original dispatcher. */
export function createControlToolHandlers(input: {
  projectRoot: string;
  excludeWrites: boolean;
  authenticate: (tokenHash: string) => Promise<string | null>;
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
      const spec = getOpsToolSpec(toolName);
      if (!spec || signal.aborted) return opsDeny("ops_tool_unregistered");
      const verifiedUserId = await input.authenticate(tokenHash);
      if (signal.aborted) return unavailable(args);
      if (verifiedUserId !== userId) return opsDeny("ops_actor_unconfirmed");
      if (spec.write && input.excludeWrites) return unavailable(args);
      return input.dispatch({ toolName, userId: verifiedUserId, projectRoot: input.projectRoot, args });
    }
  };
}
