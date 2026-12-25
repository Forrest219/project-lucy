import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { PageHeader } from "../../components/PageHeader";
import { AsyncRegion, Button, EmptyState, asyncStatus } from "../../components/ui";
import { apiGet } from "../../lib/apiClient";
import { PortalDegradedBanner, fetchMeProfile } from "./portalShared";

type PermissionResource = {
  connectionId: string;
  schema: string;
  sourceName: string;
  capabilities: string[];
  rowSummary: { basis: string; kind: string; personalRestriction: boolean };
};

type PermissionsPayload = {
  basis: string;
  state: string;
  tableCount: number | null;
  toolCount: number | null;
  resources: PermissionResource[];
  tools: {
    query: string[];
    semanticRead: string[];
    wikiRead: string[];
    write: string[];
    meta: string[];
  };
  reason?: string;
};

const TOOL_GROUPS: Array<{ key: keyof PermissionsPayload["tools"]; label: string }> = [
  { key: "query", label: "查询" },
  { key: "semanticRead", label: "语义读取" },
  { key: "wikiRead", label: "Wiki 读取" },
  { key: "write", label: "写入" },
  { key: "meta", label: "元数据" }
];

function rowKindLabel(kind: string): string {
  if (kind === "all") return "全部行";
  if (kind === "scoped") return "受限行";
  return "未知";
}

export function MePermissions() {
  const [tab, setTab] = useState<"data" | "tools">("data");
  const [keyword, setKeyword] = useState("");
  const profileQuery = useQuery({ queryKey: ["me", "profile"], queryFn: fetchMeProfile });
  const query = useQuery({
    queryKey: ["me", "permissions"],
    queryFn: () => apiGet<PermissionsPayload>("/api/me/permissions")
  });
  const data = query.data;
  const needle = keyword.trim().toLowerCase();

  const resources = useMemo(() => {
    const rows = data?.resources ?? [];
    if (!needle) return rows;
    return rows.filter((row) =>
      [row.connectionId, row.schema, row.sourceName, ...(row.capabilities ?? [])]
        .join(" ")
        .toLowerCase()
        .includes(needle)
    );
  }, [data, needle]);

  const tools = useMemo(() => {
    const grouped = data?.tools;
    if (!grouped) return TOOL_GROUPS.map((group) => ({ ...group, items: [] as string[] }));
    return TOOL_GROUPS.map((group) => ({
      ...group,
      items: (grouped[group.key] ?? []).filter((name) => !needle || name.toLowerCase().includes(needle))
    }));
  }, [data, needle]);

  const toolHits = tools.reduce((sum, group) => sum + group.items.length, 0);

  return (
    <div className="pl-page-stack">
      <PageHeader
        title="我的权限"
        description="只读核验当前已提交生效的数据权限与工具权限。本页不能申请或修改授权。"
      />
      <PortalDegradedBanner reason={profileQuery.data?.degraded_reason} />
      {data?.state === "paused" ? (
        <p className="text-sm" role="status" data-testid="me-permissions-paused">
          绑定 <span className="notranslate" translate="no">Agent</span> 已禁用，当前权限暂停生效。
        </p>
      ) : null}
      {data?.basis ? (
        <p className="text-sm text-fg-muted">
          基准：<span className="notranslate" translate="no">{data.basis}</span>
          {data.tableCount != null ? ` · 表 ${data.tableCount}` : " · 表数未知"}
          {data.toolCount != null ? ` · 工具 ${data.toolCount}` : " · 工具数未知"}
        </p>
      ) : null}

      <div className="pl-admin-tabbar" role="tablist" aria-label="我的权限分页">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "data"}
          className={`pl-admin-tab ${tab === "data" ? "pl-admin-tab--active" : ""}`}
          onClick={() => setTab("data")}
          data-testid="me-permissions-tab-data"
        >
          数据权限
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "tools"}
          className={`pl-admin-tab ${tab === "tools" ? "pl-admin-tab--active" : ""}`}
          onClick={() => setTab("tools")}
          data-testid="me-permissions-tab-tools"
        >
          工具权限
        </button>
      </div>

      <div className="flex flex-wrap gap-2">
        <input
          className="pl-input max-w-xs"
          value={keyword}
          onChange={(event) => setKeyword(event.target.value)}
          placeholder="搜索连接、表或工具…"
          aria-label="搜索连接、表或工具"
        />
        {keyword ? (
          <Button variant="ghost" onClick={() => setKeyword("")}>
            清空搜索
          </Button>
        ) : null}
      </div>

      <AsyncRegion
        status={asyncStatus(query)}
        label="权限明细"
        error={query.error}
        onRetry={() => void query.refetch()}
        minHeight={240}
      >
        {tab === "data" ? (
          (data?.resources.length ?? 0) === 0 ? (
            <EmptyState
              kind="no-data"
              title="尚未被授予任何数据表权限"
              description="请联系所有者为绑定身份配置授权角色。"
            />
          ) : resources.length === 0 ? (
            <EmptyState
              kind="no-match"
              title="没有匹配的数据权限"
              description="请调整关键字，或清空搜索后查看全部。"
              action={
                <Button variant="secondary" onClick={() => setKeyword("")}>
                  清空搜索
                </Button>
              }
            />
          ) : (
            <div className="pl-data-grid-frame">
              <div className="pl-data-grid-scroll">
                <table className="pl-data-grid pl-data-table w-full" data-testid="me-permissions-data-table">
                  <thead>
                    <tr>
                      <th>连接</th>
                      <th className="notranslate" translate="no">Schema</th>
                      <th>表</th>
                      <th>能力</th>
                      <th>行范围</th>
                    </tr>
                  </thead>
                  <tbody>
                    {resources.map((row) => (
                      <tr key={`${row.connectionId}/${row.schema}/${row.sourceName}`}>
                        <td className="notranslate" translate="no">{row.connectionId}</td>
                        <td className="notranslate" translate="no">{row.schema}</td>
                        <td className="notranslate" translate="no">{row.sourceName}</td>
                        <td className="notranslate" translate="no">{row.capabilities.join(", ") || "—"}</td>
                        <td>
                          {rowKindLabel(row.rowSummary.kind)}
                          {row.rowSummary.personalRestriction ? " · 已应用个人限制" : ""}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )
        ) : (data ? Object.values(data.tools).every((items) => items.length === 0) : false) ? (
          <EmptyState
            kind="no-data"
            title="尚未被授予任何工具权限"
            description="请联系所有者为绑定身份配置授权角色。"
          />
        ) : toolHits === 0 ? (
          <EmptyState
            kind="no-match"
            title="没有匹配的工具"
            description="请调整关键字，或清空搜索后查看全部。"
            action={
              <Button variant="secondary" onClick={() => setKeyword("")}>
                清空搜索
              </Button>
            }
          />
        ) : (
          <div className="grid gap-3" data-testid="me-permissions-tools">
            {tools.map((group) => (
              <section key={group.key} className="pl-card p-4">
                <h2 className="text-sm font-semibold">{group.label}</h2>
                {group.items.length === 0 ? (
                  <p className="text-sm text-fg-muted">本组无可用工具</p>
                ) : (
                  <ul className="mt-2 grid gap-1 text-sm">
                    {group.items.map((name) => (
                      <li key={name} className="notranslate" translate="no">
                        {name}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            ))}
          </div>
        )}
      </AsyncRegion>
    </div>
  );
}
