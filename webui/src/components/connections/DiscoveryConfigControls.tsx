import { useMutation, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiPut, ApiError } from "../../lib/apiClient";
import { useAuthOptional } from "../../lib/auth";
import {
  connectionShowsDiscoveryConfigStrip,
  resolveWireProtocol,
  supportsTableList
} from "../../lib/liveCatalogEligibility";
import { queryKeys } from "../../lib/queryKeys";
import type { ConnectionInfo, DiscoveryStatusResponse } from "../../lib/types";
import { discoveryReasonLabel } from "./SchemaDiscoveryCells";

const DISCOVERY_INTERVAL_OPTIONS = [
  { ms: 300_000, label: "5 分钟" },
  { ms: 900_000, label: "15 分钟" },
  { ms: 1_800_000, label: "30 分钟" },
  { ms: 3_600_000, label: "1 小时" },
  { ms: 21_600_000, label: "6 小时" },
  { ms: 86_400_000, label: "24 小时" }
] as const;

const DEFAULT_DISCOVERY_INTERVAL_MS = 3_600_000;

const OPEN_MODE_HINT =
  "当前为开放登录模式，调整持续感知需开启鉴权并由所有者操作";

const NON_OWNER_HINT = "仅所有者可调整持续感知配置";

export function DiscoveryConfigControls({
  conn,
  discoveryQuery
}: {
  conn: ConnectionInfo;
  discoveryQuery: UseQueryResult<DiscoveryStatusResponse, Error>;
}) {
  const auth = useAuthOptional();
  const queryClient = useQueryClient();
  const isOwner = auth?.status?.me?.role === "owner";
  const openMode = auth?.status?.mode === "open";
  const canWrite = isOwner && !openMode;
  const protocol = resolveWireProtocol(conn);
  const listSupported = supportsTableList(protocol, conn.driver);

  const updateMutation = useMutation({
    mutationFn: (body: { enabled: boolean; intervalMs: number }) =>
      apiPut<DiscoveryStatusResponse>(
        `/api/connections/${encodeURIComponent(conn.id)}/discovery`,
        body
      ),
    onSuccess: (next) => {
      queryClient.setQueryData(queryKeys.connectionDiscovery(conn.id), next);
      void queryClient.invalidateQueries({ queryKey: queryKeys.connectionTableDiff(conn.id) });
    },
    onError: (err) => {
      toast.error(
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "保存持续感知配置失败"
      );
    }
  });

  if (!connectionShowsDiscoveryConfigStrip(conn)) {
    return null;
  }

  const { isPending, isError, error, data, refetch, isFetching } = discoveryQuery;
  const mutating = updateMutation.isPending;
  const intervalMs = data?.intervalMs ?? DEFAULT_DISCOVERY_INTERVAL_MS;
  const enabled = data?.enabled === true;
  const protocolBlocked = !listSupported;
  const controlsLocked =
    isPending || isFetching || mutating || isError || protocolBlocked || !canWrite;

  if (isError) {
    return (
      <div
        className="pl-connection-discovery-config"
        data-testid={`discovery-config-${conn.id}`}
      >
        <p
          className="pl-connection-discovery-config-error text-sm text-danger-strong"
          role="alert"
          data-testid={`discovery-config-error-${conn.id}`}
        >
          <span className="notranslate" translate="no">
            {error.message || "无法加载持续感知配置"}
          </span>
          <button
            type="button"
            className="pl-row-action-link ml-2"
            onClick={() => void refetch()}
          >
            重试
          </button>
        </p>
      </div>
    );
  }

  return (
    <div
      className="pl-connection-discovery-config"
      data-testid={`discovery-config-${conn.id}`}
    >
      {protocolBlocked ? (
        <p className="pl-connection-discovery-config-unsupported text-sm text-fg-muted notranslate" translate="no">
          {discoveryReasonLabel("TABLE_LIST_UNSUPPORTED")}
        </p>
      ) : null}
      <div className="pl-connection-discovery-config-row">
        <label className="pl-connection-discovery-switch notranslate" translate="no">
          <span>持续感知</span>
          <input
            type="checkbox"
            role="switch"
            className="notranslate"
            translate="no"
            checked={enabled}
            disabled={controlsLocked}
            data-testid={`discovery-enable-${conn.id}`}
            aria-checked={enabled}
            onChange={(event) => {
              if (controlsLocked) return;
              updateMutation.mutate({
                enabled: event.target.checked,
                intervalMs
              });
            }}
          />
        </label>
        <label className="pl-connection-discovery-interval notranslate" translate="no">
          <span>感知间隔</span>
          <select
            className="notranslate"
            translate="no"
            value={String(intervalMs)}
            disabled={controlsLocked || !enabled}
            data-testid={`discovery-interval-${conn.id}`}
            onChange={(event) => {
              if (controlsLocked || !enabled) return;
              const nextMs = Number(event.target.value);
              updateMutation.mutate({ enabled: true, intervalMs: nextMs });
            }}
          >
            {DISCOVERY_INTERVAL_OPTIONS.map((option) => (
              <option key={option.ms} value={option.ms}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        {!canWrite ? (
          <p className="pl-connection-discovery-config-hint text-sm text-fg-muted notranslate" translate="no">
            {openMode ? OPEN_MODE_HINT : NON_OWNER_HINT}
          </p>
        ) : null}
      </div>
    </div>
  );
}
