import type { ReactElement } from "react";
import { isCapacityBusyError } from "../lib/apiClient";

/**
 * RWD-FUP-07 — 控制面短暂暂停接入（429 `WORKLOAD_CAPACITY_BUSY`）期间，
 * 查询在自动重试窗口内保持加载态；此条只说明正在自动重试，不是失败。
 */
export type CapacityBusyQuery = {
  isFetching: boolean;
  failureReason?: unknown;
};

export function CapacityBusyNotice({
  query,
  className
}: {
  query: CapacityBusyQuery;
  className?: string;
}): ReactElement | null {
  if (!query.isFetching || !isCapacityBusyError(query.failureReason)) return null;
  const classes = ["pl-notice", className].filter(Boolean).join(" ");
  return (
    <div className={classes} role="status" data-testid="capacity-busy-notice">
      服务忙碌，正在自动重试…
    </div>
  );
}
