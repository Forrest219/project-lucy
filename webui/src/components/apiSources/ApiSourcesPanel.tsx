import { lazy, Suspense, useRef, useState } from "react";
import { AsyncRegion } from "../AsyncRegion";
import { Button, DataGrid, EmptyState, StatusPill } from "../ui";
import { sourceFailure, type ApiSource, type useApiSources } from "../../lib/apiSources";

const ApiSourceDrawer = lazy(() => import("./ApiSourceDrawer").then((mod) => ({ default: mod.ApiSourceDrawer })));

export function ApiSourcesPanel({ query }: { query: ReturnType<typeof useApiSources> }) {
  const [filter, setFilter] = useState("");
  const [selection, setSelection] = useState<{ asset?: ApiSource }>();
  const trigger = useRef<HTMLButtonElement>(null);
  const { data, owner, visible, unavailable, error, refetch } = query;
  if (!owner || unavailable || (!visible && !error)) return null;
  const assets = data?.assets ?? [];
  const rows = assets.filter(({ draft }) => [draft.connection_id, draft.source, draft.target_id]
    .some((value) => value.toLowerCase().includes(filter.trim().toLowerCase())));
  const add = <Button ref={trigger} onClick={() => setSelection({})}>新建 API 数据源</Button>;

  return <section aria-label="API 数据源" data-testid="api-sources-panel" translate="no" className="notranslate pl-card grid min-w-0 gap-3 p-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-base font-semibold">API 数据源</h2>
      {assets.length > 0 && <div className="flex flex-wrap items-center gap-2">
        <input type="search" className="pl-input" placeholder="搜索连接、只读操作或批准目标" aria-label="搜索只读操作"
          value={filter} onChange={(e) => setFilter(e.target.value)} />
        {add}
      </div>}
    </div>
    <AsyncRegion label="只读操作" status={error ? "error" : "success"}
      error={error ? new Error(sourceFailure(error)) : undefined} onRetry={() => void refetch()}>
      {assets.length ? <DataGrid aria-label="只读操作" rows={rows} getRowKey={(row) => row.asset_id}
        emptyState={<EmptyState kind="no-match" title="未找到匹配的只读操作"
          action={<Button onClick={() => setFilter("")}>清空筛选</Button>} />}
        columns={[
          { id: "connection", header: "连接", render: ({ draft }) => draft.connection_id },
          { id: "source", header: "只读操作", render: ({ draft }) => draft.source },
          { id: "target", header: "草稿目标", render: ({ draft }) => draft.target_id },
          { id: "version", header: "草稿版本", numeric: true },
          { id: "active", header: "运行状态", render: ({ active, pending_operation_id, can_disable }) => pending_operation_id
            ? <StatusPill tone="warning">运行待确认</StatusPill>
            : active ? <StatusPill tone="success">已生效 · {active.revision}</StatusPill>
              : <StatusPill>{can_disable ? "运行受限" : "暂无生效版本"}</StatusPill> },
          { id: "actions", header: "管理", align: "right", render: (asset) => <Button size="sm"
            onClick={() => setSelection({ asset })}>{asset.pending_operation_id ? "查看进度" : "查看操作"}</Button> },
        ]} /> : <EmptyState kind="no-data" title="尚未接入 API 数据源"
          description="从批准目标选择只读操作，按需查询上游数据。" action={add} />}
    </AsyncRegion>
    {selection && <Suspense fallback={<p role="status">正在打开只读操作…</p>}>
      <ApiSourceDrawer asset={selection.asset} targets={data?.targets ?? []}
        returnFocusTo={selection.asset ? undefined : trigger}
        onRefresh={async () => !(await refetch()).isError} onClose={() => setSelection(undefined)} />
    </Suspense>}
  </section>;
}
