/**
 * Pure shared helper for session-visit summary labels. Kept free of
 * main-thread state so worker-side trace reads can import it safely.
 */

export const SESSION_VISIT_SUMMARY_PREFIX = "会话建立：";

export function sessionVisitSummary(client: string | null | undefined): string {
  const name = client?.trim() || "未知客户端";
  return `${SESSION_VISIT_SUMMARY_PREFIX}${name}`;
}
