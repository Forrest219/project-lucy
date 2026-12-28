/**
 * REQ-0218 D5 — 问询采集分流点。
 *
 * 在入参解析之后、任何摘要／指纹／ACL／规范化／日志／转发之前，把 `question`
 * 与 `followUp` 从执行参数中取出。执行参数从此不含这两个键；采集上下文只用于
 * 问询行写入与追问关系，不进入上游、trace 或审计摘要。
 */
export type InquiryCapture = {
  text?: string;
  followUp?: boolean;
};

export type InquiryArgsSplit = {
  /** 去除采集键后的执行参数；原参数不是对象时原样返回。 */
  execArgs: unknown;
  /** 本次请求的采集上下文；没有任何采集键时为 `undefined`。 */
  capture?: InquiryCapture;
  followUpConflict?: true;
};

export function splitInquiryCaptureArgs(rawArgs: unknown, canonicalQuery = false): InquiryArgsSplit {
  if (!rawArgs || typeof rawArgs !== "object" || Array.isArray(rawArgs)) {
    return { execArgs: rawArgs };
  }
  const record = rawArgs as Record<string, unknown>;
  const hasQuestion = Object.prototype.hasOwnProperty.call(record, "question");
  const hasFollowUp = Object.prototype.hasOwnProperty.call(record, "followUp");
  const hasAlias = canonicalQuery && Object.hasOwn(record, "follow_up");
  if (!hasQuestion && !hasFollowUp && !hasAlias) return { execArgs: rawArgs };

  const execArgs: Record<string, unknown> = { ...record };
  delete execArgs.question;
  delete execArgs.followUp;
  if (hasAlias) delete execArgs.follow_up;
  if (hasAlias && hasFollowUp && record.follow_up !== record.followUp) {
    return { execArgs, followUpConflict: true };
  }
  const followUp = hasAlias ? record.follow_up : record.followUp;
  return {
    execArgs,
    capture: {
      ...(typeof record.question === "string" ? { text: record.question } : {}),
      ...(typeof followUp === "boolean" ? { followUp } : {})
    }
  };
}
