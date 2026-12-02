import type { QueryFunctionContext } from "@tanstack/react-query";
import { apiGet } from "./apiClient";
import { queryKeys } from "./queryKeys";
import type { ConnectionInfo, ConnectionTablesResponse } from "./types";

/**
 * REQ-0158 — 连接列表与每连接表清单的共享 freshness。
 * 暖进入承诺：staleTime（≥60s）内再进启用表范围不强制 refetch。
 * 本 options 供 TableWhitelist 使用；其他页面复用时保持同 key 同语义。
 */
export const CONNECTIONS_STALE_TIME_MS = 60_000;

export function connectionsQueryOptions() {
  return {
    queryKey: queryKeys.connections,
    queryFn: ({ signal }: QueryFunctionContext) =>
      apiGet<{ connections: ConnectionInfo[] }>("/api/connections", { signal }),
    staleTime: CONNECTIONS_STALE_TIME_MS
  };
}

/** 仍由调用方对全部连接 `enabled: true`（连接筛选保持纯前端过滤，REQ-0158 不改）。 */
export function connectionTablesQueryOptions(connId: string) {
  return {
    queryKey: queryKeys.connectionTables(connId),
    queryFn: ({ signal }: QueryFunctionContext) =>
      apiGet<ConnectionTablesResponse>(`/api/connections/${encodeURIComponent(connId)}/tables`, { signal }),
    staleTime: CONNECTIONS_STALE_TIME_MS
  };
}
