/** REQ-0236：把已有拒绝原因和执行结果投影成公开 recovery，不新增内部分类。 */

export type RecoveryOwner = "asker" | "governance" | "operations";
export type RecoveryAction = "fix_input" | "retry_same_request" | "handoff";
export type RecoveryPhase = "not_started" | "planning" | "executing";
export type RecoveryExecutionStatus = "not_executed" | "failed" | "unknown";

export type DetailRecovery = {
  owner: RecoveryOwner;
  action: RecoveryAction;
  phase: RecoveryPhase;
  executionStatus: RecoveryExecutionStatus;
  traceId: string;
  /** REQ-0246 D2/D4 — 固定模板提示；旧 recovery 不携带该键。 */
  hint?: string;
};

const HANDOFF_REASONS = new Set([
  "no_grain",
  "row_identity_unproven",
  "definition_invalid",
  "definition_or_generation_unavailable"
]);

const AUTHORIZATION = /grain_not_exposed|field_not_exposed|row_policy|acl_denied|authorization/i;

function recovery(
  owner: RecoveryOwner,
  action: RecoveryAction,
  phase: RecoveryPhase,
  executionStatus: RecoveryExecutionStatus,
  traceId: string
): DetailRecovery {
  return { owner, action, phase, executionStatus, traceId };
}

export function recoveryForPlanningDenial(input: {
  detailReason?: string;
  denyReason: string;
  traceId: string;
}): DetailRecovery | undefined {
  if (!input.traceId) return undefined;
  if (input.detailReason === "grain_not_exposed") return undefined;
  if (AUTHORIZATION.test(input.denyReason) || AUTHORIZATION.test(input.detailReason ?? "")) return undefined;
  if (input.detailReason && HANDOFF_REASONS.has(input.detailReason)) {
    return recovery("governance", "handoff", "planning", "not_executed", input.traceId);
  }
  if (input.denyReason.startsWith("invalid_arguments:")) {
    return recovery("asker", "fix_input", "not_started", "not_executed", input.traceId);
  }
  return undefined;
}

/** 请求已发出但没有可判定的答复时，网络错误类型不能证明执行失败。 */
export function recoveryForDispatchFailure(input: {
  requestSent: boolean;
  traceId: string;
}): DetailRecovery | undefined {
  if (!input.traceId) return undefined;
  return recovery(
    "operations",
    "retry_same_request",
    input.requestSent ? "executing" : "not_started",
    input.requestSent ? "unknown" : "not_executed",
    input.traceId
  );
}

export function recoveryForUpstreamResponse(input: {
  payload: unknown;
  upstreamStatus: number;
  notExecuted: boolean;
  traceId: string;
}): DetailRecovery | undefined {
  if (!input.traceId) return undefined;
  if (input.notExecuted) {
    return recovery("asker", "fix_input", "not_started", "not_executed", input.traceId);
  }
  const envelope = carrier(input.payload);
  const result = carrier(envelope?.result);
  const error = carrier(envelope?.error);
  if ((error || result?.isError === true) && AUTHORIZATION.test(JSON.stringify(error ?? result))) return undefined;
  if (input.upstreamStatus < 400 && result && result.isError !== true && !error) return undefined;
  return recovery(
    "operations",
    "retry_same_request",
    "executing",
    input.upstreamStatus === 504 || (!error && result?.isError !== true) ? "unknown" : "failed",
    input.traceId
  );
}

export function withRecovery(body: string, recoveryFields: DetailRecovery): string {
  return withRecoveryOptions(body, recoveryFields, {});
}

export type RecoveryMergeOptions = {
  /** 方言归因需要同步 `data.retryable` 与 `_meta.lucy.retryable`。 */
  retryable?: boolean;
  /** 方言归因保持 `ok:false`。 */
  ok?: boolean;
  /** 仅方言归因镜像 `_meta.lucy.recovery.hint`。 */
  mirrorDialect?: boolean;
};

/**
 * REQ-0236 recovery 投影 + REQ-0246 R2-7 合并规则。
 *
 * 若目标节点已有 `data.recovery`，**保留既有字段**并只补缺省字段；不得整体
 * 覆盖，尤其不得丢失 `traceId`。方言处理器可先写入完整 recovery，随后
 * `recoveryForUpstreamResponse` 再调用本函数时只补空位。
 */
export function withRecoveryOptions(
  body: string,
  recoveryFields: DetailRecovery,
  options: RecoveryMergeOptions
): string {
  let parsed: Record<string, unknown> | undefined;
  try {
    const candidate = carrier(JSON.parse(body));
    if (!candidate) return body;
    parsed = candidate;
  } catch {
    return body;
  }
  const target = carrier(parsed?.result) ?? carrier(parsed?.error);
  if (!target) return body;
  const data = carrier(target.data);
  if ("data" in target && !data) return body;
  const existingRecovery = carrier(data?.recovery);
  const mergedRecovery: DetailRecovery = existingRecovery
    ? {
        ...recoveryFields,
        ...existingRecovery,
        traceId: typeof existingRecovery.traceId === "string" && existingRecovery.traceId
          ? existingRecovery.traceId
          : recoveryFields.traceId,
        hint: typeof existingRecovery.hint === "string" && existingRecovery.hint
          ? existingRecovery.hint
          : recoveryFields.hint
      }
    : recoveryFields;
  const nextData: Record<string, unknown> = {
    ...(data ?? {}),
    recovery: mergedRecovery
  };
  if (options.ok !== undefined) nextData.ok = options.ok;
  if (options.retryable !== undefined) nextData.retryable = options.retryable;
  target.data = nextData;

  if (options.mirrorDialect && (options.retryable !== undefined || mergedRecovery.hint)) {
    const meta = carrier(parsed._meta) ?? {};
    const lucy = carrier(meta.lucy) ?? {};
    if (options.retryable !== undefined) lucy.retryable = options.retryable;
    if (mergedRecovery.hint) {
      const metaRecovery = carrier(lucy.recovery) ?? {};
      lucy.recovery = { ...metaRecovery, hint: mergedRecovery.hint };
    }
    meta.lucy = lucy;
    parsed._meta = meta;
  }
  return JSON.stringify(parsed);
}

function carrier(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  return value as Record<string, unknown>;
}
